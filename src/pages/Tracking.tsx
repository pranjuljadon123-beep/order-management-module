import { AppLayout } from "@/components/layout/AppLayout";
import { TrackingSidebar } from "@/components/tracking/TrackingSidebar";
import { TrackingHeader } from "@/components/tracking/TrackingHeader";
import { IncidentAlert } from "@/components/tracking/IncidentAlert";
import { QuickAddShipment } from "@/components/tracking/QuickAddShipment";
import { ShipmentList } from "@/components/tracking/ShipmentList";
import { AddShipmentDialog } from "@/components/tracking/AddShipmentDialog";
import { BulkUploadDialog } from "@/components/tracking/BulkUploadDialog";
import { ShipmentDetailView } from "@/components/tracking/ShipmentDetailView";
import { useTracking } from "@/hooks/useTracking";
import { useAiContext } from "@/hooks/useAiContext";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useEffect, useRef, useState } from "react";
import { formatUsdCompact } from "@/lib/controlTower";
import type { ShipmentFilter } from "@/components/tracking/TrackingSidebar";
import type { Incident } from "@/hooks/useTracking";

const URL_FILTERS: ShipmentFilter[] = ["all", "yet-to-start", "in-transit", "completed", "archived", "invalid", "action-required", "delayed", "lanewatch-risk"];
import { useSearchParams } from "react-router-dom";

