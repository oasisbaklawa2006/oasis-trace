import { lazy, Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import AppShell from "@/components/AppShell";
import AuthGate from "@/components/AuthGate";
import DeviceRouteGuard from "@/components/DeviceRouteGuard";
import RoleRouteGuard from "@/components/RoleRouteGuard";
import TvLayout from "@/components/TvLayout";
import { DeviceSurfaceProvider } from "@/context/DeviceSurfaceContext";
import Dashboard from "./pages/Dashboard";
import ProductionEntry from "./pages/ProductionEntry";
import StockUnits from "./pages/StockUnits";
import Cartonization from "./pages/Cartonization";
import DPL from "./pages/DPL";
import FinancePI from "./pages/FinancePI";
import DispatchBundle from "./pages/DispatchBundle";
import ShippingLabel from "./pages/ShippingLabel";
import GateScan from "./pages/GateScan";
import Traceability from "./pages/Traceability";
import Printers from "./pages/Printers";
import Templates from "./pages/Templates";
import PrintLogs from "./pages/PrintLogs";
import Reprints from "./pages/Reprints";
import SurfaceBlocked from "./pages/SurfaceBlocked";
// Reports is heavy (jspdf + autotable + multi-table scans) — lazy load so it
// never preloads on first render.
const Reports = lazy(() => import("./pages/Reports"));
import Settings from "./pages/Settings";
import NotFound from "./pages/NotFound";
import TvGate from "./pages/TvGate";
import TvDispatch from "./pages/TvDispatch";

const queryClient = new QueryClient();

const ReportsLazy = () => (
  <Suspense fallback={<div className="p-10 text-sm text-muted-foreground">Loading reports…</div>}>
    <Reports />
  </Suspense>
);

export function AppRoutes() {
  const location = useLocation();
  return (
    <DeviceSurfaceProvider pathname={location.pathname}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/surface-blocked" element={<SurfaceBlocked />} />
          <Route element={<DeviceRouteGuard />}>
            <Route element={<RoleRouteGuard />}>
              <Route path="/" element={<Dashboard />} />
              <Route path="/production" element={<ProductionEntry />} />
              <Route path="/stock" element={<StockUnits />} />
              <Route path="/cartons" element={<Cartonization />} />
              <Route path="/dpl" element={<DPL />} />
              <Route path="/finance" element={<FinancePI />} />
              <Route path="/dispatch" element={<DispatchBundle />} />
              <Route path="/shipping" element={<ShippingLabel />} />
              <Route path="/gate" element={<GateScan />} />
              <Route path="/trace" element={<Traceability />} />
              <Route path="/printers" element={<Printers />} />
              <Route path="/templates" element={<Templates />} />
              <Route path="/print-logs" element={<PrintLogs />} />
              <Route path="/reprints" element={<Reprints />} />
              <Route path="/reports" element={<ReportsLazy />} />
              <Route path="/settings" element={<Settings />} />
            </Route>
          </Route>
        </Route>
        <Route element={<DeviceRouteGuard />}>
          <Route element={<RoleRouteGuard />}>
            <Route element={<TvLayout />}>
              <Route path="/tv/gate" element={<TvGate />} />
              <Route path="/tv/dispatch" element={<TvDispatch />} />
            </Route>
          </Route>
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </DeviceSurfaceProvider>
  );
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <AuthGate>
          <AppRoutes />
        </AuthGate>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
