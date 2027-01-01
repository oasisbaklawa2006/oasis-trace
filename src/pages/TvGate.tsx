import { useCallback, useState } from "react";
import { captureLeap13Evidence } from "@/lib/leap13Evidence";
import { listTable } from "@/lib/data";
import { useDocumentTitle } from "@/lib/documentTitle";
import { useSerializedPoll } from "@/hooks/useSerializedPoll";
import { supabaseConfigured } from "@/lib/supabase";
import StaleNotice from "@/components/StaleNotice";
import type { GateScanRow } from "@/lib/types";
import { ShieldCheck, ShieldAlert } from "lucide-react";

const REFRESH_MS = 10_000;

/** Read-only gate kiosk surface — Trace TV role, not Central admin TV. */
export default function TvGate() {
  const [history, setHistory] = useState<GateScanRow[]>([]);
  const [latest, setLatest] = useState<GateScanRow | null>(null);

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

  const greens = history.filter(h => h.result === "green").length;
  const reds = history.length - greens;

  return (
    <div className="flex h-full flex-col p-6 tv-surface">
      <header className="mb-4 shrink-0 flex items-center justify-between">
        <div>
          <p className="text-xl font-semibold tracking-[0.2em] text-muted-foreground">OASIS TRACE</p>
          <h1 className="text-4xl font-bold">Gate Scan — {stale ? "Not updating" : !readAt ? "Loading" : supabaseConfigured ? "Live" : "Demo"}</h1>
        </div>
        <div className="text-right text-xl text-muted-foreground">
          <p>Auto-refresh {REFRESH_MS / 1000}s</p>
          <p>Last 20 scans: {greens} cleared · {reds} held</p>
        </div>
      </header>

      {stale && <StaleNotice readAt={readAt} warning="Do not clear a vehicle from this screen." />}

      <div
        className={`mb-4 flex min-h-0 flex-1 flex-col justify-center rounded-3xl border-4 p-6 text-center ${
          !latest ? "border-dashed border-border" :
          latest.result === "green" ? "border-success bg-success/10" : "border-destructive bg-destructive/10"
        }`}
      >
        {!latest ? (
          <p className="text-2xl text-muted-foreground">{readAt ? "Awaiting gate scan…" : stale ? "Gate scans cannot be read." : "Loading gate scans…"}</p>
        ) : latest.result === "green" ? (
          <div className="text-success">
            <ShieldCheck size={96} className="mx-auto mb-4" />
            <p className="text-5xl font-bold">CLEARED</p>
            <p className="mt-2 font-mono text-xl">{latest.qr_ref}</p>
          </div>
        ) : (
          <div className="text-destructive">
            <ShieldAlert size={96} className="mx-auto mb-4" />
            <p className="text-5xl font-bold">HOLD</p>
            <p className="mt-2 text-xl">{latest.reason}</p>
          </div>
        )}
      </div>

      <div className="grid shrink-0 grid-cols-4 gap-3">
        {history.slice(0, 8).map(h => (
          <div
            key={h.id}
            className={`rounded-xl border-2 px-4 py-3 ${
              h.result === "green" ? "border-success/50 bg-success/5" : "border-destructive/50 bg-destructive/5"
            }`}
          >
            <p className="truncate font-mono text-xl">{h.qr_ref}</p>
            <p className="mt-1 text-xl font-bold uppercase">{h.result}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
