import { useState } from "react";
import { Ship, Wallet, AlertTriangle, PiggyBank } from "lucide-react";
import { AppLayout } from "@/components/layout/AppLayout";
import { KPICard } from "@/components/dashboard/KPICard";
import { QuickActions } from "@/components/dashboard/QuickActions";
import { DashboardFilters, type FilterState } from "@/components/dashboard/DashboardFilters";
import { ModularSavings } from "@/components/dashboard/ModularSavings";
import { ModuleOverview } from "@/components/dashboard/ModuleOverview";
import { CustomizeViewDialog } from "@/components/dashboard/CustomizeViewDialog";
import { useControlTower } from "@/hooks/useControlTower";
import { useControlTowerLayout } from "@/hooks/useControlTowerLayout";
import { formatUsdCompact, type ModeFilter } from "@/lib/controlTower";
import { formatUsd } from "@/lib/procurement/savings";

const Index = () => {
  const [mode, setMode] = useState<ModeFilter>("all");
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const { tracking, savings, modules } = useControlTower(mode);
  const { layout, toggle, reset } = useControlTowerLayout();

  const showKpis = layout["kpi-ocean"] || layout["kpi-value"] || layout["kpi-risk"] || layout["kpi-savings"];
  const visibleModules = modules.filter((m) => layout[`module-${m.id}`]);

  return (
    <AppLayout>
      {/* Page Header */}
      <div className="mb-6">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-foreground">
              Control Tower
            </h1>
            <p className="mt-1 text-muted-foreground">
              One view of your containers, risk and freight spend
            </p>
          </div>
          <div className="xl:shrink-0"><QuickActions onCustomize={() => setCustomizeOpen(true)} /></div>
        </div>
      </div>

      {/* Dashboard Filters */}
      <div className="mb-6">
        <DashboardFilters onFiltersChange={(f: FilterState) => setMode(f.transportMode as ModeFilter)} />
      </div>

      {/* KPI Cards */}
      {showKpis && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {layout["kpi-ocean"] && (
            <KPICard
              title="Containers in ocean"
              value={tracking.inMotion.ocean}
              changeLabel={`+${tracking.inMotion.air} by air · ${tracking.inMotion.total} in motion`}
              icon={<Ship className="h-6 w-6" />}
              variant="accent"
            />
          )}
          {layout["kpi-value"] && (
            <KPICard
              title="Cargo value on the water"
              value={formatUsdCompact(tracking.cargoValueOnWater)}
              changeLabel={`${formatUsdCompact(tracking.arrivingThisWeekValue)} arriving this week`}
              icon={<Wallet className="h-6 w-6" />}
              variant="default"
            />
          )}
          {layout["kpi-risk"] && (
            <KPICard
              title="Containers at risk"
              value={tracking.atRiskCount}
              changeLabel={`${formatUsdCompact(tracking.atRiskValue)} cargo value at risk`}
              icon={<AlertTriangle className="h-6 w-6" />}
              variant="warning"
            />
          )}
          {layout["kpi-savings"] && (
            <KPICard
              title="Freight saved vs past rates"
              value={formatUsd(savings.total.saved)}
              changeLabel={`${savings.total.percent}% below your past average`}
              icon={<PiggyBank className="h-6 w-6" />}
              variant="success"
            />
          )}
        </div>
      )}

      {/* Savings vs past rates */}
      {layout.savings && (
        <div className="mb-6">
          <ModularSavings />
        </div>
      )}

      {/* Module Overview */}
      {visibleModules.length > 0 && (
        <div className="mb-6">
          <ModuleOverview modules={visibleModules} />
        </div>
      )}

      <CustomizeViewDialog
        open={customizeOpen}
        onOpenChange={setCustomizeOpen}
        layout={layout}
        onToggle={toggle}
        onReset={reset}
      />
    </AppLayout>
  );
};

export default Index;
