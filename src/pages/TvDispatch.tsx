import { useCallback, useState } from "react";
import { captureLeap13Evidence } from "@/lib/leap13Evidence";
import { countTable, getMode, listTable } from "@/lib/data";
import { useDocumentTitle } from "@/lib/documentTitle";
import StaleNotice from "@/components/StaleNotice";
import { useSerializedPoll } from "@/hooks/useSerializedPoll";
import { supabaseConfigured } from "@/lib/supabase";
import type { Carton } from "@/lib/types";
import { PackageCheck, Truck } from "lucide-react";

const REFRESH_MS = 10_000;
const DETAIL_LIMIT = 12;

/** Read-only dispatch kiosk surface — Trace TV role. */
export default function TvDispatch() {
  const [detailCartons, setDetailCartons] = useState<Carton[]>([]);
  const [packed, setPacked] = useState(0);
  const [dispatched, setDispatched] = useState(0);
  const [shippingReady, setShippingReady] = useState(0);
  const [dataSource, setDataSource] = useState<"live" | "demo">("demo");

  const [readAt, setReadAt] = useState<Date | null>(null);
  const [stale, setStale] = useState(false);
  const [total, setTotal] = useState(0);
  useDocumentTitle("Dispatch TV");

  const poll = useCallback(() => {
    void (async () => {
      try {
        const packedCount = await countTable("ols_cartons", {
          column: "status",
          op: "in",
          value: ["packed", "finance_received"],
        });
        const dispatchedCount = await countTable("ols_cartons", {
          column: "status",
          op: "eq",
          value: "dispatched",
        });
        const shippingReadyCount = await countTable("ols_shipping_labels", {
          column: "status",
          op: "neq",
          value: "dispatched",
        });
        const recentCartons = await listTable<Carton>("ols_cartons", {
          order: "created_at",
          limit: DETAIL_LIMIT,
        });
        const allCount = await countTable("ols_cartons");
        if (supabaseConfigured && getMode() !== "live") {
          setStale(true);
          return;
        }
        setStale(false);
        setReadAt(new Date());
        setTotal(allCount);
        setPacked(packedCount);
        setDispatched(dispatchedCount);
        setShippingReady(shippingReadyCount);
        setDetailCartons(recentCartons);
        setDataSource(supabaseConfigured ? "live" : "demo");
        captureLeap13Evidence("tv-dispatch", "refresh", {
          packed: packedCount,
          dispatched: dispatchedCount,
          shippingReady: shippingReadyCount,
          detailRows: recentCartons.length,
          dataSource: supabaseConfigured ? "live" : "demo",
        });
      } catch {
        // Discard partial refresh — do not commit mixed-source kiosk state.
        setStale(true);
      }
    })();
  }, []);

  useSerializedPoll(poll, REFRESH_MS);

  return (
    <div className="flex h-full flex-col p-6 tv-surface">
      <header className="mb-4 shrink-0">
        <p className="text-xl font-semibold tracking-[0.2em] text-muted-foreground">OASIS TRACE</p>
        <h1 className="text-4xl font-bold">Dispatch — {stale ? "Not updating" : !readAt ? "Loading" : dataSource === "live" ? "Live" : "Demo"}</h1>
      </header>

      {stale && <StaleNotice readAt={readAt} warning="Check the cartons before acting." />}

      <div className="mb-4 grid shrink-0 grid-cols-3 gap-4">
        <div className="rounded-2xl border-2 border-primary/30 bg-primary/5 p-6 text-center">
          <PackageCheck size={48} className="mx-auto mb-2 text-primary" />
          <p className="text-5xl font-bold">{readAt ? packed : "—"}</p>
          <p className="text-xl text-muted-foreground">Packed / finance-ready</p>
        </div>
        <div className="rounded-2xl border-2 border-warning/30 bg-warning/5 p-6 text-center">
          <Truck size={48} className="mx-auto mb-2 text-warning" />
          <p className="text-5xl font-bold">{readAt ? shippingReady : "—"}</p>
          <p className="text-xl text-muted-foreground">Shipping labels active</p>
        </div>
        <div className="rounded-2xl border-2 border-success/30 bg-success/5 p-6 text-center">
          <Truck size={48} className="mx-auto mb-2 text-success" />
          <p className="text-5xl font-bold">{readAt ? dispatched : "—"}</p>
          <p className="text-xl text-muted-foreground">Dispatched cartons</p>
        </div>
      </div>

      {total > detailCartons.length && (
        <p className="mb-2 shrink-0 text-xl text-muted-foreground">Latest {detailCartons.length} of {total} cartons</p>
      )}
      <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-2 gap-2">
        {detailCartons.map(c => (
          <div key={c.id} className="flex items-center justify-between rounded-xl border px-4">
            <span className="font-mono font-semibold">{c.carton_no}</span>
            <span className="text-xl uppercase text-muted-foreground">{c.status.replace(/_/g, " ")}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
