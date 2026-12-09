import { formatUsd } from '@/lib/procurement/savings';
import { laneParts, type BaselineRow } from '@/lib/procurement/baseline';
import { laneKey } from '@/lib/procurement/baseline';

/**
 * The agents listed in the Copilot. In this build each "last run" line is
 * worked out from the data already in the app; real scheduling runs on the
 * backend. An agent only reports: it never sends, awards or disputes.
 */
export const AGENTS = [
  { id: 'email_rfq', name: 'Email RFQ agent', does: 'Turns booking emails into RFQs' },
  { id: 'disruption', name: 'Disruption watcher', does: 'Checks incidents against your containers' },
  { id: 'invoice_audit', name: 'Invoice auditor', does: 'Checks invoices against awards and rate cards' },
  { id: 'vendor_chaser', name: 'Vendor chaser', does: 'Nudges invited vendors who have not bid' },
  { id: 'detention_guard', name: 'Detention guard', does: 'Flags containers near their free-day limit' },
  { id: 'rate_watcher', name: 'Rate watcher', does: 'Tracks rate moves on your lanes' },
] as const;

export type AgentId = (typeof AGENTS)[number]['id'];
export type AgentState = Record<AgentId, boolean>;

export const AGENTS_KEY = 'daistrix.copilot.agents.v1';

export function readAgentState(raw: string | null | undefined): AgentState {
  const state = Object.fromEntries(AGENTS.map((a) => [a.id, true])) as AgentState;
  try {
    const saved = raw ? JSON.parse(raw) : null;
    if (saved && typeof saved === 'object') {
      for (const a of AGENTS) if (typeof saved[a.id] === 'boolean') state[a.id] = saved[a.id];
    }
  } catch { /* unreadable: every agent on */ }
  return state;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The lane whose latest month moved most against the month before. */
export function biggestRateMove(baseline: BaselineRow[]): { lane: string; equipment: string; changePct: number } | null {
  const months = [...new Set(baseline.map((r) => r.month))].sort();
  if (months.length < 2) return null;
  const [prev, last] = months.slice(-2);
  const lanes = new Map<string, { prev?: number; last?: number }>();
  for (const r of baseline) {
    if (r.month !== prev && r.month !== last) continue;
    const key = laneKey(r.origin, r.destination, r.equipment);
    const row = lanes.get(key) ?? {};
    row[r.month === prev ? 'prev' : 'last'] = r.rate_per_container;
    lanes.set(key, row);
  }
  let best: { lane: string; equipment: string; changePct: number } | null = null;
  for (const [key, v] of lanes) {
    if (!v.prev || !v.last) continue;
    const changePct = Math.round(((v.last - v.prev) / v.prev) * 1000) / 10;
    if (!best || Math.abs(changePct) > Math.abs(best.changePct)) {
      const p = laneParts(key);
      best = { lane: p.name, equipment: p.equipment, changePct };
    }
  }
  return best;
}

export interface AgentInput {
  emails: Array<{ status?: string | null; receivedAt?: string | null }>;
  signalsScanned: number;
  confirmedIncidents: number;
  watchIncidents: number;
  containersAtRisk: number;
  invoicesChecked: number;
  overchargedCount: number;
  overchargedTotal: number;
  /** Open RFQs with the vendors invited and the vendors who have bid. */
  openRfqs: Array<{ invited: string[]; bidders: string[] }>;
  /** Days already used against the free days agreed for each delayed container. */
  containers: Array<{ container: string; daysUsed: number; freeDays: number }>;
  baseline: BaselineRow[];
  now?: Date;
}

export function agentSummaries(input: AgentInput): Record<AgentId, string> {
  const now = (input.now ?? new Date()).getTime();
  const week = input.emails.filter((e) => {
    const at = new Date(e.receivedAt ?? '').getTime();
    return !Number.isNaN(at) && now - at < 7 * 86_400_000 && at <= now;
  });
  const created = week.filter((e) => e.status === 'rfq_created').length;
  const review = week.filter((e) => e.status === 'needs_review').length;
  const ignored = week.filter((e) => e.status === 'ignored').length;

  const silent = input.openRfqs.reduce((sum, r) => sum + r.invited.filter((id) => !r.bidders.includes(id)).length, 0);
  const chased = input.openRfqs.filter((r) => r.invited.some((id) => !r.bidders.includes(id))).length;

  const near = input.containers.filter((c) => c.freeDays - c.daysUsed <= 3);
  const move = biggestRateMove(input.baseline);

  return {
    email_rfq: `${plural(created, 'RFQ')} created from email this week, ${review} waiting for review${ignored ? `, ${ignored} ignored` : ''}`,
    disruption: `${plural(input.signalsScanned, 'signal')} read; ${plural(input.confirmedIncidents, 'confirmed incident')} touching ${plural(input.containersAtRisk, 'container')}${input.watchIncidents ? `, ${input.watchIncidents} unconfirmed held back` : ''}`,
    invoice_audit: input.overchargedCount
      ? `${plural(input.invoicesChecked, 'invoice')} checked; ${input.overchargedCount} overcharged by ${formatUsd(input.overchargedTotal)}`
      : `${plural(input.invoicesChecked, 'invoice')} checked; none above the agreed amount`,
    vendor_chaser: silent
      ? `${plural(silent, 'vendor')} yet to bid on ${plural(chased, 'open RFQ')}; reminders drafted, none sent`
      : 'Every invited vendor has bid on your open RFQs',
    detention_guard: near.length
      ? `${plural(near.length, 'container')} within 3 days of the free-day limit: ${near.map((c) => c.container).slice(0, 3).join(', ')}`
      : 'No container is near its free-day limit',
    rate_watcher: move
      ? `${move.lane} ${move.equipment} ${move.changePct >= 0 ? 'up' : 'down'} ${Math.abs(move.changePct)}% on the month before`
      : 'Not enough past rates to compare yet',
  };
}
