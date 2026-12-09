import type { Shipment } from '@/hooks/useTracking';
import { deriveRfqStatus, type RfqLike } from '@/lib/rfqWorkflow';
import { toUsd } from '@/lib/lanewatch/exposure';
import { formatUsd, type LaneSaving } from '@/lib/procurement/savings';

/**
 * All Control Tower arithmetic. The dashboard, the Tracking strip and the
 * module tiles read these numbers; none of them adds anything up itself.
 */

const DAY_MS = 86_400_000;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export type ModeFilter = 'all' | 'ocean' | 'air' | 'road';

type TrackedShipment = Pick<Shipment, 'id' | 'status' | 'mode' | 'cargoValue' | 'carrierEta' | 'prediction' | 'laneWatch'>;

/** "14 Dec 2026" as written on a shipment card. */
export function parseEta(text: string | null | undefined): Date | null {
  const m = String(text ?? '').trim().match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})$/);
  if (!m) return null;
  const month = MONTHS.indexOf(m[2].toLowerCase());
  if (month < 0) return null;
  return new Date(Date.UTC(Number(m[3]), month, Number(m[1])));
}

export function isInMotion(s: Pick<Shipment, 'status'>): boolean {
  return s.status === 'in-transit' || s.status === 'delayed';
}

const modeOf = (s: Pick<Shipment, 'mode'>) => s.mode ?? 'ocean';
const usdValue = (s: Pick<Shipment, 'cargoValue'>) => (s.cargoValue ? toUsd(s.cargoValue.amount, s.cargoValue.currency) : 0);

/** Expected arrival: the carrier ETA pushed out by the predicted delay. */
export function expectedArrival(s: Pick<Shipment, 'carrierEta' | 'prediction'>): Date | null {
  const eta = parseEta(s.carrierEta);
  if (!eta) return null;
  return new Date(eta.getTime() + Math.max(0, s.prediction?.daysLate ?? 0) * DAY_MS);
}

export interface TrackingSummary {
  inMotion: { ocean: number; air: number; total: number };
  cargoValueOnWater: number;
  atRiskCount: number;
  atRiskValue: number;
  arrivingThisWeek: number;
  arrivingThisWeekValue: number;
  runningLate: number;
}

export function trackingSummary(
  shipments: TrackedShipment[],
  options: { mode?: ModeFilter; now?: number | Date } = {},
): TrackingSummary {
  const mode = options.mode ?? 'all';
  const now = new Date(options.now ?? Date.now()).getTime();
  const startOfToday = Math.floor(now / DAY_MS) * DAY_MS;
  const moving = shipments.filter(isInMotion).filter((s) => mode === 'all' || modeOf(s) === mode);

  const arriving = moving.filter((s) => {
    const at = expectedArrival(s)?.getTime();
    return at !== undefined && at >= startOfToday && at < startOfToday + 7 * DAY_MS;
  });
  const atRisk = moving.filter((s) => Boolean(s.laneWatch));

  return {
    inMotion: {
      ocean: moving.filter((s) => modeOf(s) === 'ocean').length,
      air: moving.filter((s) => modeOf(s) === 'air').length,
      total: moving.length,
    },
    cargoValueOnWater: Math.round(moving.reduce((sum, s) => sum + usdValue(s), 0)),
    atRiskCount: atRisk.length,
    atRiskValue: Math.round(atRisk.reduce((sum, s) => sum + usdValue(s), 0)),
    arrivingThisWeek: arriving.length,
    arrivingThisWeekValue: Math.round(arriving.reduce((sum, s) => sum + usdValue(s), 0)),
    runningLate: moving.filter((s) => s.status === 'delayed' || (s.prediction?.daysLate ?? 0) > 0).length,
  };
}