const Tracking = () => {
  const {
    shipments,
    allShipments,
    summary,
    incidents,
    viewMode,
    setViewMode,
    timeFilter,
    setTimeFilter,
    shipmentFilter,
    setShipmentFilter,
    sortOption,
    setSortOption,
    showDelayed,
    setShowDelayed,
    showLast24Hours,
    setShowLast24Hours,
    searchQuery,
    setSearchQuery,
    stats,
    activeFiltersCount,
    sidebarCollapsed,
    setSidebarCollapsed,
    isAddShipmentOpen,
    setIsAddShipmentOpen,
    isBulkUploadOpen,
    setIsBulkUploadOpen,
    addShipment,
    markAlertAsRead,
    markLaneWatchRead,
    markIncidentAsRead,
    resetFilters,
    exportData,
    selectedShipment,
    setSelectedShipment,
  } = useTracking();

  useAiContext("tracking", { shipments, incidents, stats }, {
    markAlertRead: (id: string) => markAlertAsRead(id),
    markIncidentRead: (id: string) => markIncidentAsRead(id),
    setFilter: (f: string) => setShipmentFilter(f as any),
    setTimeFilter: (t: string) => setTimeFilter(t as any),
    setSearch: (q: string) => setSearchQuery(q),
    toggleDelayed: () => setShowDelayed(!showDelayed),
    openShipment: (id: string) => {
      const s = shipments.find((x: any) => x.id === id || x.containerId === id);
      if (s) setSelectedShipment(s);
    },
    resetFilters: () => resetFilters(),
    addShipmentByBl: (bl: string, carrier?: string) => {
      const id = String(bl || "").trim().toUpperCase();
      const car = String(carrier || "mscu").toLowerCase();
      if (!id) return;
      addShipment(id, car);
      toast.success(`Now tracking ${id}`);
    },
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const [detailTab, setDetailTab] = useState("map");

  // ?filter= in the URL selects a sidebar filter (used by the notification bell).
  const urlFilter = searchParams.get("filter");
  useEffect(() => {
    if (urlFilter && URL_FILTERS.includes(urlFilter as ShipmentFilter)) {
      setShipmentFilter(urlFilter as ShipmentFilter);
    }
  }, [urlFilter, setShipmentFilter]);

  const handledRef = useRef(false);
  useEffect(() => {
    if (handledRef.current) return;
    const bl = searchParams.get("addBl");
    const carrier = searchParams.get("carrier") || "mscu";
    if (bl) {
      handledRef.current = true;
      addShipment(bl.toUpperCase(), carrier.toLowerCase());
      toast.success(`Now tracking ${bl.toUpperCase()}`);
      const next = new URLSearchParams(searchParams);
      next.delete("addBl");
      next.delete("carrier");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, addShipment, setSearchParams]);

  const handleViewImpacted = (incident: Incident) => {
    // Filter to show only the impacted shipments
    if (incident.laneWatchStatus) {
      setShipmentFilter("lanewatch-risk");
      toast.info(`Showing ${incident.impactedCount} impacted containers`);
      return;
    }
    if (incident.impactedShipmentIds && incident.impactedShipmentIds.length > 0) {
      setShipmentFilter("action-required");
    } else {
      setShipmentFilter("delayed");
    }
    markIncidentAsRead(incident.id);
    toast.info(`Showing ${incident.impactedCount} impacted containers`);
  };

  const handleViewEvidence = (incident: Incident) => {
    const first = allShipments.find((s) => incident.impactedShipmentIds.includes(s.id));
    if (!first) return;
    setDetailTab("lanewatch");
    setSelectedShipment(first);
  };

  const openShipment = (shipment: (typeof shipments)[number]) => {
    setDetailTab("map");
    setSelectedShipment(shipment);
  };

  // Always render the live row, so the LaneWatch tab reflects what was just sent.
  const currentShipment = selectedShipment
    ? allShipments.find((s) => s.id === selectedShipment.id) ?? selectedShipment
    : null;

  const summaryCards = [
    { label: "In motion", value: String(summary.inMotion.total), sub: `${summary.inMotion.ocean} ocean · ${summary.inMotion.air} air`, tone: "" },
    { label: "Cargo value on the water", value: formatUsdCompact(summary.cargoValueOnWater), sub: "Across containers in motion", tone: "" },
    { label: "At risk right now", value: String(summary.atRiskCount), sub: `${formatUsdCompact(summary.atRiskValue)} cargo value`, tone: "text-destructive" },
    { label: "Arriving this week", value: String(summary.arrivingThisWeek), sub: `${summary.runningLate} running late`, tone: "" },
  ];

  const handleViewIntegrations = () => {
    toast.info("Integrations panel coming soon!");
  };

  // If a shipment is selected, show the detail view
  if (currentShipment) {
    return (
      <AppLayout>
        <div className="h-full -mx-6 -mt-6">
          <ShipmentDetailView
            shipment={currentShipment}
            initialTab={detailTab}
            onBack={() => setSelectedShipment(null)}
          />
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <div className="flex h-full -mx-6 -mt-6">
        {/* Sidebar */}
        <TrackingSidebar
          viewMode={viewMode}
          setViewMode={setViewMode}
          shipmentFilter={shipmentFilter}
          setShipmentFilter={setShipmentFilter}
          stats={stats}
          collapsed={sidebarCollapsed}
          setCollapsed={setSidebarCollapsed}
          onBulkUpload={() => setIsBulkUploadOpen(true)}
        />

        {/* Main Content - Transitions smoothly when sidebar collapses */}
        <div className={cn(
          "flex-1 flex flex-col overflow-hidden min-w-0 transition-all duration-300"
        )}>
          {/* Header */}
          <div className="p-3 sm:p-4 border-b border-border bg-background flex-shrink-0">
            <TrackingHeader
              timeFilter={timeFilter}
              setTimeFilter={setTimeFilter}
              sortOption={sortOption}
              setSortOption={setSortOption}
              showDelayed={showDelayed}
              setShowDelayed={setShowDelayed}
              showLast24Hours={showLast24Hours}
              setShowLast24Hours={setShowLast24Hours}
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              activeFiltersCount={activeFiltersCount}
              onResetFilters={resetFilters}
              onAddShipment={() => setIsAddShipmentOpen(true)}
              onExport={exportData}
            />
          </div>

          {/* Content - Grid auto-adjusts based on available space */}
          <div className="flex-1 p-3 sm:p-4 space-y-3 sm:space-y-4 bg-muted/30 overflow-auto">
            {/* LaneWatch summary */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {summaryCards.map((card) => (
                <div key={card.label} className="bg-card border border-border rounded-lg px-4 py-3">
                  <div className="text-xs text-muted-foreground">{card.label}</div>
                  <div className={cn("text-xl font-semibold text-foreground", card.tone)}>{card.value}</div>
                  <div className={cn("text-xs text-muted-foreground", card.tone)}>{card.sub}</div>
                </div>
              ))}
            </div>

            {/* Incident Alert */}
            <IncidentAlert
              incidents={incidents}
              onViewImpacted={handleViewImpacted}
              onViewEvidence={handleViewEvidence}
              onDismiss={markIncidentAsRead}
            />

            {/* Quick Add */}
            <QuickAddShipment
              onAddShipment={addShipment}
              onViewIntegrations={handleViewIntegrations}
            />

            {/* Shipment List */}
            <ShipmentList
              shipments={shipments}
              viewMode={viewMode}
              onSelectShipment={openShipment}
              onMarkAlertRead={markAlertAsRead}
              onMarkLaneWatchRead={markLaneWatchRead}
              sidebarCollapsed={sidebarCollapsed}
            />
          </div>
        </div>
      </div>

      {/* Dialogs */}
      <AddShipmentDialog
        open={isAddShipmentOpen}
        onOpenChange={setIsAddShipmentOpen}
        onAddShipment={addShipment}
      />

      <BulkUploadDialog
        open={isBulkUploadOpen}
        onOpenChange={setIsBulkUploadOpen}
        onUploadComplete={(count) => {
          toast.success(`${count} shipments added to tracking`);
        }}
        onUploadRows={(rows) => rows.forEach((row) => addShipment(row.container, row.carrier, row))}
      />
    </AppLayout>
  );
};

export default Tracking;
