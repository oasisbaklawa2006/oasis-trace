import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useEffect, useState } from "react";
import {
  LayoutDashboard, Printer, FileImage, Factory, Boxes, PackageCheck, ClipboardList,
  Receipt, Truck, Tag, ShieldCheck, Search, History, RotateCcw, BarChart3, Settings,
  Menu, X, CircleDot, LogOut,
} from "lucide-react";
import { supabaseConfigured } from "@/lib/supabase";
import { probeLiveMode, subscribeMode, subscribeOnline } from "@/lib/data";
import { subscribeQueue, flush as flushQueue } from "@/lib/offlineQueue";
import {
  flushScanSubmitQueue,
  registerScanQueueSessionProvider,
  subscribeScanQueue,
  unregisterScanQueueSessionProvider,
} from "@/lib/scanSubmitQueue";
import { signOut } from "@/lib/auth";
import { useOlsSession } from "@/hooks/useOlsSession";
import { canOpenScreen } from "@/lib/screenAccess";
import { cn } from "@/lib/utils";
import LoadNotice from "@/components/LoadNotice";
import { clearLoadFailures } from "@/lib/loadStatus";
import { useDeviceSurface } from "@/context/DeviceSurfaceContext";
import { runtimeRouteAccessForSurface } from "@/lib/deviceSurfaceRuntimePolicy";
import { surfaceDisplayLabel } from "@/lib/deviceSurfaceContract";

const NAV = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, group: "Overview" },
  { to: "/printers", label: "Printers", icon: Printer, group: "Setup" },
  { to: "/templates", label: "Label Templates", icon: FileImage, group: "Setup" },
  { to: "/production", label: "Production Entry", icon: Factory, group: "Production" },
  { to: "/stock", label: "Stock Units", icon: Boxes, group: "Production" },
  { to: "/cartons", label: "Cartonization", icon: PackageCheck, group: "Dispatch" },
  { to: "/dpl", label: "DPL Documents", icon: ClipboardList, group: "Dispatch" },
  { to: "/finance", label: "Finance PI Bridge", icon: Receipt, group: "Finance" },
  { to: "/dispatch", label: "Dispatch Bundle", icon: Truck, group: "Dispatch" },
  { to: "/shipping", label: "Shipping Labels", icon: Tag, group: "Dispatch" },
  { to: "/gate", label: "Gate Scan", icon: ShieldCheck, group: "Security" },
  { to: "/tv/gate", label: "Gate TV", icon: ShieldCheck, group: "TV" },
  { to: "/tv/dispatch", label: "Dispatch TV", icon: Truck, group: "TV" },
  { to: "/trace", label: "Traceability", icon: Search, group: "Operations" },
  { to: "/print-logs", label: "Print Logs", icon: History, group: "Operations" },
  { to: "/reprints", label: "Reprint Requests", icon: RotateCcw, group: "Operations" },
  { to: "/reports", label: "Reports", icon: BarChart3, group: "Operations" },
  { to: "/settings", label: "Settings & Permissions", icon: Settings, group: "Admin" },
];

