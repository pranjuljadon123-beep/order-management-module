import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import Index from "./pages/Index";
import Procurement from "./pages/Procurement";
import Tracking from "./pages/Tracking";
import Invoices from "./pages/Invoices";
import NotFound from "./pages/NotFound";
import Auth from "./pages/Auth";
import VendorPortal from "./pages/VendorPortal";
import VendorRfqDetail from "./pages/VendorRfqDetail";
import Settings from "./pages/Settings";
import PublicTracking from "./pages/PublicTracking";
import Messages from "./pages/Messages";
import CopilotEmbed from "./pages/CopilotEmbed";

// Website Pages
import WebsiteHome from "./pages/website/WebsiteHome";
import PlatformOverview from "./pages/website/PlatformOverview";
import SolutionDetail from "./pages/website/SolutionDetail";
import HowItWorks from "./pages/website/HowItWorks";
import DemoRequest from "./pages/website/DemoRequest";
import BlogListing from "./pages/website/BlogListing";
import BlogPost from "./pages/website/BlogPost";
import About from "./pages/website/About";
import Careers from "./pages/website/Careers";
import Contact from "./pages/website/Contact";
import Resources from "./pages/website/Resources";

// The vendor's RFQ page reads its invitation under its own key, which the
// "Accept Invitation" action does not refresh. Refreshing it after any saved
// change keeps that page from staying on "Invitation Pending" until a reload.
const queryClient: QueryClient = new QueryClient({
  mutationCache: new MutationCache({
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["vendor-rfq"] }); },
  }),
});

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <Routes>
          {/* Marketing Website */}
          <Route path="/website" element={<WebsiteHome />} />
          <Route path="/website/platform" element={<PlatformOverview />} />
          <Route path="/website/solutions/:slug" element={<SolutionDetail />} />
          <Route path="/website/how-it-works" element={<HowItWorks />} />
          <Route path="/website/demo" element={<DemoRequest />} />
          <Route path="/website/blog" element={<BlogListing />} />
          <Route path="/website/blog/:slug" element={<BlogPost />} />
          <Route path="/website/about" element={<About />} />
          <Route path="/website/careers" element={<Careers />} />
          <Route path="/website/contact" element={<Contact />} />
          <Route path="/website/resources" element={<Resources />} />

          {/* Auth */}
          <Route path="/auth" element={<Auth />} />
          
          {/* Vendor Portal */}
          <Route path="/vendor" element={<VendorPortal />} />
          <Route path="/vendor/rfq/:rfqId" element={<VendorRfqDetail />} />
          
          {/* Public tracking link sent to consignees: no app chrome, no sign-in */}
          <Route path="/t/:token" element={<PublicTracking />} />

          {/* Copilot on its own, for the browser extension and email add-in side panel */}
          <Route path="/copilot/embed" element={<CopilotEmbed />} />

          {/* Buyer Portal */}
          <Route path="/" element={<Index />} />
          <Route path="/tracking" element={<Tracking />} />
          <Route path="/procurement" element={<Procurement />} />
          <Route path="/invoices" element={<Invoices />} />

          {/* Retired modules: hidden from navigation, old links land somewhere useful */}
          <Route path="/orders" element={<Navigate to="/tracking" replace />} />
          <Route path="/shipments" element={<Navigate to="/tracking" replace />} />
          <Route path="/documents" element={<Navigate to="/tracking" replace />} />
          <Route path="/risk/*" element={<Navigate to="/tracking" replace />} />
          <Route path="/dispatch/:dispatchId" element={<Navigate to="/procurement" replace />} />
          <Route path="/messages" element={<Messages />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
