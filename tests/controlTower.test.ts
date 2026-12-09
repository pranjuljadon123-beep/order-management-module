import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  trackingSummary, procurementSummary, parseEta, formatUsdCompact, laneWatchTile, procurementTile,
  readLayout, writeLayout, defaultLayout, CT_CARDS,
} from '../src/lib/controlTower.ts';

const NOW = Date.parse('2026-12-09T10:00:00.000Z');
const risk = { status: 'ACT_NOW' as const, eventId: 'e', label: 'l', text: 't', trackingUrl: 'u', alertedAt: null };
const usd = (amount: number) => ({ amount, currency: 'USD' });

const fleet = [
  { id: '1', status: 'in-transit' as const, cargoValue: usd(100000), carrierEta: '12 Dec 2026', prediction: { daysLate: 0 } },
  { id: '2', status: 'delayed' as const, cargoValue: usd(186400), carrierEta: '14 Dec 2026', prediction: { daysLate: 4 }, laneWatch: risk },
  { id: '3', status: 'delayed' as const, cargoValue: usd(128200), carrierEta: '11 Dec 2026', prediction: { daysLate: 4 }, laneWatch: risk },
  { id: '4', status: 'in-transit' as const, mode: 'air' as const, cargoValue: usd(50000), carrierEta: '10 Dec 2026', prediction: { daysLate: 0 } },
  { id: '5', status: 'yet-to-start' as const, cargoValue: usd(900000), carrierEta: '12 Dec 2026', prediction: { daysLate: 0 } },
  { id: '6', status: 'completed' as const, cargoValue: usd(900000), carrierEta: '20 Oct 2026', prediction: { daysLate: 0 }, laneWatch: risk },
];

test('T1 only containers in motion are counted, split by mode', () => {
  const s = trackingSummary(fleet, { now: NOW });
  assert.deepEqual(s.inMotion, { ocean: 3, air: 1, total: 4 });
  assert.equal(s.cargoValueOnWater, 464600, 'not started and delivered cargo is not on the water');
});

test('T2 at risk means in motion and touched by a live incident', () => {
  const s = trackingSummary(fleet, { now: NOW });
  assert.equal(s.atRiskCount, 2, 'a delivered container is no longer at risk');
  assert.equal(s.atRiskValue, 314600);
});

test('T3 arriving this week uses the expected arrival, not the original ETA', () => {
  const s = trackingSummary(fleet, { now: NOW });
  assert.equal(s.arrivingThisWeek, 3, '12 Dec, 15 Dec (11 + 4) and 10 Dec; 18 Dec (14 + 4) is outside the week');
  assert.equal(s.arrivingThisWeekValue, 278200);
  assert.equal(s.runningLate, 2);
});

test('T4 the mode filter narrows every LaneWatch number', () => {
  const air = trackingSummary(fleet, { mode: 'air', now: NOW });
  assert.deepEqual(air.inMotion, { ocean: 0, air: 1, total: 1 });
  assert.equal(air.cargoValueOnWater, 50000);
  assert.equal(air.atRiskCount, 0);
  assert.equal(trackingSummary(fleet, { mode: 'road', now: NOW }).inMotion.total, 0);
});

test('T5 ETAs and money are read and written one way', () => {
  assert.equal(parseEta('14 Dec 2026')?.toISOString(), '2026-12-14T00:00:00.000Z');
  assert.equal(parseEta('No Carrier ETA'), null);
  assert.equal(formatUsdCompact(1240000), '$1.24M');
  assert.equal(formatUsdCompact(412600), '$413K');
  assert.equal(formatUsdCompact(980), '$980');
});

