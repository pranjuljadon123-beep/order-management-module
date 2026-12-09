import { useCallback, useMemo, useState } from 'react';
import { useWorkspaceRecords } from '@/hooks/useWorkspaceRecords';
import { useMessages } from '@/hooks/useMessages';
import { useInboundEmails } from '@/hooks/useProcurementInsights';
import { deriveRfqStatus } from '@/lib/rfqWorkflow';
import { delayDays } from '@/lib/lanewatch/exposure';
import { laneKey } from '@/lib/procurement/baseline';
import { overcharges as findOvercharges } from '@/lib/invoices/expected';
import { buildBrief, type BriefQuestion } from '@/lib/copilot/brief';
import { AGENTS, AGENTS_KEY, agentSummaries, readAgentState, type AgentId, type AgentState } from '@/lib/copilot/agents';

const loadAgents = (): AgentState => {
  try { return readAgentState(localStorage.getItem(AGENTS_KEY)); } catch { return readAgentState(null); }
};

/** Which agents are switched on. Saved in the browser. */
export function useAgentSwitches() {
  const [state, setState] = useState<AgentState>(loadAgents);
  const toggle = useCallback((id: AgentId, on: boolean) => {
    setState((prev) => {
      const next = { ...prev, [id]: on };
      try { localStorage.setItem(AGENTS_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
      return next;
    });
  }, []);
  return { state, toggle };
}

/** Everything the Brief and Agents tabs show. The wording and sums are in src/lib/copilot. */
export function useCopilot() {
  const records = useWorkspaceRecords();
  const { threads, messagesFor } = useMessages();
  const { data: emails = [] } = useInboundEmails();
  const { laneWatch, invoices, rfqs, lanes, quotes, awards, invitations, baseline, risk, awaitingPick } = records;

  const overcharges = useMemo(() => findOvercharges(invoices), [invoices]);

  const questions = useMemo<BriefQuestion[]>(() => threads.flatMap((t) => {
    if (t.kind !== 'customer' || t.linked.type !== 'container') return [];
    const last = messagesFor(t.id).slice(-1)[0];
    if (!last || last.from !== 'them' || !last.text.includes('?')) return [];
    return [{ threadId: t.id, name: t.title, container: t.linked.ref, text: last.text }];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [threads, messagesFor]);

  const cards = useMemo(
    () => buildBrief({ risk, questions, overcharges, awaitingPick }),
    [risk, questions, overcharges, awaitingPick],
  );

  const summaries = useMemo(() => {
    // Free days agreed on each awarded lane, to compare against how late a container is running.
    const freeByLane = new Map<string, number>();
    for (const a of awards) {
      const lane = lanes.find((l) => l.id === a.lane_id);
      const free = quotes.find((q) => q.id === a.quote_id)?.free_days_destination;
      if (lane && free !== undefined && free !== null) {
        freeByLane.set(laneKey(lane.origin_city ?? '', lane.destination_city ?? '', lane.equipment_type ?? ''), Number(free));
      }
    }
    const containers = [...laneWatch.liveRiskByShipment.values()].flatMap(({ shipment }) => {
      const free = [shipment.via, shipment.origin]
        .filter(Boolean)
        .map((o) => freeByLane.get(laneKey(String(o), shipment.destination, shipment.equipment ?? '')))
        .find((v) => v !== undefined);
      const late = delayDays(shipment);
      return free === undefined || late === null ? [] : [{ container: shipment.transportDoc, daysUsed: late, freeDays: free }];
    });
    return agentSummaries({
      emails,
      signalsScanned: laneWatch.stats.signalsScanned,
      confirmedIncidents: laneWatch.stats.liveActNow,
      watchIncidents: laneWatch.stats.liveWatch,
      containersAtRisk: laneWatch.liveRiskByShipment.size,
      invoicesChecked: invoices.length,
      overchargedCount: overcharges.length,
      overchargedTotal: overcharges.reduce((sum, o) => sum + o.difference, 0),
      openRfqs: rfqs.filter((r) => deriveRfqStatus(r).bidsOpen).map((r) => ({
        invited: invitations.filter((i) => i.rfq_id === r.id).map((i) => i.carrier_id),
        bidders: quotes.filter((q) => q.rfq_id === r.id).map((q) => q.carrier_id),
      })),
      containers,
      baseline,
    });
  }, [awards, lanes, quotes, laneWatch.liveRiskByShipment, laneWatch.stats, emails, invoices, overcharges, rfqs, invitations, baseline]);

  const agents = useMemo(() => AGENTS.map((a) => ({ ...a, summary: summaries[a.id] })), [summaries]);

  return { cards, overcharges, agents };
}
