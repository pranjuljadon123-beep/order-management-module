import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import type {
  AlertChannel, AlertRecipient, CustomerAlertMessage, DecisionRecord, DisruptionEvent, DispatchAttempt,
  EventVerdict, HumanReview, LaneWatchShipment, LaneWatchUser,
} from '@/types/lanewatch';
import { deriveStatus, applyHumanReview, compareForWarningList, assertAdvisable } from '@/lib/lanewatch/validation';
import {
  buildExposure, connectionSegmentPercentages, delayDays, isEventLive, matchReason, valueAtRisk as sumValueAtRisk,
} from '@/lib/lanewatch/exposure';
import { maskHandle, scope, scopedFind, scopedFindByRef } from '@/lib/lanewatch/guards';
import { sendCustomerAlertsFor } from '@/lib/lanewatch/alerts';
import { buildAlertMessage } from '@/lib/lanewatch/message';
import { publicTrackingView } from '@/lib/lanewatch/tracking';
import { corridorLabel, inferCorridors } from '@/lib/lanewatch/corridors';
import {
  DEMO_USERS, customerRecipients, decisionOptions, events as seedEvents, purchaseOrders,
  recipients as seedRecipients, shipments as seedShipments, signals as seedSignals,
} from '@/mock/lanewatchSeed';

/* ------------------------------------------------------------------ store */

/**
 * Small persisted store for what a user adds on top of the seed: shipments,
 * consignee contacts, sign-offs, and the record of every alert attempt.
 * Module-level so every screen reads the same state.
 */
const STORE_KEY = 'daistrix.lanewatch.v1';

export interface LaneWatchAlertSettings {
  /** Send WhatsApp to the consignee when an incident is confirmed. */
  whatsappOnConfirmed: boolean;
  /** Copy the ops mailbox on every customer alert. */
  copyTeamByEmail: boolean;
}

interface LaneWatchStore {
  shipments: LaneWatchShipment[];
  recipients: AlertRecipient[];
  attempts: DispatchAttempt[];
  messages: CustomerAlertMessage[];
  reviews: Record<string, { review: HumanReview; escalatedAt: string | null }>;
  settings: LaneWatchAlertSettings;
}

const EMPTY: LaneWatchStore = {
  shipments: [], recipients: [], attempts: [], messages: [], reviews: {},
  settings: { whatsappOnConfirmed: true, copyTeamByEmail: false },
};

function loadStore(): LaneWatchStore {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORE_KEY) : null;
    if (raw) {
      const saved = JSON.parse(raw);
      return {
        shipments: Array.isArray(saved.shipments) ? saved.shipments : [],
        recipients: Array.isArray(saved.recipients) ? saved.recipients : [],
        attempts: Array.isArray(saved.attempts) ? saved.attempts : [],
        messages: Array.isArray(saved.messages) ? saved.messages : [],
        reviews: saved.reviews && typeof saved.reviews === 'object' ? saved.reviews : {},
        settings: { ...EMPTY.settings, ...(saved.settings ?? {}) },
      };
    }
  } catch { /* unreadable: start clean */ }
  return EMPTY;
}

let store: LaneWatchStore = loadStore();
const listeners = new Set<() => void>();

