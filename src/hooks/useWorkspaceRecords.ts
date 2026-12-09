import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useLaneWatch } from '@/hooks/useLaneWatch';
import { useCarriers } from '@/hooks/useProcurement';
import { useProcurementLedger, useRateBaseline } from '@/hooks/useProcurementInsights';
import { useCheckedInvoices } from '@/hooks/useInvoices';
import { deriveRfqStatus } from '@/lib/rfqWorkflow';
import { isAwaitingPick } from '@/lib/controlTower';
import { baselineAverage, laneKey } from '@/lib/procurement/baseline';
import { normalizeEquipment } from '@/lib/procurement/ports';
import { formatDate, formatMoney, formatWindow } from '@/lib/lanewatch/exposure';
import { invoiceDifference } from '@/lib/invoices/expected';
import type { ContainerContext, InvoiceContext, RfqContext } from '@/lib/messages/suggestReply';
import type { BriefRfq, BriefRisk } from '@/lib/copilot/brief';

/* eslint-disable @typescript-eslint/no-explicit-any */
async function rows(table: string): Promise<any[]> {
  const { data, error } = await supabase.from(table).select('*');
  if (error) throw error;
  return data ?? [];
}

/**
 * The records Messages and the Copilot talk about (a container, an RFQ, an
 * invoice), read once from LaneWatch, procurement and invoices. It only
 * gathers and labels; the sums live in src/lib.
 */
