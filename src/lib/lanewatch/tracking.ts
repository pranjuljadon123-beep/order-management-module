import type { DisruptionEvent, LaneWatchShipment, PurchaseOrder, Signal } from '@/types/lanewatch';
import { deriveStatus } from './validation';
import { isEventLive, shipmentsTouchedBy } from './exposure';
import { corridorLabel } from './corridors';

/**
 * What the public tracking page may show.
 *
 * The page is opened by a customer with nothing but a link, so this returns a
 * narrow, purpose-built object: no tenant id, no recipients, no other
 * shipment, and no incident that has not been confirmed.
 */
export interface PublicTrackingView {
  container: string;
  equipment: string | null;
  lane: string;
  vessel: string;
  originalEta: string;
  revisedEtaFrom: string | null;
  revisedEtaTo: string | null;
  cargoValue: { amount: number; currency: string } | null;
  poNumbers: string[];
  incident: {
    title: string;
    summary: string;
    sources: Array<{ sourceName: string; observedAt: string }>;
  } | null;
  route: Array<{ label: string; kind: 'origin' | 'transshipment' | 'corridor' | 'destination'; flagged: boolean }>;
  updatedAt: string;
}

export function publicTrackingView(
  token: string | null | undefined,
  shipments: LaneWatchShipment[],
  events: DisruptionEvent[],
  signals: Signal[],
  options: { purchaseOrders?: PurchaseOrder[]; now?: string } = {},
): PublicTrackingView | null {
  const needle = String(token ?? '').trim();
  if (needle.length < 8) return null;
  const shipment = shipments.find((s) => s.trackingToken && s.trackingToken === needle);
  if (!shipment) return null;

  const now = options.now ?? new Date().toISOString();
  // Only this shipment's tenant, only confirmed, only still running.
  const confirmed = events
    .filter((e) => e.tenantId === shipment.tenantId)
    .filter((e) => isEventLive(e, now))
    .filter((e) => deriveStatus(e, signals).dispatchable)
    .filter((e) => shipmentsTouchedBy(e, [shipment]).length > 0)
    .sort((a, b) => b.firstSignalAt.localeCompare(a.firstSignalAt));
  const event = confirmed[0] ?? null;

  const flaggedCorridors = new Set(
    event ? (shipment.routeCorridors ?? []).filter((c) => (event.corridors ?? []).includes(c)) : [],
  );
  const flaggedPorts = new Set((event?.geographies ?? []).map((g) => g.toLowerCase()));
  const isFlaggedPort = (p: string) => flaggedPorts.has(p.toLowerCase());

  const route: PublicTrackingView['route'] = [
    { label: shipment.origin, kind: 'origin', flagged: isFlaggedPort(shipment.origin) },
  ];
  if (shipment.via) route.push({ label: shipment.via, kind: 'transshipment', flagged: isFlaggedPort(shipment.via) });
  for (const c of flaggedCorridors) route.push({ label: corridorLabel(c), kind: 'corridor', flagged: true });
  route.push({ label: shipment.destination, kind: 'destination', flagged: isFlaggedPort(shipment.destination) });

  const sources = event
    ? signals
        .filter((s) => s.tenantId === shipment.tenantId && s.eventId === event.id)
        .filter((s) => s.authority !== 'unverified' && !s.retractedAt)
        .sort((a, b) => a.observedAt.localeCompare(b.observedAt))
        .map((s) => ({ sourceName: s.sourceName, observedAt: s.observedAt }))
    : [];

  const poNumbers = (options.purchaseOrders ?? [])
    .filter((p) => p.tenantId === shipment.tenantId && shipment.linkedPoIds.includes(p.id))
    .map((p) => p.poNumber);

  return {
    container: shipment.transportDoc,
    equipment: shipment.equipment ?? null,
    lane: shipment.lane,
    vessel: shipment.vesselOrFlight,
    originalEta: shipment.plannedArrival,
    revisedEtaFrom: event ? shipment.revisedArrivalFrom ?? null : null,
    revisedEtaTo: event ? shipment.revisedArrivalTo ?? null : null,
    cargoValue: shipment.cargoValue ? { ...shipment.cargoValue } : null,
    poNumbers,
    incident: event ? { title: event.title, summary: event.summary, sources } : null,
    route,
    updatedAt: now,
  };
}