/** $1.24M, $413K, $980: for headline numbers where the last dollar is noise. */
export function formatUsdCompact(amount: number): string {
  const n = Math.round(amount);
  if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`;
  if (Math.abs(n) >= 10_000) return `$${Math.round(n / 1000)}K`;
  return formatUsd(n);
}

/* ------------------------------------------------------------ procurement */

type RfqRow = RfqLike & { id: string; source?: string | null };

export interface ProcurementSummary {
  openRfqs: number;
  closingToday: number;
  fromEmailThisWeek: number;
  bidsToday: number;
  bidVendorsToday: number;
  awaitingPick: number;
  spendThisMonth: number;
}

const sameUtcDay = (a: number, b: number) => Math.floor(a / DAY_MS) === Math.floor(b / DAY_MS);

/** Bidding is over, at least one vendor quoted, and nobody has been picked. */
export function isAwaitingPick(rfq: RfqLike, hasQuotes: boolean, now: number = Date.now()): boolean {
  const d = deriveRfqStatus(rfq, now);
  return (d.status === 'MY_APPROVAL' || d.status === 'CLOSED') && (rfq.allocated_quantity ?? 0) <= 0 && hasQuotes;
}

export function procurementSummary(
  input: {
    rfqs: RfqRow[];
    quotes: Array<{ rfq_id?: string | null; carrier_id?: string | null; submitted_at?: string | null; created_at?: string | null }>;
    awards: Array<{ awarded_rate?: number | null; allocated_quantity?: number | null; awarded_at?: string | null; created_at?: string | null }>;
    emails: Array<{ status?: string | null; receivedAt?: string | null }>;
  },
  nowInput: number | Date = Date.now(),
): ProcurementSummary {
  const now = new Date(nowInput).getTime();
  const derived = input.rfqs.map((rfq) => ({ rfq, d: deriveRfqStatus(rfq, now) }));
  const open = derived.filter((r) => r.d.bidsOpen);
  const quotedRfqs = new Set(input.quotes.map((q) => q.rfq_id));
  const quotesToday = input.quotes.filter((q) => {
    const at = new Date(q.submitted_at ?? q.created_at ?? '').getTime();
    return !Number.isNaN(at) && sameUtcDay(at, now);
  });
  const month = new Date(now);
  const monthStart = Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1);

  return {
    openRfqs: open.length,
    closingToday: open.filter((r) => r.d.deadlineMs !== null && sameUtcDay(r.d.deadlineMs, now)).length,
    fromEmailThisWeek: input.emails.filter((e) => {
      const at = new Date(e.receivedAt ?? '').getTime();
      return (e.status === 'rfq_created' || e.status === 'needs_review') && !Number.isNaN(at) && now - at < 7 * DAY_MS && at <= now;
    }).length,
    bidsToday: quotesToday.length,
    bidVendorsToday: new Set(quotesToday.map((q) => q.carrier_id)).size,
    // Bidding is over, at least one vendor quoted, and nobody has been picked.
    awaitingPick: derived.filter((r) => isAwaitingPick(r.rfq, quotedRfqs.has(r.rfq.id), now)).length,
    spendThisMonth: Math.round(input.awards.reduce((sum, a) => {
      const at = new Date(a.awarded_at ?? a.created_at ?? '').getTime();
      if (Number.isNaN(at) || at < monthStart || at > now) return sum;
      return sum + (Number(a.awarded_rate) || 0) * (Number(a.allocated_quantity) || 0);
    }, 0)),
  };
}

/* ----------------------------------------------------------- module tiles */

export type ModuleHealth = 'healthy' | 'warning' | 'critical';

export interface ModuleTile {
  id: 'lanewatch' | 'procurement';
  name: string;
  path: string;
  status: ModuleHealth;
  metrics: Array<{ label: string; value: string | number; subLabel?: string }>;
  alerts: number;
  lastUpdated: string;
  footerNote: string;
}

export function laneWatchTile(
  summary: TrackingSummary,
  incidents: { actNow: number; watch: number; topTitle: string | null; alertsSentToday: number },
): ModuleTile {
  return {
    id: 'lanewatch',
    name: 'LaneWatch',
    path: '/tracking',
    status: incidents.actNow > 0 ? 'critical' : incidents.watch > 0 ? 'warning' : 'healthy',
    metrics: [
      { label: 'Containers in motion', value: summary.inMotion.total, subLabel: `${summary.inMotion.ocean} ocean · ${summary.inMotion.air} air` },
      { label: 'Cargo value on the water', value: formatUsdCompact(summary.cargoValueOnWater) },
      { label: 'At risk right now', value: summary.atRiskCount, subLabel: `${formatUsdCompact(summary.atRiskValue)} cargo value` },
      { label: 'Customer alerts sent today', value: incidents.alertsSentToday },
      { label: 'Arriving this week', value: summary.arrivingThisWeek },
    ],
    alerts: incidents.actNow,
    lastUpdated: 'Live',
    footerNote: incidents.topTitle ?? 'No live incidents on your lanes',
  };
}

export function procurementTile(summary: ProcurementSummary, best: LaneSaving | null): ModuleTile {
  return {
    id: 'procurement',
    name: 'Procurement',
    path: '/procurement',
    status: summary.awaitingPick > 0 || summary.closingToday > 0 ? 'warning' : 'healthy',
    metrics: [
      { label: 'Open RFQs', value: summary.openRfqs, subLabel: `${summary.closingToday} closing today` },
      { label: 'RFQs created from email this week', value: summary.fromEmailThisWeek },
      { label: 'Bids received today', value: summary.bidsToday, subLabel: `from ${summary.bidVendorsToday} vendor${summary.bidVendorsToday === 1 ? '' : 's'}` },
      { label: 'Waiting for your pick', value: summary.awaitingPick },
      { label: 'Spend booked this month', value: formatUsd(summary.spendThisMonth) },
    ],
    alerts: summary.awaitingPick,
    lastUpdated: 'Live',
    footerNote: best && best.changePct !== null
      ? `Best lane ${Math.abs(best.changePct)}% below past`
      : 'No lane below its past average yet',
  };
}

/* -------------------------------------------------------- personalization */

export const CT_LAYOUT_KEY = 'daistrix.ct.layout.v1';

export const CT_CARDS = [
  { id: 'kpi-ocean', label: 'Containers in ocean' },
  { id: 'kpi-value', label: 'Cargo value on the water' },
  { id: 'kpi-risk', label: 'Containers at risk' },
  { id: 'kpi-savings', label: 'Freight saved vs past rates' },
  { id: 'savings', label: 'Freight savings by lane' },
  { id: 'module-lanewatch', label: 'LaneWatch overview' },
  { id: 'module-procurement', label: 'Procurement overview' },
] as const;

export type CtCardId = (typeof CT_CARDS)[number]['id'];
export type CtLayout = Record<CtCardId, boolean>;

export function defaultLayout(): CtLayout {
  return Object.fromEntries(CT_CARDS.map((c) => [c.id, true])) as CtLayout;
}

/** Stored as one object keyed by user id. Anything unreadable falls back to everything on. */
export function readLayout(raw: string | null | undefined, userId: string): CtLayout {
  const layout = defaultLayout();
  if (!raw) return layout;
  try {
    const saved = JSON.parse(raw)?.[userId];
    if (saved && typeof saved === 'object') {
      for (const card of CT_CARDS) if (typeof saved[card.id] === 'boolean') layout[card.id] = saved[card.id];
    }
  } catch { /* corrupt value: keep defaults */ }
  return layout;
}

export function writeLayout(raw: string | null | undefined, userId: string, layout: CtLayout): string {
  let all: Record<string, unknown> = {};
  try { const parsed = raw ? JSON.parse(raw) : {}; if (parsed && typeof parsed === 'object') all = parsed; } catch { /* start clean */ }
  return JSON.stringify({ ...all, [userId]: layout });
}
