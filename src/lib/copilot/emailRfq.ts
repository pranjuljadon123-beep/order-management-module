import { parseBookingEmail, equipmentText, type ParsedBooking } from '@/lib/procurement/emailIntake';
import { canonicalPort, normalizeEquipment, type EquipmentType } from '@/lib/procurement/ports';
import { baselineAverage, laneKey, type BaselineRow } from '@/lib/procurement/baseline';
import { formatUsd } from '@/lib/procurement/savings';

/**
 * Email to RFQ inside the Copilot chat. A pasted or forwarded email becomes a
 * draft the user can read and change; only the button on the card creates it.
 */
export interface PastedEmail { from: string; subject: string; body: string }

const header = (text: string, name: string) => text.match(new RegExp(`^\\s*${name}\\s*:\\s*(.+)$`, 'im'))?.[1]?.trim() ?? '';

/** Vendor group named in the request, such as "my Gulf vendors". */
export function vendorTagIn(text: string, tags: string[]): string | null {
  const m = text.match(/\b(?:my|our|the)\s+([A-Za-z][\w-]*)\s+(?:vendors|carriers|forwarders)\b/i);
  if (!m) return null;
  return tags.find((t) => t.toLowerCase() === m[1].toLowerCase()) ?? null;
}

/**
 * Is this chat message "create an RFQ from this email"? Returns the email
 * when it is, null when the message should go to the assistant as usual.
 */
export function detectEmailRfqRequest(text: string, tags: string[] = []): { email: PastedEmail; vendorTag: string | null } | null {
  const raw = String(text ?? '');
  const asksForRfq = /\brfq\b/i.test(raw) && /\b(create|make|raise|send|start|draft|new|turn)\b/i.test(raw);
  const looksLikeEmail = /^\s*(from|subject)\s*:/im.test(raw) || /\bemail\b|\bforward/i.test(raw) || raw.includes('\n');
  if (!asksForRfq || !looksLikeEmail || raw.trim().length < 60) return null;

  const lines = raw.split('\n');
  // The first line is usually the instruction ("Create an RFQ from this email:"), not the email.
  const instructionFirst = lines.length > 1 && /\brfq\b/i.test(lines[0]);
  const emailText = (instructionFirst ? lines.slice(1) : lines).join('\n').trim() || raw;
  const body = emailText.split('\n').filter((l) => !/^\s*(from|to|cc|subject|date|sent)\s*:/i.test(l)).join('\n').trim();
  const email = { from: header(emailText, 'from'), subject: header(emailText, 'subject'), body: body || emailText };

  const parsed = parseBookingEmail({ ...email, receivedAt: new Date().toISOString() });
  // Nothing recognisable in it: let the assistant handle the question instead.
  if (!parsed.origin && !parsed.destination && parsed.equipment.length === 0) return null;
  return { email, vendorTag: vendorTagIn(raw, tags) };
}

export interface RfqDraft {
  parsed: ParsedBooking;
  lane: string;
  equipment: string;
  cargoReady: string;
  weight: string;
  incoterm: string;
  bidsClose: string;
  vendorIds: string[];
  vendorLabel: string;
  pastAverage: string;
}

export interface DraftCarrier { id: string; name: string; tags?: string[] | null }

const dateText = (iso: string | null, withTime = false) => {
  if (!iso) return 'Not given';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Not given';
  return d.toLocaleString('en-GB', withTime
    ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }
    : { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) + (withTime ? ' IST' : '');
};

export function carriersForTag(carriers: DraftCarrier[], tag: string | null): DraftCarrier[] {
  if (!tag) return carriers;
  const tagged = carriers.filter((c) => (c.tags ?? []).some((t) => t.toLowerCase() === tag.toLowerCase()));
  return tagged.length ? tagged : carriers;
}

