/**
 * Port names as people actually write them, mapped to one canonical name.
 * Shared by email intake, the rate baseline and the savings maths, so
 * "JNPT → Dubai" and "Nhava Sheva → Jebel Ali" are the same lane everywhere.
 */
export const PORT_ALIASES: Array<{ name: string; country: string; aliases: string[] }> = [
  { name: 'Nhava Sheva', country: 'India', aliases: ['nhava sheva', 'nhavasheva', 'jnpt', 'innsa'] },
  { name: 'Mundra', country: 'India', aliases: ['mundra', 'inmun'] },
  { name: 'Chennai', country: 'India', aliases: ['chennai', 'inmaa'] },
  { name: 'Delhi ICD', country: 'India', aliases: ['delhi icd', 'icd delhi', 'tughlakabad', 'icd tkd'] },
  { name: 'Jebel Ali', country: 'UAE', aliases: ['jebel ali', 'dubai', 'aejea'] },
  { name: 'Dammam', country: 'Saudi Arabia', aliases: ['dammam', 'sadmm'] },
  { name: 'Hamburg', country: 'Germany', aliases: ['hamburg', 'deham'] },
  { name: 'Rotterdam', country: 'Netherlands', aliases: ['rotterdam', 'nlrtm'] },
  { name: 'Singapore', country: 'Singapore', aliases: ['singapore', 'sgsin'] },
  { name: 'Colombo', country: 'Sri Lanka', aliases: ['colombo', 'lkcmb'] },
  { name: 'Newark', country: 'USA', aliases: ['newark', 'new york', 'usnyc', 'usewr'] },
];

const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every port mention in a text, in reading order. */
export function findPorts(text: string): Array<{ name: string; index: number; end: number }> {
  const hits: Array<{ name: string; index: number; end: number }> = [];
  for (const port of PORT_ALIASES) {
    for (const alias of port.aliases) {
      const rx = new RegExp(`\\b${escapeRx(alias).replace(/ /g, '\\s+')}\\b`, 'gi');
      let m: RegExpExecArray | null;
      while ((m = rx.exec(text)) !== null) hits.push({ name: port.name, index: m.index, end: m.index + m[0].length });
    }
  }
  hits.sort((a, b) => a.index - b.index || b.end - a.end);
  // "JNPT (Nhava Sheva)" is one mention, not two.
  return hits.filter((h, i) => i === 0 || !(hits[i - 1].name === h.name && h.index - hits[i - 1].end <= 3));
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** Canonical name for a port, or the cleaned-up input when it is not known. */
export function canonicalPort(raw: string | null | undefined): string {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const hit = findPorts(text)[0];
  if (hit) return hit.name;
  return titleCase(text.split(',')[0].replace(/\s*\(.*?\)\s*/g, ' ').trim());
}

export function portCountry(name: string): string {
  return PORT_ALIASES.find((p) => p.name === name)?.country ?? 'Unknown';
}

export type EquipmentType = '20GP' | '40GP' | '40HC' | '20RF' | '40RF';

/** "40ft HC", "40' HC", "40HQ" and "40HC" are one container type. */
export function normalizeEquipment(raw: string | null | undefined): string {
  const t = String(raw ?? '').toLowerCase().replace(/[\s'’"-]|ft|feet|foot/g, '');
  if (!t) return '';
  const size = t.startsWith('20') ? '20' : t.startsWith('40') ? '40' : t.startsWith('45') ? '45' : '';
  if (!size) return String(raw).trim().toUpperCase();
  if (/rf|reefer|ref/.test(t)) return `${size}RF`;
  if (/hc|hq|highcube/.test(t) && size !== '20') return `${size}HC`;
  return `${size}GP`;
}
