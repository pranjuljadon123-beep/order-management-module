import { 
  Star, 
  Users, 
  Ship, 
  AlertTriangle, 
  Check,
  Share2,
  MoreVertical,
  Scissors,
  ShieldAlert,
  Link2
} from "lucide-react";
import { toast } from "sonner";
import type { Shipment } from "@/hooks/useTracking";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface ShipmentCardProps {
  containerId: string;
  rfNumber?: string;
  isNew?: boolean;
  carrier: {
    code: string;
    name: string;
  };
  origin: {
    port: string;
    country: string;
    countryCode: string;
  };
  destination: {
    port: string;
    country: string;
    countryCode: string;
  };
  consignee: string;
  carrierEta?: string;
  prediction?: {
    daysLate: number;
  };
  status: "yet-to-start" | "in-transit" | "delayed" | "completed";
  progress: {
    emptyPickup: boolean;
    gateIn: boolean;
    origin: boolean;
    transhipment: { current: number; total: number };
    destination: boolean;
    gateOut: boolean;
    emptyReturn: boolean;
  };
  alert?: string;
  laneWatch?: Shipment["laneWatch"];
  laneWatchRead?: boolean;
  onSelect?: () => void;
  onMarkAlertRead?: () => void;
  onMarkLaneWatchRead?: () => void;
}

const getFlagEmoji = (countryCode: string) => {
  const flags: Record<string, string> = {
    IN: "🇮🇳",
    US: "🇺🇸",
    NL: "🇳🇱",
    UG: "🇺🇬",
    CN: "🇨🇳",
    DE: "🇩🇪",
    UK: "🇬🇧",
    SG: "🇸🇬",
    AE: "🇦🇪",
    JP: "🇯🇵",
  };
  return flags[countryCode] || "🏳️";
};

const getStatusBadge = (status: string) => {
  switch (status) {
    case "delayed":
      return { label: "DELAYED", className: "bg-destructive text-destructive-foreground" };
    case "in-transit":
      return { label: "IN TRANSIT", className: "bg-primary text-primary-foreground" };
    case "yet-to-start":
      return { label: "YET TO START", className: "bg-warning text-white" };
    case "completed":
      return { label: "COMPLETED", className: "bg-muted text-muted-foreground" };
    default:
      return { label: status.toUpperCase(), className: "bg-muted text-muted-foreground" };
  }
};

