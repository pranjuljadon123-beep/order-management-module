import { test } from 'node:test';
import assert from 'node:assert/strict';

import { expectedAmountFor, awardRefs, overcharges, disputeEmailText, invoiceDifference, shortRef } from '../src/lib/invoices/expected.ts';
import { planAlertSync, filterThreads, unreadTotal, type MessageThread, type ThreadMessage } from '../src/lib/messages/alertSync.ts';
import { suggestReply, type ContainerContext } from '../src/lib/messages/suggestReply.ts';
import { buildBrief, bestAlternative, defaultCopilotTab, type BriefRisk, type BriefRfq } from '../src/lib/copilot/brief.ts';
import { agentSummaries, readAgentState, biggestRateMove, AGENTS } from '../src/lib/copilot/agents.ts';
import { detectEmailRfqRequest, vendorTagIn, buildRfqDraft, carriersForTag, withBookingEdits, editsFrom } from '../src/lib/copilot/emailRfq.ts';
import { readEmbedEmail, COPILOT_EMBED_ALLOWED_ORIGINS } from '../src/lib/copilot/embed.ts';
import { parseBookingEmail, SAMPLE_BOOKING_EMAIL } from '../src/lib/procurement/emailIntake.ts';
import { buildProcurementSeed } from '../src/mock/procurementSeed.ts';
import { buildWorkspaceSeed, GULF_VENDORS } from '../src/mock/workspaceSeed.ts';
import { isAwaitingPick } from '../src/lib/controlTower.ts';

const NOW = Date.parse('2026-12-09T10:00:00.000Z');

/** The store as a first visit builds it: procurement demo rows, then the workspace rows on top. */
function demoStore() {
  const p = buildProcurementSeed({ carriers: [], rfqs: [], quotes: [], awards: [], now: NOW });
  const w = buildWorkspaceSeed({ carriers: p.carriers, rfqs: p.rfqs, quotes: p.quotes, profiles: [], now: NOW, baseUrl: 'https://app.example' });
  const store: Record<string, any[]> = { ...p, profiles: [] };
  for (const [table, rows] of Object.entries(w.insert)) store[table] = [...(store[table] ?? []), ...rows];
  for (const patch of w.patch) Object.assign(store[patch.table].find((r) => r.id === patch.id) ?? {}, patch.set);
  return store;
}

function checkedInvoices(store: Record<string, any[]>) {
  const refs = awardRefs(store.awards, store.rfqs, store.quotes);
  return store.invoices.map((i) => ({ ...i, ...(() => { const r = expectedAmountFor(i, refs); return { expectedAmount: r.expected, basis: r.basis }; })() }));
}

/* =============================================================== invoices */

const AWARD = { rfqNumber: 'RFQ-2026-118', awardedRate: 1800, allocatedQuantity: 42, freeDays: 7 };

test('I1 a freight invoice is checked against awarded rate times containers', () => {
  const r = expectedAmountFor({ gid: 'RFQ-2026-118', invoiceAmount: 3780, chargeType: 'freight', quantity: 2 }, [AWARD]);
  assert.deepEqual(r, { expected: 3600, basis: 'Award RFQ-118 · $1,800 × 2' });
});

test('I2 with no quantity on the invoice, the whole awarded quantity is expected', () => {
  const r = expectedAmountFor({ gid: 'RFQ-2026-118', invoiceAmount: 75600 }, [AWARD]);
  assert.equal(r.expected, 1800 * 42);
  assert.equal(r.basis, 'Award RFQ-118 · $1,800 × 42');
});

test('I3 detention is charged only beyond the free days on the winning quote', () => {
  const r = expectedAmountFor({ gid: 'RFQ-2026-118', invoiceAmount: 480, chargeType: 'detention', daysHeld: 10, dailyRate: 80 }, [AWARD]);
  assert.deepEqual(r, { expected: 240, basis: 'Award RFQ-118 · 7 free days' });
  const within = expectedAmountFor({ gid: 'RFQ-2026-118', invoiceAmount: 80, chargeType: 'demurrage', daysHeld: 5, dailyRate: 80 }, [AWARD]);
  assert.equal(within.expected, 0, 'inside the free days nothing is due');
});