export default function AppShell() {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"live" | "demo" | "error" | "unknown">("unknown");
  const [, setModeError] = useState<string | undefined>();
  const [online, setOnline] = useState(true);
  const [pendingQueue, setPendingQueue] = useState(0);
  const [pendingScanQueue, setPendingScanQueue] = useState(0);
  const { session, roles } = useOlsSession();
  const { surface, readOnly } = useDeviceSurface();
  const location = useLocation();
  const visibleNav = NAV.filter(item =>
    runtimeRouteAccessForSurface(item.to, surface).allowed && (!supabaseConfigured || canOpenScreen(roles, item.to)));
  useEffect(() => {
    setOpen(false);
    clearLoadFailures();
  }, [location.pathname]);
  useEffect(() => {
    const off = subscribeMode((m, err) => { setMode(m); setModeError(err); });
    const offOnline = subscribeOnline(setOnline);
    const offQueue = subscribeQueue(setPendingQueue);
    const offScanQueue = subscribeScanQueue(setPendingScanQueue);
    registerScanQueueSessionProvider(() => session);
    probeLiveMode();
    return () => {
      off();
      offOnline();
      offQueue();
      offScanQueue();
      unregisterScanQueueSessionProvider();
    };
  }, [session]);

  const totalPending = pendingQueue + pendingScanQueue;

  const grouped = visibleNav.reduce<Record<string, typeof visibleNav>>((acc, item) => {
    (acc[item.group] ||= []).push(item);
    return acc;
  }, {});

  return (
    <div className="min-h-screen bg-background">
      {/* Top bar mobile */}
      <header className="sticky top-0 z-40 flex items-center justify-between border-b bg-card/90 px-4 py-3 backdrop-blur lg:hidden">
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-lg bg-gradient-primary shadow-elevated" />
          <div>
            <p className="text-xs font-semibold tracking-[0.18em] text-muted-foreground">OASIS</p>
            <p className="-mt-0.5 text-sm font-semibold">Label Studio</p>
          </div>
        </div>
        <button onClick={() => setOpen(v => !v)} className="rounded-lg p-2 hover:bg-secondary" aria-label="Toggle menu">
          {open ? <X size={20} /> : <Menu size={20} />}
        </button>
      </header>

      {/* Sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-72 transform overflow-y-auto bg-sidebar text-sidebar-foreground transition-transform duration-300 lg:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="flex items-center gap-3 px-6 py-6">
          <div className="h-10 w-10 rounded-xl bg-gradient-gold shadow-gold" />
          <div>
            <p className="text-xs font-semibold tracking-[0.22em] text-sidebar-foreground/70">OASIS BAKLAWA</p>
            <p className="-mt-0.5 text-base font-semibold text-sidebar-accent-foreground">Label Studio</p>
          </div>
        </div>
        <nav className="px-3 pb-8">
          {Object.entries(grouped).map(([group, items]) => (
            <div key={group} className="mb-5">
              <p className="mb-1 px-3 text-xs font-semibold uppercase tracking-[0.18em] text-sidebar-foreground/75">{group}</p>
              {items.map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={to === "/"}
                  className={({ isActive }) =>
                    cn(
                      "group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-all",
                      isActive
                        ? "bg-sidebar-accent text-sidebar-accent-foreground shadow-soft"
                        : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
                    )
                  }
                >
                  <Icon size={18} className="opacity-90" />
                  <span className="flex-1">{label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="space-y-2 px-6 pb-6 text-xs text-sidebar-foreground/75">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-sidebar-border/60 bg-sidebar-accent/40 px-2.5 py-1 text-xs font-semibold uppercase tracking-[0.12em] text-sidebar-foreground/80">
            {surfaceDisplayLabel(surface)}
          </div>
          <div className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold uppercase tracking-[0.14em]",
            mode === "live" ? "border-success/50 bg-success/15 text-sidebar-accent-foreground"
              : mode === "error" ? "border-destructive/50 bg-destructive/15 text-sidebar-accent-foreground"
              : "border-warning/50 bg-warning/15 text-sidebar-accent-foreground"
          )}>
            <CircleDot size={10} />
            {mode === "live" ? "Live" : mode === "error" ? "Live Data Unavailable" : "Demo Mode"}
          </div>
          {session && (
            <button
              onClick={() => { void signOut(); }}
              className="mt-2 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
            >
              <LogOut size={12} />
              <span className="flex-1 truncate text-left">{session.user.email}</span>
              <span>Sign out</span>
            </button>
          )}
        </div>
      </aside>

      {open && <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={() => setOpen(false)} />}

      <main className="lg:pl-72">
        {readOnly && (
          <div className="border-b bg-secondary/80 px-6 py-2 text-xs font-semibold text-secondary-foreground no-print">
            View only on this device. Saving, scanning and printing are switched off here.
          </div>
        )}
        {!online && (
          <div className="border-b bg-destructive/15 px-6 py-2 text-xs font-semibold text-destructive no-print flex items-center justify-between gap-4">
            <span>Offline mode — actions are queued and will sync when the connection returns.</span>
            {totalPending > 0 && <span className="rounded-full bg-destructive/30 px-2 py-0.5 text-xs">{totalPending} queued</span>}
          </div>
        )}
        {online && totalPending > 0 && (
          <div className="border-b bg-warning/15 px-6 py-2 text-xs font-semibold text-warning-foreground no-print flex items-center justify-between gap-4">
            <span>{totalPending} action(s) waiting to be saved.</span>
            {!readOnly && (
              <button
                onClick={() => { void flushQueue(); void flushScanSubmitQueue(session); }}
                className="rounded-full bg-warning/30 px-2 py-0.5 text-xs hover:bg-warning/40"
              >
                Retry now
              </button>
            )}
          </div>
        )}
        <LoadNotice key={location.pathname} />
        {!supabaseConfigured && (
          <div className="border-b bg-warning/10 px-6 py-2 text-xs text-warning-foreground/80 no-print">
            Demo mode: sample data only. Nothing is saved to the live system.
          </div>
        )}
        <div className="mx-auto max-w-[1400px] px-4 py-6 md:px-8 md:py-8 animate-fade-in">
          <Outlet />
        </div>
      </main>
    </div>
  );
}