import { findPorts, type EquipmentType } from './ports';

/**
 * Browser-side fallback for reading a booking request out of an email.
 *
 * The backend will read the real mailbox and return this same shape. Until
 * then this parser handles how freight requests are actually written. It
 * never guesses a field it cannot find: anything absent is listed in
 * `missing`, and an RFQ with something missing is held for a person.
 */
export interface BookingEmail {
  from: string;
  subject: string;
  body: string;
  receivedAt: string;
}

export interface ParsedBooking {
  origin: string | null;
  destination: string | null;
  /** YYYY-MM-DD */
  readyDate: string | null;
  equipment: Array<{ type: EquipmentType; qty: number }>;
  weightPerContainerTonnes: number | null;
  commodity: string | null;
  incoterm: string | null;
  /** ISO datetime */
  bidDeadline: string | null;
  missing: string[];
  /** 0 to 1: share of the fields that were found. */
  confidence: number;
}

/** Fields without which an RFQ cannot go to vendors. */
export const REQUIRED_FIELDS = ['origin', 'destination', 'readyDate', 'equipment'] as const;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RX = '(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*';
const WORD_NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};
const IST_OFFSET_MIN = 330;
const DAY_MS = 86_400_000;

const pad = (n: number) => String(n).padStart(2, '0');

/* ------------------------------------------------------------------- lane */

