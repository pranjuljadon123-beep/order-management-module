/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Fictional procurement demo data: vendors, the customer's past rates, and a
 * handful of confirmed awards, so the savings screens are full on first load.
 *
 * Every company, person and rate here is invented. The savings shown on screen
 * are not stored anywhere: they are computed from these rows by
 * src/lib/procurement/savings.ts.
 */
type Row = Record<string, any>;

const DAY_MS = 86_400_000;

const VENDORS = [
  ['Seabridge Logistics', 'SBDG', 4.6], ['Arcline Forwarding', 'ARCL', 4.4], ['Bluefin Freight', 'BLFN', 4.3],
  ['Konkan Cargo Movers', 'KNKC', 4.2], ['Harbor Line', 'HRBL', 4.5], ['Westgate Shipping', 'WSTG', 4.1],
  ['Coastal Express', 'CSTX', 4.0], ['Meridian Cargo', 'MRDN', 4.4],
] as const;

/** Vendors the customer groups as "my Gulf vendors". */
const GULF: string[] = ['Seabridge Logistics', 'Arcline Forwarding', 'Bluefin Freight', 'Harbor Line', 'Konkan Cargo Movers'];
/** Free days at destination on each winning quote. */
const WINNER_FREE_DAYS = [7, 10, 14, 10, 7];

/** Past averages, with the monthly container count that makes up the baseline. */
const BASELINE_LANES = [
  { origin: 'Nhava Sheva', destination: 'Jebel Ali', equipment: '40HC', average: 2000, perMonth: [14, 14, 14, 14, 14, 14, 14] },
  { origin: 'Nhava Sheva', destination: 'Newark', equipment: '40HC', average: 4650, perMonth: [12, 12, 12, 12, 12, 12, 12] },
  { origin: 'Mundra', destination: 'Hamburg', equipment: '40GP', average: 3900, perMonth: [10, 10, 10, 10, 10, 10, 10] },
  { origin: 'Chennai', destination: 'Singapore', equipment: '20GP', average: 780, perMonth: [8, 8, 8, 8, 8, 8, 8] },
  { origin: 'Mundra', destination: 'Jebel Ali', equipment: '20GP', average: 1050, perMonth: [6, 6, 6, 6, 6, 6, 6] },
  { origin: 'Mundra', destination: 'Rotterdam', equipment: '40HC', average: 3600, perMonth: [9, 9, 9, 9, 9, 9, 8] },
];
const BASELINE_MONTHS = ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];

const COUNTRY: Record<string, [string, string]> = {
  'Nhava Sheva': ['India', 'INNSA'], Mundra: ['India', 'INMUN'], Chennai: ['India', 'INMAA'],
  'Jebel Ali': ['UAE', 'AEJEA'], Newark: ['USA', 'USEWR'], Hamburg: ['Germany', 'DEHAM'], Singapore: ['Singapore', 'SGSIN'],
};

/** Confirmed awards: rate per container x containers. */
const AWARDS = [
  { origin: 'Nhava Sheva', destination: 'Jebel Ali', equipment: '40HC', rate: 1800, qty: 42, vendor: 0, daysAgo: 1, fromEmail: true },
  { origin: 'Nhava Sheva', destination: 'Newark', equipment: '40HC', rate: 4020, qty: 36, vendor: 4, daysAgo: 2 },
  { origin: 'Mundra', destination: 'Hamburg', equipment: '40GP', rate: 3310, qty: 28, vendor: 1, daysAgo: 3 },
  { origin: 'Chennai', destination: 'Singapore', equipment: '20GP', rate: 705, qty: 14, vendor: 2, daysAgo: 4 },
  { origin: 'Mundra', destination: 'Jebel Ali', equipment: '20GP', rate: 1090, qty: 8, vendor: 7, daysAgo: 6 },
];

function monthlyRates(average: number, perMonth: number[]): number[] {
  // Offsets cancel out against the container counts, so the weighted average
  // lands exactly on the stated figure.
  const a = Math.round(average * 0.03);
  const b = Math.round(average * 0.015);
  const c = Math.round(average * 0.005);
  const even = perMonth.every((n) => n === perMonth[0]);
  const offsets = even ? [-a, -b, -c, 0, c, b, a] : [-a, -b, -c, c, b, a, 0];
  return offsets.map((o) => average + o);
}

