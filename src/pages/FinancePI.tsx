import { staffMessage } from "@/lib/staffMessage";
import EmptyText from "@/components/EmptyText";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { listTable } from "@/lib/data";
import { productionNum } from "@/lib/numbering";
import { ScanBarcode, BadgeCheck, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { StatusPill } from "@/components/StatusPill";
import type { Carton, CartonContent, DplCarton, FinancePi, FinancePiCarton, ProductionLabel } from "@/lib/types";
import { rollupBySku } from "@/lib/piRollup";
import { validateCartonForPi } from "@/lib/dplMembership";
import { validatePackedCartonForDownstream } from "@/lib/packingContract";
import { traceMutations } from "@/lib/traceMutations";

export default function FinancePI() {
  const [cartons, setCartons] = useState<Carton[]>([]);
  const [contents, setContents] = useState<CartonContent[]>([]);
  const [labels, setLabels] = useState<ProductionLabel[]>([]);
  const [pis, setPis] = useState<FinancePi[]>([]);
  const [piCartons, setPiCartons] = useState<FinancePiCarton[]>([]);
  const [dplCartons, setDplCartons] = useState<DplCarton[]>([]);
  const [scan, setScan] = useState("");
  const [active, setActive] = useState<FinancePi | null>(null);
  const [invoiceRef, setInvoiceRef] = useState("");
  const [piError, setPiError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => { reload(); }, []);
  async function reload() {
    setCartons(await listTable<Carton>("ols_cartons"));
    setContents(await listTable<CartonContent>("ols_carton_contents"));
    setLabels(await listTable<ProductionLabel>("ols_production_labels"));
    setPis(await listTable<FinancePi>("ols_finance_pi", { order: "created_at" }));
    setPiCartons(await listTable<FinancePiCarton>("ols_finance_pi_cartons"));
    // Real FK source for PI -> DPL linkage (see scanCarton): a carton's DPL
    // membership, not the order_ref heuristic.
    setDplCartons(await listTable<DplCarton>("ols_dpl_cartons"));
  }

  async function scanCarton() {
    try {
      setPiError(null);
      const code = scan.trim();
      if (!code) return;
      const c = cartons.find(x => x.carton_no === code);
      const packedCheck = validatePackedCartonForDownstream(c);
      if (!packedCheck.ok || !c) { toast.error(packedCheck.message || "Carton not found"); setScan(""); return; }

      // ols_dpl_cartons is the authoritative DPL membership — a carton must
      // genuinely be linked to a DPL to enter a Finance PI (fail closed),
      // and once this PI is committed to a DPL (from its first carton) every
      // later carton must belong to that same DPL. Never inferred from
      // order_ref — see dplMembership.ts.
      const membership = validateCartonForPi(c.id, active, dplCartons);
      if (!membership.ok) { toast.error(membership.reason || "Carton rejected"); setScan(""); return; }

      const piNo = active?.pi_no ?? await productionNum.pi();
      const result = await traceMutations.addCartonToPi(
        c.id, active?.id ?? null, piNo, `pi-carton:${active?.id ?? piNo}:${c.id}`,
      );
      const pi = result.pi;
      if (!active) { setActive(pi); setPis(prev => [pi, ...prev]); }
      const dup = piCartons.find(p => p.pi_id === pi.id && p.carton_id === c.id);
      if (dup) { toast.error("Carton already on this PI"); setScan(""); return; }
      const link: FinancePiCarton = { id: result.link_id, pi_id: pi.id, carton_id: c.id };
      setPiCartons(prev => [...prev, link]);
      setCartons(prev => prev.map(x => x.id === c.id ? { ...x, status: "finance_received" } : x));
      setScan("");
      toast.success(`Carton ${c.carton_no} added to PI ${pi.pi_no}`);
      await reload();
    } catch (err: unknown) {
      const msg = staffMessage(err, "Failed to add carton to PI");
      setPiError(msg);
      toast.error(msg, { duration: Infinity });
    }
  }

  async function clearPI() {
    try {
      setPiError(null);
      if (!active) return;
      if (!invoiceRef) { toast.error("Enter invoice reference"); return; }
      setIsSubmitting(true);
      const linked = piCartons.filter(p => p.pi_id === active.id).map(p => p.carton_id);
      const rollup = rollupBySku(linked.filter((id): id is string => !!id), contents, labels);
      await traceMutations.clearPi(active.id, invoiceRef, rollup.map(v => ({
        sku: v.sku, product_name: v.name, quantity: v.qty, net_weight: v.net, gross_weight: v.gross,
      })), `clear-pi:${active.id}`);
      toast.success("PI cleared — shipping labels can now be generated");
      setActive(null); setInvoiceRef("");
      await reload();
    } catch (err: unknown) {
      const msg = staffMessage(err, "Failed to clear PI");
      setPiError(msg);
      toast.error(msg, { duration: Infinity });
    } finally {
      setIsSubmitting(false);
    }
  }

  const linkedCartons = active ? cartons.filter(c => piCartons.some(pc => pc.pi_id === active.id && pc.carton_id === c.id)) : [];

  // SKU-wise summary for customer-facing (same rollup as clearPI's write path)
  const customerSku = rollupBySku(linkedCartons.map(c => c.id), contents, labels);

  return (
    <div>
      <PageHeader
        eyebrow="Finance"
        title="Finance PI Bridge"
        description="Scan carton barcodes to assemble a Proforma Invoice. Internal view stays carton-wise; customer view is automatically simplified SKU-wise."
      />

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="ols-card p-5 lg:col-span-2">
          <h2 className="mb-3 text-sm font-semibold">Scan carton</h2>
          <div className="flex gap-2">
            <Input
              value={scan} onChange={e => setScan(e.target.value)}
              onKeyDown={e => e.key === "Enter" && scanCarton()}
              placeholder="Scan carton barcode…" aria-label="Carton barcode input" className="font-mono" autoFocus
            />
            <Button aria-label="Add carton" onClick={scanCarton} disabled={isSubmitting}><ScanBarcode size={16} /></Button>
          </div>
          {piError && (
            <div className="mt-3 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
              <strong>PI error:</strong> {piError}
            </div>
          )}
          {active && (
            <div className="mt-4 rounded-xl border bg-surface p-3">
              <p className="ols-section-title">Active PI</p>
              <p className="font-mono text-base font-semibold">{active.pi_no}</p>
              <p className="text-xs text-muted-foreground">{active.order_ref} · {active.customer_name}</p>
              <p className="mt-2 text-xs">{linkedCartons.length} carton(s) attached</p>
              <div className="mt-3 space-y-2">
                <Label className="text-xs">Invoice reference</Label>
                <Input aria-label="Invoice number" value={invoiceRef} onChange={e => setInvoiceRef(e.target.value)} placeholder="INV-2026-…" />
                <Button onClick={clearPI} disabled={isSubmitting} className="w-full bg-gradient-gold text-accent-foreground shadow-gold">
                  <BadgeCheck size={16} className="mr-1.5" /> Mark Cleared
                </Button>
              </div>
            </div>
          )}

          <div className="mt-5">
            <p className="ols-section-title mb-2">Recent PIs</p>
            {pis.length === 0 ? <EmptyText className="text-xs text-muted-foreground">No PIs yet.</EmptyText> :
              <ul className="space-y-1.5">
                {pis.map(p => (
                  <li key={p.id} className="flex items-center justify-between rounded-lg border bg-surface px-3 py-2 text-xs">
                    <span className="font-mono">{p.pi_no}</span>
                    <span className="text-muted-foreground">{p.customer_name}</span>
                    <StatusPill status={p.status} />
                  </li>
                ))}
              </ul>}
          </div>
        </div>

        <div className="ols-card p-5 lg:col-span-3">
          {!active ? (
            <p className="py-10 text-center text-sm text-muted-foreground">Scan a carton to start a new PI.</p>
          ) : (
            <Tabs defaultValue="internal">
              <TabsList>
                <TabsTrigger value="internal">Internal · carton-wise</TabsTrigger>
                <TabsTrigger value="customer">Customer · SKU-wise</TabsTrigger>
              </TabsList>
              <TabsContent value="internal" className="mt-4">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs uppercase tracking-wider text-muted-foreground">
                    <tr><th className="px-2 py-2">Carton</th><th className="px-2 py-2">Items</th><th className="px-2 py-2 text-right">Net</th><th className="px-2 py-2 text-right">Gross</th></tr>
                  </thead>
                  <tbody>
                    {linkedCartons.map(c => (
                      <tr key={c.id} className="border-t">
                        <td className="px-2 py-2 font-mono text-xs">{c.carton_no}</td>
                        <td className="px-2 py-2">{contents.filter(x => x.carton_id === c.id).length}</td>
                        <td className="px-2 py-2 text-right">{(c.net_weight || 0).toFixed(2)} kg</td>
                        <td className="px-2 py-2 text-right">{(c.gross_weight || 0).toFixed(2)} kg</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TabsContent>
              <TabsContent value="customer" className="mt-4">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs uppercase tracking-wider text-muted-foreground">
                    <tr><th className="px-2 py-2">SKU</th><th className="px-2 py-2">Product</th><th className="px-2 py-2 text-right">Qty</th><th className="px-2 py-2 text-right">Net kg</th></tr>
                  </thead>
                  <tbody>
                    {customerSku.map(v => (
                      <tr key={v.sku} className="border-t">
                        <td className="px-2 py-2 font-mono text-xs">{v.sku}</td>
                        <td className="px-2 py-2">{v.name}</td>
                        <td className="px-2 py-2 text-right">{v.qty}</td>
                        <td className="px-2 py-2 text-right">{v.net.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-3 flex items-start gap-1.5 text-xs text-warning-foreground/80">
                  <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                  Cannot compare against original order quantities — Trace does not own or read per-SKU
                  order line items (only order/customer identity is cached here; Sales Order line data is
                  Central's domain). This comparison would require a genuine backend data contract from
                  Central, which does not exist yet.
                </p>
              </TabsContent>
            </Tabs>
          )}
        </div>
      </div>
    </div>
  );
}
