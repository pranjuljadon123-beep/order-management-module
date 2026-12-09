import { test } from 'node:test';
import assert from 'node:assert/strict';

import { deriveStatus } from '../src/lib/lanewatch/validation.ts';
import { shipmentsTouchedBy, valueAtRisk, isEventLive } from '../src/lib/lanewatch/exposure.ts';
import { inferCorridors } from '../src/lib/lanewatch/corridors.ts';
import { buildAlertMessage } from '../src/lib/lanewatch/message.ts';
import { publicTrackingView } from '../src/lib/lanewatch/tracking.ts';
import { toIncident, toShipmentRisk, displayHandle } from '../src/lib/lanewatch/trackingBridge.ts';
import { sendCustomerAlertsFor } from '../src/lib/lanewatch/alerts.ts';
import { normalizeToSignal } from '../src/lib/lanewatch/sources.ts';
import {
  DEMO_USERS, events, signals, shipments, purchaseOrders, customerRecipients, TENANT, OTHER_TENANT,
} from '../src/mock/lanewatchSeed.ts';
import type { CustomerAlertMessage, DisruptionEvent, LaneWatchShipment } from '../src/types/lanewatch.ts';

const controller = DEMO_USERS.controller;
const NOW = '2026-12-09T10:00:00.000Z';
const BASE = 'https://app.example';

const ev = (id: string) => {
  const event = events.find((row) => row.id === id);
  if (!event) throw new Error(`Missing seeded event: ${id}`);
  return event;
};
const shp = (doc: string) => {
  const shipment = shipments.find((row) => row.transportDoc === doc);
  if (!shipment) throw new Error(`Missing seeded shipment: ${doc}`);
  return shipment;
};
const hormuz = ev('ev_hormuz_advisory');
const strike = ev('ev_bhiwandi_strike');
const farah = customerRecipients[0];

/* ============================================================== corridors */

test('C1 a Hormuz event touches a Nhava Sheva to Jebel Ali shipment with no port overlap', () => {
  const msku = shp('MSKU7741026');
  const ports = [msku.origin, msku.via, msku.destination].map((p) => String(p).toLowerCase());
  assert.ok(hormuz.geographies.every((g) => !ports.includes(g.toLowerCase())), 'no port in common');

  const touched = shipmentsTouchedBy(hormuz, shipments).map((s) => s.transportDoc);
  assert.deepEqual(touched.sort(), ['MSKU7741026', 'OOLU8842310', 'TGHU5520913']);
});

test('C1 port matching is unchanged for an event with no corridors', () => {
  const cyclone = ev('ev_cyclone_gujarat');
  const touched = shipmentsTouchedBy(cyclone, shipments).map((s) => s.reference);
  assert.deepEqual(touched.sort(), ['OC-2297', 'OC-2318', 'OC-2324']);
});

test('C1 a shipment that departs after the event window has ended is not touched', () => {
  const late: LaneWatchShipment = { ...shp('OOLU8842310'), id: 'shp_late', plannedDeparture: '2027-01-05T00:00:00.000Z' };
  assert.equal(shipmentsTouchedBy(hormuz, [late]).length, 0);
});

test('C1 corridor matching never crosses tenants', () => {
  const foreign: LaneWatchShipment = { ...shp('MSKU7741026'), id: 'shp_foreign', tenantId: OTHER_TENANT };
  assert.equal(shipmentsTouchedBy(hormuz, [foreign]).length, 0);
});

test('C2 corridors are inferred from the port pair, and unknown pairs return nothing', () => {
  assert.ok(inferCorridors('Nhava Sheva', null, 'Jebel Ali').includes('hormuz'));
  assert.ok(inferCorridors('Karachi', null, 'Dammam').includes('hormuz'));
  assert.deepEqual(inferCorridors('Mundra', null, 'Hamburg'), ['bab_el_mandeb_red_sea', 'suez', 'gujarat_konkan_coast']);
  assert.deepEqual(inferCorridors('Chennai', null, 'Singapore'), ['malacca']);
  assert.ok(inferCorridors('Delhi ICD', 'Nhava Sheva', 'Jebel Ali').includes('gujarat_konkan_coast'));
  assert.deepEqual(inferCorridors('Busan', null, 'Oakland'), []);
  assert.deepEqual(inferCorridors('', null, ''), []);
});

/* ========================================================== value at risk */

test('V1 valueAtRisk sums only the touched shipments', () => {
  const touched = shipmentsTouchedBy(hormuz, shipments);
  assert.deepEqual(valueAtRisk(touched), { total: 186400 + 128200 + 98000, currency: 'USD', shipments: 3 });
  assert.ok(valueAtRisk(shipments.filter((s) => s.tenantId === TENANT)).total > valueAtRisk(touched).total);
});

/* ================================================================ message */