test('I4 a rate card is used when there is no award, and the tariff on file when there is neither', () => {
  const card = expectedAmountFor({ gid: 'X1', invoiceAmount: 3000, rateCardNumber: 'RC-0112' }, [], [{ number: 'RC-0112', totalRate: 2900 }]);
  assert.deepEqual(card, { expected: 2900, basis: 'Rate card RC-0112' });
  const none = expectedAmountFor({ gid: '250226WXPG', invoiceAmount: 524885.99, expectedAmount: 100000 }, [AWARD]);
  assert.deepEqual(none, { expected: 100000, basis: 'Tariff on file' });
  assert.equal(shortRef('RC-2026-0001'), 'RC-0001');
});

test('I5 the demo has six invoices on awards, three overcharged: $180, $240 and $410', () => {
  const invoices = checkedInvoices(demoStore());
  assert.equal(invoices.length, 6);
  assert.ok(invoices.every((i) => i.basis.startsWith('Award RFQ-')), 'every one is matched to an award');
  const over = overcharges(invoices);
  assert.deepEqual(over.map((o) => [o.invoiceNumber, o.vendorName, o.difference]), [
    ['ARC-7731', 'Arcline Forwarding', 410],
    ['SBL-4431', 'Seabridge Logistics', 240],
    ['SBL-4418', 'Seabridge Logistics', 180],
  ]);
  assert.equal(over.reduce((s, o) => s + o.difference, 0), 830);
  assert.equal(invoices.filter((i) => invoiceDifference(i) === 0).length, 3);
});

test('I6 an invoice checked only against the tariff on file, or already rejected, is not put up for dispute', () => {
  const base = { id: '1', invoiceNumber: 'A', vendor: { name: 'V' }, currency: 'USD', invoiceAmount: 200, expectedAmount: 100 };
  assert.equal(overcharges([{ ...base, basis: 'Tariff on file', status: 'pending' }]).length, 0);
  assert.equal(overcharges([{ ...base, basis: 'Award RFQ-1 · $100 × 1', status: 'rejected' }]).length, 0);
  assert.equal(overcharges([{ ...base, basis: 'Award RFQ-1 · $100 × 1', status: 'pending' }]).length, 1);
});

test('I7 the dispute draft states the billed, agreed and disputed amounts', () => {
  const [arc] = overcharges(checkedInvoices(demoStore()));
  const text = disputeEmailText(arc);
  assert.match(text, /ARC-7731/);
  assert.match(text, /\$13,650/);
  assert.match(text, /\$13,240/);
  assert.match(text, /\$410/);
});

/* =============================================================== messages */

test('M1 the demo has five threads, and the award they refer to is RFQ-2026-118', () => {
  const store = demoStore();
  assert.equal(store.message_threads.length, 5);
  assert.deepEqual(store.message_threads.map((t) => t.linked.ref).sort(), ['ARC-7731', 'MSKU7741026', 'OOLU8842310', 'RFQ-2026-118', 'TGHU5520913']);
  assert.equal(store.rfqs.find((r) => r.id === 'seed-rfq-savings-1').rfq_number, 'RFQ-2026-118');
  const ravi = store.messages.filter((m) => m.threadId === 'thread-rcp_gulf_pharma').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  assert.equal(ravi[0].auto, true);
  assert.match(ravi[0].text, /^LaneWatch · ACT NOW\nHi Ravi,/);
  assert.equal(ravi[ravi.length - 1].from, 'them');
  assert.match(ravi[ravi.length - 1].text, /^Will it reach before 20 Dec\?/);
});

