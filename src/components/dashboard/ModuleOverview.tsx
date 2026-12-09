import { 
  ShoppingCart, 
  Globe,
  ArrowRight,
  Clock,
  CheckCircle2,
  XCircle
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useNavigate } from "react-router-dom";

import type { ModuleTile } from "@/lib/controlTower";

const moduleIcons: Record<ModuleTile["id"], React.ComponentType<{ className?: string }>> = {
  lanewatch: Globe,
  procurement: ShoppingCart,
};

interface ModuleOverviewProps {
  /** Tiles computed by useControlTower. Hidden tiles are simply not passed. */
  modules: ModuleTile[];
}

const statusConfig = {
  healthy: {
    color: "text-success",
    bgColor: "bg-success/10",
    icon: CheckCircle2,
    label: "Healthy",
  },
  warning: {
    color: "text-warning",
    bgColor: "bg-warning/10",
    icon: Clock,
    label: "Attention",
  },
  critical: {
    color: "text-destructive",
    bgColor: "bg-destructive/10",
    icon: XCircle,
    label: "Critical",
  },
};

export function ModuleOverview({ modules: moduleStatuses }: ModuleOverviewProps) {
  const navigate = useNavigate();
  if (moduleStatuses.length === 0) return null;

  return (
    <Card className="border-border bg-card">
      <CardHeader className="pb-4">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-lg font-semibold text-foreground">
              Module Overview
            </CardTitle>
            <p className="text-sm text-muted-foreground mt-1">
              LaneWatch and Procurement at a glance
            </p>
          </div>
          <div className="flex items-center gap-2">
            {Object.entries(statusConfig).map(([key, config]) => {
              const count = moduleStatuses.filter(m => m.status === key).length;
              if (count === 0) return null;
              return (
                <Badge key={key} variant="outline" className={cn("gap-1", config.color)}>
                  <config.icon className="h-3 w-3" />
                  {count} {config.label}
                </Badge>
              );
            })}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid gap-4 sm:grid-cols-2">
          {moduleStatuses.map((module) => {
            const status = statusConfig[module.status];
            const ModuleIcon = moduleIcons[module.id];
            return (
              <div
                key={module.id}
                className={cn(
                  "rounded-lg border bg-background p-4 transition-all cursor-pointer hover:shadow-md",
                  module.status === "critical" && "border-destructive/50",
                  module.status === "warning" && "border-warning/50",
                  module.status === "healthy" && "border-border"
                )}
                onClick={() => navigate(module.path)}
              >
                {/* Header */}
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <div className={cn("flex h-9 w-9 items-center justify-center rounded-lg", status.bgColor)}>
                      <ModuleIcon className={cn("h-5 w-5", status.color)} />
                    </div>
                    <div>
                      <h3 className="font-semibold text-foreground">{module.name}</h3>
                      <p className="text-xs text-muted-foreground">{module.lastUpdated}</p>
                    </div>
                  </div>
                  {module.alerts > 0 && (
                    <Badge 
                      variant={module.status === "critical" ? "destructive" : "secondary"}
                      className="h-6"
                    >
                      {module.alerts} {module.alerts === 1 ? "alert" : "alerts"}
                    </Badge>
                  )}
                </div>

                {/* Metrics */}
                <div className="space-y-2 mb-3">
                  {module.metrics.map((metric, idx) => (
                    <div key={idx} className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">{metric.label}</span>
                      <div className="text-right">
                        <span className="text-sm font-semibold text-foreground">{metric.value}</span>
                        {metric.subLabel && (
                          <span className="text-xs text-muted-foreground ml-1">
                            ({metric.subLabel})
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Footer */}
                <div className="flex items-center justify-between gap-3 pt-3 border-t border-border">
                  <div className={cn("flex min-w-0 items-center gap-1 text-xs font-medium", status.color)}>
                    <status.icon className="h-3 w-3 shrink-0" />
                    <span className="shrink-0">{status.label}</span>
                    <span className="truncate font-normal text-muted-foreground" title={module.footerNote}>· {module.footerNote}</span>
                  </div>
                  <Button variant="ghost" size="sm" className="h-7 shrink-0 text-xs gap-1">
                    View Details
                    <ArrowRight className="h-3 w-3" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
