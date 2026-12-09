import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseBookingEmail, missingText, SAMPLE_BOOKING_EMAIL } from '../src/lib/procurement/emailIntake.ts';
import { intakeAddressFor, isAllowedSender } from '../src/lib/procurement/intakeAddress.ts';
import { parseBaselineCsv, laneKey, baselineAverage, baselineSummary, type BaselineRow } from '../src/lib/procurement/baseline.ts';
import { savingsForAward, laneSavings, totalSavings, bestLaneText, bestLane } from '../src/lib/procurement/savings.ts';
import { buildBidSummary, isBiddingClosed } from '../src/lib/procurement/bidSummary.ts';
import { buildProcurementSeed } from '../src/mock/procurementSeed.ts';
import { awardsToInputs } from '../src/lib/procurement/savings.ts';

const RECEIVED = '2026-12-09T10:00:00.000Z';
const parse = (subject: string, body: string) => parseBookingEmail({ from: 'ravi.mehta@acmepharma.in', subject, body, receivedAt: RECEIVED });

/* ================================================================== email */

test('E1 the sample email parses with nothing missing', () => {
  const p = parseBookingEmail({ ...SAMPLE_BOOKING_EMAIL, receivedAt: RECEIVED });
  assert.equal(p.origin, 'Nhava Sheva');
  assert.equal(p.destination, 'Jebel Ali');
  assert.equal(p.readyDate, '2026-12-12');
  assert.deepEqual(p.equipment, [{ type: '40HC', qty: 2 }], 'subject and body describe the same two boxes');
  assert.equal(p.weightPerContainerTonnes, 18);
  assert.equal(p.commodity, 'Pharma packaging material');
  assert.equal(p.incoterm, 'FOB');
  assert.equal(p.bidDeadline, '2026-12-10T11:30:00.000Z', 'tomorrow 5 pm India time');
  assert.deepEqual(p.missing, []);
  assert.equal(p.confidence, 1);
});

test('E2 an email without weight lists it in missing', () => {
  const p = parse('RFQ', 'Please quote 2x40HC Nhava Sheva to Jebel Ali, cargo ready 12 Dec. FOB.');
  assert.deepEqual(p.missing, ['weight']);
  assert.equal(p.weightPerContainerTonnes, null);
  assert.equal(missingText(p.missing), 'weight missing');
});

test('E3 container counts are read the way people write them', () => {
  assert.deepEqual(parse('', 'need 2x40HC').equipment, [{ type: '40HC', qty: 2 }]);
  assert.deepEqual(parse('', "need 2 x 40' HC").equipment, [{ type: '40HC', qty: 2 }]);
  assert.deepEqual(parse('', 'need two 40 feet').equipment, [{ type: '40GP', qty: 2 }]);
  assert.deepEqual(parse('', 'need a 20ft').equipment, [{ type: '20GP', qty: 1 }]);
  assert.deepEqual(parse('', 'need 1 x 20ft reefer').equipment, [{ type: '20RF', qty: 1 }]);
  assert.deepEqual(parse('', 'cargo ready 12 Dec, 18 t').equipment, [], 'a date and a weight are not containers');
});

test('E4 weights and dates are normalised', () => {
  assert.equal(parse('', '2x40HC, 18 t each').weightPerContainerTonnes, 18);
  assert.equal(parse('', '2x40HC, 18 tons each').weightPerContainerTonnes, 18);
  assert.equal(parse('', '2x40HC, 18000 kg each').weightPerContainerTonnes, 18);
  assert.equal(parse('', 'ready 12 Dec').readyDate, '2026-12-12');
  assert.equal(parse('', 'ready 12/12').readyDate, '2026-12-12');
  assert.equal(parse('', 'ready first week Jan').readyDate, '2027-01-01', 'January after a December email is next year');
});

test('E5 port aliases resolve to one name', () => {
  const p = parse('', 'quote 1 x 40HC from JNPT to Dubai, ready 14 Dec, 20 t');
  assert.equal(p.origin, 'Nhava Sheva');
  assert.equal(p.destination, 'Jebel Ali');
  const q = parse('', 'quote 1x20ft INMUN to New York ready 14 Dec, 12 t');
  assert.equal(q.origin, 'Mundra');
  assert.equal(q.destination, 'Newark');
  assert.equal(parse('', '1x40HC Tughlakabad to Hamburg').origin, 'Delhi ICD');
});

test('E6 nothing is guessed: an empty email is missing everything', () => {
  const p = parse('Hello', 'Can you help with a shipment?');
  assert.deepEqual(p.missing, ['origin', 'destination', 'readyDate', 'equipment', 'weight']);
  assert.equal(p.bidDeadline, null);
});

/* ================================================================= sender */

