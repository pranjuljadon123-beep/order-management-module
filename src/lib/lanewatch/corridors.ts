import type { CorridorId } from '@/types/lanewatch';

/**
 * Sea corridors and the rule that infers them from a port pair.
 *
 * Inference is deliberately conservative: an unknown pair returns nothing
 * rather than a guess, because a wrong corridor puts a shipment on an incident
 * it has nothing to do with.
 */
export const CORRIDORS: Array<{ id: CorridorId; label: string }> = [
  { id: 'hormuz', label: 'Strait of Hormuz' },
  { id: 'bab_el_mandeb_red_sea', label: 'Bab el-Mandeb / Red Sea' },
  { id: 'suez', label: 'Suez Canal' },
  { id: 'malacca', label: 'Strait of Malacca' },
  { id: 'gujarat_konkan_coast', label: 'Gujarat-Konkan coast' },
  { id: 'cape_good_hope', label: 'Cape of Good Hope' },
  { id: 'colombo_approach', label: 'Colombo approach' },
];

export function corridorLabel(id: string): string {
  return CORRIDORS.find((c) => c.id === id)?.label ?? id;
}

const GUJARAT_KONKAN = ['mundra', 'kandla', 'pipavav', 'hazira', 'nhava sheva', 'jnpt', 'mumbai'];
const INDIA_WEST = [...GUJARAT_KONKAN, 'cochin', 'kochi', 'mangalore', 'goa'];
const PAKISTAN = ['karachi', 'port qasim', 'qasim'];
const INDIA_EAST = ['chennai', 'ennore', 'kattupalli', 'visakhapatnam', 'vizag', 'kolkata', 'haldia', 'tuticorin', 'krishnapatnam', 'paradip'];
const INDIA_INLAND = ['delhi', 'tughlakabad', 'dadri', 'ludhiana', 'bengaluru', 'bangalore', 'hyderabad', 'nagpur', 'ahmedabad'];
const GULF = ['jebel ali', 'dubai', 'dammam', 'hamad', 'shuwaikh', 'bandar abbas'];
const EUROPE = ['hamburg', 'rotterdam', 'antwerp', 'felixstowe', 'southampton', 'le havre', 'bremerhaven', 'genoa', 'valencia', 'barcelona', 'piraeus', 'gdansk'];
const US_EAST = ['newark', 'new york', 'savannah', 'norfolk', 'charleston', 'baltimore'];
const EAST_OF_MALACCA = [
  'singapore', 'port klang', 'tanjung pelepas', 'shanghai', 'ningbo', 'shenzhen', 'yantian', 'hong kong',
  'busan', 'tokyo', 'yokohama', 'kaohsiung', 'ho chi minh', 'hai phong', 'laem chabang', 'jakarta', 'manila', 'qingdao',
];

const has = (place: string | null | undefined, list: string[]) => {
  const p = String(place ?? '').toLowerCase();
  return p.length > 0 && list.some((name) => p.includes(name));
};

export function inferCorridors(
  origin: string | null | undefined,
  via: string | null | undefined,
  destination: string | null | undefined,
): CorridorId[] {
  const out = new Set<CorridorId>();
  const startsIn = (list: string[]) => has(origin, list) || has(via, list);
  const endsIn = (list: string[]) => has(destination, list) || has(via, list);
  const india = [...INDIA_WEST, ...INDIA_EAST, ...INDIA_INLAND];

  if ([origin, via, destination].some((p) => has(p, GUJARAT_KONKAN))) out.add('gujarat_konkan_coast');

  // Indian west coast or Pakistan into the Gulf, in either direction.
  if ((startsIn([...INDIA_WEST, ...PAKISTAN]) && endsIn(GULF)) || (has(origin, GULF) && has(destination, [...INDIA_WEST, ...PAKISTAN]))) {
    out.add('hormuz');
  }

  // India to Europe or the US east coast runs through the Red Sea and Suez,
  // unless the booking says it is going round the Cape.
  if ((has(origin, india) || has(via, INDIA_WEST)) && has(destination, [...EUROPE, ...US_EAST])) {
    if (has(via, ['cape'])) out.add('cape_good_hope');
    else { out.add('bab_el_mandeb_red_sea'); out.add('suez'); }
  }

  // India east coast to Singapore or beyond.
  if (has(origin, INDIA_EAST) && has(destination, EAST_OF_MALACCA)) out.add('malacca');

  if ([origin, via, destination].some((p) => has(p, ['colombo']))) out.add('colombo_approach');

  return CORRIDORS.map((c) => c.id).filter((id) => out.has(id));
}
