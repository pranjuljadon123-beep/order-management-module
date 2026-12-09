import { useCallback, useEffect, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useCarriers, useCreateRfq } from '@/hooks/useProcurement';
import { deriveRfqStatus } from '@/lib/rfqWorkflow';
import { parseBookingEmail, missingText, equipmentText, type ParsedBooking } from '@/lib/procurement/emailIntake';
import { intakeAddressFor, isAllowedSender, senderAddress } from '@/lib/procurement/intakeAddress';
import { baselineSummary, laneKey, type BaselineRow } from '@/lib/procurement/baseline';
import { awardsToInputs, bestLane, bestLaneText, laneSavings, totalSavings } from '@/lib/procurement/savings';
import { buildBidSummary, isBiddingClosed } from '@/lib/procurement/bidSummary';
import { portCountry } from '@/lib/procurement/ports';
import { procurementSummary } from '@/lib/controlTower';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface ProcurementSettings {
  id: string;
  companySlug: string;
  allowedSenderDomains: string[];
  defaultBidWindowHours: number;
  sendSummary: boolean;
  opsEmail: string;
}

export interface InboundEmail {
  id: string;
  from: string;
  to: string;
  cc?: string;
  subject: string;
  body: string;
  receivedAt: string;
  parsed: ParsedBooking | null;
  status: 'received' | 'needs_review' | 'rfq_created' | 'ignored';
  rfqId: string | null;
  vendorCount?: number;
  summarySentAt: string | null;
  summaryText?: string;
}

const DEFAULT_SETTINGS: ProcurementSettings = {
  id: 'procurement-settings', companySlug: 'acme', allowedSenderDomains: [], defaultBidWindowHours: 24, sendSummary: true, opsEmail: '',
};

async function rows<T>(table: string): Promise<T[]> {
  const { data, error } = await supabase.from(table).select('*');
  if (error) throw error;
  return (data ?? []) as T[];
}

export function useProcurementSettings() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['procurement-settings'],
    queryFn: async () => (await rows<ProcurementSettings>('procurement_settings'))[0] ?? DEFAULT_SETTINGS,
  });
  const update = useMutation({
    mutationFn: async (patch: Partial<ProcurementSettings>) => {
      const current = query.data ?? DEFAULT_SETTINGS;
      await supabase.from('procurement_settings').update(patch).eq('id', current.id);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['procurement-settings'] }),
  });
  const settings = query.data ?? DEFAULT_SETTINGS;
  return { settings, intakeAddress: intakeAddressFor(settings.companySlug), update: update.mutate };
}

export function useRateBaseline() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['rate-baseline'], queryFn: () => rows<BaselineRow & { id: string }>('rate_baseline') });
  const replace = useMutation({
    mutationFn: async (next: BaselineRow[]) => {
      const existing = query.data ?? [];
      if (existing.length) await supabase.from('rate_baseline').delete().in('id', existing.map((r) => r.id));
      if (next.length) await supabase.from('rate_baseline').insert(next);
      return next.length;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rate-baseline'] }),
  });
  const baseline = useMemo(() => query.data ?? [], [query.data]);
  return { baseline, summary: useMemo(() => baselineSummary(baseline), [baseline]), replace: replace.mutateAsync };
}

export function useInboundEmails() {
  return useQuery({ queryKey: ['inbound-emails'], queryFn: () => rows<InboundEmail>('inbound_emails') });
}

/** Awards, lanes and quotes across every RFQ, for savings and dashboard counts. */
export function useProcurementLedger() {
  const awards = useQuery({ queryKey: ['awards', 'all'], queryFn: () => rows<any>('awards') });
  const lanes = useQuery({ queryKey: ['rfqs', 'all-lanes'], queryFn: () => rows<any>('rfq_lanes') });
  const quotes = useQuery({ queryKey: ['quotes', 'all'], queryFn: () => rows<any>('quotes') });
  return {
    awards: awards.data ?? [], lanes: lanes.data ?? [], quotes: quotes.data ?? [],
    isLoading: awards.isLoading || lanes.isLoading || quotes.isLoading,
  };
}

