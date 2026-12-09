/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Fictional demo rows for Messages, the Copilot and the Vendor Portal demo
 * sign-ins. Added once on top of whatever the store already holds; nothing a
 * user created is changed. Every company, person and number is invented.
 */
import { customerRecipients, events, purchaseOrders, shipments, signals } from './lanewatchSeed';
import { deriveStatus } from '../lib/lanewatch/validation';
import { buildAlertMessage } from '../lib/lanewatch/message';
import { alertMessageId } from '../lib/messages/alertSync';

type Row = Record<string, any>;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const GULF_VENDORS = ['Seabridge Logistics', 'Arcline Forwarding', 'Bluefin Freight', 'Harbor Line', 'Konkan Cargo Movers'];

/** Demo vendor sign-ins: one per seeded vendor, so the Vendor Portal can be tried. */
export const DEMO_VENDOR_LOGINS: Array<[name: string, email: string]> = [
  ['Seabridge Logistics', 'rates@seabridgelogistics.example'],
  ['Arcline Forwarding', 'rates@arclineforwarding.example'],
  ['Bluefin Freight', 'rates@bluefinfreight.example'],
  ['Konkan Cargo Movers', 'rates@konkancargomovers.example'],
  ['Harbor Line', 'rates@harborline.example'],
  ['Westgate Shipping', 'rates@westgateshipping.example'],
  ['Coastal Express', 'rates@coastalexpress.example'],
  ['Meridian Cargo', 'rates@meridiancargo.example'],
];

export const PICK_RFQ_ID = 'seed-rfq-pick-1';

function nextNumber(rows: Row[], field: string, prefix: string, year: number): string {
  const key = `${prefix}-${year}-`;
  let max = 0;
  for (const r of rows) {
    const v = String(r[field] ?? '');
    if (v.startsWith(key)) { const n = parseInt(v.slice(key.length), 10); if (!Number.isNaN(n) && n > max) max = n; }
  }
  return `${key}${String(max + 1).padStart(4, '0')}`;
}

