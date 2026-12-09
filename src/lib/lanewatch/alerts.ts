import type {
  AlertRecipient, CustomerAlertMessage, DisruptionEvent, DispatchAttempt, LaneWatchShipment,
  LaneWatchUser, PurchaseOrder, Signal,
} from '@/types/lanewatch';
import { deriveStatus } from './validation';
import { dispatchAlert } from './guards';
import { buildAlertMessage, trackingUrlFor } from './message';

/**
 * Customer alerts for one event.
 *
 * Every send goes through dispatchAlert, which is where a watch is refused.
 * A recipient who already holds a message for this event and shipment is
 * skipped unless the caller explicitly asks for a resend, which is what makes
 * "sent once" true when a review is repeated.
 */
export function sendCustomerAlertsFor(args: {
  user: LaneWatchUser;
  event: DisruptionEvent;
  signals: Signal[];
  /** Shipments the event touches. */
  shipments: LaneWatchShipment[];
  recipients: AlertRecipient[];
  purchaseOrders?: PurchaseOrder[];
  existing?: CustomerAlertMessage[];
  baseUrl: string;
  now?: string;
  resend?: boolean;
}): { attempts: DispatchAttempt[]; messages: CustomerAlertMessage[]; recipientsNotified: number } {
  const { user, event, signals, baseUrl } = args;
  const now = args.now ?? new Date().toISOString();
  const existing = args.existing ?? [];
  const verdict = deriveStatus(event, signals);
  const attempts: DispatchAttempt[] = [];
  const messages: CustomerAlertMessage[] = [];

  for (const shipment of args.shipments) {
    if (shipment.tenantId !== user.tenantId) continue;
    const wanted = new Set(shipment.recipientIds ?? []);
    const targets = args.recipients
      .filter((r) => wanted.has(r.id))
      .filter((r) => args.resend || !existing.some(
        (m) => m.eventId === event.id && m.shipmentId === shipment.id && m.recipientId === r.id,
      ));
    if (targets.length === 0) continue;

    const poNumbers = (args.purchaseOrders ?? [])
      .filter((p) => p.tenantId === shipment.tenantId && shipment.linkedPoIds.includes(p.id))
      .map((p) => p.poNumber);

    const result = dispatchAlert({
      user, event, signals, recipients: targets, now,
      send: (recipient) => {
        const text = buildAlertMessage({ event, shipment, recipient, verdict, baseUrl, poNumbers });
        messages.push({
          eventId: event.id,
          shipmentId: shipment.id,
          recipientId: recipient.id,
          channel: recipient.channel,
          text,
          trackingUrl: trackingUrlFor(baseUrl, shipment),
          createdAt: now,
        });
        return true;
      },
    });
    attempts.push(...result.map((a) => ({ ...a, id: `${a.id}_${shipment.id}_${now}` })));
  }

  return { attempts, messages, recipientsNotified: new Set(messages.map((m) => m.recipientId)).size };
}
