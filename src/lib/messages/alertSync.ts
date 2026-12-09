/**
 * Customer alerts sent by LaneWatch also appear in that customer's thread in
 * Messages. This works out which rows are missing; it never creates an alert,
 * it only mirrors ones the dispatcher already sent.
 */
export type ThreadKind = 'vendor' | 'customer' | 'team';
export type LinkedType = 'container' | 'rfq' | 'invoice';

export interface Participant { name: string; role?: string; handle?: string }

export interface MessageThread {
  id: string;
  kind: ThreadKind;
  title: string;
  channel: 'Vendor portal' | 'WhatsApp' | 'Email' | 'Team';
  subject?: string;
  linked: { type: LinkedType; ref: string };
  participants: Participant[];
  unread: number;
  /** LaneWatch contact this customer thread belongs to. */
  recipientId?: string;
  updatedAt?: string;
}

export interface ThreadMessage {
  id: string;
  threadId: string;
  from: 'us' | 'them';
  text: string;
  createdAt: string;
  auto?: boolean;
}

export interface SentAlert { eventId: string; shipmentId: string; recipientId: string; channel: string; text: string; createdAt: string }

export const alertMessageId = (a: Pick<SentAlert, 'eventId' | 'shipmentId' | 'recipientId'>, n: number) =>
  `lwalert:${a.eventId}:${a.shipmentId}:${a.recipientId}:${n}`;

const CHANNELS: Record<string, MessageThread['channel']> = { whatsapp: 'WhatsApp', email: 'Email' };

export function planAlertSync(input: {
  alerts: SentAlert[];
  shipments: Array<{ id: string; transportDoc: string; consigneeName?: string }>;
  recipients: Array<{ id: string; name: string; channel: string; maskedHandle: string }>;
  threads: MessageThread[];
  messages: Array<Pick<ThreadMessage, 'id'>>;
}): { threads: MessageThread[]; messages: ThreadMessage[] } {
  const have = new Set(input.messages.map((m) => m.id));
  const threads: MessageThread[] = [];
  const messages: ThreadMessage[] = [];
  const seen = new Map<string, number>();

  for (const alert of [...input.alerts].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const key = `${alert.eventId}:${alert.shipmentId}:${alert.recipientId}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    const id = alertMessageId(alert, n);
    if (have.has(id)) continue;

    const channel = CHANNELS[alert.channel];
    const recipient = input.recipients.find((r) => r.id === alert.recipientId);
    const shipment = input.shipments.find((s) => s.id === alert.shipmentId);
    // Internal channels (Slack, the ops copy) are not customer conversations.
    if (!channel || !recipient || !shipment) continue;

    let thread = [...input.threads, ...threads].find((t) => t.kind === 'customer' && t.recipientId === recipient.id);
    if (!thread) {
      thread = {
        id: `thread-${recipient.id}`, kind: 'customer',
        title: shipment.consigneeName ? `${recipient.name} (${shipment.consigneeName})` : recipient.name,
        channel, linked: { type: 'container', ref: shipment.transportDoc },
        participants: [{ name: recipient.name, role: shipment.consigneeName ?? 'Consignee', handle: recipient.maskedHandle }],
        unread: 0, recipientId: recipient.id, updatedAt: alert.createdAt,
      };
      threads.push(thread);
    }
    messages.push({ id, threadId: thread.id, from: 'us', text: alert.text, createdAt: alert.createdAt, auto: true });
  }
  return { threads, messages };
}

export function sortThreads<T extends { updatedAt?: string }>(threads: T[]): T[] {
  return [...threads].sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
}

export function filterThreads(threads: MessageThread[], kind: 'all' | ThreadKind, query: string, previews: Record<string, string> = {}): MessageThread[] {
  const q = query.trim().toLowerCase();
  return threads.filter((t) => (kind === 'all' || t.kind === kind)
    && (!q || [t.title, t.linked.ref, t.channel, t.subject ?? '', previews[t.id] ?? ''].some((v) => v.toLowerCase().includes(q))));
}

export const unreadTotal = (threads: Array<{ unread?: number }>) => threads.reduce((sum, t) => sum + (Number(t.unread) || 0), 0);

/** "09:42" today, "8 Dec" before that. */
export function threadTime(iso: string | undefined, now: Date = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  if (d.toDateString() === now.toDateString()) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
