/** The address a customer forwards booking requests to. */
export function intakeAddressFor(companySlug: string): string {
  const slug = String(companySlug ?? '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'company';
  return `rfq.${slug}@in.daistrix.com`;
}

/** Pull the bare address out of "Ravi Mehta <ravi@acme.in>". */
export function senderAddress(from: string): string {
  const m = String(from ?? '').match(/<([^>]+)>/);
  return (m ? m[1] : String(from ?? '')).trim().toLowerCase();
}

/**
 * Only listed domains may create an RFQ by email. An empty list accepts
 * nobody: an open intake address would let anyone send freight requests to
 * the customer's vendors.
 */
export function isAllowedSender(from: string, allowedDomains: string[]): boolean {
  const address = senderAddress(from);
  const at = address.lastIndexOf('@');
  if (at < 1) return false;
  const domain = address.slice(at + 1);
  return (allowedDomains ?? [])
    .map((d) => String(d).trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean)
    .some((d) => d === domain);
}
