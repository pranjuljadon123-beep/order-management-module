import { useMemo, useState } from "react";
import { CheckCircle2, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { useCarriers } from "@/hooks/useProcurement";
import { useAuth } from "@/hooks/useAuth";
import { useEmailIntake, useProcurementSettings, useRateBaseline } from "@/hooks/useProcurementInsights";
import { parseBookingEmail, missingText } from "@/lib/procurement/emailIntake";
import {
  buildRfqDraft, carriersForTag, editsFrom, withBookingEdits, type BookingEdits, type PastedEmail,
} from "@/lib/copilot/emailRfq";

interface EmailRfqCardProps {
  email: PastedEmail;
  vendorTag: string | null;
}

const FIELDS: Array<{ key: keyof BookingEdits; label: string; type?: string }> = [
  { key: "origin", label: "Origin" },
  { key: "destination", label: "Destination" },
  { key: "readyDate", label: "Cargo ready", type: "date" },
  { key: "equipmentType", label: "Container type" },
  { key: "qty", label: "Containers", type: "number" },
  { key: "weight", label: "Weight per container (t)", type: "number" },
  { key: "incoterm", label: "Incoterm" },
];

/**
 * The draft RFQ shown in chat for a pasted email. Reading and editing it
 * creates nothing; only "Create and send RFQ" does.
 */
export function EmailRfqCard({ email, vendorTag }: EmailRfqCardProps) {
  const { user } = useAuth();
  const { data: carriers = [] } = useCarriers();
  const { baseline } = useRateBaseline();
  const { settings } = useProcurementSettings();
  const { receive, isPending } = useEmailIntake();

  const [receivedAt] = useState(() => new Date().toISOString());
  const original = useMemo(() => parseBookingEmail({ ...email, receivedAt }), [email, receivedAt]);
  const [edits, setEdits] = useState<BookingEdits | null>(null);
  const [panel, setPanel] = useState<"none" | "details" | "vendors">("none");
  const [picked, setPicked] = useState<string[] | null>(null);
  const [created, setCreated] = useState<{ number: string; needsReview: boolean; vendors: number } | null>(null);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const all = carriers as any[];
  const vendorIds = picked ?? carriersForTag(all, vendorTag).map((c) => c.id);
  const parsed = useMemo(() => (edits ? withBookingEdits(original, edits) : original), [original, edits]);
  const draft = useMemo(
    () => buildRfqDraft({ parsed, carriers: all, vendorIds, vendorTag, baseline, defaultBidWindowHours: settings.defaultBidWindowHours }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parsed, carriers, vendorIds.join(","), vendorTag, baseline, settings.defaultBidWindowHours],
  );

  const create = async () => {
    const result = await receive(
      { from: email.from || user?.email || "copilot", subject: email.subject, body: email.body },
      { trusted: true, parsed, vendorIds },
    );
    if (result.rfq) {
      setCreated({ number: result.rfq.rfq_number, needsReview: result.status === "needs_review", vendors: vendorIds.length });
      setPanel("none");
    }
  };

  const rows: Array<[string, string]> = [
    ["Lane", draft.lane], ["Equipment", draft.equipment], ["Cargo ready", draft.cargoReady], ["Weight", draft.weight],
    ["Incoterm", draft.incoterm], ["Bids close", draft.bidsClose], ["Vendors", draft.vendorLabel], ["Past average", draft.pastAverage],
  ];

  return (
    <div className="rounded-lg border border-border bg-card p-3" data-testid="email-rfq-card">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        <Mail className="h-3.5 w-3.5" /> Draft RFQ from email{email.from ? ` · ${email.from}` : ""}
      </p>
      <dl className="mt-2 space-y-1.5 text-xs">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-start justify-between gap-3">
            <dt className="shrink-0 text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      {parsed.missing.length > 0 && !created && (
        <p className="mt-2 text-xs text-warning">
          {missingText(parsed.missing)}. It will be saved as a draft for review and not sent to vendors.
        </p>
      )}

      {panel === "details" && !created && (
        <div className="mt-3 grid grid-cols-2 gap-2 rounded-md border border-border p-3">
          {FIELDS.map((f) => (
            <div key={f.key} className="space-y-1">
              <Label htmlFor={`rfq-edit-${f.key}`} className="text-[11px]">{f.label}</Label>
              <Input
                id={`rfq-edit-${f.key}`}
                type={f.type ?? "text"}
                className="h-8 text-xs"
                value={(edits ?? editsFrom(original))[f.key]}
                onChange={(e) => setEdits({ ...(edits ?? editsFrom(original)), [f.key]: e.target.value })}
              />
            </div>
          ))}
        </div>
      )}

      {panel === "vendors" && !created && (
        <div className="mt-3 grid grid-cols-2 gap-2 rounded-md border border-border p-3">
          {all.map((c) => (
            <label key={c.id} className="flex items-center gap-2 text-xs text-foreground">
              <Checkbox
                checked={vendorIds.includes(c.id)}
                onCheckedChange={(on) => setPicked(on ? [...vendorIds, c.id] : vendorIds.filter((id) => id !== c.id))}
              />
              <span className="truncate">{c.name}</span>
            </label>
          ))}
        </div>
      )}

      {created ? (
        <p className="mt-3 flex items-center gap-1.5 text-xs font-medium text-success">
          <CheckCircle2 className="h-3.5 w-3.5" />
          {created.needsReview
            ? `${created.number} saved as a draft for review`
            : `${created.number} created and sent to ${created.vendors} vendors`}
        </p>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" className="h-8" onClick={create} disabled={isPending || (parsed.missing.length === 0 && vendorIds.length === 0)}>
            Create and send RFQ
          </Button>
          <Button size="sm" variant="outline" className="h-8" onClick={() => setPanel(panel === "details" ? "none" : "details")}>
            Edit details
          </Button>
          <Button size="sm" variant="outline" className="h-8" onClick={() => setPanel(panel === "vendors" ? "none" : "vendors")}>
            Change vendors
          </Button>
        </div>
      )}
    </div>
  );
}