test('M2 seeding twice adds nothing the second time', () => {
  const store = demoStore();
  const again = buildWorkspaceSeed({ carriers: store.carriers, rfqs: store.rfqs, quotes: store.quotes, profiles: store.profiles, now: NOW });
  assert.equal(again.insert.rfqs.length, 0);
  assert.equal(again.insert.profiles.length, 0);
  assert.equal(again.patch.length, 0);
});

const SHIP = { id: 'shp_gp_7741', transportDoc: 'MSKU7741026', consigneeName: 'Gulf Pharma Trading' };
const RCP = { id: 'rcp_gulf_pharma', name: 'Ravi Mehta', channel: 'whatsapp', maskedHandle: '********4410' };
const ALERT = { eventId: 'evt_1', shipmentId: 'shp_gp_7741', recipientId: 'rcp_gulf_pharma', channel: 'whatsapp', text: 'LaneWatch · ACT NOW', createdAt: '2026-12-09T08:00:00.000Z' };

test('M3 a sent LaneWatch alert is added to the customer thread once, as an automatic message', () => {
  const first = planAlertSync({ alerts: [ALERT], shipments: [SHIP], recipients: [RCP], threads: [], messages: [] });
  assert.equal(first.threads.length, 1);
  assert.equal(first.threads[0].kind, 'customer');
  assert.equal(first.threads[0].linked.ref, 'MSKU7741026');
  assert.equal(first.threads[0].participants[0].handle, '********4410', 'only the masked handle is carried');
  assert.equal(first.messages.length, 1);
  assert.equal(first.messages[0].auto, true);
  assert.equal(first.messages[0].from, 'us');

  const second = planAlertSync({ alerts: [ALERT], shipments: [SHIP], recipients: [RCP], threads: first.threads, messages: first.messages });
  assert.deepEqual(second, { threads: [], messages: [] });

  const resend = planAlertSync({ alerts: [ALERT, { ...ALERT, createdAt: '2026-12-09T09:00:00.000Z' }], shipments: [SHIP], recipients: [RCP], threads: first.threads, messages: first.messages });
  assert.equal(resend.messages.length, 1, 'a later update is one more message in the same thread');
  assert.equal(resend.messages[0].threadId, first.threads[0].id);
});

test('M4 an internal channel never becomes a customer conversation', () => {
  const plan = planAlertSync({
    alerts: [{ ...ALERT, recipientId: 'rcp_3', channel: 'slack' }], shipments: [SHIP],
    recipients: [{ id: 'rcp_3', name: 'Ops channel', channel: 'slack', maskedHandle: '#ops-****' }], threads: [], messages: [],
  });
  assert.deepEqual(plan, { threads: [], messages: [] });
});

const THREAD: MessageThread = {
  id: 't1', kind: 'customer', title: 'Ravi Mehta (Gulf Pharma)', channel: 'WhatsApp',
  linked: { type: 'container', ref: 'MSKU7741026' }, participants: [], unread: 1,
};
const msg = (from: 'us' | 'them', text: string, at: string): ThreadMessage => ({ id: at, threadId: 't1', from, text, createdAt: at });
const CONTAINER: ContainerContext = {
  container: 'MSKU7741026', origin: 'Nhava Sheva', destination: 'Jebel Ali', status: 'ACT_NOW',
  eventTitle: 'Shipping advisory after regional conflict, Strait of Hormuz', eventEndsAt: '2026-12-24T00:00:00.000Z',
  plannedDeparture: '2026-12-05T00:00:00.000Z', plannedArrival: '2026-12-14T00:00:00.000Z',
  revisedFrom: '2026-12-18T00:00:00.000Z', revisedTo: '2026-12-20T00:00:00.000Z', cargoValueText: 'USD 186,400',
  poNumbers: ['PO-5101', 'PO-5102'], tightPo: { poNumber: 'PO-5102', needBy: '2026-12-19' }, nextPo: { poNumber: 'PO-5102', needBy: '2026-12-19' },
};
const RAVI = 'Will it reach before 20 Dec? We have a production run starting on the 21st and need the packaging on site.';

