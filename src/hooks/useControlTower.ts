import { useMemo } from 'react';
import { useTracking } from '@/hooks/useTracking';
import { useLaneWatch } from '@/hooks/useLaneWatch';
import { useAuctionRfqs } from '@/hooks/useAuction';
import { useCarriers } from '@/hooks/useProcurement';
import { useInboundEmails, useProcurementLedger, useSavings } from '@/hooks/useProcurementInsights';
import {
  laneWatchTile, procurementSummary, procurementTile, trackingSummary, type ModeFilter,
} from '@/lib/controlTower';

/**
 * One read path for the Control Tower: tracking, the LaneWatch engine and
 * procurement, reduced to plain numbers. All maths is in src/lib/controlTower.
 */
export function useControlTower(mode: ModeFilter = 'all') {
  const { allShipments } = useTracking();
  const laneWatch = useLaneWatch();
  const { data: rfqs = [] } = useAuctionRfqs();
  const { data: carriers = [] } = useCarriers();
  const { data: emails = [] } = useInboundEmails();
  const { awards, quotes } = useProcurementLedger();
  const savings = useSavings();

  const tracking = useMemo(() => trackingSummary(allShipments, { mode }), [allShipments, mode]);

  const procurement = useMemo(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => procurementSummary({ rfqs: rfqs as any[], quotes, awards, emails }),
    [rfqs, quotes, awards, emails],
  );

  const { liveWarnings, messages, stats } = laneWatch;
  const modules = useMemo(() => {
    const today = new Date().toDateString();
    return [
      laneWatchTile(tracking, {
        actNow: stats.liveActNow,
        watch: stats.liveWatch,
        topTitle: liveWarnings[0]?.event.title ?? null,
        alertsSentToday: messages.filter((m) => new Date(m.createdAt).toDateString() === today).length,
      }),
      procurementTile(procurement, savings.best),
    ];
  }, [tracking, procurement, savings.best, liveWarnings, messages, stats.liveActNow, stats.liveWatch]);

  return { tracking, procurement, savings, modules, vendorCount: carriers.length };
}