function parseLane(text: string): { origin: string | null; destination: string | null } {
  const ports = findPorts(text);
  for (let i = 0; i < ports.length - 1; i += 1) {
    const a = ports[i];
    const b = ports[i + 1];
    if (a.name === b.name) continue;
    const between = text.slice(a.end, b.index);
    if (/^[\s,)(]*(to|->|→|–|-|>)[\s,(]*$/i.test(between)) return { origin: a.name, destination: b.name };
  }
  const from = ports.find((p) => /\b(from|ex|pol)[\s:]*$/i.test(text.slice(Math.max(0, p.index - 8), p.index)));
  const to = ports.find((p) => p.name !== from?.name && /\b(to|pod)[\s:]*$/i.test(text.slice(Math.max(0, p.index - 6), p.index)));
  if (from || to) return { origin: from?.name ?? null, destination: to?.name ?? null };
  const distinct = ports.filter((p, i) => ports.findIndex((q) => q.name === p.name) === i);
  if (distinct.length >= 2) return { origin: distinct[0].name, destination: distinct[1].name };
  return { origin: distinct[0]?.name ?? null, destination: null };
}

/* -------------------------------------------------------------- equipment */

function equipmentType(size: string, suffix: string | undefined, reefer: boolean): EquipmentType {
  const s = (suffix ?? '').toLowerCase().replace(/\s+/g, '');
  const isReefer = reefer || /^(rf|reefer|ref)/.test(s);
  if (size === '20') return isReefer ? '20RF' : '20GP';
  if (isReefer) return '40RF';
  return /^(hc|hq|highcube)/.test(s) ? '40HC' : '40GP';
}

function parseEquipment(text: string): Array<{ type: EquipmentType; qty: number }> {
  const reefer = /\b(reefers?|refrigerated)\b/i.test(text);
  const totals = new Map<EquipmentType, number>();
  const add = (type: EquipmentType, qty: number) => totals.set(type, (totals.get(type) ?? 0) + qty);

  const qtyRx = new RegExp(
    `\\b(\\d{1,3}|${Object.keys(WORD_NUM).join('|')})\\s*(x|×|\\*)?\\s*(20|40)\\s*('|’|ft\\.?|feet|foot|footers?)?\\s*-?\\s*(hc|hq|high\\s*cube|gp|dv|std|standard|rf|reefers?)?\\b`,
    'gi',
  );
  let m: RegExpExecArray | null;
  const used: Array<[number, number]> = [];
  while ((m = qtyRx.exec(text)) !== null) {
    const [, qtyRaw, sep, size, unit, suffix] = m;
    // "12 40" on its own is not a container count: need an x, a unit or a type.
    if (!sep && !unit && !suffix) continue;
    const qty = WORD_NUM[qtyRaw.toLowerCase()] ?? Number(qtyRaw);
    if (!(qty > 0)) continue;
    add(equipmentType(size, suffix, reefer), qty);
    used.push([m.index, m.index + m[0].length]);
  }

  // A bare "20ft" or "40' HC" with no count means one container.
  const bareRx = /\b(20|40)\s*('|’|ft\.?|feet|foot|footers?)\s*-?\s*(hc|hq|high\s*cube|gp|dv|std|standard|rf|reefers?)?\b|\b(20|40)\s*(hc|hq|gp|dv|rf)\b/gi;
  while ((m = bareRx.exec(text)) !== null) {
    const start = m.index;
    if (used.some(([a, b]) => start >= a && start < b)) continue;
    add(equipmentType(m[1] ?? m[4], m[3] ?? m[5], reefer), 1);
  }

  return [...totals.entries()].map(([type, qty]) => ({ type, qty }));
}

/* ----------------------------------------------------------------- weight */

function parseWeight(text: string): number | null {
  const m = text.match(/(\d[\d,]*(?:\.\d+)?)\s*(kgs?|kilos?|tonnes?|tons?|mt|t)\b(?!\w)/i);
  if (!m) return null;
  const value = Number(m[1].replace(/,/g, ''));
  if (!(value > 0)) return null;
  const tonnes = /^k/i.test(m[2]) ? value / 1000 : value;
  return Math.round(tonnes * 1000) / 1000;
}

/* ------------------------------------------------------------------ dates */

function resolveYear(month: number, day: number, received: Date): string {
  let year = received.getUTCFullYear();
  // A date well behind the email is next year's: "first week Jan" written in December.
  if (Date.UTC(year, month, day) < received.getTime() - 30 * DAY_MS) year += 1;
  return `${year}-${pad(month + 1)}-${pad(day)}`;
}

function parseDate(text: string, received: Date): string | null {
  let m = text.match(new RegExp(`\\b(first|1st|second|2nd|third|3rd|fourth|4th|last)\\s+week\\s+(?:of\\s+)?${MONTH_RX}`, 'i'));
  if (m) {
    const week = m[1].toLowerCase();
    const day = /first|1st/.test(week) ? 1 : /second|2nd/.test(week) ? 8 : /third|3rd/.test(week) ? 15 : /fourth|4th/.test(week) ? 22 : 24;
    return resolveYear(MONTHS.indexOf(m[2].toLowerCase().slice(0, 3)), day, received);
  }
  m = text.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RX}\\.?(?:,?\\s+(\\d{4}))?`, 'i'));
  if (m) {
    const month = MONTHS.indexOf(m[2].toLowerCase().slice(0, 3));
    const day = Number(m[1]);
    if (day >= 1 && day <= 31) return m[3] ? `${m[3]}-${pad(month + 1)}-${pad(day)}` : resolveYear(month, day, received);
  }
  m = text.match(new RegExp(`\\b${MONTH_RX}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'i'));
  if (m) {
    const day = Number(m[2]);
    if (day >= 1 && day <= 31) return resolveYear(MONTHS.indexOf(m[1].toLowerCase().slice(0, 3)), day, received);
  }
  // dd/mm, the way it is written in India.
  m = text.match(/\b(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?\b/);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]) - 1;
    if (day >= 1 && day <= 31 && month >= 0 && month <= 11) {
      if (m[3]) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${pad(month + 1)}-${pad(day)}`;
      return resolveYear(month, day, received);
    }
  }
  return null;
}

function parseTime(text: string): { h: number; min: number } | null {
  let m = text.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i);
  if (m) {
    let h = Number(m[1]) % 12;
    if (/pm/i.test(m[3])) h += 12;
    return { h, min: Number(m[2] ?? 0) };
  }
  m = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (m) return { h: Number(m[1]), min: Number(m[2]) };
  if (/\b(eod|end of day|cob)\b/i.test(text)) return { h: 18, min: 0 };
  if (/\bnoon\b/i.test(text)) return { h: 12, min: 0 };
  return null;
}

/** Wall-clock time in India for a given calendar day, as a UTC instant. */
function istInstant(dateIso: string, h: number, min: number): string {
  const [y, mo, d] = dateIso.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d, h, min) - IST_OFFSET_MIN * 60_000).toISOString();
}

function istDate(instant: Date, addDays = 0): string {
  const shifted = new Date(instant.getTime() + IST_OFFSET_MIN * 60_000 + addDays * DAY_MS);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

const DEADLINE_RX = /\b(?:rates?|quotes?|quotations?|bids?|offers?|revert|respond|reply|response)\b[^.\n]*?\b(?:by|before|within)\s+([^.\n]+)/i;

function parseDeadline(clause: string | null, received: Date): string | null {
  if (!clause) return null;
  const within = clause.match(/^(\d{1,3})\s*(hours?|hrs?|days?)/i);
  if (within) {
    const hours = /day/i.test(within[2]) ? Number(within[1]) * 24 : Number(within[1]);
    return new Date(received.getTime() + hours * 3_600_000).toISOString();
  }
  const time = parseTime(clause) ?? { h: 18, min: 0 };
  if (/\btomorrow\b/i.test(clause)) return istInstant(istDate(received, 1), time.h, time.min);
  if (/\b(today|tonight|eod|cob)\b/i.test(clause)) return istInstant(istDate(received), time.h, time.min);
  // Strip the time first so "5 pm" is not read as a day of the month.
  const date = parseDate(clause.replace(/\b\d{1,2}(?:[:.]\d{2})?\s*(am|pm)\b/gi, ' '), received);
  if (date) return istInstant(date, time.h, time.min);
  return null;
}

/* -------------------------------------------------------------- commodity */

function parseCommodity(body: string): string | null {
  let m = body.match(/\b(?:commodity|cargo|goods|product)\s*[:-]\s*([^.\n]+)/i);
  if (m) return m[1].trim();
  const sentences = body.split(/(?<=[.!?])\s+|\n+/);
  for (const sentence of sentences) {
    m = sentence.match(/^([A-Za-z][A-Za-z /&-]{2,60}?),?\s+(?:approx\.?|approximately|about|around|appx\.?)?\s*\d[\d,.]*\s*(?:kgs?|tonnes?|tons?|mt|t)\b/i);
    if (m && !/\b(quote|please|need|ready|rates?)\b/i.test(m[1])) return m[1].trim();
  }
  return null;
}

/* ------------------------------------------------------------------- main */

export function parseBookingEmail(email: BookingEmail): ParsedBooking {
  const received = Number.isNaN(new Date(email.receivedAt).getTime()) ? new Date() : new Date(email.receivedAt);
  const subject = String(email.subject ?? '');
  const body = String(email.body ?? '');
  const all = `${subject}\n${body}`;

  const lane = parseLane(body);
  const laneFromSubject = lane.origin && lane.destination ? lane : parseLane(subject);
  const origin = lane.origin ?? laneFromSubject.origin;
  const destination = lane.destination ?? laneFromSubject.destination;

  // The subject usually repeats the body. Read one, not both, or 2 becomes 4.
  const bodyEquipment = parseEquipment(body);
  const equipment = bodyEquipment.length ? bodyEquipment : parseEquipment(subject);

  const deadlineMatch = all.match(DEADLINE_RX);
  const bidDeadline = parseDeadline(deadlineMatch ? deadlineMatch[1] : null, received);

  // Take the deadline sentence out before looking for the ready date.
  const withoutDeadline = (text: string) => (deadlineMatch ? text.replace(deadlineMatch[0], ' ') : text);
  const readyClause = withoutDeadline(body).match(/\b(?:ready|pick\s*up|pickup|loading|stuffing|available)\b[^.\n]*/i);
  const readyDate =
    (readyClause ? parseDate(readyClause[0], received) : null)
    ?? parseDate(withoutDeadline(body), received)
    ?? parseDate(withoutDeadline(subject), received);

  const weightPerContainerTonnes = parseWeight(body) ?? parseWeight(subject);
  const commodity = parseCommodity(body);
  const incotermMatch = all.match(/\b(EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)\b/i);
  const incoterm = incotermMatch ? incotermMatch[1].toUpperCase() : null;

  const missing: string[] = [];
  if (!origin) missing.push('origin');
  if (!destination) missing.push('destination');
  if (!readyDate) missing.push('readyDate');
  if (equipment.length === 0) missing.push('equipment');
  if (weightPerContainerTonnes === null) missing.push('weight');

  const found = [origin, destination, readyDate, equipment.length ? 'x' : null, weightPerContainerTonnes, commodity, incoterm, bidDeadline]
    .filter((v) => v !== null && v !== undefined).length;

  return {
    origin, destination, readyDate, equipment, weightPerContainerTonnes, commodity, incoterm, bidDeadline,
    missing,
    confidence: Math.round((found / 8) * 100) / 100,
  };
}

const MISSING_LABELS: Record<string, string> = {
  origin: 'origin', destination: 'destination', readyDate: 'ready date', equipment: 'container type', weight: 'weight',
};

/** "weight missing" / "origin and ready date missing", for the review toast. */
export function missingText(missing: string[]): string {
  const names = missing.map((m) => MISSING_LABELS[m] ?? m);
  if (names.length === 0) return 'nothing missing';
  if (names.length === 1) return `${names[0]} missing`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} missing`;
}

export function equipmentText(equipment: Array<{ type: string; qty: number }>): string {
  return equipment.map((e) => `${e.qty}x${e.type}`).join(' + ');
}

export const SAMPLE_BOOKING_EMAIL = {
  from: 'ravi.mehta@acmepharma.in',
  subject: 'Need 2x40HC Nhava Sheva to Jebel Ali, 12 Dec',
  body: "Hi all, please quote for 2 x 40' HC, Nhava Sheva to Jebel Ali, cargo ready 12 Dec. Pharma packaging material, approx 18 t per container. FOB. Need rates by tomorrow 5 pm. Thanks, Ravi",
};
