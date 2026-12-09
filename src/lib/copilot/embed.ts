/**
 * /copilot/embed is shown inside Gmail or Outlook by our browser extension and
 * email add-in. They hand over the open email with window.postMessage; only
 * these origins are listened to.
 */
export const COPILOT_EMBED_ALLOWED_ORIGINS = [
  'https://mail.google.com',
  'https://outlook.office.com',
  'https://outlook.office365.com',
  'https://outlook.live.com',
];

export interface EmbedEmail { from: string; subject: string; body: string; receivedAt: string }

/** The email from a message, or null when the sender or the shape is not trusted. */
export function readEmbedEmail(
  origin: string,
  data: unknown,
  allowed: string[] = COPILOT_EMBED_ALLOWED_ORIGINS,
  now: Date = new Date(),
): EmbedEmail | null {
  if (!allowed.includes(origin)) return null;
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.type !== 'daistrix:email') return null;
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  const body = text(d.body, 20_000);
  const subject = text(d.subject, 500);
  if (!body.trim() && !subject.trim()) return null;
  const at = new Date(text(d.receivedAt, 40));
  return {
    from: text(d.from, 320),
    subject,
    body,
    receivedAt: Number.isNaN(at.getTime()) ? now.toISOString() : at.toISOString(),
  };
}
