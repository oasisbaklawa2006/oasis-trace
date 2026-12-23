import { useEffect, useState, useCallback, useRef } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CentralPayloadPreview } from "@/components/CentralPayloadPreview";
import { listTable } from "@/lib/data";
import { reconcileExternalRefs } from "@/lib/externalRefSync";
import { isCentralSubmitEnabled } from "@/lib/centralSubmit";
import { supabaseConfigured } from "@/lib/supabase";
import { classifyCartonBarcode } from "@/lib/scanContract";
import { processDispatchGateCtnSoScan, type ScanFlowResult, type LegacyGateResult } from "@/lib/scanService";
import { executeLegacyGateHandoff } from "@/lib/legacyGateHandoff";
import { ShieldCheck, ShieldAlert, ScanLine, Volume2, VolumeX } from "lucide-react";
import { feedback, isFeedbackEnabled, setFeedbackEnabled } from "@/lib/scanFeedback";
import { toast } from "sonner";
import { useOlsSession } from "@/hooks/useOlsSession";
import { usePendingCentralSubmitSync } from "@/hooks/usePendingCentralSubmitSync";
import { useScanLoop } from "@/hooks/useScanLoop";
import { submitWithOfflineRetry } from "@/lib/scanSubmitQueue";
import type { CentralSubmitResult } from "@/lib/centralSubmit";
import type { CentralScanSyncStatus } from "@/lib/centralScanStatus";
import type { Carton, FinancePi, GateScanRow, OrderCache, ShippingLabelRow } from "@/lib/types";
import { errorMessage } from "@/lib/utils";
import { captureLeap13Evidence } from "@/lib/leap13Evidence";