test('M5 a reply is suggested only when the other side spoke last', () => {
  assert.equal(suggestReply(THREAD, [msg('them', RAVI, '1'), msg('us', 'On it', '2')], { container: CONTAINER }), null);
  assert.equal(suggestReply(THREAD, [], { container: CONTAINER }), null);
  const s = suggestReply(THREAD, [msg('us', 'alert', '1'), msg('them', RAVI, '2')], { container: CONTAINER });
  assert.ok(s);
  assert.match(s.draft, /^Hi Ravi,/);
  assert.match(s.draft, /18 to 20 Dec/);
  assert.match(s.draft, /estimate, not a carrier commitment/);
  assert.match(s.draft, /production run on the 21st/);
  assert.deepEqual(s.action, { label: 'Get air quote', kind: 'air_quote' });
});

test('M5b a customer thread titled by company greets the person, not the company', () => {
  const alNoor: MessageThread = { ...THREAD, title: 'Al Noor Foods', participants: [{ name: 'Imran Saleh' }, { name: 'You' }] };
  const s = suggestReply(alNoor, [msg('them', 'Thanks for the heads up. Keep us posted.', '1')], { container: CONTAINER });
  assert.match(s!.draft, /^Thanks Imran\./);
  assert.equal(s!.action.kind, 'open_lanewatch');
});

test('M6 a draft never passes on an unconfirmed (Watch) incident', () => {
  const s = suggestReply(THREAD, [msg('them', RAVI, '1')], { container: { ...CONTAINER, status: 'WATCH' } });
  assert.ok(s);
  assert.doesNotMatch(s.draft, /Hormuz|18 to 20|advisory|delay/i);
  assert.match(s.draft, /planned arrival of 14 Dec/);
});

test('M7 vendor and invoice replies quote the award', () => {
  const rfqThread: MessageThread = { ...THREAD, kind: 'vendor', title: 'Seabridge Logistics', linked: { type: 'rfq', ref: 'RFQ-2026-118' } };
  const rfq = suggestReply(rfqThread, [msg('them', 'Can we quote with 7 free days at destination instead of 10?', '1')], {
    rfq: { id: 'r', number: 'RFQ-2026-118', lane: 'Nhava Sheva → Jebel Ali', equipment: '40HC', containers: 42, bids: 3, deadline: null, biddingOpen: false, awardedTo: 'Seabridge Logistics', awardedRate: 1800, freeDays: 7 },
  });
  assert.match(rfq!.draft, /awarded to Seabridge Logistics at \$1,800 per container with 7 free days/);

  const invThread: MessageThread = { ...THREAD, kind: 'vendor', title: 'Arcline Forwarding', linked: { type: 'invoice', ref: 'ARC-7731' } };
  const inv = suggestReply(invThread, [msg('them', 'The $410 difference is the new war-risk surcharge from 1 Dec.', '1')], {
    invoice: { id: 'i', number: 'ARC-7731', vendor: 'Arcline Forwarding', amount: 13650, expected: 13240, difference: 410, basis: 'Award RFQ-0003 · $3,310 × 4' },
  });
  assert.match(inv!.draft, /\$13,240/);
  assert.match(inv!.draft, /\$410/);
  assert.equal(inv!.action.kind, 'open_invoice');
});

test('M8 threads filter by kind and search, and unread adds up', () => {
  const threads: MessageThread[] = [THREAD, { ...THREAD, id: 't2', kind: 'vendor', title: 'Seabridge Logistics', linked: { type: 'rfq', ref: 'RFQ-2026-118' }, unread: 2 }];
  assert.deepEqual(filterThreads(threads, 'vendor', '').map((t) => t.id), ['t2']);
  assert.deepEqual(filterThreads(threads, 'all', 'msku').map((t) => t.id), ['t1']);
  assert.deepEqual(filterThreads(threads, 'all', 'free days', { t2: '7 free days' }).map((t) => t.id), ['t2']);
  assert.equal(unreadTotal(threads), 3);
});