test('M1 buildAlertMessage produces the WhatsApp text for an act-now event', () => {
  const verdict = deriveStatus(hormuz, signals);
  assert.equal(verdict.status, 'ACT_NOW');
  const text = buildAlertMessage({
    event: hormuz, shipment: shp('MSKU7741026'), recipient: farah, verdict, baseUrl: BASE, poNumbers: ['PO-5101', 'PO-5102'],
  });
  assert.deepEqual(text.split('\n'), [
    'LaneWatch · ACT NOW',
    'Hi Farah, your consignment Delhi ICD → Jebel Ali is affected by Shipping advisory after regional conflict, Strait of Hormuz.',
    'Container: MSKU7741026 · 40ft HC',
    'Vessel: MV Gulf Heron · 118W',
    'Original ETA: 14 Dec 2026',
    'Revised ETA: 18 Dec 2026 to 20 Dec 2026 (est.)',
    'Cargo value: USD 186,400',
    'PO: PO-5101, PO-5102',
    `Track live: ${BASE}/t/lw-msku7741-7f3k9qx2`,
    'Reply 1 for details, 2 to mute this shipment.',
  ]);
});

test('M1 buildAlertMessage throws for a watch', () => {
  const verdict = deriveStatus(strike, signals);
  assert.equal(verdict.status, 'WATCH');
  assert.throws(
    () => buildAlertMessage({ event: strike, shipment: shp('MSKU7741026'), recipient: farah, verdict, baseUrl: BASE }),
    /may not be sent/,
  );
});

/* ================================================================ sending */

test('S1 a watch is never sent to a customer, whatever is asked', () => {
  const result = sendCustomerAlertsFor({
    user: controller, event: strike, signals, shipments: [shp('MSKU7741026')],
    recipients: customerRecipients, baseUrl: BASE, now: NOW, resend: true,
  });
  assert.equal(result.messages.length, 0);
  assert.equal(result.recipientsNotified, 0);
  assert.ok(result.attempts.length > 0 && result.attempts.every((a) => !a.delivered && /WATCH/.test(a.blockedReason ?? '')));
});

test('S1 an unreviewed event with official evidence is still not sent', () => {
  const unreviewed: DisruptionEvent = { ...hormuz, review: null, escalatedAt: null };
  assert.equal(deriveStatus(unreviewed, signals).status, 'WATCH');
  const result = sendCustomerAlertsFor({
    user: controller, event: unreviewed, signals, shipments: shipmentsTouchedBy(unreviewed, shipments),
    recipients: customerRecipients, baseUrl: BASE, now: NOW,
  });
  assert.equal(result.messages.length, 0);
});

test('S2 an act-now event alerts each consignee once, and a repeat sends nothing', () => {
  const touched = shipmentsTouchedBy(hormuz, shipments);
  const first = sendCustomerAlertsFor({
    user: controller, event: hormuz, signals, shipments: touched, recipients: customerRecipients,
    purchaseOrders, baseUrl: BASE, now: NOW,
  });
  assert.equal(first.messages.length, 3, 'one per touched shipment');
  assert.equal(first.recipientsNotified, 2, 'Gulf Pharma Trading has two containers');
  assert.ok(first.messages.every((m) => m.text.startsWith('LaneWatch · ACT NOW')));

  const again = sendCustomerAlertsFor({
    user: controller, event: hormuz, signals, shipments: touched, recipients: customerRecipients,
    purchaseOrders, existing: first.messages, baseUrl: BASE, now: NOW,
  });
  assert.equal(again.messages.length, 0);
});

test('S3 another tenant cannot trigger a send', () => {
  assert.throws(() => sendCustomerAlertsFor({
    user: { ...DEMO_USERS.outsider }, event: hormuz, signals,
    shipments: [{ ...shp('MSKU7741026'), tenantId: OTHER_TENANT }],
    recipients: [{ ...farah, tenantId: OTHER_TENANT }], baseUrl: BASE, now: NOW,
  }), /cross-tenant/);
});

/* ========================================================== public page */

test('P1 the public view carries what the customer needs and nothing else', () => {
  const view = publicTrackingView('lw-msku7741-7f3k9qx2', shipments, events, signals, { purchaseOrders, now: NOW });
  assert.ok(view);
  assert.equal(view.container, 'MSKU7741026');
  assert.equal(view.incident?.title, hormuz.title);
  assert.deepEqual(view.poNumbers, ['PO-5101', 'PO-5102']);
  assert.ok(view.route.some((stop) => stop.kind === 'corridor' && stop.flagged && stop.label === 'Strait of Hormuz'));

  const json = JSON.stringify(view);
  assert.equal(json.includes(TENANT), false, 'no tenant id');
  assert.equal(/tenantId|recipient|rcp_|maskedHandle|4410/.test(json), false, 'no recipients');
  assert.equal(json.includes('TGHU5520913'), false, 'no other shipment');
  assert.equal(/Public X posts/.test(json), false, 'no unverified sources');
});