function nextNumber(rows: Row[], field: string, prefix: string, year: number, width = 4): (i: number) => string {
  const key = `${prefix}-${year}-`;
  let max = 0;
  for (const r of rows) {
    const v = String(r[field] ?? '');
    if (v.startsWith(key)) { const n = parseInt(v.slice(key.length), 10); if (!Number.isNaN(n) && n > max) max = n; }
  }
  return (i: number) => `${key}${String(max + i + 1).padStart(width, '0')}`;
}

export function buildProcurementSeed(existing: {
  carriers: Row[]; rfqs: Row[]; quotes?: Row[]; awards?: Row[]; now?: number;
}): {
  carriers: Row[]; procurement_settings: Row[]; rate_baseline: Row[]; rfqs: Row[]; rfq_lanes: Row[];
  quotes: Row[]; awards: Row[]; inbound_emails: Row[]; vendor_invitations: Row[];
} {
  const now = existing.now ?? Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  const today = new Date(now);
  const monthStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1) + 3_600_000;
  const year = today.getUTCFullYear();

  const have = new Set(existing.carriers.map((c) => String(c.name).toLowerCase()));
  const carriers: Row[] = VENDORS.filter(([name]) => !have.has(name.toLowerCase())).map(([name, code, rating]) => ({
    id: `seed-carrier-${code.toLowerCase()}`, name, code, scac: code, supported_modes: ['ocean_fcl', 'ocean_lcl'], mode: 'ocean_fcl',
    rating, is_active: true, ...(GULF.includes(name) ? { tags: ['Gulf'] } : {}), contact_email: `rates@${name.toLowerCase().replace(/[^a-z]+/g, '')}.example`,
    created_at: iso(now), updated_at: iso(now),
  }));
  const vendorId = (i: number) => {
    const name = VENDORS[i][0];
    return existing.carriers.find((c) => String(c.name).toLowerCase() === name.toLowerCase())?.id
      ?? `seed-carrier-${VENDORS[i][1].toLowerCase()}`;
  };

  const rate_baseline: Row[] = BASELINE_LANES.flatMap((lane) => {
    const rates = monthlyRates(lane.average, lane.perMonth);
    return BASELINE_MONTHS.map((month, i) => ({
      id: `seed-baseline-${lane.origin}-${lane.destination}-${lane.equipment}-${month}`.toLowerCase().replace(/\s+/g, '-'),
      month, origin: lane.origin, destination: lane.destination, equipment: lane.equipment,
      containers: lane.perMonth[i], rate_per_container: rates[i], currency: 'USD', created_at: iso(now),
    }));
  });

  const rfqNo = nextNumber(existing.rfqs, 'rfq_number', 'RFQ', year);
  const quoteNo = nextNumber(existing.quotes ?? [], 'quote_number', 'QUO', year);
  const awardNo = nextNumber(existing.awards ?? [], 'award_number', 'AWD', year);

  const rfqs: Row[] = [];
  const rfq_lanes: Row[] = [];
  const quotes: Row[] = [];
  const awards: Row[] = [];
  const inbound_emails: Row[] = [];
  const vendor_invitations: Row[] = [];

  AWARDS.forEach((a, i) => {
    // Keep every award inside the current month so "this month" has something to show.
    const awardedAt = Math.max(monthStart, now - a.daysAgo * DAY_MS);
    const createdAt = awardedAt - 2 * DAY_MS;
    const rfqId = `seed-rfq-savings-${i + 1}`;
    const laneId = `seed-lane-savings-${i + 1}`;
    const emailId = `seed-email-${i + 1}`;
    const [oCountry, oCode] = COUNTRY[a.origin];
    const [dCountry, dCode] = COUNTRY[a.destination];
    const rateUnit = `per ${a.equipment}`;

    rfqs.push({
      // The first award is the one the demo invoices and messages refer to.
      id: rfqId, rfq_number: i === 0 ? `RFQ-${year}-118` : rfqNo(i), title: `${a.origin} to ${a.destination}, ${a.qty} x ${a.equipment}`,
      mode: 'ocean_fcl', rfq_type: 'spot', status: 'expired', workflow_status: 'CLOSED', auction_status: 'awarded',
      incoterms: 'FOB', bid_deadline: iso(awardedAt - DAY_MS / 2), deadline_at: iso(awardedAt - DAY_MS / 2),
      required_quantity: a.qty, allocated_quantity: a.qty, status_changed_at: iso(awardedAt),
      source: a.fromEmail ? 'email' : 'manual', source_email_id: a.fromEmail ? emailId : null,
      ...(a.fromEmail ? { source_sender: 'ravi.mehta@acmepharma.in', source_vendor_count: 3 } : {}),
      notes: 'Demo award used for the savings comparison.', created_at: iso(createdAt), updated_at: iso(awardedAt),
    });
    rfq_lanes.push({
      id: laneId, rfq_id: rfqId, lane_number: 1,
      origin_city: a.origin, origin_country: oCountry, origin_port_code: oCode,
      destination_city: a.destination, destination_country: dCountry, destination_port_code: dCode,
      equipment_type: a.equipment, container_count: a.qty, quantity: a.qty, estimated_volume: `${a.qty} units`,
      volume_unit: 'container', is_awarded: true, created_at: iso(createdAt),
    });

    // The winner and two higher quotes.
    const bidders = [a.vendor, (a.vendor + 2) % VENDORS.length, (a.vendor + 5) % VENDORS.length];
    const uplift = [1, 1.045, 1.09];
    let winningQuoteId = '';
    bidders.forEach((v, j) => {
      const total = Math.round(a.rate * uplift[j]);
      const id = `seed-quote-savings-${i + 1}-${j + 1}`;
      if (j === 0) winningQuoteId = id;
      quotes.push({
        id, quote_number: quoteNo(i * 3 + j), rfq_id: rfqId, lane_id: laneId, carrier_id: vendorId(v),
        quote_type: 'spot', status: j === 0 ? 'accepted' : 'submitted', version: 1,
        base_freight_rate: total - 120, currency: 'USD', rate_unit: rateUnit, transit_time_days: 12 + j * 2, free_days_destination: j === 0 ? WINNER_FREE_DAYS[i] : 10,
        surcharges: [{ name: 'BAF', amount: 120, type: 'fixed' }], total_landed_cost: total, notes: '',
        submitted_at: iso(awardedAt - DAY_MS), created_at: iso(awardedAt - DAY_MS), updated_at: iso(awardedAt),
      });
      vendor_invitations.push({
        id: `seed-invite-savings-${i + 1}-${j + 1}`, rfq_id: rfqId, carrier_id: vendorId(v), status: 'accepted',
        invited_at: iso(createdAt), created_at: iso(createdAt), updated_at: iso(createdAt),
      });
    });

    awards.push({
      id: `seed-award-savings-${i + 1}`, award_number: awardNo(i), rfq_id: rfqId, lane_id: laneId, quote_id: winningQuoteId,
      carrier_id: vendorId(a.vendor), award_type: 'full', allocation_percentage: 100, allocated_quantity: a.qty,
      awarded_rate: a.rate, currency: 'USD', rationale: 'Lowest all-in rate.', status: 'active', is_locked: false,
      awarded_at: iso(awardedAt), created_at: iso(awardedAt), updated_at: iso(awardedAt),
    });

    if (a.fromEmail) {
      inbound_emails.push({
        id: emailId, from: 'ravi.mehta@acmepharma.in', to: 'rfq.acme@in.daistrix.com', cc: '',
        subject: `Need ${a.qty}x${a.equipment} ${a.origin} to ${a.destination}`,
        body: `Hi all, please quote for ${a.qty} x 40' HC, ${a.origin} to ${a.destination}. Pharma packaging material, approx 18 t per container. FOB. Thanks, Ravi`,
        receivedAt: iso(createdAt),
        parsed: {
          origin: a.origin, destination: a.destination, readyDate: iso(awardedAt + 3 * DAY_MS).slice(0, 10),
          equipment: [{ type: a.equipment, qty: a.qty }], weightPerContainerTonnes: 18,
          commodity: 'Pharma packaging material', incoterm: 'FOB', bidDeadline: iso(awardedAt - DAY_MS / 2), missing: [], confidence: 1,
        },
        status: 'rfq_created', rfqId, vendorCount: bidders.length, summarySentAt: iso(awardedAt - DAY_MS / 2),
        created_at: iso(createdAt), updated_at: iso(awardedAt),
      });
    }
  });

  const procurement_settings: Row[] = [{
    id: 'procurement-settings', companySlug: 'acme', allowedSenderDomains: ['acmepharma.in'],
    defaultBidWindowHours: 24, sendSummary: true, opsEmail: 'ops@acmepharma.in',
    created_at: iso(now), updated_at: iso(now),
  }];

  return { carriers, procurement_settings, rate_baseline, rfqs, rfq_lanes, quotes, awards, inbound_emails, vendor_invitations };
}