export function useWorkspaceRecords() {
  const laneWatch = useLaneWatch();
  const { data: carriers = [] } = useCarriers();
  const { awards, lanes, quotes } = useProcurementLedger();
  const { baseline } = useRateBaseline();
  const { data: rfqs = [] } = useQuery({ queryKey: ['rfqs', 'all-rows'], queryFn: () => rows('rfqs') });
  const { data: invitations = [] } = useQuery({ queryKey: ['rfqs', 'all-invitations'], queryFn: () => rows('vendor_invitations') });
  const invoices = useCheckedInvoices();

  const carrierName = useCallback((id: string) => (carriers as any[]).find((c) => c.id === id)?.name ?? 'Vendor', [carriers]);

  const { getShipmentByContainer, liveRiskByShipment, exposures, purchaseOrders } = laneWatch;

  const containerContext = useCallback((container: string): ContainerContext | null => {
    const shipment = getShipmentByContainer(container);
    if (!shipment) return null;
    const risk = liveRiskByShipment.get(shipment.id) ?? null;
    const pos = purchaseOrders.filter((p) => shipment.linkedPoIds.includes(p.id)).sort((a, b) => a.needBy.localeCompare(b.needBy));
    const exposed = risk
      ? (exposures.get(risk.event.id)?.poExposures ?? []).filter((p) => shipment.linkedPoIds.includes(p.poId) && p.status !== 'OK')
      : [];
    return {
      container: shipment.transportDoc,
      origin: shipment.via ?? shipment.origin,
      destination: shipment.destination,
      status: risk ? risk.verdict.status : null,
      eventTitle: risk?.event.title ?? null,
      eventEndsAt: risk?.event.affectedTo ?? null,
      plannedDeparture: shipment.plannedDeparture,
      plannedArrival: shipment.plannedArrival,
      revisedFrom: shipment.revisedArrivalFrom ?? null,
      revisedTo: shipment.revisedArrivalTo ?? null,
      cargoValueText: shipment.cargoValue ? formatMoney(shipment.cargoValue.amount, shipment.cargoValue.currency) : null,
      poNumbers: pos.map((p) => p.poNumber),
      tightPo: exposed[0] ? { poNumber: exposed[0].poNumber, needBy: exposed[0].needBy } : null,
      nextPo: pos[0] ? { poNumber: pos[0].poNumber, needBy: pos[0].needBy } : null,
    };
  }, [getShipmentByContainer, liveRiskByShipment, exposures, purchaseOrders]);

  const rfqContext = useCallback((ref: string): RfqContext | null => {
    const rfq = (rfqs as any[]).find((r) => r.rfq_number === ref || r.id === ref);
    if (!rfq) return null;
    const lane = (lanes as any[]).find((l) => l.rfq_id === rfq.id);
    const award = (awards as any[]).find((a) => a.rfq_id === rfq.id && a.status !== 'terminated');
    const winning = award ? (quotes as any[]).find((q) => q.id === award.quote_id) : null;
    const d = deriveRfqStatus(rfq);
    return {
      id: rfq.id,
      number: rfq.rfq_number,
      lane: lane ? `${lane.origin_city} → ${lane.destination_city}` : rfq.title,
      equipment: normalizeEquipment(lane?.equipment_type) || 'containers',
      containers: Number(rfq.required_quantity) || Number(lane?.container_count) || 0,
      bids: (quotes as any[]).filter((q) => q.rfq_id === rfq.id && q.status !== 'withdrawn' && q.status !== 'draft').length,
      deadline: rfq.bid_deadline ?? rfq.deadline_at ?? null,
      biddingOpen: d.bidsOpen,
      awardedTo: award ? carrierName(award.carrier_id) : null,
      awardedRate: award ? Number(award.awarded_rate) || 0 : null,
      freeDays: winning?.free_days_destination ?? null,
    };
  }, [rfqs, lanes, awards, quotes, carrierName]);

  const invoiceContext = useCallback((ref: string): InvoiceContext | null => {
    const inv = invoices.find((i) => i.invoiceNumber === ref);
    if (!inv) return null;
    return {
      id: inv.id, number: inv.invoiceNumber, vendor: inv.vendor.name, amount: inv.invoiceAmount,
      expected: inv.expectedAmount, difference: invoiceDifference(inv), basis: inv.basis ?? 'Tariff on file',
    };
  }, [invoices]);

  /** Containers under a live incident, with the PO each one threatens. */
  const risk = useMemo<BriefRisk[]>(() => [...liveRiskByShipment.values()].map(({ shipment, event, verdict }) => {
    const tight = (exposures.get(event.id)?.poExposures ?? [])
      .find((p) => shipment.linkedPoIds.includes(p.poId) && p.status === 'AT_RISK');
    return {
      container: shipment.transportDoc,
      consignee: shipment.consigneeName ?? shipment.cargo,
      cargoValue: shipment.cargoValue?.currency === 'USD' ? shipment.cargoValue.amount : 0,
      status: verdict.status,
      eventTitle: event.title,
      revisedText: formatWindow(shipment.revisedArrivalFrom, shipment.revisedArrivalTo),
      tightPo: tight ? { poNumber: tight.poNumber, needByText: formatDate(tight.needBy) } : null,
    };
  }), [liveRiskByShipment, exposures]);

  const awaitingPick = useMemo<BriefRfq[]>(() => (rfqs as any[]).flatMap((rfq) => {
    const bids = (quotes as any[]).filter((q) => q.rfq_id === rfq.id && q.status !== 'withdrawn' && q.status !== 'draft');
    if (!isAwaitingPick(rfq, bids.length > 0)) return [];
    const lane = (lanes as any[]).find((l) => l.rfq_id === rfq.id);
    if (!lane) return [];
    const past = baselineAverage(baseline, laneKey(lane.origin_city ?? '', lane.destination_city ?? '', lane.equipment_type ?? ''));
    return [{
      rfqId: rfq.id, laneId: lane.id, rfqNumber: rfq.rfq_number,
      lane: `${lane.origin_city} → ${lane.destination_city}`,
      equipment: normalizeEquipment(lane.equipment_type) || 'containers',
      containers: Number(rfq.required_quantity) || Number(lane.container_count) || 0,
      pastAverage: past ? past.average : null,
      bids: bids.map((q) => ({
        quoteId: q.id, carrierId: q.carrier_id, vendor: carrierName(q.carrier_id),
        rate: Number(q.total_landed_cost) || Number(q.base_freight_rate) || 0,
        transitDays: q.transit_time_days ?? null, freeDays: q.free_days_destination ?? null,
      })),
    }];
  }), [rfqs, quotes, lanes, baseline, carrierName]);

  return {
    laneWatch, carriers: carriers as any[], rfqs: rfqs as any[], lanes: lanes as any[], quotes: quotes as any[],
    awards: awards as any[], invitations: invitations as any[], invoices, baseline,
    containerContext, rfqContext, invoiceContext, risk, awaitingPick, carrierName,
  };
}