export default function GateScan() {
  const [labels, setLabels] = useState<ShippingLabelRow[]>([]);
  const [cartons, setCartons] = useState<Carton[]>([]);
  const [pis, setPis] = useState<FinancePi[]>([]);
  const [orders, setOrders] = useState<OrderCache[]>([]);
  const [history, setHistory] = useState<GateScanRow[]>([]);
  const [legacyResult, setLegacyResult] = useState<LegacyGateResult | null>(null);
  const [ctnResult, setCtnResult] = useState<ScanFlowResult | null>(null);
  const [submitResult, setSubmitResult] = useState<CentralSubmitResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const { session, canSubmitCentral } = useOlsSession();
  const processingRef = useRef(false);

  usePendingCentralSubmitSync(ctnResult?.idempotencyKey, setSubmitResult);

  async function reload() {
    setLabels(await listTable<ShippingLabelRow>("ols_shipping_labels"));
    setCartons(await listTable<Carton>("ols_cartons"));
    setPis(await listTable<FinancePi>("ols_finance_pi"));
    setOrders(await listTable<OrderCache>("ols_orders_cache"));
    setHistory(await listTable<GateScanRow>("ols_gate_scans", { order: "scanned_at", limit: 10 }));
  }

  useEffect(() => {
    void (async () => {
      if (supabaseConfigured && isCentralSubmitEnabled()) {
        const sync = await reconcileExternalRefs();
        if (!sync.ok) setScanError(sync.message);
      }
      await reload();
    })();
  }, []);

  const processScan = useCallback(async (raw: string) => {
    if (processingRef.current) return;
    processingRef.current = true;
    try {
      setScanError(null);
      const ref = raw.trim();
      if (!ref) return;

      const kind = classifyCartonBarcode(ref);
      setLegacyResult(null);
      setCtnResult(null);
      setSubmitResult(null);

      if (kind === "central") {
        const flow = await processDispatchGateCtnSoScan(ref, orders, { cartons, shippingLabels: labels });
        setCtnResult(flow);
        setSubmitResult(null);
        if (flow.duplicate) {
          feedback("dup");
          toast.warning(flow.userMessage);
        } else if (flow.ok) {
          feedback("ok");
          toast.success(flow.userMessage);
        } else {
          feedback("error");
          toast.error(flow.userMessage);
        }
        captureLeap13Evidence("gate-handheld", "central-scan", {
          ref,
          ok: flow.ok,
          duplicate: flow.duplicate,
          idempotencyKey: flow.idempotencyKey,
        });
        void reload();
        return;
      }

      if (kind === "legacy") {
        feedback("error");
        toast.error("Barcode format invalid", {
          description: "Legacy CTN-YYYYMMDD barcodes use shipping QR at gate. Scan CTN-SO-* for Central gate check.",
        });
        return;
      }

      await executeLegacyGateHandoff({
        ref,
        shippingLabels: labels,
        cartons,
        pis,
        actorId: session?.user?.id,
      }).then(({ decision, duplicateDispatch }) => {
        const res = decision.result;
        if (duplicateDispatch) feedback("dup");
        else feedback(res.kind === "green" ? "ok" : (res.title === "DUPLICATE" ? "dup" : "error"));
        setLegacyResult(res);
        setCtnResult(null);
        captureLeap13Evidence("gate-handheld", "legacy-scan", {
          ref,
          result: res.kind,
          duplicateDispatch,
        });
      });
      void reload();
    } catch (err: unknown) {
      const msg = errorMessage(err, "Scan failed");
      setScanError(msg);
      toast.error(msg, { duration: Infinity });
      feedback("error");
    } finally {
      processingRef.current = false;
    }
  }, [orders, labels, cartons, pis, session?.user?.id]);

  const { ref: inputRef, value: scan, setValue: setScan, handleKey, submit } = useScanLoop({
    onScan: processScan,
    dedupMs: 300,
    cooldownMs: fastScanCooldown(),
    refocusMs: 100,
  });

  const syncStatus: CentralScanSyncStatus =
    submitResult?.status ?? ctnResult?.centralSyncStatus ?? "preview_only";

  async function handleSubmitCentral() {
    if (!ctnResult?.payload || !ctnResult.idempotencyKey) return;
    setSubmitting(true);
    const r = await submitWithOfflineRetry({
      idempotencyKey: ctnResult.idempotencyKey,
      payload: ctnResult.payload as unknown as Record<string, unknown>,
      scanHistoryId: ctnResult.scanHistoryId,
      session,
    });
    setSubmitResult(r);
    setSubmitting(false);
    if (r.ok) toast.success(r.message);
    else if (r.duplicate) toast.warning(r.message);
    else if (r.queued) toast.info(r.message);
    else toast.error(r.message);
  }

  async function handleRetryCentral() {
    if (!ctnResult?.payload || !ctnResult.idempotencyKey) return;
    setSubmitting(true);
    const r = await submitWithOfflineRetry({
      idempotencyKey: ctnResult.idempotencyKey,
      payload: ctnResult.payload as unknown as Record<string, unknown>,
      scanHistoryId: ctnResult.scanHistoryId,
      session,
    });
    setSubmitResult(r);
    setSubmitting(false);
    if (r.ok) toast.success(r.message);
    else if (r.duplicate) toast.warning(r.message);
    else if (r.queued) toast.info(r.message);
    else toast.error(r.message);
  }

  const fastScan = typeof window !== "undefined" && window.matchMedia("(max-width: 640px)").matches;
  const showGreen = !ctnResult && legacyResult?.kind === "green";
  const observation = ctnResult?.ok === true;
  const confirmedObservation = observation && submitResult?.status === "submitted" &&
    submitResult.readbackStatus === "confirmed" && submitResult.idempotencyKey === ctnResult?.idempotencyKey;

  return (
    <div className={fastScan ? "ols-fast-scan" : undefined}>
      <PageHeader
        eyebrow="Security"
        title="Exit Gate Scan Control"
        description="Scan CTN-SO for a Central order observation, or shipping QR for legacy dispatch clearance."
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="ols-card p-6 lg:col-span-2">
          <div className="flex gap-2">
            <Input
              ref={inputRef} value={scan} onChange={e => setScan(e.target.value)}
              onKeyDown={handleKey}
              placeholder="Scan CTN-SO-* or shipping QR…"
              aria-label="Gate scan barcode input"
              className="h-14 font-mono text-lg"
            />
            <Button onClick={() => { void submit(); }} className="h-14 px-6 bg-gradient-primary text-primary-foreground"><ScanLine size={20} /></Button>
            <Button variant="outline" className="h-14 px-3" onClick={() => { setFeedbackEnabled(!isFeedbackEnabled()); location.reload(); }} title="Toggle scan beep + vibration">
              {isFeedbackEnabled() ? <Volume2 size={18} /> : <VolumeX size={18} />}
            </Button>
          </div>

          <p className="mt-2 text-xs text-muted-foreground">
            Central gate: <span className="font-mono">CTN-SO-2026-000136</span> · Legacy: shipping QR / <span className="font-mono">CTN-YYYYMMDD-####</span> on carton only
          </p>

          {scanError && (
            <div className="mt-3 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
              <strong>Scan failed:</strong> {scanError}
            </div>
          )}

          <div
            role="status"
            aria-live="polite"
            className={`mt-6 rounded-2xl border-2 p-8 text-center transition-all ${
              !ctnResult && !legacyResult ? "border-dashed border-border bg-surface-muted/30" :
              observation ? "border-border bg-muted/30" : showGreen ? "border-success bg-success/10" : "border-destructive bg-destructive/10"
            }`}
          >
            {!ctnResult && !legacyResult ? (
              <p className="text-sm text-muted-foreground">Awaiting scan…</p>
            ) : observation ? (
              <div>
                <ScanLine size={48} className="mx-auto mb-2" />
                <p className="text-xl font-semibold">{confirmedObservation
                  ? "Order barcode observation recorded by Core. No Gate clearance granted."
                  : "Order barcode observation only. No Gate clearance granted."}</p>
              </div>
            ) : showGreen ? (
              <div className="text-success">
                <ShieldCheck size={64} className="mx-auto mb-2" />
                <p className="text-3xl font-bold tracking-wide">
                  {ctnResult?.userMessage || `GREEN — ${legacyResult?.title}`}
                </p>
                {legacyResult?.ref && <p className="mt-1 text-sm">Carton {legacyResult.ref} marked dispatched.</p>}
              </div>
            ) : (
              <div className="text-destructive">
                <ShieldAlert size={64} className="mx-auto mb-2" />
                <p className="text-3xl font-bold tracking-wide">
                  {ctnResult?.userMessage || `RED — ${legacyResult?.title}`}
                </p>
                {legacyResult?.reason && <p className="mt-1 text-sm">{legacyResult.reason}</p>}
              </div>
            )}
          </div>

          <CentralPayloadPreview
            title="Central dispatch_gate payload"
            payload={ctnResult?.payload ?? null}
            idempotencyKey={ctnResult?.idempotencyKey}
            readyForCentral={!!ctnResult?.readyForCentral}
            userMessage={ctnResult?.userMessage}
            syncStatus={syncStatus}
            canSubmit={canSubmitCentral}
            submitDisabledReason={
              !canSubmitCentral ? "Dispatch or security role required (JWT ols_roles)" : undefined
            }
            onSubmitToCentral={handleSubmitCentral}
            onRetry={handleRetryCentral}
            submitting={submitting}
            centralReference={submitResult?.centralReference}
            submittedAt={submitResult?.submittedAt}
            failureReason={submitResult?.failureReason}
          />
        </div>

        <div className="ols-card p-5">
          <h3 className="mb-3 text-sm font-semibold">Last 10 scans</h3>
          {history.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : (
            <ul className="space-y-1.5">
              {history.map(h => (
                <li key={h.id} className={`flex items-center justify-between rounded-lg border px-2.5 py-2 text-xs ${h.result === "green" ? "border-success/40 bg-success/5" : "border-destructive/40 bg-destructive/5"}`}>
                  <span className="font-mono">{(h.qr_ref || "").slice(0, 20)}</span>
                  <span className="font-semibold uppercase">{h.result}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function fastScanCooldown(): number {
  if (typeof window === "undefined") return 0;
  return window.matchMedia("(max-width: 640px)").matches ? 150 : 0;
}
