import { useCallback, useState } from "react";
import { captureLeap13Evidence } from "@/lib/leap13Evidence";
import { listTable } from "@/lib/data";
import { useDocumentTitle } from "@/lib/documentTitle";
import { useSerializedPoll } from "@/hooks/useSerializedPoll";
import { supabaseConfigured } from "@/lib/supabase";
import StaleNotice from "@/components/StaleNotice";
import { useNow } from "@/hooks/useNow";
import TvHeader from "@/components/TvHeader";
import { ageLabel, clockTime, gateOwner, scanContext } from "@/lib/tvBoard";
import type { Carton, GateScanRow, OrderCache, ShippingLabelRow } from "@/lib/types";
import { ShieldCheck, ShieldAlert } from "lucide-react";

const REFRESH_MS = 10_000;
const LOOKUP_LIMIT = 500;

interface Lookups {
  labels: ShippingLabelRow[];
  cartons: Carton[];
  orders: OrderCache[];
}
const NO_LOOKUPS: Lookups = { labels: [], cartons: [], orders: [] };

/** Read-only gate kiosk surface — Trace TV role, not Central admin TV. */
export default function TvGate() {
  const [history, setHistory] = useState<GateScanRow[]>([]);
  const [latest, setLatest] = useState<GateScanRow | null>(null);
  const [lookups, setLookups] = useState<Lookups>(NO_LOOKUPS);
  const [lookupsFailed, setLookupsFailed] = useState(false);

  const [readAt, setReadAt] = useState<Date | null>(null);
  const [stale, setStale] = useState(false);
  useDocumentTitle("Gate TV");

  const poll = useCallback(() => {
    void (async () => {
      let rows: GateScanRow[];
      try {
        rows = await listTable<GateScanRow>("ols_gate_scans", { order: "scanned_at", limit: 20 });
      } catch {
        setStale(true);
        return;
      }
      // Order and customer names are extras: a scan result must show even without them.
      // A new scan is shown only once these have been tried, so it never flashes up bare.
      try {
        const [labels, cartons, orders] = await Promise.all([
          listTable<ShippingLabelRow>("ols_shipping_labels", { order: "created_at", limit: LOOKUP_LIMIT }),
          listTable<Carton>("ols_cartons", { order: "created_at", limit: LOOKUP_LIMIT }),
          listTable<OrderCache>("ols_orders_cache", { order: "created_at", limit: LOOKUP_LIMIT }),
        ]);
        setLookups({ labels, cartons, orders });
        setLookupsFailed(false);
      } catch {
        setLookupsFailed(true);
      }
      setStale(false);
      setReadAt(new Date());
      setHistory(rows);
      setLatest(rows[0] ?? null);
      captureLeap13Evidence("tv-gate", "refresh", {
        rows: rows.length,
        latestResult: rows[0]?.result ?? null,
      });
    })();
  }, []);

  useSerializedPoll(poll, REFRESH_MS);

  const now = useNow();
  const greens = history.filter(h => h.result === "green").length;
  const reds = history.length - greens;
  const context = (scan: GateScanRow) => scanContext(scan, lookups.labels, lookups.cartons, lookups.orders);
  const time = (scan: GateScanRow) => (scan.scanned_at ? clockTime(new Date(scan.scanned_at)) : null);

  const detail = latest ? context(latest) : {};
  const owner = latest ? gateOwner(latest.reason) : null;
  const ago = latest ? ageLabel(latest.scanned_at, now) : null;
  const green = latest?.result === "green";

  return (
    <div className="flex h-full flex-col p-6 tv-surface">
      <TvHeader title={`Gate Scan — ${stale ? "Not updating" : !readAt ? "Loading" : supabaseConfigured ? "Live" : "Demo"}`} now={now}>
        <div className="text-right text-xl text-muted-foreground">
          <p>Auto-refresh {REFRESH_MS / 1000}s</p>
          <p>Last 20 scans: {greens} cleared · {reds} held</p>
        </div>
      </TvHeader>

      {stale && <StaleNotice readAt={readAt} warning="Do not clear a vehicle from this screen." />}

      <div
        className={`mb-4 flex min-h-0 flex-1 flex-col justify-center overflow-hidden rounded-3xl border-4 p-6 text-center ${
          !latest ? "border-dashed border-border" :
          green ? "border-success bg-success/10" : "border-destructive bg-destructive/10"
        }`}
      >
        {!latest ? (
          <p className="text-3xl text-muted-foreground">{readAt ? "Awaiting gate scan…" : stale ? "Gate scans cannot be read." : "Loading gate scans…"}</p>
        ) : (
          <>
            <div className={`flex items-center justify-center gap-6 ${green ? "text-success" : "text-destructive"}`}>
              {green ? <ShieldCheck size={112} /> : <ShieldAlert size={112} />}
              <p className="text-8xl font-extrabold tracking-wide">{green ? "CLEARED" : "HOLD"}</p>
            </div>
            {!green && <p className="mt-3 text-4xl font-bold">{latest.reason}</p>}
            {!green && <p className="mt-2 text-3xl text-[#ecd19a]">{owner ? `Do not load. ${owner} must act.` : "Do not load."}</p>}
            {detail.orderNo && (
              <p className="mt-6 text-4xl font-semibold">{[detail.orderNo, detail.customer].filter(Boolean).join(" · ")}</p>
            )}
            <p className="mt-2 font-mono text-2xl">
              {[latest.qr_ref, detail.cartonNo !== latest.qr_ref && detail.cartonNo, detail.vehicle].filter(Boolean).join(" · ")}
            </p>
            {ago && <p className="mt-2 text-2xl text-muted-foreground">Scanned at {time(latest)} · {ago} ago</p>}
          </>
        )}
      </div>

      {lookupsFailed && <p className="mb-2 shrink-0 text-xl text-muted-foreground">Order and customer details cannot be read.</p>}
      {history.length > 1 && <p className="mb-1 shrink-0 text-xl text-muted-foreground">Earlier scans</p>}
      <div className="grid shrink-0 grid-cols-4 gap-3">
        {history.slice(1, 9).map(h => {
          const order = context(h).orderNo;
          const held = h.result !== "green";
          return (
            <div
              key={h.id}
              className={`rounded-xl border-l-8 px-4 py-2 ${held ? "border-destructive bg-destructive/10" : "border-success bg-success/10"}`}
            >
              <p className="flex justify-between text-2xl font-bold">
                <span className={held ? "text-destructive" : "text-success"}>{held ? "Held" : "Cleared"}</span>
                <span>{time(h)}</span>
              </p>
              <p className="truncate font-mono text-xl">{order ?? h.qr_ref}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
