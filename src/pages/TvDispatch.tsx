import { useCallback, useState } from "react";
import { captureLeap13Evidence } from "@/lib/leap13Evidence";
import { countTable, getMode, listTable } from "@/lib/data";
import { useDocumentTitle } from "@/lib/documentTitle";
import StaleNotice from "@/components/StaleNotice";
import { useSerializedPoll } from "@/hooks/useSerializedPoll";
import { supabaseConfigured } from "@/lib/supabase";
import { useNow } from "@/hooks/useNow";
import OrderCardView from "@/components/OrderCardView";
import TvHeader from "@/components/TvHeader";
import { buildOrderBoard } from "@/lib/tvBoard";
import type { Carton, OrderCache } from "@/lib/types";

const REFRESH_MS = 10_000;
const CARTON_LIMIT = 500;
const CARDS_PER_PAGE = 4;

/** Read-only dispatch kiosk surface — Trace TV role. */
export default function TvDispatch() {
  const [cartons, setCartons] = useState<Carton[]>([]);
  const [orders, setOrders] = useState<OrderCache[]>([]);
  const [ordersFailed, setOrdersFailed] = useState(false);
  const [tick, setTick] = useState(0);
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
      // Customer and route are extras: without them the cards still show the cartons.
      // Read first, so the live/error mode below reflects the reads the screen depends on.
      let orderRows: OrderCache[] | null;
      try {
        orderRows = await listTable<OrderCache>("ols_orders_cache", { order: "created_at", limit: CARTON_LIMIT });
      } catch {
        orderRows = null;
      }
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
          limit: CARTON_LIMIT,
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
        setCartons(recentCartons);
        if (orderRows) setOrders(orderRows);
        setOrdersFailed(!orderRows);
        setTick((t) => t + 1);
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

  const now = useNow();
  const board = buildOrderBoard(cartons, orders, total > cartons.length);
  const pages = Math.max(1, Math.ceil(board.length / CARDS_PER_PAGE));
  // Every open order gets a turn: the page moves on with each successful refresh.
  const page = Math.max(0, tick - 1) % pages;
  const cards = board.slice(page * CARDS_PER_PAGE, (page + 1) * CARDS_PER_PAGE);
  const counts = [
    ["Open orders", board.length],
    ["Packed / finance-ready", packed],
    ["Labels to dispatch", shippingReady],
    ["Dispatched cartons", dispatched],
  ] as const;

  return (
    <div className="flex h-full flex-col p-6 tv-surface">
      <TvHeader title={`Dispatch — ${stale ? "Not updating" : !readAt ? "Loading" : dataSource === "live" ? "Live" : "Demo"}`} now={now}>
        {counts.map(([label, value]) => (
          <div key={label} className="text-right">
            <p className="text-4xl font-bold">{readAt ? value : "—"}</p>
            <p className="text-xl text-muted-foreground">{label}</p>
          </div>
        ))}
      </TvHeader>

      {stale && <StaleNotice readAt={readAt} warning="Check the cartons before acting." />}

      {cards.length > 0 ? (
        <div className="grid min-h-0 flex-1 grid-cols-4 grid-rows-1 gap-4">
          {cards.map((card) => <OrderCardView key={card.orderNo} card={card} now={now} />)}
        </div>
      ) : (
        <p className="flex flex-1 items-center justify-center text-3xl text-muted-foreground">
          {readAt ? "No open orders to dispatch." : stale ? "Cartons cannot be read." : "Loading orders…"}
        </p>
      )}

      <footer className="mt-3 flex shrink-0 flex-wrap justify-between gap-x-6 text-xl text-muted-foreground">
        <p>Held first, then longest waiting</p>
        {ordersFailed && <p>Customer and route details cannot be read.</p>}
        {total > cartons.length && <p>Built from the latest {cartons.length} of {total} cartons. Older ones are not shown.</p>}
        {pages > 1 && <p>Page {page + 1} of {pages} · changes every {REFRESH_MS / 1000}s</p>}
      </footer>
    </div>
  );
}
