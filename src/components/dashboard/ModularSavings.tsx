import { TrendingUp, TrendingDown, Ship } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { useSavings } from "@/hooks/useProcurementInsights";
import { formatChange, formatUsd, savingsCardText } from "@/lib/procurement/savings";

export function ModularSavings() {
  const savings = useSavings();
  const text = savingsCardText(savings.lanes, savings.total, savings.baseline);

  return (
    <Card className="border-border bg-card">
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <CardTitle className="text-lg font-semibold text-foreground">
              Freight savings vs your past rates
            </CardTitle>
            <p className="text-sm text-muted-foreground mt-1">
              {text.subtitle}
            </p>
            {text.note && (
              <p className="text-xs text-muted-foreground mt-1">{text.note}</p>
            )}
          </div>
          <div className="text-right shrink-0">
            <div className={cn("text-2xl font-bold", savings.total.saved >= 0 ? "text-success" : "text-destructive")}>
              {formatUsd(savings.total.saved)}
            </div>
            <div className="flex items-center gap-1 text-sm text-muted-foreground">
              <span>{text.totalLine}</span>
            </div>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {text.tiles.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Savings appear here once a vendor is awarded on a lane you have past rates for.
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {text.tiles.map((lane) => {
              const lower = (lane.changePct ?? 0) <= 0;
              return (
                <div
                  key={lane.laneKey}
                  className="rounded-lg border border-border bg-background p-4 transition-colors hover:bg-muted/50"
                >
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                        <Ship className="h-4 w-4 text-primary" />
                      </div>
                      <span className="truncate font-medium text-sm text-foreground" title={lane.laneName}>{lane.laneName}</span>
                    </div>
                    <div className={cn(
                      "flex shrink-0 items-center gap-1 text-xs font-medium",
                      lower ? "text-success" : "text-destructive"
                    )}>
                      {lower ? (
                        <TrendingDown className="h-3 w-3" />
                      ) : (
                        <TrendingUp className="h-3 w-3" />
                      )}
                      {formatChange(lane.changePct ?? 0)}
                    </div>
                  </div>

                  <div className="mb-2">
                    <div className={cn("text-xl font-bold", lower ? "text-foreground" : "text-destructive")}>
                      {formatUsd(lane.saved ?? 0)}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      saved · {lane.equipment}
                    </div>
                  </div>

                  <div className="space-y-1.5 mt-3 pt-3 border-t border-border">
                    {[
                      { label: "Your past average", value: formatUsd(lane.pastAverage ?? 0) },
                      { label: "Booked via Daistrix", value: formatUsd(lane.newRate) },
                      { label: "Containers", value: String(lane.containers) },
                    ].map((item) => (
                      <div key={item.label} className="flex items-center justify-between gap-3 text-xs">
                        <span className="truncate text-muted-foreground">{item.label}</span>
                        <span className="shrink-0 font-medium text-foreground tabular-nums">{item.value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
