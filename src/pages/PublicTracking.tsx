import { useParams } from "react-router-dom";
import { AlertTriangle, Globe, LinkIcon, Mail, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLaneWatch } from "@/hooks/useLaneWatch";
import { useProcurementSettings } from "@/hooks/useProcurementInsights";
import { formatDate, formatMoney, formatTimeLabelIST, formatWindow } from "@/lib/lanewatch/exposure";
import { cn } from "@/lib/utils";

/**
 * Public tracking page opened from the link in a customer alert.
 * No app chrome and no sign-in: it shows only what publicTrackingView returns.
 */
const PublicTracking = () => {
  const { token } = useParams<{ token: string }>();
  const { getPublicTrackingView } = useLaneWatch();
  const { settings } = useProcurementSettings();
  const view = getPublicTrackingView(token);

  if (!view) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-background px-6 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-muted">
          <LinkIcon className="h-6 w-6 text-muted-foreground" />
        </div>
        <h1 className="text-xl font-semibold text-foreground">This link is no longer active</h1>
        <p className="mt-2 max-w-xs text-sm text-muted-foreground">
          Tracking links expire after delivery. Ask your logistics contact for a new one.
        </p>
      </main>
    );
  }

  const rows = [
    { label: "Container", value: `${view.container}${view.equipment ? ` · ${view.equipment}` : ""}` },
    { label: "Lane", value: view.lane },
    { label: "Vessel", value: view.vessel },
    { label: "Cargo value", value: view.cargoValue ? formatMoney(view.cargoValue.amount, view.cargoValue.currency) : "Not declared" },
    { label: "PO", value: view.poNumbers.length ? view.poNumbers.join(", ") : "Not linked" },
  ];
  const revised = view.revisedEtaFrom || view.revisedEtaTo;

  return (
    <main className="min-h-screen bg-muted/30">
      <div className="mx-auto max-w-md px-4 pb-10">
        <header className="flex items-center justify-between py-4">
          <div className="flex items-center gap-2 font-semibold text-foreground">
            <Globe className="h-5 w-5 text-primary" />
            LaneWatch
          </div>
          <span className="text-xs text-muted-foreground">Updated {formatTimeLabelIST(view.updatedAt)}</span>
        </header>

        {view.incident ? (
          <section className="rounded-lg bg-destructive p-4 text-destructive-foreground">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide">
              <AlertTriangle className="h-4 w-4" />
              Delayed · Act now
            </div>
            <h1 className="mt-2 text-lg font-semibold leading-snug">{view.incident.title}</h1>
            <p className="mt-1 text-sm opacity-90">{view.incident.summary}</p>
          </section>
        ) : (
          <section className="rounded-lg border border-border bg-card p-4">
            <h1 className="text-lg font-semibold text-foreground">On plan</h1>
            <p className="mt-1 text-sm text-muted-foreground">No confirmed incident affects this consignment.</p>
          </section>
        )}

        <section className="mt-4 rounded-lg border border-border bg-card p-4">
          <div className="grid grid-cols-2 gap-3 border-b border-border pb-3">
            <div>
              <div className="text-xs text-muted-foreground">Original ETA</div>
              <div className={cn("mt-0.5 text-sm font-semibold", revised ? "text-muted-foreground line-through" : "text-foreground")}>
                {formatDate(view.originalEta)}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Revised ETA</div>
              <div className={cn("mt-0.5 text-sm font-semibold", revised ? "text-destructive" : "text-foreground")}>
                {revised ? `${formatWindow(view.revisedEtaFrom, view.revisedEtaTo)} (est.)` : "No change"}
              </div>
            </div>
          </div>
          <dl className="mt-3 space-y-2">
            {rows.map((row) => (
              <div key={row.label} className="flex items-start justify-between gap-4 text-sm">
                <dt className="shrink-0 text-muted-foreground">{row.label}</dt>
                <dd className="text-right font-medium text-foreground">{row.value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="mt-4 rounded-lg border border-border bg-card p-4">
          <h2 className="text-sm font-semibold text-foreground">Route</h2>
          <ol className="mt-3">
            {view.route.map((stop, index) => (
              <li key={`${stop.kind}-${stop.label}`} className="flex gap-3">
                <div className="flex flex-col items-center">
                  <span className={cn(
                    "mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2",
                    stop.flagged ? "border-destructive bg-destructive" : "border-primary bg-background"
                  )} />
                  {index < view.route.length - 1 && (
                    <span className={cn("w-0.5 flex-1", stop.flagged ? "bg-destructive/50" : "bg-border")} />
                  )}
                </div>
                <div className="pb-5">
                  <div className={cn("text-sm font-medium", stop.flagged ? "text-destructive" : "text-foreground")}>
                    {stop.label}
                  </div>
                  <div className="flex items-center gap-1 text-xs capitalize text-muted-foreground">
                    <MapPin className="h-3 w-3" />
                    {stop.kind === "corridor" ? "Incident on this stretch" : stop.kind}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {view.incident && view.incident.sources.length > 0 && (
          <section className="mt-4 rounded-lg border border-border bg-card p-4">
            <h2 className="text-sm font-semibold text-foreground">Why this is flagged</h2>
            <ul className="mt-3 space-y-2">
              {view.incident.sources.map((source) => (
                <li key={`${source.sourceName}-${source.observedAt}`} className="flex items-center justify-between gap-3 text-sm">
                  <span className="text-foreground">{source.sourceName}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatTimeLabelIST(source.observedAt)}, {formatDate(source.observedAt, { year: undefined })}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <Button asChild className="mt-4 w-full gap-2">
          <a href={`mailto:${settings.opsEmail}?subject=${encodeURIComponent(`Consignment ${view.container}`)}`}>
            <Mail className="h-4 w-4" />
            Contact your logistics team
          </a>
        </Button>

        <p className="mt-4 text-center text-xs text-muted-foreground">
          Delay window is an estimate, not a carrier commitment. Link expires after delivery.
        </p>
      </div>
    </main>
  );
};

export default PublicTracking;