export function ShipmentCard({
  containerId,
  rfNumber,
  isNew = false,
  carrier,
  origin,
  destination,
  consignee,
  carrierEta,
  prediction,
  status,
  progress,
  alert,
  laneWatch,
  laneWatchRead,
  onSelect,
  onMarkAlertRead,
  onMarkLaneWatchRead,
}: ShipmentCardProps) {
  const copyTrackingLink = async () => {
    if (!laneWatch) return;
    try {
      await navigator.clipboard.writeText(laneWatch.trackingUrl);
      toast.success("Tracking link copied");
    } catch {
      toast.info(laneWatch.trackingUrl);
    }
  };
  const statusBadge = getStatusBadge(status);

  const progressSteps = [
    { label: "Empty Pickup", completed: progress.emptyPickup },
    { label: "Gate In", completed: progress.gateIn },
    { label: "Origin", completed: progress.origin },
    { label: `Transhipment (${progress.transhipment.current}/${progress.transhipment.total})`, completed: progress.transhipment.current > 0 },
    { label: "Destination", completed: progress.destination },
    { label: "Gate out", completed: progress.gateOut },
    { label: "Empty Return", completed: progress.emptyReturn },
  ];

  return (
    <div 
      className="bg-card border border-border rounded-lg overflow-hidden hover:border-primary/50 hover:shadow-md transition-all cursor-pointer group"
      onClick={onSelect}
    >
      {/* Main Content Row */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-4">
        {/* Favorite */}
        <Button 
          variant="ghost" 
          size="icon" 
          className="h-8 w-8 text-muted-foreground hover:text-warning"
          onClick={(e) => e.stopPropagation()}
        >
          <Star className="h-4 w-4" />
        </Button>

        {/* Container ID */}
        <div className="min-w-[140px] shrink-0">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            RF: {rfNumber || "—"}
            <Users className="h-3 w-3" />
            {isNew && (
              <Badge variant="default" className="bg-primary text-primary-foreground text-[10px] px-1.5 py-0">
                NEW
              </Badge>
            )}
          </div>
          <div className="font-mono font-semibold text-foreground">{containerId}</div>
        </div>

        {/* Carrier */}
        <div className="min-w-[100px] shrink-0">
          <div className="text-xs text-muted-foreground">Carrier</div>
          <div className="flex items-center gap-1 font-medium text-foreground">
            {carrier.code}
            <Ship className="h-3 w-3" />
          </div>
        </div>

        {/* Route */}
        <div className="min-w-[200px] flex-1 basis-52">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="shrink-0">{getFlagEmoji(origin.countryCode)}</span>
            <span className="truncate text-foreground">{origin.port}, {origin.country}</span>
          </div>
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="shrink-0">{getFlagEmoji(destination.countryCode)}</span>
            <span className="truncate text-foreground">{destination.port}, {destination.country}</span>
          </div>
        </div>

        {/* Consignee */}
        <div className="min-w-[100px] shrink-0">
          <div className="text-xs text-muted-foreground">Consignee</div>
          <div className="text-sm text-foreground truncate max-w-[100px]">{consignee}</div>
        </div>

        {/* Carrier ETA */}
        <div className="min-w-[100px] shrink-0">
          <div className="text-xs text-muted-foreground">Carrier ETA</div>
          <div className="text-sm text-primary underline cursor-pointer">
            {carrierEta || "No Carrier ETA"}
          </div>
        </div>

        {/* Prediction */}
        <div className="min-w-[100px] shrink-0">
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <Ship className="h-3 w-3" />
            Prediction
          </div>
          {prediction && (
            <div className={cn(
              "text-sm font-medium",
              prediction.daysLate > 0 ? "text-destructive" : "text-success"
            )}>
              {prediction.daysLate > 0 ? `${prediction.daysLate} Days Late` : "On Time"}
            </div>
          )}
        </div>

        {/* Status Badge */}
        <Badge className={cn("min-w-[80px] shrink-0 justify-center whitespace-nowrap", statusBadge.className)}>
          {statusBadge.label}
        </Badge>

        {/* Actions */}
        <div className="ml-auto flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <Button variant="ghost" size="icon" className="h-8 w-8">
            <Scissors className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" className="h-8 w-8">
            <Share2 className="h-4 w-4" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8">
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={onSelect}>View Details</DropdownMenuItem>
              <DropdownMenuItem>Edit Shipment</DropdownMenuItem>
              <DropdownMenuItem>Archive</DropdownMenuItem>
              <DropdownMenuItem className="text-destructive">Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Progress Timeline */}
      <div className="px-4 pb-2">
        <div className="flex items-center justify-between">
          {progressSteps.map((step, index) => (
            <div key={step.label} className="flex flex-col items-center flex-1">
              <div className="flex items-center w-full">
                {index > 0 && (
                  <div className={cn(
                    "flex-1 h-0.5",
                    step.completed ? "bg-primary" : "bg-border"
                  )} />
                )}
                <div className={cn(
                  "h-3 w-3 rounded-full border-2 flex items-center justify-center",
                  step.completed 
                    ? "bg-primary border-primary" 
                    : "bg-background border-border"
                )}>
                  {step.completed && <Ship className="h-2 w-2 text-primary-foreground" />}
                </div>
                {index < progressSteps.length - 1 && (
                  <div className={cn(
                    "flex-1 h-0.5",
                    progressSteps[index + 1]?.completed ? "bg-primary" : "bg-border"
                  )} />
                )}
              </div>
              <span className="text-[10px] text-muted-foreground mt-1 text-center">
                {step.label}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* LaneWatch strip */}
      {laneWatch && !laneWatchRead && (
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-t",
            laneWatch.status === "ACT_NOW" ? "bg-destructive/10 border-destructive/20" : "bg-warning/10 border-warning/20"
          )}
          onClick={(e) => e.stopPropagation()}
        >
          <div className={cn(
            "flex min-w-0 flex-1 items-center gap-2 text-sm",
            laneWatch.status === "ACT_NOW" ? "text-destructive" : "text-warning"
          )}>
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span className="min-w-0"><span className="font-semibold">{laneWatch.label}:</span> {laneWatch.text}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button size="sm" variant="outline" className="gap-2" onClick={copyTrackingLink}>
              <Link2 className="h-3 w-3" />
              Copy tracking link
            </Button>
            <Button size="sm" className="gap-2" onClick={onMarkLaneWatchRead}>
              <Check className="h-3 w-3" />
              Mark as Read
            </Button>
          </div>
        </div>
      )}

      {/* Alert Message */}
      {alert && (
        <div 
          className="flex items-center justify-between px-4 py-2 bg-warning/10 border-t border-warning/20"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-2 text-sm text-warning">
            <AlertTriangle className="h-4 w-4" />
            {alert}
          </div>
          <Button size="sm" className="gap-2" onClick={onMarkAlertRead}>
            <Check className="h-3 w-3" />
            Mark as Read
          </Button>
        </div>
      )}
    </div>
  );
}
