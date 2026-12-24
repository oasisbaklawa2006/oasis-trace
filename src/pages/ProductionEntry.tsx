import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { listTable } from "@/lib/data";
import { createProductionThenPrint } from "@/lib/productionSavePrintFlow";
import { LabelPreview } from "@/components/LabelPreview";
import { Printer, Save } from "lucide-react";
import { toast } from "sonner";
import { StatusPill } from "@/components/StatusPill";
import { useNavigate } from "react-router-dom";
import type { Department, ProductCache, ProductionLabel } from "@/lib/types";
import { errorMessage } from "@/lib/utils";
import { executeGovernedPrintBatch, NO_PHYSICAL_PRINT_NOTE } from "@/lib/governedPrint";
import { calendarDateInTimeZone, computeBestBefore, TRACE_OPERATIONS_TIME_ZONE } from "@/lib/dateMath";
import { useOlsSession } from "@/hooks/useOlsSession";
import { supabaseConfigured } from "@/lib/supabase";
import {
  clearFormIntentKey,
  getOrCreateFormIntentKey,
  productionIntentScope,
} from "@/lib/formIntentIdempotency";
import {
  clearProductionPendingPrint,
  loadProductionPendingPrint,
  saveProductionPendingPrint,
} from "@/lib/productionPendingPrint";

type PendingPrintRequest = Parameters<typeof executeGovernedPrintBatch>[0][number];
type SubmitIssue = { kind: "save" | "command"; message: string };

const initialMfgDate = () => calendarDateInTimeZone(TRACE_OPERATIONS_TIME_ZONE);

function createInitialForm() {
  return {
    department_id: "",
    product_id: "",
    net_weight: "",
    gross_weight: "",
    tray_count: "1",
    mfg_date: initialMfgDate(),
    shift: "A",
    shelf_life_days: "90",
    qc_status: "pending",
    operator_name: "",
    remarks: "",
  };
}

