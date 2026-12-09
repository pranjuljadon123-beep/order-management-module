import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CheckCircle2, Link2, Send, ShieldAlert, ShieldCheck, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { Shipment } from "@/hooks/useTracking";
import { useLaneWatch } from "@/hooks/useLaneWatch";
import { useProcurementSettings } from "@/hooks/useProcurementInsights";
import { formatDate, formatMoney, formatTimeLabelIST, formatWindow } from "@/lib/lanewatch/exposure";
import { channelLabel, displayHandle } from "@/lib/lanewatch/trackingBridge";
import type { AlertChannel } from "@/types/lanewatch";

interface LaneWatchTabProps {
  shipment: Shipment;
}

export function LaneWatchTab({ shipment }: LaneWatchTabProps) {
  const { getShipmentRisk, sendCustomerAlerts, addRecipient, reviewEvent, user } = useLaneWatch();
  const { settings } = useProcurementSettings();
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState<{ name: string; channel: AlertChannel; handle: string }>({ name: "", channel: "whatsapp", handle: "" });

  const risk = getShipmentRisk(shipment.containerId);

  if (!risk) {
    return (
      <Card className="flex flex-col items-center justify-center p-8 text-center">
        <ShieldCheck className="mb-3 h-8 w-8 text-muted-foreground" />
        <h3 className="font-semibold text-foreground">Not watched by LaneWatch yet</h3>
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">
          Add this shipment with its ports and cargo value to have LaneWatch match it against live incidents.
        </p>
      </Card>
    );
  }

  const { event, verdict, shipment: tracked } = risk;
  const confirmed = verdict?.status === "ACT_NOW";
  const canSend = Boolean(event && verdict?.dispatchable && risk.recipients.length > 0);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(risk.trackingUrl);
      toast.success("Tracking link copied");
    } catch {
      toast.info(risk.trackingUrl);
    }
  };

  const sendUpdate = () => {
    if (!event) return;
    const result = sendCustomerAlerts(event.id, { resend: true, shipmentId: tracked.id, opsEmail: settings.opsEmail });
    if (result.ok) toast.success(`Update sent to ${result.recipientsNotified} recipient${result.recipientsNotified === 1 ? "" : "s"}`);
    else toast.error(result.blockedReason ?? "Nothing was sent. Add a recipient first.");
  };

  const confirmIncident = () => {
    if (!event) return;
    const result = reviewEvent(event.id, "Reviewed from the shipment view");
    if (result.ok === false) toast.error(result.error);
    else if (result.verdict.status === "ACT_NOW") toast.success("Incident confirmed");
    else toast.info("Reviewed. The evidence is not strong enough to confirm yet.");
  };

  const submitRecipient = () => {
    if (!form.handle.trim()) { toast.error("Enter a WhatsApp number or an email address"); return; }
    const added = addRecipient(tracked.id, form);
    if (!added) { toast.error("That contact could not be added"); return; }
    toast.success(`${added.name} added. Only the masked contact is kept.`);
    setForm({ name: "", channel: "whatsapp", handle: "" });
    setAddOpen(false);
  };

  const tiles = [
    { label: "Original ETA", value: formatDate(tracked.plannedArrival), struck: Boolean(event && (tracked.revisedArrivalFrom || tracked.revisedArrivalTo)) },
    { label: "Revised ETA", value: event ? `${formatWindow(tracked.revisedArrivalFrom, tracked.revisedArrivalTo)}${tracked.revisedArrivalTo ? " (est.)" : ""}` : "On plan", tone: event ? "text-destructive" : "" },
    { label: event ? "Cargo value at risk" : "Cargo value", value: tracked.cargoValue ? formatMoney(tracked.cargoValue.amount, tracked.cargoValue.currency) : "Not declared", tone: event ? "text-destructive" : "" },
    { label: "Linked POs", value: risk.poNumbers.length ? risk.poNumbers.join(", ") : "None linked" },
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      {/* Status */}
      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {!event ? (
                <Badge variant="outline" className="gap-1 text-success border-success/30">
                  <ShieldCheck className="h-3 w-3" /> No live incident
                </Badge>
              ) : confirmed ? (
                <Badge className="bg-destructive text-destructive-foreground uppercase">Act now · Confirmed</Badge>
              ) : (
                <Badge className="bg-warning text-warning-foreground uppercase">Watch · Unconfirmed</Badge>
              )}
              {event && <span className="text-xs text-muted-foreground">{event.code}</span>}
            </div>
            <h3 className="mt-2 font-semibold text-foreground">
              {event ? event.title : "No live incident touches this shipment"}
            </h3>
            {event && <p className="mt-1 text-sm text-muted-foreground">{risk.matchReason}</p>}
          </div>
          {event && !confirmed && verdict?.corroborated && user.role !== "viewer" && (
            <Button size="sm" variant="outline" className="gap-2" onClick={confirmIncident}>
              <ShieldAlert className="h-3.5 w-3.5" />
              Confirm after review
            </Button>
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {tiles.map((tile) => (
            <div key={tile.label} className="rounded-lg border border-border bg-background p-3">
              <div className="text-xs text-muted-foreground">{tile.label}</div>
              <div className={cn("mt-1 text-sm font-semibold text-foreground", tile.tone, tile.struck && "line-through text-muted-foreground")}>
                {tile.value}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Evidence trail */}
      {event && (
        <Card className="p-4">
          <h3 className="font-semibold text-foreground">Evidence trail</h3>
          <div className="mt-3 divide-y divide-border">
            {risk.signals.map((signal) => (
              <div key={signal.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                <span className="w-20 shrink-0 text-xs tabular-nums text-muted-foreground">{formatTimeLabelIST(signal.observedAt)}</span>
                <Badge variant={signal.authority === "unverified" ? "outline" : "secondary"} className="shrink-0 text-xs">
                  {channelLabel(signal)}
                </Badge>
                <span className="min-w-0 flex-1 text-foreground">{signal.headline}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Customer alert */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold text-foreground">Customer alert</h3>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" className="gap-2" onClick={sendUpdate} disabled={!canSend}>
              <Send className="h-3.5 w-3.5" />
              Send update
            </Button>
            <Button size="sm" variant="outline" className="gap-2" onClick={() => setAddOpen(true)}>
              <UserPlus className="h-3.5 w-3.5" />
              Add recipient
            </Button>
            <Button size="sm" variant="outline" className="gap-2" onClick={copyLink}>
              <Link2 className="h-3.5 w-3.5" />
              Copy tracking link
            </Button>
          </div>
        </div>

        {risk.preview ? (
          <pre className="mt-3 whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/40 p-3 font-sans text-sm text-foreground">
            {risk.preview}
          </pre>
        ) : (
          <p className="mt-3 rounded-lg border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
            {event && !confirmed
              ? "No message is prepared while the incident is unconfirmed."
              : event
                ? "Add a recipient to preview the message."
                : "A message is prepared only when a confirmed incident touches this shipment."}
          </p>
        )}

        <div className="mt-3 space-y-2">
          {risk.recipients.length === 0 && (
            <p className="text-sm text-muted-foreground">No consignee contact on this shipment yet.</p>
          )}
          {risk.recipients.map((recipient) => (
            <div key={recipient.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="min-w-0">
                <span className="font-medium text-foreground">{recipient.name}</span>
                <span className="ml-2 text-muted-foreground capitalize">{recipient.channel}</span>
                <span className="ml-2 font-mono text-xs text-muted-foreground">{displayHandle(recipient.maskedHandle)}</span>
              </div>
              {recipient.lastSentAt ? (
                <span className="flex items-center gap-1 text-xs font-medium text-success">
                  <CheckCircle2 className="h-3 w-3" />
                  Delivered {formatTimeLabelIST(recipient.lastSentAt)}, {formatDate(recipient.lastSentAt, { year: undefined })}
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">Not sent</span>
              )}
            </div>
          ))}
        </div>

        <p className="mt-3 text-xs text-muted-foreground">
          Unconfirmed (Watch) incidents are shown here but never sent to customers.
        </p>
      </Card>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add recipient</DialogTitle>
            <DialogDescription>
              The consignee contact for {shipment.containerId}. Only a masked version is stored and shown.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="lw-recipient-name">Name</Label>
              <Input id="lw-recipient-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Contact name" />
            </div>
            <div className="space-y-2">
              <Label>Channel</Label>
              <Select value={form.channel} onValueChange={(v) => setForm({ ...form, channel: v as AlertChannel })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent className="bg-popover">
                  <SelectItem value="whatsapp">WhatsApp</SelectItem>
                  <SelectItem value="email">Email</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="lw-recipient-handle">{form.channel === "email" ? "Email address" : "WhatsApp number"}</Label>
              <Input id="lw-recipient-handle" value={form.handle} onChange={(e) => setForm({ ...form, handle: e.target.value })} placeholder={form.channel === "email" ? "name@company.com" : "+971 50 000 0000"} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button onClick={submitRecipient}>Add recipient</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