/* ================================================================ copilot */

const RISK: BriefRisk[] = [
  { container: 'MSKU7741026', consignee: 'Gulf Pharma Trading', cargoValue: 186400, status: 'ACT_NOW', eventTitle: 'Hormuz', revisedText: '18 to 20 Dec', tightPo: { poNumber: 'PO-5102', needByText: '19 Dec' } },
  { container: 'TGHU5520913', consignee: 'Al Noor Foods', cargoValue: 128200, status: 'ACT_NOW', eventTitle: 'Hormuz', revisedText: '15 to 17 Dec', tightPo: { poNumber: 'PO-5110', needByText: '16 Dec' } },
  { container: 'OOLU8842310', consignee: 'Gulf Pharma Trading', cargoValue: 98000, status: 'ACT_NOW', eventTitle: 'Hormuz', revisedText: '21 to 22 Dec', tightPo: null },
];
const QUESTION = [{ threadId: 'thread-rcp_gulf_pharma', name: 'Ravi Mehta (Gulf Pharma)', container: 'MSKU7741026', text: RAVI }];
const PICK: BriefRfq = {
  rfqId: 'seed-rfq-pick-1', laneId: 'l', rfqNumber: 'RFQ-2026-0119', lane: 'Mundra → Rotterdam', equipment: '40HC', containers: 12, pastAverage: 3600,
  bids: [
    { quoteId: 'q1', carrierId: 'c1', vendor: 'Westgate Shipping', rate: 3240, transitDays: 26, freeDays: 10 },
    { quoteId: 'q2', carrierId: 'c2', vendor: 'Coastal Express', rate: 3290, transitDays: 21, freeDays: 14 },
    { quoteId: 'q3', carrierId: 'c3', vendor: 'Harbor Line', rate: 3420, transitDays: 24, freeDays: 10 },
  ],
};

test('C1 the brief has at most three cards, ordered by money at risk', () => {
  const over = overcharges(checkedInvoices(demoStore()));
  const cards = buildBrief({ risk: RISK, questions: QUESTION, overcharges: over, awaitingPick: [PICK] });
  assert.deepEqual(cards.map((c) => c.kind), ['lanewatch', 'rfq', 'invoices']);
  assert.deepEqual(cards.map((c) => c.money), [314600, 4320, 830]);

  const [lw, rfq, inv] = cards;
  assert.match(lw.title, /^2 containers of 3 at risk/);
  assert.match(lw.moneyLabel, /\$314,600 of the \$412,600/);
  assert.equal(lw.primary.type, 'navigate');
  assert.equal(lw.primary.label, 'Reply to Ravi');

  assert.match(rfq.lines[1], /Westgate Shipping at \$3,240, \$360 below your past average of \$3,600, saving \$4,320 \(10%\)/);
  assert.match(rfq.lines[2], /Coastal Express: \$50 more per container, 5 days faster, 14 free days/);
  assert.equal(rfq.primary.type, 'award');

  assert.match(inv.title, /3 invoices overcharged by \$830/);
  assert.equal(inv.primary.type, 'disputes');
});

test('C2 an unconfirmed (Watch) incident never becomes a brief card', () => {
  const cards = buildBrief({ risk: RISK.map((r) => ({ ...r, status: 'WATCH' as const })), questions: QUESTION, overcharges: [], awaitingPick: [] });
  assert.deepEqual(cards, []);
});

test('C3 a confirmed container with no tight PO and no customer question is not raised', () => {
  const cards = buildBrief({ risk: [RISK[2]], questions: [], overcharges: [], awaitingPick: [] });
  assert.deepEqual(cards, []);
});