test('A1 the intake address is built from the company slug', () => {
  assert.equal(intakeAddressFor('acme'), 'rfq.acme@in.daistrix.com');
  assert.equal(intakeAddressFor('Acme Pharma!'), 'rfq.acme-pharma@in.daistrix.com');
});

test('A2 a sender outside the allowed domains is rejected', () => {
  const allowed = ['acmepharma.in'];
  assert.equal(isAllowedSender('ravi.mehta@acmepharma.in', allowed), true);
  assert.equal(isAllowedSender('Ravi Mehta <Ravi.Mehta@AcmePharma.in>', allowed), true);
  assert.equal(isAllowedSender('someone@gmail.com', allowed), false);
  assert.equal(isAllowedSender('ravi@acmepharma.in.evil.example', allowed), false);
  assert.equal(isAllowedSender('ravi@notacmepharma.in', allowed), false);
  assert.equal(isAllowedSender('not-an-address', allowed), false);
  assert.equal(isAllowedSender('ravi.mehta@acmepharma.in', []), false, 'an empty list accepts nobody');
});

/* =============================================================== baseline */

const row = (over: Partial<BaselineRow>): BaselineRow => ({
  month: '2026-05', origin: 'Nhava Sheva', destination: 'Jebel Ali', equipment: '40HC',
  containers: 10, rate_per_container: 2000, currency: 'USD', ...over,
});
const NS_JA = laneKey('Nhava Sheva', 'Jebel Ali', '40HC');

test('K1 one lane key whatever the ports and box were called', () => {
  assert.equal(laneKey('JNPT', 'Dubai', "40' HC"), NS_JA);
  assert.equal(laneKey('INNSA', 'AEJEA', '40ft HC'), NS_JA);
  assert.notEqual(laneKey('Nhava Sheva', 'Jebel Ali', '40GP'), NS_JA);
});

test('K2 the past average is weighted by containers', () => {
  const rows = [row({ containers: 30, rate_per_container: 1900 }), row({ month: '2026-06', containers: 10, rate_per_container: 2300 })];
  const avg = baselineAverage(rows, NS_JA);
  assert.equal(avg?.average, 2000);
  assert.equal(avg?.containers, 40);
  assert.equal(avg?.months, 2);
  assert.equal(baselineAverage(rows, laneKey('Mundra', 'Hamburg', '40GP')), null);
});

test('K3 a CSV is parsed with row-numbered errors', () => {
  const csv = [
    'month,origin,destination,equipment,containers,rate_per_container,currency',
    '2026-05,JNPT,Dubai,40HC,12,2010,USD',
    'May 2026,Mundra,Hamburg,40GP,ten,3900,USD',
    '2026-13,Mundra,Hamburg,40GP,10,3900,USD',
    '06/2026,Mundra,Hamburg,40ft,10,"3,900",USD',
  ].join('\n');
  const { rows, errors } = parseBaselineCsv(csv);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { month: '2026-05', origin: 'Nhava Sheva', destination: 'Jebel Ali', equipment: '40HC', containers: 12, rate_per_container: 2010, currency: 'USD' });
  assert.equal(rows[1].month, '2026-06');
  assert.equal(rows[1].rate_per_container, 3900);
  assert.deepEqual(errors.map((e) => e.row), [3, 4]);
  assert.match(errors[0].message, /containers/);
  assert.match(errors[1].message, /month/);
});

test('K3 a CSV with a missing column is refused outright', () => {
  const { rows, errors } = parseBaselineCsv('month,origin,destination\n2026-05,a,b');
  assert.equal(rows.length, 0);
  assert.match(errors[0].message, /Missing columns: equipment, containers, rate_per_container, currency/);
});

/* ================================================================ savings */

test('V1 $2,000 past average and a $1,800 award on 42 containers is -10% and $8,400 saved', () => {
  const s = savingsForAward({ laneKey: NS_JA, awardedRatePerContainer: 1800, containers: 42 }, [row({})]);
  assert.deepEqual(s, { pastAverage: 2000, newRate: 1800, changePct: -10, saved: 8400 });
});

test('V2 a lane that got more expensive shows a negative saving', () => {
  const s = savingsForAward({ laneKey: NS_JA, awardedRatePerContainer: 2100, containers: 8 }, [row({})]);
  assert.equal(s.changePct, 5);
  assert.equal(s.saved, -800);
});

test('V3 a lane with no baseline is listed as "No past data" and excluded from the total', () => {
  const noData = laneKey('Ho Chi Minh City', 'Hamburg', '40HC');
  const lanes = laneSavings([
    { laneKey: NS_JA, awardedRatePerContainer: 1800, containers: 42 },
    { laneKey: noData, awardedRatePerContainer: 2900, containers: 100 },
  ], [row({})]);
  const unknown = lanes.find((l) => l.laneKey === noData);
  assert.equal(unknown?.note, 'No past data');
  assert.equal(unknown?.saved, null);
  assert.deepEqual(totalSavings(lanes), { saved: 8400, baselineSpend: 84000, percent: 10, containers: 42, lanes: 1 });
});

