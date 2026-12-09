import { canonicalPort, normalizeEquipment } from './ports';

/**
 * The customer's own past rates: what they paid per container, by month and
 * lane. Every saving shown in the product is measured against this and
 * nothing else.
 */
export interface BaselineRow {
  /** YYYY-MM */
  month: string;
  origin: string;
  destination: string;
  equipment: string;
  containers: number;
  rate_per_container: number;
  currency: string;
}

const HEADERS = ['month', 'origin', 'destination', 'equipment', 'containers', 'rate_per_container', 'currency'] as const;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Accepts 2026-05, 05/2026, May 2026 and May-26. Returns YYYY-MM or null. */
export function normalizeMonth(raw: string): string | null {
  const t = String(raw ?? '').trim().toLowerCase();
  let m = t.match(/^(\d{4})[-/](\d{1,2})$/);
  if (m) return validMonth(Number(m[1]), Number(m[2]));
  m = t.match(/^(\d{1,2})[-/](\d{4})$/);
  if (m) return validMonth(Number(m[2]), Number(m[1]));
  m = t.match(/^([a-z]{3})[a-z]*[\s-]+(\d{2}|\d{4})$/);
  if (m) {
    const idx = MONTHS.indexOf(m[1]);
    const year = m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2]);
    return idx >= 0 ? validMonth(year, idx + 1) : null;
  }
  return null;
}

function validMonth(year: number, month: number): string | null {
  if (!(year >= 2000 && year <= 2100) || !(month >= 1 && month <= 12)) return null;
  return `${year}-${String(month).padStart(2, '0')}`;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { cur += '"'; i += 1; } else quoted = !quoted;
    } else if (ch === ',' && !quoted) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

export function parseBaselineCsv(text: string): { rows: BaselineRow[]; errors: Array<{ row: number; message: string }> } {
  const rows: BaselineRow[] = [];
  const errors: Array<{ row: number; message: string }> = [];
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const headerIndex = lines.findIndex((l) => l.trim().length > 0);
  if (headerIndex < 0) return { rows, errors: [{ row: 1, message: 'The file is empty.' }] };

  const header = splitCsvLine(lines[headerIndex]).map((h) => h.toLowerCase().replace(/\s+/g, '_'));
  const missing = HEADERS.filter((h) => !header.includes(h));
  if (missing.length) {
    return { rows, errors: [{ row: headerIndex + 1, message: `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.` }] };
  }
  const col = (cells: string[], name: string) => cells[header.indexOf(name)] ?? '';

  for (let i = headerIndex + 1; i < lines.length; i += 1) {
    if (!lines[i].trim()) continue;
    const rowNo = i + 1;
    const cells = splitCsvLine(lines[i]);
    const month = normalizeMonth(col(cells, 'month'));
    const origin = canonicalPort(col(cells, 'origin'));
    const destination = canonicalPort(col(cells, 'destination'));
    const equipment = normalizeEquipment(col(cells, 'equipment'));
    const containers = Number(col(cells, 'containers').replace(/,/g, ''));
    const rate = Number(col(cells, 'rate_per_container').replace(/[$,\s]/g, ''));
    const currency = (col(cells, 'currency') || 'USD').toUpperCase();

    const problems: string[] = [];
    if (!month) problems.push('month must look like 2026-05 or May 2026');
    if (!origin) problems.push('origin is empty');
    if (!destination) problems.push('destination is empty');
    if (!equipment) problems.push('equipment is empty');
    if (!Number.isFinite(containers) || containers <= 0 || !Number.isInteger(containers)) problems.push('containers must be a whole number above 0');
    if (!Number.isFinite(rate) || rate <= 0) problems.push('rate_per_container must be a number above 0');
    if (!/^[A-Z]{3}$/.test(currency)) problems.push('currency must be a 3-letter code');

    if (problems.length || !month) { errors.push({ row: rowNo, message: problems.join('; ') }); continue; }
    rows.push({ month, origin, destination, equipment, containers, rate_per_container: rate, currency });
  }
  return { rows, errors };
}

/** One key per lane and container type, whatever the ports were called. */
export function laneKey(origin: string, destination: string, equipment: string): string {
  return `${canonicalPort(origin)}|${canonicalPort(destination)}|${normalizeEquipment(equipment)}`;
}

export function laneParts(key: string): { origin: string; destination: string; equipment: string; name: string } {
  const [origin = '', destination = '', equipment = ''] = key.split('|');
  return { origin, destination, equipment, name: `${origin} → ${destination}` };
}

const keyOf = (r: BaselineRow) => laneKey(r.origin, r.destination, r.equipment);

/** Container-weighted average: a month with 40 boxes counts more than one with 4. */
export function baselineAverage(
  rows: BaselineRow[],
  key: string,
): { average: number; containers: number; months: number } | null {
  const mine = rows.filter((r) => keyOf(r) === key);
  const containers = mine.reduce((sum, r) => sum + r.containers, 0);
  if (containers <= 0) return null;
  const spend = mine.reduce((sum, r) => sum + r.containers * r.rate_per_container, 0);
  return { average: spend / containers, containers, months: new Set(mine.map((r) => r.month)).size };
}

export function formatMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const name = MONTHS[(m || 1) - 1] ?? '';
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${y}`;
}

export function baselineSummary(rows: BaselineRow[]): {
  firstMonth: string | null; lastMonth: string | null; label: string; containers: number; lanes: number;
} {
  const months = [...new Set(rows.map((r) => r.month))].sort();
  const firstMonth = months[0] ?? null;
  const lastMonth = months[months.length - 1] ?? null;
  return {
    firstMonth,
    lastMonth,
    label: firstMonth && lastMonth ? `${formatMonth(firstMonth)} to ${formatMonth(lastMonth)}` : 'No past shipments uploaded',
    containers: rows.reduce((sum, r) => sum + r.containers, 0),
    lanes: new Set(rows.map(keyOf)).size,
  };
}