test('C4 the alternative is a dearer bid that is faster or gives more free days, or none', () => {
  assert.equal(bestAlternative(PICK.bids)?.bid.vendor, 'Coastal Express');
  assert.equal(bestAlternative([PICK.bids[0]]), null);
  assert.equal(bestAlternative([PICK.bids[0], { ...PICK.bids[2], transitDays: 30 }]), null);
});

test('C5 the demo RFQ waiting for a pick has closed bidding, three bids and nothing awarded', () => {
  const store = demoStore();
  const rfq = store.rfqs.find((r) => r.id === 'seed-rfq-pick-1');
  assert.ok(rfq);
  const quotes = store.quotes.filter((q) => q.rfq_id === rfq.id);
  assert.equal(quotes.length, 3);
  assert.equal(isAwaitingPick(rfq, true, NOW), true);
  assert.equal(store.awards.filter((a) => a.rfq_id === rfq.id).length, 0, 'the demo awards nothing by itself');
  assert.equal(store.awards.length, 5, 'the savings shown in part 1 are untouched');
});

test('C6 the launcher opens on Brief before midday and Chat after', () => {
  assert.equal(defaultCopilotTab(new Date(2026, 11, 9, 8, 30)), 'brief');
  assert.equal(defaultCopilotTab(new Date(2026, 11, 9, 12, 0)), 'chat');
});

test('C7 agent switches default to on and survive a bad saved value', () => {
  assert.equal(AGENTS.length, 6);
  assert.ok(Object.values(readAgentState(null)).every(Boolean));
  assert.equal(readAgentState('{"vendor_chaser":false}').vendor_chaser, false);
  assert.equal(readAgentState('{"vendor_chaser":false}').rate_watcher, true);
  assert.ok(Object.values(readAgentState('not json')).every(Boolean));
});

test('C8 agent summaries are worked out from the data given', () => {
  const store = demoStore();
  const s = agentSummaries({
    emails: [{ status: 'rfq_created', receivedAt: new Date(NOW - 86_400_000).toISOString() }, { status: 'ignored', receivedAt: new Date(NOW - 3_600_000).toISOString() }],
    signalsScanned: 20, confirmedIncidents: 1, watchIncidents: 0, containersAtRisk: 3,
    invoicesChecked: 6, overchargedCount: 3, overchargedTotal: 830,
    openRfqs: [{ invited: ['a', 'b', 'c'], bidders: ['a'] }],
    containers: [{ container: 'MSKU7741026', daysUsed: 6, freeDays: 7 }, { container: 'X', daysUsed: 1, freeDays: 10 }],
    baseline: store.rate_baseline as any, now: new Date(NOW),
  });
  assert.equal(s.email_rfq, '1 RFQ created from email this week, 0 waiting for review, 1 ignored');
  assert.match(s.disruption, /1 confirmed incident touching 3 containers/);
  assert.equal(s.invoice_audit, '6 invoices checked; 3 overcharged by $830');
  assert.equal(s.vendor_chaser, '2 vendors yet to bid on 1 open RFQ; reminders drafted, none sent');
  assert.equal(s.detention_guard, '1 container within 3 days of the free-day limit: MSKU7741026');
  assert.ok(biggestRateMove(store.rate_baseline as any));
  assert.match(s.rate_watcher, /(up|down) \d/);
});

const PASTED = `Create an RFQ from this email and send it to my Gulf vendors:
From: ${SAMPLE_BOOKING_EMAIL.from}
Subject: ${SAMPLE_BOOKING_EMAIL.subject}

${SAMPLE_BOOKING_EMAIL.body}`;

