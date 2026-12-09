import type { CorridorId, Signal, SignalAuthority, SignalChannel, TenantId } from '@/types/lanewatch';

/**
 * Contract for the signal scrapers.
 *
 * The scrapers run on the backend. Nothing in the browser polls a feed or holds
 * a source credential (see assertNoClientSideSourceKeys in guards.ts); the
 * frontend only reads signals that have already been stored. The single
 * implementation here replays the seed so the screens have data.
 */
export interface RawSourceItem {
  sourceName: string;
  outletId?: string;
  headline: string;
  url?: string;
  observedAt: string;
  places: string[];
  corridors: CorridorId[];
}

export interface SignalSource {
  id: string;
  channel: SignalChannel;
  authority: SignalAuthority;
  poll(since: string): Promise<RawSourceItem[]>;
}

function stableId(parts: string[]): string {
  let h = 2166136261;
  for (const ch of parts.join('|')) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return `sig_${(h >>> 0).toString(36)}`;
}

/**
 * Turn a scraped item into a stored signal.
 *
 * Channel and authority come from the source, never from the item, so a feed
 * cannot promote itself. With no source given the signal fails closed as an
 * unverified social post.
 */
export function normalizeToSignal(
  item: RawSourceItem,
  tenantId: TenantId,
  eventId: string,
  source: Pick<SignalSource, 'id' | 'channel' | 'authority'> = { id: 'unknown', channel: 'social', authority: 'unverified' },
): Signal {
  return {
    id: stableId([source.id, tenantId, eventId, item.observedAt, item.headline]),
    tenantId,
    eventId,
    channel: source.channel,
    authority: source.authority,
    sourceName: item.sourceName,
    outletId: source.authority === 'independent' ? item.outletId : undefined,
    headline: item.headline,
    url: item.url,
    observedAt: item.observedAt,
    retractedAt: null,
  };
}

/** Replays already-stored signals. Makes no network call. */
export class SeedSource implements SignalSource {
  id: string;
  channel: SignalChannel;
  authority: SignalAuthority;
  private items: RawSourceItem[];

  constructor(id: string, channel: SignalChannel, authority: SignalAuthority, items: RawSourceItem[]) {
    this.id = id;
    this.channel = channel;
    this.authority = authority;
    this.items = items;
  }

  async poll(since: string): Promise<RawSourceItem[]> {
    const from = new Date(since).getTime();
    return this.items.filter((item) => Number.isNaN(from) || new Date(item.observedAt).getTime() >= from);
  }
}