test('P1 an unknown, empty or guessed token returns null', () => {
  for (const token of ['made-up-token-123', '', null, undefined, 'MSKU7741026', 'lw-msku7741']) {
    assert.equal(publicTrackingView(token, shipments, events, signals, { now: NOW }), null);
  }
});

test('P1 a watch never reaches the public page', () => {
  const unreviewed: DisruptionEvent = { ...hormuz, review: null, escalatedAt: null };
  const view = publicTrackingView('lw-msku7741-7f3k9qx2', shipments, [unreviewed], signals, { now: NOW });
  assert.ok(view);
  assert.equal(view.incident, null);
  assert.equal(view.revisedEtaFrom, null, 'no estimate without a confirmed incident');
});

/* ================================================================= bridge */

test('B1 toIncident carries status, value at risk and a delay window', () => {
  const touched = shipmentsTouchedBy(hormuz, shipments);
  const inc = toIncident(hormuz, deriveStatus(hormuz, signals), { shipments: touched, trackingIds: ['a', 'b', 'c'] });
  assert.equal(inc.laneWatchStatus, 'ACT_NOW');
  assert.equal(inc.severity, 'critical');
  assert.equal(inc.category, 'geopolitical');
  assert.equal(inc.valueAtRisk, 412600);
  assert.equal(inc.impactedCount, 3);
  assert.equal(inc.delayWindowText, '+4 to +6 days delay (est.)');
  assert.match(inc.confirmationText ?? '', /Confirmed by 2 official sources and 2 independent outlets/);
  assert.equal(inc.alertSummary, undefined, 'nothing sent yet, nothing claimed');
});

test('B1 toIncident reports alerts only when they were really sent', () => {
  const touched = shipmentsTouchedBy(hormuz, shipments);
  const { messages } = sendCustomerAlertsFor({
    user: controller, event: hormuz, signals, shipments: touched, recipients: customerRecipients, baseUrl: BASE, now: NOW,
  });
  const inc = toIncident(hormuz, deriveStatus(hormuz, signals), { shipments: touched, messages });
  assert.equal(inc.alertSummary, 'WhatsApp sent to 2 customers at 15:30 IST');
});

test('B2 toIncident never marks a watch as sent', () => {
  const forged: CustomerAlertMessage[] = [{
    eventId: strike.id, shipmentId: 'shp_gp_7741', recipientId: 'rcp_gulf_pharma', channel: 'whatsapp',
    text: 'forged', trackingUrl: `${BASE}/t/x`, createdAt: NOW,
  }];
  const verdict = deriveStatus(strike, signals);
  const inc = toIncident(strike, verdict, { shipments: [shp('MSKU7741026')], messages: forged });
  assert.equal(inc.laneWatchStatus, 'WATCH');
  assert.equal(inc.alertSummary, undefined);
  assert.match(inc.confirmationText ?? '', /never sent to customers/);

  const strip = toShipmentRisk(shp('MSKU7741026'), strike, verdict, { baseUrl: BASE, messages: forged });
  assert.equal(strip.alertedAt, null);
  assert.equal(strip.status, 'WATCH');
});

test('B3 the card strip names the incident, the revised window and the value', () => {
  const strip = toShipmentRisk(shp('MSKU7741026'), hormuz, deriveStatus(hormuz, signals), { baseUrl: BASE });
  assert.equal(strip.label, 'LaneWatch · Act now');
  assert.match(strip.text, /Strait of Hormuz\. Revised ETA 18 Dec to 20 Dec \(est\.\)\. USD 186,400 cargo at risk\./);
  assert.equal(strip.trackingUrl, `${BASE}/t/lw-msku7741-7f3k9qx2`);
});

test('B4 handles stay masked on screen', () => {
  assert.equal(displayHandle('********4410'), '••••••4410');
  assert.equal(displayHandle('+971 50 555 4410'), '••••••••4410');
  assert.equal(displayHandle('farah.q@gulf-pharma.example').startsWith('fa'), true);
  assert.equal(displayHandle('farah.q@gulf-pharma.example').includes('farah'), false);
});

/* ================================================================ liveness */

test('L1 an event stops being live after its window', () => {
  assert.equal(isEventLive(hormuz, NOW), true);
  assert.equal(isEventLive(ev('ev_cyclone_gujarat'), NOW), false);
});

/* ================================================================= sources */

test('X1 a scraped item cannot promote itself: authority comes from the source', () => {
  const item = { sourceName: 'Some feed', outletId: 'outlet_x', headline: 'h', observedAt: NOW, places: [], corridors: [] };
  const byDefault = normalizeToSignal(item, TENANT, 'ev_test');
  assert.equal(byDefault.authority, 'unverified');
  assert.equal(byDefault.outletId, undefined);
  const official = normalizeToSignal(item, TENANT, 'ev_test', { id: 'port', channel: 'official', authority: 'official' });
  assert.equal(official.authority, 'official');
  assert.equal(official.tenantId, TENANT);
});