test('C9 a pasted email with "create an RFQ" is recognised, a plain question is not', () => {
  const hit = detectEmailRfqRequest(PASTED, ['Gulf']);
  assert.ok(hit);
  assert.equal(hit.email.from, 'ravi.mehta@acmepharma.in');
  assert.equal(hit.email.subject, SAMPLE_BOOKING_EMAIL.subject);
  assert.equal(hit.vendorTag, 'Gulf');
  const parsed = parseBookingEmail({ ...hit.email, receivedAt: '2026-12-09T10:00:00.000Z' });
  assert.deepEqual(parsed.missing, []);
  assert.deepEqual(parsed.equipment, [{ type: '40HC', qty: 2 }]);

  assert.equal(detectEmailRfqRequest('Create an RFQ for Shanghai → Hamburg, ocean FCL, 40HC, deadline next Friday'), null);
  assert.equal(detectEmailRfqRequest('Which shipments are delayed and why?'), null);
  assert.equal(vendorTagIn('send to my Baltic vendors', ['Gulf']), null, 'an unknown group is not guessed');
});

test('C10 "my Gulf vendors" resolves to the five tagged carriers', () => {
  const store = demoStore();
  const gulf = carriersForTag(store.carriers as any, 'Gulf');
  assert.deepEqual(gulf.map((c) => c.name).sort(), [...GULF_VENDORS].sort());
  assert.equal(carriersForTag(store.carriers as any, null).length, store.carriers.length);

  const parsed = parseBookingEmail({ ...SAMPLE_BOOKING_EMAIL, receivedAt: '2026-12-09T10:00:00.000Z' });
  const draft = buildRfqDraft({
    parsed, carriers: store.carriers as any, vendorIds: gulf.map((c) => c.id), vendorTag: 'Gulf',
    baseline: store.rate_baseline as any, defaultBidWindowHours: 24,
  });
  assert.equal(draft.lane, 'Nhava Sheva → Jebel Ali');
  assert.equal(draft.equipment, '2x40HC');
  assert.equal(draft.weight, '18 t per container');
  assert.equal(draft.incoterm, 'FOB');
  assert.match(draft.vendorLabel, /^5 Gulf vendors: /);
  assert.equal(draft.pastAverage, '$2,000 per container over 7 months');
});

test('C11 edits are applied and missing fields are worked out again', () => {
  const parsed = parseBookingEmail({ from: 'a@acmepharma.in', subject: 'Need 2x40HC Nhava Sheva to Jebel Ali, 12 Dec', body: 'Please quote 2x40HC Nhava Sheva to Jebel Ali, ready 12 Dec.', receivedAt: '2026-12-09T10:00:00.000Z' });
  assert.deepEqual(parsed.missing, ['weight']);
  const fixed = withBookingEdits(parsed, { ...editsFrom(parsed), weight: '18', destination: 'Dubai' });
  assert.deepEqual(fixed.missing, []);
  assert.equal(fixed.destination, 'Jebel Ali');
  assert.equal(fixed.weightPerContainerTonnes, 18);
  assert.deepEqual(withBookingEdits(parsed, { ...editsFrom(parsed), qty: '0' }).missing, ['equipment', 'weight']);
});

test('C12 the embedded panel only reads an email from an allowed origin', () => {
  const data = { type: 'daistrix:email', from: 'Ravi <ravi.mehta@acmepharma.in>', subject: 'Need 2x40HC', body: 'Please quote', receivedAt: '2026-12-09T10:00:00.000Z' };
  assert.ok(readEmbedEmail(COPILOT_EMBED_ALLOWED_ORIGINS[0], data));
  assert.equal(readEmbedEmail('https://evil.example', data), null);
  assert.equal(readEmbedEmail(COPILOT_EMBED_ALLOWED_ORIGINS[0], { ...data, type: 'other' }), null);
  assert.equal(readEmbedEmail(COPILOT_EMBED_ALLOWED_ORIGINS[0], { type: 'daistrix:email', body: 42 }), null);
  assert.equal(readEmbedEmail(COPILOT_EMBED_ALLOWED_ORIGINS[0], 'daistrix:email'), null);
});
