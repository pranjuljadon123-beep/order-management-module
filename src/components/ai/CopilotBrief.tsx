import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, DollarSign, ShoppingCart, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useCopilot, useAgentSwitches } from "@/hooks/useCopilot";
import { useConfirmQuote } from "@/hooks/useRfqLifecycle";
import { usePostMessage } from "@/hooks/useMessages";
import { disputeEmailText, type Overcharge } from "@/lib/invoices/expected";
import { formatUsd } from "@/lib/procurement/savings";
import type { BriefAction, BriefCard } from "@/lib/copilot/brief";

const ICONS = { lanewatch: AlertTriangle, invoices: DollarSign, rfq: ShoppingCart };
type AwardAction = Extract<BriefAction, { type: "award" }>;

interface CopilotBriefProps {
  /** Opens an app page. The side panel in an email client opens it in a new tab instead. */
  onNavigate: (path: string) => void;
}

export function CopilotBrief({ onNavigate }: CopilotBriefProps) {
  const { cards, overcharges, agents } = useCopilot();
  const { state } = useAgentSwitches();
  const [award, setAward] = useState<AwardAction | null>(null);
  const [disputesOpen, setDisputesOpen] = useState(false);
  const confirmQuote = useConfirmQuote();
  const post = usePostMessage();
  const qc = useQueryClient();

  const run = (action: BriefAction) => {
    if (action.type === "navigate") onNavigate(action.path);
    else if (action.type === "disputes") setDisputesOpen(true);
    else setAward(action);
  };

  const confirmAward = async () => {
    if (!award) return;
    try {
      await confirmQuote.mutateAsync({
        rfqId: award.rfqId, laneId: award.laneId, quoteId: award.quoteId, carrierId: award.carrierId,
        awardedRate: award.rate, allocatedQuantity: award.containers, rationale: "Lowest all-in rate.",
      });
      qc.invalidateQueries({ queryKey: ["rfqs"] });
      toast.success(`${award.rfqNumber} awarded to ${award.vendor}`);
      setAward(null);
    } catch { /* the award hook already shows the reason */ }
  };

  const sendDispute = async (o: Overcharge) => {
    await post({
      id: `thread-invoice-${o.invoiceNumber.toLowerCase()}`, kind: "vendor", title: o.vendorName, channel: "Email",
      linked: { type: "invoice", ref: o.invoiceNumber }, participants: [{ name: o.vendorName, role: "Billing desk" }, { name: "You", role: "Operations" }],
      unread: 0,
    }, disputeEmailText(o));
    // A disputed invoice is rejected until the vendor corrects it: the existing invoice status.
    await supabase.from("invoices").update({ status: "rejected" }).eq("id", o.id);
    qc.invalidateQueries({ queryKey: ["invoices-store"] });
    toast.success(`Dispute for ${o.invoiceNumber} sent to ${o.vendorName}`);
  };

  return (
    <div className="space-y-4">
      {cards.length === 0 && (
        <div className="rounded-lg border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
          Nothing needs a decision from you right now.
        </div>
      )}

      {cards.map((card: BriefCard, i) => {
        const Icon = ICONS[card.kind];
        return (
          <div key={card.id} className="rounded-lg border border-border bg-card p-4" data-testid={`brief-card-${card.kind}`}>
            <div className="flex items-start gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                <Icon className="h-4 w-4 text-primary" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{i + 1} of {cards.length}</span>
                  <Badge variant="outline" className="text-[10px]">{card.moneyLabel}</Badge>
                </div>
                <p className="mt-1 text-sm font-semibold text-foreground">{card.title}</p>
                <ul className="mt-2 space-y-1">
                  {card.lines.map((line) => (
                    <li key={line} className="text-xs text-muted-foreground">{line}</li>
                  ))}
                </ul>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" className="h-8" onClick={() => run(card.primary)}>{card.primary.label}</Button>
                  <Button size="sm" variant="outline" className="h-8" onClick={() => run(card.secondary)}>{card.secondary.label}</Button>
                </div>
              </div>
            </div>
          </div>
        );
      })}

      <div className="rounded-lg border border-border bg-muted/30 p-4">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Your agents overnight</p>
        <ul className="mt-2 space-y-1.5">
          {agents.map((a) => (
            <li key={a.id} className="text-xs">
              <span className="font-medium text-foreground">{a.name}: </span>
              <span className="text-muted-foreground">{state[a.id] ? a.summary : "Paused"}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Award: nothing is awarded until this is confirmed */}
      <Dialog open={!!award} onOpenChange={(open) => { if (!open) setAward(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Award {award?.rfqNumber} to {award?.vendor}?</DialogTitle>
            <DialogDescription>
              {award && `${award.containers} containers at ${formatUsd(award.rate)} each, ${formatUsd(award.rate * award.containers)} in total.`}
              {award && award.saving !== null && award.saving > 0 && ` That is ${formatUsd(award.saving)} below your past average on this lane.`}
              {" "}The vendor is told once you confirm.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAward(null)}>Cancel</Button>
            <Button onClick={confirmAward} disabled={confirmQuote.isPending}>Confirm award</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dispute drafts: each one is sent only by its own button */}
      <Dialog open={disputesOpen} onOpenChange={setDisputesOpen}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Dispute drafts</DialogTitle>
            <DialogDescription>Read each draft. Nothing is sent until you press its Send button.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {overcharges.length === 0 && <p className="text-sm text-muted-foreground">No open overcharges.</p>}
            {overcharges.map((o) => (
              <div key={o.id} className="rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-foreground">{o.invoiceNumber} · {o.vendorName}</p>
                  <Badge variant="outline" className="border-destructive/30 bg-destructive/5 text-xs text-destructive">
                    Overcharged by {formatUsd(o.difference)}
                  </Badge>
                </div>
                <p className="mt-2 whitespace-pre-line rounded-md bg-muted/50 p-3 text-xs text-foreground">{disputeEmailText(o)}</p>
                <div className="mt-3 flex justify-end">
                  <Button size="sm" className="gap-1.5" onClick={() => sendDispute(o)}>
                    <Send className="h-3.5 w-3.5" /> Send dispute for {o.invoiceNumber}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