export default function ProductionEntry() {
  const nav = useNavigate();
  const { session } = useOlsSession();
  const [departments, setDepartments] = useState<Department[]>([]);
  const [products, setProducts] = useState<ProductCache[]>([]);
  const [recent, setRecent] = useState<ProductionLabel[]>([]);
  const [form, setForm] = useState(createInitialForm);
  const [lastBatch, setLastBatch] = useState<ProductionLabel[]>([]);
  const [lastBatchNo, setLastBatchNo] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitIssue, setSubmitIssue] = useState<SubmitIssue | null>(null);
  const [pendingCommandRetries, setPendingCommandRetries] = useState<PendingPrintRequest[]>([]);

  const intentScope = useMemo(() => productionIntentScope(form), [form]);

  useEffect(() => {
    void (async () => {
      setDepartments(await listTable<Department>("ols_departments"));
      setProducts(await listTable<ProductCache>("ols_products_cache"));
      setRecent(await listTable<ProductionLabel>("ols_production_labels", { order: "created_at", limit: 8 }));
    })();
  }, []);

  useEffect(() => {
    const stored = loadProductionPendingPrint(intentScope);
    if (!stored?.requests.length) return;
    setPendingCommandRetries(stored.requests as unknown as PendingPrintRequest[]);
    setLastBatchNo(stored.batchNo);
    setSubmitIssue({
      kind: "command",
      message: "Batch was saved earlier but label print commands still need a retry after reload.",
    });
  }, [intentScope]);

  const product = useMemo(() => products.find(p => p.id === form.product_id), [products, form.product_id]);

  const update = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }));

  function authenticatedPrintActor() {
    const actorId = session?.user?.id;
    const sessionName = session?.user?.email ?? actorId;
    if (supabaseConfigured && !actorId) {
      throw new Error("Authenticated production actor is required in live mode");
    }
    return {
      actorId: actorId || undefined,
      actorName: supabaseConfigured ? sessionName : (form.operator_name.trim() || sessionName || undefined),
    };
  }

  function persistPendingPrint(
    idempotencyKey: string,
    batchNo: string,
    requests: PendingPrintRequest[],
    message: string,
  ) {
    setPendingCommandRetries(requests);
    saveProductionPendingPrint({
      intentScope,
      idempotencyKey,
      batchNo,
      requests: requests.map(r => ({
        surface: "production_label",
        refId: r.refId,
        barcodeIdentity: r.barcodeIdentity,
        payload: r.payload,
        actorId: r.actorId,
        actorName: r.actorName,
      })),
    });
    setSubmitIssue({ kind: "command", message });
  }

  function clearSuccessfulIntent() {
    clearFormIntentKey("production", intentScope);
    clearProductionPendingPrint();
    setPendingCommandRetries([]);
    setSubmitIssue(null);
  }

  async function retryFailedCommands() {
    if (pendingCommandRetries.length === 0) return;
    setIsSubmitting(true);
    setSubmitIssue(null);
    try {
      const actor = authenticatedPrintActor();
      const retryRequests = pendingCommandRetries.map(request => ({ ...request, ...actor }));
      const governedBatch = await executeGovernedPrintBatch(retryRequests);
      const failures = governedBatch.results
        .map((result, index) => ({ result, request: retryRequests.at(index) }))
        .filter(entry => entry.result.ok === false);

      if (failures.length > 0) {
        const remaining = failures.flatMap(f => f.request ? [f.request] : []);
        const identities = remaining.map(r => r.barcodeIdentity).join(", ");
        const firstFailure = failures.at(0);
        const firstMessage = firstFailure?.result.ok === false ? firstFailure.result.message : "Unknown command failure";
        const message = `${failures.length} print command${failures.length > 1 ? "s" : ""} still failed: ${identities}. ${firstMessage}`;
        const stored = loadProductionPendingPrint(intentScope);
        persistPendingPrint(stored?.idempotencyKey ?? "create-production:retry", lastBatchNo ?? stored?.batchNo ?? "—", remaining, message);
        toast.error("Saved, print failed", { description: message, duration: Infinity });
        return;
      }

      clearSuccessfulIntent();
      toast.success("Failed label commands retried successfully", {
        description: NO_PHYSICAL_PRINT_NOTE,
      });
    } catch (err: unknown) {
      const message = errorMessage(err, "Label print failed again after the batch was saved");
      const stored = loadProductionPendingPrint(intentScope);
      persistPendingPrint(
        stored?.idempotencyKey ?? "create-production:retry",
        lastBatchNo ?? stored?.batchNo ?? "—",
        pendingCommandRetries,
        message,
      );
      toast.error("Saved, print failed", { description: message, duration: Infinity });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function generate() {
    if (pendingCommandRetries.length > 0) {
      toast.error("Use retry for the saved batch — generating again would create a duplicate batch.");
      return;
    }
    if (!form.department_id || !form.product_id || !form.net_weight) {
      toast.error("Department, product and net weight are required");
      return;
    }
    const trayCountRaw = Number(form.tray_count);
    const netWeightRaw = Number(form.net_weight);
    const grossWeightRaw = form.gross_weight ? Number(form.gross_weight) : netWeightRaw;
    const shelfLifeRaw = Number(form.shelf_life_days || 0);
    if (!Number.isInteger(trayCountRaw) || trayCountRaw < 1 || trayCountRaw > 500) {
      toast.error("Tray / box count must be a whole number between 1 and 500");
      return;
    }
    if (!Number.isFinite(netWeightRaw) || netWeightRaw <= 0) {
      toast.error("Net weight must be a positive number");
      return;
    }
    if (!Number.isFinite(grossWeightRaw) || grossWeightRaw <= 0) {
      toast.error("Gross weight must be a positive number");
      return;
    }
    if (!Number.isFinite(shelfLifeRaw) || shelfLifeRaw < 0) {
      toast.error("Shelf life must be a non-negative number");
      return;
    }
    setIsSubmitting(true);
    setSubmitIssue(null);
    const idempotencyKey = getOrCreateFormIntentKey("production", intentScope, "create-production");
    try {
      const actor = authenticatedPrintActor();
      const batchInput = {
        product_id: form.product_id,
        department_id: form.department_id,
        shift: form.shift,
        mfg_date: form.mfg_date,
        shelf_life_days: shelfLifeRaw,
        qc_status: form.qc_status,
        remarks: form.remarks,
      };
      const trayCount = trayCountRaw;
      const bestBefore = computeBestBefore(form.mfg_date, shelfLifeRaw);
      const labelInputs = Array.from({ length: trayCount }, (_, i) => ({
        product_id: form.product_id,
        department_id: form.department_id,
        tray_serial: `T-${i + 1}`,
        net_weight: netWeightRaw,
        gross_weight: grossWeightRaw,
        mfg_date: form.mfg_date,
        best_before: bestBefore,
        qc_status: form.qc_status,
        operator_name: supabaseConfigured ? (actor.actorName ?? "") : form.operator_name,
        status: "active",
        metadata: {
          product_name: product?.name,
          sku: product?.sku,
          department: departments.find(d => d.id === form.department_id)?.name,
        },
      }));

      const outcome = await createProductionThenPrint({
        batchInput,
        labelInputs,
        idempotencyKey,
        printContext: {
          mfgDate: form.mfg_date,
          shelfLifeDays: form.shelf_life_days,
          netWeight: form.net_weight,
          grossWeight: form.gross_weight,
          productName: product?.name,
          sku: product?.sku,
          actorId: actor.actorId,
          actorName: actor.actorName,
        },
      });

      if (outcome.status === "save_failed") {
        setSubmitIssue({ kind: "save", message: outcome.message });
        toast.error(outcome.message, { duration: Infinity });
        return;
      }

      setLastBatch(outcome.labels);
      setLastBatchNo(outcome.batchNo);
      setRecent(await listTable<ProductionLabel>("ols_production_labels", { order: "created_at", limit: 8 }));

      if (outcome.status === "print_failed") {
        persistPendingPrint(outcome.idempotencyKey, outcome.batchNo, outcome.pendingRequests, outcome.message);
        toast.error("Saved, print failed", { description: outcome.message, duration: Infinity });
        return;
      }

      clearSuccessfulIntent();
      toast.success(`Generated ${outcome.labels.length} label command${outcome.labels.length > 1 ? "s" : ""}`, {
        description: `${NO_PHYSICAL_PRINT_NOTE} Stock inward created automatically.`,
      });
      setForm(createInitialForm());
    } catch (err: unknown) {
      const msg = errorMessage(err, "Failed to save production labels");
      setSubmitIssue({ kind: "save", message: msg });
      toast.error(msg, { duration: Infinity });
    } finally {
      setIsSubmitting(false);
    }
  }

  const previewBatchNo = lastBatch[0]?.batch_no ?? lastBatchNo ?? "assigned on save";

  return (
    <div>
      <PageHeader
        eyebrow="Production"
        title="Production Entry & Origin Label"
        description="Every tray gets a unique production label — the root of all traceability. Batch numbers are assigned by Core when the batch is saved."
        actions={<Button variant="ghost" onClick={() => nav("/cartons")}>Go to Cartonization →</Button>}
      />

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="ols-card p-5 lg:col-span-3">
          <h3 className="mb-4 text-sm font-semibold">Batch details</h3>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Department">
              <Select value={form.department_id} onValueChange={v => update("department_id", v)}>
                <SelectTrigger><SelectValue placeholder="Select department" /></SelectTrigger>
                <SelectContent>{departments.map(d => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Product / SKU">
              <Select value={form.product_id} onValueChange={v => {
                const p = products.find(x => x.id === v);
                setForm(f => ({ ...f, product_id: v, net_weight: String(p?.default_net_weight ?? f.net_weight), gross_weight: String(p?.default_gross_weight ?? f.gross_weight), shelf_life_days: String(p?.shelf_life_days ?? f.shelf_life_days) }));
              }}>
                <SelectTrigger><SelectValue placeholder="Select product" /></SelectTrigger>
                <SelectContent>{products.map(p => <SelectItem key={p.id} value={p.id}>{p.name} — {p.sku}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Tray / box count"><Input type="number" min={1} value={form.tray_count} onChange={e => update("tray_count", e.target.value)} /></Field>
            <Field label="Net weight (kg)"><Input type="number" step="0.01" value={form.net_weight} onChange={e => update("net_weight", e.target.value)} /></Field>
            <Field label="Gross weight (kg)"><Input type="number" step="0.01" value={form.gross_weight} onChange={e => update("gross_weight", e.target.value)} /></Field>
            <Field label="Manufacturing date"><Input type="date" value={form.mfg_date} onChange={e => update("mfg_date", e.target.value)} /></Field>
            <Field label="Shelf life (days)"><Input type="number" value={form.shelf_life_days} onChange={e => update("shelf_life_days", e.target.value)} /></Field>
            <Field label="Shift">
              <Select value={form.shift} onValueChange={v => update("shift", v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="A">Shift A</SelectItem><SelectItem value="B">Shift B</SelectItem><SelectItem value="C">Shift C</SelectItem></SelectContent>
              </Select>
            </Field>
            <Field label="QC status">
              <Select value={form.qc_status} onValueChange={v => update("qc_status", v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="pending">Pending</SelectItem><SelectItem value="passed">Passed</SelectItem><SelectItem value="hold">Hold</SelectItem></SelectContent>
              </Select>
            </Field>
            <Field label="Operator name" className="md:col-span-2"><Input value={form.operator_name} onChange={e => update("operator_name", e.target.value)} placeholder="e.g. Ali Hassan" /></Field>
            <Field label="Remarks" className="md:col-span-2"><Textarea rows={2} value={form.remarks} onChange={e => update("remarks", e.target.value)} /></Field>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button
              onClick={() => {
                void (pendingCommandRetries.length > 0 ? retryFailedCommands() : generate());
              }}
              disabled={isSubmitting}
              className="bg-gradient-primary text-primary-foreground shadow-elevated"
            >
              <Save size={16} className="mr-1.5" />
              {pendingCommandRetries.length > 0
                ? `Retry ${pendingCommandRetries.length} print command${pendingCommandRetries.length > 1 ? "s" : ""}`
                : "Generate Label Commands"}
            </Button>
          </div>
          {submitIssue && (
            <div className="mt-3 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
              <strong>{submitIssue.kind === "save" ? "Save failed:" : "Saved, print failed:"}</strong> {submitIssue.message}
            </div>
          )}
        </div>

        <div className="ols-card p-5 lg:col-span-2">
          <h3 className="mb-3 text-sm font-semibold">Live label preview · 75 × 50 mm</h3>
          <div className="flex justify-center py-3">
            <LabelPreview
              widthMm={75} heightMm={50}
              eyebrow="Production · 75 × 50 mm"
              title={product?.name || "Cashew Pyramid Baklawa"}
              lines={[
                `SKU ${product?.sku || "CPB-5000"}  Batch ${previewBatchNo}`,
                `MFG ${form.mfg_date}  Shelf ${form.shelf_life_days}d`,
                `Net ${form.net_weight || "—"} kg  Gross ${form.gross_weight || "—"} kg`,
              ]}
              barcode={lastBatch[0]?.label_no || "PL-PREVIEW-0001"}
            />
          </div>

          {lastBatch.length > 0 && (
            <div className="mt-5">
              <p className="ols-section-title mb-2">Last batch — commands generated</p>
              <ul className="space-y-1.5">
                {lastBatch.map(l => (
                  <li key={l.id} className="flex items-center justify-between rounded-lg bg-secondary px-3 py-2 text-xs">
                    <span className="font-mono">{l.label_no}</span>
                    <span className="text-muted-foreground">{l.tray_serial}</span>
                    <Printer size={12} className="text-muted-foreground" />
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[10px] text-muted-foreground">{NO_PHYSICAL_PRINT_NOTE}</p>
            </div>
          )}
        </div>
      </div>

      <section className="mt-8 ols-card p-5">
        <h3 className="mb-3 text-sm font-semibold">Recent production labels</h3>
        {recent.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Nothing yet. Create your first batch above.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wider text-muted-foreground">
                <tr><th className="px-3 py-2">Label #</th><th className="px-3 py-2">Product</th><th className="px-3 py-2">Tray</th><th className="px-3 py-2">Net</th><th className="px-3 py-2">QC</th><th className="px-3 py-2">Status</th></tr>
              </thead>
              <tbody>
                {recent.map(r => (
                  <tr key={r.id} className="border-t">
                    <td className="px-3 py-2 font-mono text-xs">{r.label_no}</td>
                    <td className="px-3 py-2">{r.metadata?.product_name || "—"}</td>
                    <td className="px-3 py-2 text-muted-foreground">{r.tray_serial}</td>
                    <td className="px-3 py-2">{r.net_weight} kg</td>
                    <td className="px-3 py-2"><StatusPill status={r.qc_status} /></td>
                    <td className="px-3 py-2"><StatusPill status={r.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <Label className="mb-1.5 block text-xs font-medium text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}