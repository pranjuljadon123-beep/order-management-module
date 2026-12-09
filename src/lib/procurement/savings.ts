import { baselineAverage, laneKey, laneParts, type BaselineRow } from './baseline';

/**
 * Savings against the customer's own past rates.
 *
 * A saving is the past container-weighted average minus the awarded rate,
 * times the containers actually awarded. A lane with no past data has no
 * saving: it is listed as "No past data" and left out of every total, because
 * a saving against nothing is a made-up number.
 */
export interface AwardInput {
  laneKey: string;
  awardedRatePerContainer: number;
  containers: number;
  awardedAt?: string | null;
}

export interface AwardSaving {
  pastAverage: number | null;
  newRate: number;
  /** Negative when the new rate is lower. One decimal. */
  changePct: number | null;
  /** Negative when the lane got more expensive. */
  saved: number | null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

export function savingsForAward(award: AwardInput, baseline: BaselineRow[]): AwardSaving {
  const past = baselineAverage(baseline, award.laneKey);
  if (!past) return { pastAverage: null, newRate: award.awardedRatePerContainer, changePct: null, saved: null };
  return {
    pastAverage: round2(past.average),
    newRate: award.awardedRatePerContainer,
    changePct: round1(((award.awardedRatePerContainer - past.average) / past.average) * 100),
    saved: round2((past.average - award.awardedRatePerContainer) * award.containers),
  };
}

export interface LaneSaving {
  laneKey: string;
  laneName: string;
  equipment: string;
  containers: number;
  pastAverage: number | null;
  /** Container-weighted across this lane's awards. */
  newRate: number;
  changePct: number | null;
  saved: number | null;
  baselineSpend: number | null;
  hasBaseline: boolean;
  /** Shown instead of numbers when there is nothing to compare against. */
  note: string | null;
}

export function laneSavings(awards: AwardInput[], baseline: BaselineRow[]): LaneSaving[] {
  const groups = new Map<string, AwardInput[]>();
  for (const a of awards) {
    if (!(a.containers > 0) || !(a.awardedRatePerContainer > 0)) continue;
    groups.set(a.laneKey, [...(groups.get(a.laneKey) ?? []), a]);
  }

  const out: LaneSaving[] = [];
  for (const [key, list] of groups) {
    const containers = list.reduce((sum, a) => sum + a.containers, 0);
    const spend = list.reduce((sum, a) => sum + a.containers * a.awardedRatePerContainer, 0);
    const newRate = round2(spend / containers);
    const past = baselineAverage(baseline, key);
    const parts = laneParts(key);
    out.push({
      laneKey: key,
      laneName: parts.name,
      equipment: parts.equipment,
      containers,
      pastAverage: past ? round2(past.average) : null,
      newRate,
      changePct: past ? round1(((newRate - past.average) / past.average) * 100) : null,
      saved: past ? round2(past.average * containers - spend) : null,
      baselineSpend: past ? round2(past.average * containers) : null,
      hasBaseline: Boolean(past),
      note: past ? null : 'No past data',
    });
  }
  // Biggest saving first; lanes with nothing to compare against last.
  return out.sort((a, b) => (b.saved ?? -Infinity) - (a.saved ?? -Infinity));
}

export function totalSavings(lanes: LaneSaving[]): {
  saved: number; baselineSpend: number; percent: number; containers: number; lanes: number;
} {
  const counted = lanes.filter((l) => l.hasBaseline);
  const saved = counted.reduce((sum, l) => sum + (l.saved ?? 0), 0);
  const baselineSpend = counted.reduce((sum, l) => sum + (l.baselineSpend ?? 0), 0);
  return {
    saved: round2(saved),
    baselineSpend: round2(baselineSpend),
    percent: baselineSpend > 0 ? round1((saved / baselineSpend) * 100) : 0,
    containers: counted.reduce((sum, l) => sum + l.containers, 0),
    lanes: counted.length,
  };
}

/** Rows as stored by the awards and rfq_lanes tables, reduced to what the maths needs. */
export function awardsToInputs(
  awards: Array<{ lane_id?: string | null; awarded_rate?: number | null; allocated_quantity?: number | null; awarded_at?: string | null; created_at?: string | null; status?: string | null }>,
  lanes: Array<{ id: string; origin_city?: string | null; destination_city?: string | null; equipment_type?: string | null }>,
): AwardInput[] {
  const byId = new Map(lanes.map((l) => [l.id, l]));
  return awards.flatMap((a) => {
    const lane = a.lane_id ? byId.get(a.lane_id) : undefined;
    if (!lane || a.status === 'terminated') return [];
    return [{
      laneKey: laneKey(lane.origin_city ?? '', lane.destination_city ?? '', lane.equipment_type ?? ''),
      awardedRatePerContainer: Number(a.awarded_rate) || 0,
      containers: Number(a.allocated_quantity) || 0,
      awardedAt: a.awarded_at ?? a.created_at ?? null,
    }];
  });
}

/** The lane with the steepest drop against its past average. */
export function bestLane(lanes: LaneSaving[]): LaneSaving | null {
  return lanes
    .filter((l) => l.hasBaseline && (l.changePct ?? 0) < 0)
    .sort((a, b) => (a.changePct ?? 0) - (b.changePct ?? 0))[0] ?? null;
}

export function formatUsd(amount: number): string {
  const rounded = Math.round(amount);
  return `${rounded < 0 ? '-' : ''}$${Math.abs(rounded).toLocaleString('en-US')}`;
}

/** "-10%" / "+3.8%", always with the sign. */
export function formatChange(pct: number): string {
  const text = Number.isInteger(pct) ? String(Math.abs(pct)) : Math.abs(pct).toFixed(1);
  return `${pct > 0 ? '+' : pct < 0 ? '-' : ''}${text}%`;
}

export function bestLaneText(lane: LaneSaving | null): string {
  if (!lane || lane.pastAverage === null || lane.changePct === null) return 'No lane below its past average yet';
  return `${lane.laneName} · ${formatUsd(lane.pastAverage)} → ${formatUsd(lane.newRate)} (${formatChange(lane.changePct)})`;
}

/** The words on the savings card, so the card itself adds nothing up. */
export function savingsCardText(
  lanes: LaneSaving[],
  total: ReturnType<typeof totalSavings>,
  baseline: { label: string; containers: number; lanes: number; firstMonth: string | null },
  shown = 4,
): { tiles: LaneSaving[]; subtitle: string; note: string | null; totalLine: string } {
  const booked = lanes.filter((l) => l.hasBaseline);
  const tiles = booked.slice(0, shown);
  const dearer = booked.filter((l) => (l.saved ?? 0) < 0).map((l) => l.laneName);
  const noteParts: string[] = [];
  if (booked.length > tiles.length) noteParts.push(`Showing ${tiles.length} of ${booked.length} booked lanes`);
  if (dearer.length) noteParts.push(`${dearer.join(', ')} cost more than before`);
  const below = total.percent >= 0 ? 'below' : 'above';
  return {
    tiles,
    subtitle: baseline.firstMonth
      ? `Baseline: ${baseline.label}, ${baseline.containers} containers across ${baseline.lanes} lanes`
      : 'Upload past shipments to measure savings against your own rates',
    note: noteParts.length ? `${noteParts.join(' · ')}.` : null,
    totalLine: total.containers > 0
      ? `${Math.abs(total.percent)}% ${below} what the same ${total.containers} containers cost before`
      : 'No awarded lanes with past data yet',
  };
}