/** Savings against the customer's past rates. All arithmetic is in lib/procurement/savings. */
export function useSavings() {
  const { baseline, summary } = useRateBaseline();
  const { awards, lanes } = useProcurementLedger();

  return useMemo(() => {
    const inputs = awardsToInputs(awards, lanes);
    const byLane = laneSavings(inputs, baseline);
    const now = new Date();
    const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
    const thisMonth = laneSavings(
      inputs.filter((a) => a.awardedAt && new Date(a.awardedAt).getTime() >= monthStart),
      baseline,
    );
    const best = bestLane(byLane);
    return {
      lanes: byLane,
      total: totalSavings(byLane),
      baseline: summary,
      best,
      bestThisMonthText: bestLaneText(bestLane(thisMonth)),
    };
  }, [awards, lanes, baseline, summary]);
}

/**
 * Email intake. For now the email arrives through "Simulate incoming email";
 * the backend will later deliver the same record from the real mailbox.
 */
export function useEmailIntake() {
  const qc = useQueryClient();
  const { settings, intakeAddress } = useProcurementSettings();
  const { data: carriers = [] } = useCarriers();
  const createRfq = useCreateRfq();

  const receive = useCallback(
    async (
      email: { from: string; subject: string; body: string; cc?: string },
      /**
       * Used by the Copilot, where the signed-in user asks for the RFQ themselves:
       * `trusted` skips the sender check, `parsed` carries their edits and
       * `vendorIds` their choice of vendors.
       */
      options: { trusted?: boolean; parsed?: ParsedBooking; vendorIds?: string[] } = {},
    ) => {
      const receivedAt = new Date().toISOString();
      const base = { from: senderAddress(email.from), to: intakeAddress, cc: email.cc ?? '', subject: email.subject, body: email.body, receivedAt, rfqId: null, summarySentAt: null };
      const refresh = () => {
        qc.invalidateQueries({ queryKey: ['inbound-emails'] });
        qc.invalidateQueries({ queryKey: ['rfqs'] });
        qc.invalidateQueries({ queryKey: ['auction-rfqs'] });
        qc.invalidateQueries({ queryKey: ['vendor-rfqs'] });
      };

      // A sender outside the allowed domains: recorded as ignored, nothing else happens.
      if (!options.trusted && !isAllowedSender(email.from, settings.allowedSenderDomains)) {
        await supabase.from('inbound_emails').insert({ ...base, parsed: null, status: 'ignored' });
        refresh();
        toast.info(`Email from ${base.from} ignored`, { description: 'The sender is not on the accepted domains list.' });
        return { status: 'ignored' as const, rfq: null };
      }

      const parsed = options.parsed ?? parseBookingEmail({ from: email.from, subject: email.subject, body: email.body, receivedAt });
      const complete = parsed.missing.length === 0;
      const { data: stored } = await supabase.from('inbound_emails').insert({ ...base, parsed, status: 'received' }).select().single();

      const containers = parsed.equipment.reduce((sum, e) => sum + e.qty, 0);
      const invited = options.vendorIds ? carriers.filter((c) => options.vendorIds!.includes(c.id)) : carriers;
      const vendorIds = complete ? invited.map((c) => c.id) : [];
      const deadline = parsed.bidDeadline ?? new Date(Date.now() + settings.defaultBidWindowHours * 3_600_000).toISOString();
      const origin = parsed.origin ?? 'To be confirmed';
      const destination = parsed.destination ?? 'To be confirmed';
      const lanesInput = (parsed.equipment.length ? parsed.equipment : [{ type: '', qty: 0 }]).map((e) => ({
        origin_city: origin, origin_country: portCountry(origin),
        destination_city: destination, destination_country: portCountry(destination),
        equipment_type: e.type || undefined,
        container_count: e.qty || undefined,
        quantity: e.qty || undefined,
        estimated_volume: e.qty ? `${e.qty} units` : undefined,
        volume_unit: 'container',
      }));

      const rfq: any = await createRfq.mutateAsync({
        title: `${origin} to ${destination}${containers ? `, ${equipmentText(parsed.equipment)}` : ''}`,
        mode: 'ocean_fcl',
        rfq_type: 'spot',
        incoterms: parsed.incoterm ?? undefined,
        bid_deadline: deadline,
        notes: [
          parsed.commodity ? `Commodity: ${parsed.commodity}` : null,
          parsed.weightPerContainerTonnes ? `Weight: ${parsed.weightPerContainerTonnes} t per container` : null,
          parsed.readyDate ? `Cargo ready: ${parsed.readyDate}` : null,
          `Created from an email sent by ${base.from}.`,
        ].filter(Boolean).join('\n'),
        lanes: lanesInput,
        invited_vendors: vendorIds,
      } as any);

      // An incomplete request is held as a draft: no vendor sees it until a person finishes it.
      await supabase.from('rfqs').update({
        source: 'email',
        source_email_id: stored?.id ?? null,
        source_sender: base.from,
        source_vendor_count: vendorIds.length,
        ...(complete ? {} : { status: 'draft', needs_review: parsed.missing }),
      }).eq('id', rfq.id);
      await supabase.from('inbound_emails')
        .update({ status: complete ? 'rfq_created' : 'needs_review', rfqId: rfq.id, vendorCount: vendorIds.length })
        .eq('id', stored?.id);
      refresh();

      if (complete) toast.success(`${rfq.rfq_number} created from email and sent to ${vendorIds.length} vendors`);
      else toast.warning(`${rfq.rfq_number} needs review: ${missingText(parsed.missing)}`);
      return { status: complete ? ('rfq_created' as const) : ('needs_review' as const), rfq };
    },
    [carriers, createRfq, intakeAddress, qc, settings.allowedSenderDomains, settings.defaultBidWindowHours],
  );

  return { receive, isPending: createRfq.isPending, vendorCount: carriers.length };
}

