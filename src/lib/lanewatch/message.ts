import type { AlertRecipient, DisruptionEvent, EventVerdict, LaneWatchShipment } from '@/types/lanewatch';
import { formatDate, formatMoney } from './exposure';

/**
 * The one customer-facing alert text.
 *
 * It refuses to build for anything that is not dispatchable, so a watch cannot
 * be turned into a message even by a caller that forgot to ask the dispatcher.
 */
export function trackingUrlFor(baseUrl: string, shipment: LaneWatchShipment): string {
  return `${String(baseUrl || '').replace(/\/+$/, '')}/t/${shipment.trackingToken ?? ''}`;
}

export function buildAlertMessage(args: {
  event: DisruptionEvent;
  shipment: LaneWatchShipment;
  recipient: AlertRecipient;
  verdict: EventVerdict;
  baseUrl: string;
  poNumbers?: string[];
}): string {
  const { event, shipment, recipient, verdict, baseUrl } = args;
  if (!verdict.dispatchable) {
    throw new Error(`LaneWatch: ${event.code} is ${verdict.status} and may not be sent to a customer.`);
  }
  if (event.tenantId !== shipment.tenantId || recipient.tenantId !== shipment.tenantId) {
    throw new Error('LaneWatch: cross-tenant alert refused.');
  }

  const firstName = recipient.name.trim().split(/\s+/)[0] || 'there';
  const revised = shipment.revisedArrivalFrom || shipment.revisedArrivalTo
    ? `${formatDate(shipment.revisedArrivalFrom ?? shipment.revisedArrivalTo)} to ${formatDate(shipment.revisedArrivalTo ?? shipment.revisedArrivalFrom)} (est.)`
    : 'being confirmed';
  const value = shipment.cargoValue ? formatMoney(shipment.cargoValue.amount, shipment.cargoValue.currency) : 'not declared';
  const pos = args.poNumbers && args.poNumbers.length ? args.poNumbers.join(', ') : 'not linked';

  return [
    'LaneWatch · ACT NOW',
    `Hi ${firstName}, your consignment ${shipment.origin} → ${shipment.destination} is affected by ${event.title}.`,
    `Container: ${shipment.transportDoc} · ${shipment.equipment ?? 'container'}`,
    `Vessel: ${shipment.vesselOrFlight}`,
    `Original ETA: ${formatDate(shipment.plannedArrival)}`,
    `Revised ETA: ${revised}`,
    `Cargo value: ${value}`,
    `PO: ${pos}`,
    `Track live: ${trackingUrlFor(baseUrl, shipment)}`,
    'Reply 1 for details, 2 to mute this shipment.',
  ].join('\n');
}