function setStore(update: (prev: LaneWatchStore) => LaneWatchStore) {
  store = update(store);
  try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch { /* storage unavailable */ }
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const getSnapshot = () => store;

const baseUrl = () => (typeof window !== 'undefined' ? window.location.origin : '');

function allEvents(s: LaneWatchStore): DisruptionEvent[] {
  return seedEvents.map((e) => (s.reviews[e.id] ? { ...e, ...s.reviews[e.id] } : e));
}
const allShipments = (s: LaneWatchStore) => [...seedShipments, ...s.shipments];
const allRecipients = (s: LaneWatchStore) => [...seedRecipients, ...customerRecipients, ...s.recipients];

/** Ops mailbox copy, added to a shipment's recipients when the setting is on. */
const OPS_COPY_ID = 'rcp_ops_copy';
function withOpsCopy(user: LaneWatchUser, s: LaneWatchStore, shipments: LaneWatchShipment[], recipients: AlertRecipient[], opsEmail?: string) {
  if (!s.settings.copyTeamByEmail || !opsEmail) return { shipments, recipients };
  const ops: AlertRecipient = { id: OPS_COPY_ID, tenantId: user.tenantId, name: 'Ops team', channel: 'email', maskedHandle: maskHandle(opsEmail) };
  return {
    shipments: shipments.map((sh) => ({ ...sh, recipientIds: [...(sh.recipientIds ?? []), OPS_COPY_ID] })),
    recipients: [...recipients.filter((r) => r.id !== OPS_COPY_ID), ops],
  };
}

/**
 * The one path a customer alert takes. Scoped, then handed to the dispatcher,
 * which refuses anything that is not ACT_NOW.
 */
function runCustomerAlerts(user: LaneWatchUser, eventId: string, options: { resend?: boolean; shipmentId?: string; opsEmail?: string } = {}) {
  const events = scope(allEvents(store), user);
  const event = events.find((e) => e.id === eventId);
  if (!event) return { ok: false as const, error: 'Event not found.', recipientsNotified: 0, blockedReason: null };

  const signals = scope(seedSignals, user);
  const myShipments = scope(allShipments(store), user);
  const exposure = buildExposure(event, myShipments, scope(purchaseOrders, user));
  let touched = myShipments.filter((s) => exposure.shipmentIds.includes(s.id));
  if (options.shipmentId) touched = touched.filter((s) => s.id === options.shipmentId);

  const merged = withOpsCopy(user, store, touched, scope(allRecipients(store), user), options.opsEmail);
  const result = sendCustomerAlertsFor({
    user, event, signals,
    shipments: merged.shipments,
    recipients: merged.recipients,
    purchaseOrders: scope(purchaseOrders, user),
    existing: store.messages,
    baseUrl: baseUrl(),
    resend: options.resend,
  });

  if (result.attempts.length || result.messages.length) {
    setStore((prev) => ({
      ...prev,
      attempts: [...prev.attempts, ...result.attempts].slice(-500),
      messages: [...prev.messages, ...result.messages],
    }));
  }
  const blocked = result.attempts.find((a) => a.blockedReason && !a.delivered);
  return {
    ok: result.messages.length > 0,
    error: null,
    recipientsNotified: result.recipientsNotified,
    blockedReason: blocked?.blockedReason ?? null,
  } as const;
}

/**
 * Confirmed, still-running incidents whose consignees have not been told yet
 * are sent once on load. Goes through the same dispatcher as every other send.
 */
function ensureConfirmedAlerts() {
  if (typeof window === 'undefined' || !store.settings.whatsappOnConfirmed) return;
  const user = DEMO_USERS.controller;
  for (const event of scope(allEvents(store), user)) {
    if (!isEventLive(event)) continue;
    if (!deriveStatus(event, scope(seedSignals, user)).dispatchable) continue;
    runCustomerAlerts(user, event.id);
  }
}
ensureConfirmedAlerts();

/* ------------------------------------------------------------------- hook */

/**
 * Single read path for every LaneWatch view.
 *
 * Components never touch the seed arrays and never compute a status. They read
 * what this hook returns. That is what keeps the two screens that show the same
 * PO from ever disagreeing about whether it is tight.
 */
export function useLaneWatch(user: LaneWatchUser = DEMO_USERS.controller) {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const eventState = useMemo(() => allEvents(state), [state]);

  // Everything below starts from a scoped read. No view sees another tenant.
  const myEvents = useMemo(() => scope(eventState, user), [eventState, user]);
  const mySignals = useMemo(() => scope(seedSignals, user), [user]);
  const myShipments = useMemo(() => scope(allShipments(state), user), [state, user]);
  const myPos = useMemo(() => scope(purchaseOrders, user), [user]);
  const myRecipients = useMemo(() => scope(allRecipients(state), user), [state, user]);
  const myMessages = useMemo(
    () => state.messages.filter((m) => myShipments.some((s) => s.id === m.shipmentId)),
    [state.messages, myShipments],
  );

  const verdicts = useMemo(() => {
    const m = new Map<string, EventVerdict>();
    for (const e of myEvents) m.set(e.id, deriveStatus(e, mySignals));
    return m;
  }, [myEvents, mySignals]);

  const warnings = useMemo(() => {
    const rows: Array<{ event: DisruptionEvent; verdict: EventVerdict }> = [];
    for (const event of myEvents) {
      const verdict = verdicts.get(event.id);
      if (verdict) rows.push({ event, verdict });
    }
    return rows.sort(compareForWarningList);
  }, [myEvents, verdicts]);

  const exposures = useMemo(() => {
    const m = new Map<string, ReturnType<typeof buildExposure>>();
    for (const e of myEvents) m.set(e.id, buildExposure(e, myShipments, myPos));
    return m;
  }, [myEvents, myShipments, myPos]);

  /** Shipments touching any live warning, with the strongest status attached. */
  const touchedShipments = useMemo(() => {
    const rows: Array<{ shipment: LaneWatchShipment; event: DisruptionEvent; verdict: EventVerdict; delay: number | null }> = [];
    for (const { event, verdict } of warnings) {
      const exp = exposures.get(event.id);
      if (!exp) continue;
      for (const id of exp.shipmentIds) {
        const s = myShipments.find((x) => x.id === id);
        if (!s) continue;
        if (rows.some((r) => r.shipment.id === id && r.verdict.status === 'ACT_NOW')) continue;
        rows.push({ shipment: s, event, verdict, delay: delayDays(s) });
      }
    }
    return rows;
  }, [warnings, exposures, myShipments]);

  /** Warnings whose affected window is still running: what Tracking shows. */
  const liveWarnings = useMemo(
    () => warnings
      .filter((w) => isEventLive(w.event))
      .map((w) => {
        const ids = exposures.get(w.event.id)?.shipmentIds ?? [];
        return { ...w, shipments: myShipments.filter((s) => ids.includes(s.id)) };
      }),
    [warnings, exposures, myShipments],
  );

  /** Strongest live warning per shipment, act-now first. */
  const liveRiskByShipment = useMemo(() => {
    const m = new Map<string, { shipment: LaneWatchShipment; event: DisruptionEvent; verdict: EventVerdict }>();
    for (const w of liveWarnings) {
      for (const shipment of w.shipments) {
        if (!m.has(shipment.id)) m.set(shipment.id, { shipment, event: w.event, verdict: w.verdict });
      }
    }
    return m;
  }, [liveWarnings]);

  const valueAtRisk = useMemo(
    () => sumValueAtRisk([...liveRiskByShipment.values()].map((r) => r.shipment)),
    [liveRiskByShipment],
  );

  const stats = useMemo(() => {
    const act = warnings.filter((w) => w.verdict.status === 'ACT_NOW');
    const watch = warnings.filter((w) => w.verdict.status === 'WATCH');
    const tied = new Set(touchedShipments.map((r) => r.shipment.id));
    return {
      inTransit: myShipments.length,
      ocean: myShipments.filter((s) => s.mode === 'ocean').length,
      air: myShipments.filter((s) => s.mode === 'air').length,
      tiedToRisk: tied.size,
      actNow: act.length,
      watch: watch.length,
      liveActNow: liveWarnings.filter((w) => w.verdict.status === 'ACT_NOW').length,
      liveWatch: liveWarnings.filter((w) => w.verdict.status === 'WATCH').length,
      signalsScanned: mySignals.length,
      sourceMix: {
        weather: mySignals.filter((s) => s.channel === 'weather').length,
        official: mySignals.filter((s) => s.channel === 'official').length,
        social: mySignals.filter((s) => s.channel === 'social').length,
        news: mySignals.filter((s) => s.channel === 'news').length,
      },
    };
  }, [warnings, liveWarnings, touchedShipments, myShipments, mySignals]);

  const connectionSegments = useMemo(() => {
    const segments = new Map<string, number[]>();
    for (const shipment of myShipments) {
      if (!shipment.connection) continue;
      const { bufferMinutes, slowdownMinutes, overrunMinutes } = shipment.connection;
      segments.set(shipment.id, connectionSegmentPercentages([bufferMinutes, slowdownMinutes, overrunMinutes]));
    }
    return segments;
  }, [myShipments]);

  const getEvent = useCallback((id: string) => scopedFind(eventState, user, id), [eventState, user]);

  const getShipment = useCallback(
    (ref: string) =>
      scopedFindByRef(myShipments, user, ref, (s) => [s.id, s.reference, s.transportDoc.replace(/\s/g, '')]),
    [myShipments, user],
  );

  /** Exact container match, for the Tracking page. */
  const getShipmentByContainer = useCallback(
    (container: string) => myShipments.find((s) => s.transportDoc === container),
    [myShipments],
  );

  const getSignalsFor = useCallback(
    (eventId: string) =>
      mySignals.filter((s) => s.eventId === eventId).sort((a, b) => a.observedAt.localeCompare(b.observedAt)),
    [mySignals],
  );

  /**
   * Decision options are withheld on a watch. The view asks for them rather
   * than reading the record, so the refusal is centralised.
   */
  const getDecisionOptions = useCallback(
    (eventId: string) => {
      const event = getEvent(eventId);
      if (!event) return { allowed: false as const, reason: 'Event not found.', options: [] };
      const gate = assertAdvisable(event, mySignals);
      if (gate.allowed === false) return { allowed: false as const, reason: gate.reason, options: [] };
      return { allowed: true as const, reason: null, options: decisionOptions[eventId] ?? [] };
    },
    [getEvent, mySignals],
  );

  /** Send (or resend) customer alerts for an event. A watch is refused by the dispatcher. */
  const sendCustomerAlerts = useCallback(
    (eventId: string, options: { resend?: boolean; shipmentId?: string; opsEmail?: string } = {}) =>
      runCustomerAlerts(user, eventId, options),
    [user],
  );

  const reviewEvent = useCallback(
    (eventId: string, note?: string) => {
      const event = getEvent(eventId);
      if (!event) return { ok: false as const, error: 'not_found' };
      try {
        const { event: next, verdict, changed } = applyHumanReview(event, mySignals, user, note);
        if (next.review) {
          const review = next.review;
          setStore((prev) => ({ ...prev, reviews: { ...prev.reviews, [eventId]: { review, escalatedAt: next.escalatedAt ?? null } } }));
        }
        // Becoming ACT_NOW is the one moment customers are told, and only once.
        if (changed && verdict.status === 'ACT_NOW' && store.settings.whatsappOnConfirmed) {
          const sent = runCustomerAlerts(user, eventId);
          if (sent.recipientsNotified > 0) {
            toast.success(`Customer alerts sent to ${sent.recipientsNotified} recipient${sent.recipientsNotified === 1 ? '' : 's'}`);
          }
        }
        return { ok: true as const, verdict, changed };
      } catch (e) {
        return { ok: false as const, error: (e as Error).message };
      }
    },
    [getEvent, mySignals, user],
  );

  const recordDecision = useCallback(
    (eventId: string, chosenKey: DecisionRecord['chosenKey'], reason: string) => {
      const gate = getDecisionOptions(eventId);
      if (!gate.allowed) return { ok: false as const, error: gate.reason };
      const rec: DecisionRecord = {
        id: `dec_${Date.now()}`,
        tenantId: user.tenantId,
        eventId,
        chosenKey,
        reason,
        decidedBy: user.name,
        decidedAt: new Date().toISOString(),
      };
      return { ok: true as const, record: rec };
    },
    [getDecisionOptions, user],
  );

  /** Add a consignee contact to a shipment. Only the masked handle is kept. */
  const addRecipient = useCallback(
    (shipmentId: string, input: { name: string; channel: AlertChannel; handle: string }) => {
      const shipment = myShipments.find((s) => s.id === shipmentId);
      const masked = maskHandle(input.handle);
      if (!shipment || !masked) return null;
      const recipient: AlertRecipient = {
        id: `rcp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        tenantId: user.tenantId,
        name: input.name.trim() || shipment.consigneeName || 'Consignee',
        channel: input.channel,
        maskedHandle: masked,
      };
      setStore((prev) => {
        const isUserShipment = prev.shipments.some((s) => s.id === shipmentId);
        const shipments = isUserShipment
          ? prev.shipments.map((s) => (s.id === shipmentId ? { ...s, recipientIds: [...(s.recipientIds ?? []), recipient.id] } : s))
          // A seeded shipment is shadowed by a stored copy that carries the extra contact.
          : prev.shipments;
        return { ...prev, recipients: [...prev.recipients, { ...recipient, shipmentId } as AlertRecipient], shipments };
      });
      return recipient;
    },
    [myShipments, user],
  );

  /** Track a new shipment in LaneWatch. Corridors are inferred from the port pair. */
  const addUserShipment = useCallback(
    (input: {
      container: string; carrier: string; mode?: 'ocean' | 'air'; origin: string; destination: string;
      consigneeName?: string; cargoValue?: { amount: number; currency: string };
      whatsapp?: string; email?: string;
    }) => {
      const id = `shp_user_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const now = new Date().toISOString();
      const recipients: AlertRecipient[] = [];
      const contact = (channel: AlertChannel, raw?: string) => {
        const masked = maskHandle(raw ?? '');
        if (!masked) return;
        recipients.push({
          id: `rcp_${id}_${channel}`, tenantId: user.tenantId,
          name: input.consigneeName?.trim() || 'Consignee', channel, maskedHandle: masked,
        });
      };
      contact('whatsapp', input.whatsapp);
      contact('email', input.email);

      const shipment: LaneWatchShipment = {
        id, tenantId: user.tenantId, reference: input.container, mode: input.mode ?? 'ocean',
        transportDoc: input.container, carrier: input.carrier, vesselOrFlight: 'To be confirmed',
        lane: `${input.origin} → ${input.destination}`, origin: input.origin, via: null, destination: input.destination,
        cargo: input.consigneeName ?? '', plannedDeparture: now, plannedArrival: now,
        revisedArrivalFrom: null, revisedArrivalTo: null, arrivalProvenance: 'plan',
        milestones: [], linkedPoIds: [],
        cargoValue: input.cargoValue, consigneeName: input.consigneeName,
        routeCorridors: inferCorridors(input.origin, null, input.destination),
        trackingToken: `lw-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`,
        recipientIds: recipients.map((r) => r.id),
      };
      setStore((prev) => ({ ...prev, shipments: [...prev.shipments, shipment], recipients: [...prev.recipients, ...recipients] }));
      return shipment;
    },
    [user],
  );

  /** Everything the shipment detail tab shows about LaneWatch, assembled once. */
  const getShipmentRisk = useCallback(
    (container: string) => {
      const shipment = myShipments.find((s) => s.transportDoc === container);
      if (!shipment) return null;
      const risk = liveRiskByShipment.get(shipment.id) ?? null;
      const extraIds = state.recipients
        .filter((r) => (r as AlertRecipient & { shipmentId?: string }).shipmentId === shipment.id)
        .map((r) => r.id);
      const wanted = new Set([...(shipment.recipientIds ?? []), ...extraIds]);
      const recipients = myRecipients.filter((r) => wanted.has(r.id));
      const poNumbers = myPos.filter((p) => shipment.linkedPoIds.includes(p.id)).map((p) => p.poNumber);
      const messages = myMessages.filter((m) => m.shipmentId === shipment.id && (!risk || m.eventId === risk.event.id));

      let preview: string | null = null;
      if (risk && risk.verdict.dispatchable && recipients[0]) {
        preview = buildAlertMessage({
          event: risk.event, shipment, recipient: recipients[0], verdict: risk.verdict, baseUrl: baseUrl(), poNumbers,
        });
      }
      return {
        shipment,
        event: risk?.event ?? null,
        verdict: risk?.verdict ?? null,
        matchReason: risk ? matchReason(risk.event, shipment, corridorLabel) : null,
        signals: risk ? mySignals.filter((s) => s.eventId === risk.event.id).sort((a, b) => a.observedAt.localeCompare(b.observedAt)) : [],
        poNumbers,
        recipients: recipients.map((r) => ({
          ...r,
          lastSentAt: messages.filter((m) => m.recipientId === r.id).map((m) => m.createdAt).sort().pop() ?? null,
        })),
        messages,
        preview,
        trackingUrl: `${baseUrl()}/t/${shipment.trackingToken ?? ''}`,
      };
    },
    [myShipments, liveRiskByShipment, myRecipients, myPos, myMessages, mySignals, state.recipients],
  );

  /**
   * The public page has no signed-in user: the token is the only credential.
   * In this build it reads the demo tenant's scoped rows; the backend will
   * resolve the tenant from the token.
   */
  const getPublicTrackingView = useCallback(
    (token: string | undefined) => publicTrackingView(token, myShipments, myEvents, mySignals, { purchaseOrders: myPos }),
    [myShipments, myEvents, mySignals, myPos],
  );

  const updateSettings = useCallback((patch: Partial<LaneWatchAlertSettings>) => {
    setStore((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }));
  }, []);

  return {
    user,
    events: myEvents,
    shipments: myShipments,
    purchaseOrders: myPos,
    recipients: myRecipients,
    signals: mySignals,
    verdicts,
    warnings,
    liveWarnings,
    liveRiskByShipment,
    exposures,
    touchedShipments,
    valueAtRisk,
    stats,
    connectionSegments,
    decisions: [] as DecisionRecord[],
    messages: myMessages,
    attempts: state.attempts,
    settings: state.settings,
    updateSettings,
    getEvent,
    getShipment,
    getShipmentByContainer,
    getSignalsFor,
    getDecisionOptions,
    getShipmentRisk,
    getPublicTrackingView,
    reviewEvent,
    recordDecision,
    sendCustomerAlerts,
    addRecipient,
    addUserShipment,
  };
}
