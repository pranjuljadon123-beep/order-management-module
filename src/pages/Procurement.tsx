import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AppLayout } from '@/components/layout/AppLayout';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Plus, Gavel, Upload } from 'lucide-react';
import { BaselineUploadDialog } from '@/components/procurement/BaselineUploadDialog';
import { useBidSummaryJob, useControlTowerProcurement } from '@/hooks/useProcurementInsights';
import { formatUsd } from '@/lib/procurement/savings';
import { AuctionStats } from '@/components/auction/AuctionStats';
import { AuctionRfqList } from '@/components/auction/AuctionRfqList';
import { RateCardList } from '@/components/procurement/RateCardList';
import { CreateRfqDialog } from '@/components/procurement/CreateRfqDialog';
import type { AuctionRfq } from '@/types/auction';

// Simplified detail view for now - full implementation would include BuyerBidComparison
import { RfqDetailView } from '@/components/procurement/RfqDetailView';

const Procurement = () => {
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [selectedRfq, setSelectedRfq] = useState<AuctionRfq | null>(null);
  const [showBaselineDialog, setShowBaselineDialog] = useState(false);
  const { savings, fromEmailThisWeek } = useControlTowerProcurement();
  // When bidding closes on an RFQ that came from email, send the requester the summary.
  useBidSummaryJob(true);

  // Links from Messages and the Copilot open one RFQ: /procurement?rfq=<id>
  const [searchParams, setSearchParams] = useSearchParams();
  const wantedRfq = searchParams.get('rfq');
  useEffect(() => {
    if (!wantedRfq) return;
    setSelectedRfq({ id: wantedRfq } as AuctionRfq);
    setSearchParams((prev) => { prev.delete('rfq'); return prev; }, { replace: true });
  }, [wantedRfq, setSearchParams]);

  // "Get air quote" in Messages lands here with the new RFQ form open: /procurement?create=1
  const wantsCreate = searchParams.get('create') === '1';
  useEffect(() => {
    if (!wantsCreate) return;
    setShowCreateDialog(true);
    setSearchParams((prev) => { prev.delete('create'); return prev; }, { replace: true });
  }, [wantsCreate, setSearchParams]);

  if (selectedRfq) {
    return (
      <AppLayout>
        <RfqDetailView 
          rfqId={selectedRfq.id} 
          onBack={() => setSelectedRfq(null)} 
        />
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <div className="mb-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-start gap-3">
              <div className="mt-1 flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 shrink-0">
                <Gavel className="h-5 w-5 text-primary" />
              </div>
              <div>
                <h1 className="text-3xl font-bold tracking-tight text-foreground">
                  Freight Procurement
                </h1>
                <p className="text-muted-foreground">
                  Reverse auction platform for competitive freight bidding
                </p>
              </div>
            </div>
          </div>
          <Button 
            className="gap-2 bg-primary text-primary-foreground hover:bg-primary/90"
            onClick={() => setShowCreateDialog(true)}
          >
            <Plus className="h-4 w-4" />
            New Auction RFQ
          </Button>
        </div>
      </div>

      <AuctionStats />

      {/* Savings vs past rates */}
      <div className="mt-6 rounded-lg border bg-card p-5">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="grid flex-1 gap-5 sm:grid-cols-3">
            <div className="min-w-0">
              <p className="text-sm text-muted-foreground">Saved vs your past rates</p>
              <p className="text-2xl font-bold text-success">{formatUsd(savings.total.saved)}</p>
              <p className="text-xs text-muted-foreground">{savings.total.percent}% below past, {savings.total.containers} containers</p>
            </div>
            <div className="min-w-0">
              <p className="text-sm text-muted-foreground">Best lane this month</p>
              <p className="text-sm font-semibold text-foreground">{savings.bestThisMonthText}</p>
            </div>
            <div className="min-w-0">
              <p className="text-sm text-muted-foreground">RFQs from email this week</p>
              <p className="text-2xl font-bold text-foreground">{fromEmailThisWeek}</p>
            </div>
          </div>
          <div className="flex shrink-0 flex-col gap-2 lg:items-end">
            <p className="text-xs text-muted-foreground">
              Baseline: {savings.baseline.label}, {savings.baseline.containers} containers
            </p>
            <Button variant="outline" size="sm" className="gap-2" onClick={() => setShowBaselineDialog(true)}>
              <Upload className="h-4 w-4" />
              Upload past shipments
            </Button>
          </div>
        </div>
      </div>

      <div className="mt-8">
        <Tabs defaultValue="auctions" className="space-y-6">
          <TabsList className="bg-muted/50">
            <TabsTrigger value="auctions">Auctions</TabsTrigger>
            <TabsTrigger value="rate-cards">Rate Cards</TabsTrigger>
          </TabsList>

          <TabsContent value="auctions">
            <AuctionRfqList onSelectRfq={(rfq) => setSelectedRfq(rfq)} />
          </TabsContent>

          <TabsContent value="rate-cards">
            <RateCardList />
          </TabsContent>
        </Tabs>
      </div>

      <BaselineUploadDialog open={showBaselineDialog} onOpenChange={setShowBaselineDialog} />

      <CreateRfqDialog 
        open={showCreateDialog} 
        onOpenChange={setShowCreateDialog} 
      />
    </AppLayout>
  );
};

export default Procurement;