test('P1 procurement numbers come from RFQ status, quotes, awards and emails', () => {
  const iso = (ms: number) => new Date(ms).toISOString();
  const H = 3_600_000;
  const s = procurementSummary({
    rfqs: [
      { id: 'open-today', workflow_status: 'OPEN', bid_deadline: iso(NOW + 5 * H), required_quantity: 2, allocated_quantity: 0 },
      { id: 'open-later', workflow_status: 'OPEN', bid_deadline: iso(NOW + 72 * H), required_quantity: 2, allocated_quantity: 0 },
      { id: 'pick-me', workflow_status: 'MY_APPROVAL', bid_deadline: iso(NOW + 72 * H), required_quantity: 2, allocated_quantity: 0, status_changed_at: iso(NOW) },
      { id: 'expired-no-bids', workflow_status: 'OPEN', bid_deadline: iso(NOW - 5 * H), required_quantity: 2, allocated_quantity: 0, status_changed_at: iso(NOW) },
      { id: 'done', workflow_status: 'CLOSED', required_quantity: 2, allocated_quantity: 2, status_changed_at: iso(NOW) },
    ],
    quotes: [
      { rfq_id: 'pick-me', carrier_id: 'c1', submitted_at: iso(NOW - 1 * H) },
      { rfq_id: 'pick-me', carrier_id: 'c2', submitted_at: iso(NOW - 2 * H) },
      { rfq_id: 'pick-me', carrier_id: 'c1', submitted_at: iso(NOW - 3 * H) },
      { rfq_id: 'done', carrier_id: 'c3', submitted_at: iso(NOW - 80 * H) },
    ],
    awards: [
      { awarded_rate: 1800, allocated_quantity: 42, awarded_at: iso(NOW - 24 * H) },
      { awarded_rate: 5000, allocated_quantity: 10, awarded_at: '2026-11-20T00:00:00.000Z' },
    ],
    emails: [
      { status: 'rfq_created', receivedAt: iso(NOW - 48 * H) },
      { status: 'needs_review', receivedAt: iso(NOW - 2 * H) },
      { status: 'ignored', receivedAt: iso(NOW - 2 * H) },
      { status: 'rfq_created', receivedAt: iso(NOW - 10 * 24 * H) },
    ],
  }, NOW);

  assert.deepEqual(s, {
    openRfqs: 2, closingToday: 1, fromEmailThisWeek: 2, bidsToday: 3, bidVendorsToday: 2,
    awaitingPick: 1, spendThisMonth: 75600,
  });
});

test('M1 the LaneWatch tile turns critical on any act-now incident', () => {
  const summary = trackingSummary(fleet, { now: NOW });
  const calm = laneWatchTile(summary, { actNow: 0, watch: 0, topTitle: null, alertsSentToday: 0 });
  assert.equal(calm.status, 'healthy');
  const watch = laneWatchTile(summary, { actNow: 0, watch: 1, topTitle: 'Rumour', alertsSentToday: 0 });
  assert.equal(watch.status, 'warning');
  const hot = laneWatchTile(summary, { actNow: 1, watch: 0, topTitle: 'Hormuz advisory', alertsSentToday: 3 });
  assert.equal(hot.status, 'critical');
  assert.equal(hot.footerNote, 'Hormuz advisory');
  assert.equal(hot.metrics[0].value, 4);
  assert.equal(hot.metrics[3].value, 3);
});

test('M2 the Procurement tile asks for attention when an RFQ waits for a pick', () => {
  const base = { openRfqs: 1, closingToday: 0, fromEmailThisWeek: 0, bidsToday: 0, bidVendorsToday: 0, awaitingPick: 0, spendThisMonth: 0 };
  assert.equal(procurementTile(base, null).status, 'healthy');
  assert.equal(procurementTile({ ...base, awaitingPick: 1 }, null).status, 'warning');
});

test('L1 layout choices are kept per user and survive a corrupt value', () => {
  const mine = { ...defaultLayout(), 'kpi-risk': false, savings: false };
  const raw = writeLayout(null, 'user-a', mine);
  assert.deepEqual(readLayout(raw, 'user-a'), mine);
  assert.deepEqual(readLayout(raw, 'user-b'), defaultLayout(), 'another user still sees everything');
  assert.deepEqual(readLayout('{not json', 'user-a'), defaultLayout());
  const both = writeLayout(raw, 'user-b', { ...defaultLayout(), 'kpi-ocean': false });
  assert.equal(readLayout(both, 'user-a')['kpi-risk'], false);
  assert.equal(readLayout(both, 'user-b')['kpi-ocean'], false);
  assert.equal(CT_CARDS.length, 7, 'four KPIs, the savings card and two module cards');
});