export function buildWorkspaceSeed(existing: {
  carriers: Row[]; rfqs: Row[]; quotes: Row[]; profiles: Row[]; now?: number; baseUrl?: string;
}): { insert: Record<string, Row[]>; patch: Array<{ table: string; id: string; set: Row }> } {
  const now = existing.now ?? Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  const year = new Date(now).getUTCFullYear();
  const carrier = (name: string) => existing.carriers.find((c) => String(c.name).toLowerCase() === name.toLowerCase());
  const patch: Array<{ table: string; id: string; set: Row }> = [];

  /* ---- vendor tags and demo sign-ins */
  for (const name of GULF_VENDORS) {
    const c = carrier(name);
    if (c && !Array.isArray(c.tags)) patch.push({ table: 'carriers', id: c.id, set: { tags: ['Gulf'] } });
  }
  const profiles: Row[] = DEMO_VENDOR_LOGINS.flatMap(([name, email]) => {
    const c = carrier(name);
    if (!c || existing.profiles.some((p) => p.email === email)) return [];
    return [{
      id: `seed-vendor-profile-${c.id}`, user_id: `seed-vendor-user-${c.id}`, email, full_name: `${name} rates desk`,
      role: 'vendor', carrier_id: c.id, is_active: true, created_at: iso(now), updated_at: iso(now),
    }];
  });

  /* ---- the award the demo invoices and the Seabridge thread refer to */
  const awardedNumber = `RFQ-${year}-118`;
  const awarded = existing.rfqs.find((r) => r.id === 'seed-rfq-savings-1');
  if (awarded && awarded.rfq_number !== awardedNumber && !existing.rfqs.some((r) => r.rfq_number === awardedNumber)) {
    patch.push({ table: 'rfqs', id: awarded.id, set: { rfq_number: awardedNumber } });
  }
  const freeDays: Record<string, number> = {
    'seed-quote-savings-1-1': 7, 'seed-quote-savings-2-1': 10, 'seed-quote-savings-3-1': 14,
    'seed-quote-savings-4-1': 10, 'seed-quote-savings-5-1': 7,
  };
  for (const q of existing.quotes) {
    if (freeDays[q.id] !== undefined && q.free_days_destination === undefined) {
      patch.push({ table: 'quotes', id: q.id, set: { free_days_destination: freeDays[q.id] } });
    }
  }

  /* ---- an RFQ whose bidding has closed and is waiting for a pick */
  const rfqs: Row[] = [];
  const rfq_lanes: Row[] = [];
  const quotes: Row[] = [];
  const vendor_invitations: Row[] = [];
  const bidders: Array<[string, number, number, number]> = [
    ['Westgate Shipping', 3240, 26, 10], ['Coastal Express', 3290, 21, 14], ['Harbor Line', 3420, 24, 10],
  ];
  if (!existing.rfqs.some((r) => r.id === PICK_RFQ_ID) && bidders.every(([name]) => carrier(name))) {
    const created = now - 2 * DAY;
    const closed = now - 5 * HOUR;
    const laneId = 'seed-lane-pick-1';
    const numbered = [...existing.rfqs, { rfq_number: awardedNumber }];
    rfqs.push({
      id: PICK_RFQ_ID, rfq_number: nextNumber(numbered, 'rfq_number', 'RFQ', year), title: 'Mundra to Rotterdam, 12 x 40HC',
      mode: 'ocean_fcl', rfq_type: 'spot', status: 'published', workflow_status: 'OPEN', auction_status: 'closed',
      incoterms: 'FOB', bid_deadline: iso(closed), deadline_at: iso(closed), required_quantity: 12, allocated_quantity: 0,
      status_changed_at: iso(created), source: 'manual', source_email_id: null,
      notes: 'Demo RFQ: bidding has closed and no vendor has been picked yet.', created_at: iso(created), updated_at: iso(closed),
    });
    rfq_lanes.push({
      id: laneId, rfq_id: PICK_RFQ_ID, lane_number: 1,
      origin_city: 'Mundra', origin_country: 'India', origin_port_code: 'INMUN',
      destination_city: 'Rotterdam', destination_country: 'Netherlands', destination_port_code: 'NLRTM',
      equipment_type: '40HC', container_count: 12, quantity: 12, estimated_volume: '12 units', volume_unit: 'container',
      is_awarded: false, created_at: iso(created),
    });
    let n = 0;
    const quoteBase = [...existing.quotes];
    for (const [name, total, transit, free] of bidders) {
      n += 1;
      const number = nextNumber(quoteBase, 'quote_number', 'QUO', year);
      quoteBase.push({ quote_number: number });
      quotes.push({
        id: `seed-quote-pick-${n}`, quote_number: number, rfq_id: PICK_RFQ_ID, lane_id: laneId, carrier_id: carrier(name)!.id,
        quote_type: 'spot', status: 'submitted', version: 1, base_freight_rate: total - 140, currency: 'USD', rate_unit: 'per 40HC',
        transit_time_days: transit, free_days_destination: free, surcharges: [{ name: 'BAF', amount: 140, type: 'fixed' }],
        total_landed_cost: total, notes: '', submitted_at: iso(closed - (4 - n) * HOUR), created_at: iso(closed - (4 - n) * HOUR), updated_at: iso(closed),
      });
    }
    for (const name of [...bidders.map((b) => b[0]), 'Meridian Cargo']) {
      const c = carrier(name);
      if (!c) continue;
      vendor_invitations.push({
        id: `seed-invite-pick-${c.id}`, rfq_id: PICK_RFQ_ID, carrier_id: c.id,
        status: name === 'Meridian Cargo' ? 'pending' : 'accepted', invited_at: iso(created), created_at: iso(created), updated_at: iso(created),
      });
    }
  }

  /* ---- message threads */
  const message_threads: Row[] = [];
  const messages: Row[] = [];
  const thread = (t: Row, rows: Array<{ from: 'us' | 'them'; text: string; at: number; auto?: boolean; id?: string }>) => {
    const last = rows[rows.length - 1];
    message_threads.push({ ...t, updatedAt: iso(last.at), created_at: iso(rows[0].at), updated_at: iso(last.at) });
    rows.forEach((m, i) => messages.push({
      id: m.id ?? `${t.id}-m${i + 1}`, threadId: t.id, from: m.from, text: m.text, createdAt: iso(m.at), auto: !!m.auto,
      created_at: iso(m.at), updated_at: iso(m.at),
    }));
  };

  // The alert a consignee already received, exactly as the dispatcher words it.
  // It is only built for a confirmed incident; a Watch produces no row here.
  const hormuz = events.find((e) => (e.corridors ?? []).includes('hormuz'));
  const alertFor = (container: string, recipientId: string, at: number) => {
    const shipment = shipments.find((s) => s.transportDoc === container);
    const recipient = customerRecipients.find((r) => r.id === recipientId);
    if (!hormuz || !shipment || !recipient) return [];
    try {
      const text = buildAlertMessage({
        event: hormuz, shipment, recipient, verdict: deriveStatus(hormuz, signals), baseUrl: existing.baseUrl ?? '',
        poNumbers: purchaseOrders.filter((p) => shipment.linkedPoIds.includes(p.id)).map((p) => p.poNumber),
      });
      return [{ from: 'us' as const, text, at, auto: true, id: alertMessageId({ eventId: hormuz.id, shipmentId: shipment.id, recipientId }, 0) }];
    } catch {
      return [];
    }
  };
  const you = { name: 'You', role: 'Operations' };

  thread({
    id: 'thread-rcp_gulf_pharma', kind: 'customer', title: 'Ravi Mehta (Gulf Pharma)', channel: 'WhatsApp',
    linked: { type: 'container', ref: 'MSKU7741026' }, recipientId: 'rcp_gulf_pharma', unread: 1,
    participants: [{ name: 'Ravi Mehta', role: 'Gulf Pharma Trading · consignee', handle: '********4410' }, you],
  }, [
    ...alertFor('MSKU7741026', 'rcp_gulf_pharma', now - 96 * MIN),
    ...alertFor('OOLU8842310', 'rcp_gulf_pharma', now - 95 * MIN),
    { from: 'them', text: 'Will it reach before 20 Dec? We have a production run starting on the 21st and need the packaging on site.', at: now - 70 * MIN },
  ]);

  thread({
    id: 'thread-priya-hormuz', kind: 'team', title: 'Priya (ops)', channel: 'Team', subject: 'Hormuz advisory',
    linked: { type: 'container', ref: 'OOLU8842310' }, unread: 1,
    participants: [{ name: 'Priya Nair', role: 'Operations', handle: 'pr***@acmepharma.in' }, you],
  }, [
    { from: 'them', text: 'Should we hold OOLU8842310 at Nhava Sheva for a week?', at: now - 2 * HOUR },
  ]);

  thread({
    id: 'thread-arcline-arc7731', kind: 'vendor', title: 'Arcline Forwarding', channel: 'Email',
    linked: { type: 'invoice', ref: 'ARC-7731' }, unread: 1,
    participants: [{ name: 'Arcline Forwarding', role: 'Billing desk', handle: 'bi*****@arclineforwarding.example' }, you],
  }, [
    { from: 'us', text: 'Invoice ARC-7731 is $410 above the awarded rate on Mundra to Hamburg. Can you tell us what the difference is?', at: now - 6 * HOUR },
    { from: 'them', text: 'The $410 difference is the new war-risk surcharge from 1 Dec.', at: now - 5 * HOUR },
  ]);

  thread({
    id: 'thread-rcp_al_noor', kind: 'customer', title: 'Al Noor Foods', channel: 'WhatsApp',
    linked: { type: 'container', ref: 'TGHU5520913' }, recipientId: 'rcp_al_noor', unread: 0,
    participants: [{ name: 'Imran Saleh', role: 'Al Noor Foods · consignee', handle: '********7735' }, you],
  }, [
    ...alertFor('TGHU5520913', 'rcp_al_noor', now - 23 * HOUR),
    { from: 'them', text: 'Thanks for the heads up. Keep us posted.', at: now - 22 * HOUR },
  ]);

  thread({
    id: 'thread-seabridge-rfq118', kind: 'vendor', title: 'Seabridge Logistics', channel: 'Vendor portal',
    linked: { type: 'rfq', ref: awardedNumber }, unread: 1,
    participants: [{ name: 'Seabridge Logistics', role: 'Rates desk', handle: 'ra***@seabridgelogistics.example' }, you],
  }, [
    { from: 'them', text: 'Can we quote with 7 free days at destination instead of 10?', at: now - 26 * HOUR },
  ]);

  /* ---- invoices billed against the demo awards: three of them above the agreed amount */
  const rfqNumber = (id: string) => (id === 'seed-rfq-savings-1' ? awardedNumber : existing.rfqs.find((r) => r.id === id)?.rfq_number);
  const port = (name: string, country: string, countryCode: string) => ({ port: name, country, countryCode });
  const NSA = port('Nhava Sheva', 'India', 'IN');
  const MUN = port('Mundra', 'India', 'IN');
  const JEA = port('Jebel Ali', 'UAE', 'AE');
  const invoiceRows: Array<[number: string, title: string, rfq: string, vendor: string, o: Row, d: Row, amount: number, hoursAgo: number, extra: Row]> = [
    ['SBL-4418', 'Ocean freight · 2 × 40HC', 'seed-rfq-savings-1', 'Seabridge Logistics', NSA, JEA, 3780, 20, { chargeType: 'freight', quantity: 2 }],
    ['SBL-4431', 'Detention at Jebel Ali · 10 days', 'seed-rfq-savings-1', 'Seabridge Logistics', NSA, JEA, 480, 19, { chargeType: 'detention', daysHeld: 10, dailyRate: 80 }],
    ['ARC-7731', 'Ocean freight · 4 × 40GP', 'seed-rfq-savings-3', 'Arcline Forwarding', MUN, port('Hamburg', 'Germany', 'DE'), 13650, 30, { chargeType: 'freight', quantity: 4 }],
    ['HBL-2207', 'Ocean freight · 6 × 40HC', 'seed-rfq-savings-2', 'Harbor Line', NSA, port('Newark', 'USA', 'US'), 24120, 44, { chargeType: 'freight', quantity: 6 }],
    ['BLF-0932', 'Ocean freight · 14 × 20GP', 'seed-rfq-savings-4', 'Bluefin Freight', port('Chennai', 'India', 'IN'), port('Singapore', 'Singapore', 'SG'), 9870, 52, { chargeType: 'freight', quantity: 14 }],
    ['MRD-1560', 'Ocean freight · 8 × 20GP', 'seed-rfq-savings-5', 'Meridian Cargo', MUN, JEA, 8720, 70, { chargeType: 'freight', quantity: 8 }],
  ];
  const invoices: Row[] = invoiceRows.flatMap(([number, title, rfqId, vendor, origin, destination, amount, hoursAgo, extra]) => {
    const gid = rfqNumber(rfqId);
    if (!gid) return [];
    const at = iso(now - hoursAgo * HOUR);
    return [{
      id: `seed-invoice-${number.toLowerCase()}`, invoiceNumber: number, title, gid, mode: 'fcl',
      vendor: { id: carrier(vendor)?.id ?? vendor, name: vendor }, origin, destination,
      status: 'pending_approval', approvers: ['Finance'], uploadedAt: at, invoiceAmount: amount, expectedAmount: amount,
      currency: 'USD', hasAttachment: true, isStarred: false, isPriority: false, createdAt: at, updatedAt: at,
      created_at: at, updated_at: at, ...extra,
    }];
  });

  return { insert: { profiles, rfqs, rfq_lanes, quotes, vendor_invitations, message_threads, messages, invoices }, patch };
}