test('V4 the seeded demo adds up to $48,330 saved, 12.7% below past', () => {
  const seed = buildProcurementSeed({ carriers: [], rfqs: [], now: Date.parse(RECEIVED) });
  const summary = baselineSummary(seed.rate_baseline as BaselineRow[]);
  assert.equal(summary.containers, 412);
  assert.equal(summary.lanes, 6);
  assert.equal(summary.label, 'May 2026 to Nov 2026');

  const lanes = laneSavings(awardsToInputs(seed.awards, seed.rfq_lanes), seed.rate_baseline as BaselineRow[]);
  const total = totalSavings(lanes);
  assert.equal(total.saved, 48330);
  assert.equal(total.percent, 12.7);
  assert.equal(total.containers, 128);
  assert.equal(total.lanes, 5);
  assert.deepEqual(lanes.filter((l) => (l.saved ?? 0) < 0).map((l) => l.laneName), ['Mundra → Jebel Ali']);
  assert.equal(bestLaneText(bestLane(lanes)), 'Mundra → Hamburg · $3,900 → $3,310 (-15.1%)');
  assert.equal(seed.carriers.length, 8);
});

/* ============================================================ bid summary */

const invited = [
  { id: 'v1', name: 'Seabridge Logistics' }, { id: 'v2', name: 'Arcline Forwarding' },
  { id: 'v3', name: 'Bluefin Freight' }, { id: 'v4', name: 'Harbor Line' },
];
const rfq = { rfqNumber: 'RFQ-2026-0009', laneKey: NS_JA, containers: 2 };

test('B1 buildBidSummary ranks by all-in total and lists non-bidders', () => {
  const s = buildBidSummary(rfq, [
    { vendorId: 'v2', vendorName: 'Arcline Forwarding', allInTotal: 1950 },
    { vendorId: 'v1', vendorName: 'Seabridge Logistics', allInTotal: 1800 },
    { vendorId: 'v3', vendorName: 'Bluefin Freight', allInTotal: 2120 },
    { vendorId: 'v1', vendorName: 'Seabridge Logistics', allInTotal: 1900 },
  ], invited, [row({ containers: 98 })]);

  assert.deepEqual(s.ranked.map((b) => [b.rank, b.vendorId, b.allInTotal]), [[1, 'v1', 1800], [2, 'v2', 1950], [3, 'v3', 2120]]);
  assert.equal(s.lowest?.vendorName, 'Seabridge Logistics');
  assert.equal(s.spread, 320);
  assert.deepEqual(s.nonBidders, [{ id: 'v4', name: 'Harbor Line' }]);
  assert.ok(s.summaryEmailText.includes(
    'On this lane you paid $2,000 per container on average over the last 1 month. The lowest bid is $200 lower (10%), which saves $400 on these 2 containers.',
  ));
  assert.ok(s.summaryEmailText.includes('Did not bid: Harbor Line.'));
  assert.ok(s.summaryEmailText.includes('Nothing has been awarded.'));
});

test('B2 a lowest bid above the past average says so', () => {
  const s = buildBidSummary(rfq, [{ vendorId: 'v1', vendorName: 'Seabridge Logistics', allInTotal: 2100 }], invited, [row({})]);
  assert.ok(s.summaryEmailText.includes('The lowest bid is $100 higher (5%), which costs $200 more on these 2 containers.'));
  assert.equal(s.comparison?.lower, false);
});

test('B3 no bids and no baseline are stated plainly, never invented', () => {
  const none = buildBidSummary(rfq, [], invited, []);
  assert.equal(none.lowest, null);
  assert.equal(none.nonBidders.length, 4);
  assert.ok(none.summaryEmailText.includes('No vendor submitted a bid.'));
  const noBaseline = buildBidSummary(rfq, [{ vendorId: 'v1', vendorName: 'Seabridge Logistics', allInTotal: 1800 }], invited, []);
  assert.equal(noBaseline.comparison, null);
  assert.ok(noBaseline.summaryEmailText.includes('no past shipments on this lane'));
});

test('B4 bidding counts as closed when the window ended or it was closed by hand, not when cancelled', () => {
  assert.equal(isBiddingClosed({ status: 'OPEN', bidsOpen: true }), false);
  assert.equal(isBiddingClosed({ status: 'MY_APPROVAL', bidsOpen: false }), true);
  assert.equal(isBiddingClosed({ status: 'CLOSED', bidsOpen: false }), true);
  assert.equal(isBiddingClosed({ status: 'CANCELLED', bidsOpen: false }), false);
});