/**
 * When bidding closes on an RFQ that came from email, record the bid summary
 * as sent to the original sender. Nothing is awarded here.
 */
export function useBidSummaryJob(enabled = true) {
  const qc = useQueryClient();
  const { settings } = useProcurementSettings();
  const { baseline } = useRateBaseline();
  const sendSummary = settings.sendSummary;

  useEffect(() => {
    if (!enabled || !sendSummary) return;
    let cancelled = false;

    const run = async () => {
      const emails = (await rows<InboundEmail>('inbound_emails')).filter((e) => e.status === 'rfq_created' && e.rfqId && !e.summarySentAt);
      if (emails.length === 0 || cancelled) return;
      const [rfqs, lanes, quotes, invitations, carriers] = await Promise.all([
        rows<any>('rfqs'), rows<any>('rfq_lanes'), rows<any>('quotes'), rows<any>('vendor_invitations'), rows<any>('carriers'),
      ]);
      const carrierName = (id: string) => carriers.find((c) => c.id === id)?.name ?? 'Vendor';
      let sent = 0;

      for (const email of emails) {
        const rfq = rfqs.find((r) => r.id === email.rfqId);
        if (!rfq || !isBiddingClosed(deriveRfqStatus(rfq))) continue;
        const lane = lanes.find((l) => l.rfq_id === rfq.id);
        if (!lane) continue;
        const summary = buildBidSummary(
          {
            rfqNumber: rfq.rfq_number,
            laneKey: laneKey(lane.origin_city ?? '', lane.destination_city ?? '', lane.equipment_type ?? ''),
            containers: Number(rfq.required_quantity) || Number(lane.container_count) || 0,
          },
          quotes
            .filter((q) => q.rfq_id === rfq.id && q.status !== 'withdrawn' && q.status !== 'draft')
            .map((q) => ({ vendorId: q.carrier_id, vendorName: carrierName(q.carrier_id), allInTotal: Number(q.total_landed_cost) || Number(q.base_freight_rate) || 0 })),
          invitations.filter((i) => i.rfq_id === rfq.id).map((i) => ({ id: i.carrier_id, name: carrierName(i.carrier_id) })),
          baseline,
        );
        if (cancelled) return;
        await supabase.from('inbound_emails')
          .update({ summarySentAt: new Date().toISOString(), summaryText: summary.summaryEmailText })
          .eq('id', email.id);
        sent += 1;
        toast.success(`Bid summary for ${rfq.rfq_number} sent to ${email.from}`, {
          description: summary.lowest
            ? `${summary.ranked.length} bids · lowest ${summary.lowest.vendorName}`
            : 'No vendor submitted a bid.',
        });
      }
      if (sent && !cancelled) qc.invalidateQueries({ queryKey: ['inbound-emails'] });
    };

    run();
    const timer = setInterval(run, 15_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [enabled, sendSummary, baseline, qc]);
}

/** Savings plus the email count for the strip on the Procurement page. */
export function useControlTowerProcurement() {
  const savings = useSavings();
  const { data: emails = [] } = useInboundEmails();
  const fromEmailThisWeek = useMemo(
    () => procurementSummary({ rfqs: [], quotes: [], awards: [], emails }).fromEmailThisWeek,
    [emails],
  );
  return { savings, fromEmailThisWeek };
}
