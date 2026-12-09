import type {
  CustomerAlertMessage, DisruptionEvent, EventCategory, EventVerdict, LaneWatchShipment, Signal,
} from '@/types/lanewatch';
import type { Incident, IncidentCategory, Shipment } from '@/hooks/useTracking';
import { delayWindowDays, formatDate, formatMoney, formatTimeIST, valueAtRisk } from './exposure';
import { corridorLabel } from './corridors';
import { trackingUrlFor } from './message';
import { maskHandle } from './guards';

/**
 * Bridge from the LaneWatch engine to the shapes the Tracking page already
 * renders. Every string a tracking component shows about an incident is built
 * here, so the card, the lens and the detail tab cannot disagree.
 */

const CATEGORY_MAP: Record<EventCategory, IncidentCategory> = {
  cyclone: 'weather',
  flood: 'weather',
  port_closure: 'port-congestion',
  congestion: 'port-congestion',
  strike: 'labor-strike',
  geopolitical: 'geopolitical',
  customs: 'infrastructure',
  regulatory: 'infrastructure',
  accident: 'infrastructure',
  other: 'infrastructure',
};

export interface IncidentExposure {
  /** LaneWatch shipments the event touches. */
  shipments: LaneWatchShipment[];
  /** Alerts already sent for this event. */
  messages?: CustomerAlertMessage[];
  /** Ids of the matching rows on the Tracking page. */
  trackingIds?: string[];
}

export function delayWindowText(shipments: LaneWatchShipment[]): string | undefined {
  const windows = shipments.map(delayWindowDays).filter((w): w is { from: number; to: number } => w !== null);
  if (windows.length === 0) return undefined;
  const from = Math.min(...windows.map((w) => w.from));
  const to = Math.max(...windows.map((w) => w.to));
  if (to <= 0) return undefined;
  return from === to ? `+${to} days delay (est.)` : `+${from} to +${to} days delay (est.)`;
}

export function confirmationText(verdict: EventVerdict, event: DisruptionEvent): string {
  if (verdict.status === 'ACT_NOW') {
    const parts: string[] = [];
    if (verdict.officialCount > 0) parts.push(`${verdict.officialCount} official source${verdict.officialCount === 1 ? '' : 's'}`);
    if (verdict.independentOutletCount > 0) parts.push(`${verdict.independentOutletCount} independent outlet${verdict.independentOutletCount === 1 ? '' : 's'}`);
    const reviewer = event.review?.reviewedBy ? ` · reviewed by ${event.review.reviewedBy}` : '';
    return `Confirmed by ${parts.join(' and ') || 'the evidence on file'}${reviewer}.`;
  }
  return `Unconfirmed. ${verdict.blockers[0] ?? 'Not yet corroborated.'} Shown here only, never sent to customers.`;
}

/** "WhatsApp sent to N customers at HH:MM". Undefined unless something was really sent. */
export function alertSummary(verdict: EventVerdict, messages: CustomerAlertMessage[]): string | undefined {
  if (!verdict.dispatchable || messages.length === 0) return undefined;
  const whatsapp = messages.filter((m) => m.channel === 'whatsapp');
  const counted = whatsapp.length ? whatsapp : messages;
  const customers = new Set(counted.map((m) => m.recipientId)).size;
  const first = counted.map((m) => m.createdAt).sort()[0];
  const channel = whatsapp.length ? 'WhatsApp' : 'Alert';
  return `${channel} sent to ${customers} customer${customers === 1 ? '' : 's'} at ${formatTimeIST(first)} IST`;
}

export function toIncident(event: DisruptionEvent, verdict: EventVerdict, exposure: IncidentExposure): Incident {
  const windows = exposure.shipments.map(delayWindowDays).filter((w): w is { from: number; to: number } => w !== null);
  const worstDelay = windows.length ? Math.max(...windows.map((w) => w.to)) : 0;
  const ids = exposure.trackingIds ?? exposure.shipments.map((s) => s.id);
  const messages = (exposure.messages ?? []).filter((m) => m.eventId === event.id);

  return {
    id: `lw-${event.id}`,
    title: event.title,
    description: event.summary,
    date: formatDate(event.firstSignalAt),
    category: CATEGORY_MAP[event.category],
    severity: verdict.status === 'ACT_NOW' ? 'critical' : 'medium',
    affectedRegions: [],
    affectedPorts: [...(event.corridors ?? []).map(corridorLabel), ...event.geographies.filter((g) => !(event.corridors ?? []).some((c) => corridorLabel(c) === g))],
    affectedRoutes: [],
    impactedCount: ids.length,
    impactedShipmentIds: ids,
    source: 'LaneWatch',
    isRead: false,
    estimatedDelayDays: worstDelay > 0 ? worstDelay : undefined,
    laneWatchStatus: verdict.status,
    eventId: event.id,
    valueAtRisk: valueAtRisk(exposure.shipments).total,
    delayWindowText: delayWindowText(exposure.shipments),
    confirmationText: confirmationText(verdict, event),
    alertSummary: alertSummary(verdict, messages),
  };
}

/** The strip shown on a shipment card that an incident touches. */
export function toShipmentRisk(
  shipment: LaneWatchShipment,
  event: DisruptionEvent,
  verdict: EventVerdict,
  options: { baseUrl?: string; messages?: CustomerAlertMessage[] } = {},
): NonNullable<Shipment['laneWatch']> {
  const revised = shipment.revisedArrivalFrom || shipment.revisedArrivalTo
    ? ` Revised ETA ${formatDate(shipment.revisedArrivalFrom ?? shipment.revisedArrivalTo, { year: undefined })} to ${formatDate(shipment.revisedArrivalTo ?? shipment.revisedArrivalFrom, { year: undefined })} (est.).`
    : '';
  const value = shipment.cargoValue ? ` ${formatMoney(shipment.cargoValue.amount, shipment.cargoValue.currency)} cargo at risk.` : '';
  const sent = verdict.dispatchable
    ? (options.messages ?? [])
        .filter((m) => m.eventId === event.id && m.shipmentId === shipment.id)
        .map((m) => m.createdAt)
        .sort()[0]
    : undefined;
  return {
    status: verdict.status,
    eventId: event.id,
    label: verdict.status === 'ACT_NOW' ? 'LaneWatch · Act now' : 'LaneWatch · Watch (unconfirmed)',
    text: `${event.title}.${revised}${value}`,
    trackingUrl: trackingUrlFor(options.baseUrl ?? '', shipment),
    alertedAt: sent ?? null,
  };
}

const CHANNEL_LABELS: Record<Signal['channel'], string> = {
  weather: 'Weather bulletin',
  official: 'Official',
  news: 'News outlet',
  social: 'Social · unverified',
};

export function channelLabel(signal: Pick<Signal, 'channel'>): string {
  return CHANNEL_LABELS[signal.channel];
}

/** Every handle on screen passes through maskHandle, including already-masked ones. */
export function displayHandle(stored: string): string {
  const masked = maskHandle(stored);
  if (/^\d{1,4}$/.test(masked)) return `••••••${masked}`;
  return masked.replace(/\*/g, '•');
}