export function buildRfqDraft(input: {
  parsed: ParsedBooking;
  carriers: DraftCarrier[];
  vendorIds: string[];
  vendorTag: string | null;
  baseline: BaselineRow[];
  defaultBidWindowHours: number;
  now?: Date;
}): RfqDraft {
  const { parsed } = input;
  const chosen = input.carriers.filter((c) => input.vendorIds.includes(c.id));
  const first = parsed.equipment[0];
  const past = parsed.origin && parsed.destination && first
    ? baselineAverage(input.baseline, laneKey(parsed.origin, parsed.destination, first.type))
    : null;
  const close = parsed.bidDeadline
    ?? new Date((input.now ?? new Date()).getTime() + input.defaultBidWindowHours * 3_600_000).toISOString();
  const allChosen = chosen.length === input.carriers.length;
  return {
    parsed,
    lane: `${parsed.origin ?? 'Origin missing'} → ${parsed.destination ?? 'Destination missing'}`,
    equipment: parsed.equipment.length ? equipmentText(parsed.equipment) : 'Missing',
    cargoReady: dateText(parsed.readyDate ? `${parsed.readyDate}T00:00:00.000Z` : null),
    weight: parsed.weightPerContainerTonnes ? `${parsed.weightPerContainerTonnes} t per container` : 'Missing',
    incoterm: parsed.incoterm ?? 'Not given',
    bidsClose: dateText(close, true),
    vendorIds: chosen.map((c) => c.id),
    vendorLabel: `${chosen.length} ${input.vendorTag && !allChosen ? `${input.vendorTag} ` : ''}vendor${chosen.length === 1 ? '' : 's'}${chosen.length && chosen.length <= 5 ? `: ${chosen.map((c) => c.name).join(', ')}` : ''}`,
    pastAverage: past ? `${formatUsd(past.average)} per container over ${past.months} months` : 'No past data on this lane',
  };
}

/** A reply to the sender; shown as a draft, never sent from here. */
export function draftEmailReply(email: PastedEmail, parsed: ParsedBooking): string {
  const name = (email.from.split('@')[0] ?? '').split(/[._]/)[0];
  const hello = name ? `Hi ${name.charAt(0).toUpperCase()}${name.slice(1)},` : 'Hello,';
  const missing = parsed.missing.length
    ? `Before we go to vendors, could you confirm: ${parsed.missing.join(', ')}?`
    : `We have what we need: ${equipmentText(parsed.equipment)}, ${parsed.origin} to ${parsed.destination}, cargo ready ${dateText(`${parsed.readyDate}T00:00:00.000Z`)}. We are collecting quotes and will send you a ranked summary when bidding closes.`;
  return [hello, '', 'Thanks for the request.', missing, '', 'Regards,', 'Operations'].join('\n');
}

export function pastRatesText(parsed: ParsedBooking, baseline: BaselineRow[]): string {
  const first = parsed.equipment[0];
  if (!parsed.origin || !parsed.destination || !first) return 'I could not read a lane and container type from this email, so there is nothing to compare.';
  const past = baselineAverage(baseline, laneKey(parsed.origin, parsed.destination, first.type));
  if (!past) return `There are no past shipments on ${parsed.origin} → ${parsed.destination} ${first.type} in your baseline.`;
  return `On **${parsed.origin} → ${parsed.destination} ${first.type}** you paid **${formatUsd(past.average)}** per container on average, across ${past.containers} containers over ${past.months} months.`;
}

export interface BookingEdits { origin: string; destination: string; readyDate: string; equipmentType: string; qty: string; weight: string; incoterm: string }

export function editsFrom(parsed: ParsedBooking): BookingEdits {
  return {
    origin: parsed.origin ?? '', destination: parsed.destination ?? '', readyDate: parsed.readyDate ?? '',
    equipmentType: parsed.equipment[0]?.type ?? '', qty: parsed.equipment[0] ? String(parsed.equipment[0].qty) : '',
    weight: parsed.weightPerContainerTonnes ? String(parsed.weightPerContainerTonnes) : '', incoterm: parsed.incoterm ?? '',
  };
}

const EQUIPMENT: EquipmentType[] = ['20GP', '40GP', '40HC', '20RF', '40RF'];

/** The parsed email with the user's corrections applied, and "missing" worked out again. */
export function withBookingEdits(parsed: ParsedBooking, edits: BookingEdits): ParsedBooking {
  const origin = edits.origin.trim() ? canonicalPort(edits.origin) || edits.origin.trim() : null;
  const destination = edits.destination.trim() ? canonicalPort(edits.destination) || edits.destination.trim() : null;
  const readyDate = /^\d{4}-\d{2}-\d{2}$/.test(edits.readyDate.trim()) ? edits.readyDate.trim() : null;
  const type = normalizeEquipment(edits.equipmentType) as EquipmentType;
  const qty = Math.floor(Number(edits.qty));
  const equipment = EQUIPMENT.includes(type) && qty > 0 ? [{ type, qty }, ...parsed.equipment.slice(1)] : [];
  const weight = Number(edits.weight);
  const weightPerContainerTonnes = Number.isFinite(weight) && weight > 0 ? weight : null;
  const missing: string[] = [];
  if (!origin) missing.push('origin');
  if (!destination) missing.push('destination');
  if (!readyDate) missing.push('readyDate');
  if (equipment.length === 0) missing.push('equipment');
  if (weightPerContainerTonnes === null) missing.push('weight');
  return { ...parsed, origin, destination, readyDate, equipment, weightPerContainerTonnes, incoterm: edits.incoterm.trim().toUpperCase() || null, missing };
}
