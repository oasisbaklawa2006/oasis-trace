import { staffMessage } from "@/lib/staffMessage";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { listTable } from "@/lib/data";
import { productionNum } from "@/lib/numbering";
import { Tag, Printer } from "lucide-react";
import { toast } from "sonner";
import { LabelPreview } from "@/components/LabelPreview";
import { StatusPill } from "@/components/StatusPill";
import { ReprintModal } from "@/components/ReprintModal";
import type { Carton, FinancePi, FinancePiCarton, ShippingLabelRow } from "@/lib/types";
import { executeGovernedPrint, NO_PHYSICAL_PRINT_NOTE } from "@/lib/governedPrint";
import { executeAtomicGovernedReprint } from "@/lib/atomicGovernedReprint";
import { loadCompanyIdentity, useCompanyIdentity } from "@/lib/companyIdentity";
import { buildShippingLabelPayload, shippingCompanyLines } from "@/lib/labelPayloads";
import { traceMutations } from "@/lib/traceMutations";
import { useOlsSession } from "@/hooks/useOlsSession";
import { supabaseConfigured } from "@/lib/supabase";

export default function ShippingLabel() {
  const companyPreview = useCompanyIdentity();
  const [cartons, setCartons] = useState<Carton[]>([]);
  const [pis, setPis] = useState<FinancePi[]>([]);
  const [piCartons, setPiCartons] = useState<FinancePiCarton[]>([]);
  const [labels, setLabels] = useState<ShippingLabelRow[]>([]);
  const [reprint, setReprint] = useState<ShippingLabelRow | null>(null);
  const [labelError, setLabelError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { session } = useOlsSession();

  useEffect(() => { void reload(); }, []);
  async function reload() {
    setCartons(await listTable<Carton>("ols_cartons"));
    setPis(await listTable<FinancePi>("ols_finance_pi"));
    setPiCartons(await listTable<FinancePiCarton>("ols_finance_pi_cartons"));
    setLabels(await listTable<ShippingLabelRow>("ols_shipping_labels", { order: "created_at" }));
  }

  const eligible = cartons.filter(c => c.status === "invoiced");

  async function generate(carton: Carton) {
    try {
      setLabelError(null);
      setIsSubmitting(true);
      const actorId = session?.user?.id;
      const actorName = session?.user?.email ?? actorId;
      if (supabaseConfigured && !actorId) {
        throw new Error("Authenticated shipping-label actor is required in live mode");
      }
      const memberPiIds = new Set(piCartons.filter(pc => pc.carton_id === carton.id).map(pc => pc.pi_id));
      const matchingClearedPis = pis.filter(p => memberPiIds.has(p.id) && p.status === "cleared");
      if (matchingClearedPis.length !== 1) {
        throw new Error(
          matchingClearedPis.length === 0
            ? "A cleared Finance PI containing this carton is required before generating a shipping label."
            : "Carton is ambiguously linked to multiple cleared Finance PIs — cannot determine the correct invoice.",
        );
      }
      const pi = matchingClearedPis[0];
      const shippingNo = await productionNum.shipping();
      const company = await loadCompanyIdentity();
      const lbl = await traceMutations.createShippingLabel({
        shipping_no: shippingNo,
        carton_id: carton.id,
        pi_id: pi.id,
        consignor: company.legalName,
        consignee: carton.customer_name,
        address: "—",
        invoice_ref: pi.invoice_ref,
        qr_ref: productionNum.qrRef(shippingNo),
        status: "generated",
      }, `shipping-label:${carton.id}`);

      const printResult = await executeGovernedPrint({
        surface: "shipping",
        refId: lbl.id,
        barcodeIdentity: lbl.shipping_no,
        qrIdentity: lbl.qr_ref,
        payload: buildShippingLabelPayload({
          consignee: carton.customer_name,
          invoiceRef: pi.invoice_ref,
          shippingNo: lbl.shipping_no,
          qrRef: lbl.qr_ref,
          company,
        }),
        actorId,
        actorName,
      });
      if (printResult.ok === false) throw new Error(printResult.message);

      toast.success(`Shipping label ${lbl.shipping_no} — command generated`, { description: NO_PHYSICAL_PRINT_NOTE });
      await reload();
    } catch (err: unknown) {
      const msg = staffMessage(err, "Failed to generate shipping label");
      setLabelError(msg);
      toast.error(msg, { duration: Infinity });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div>
      <PageHeader eyebrow="Dispatch" title="Shipping Label Printing" description="Generated only after finance clearance. QR carries an opaque reference — never invoice or payment data." />

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="ols-card p-5">
          <h2 className="mb-3 text-sm font-semibold">Cartons awaiting shipping label</h2>
          {labelError && (
            <div className="mb-3 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
              <strong>Label error:</strong> {labelError}
            </div>
          )}
          {eligible.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">All invoiced cartons have shipping labels.</p>
          ) : (
            <ul className="space-y-2">
              {eligible.map(c => (
                <li key={c.id} className="flex items-center justify-between rounded-xl border bg-surface px-3 py-2.5">
                  <div>
                    <p className="font-mono text-xs">{c.carton_no}</p>
                    <p className="text-xs text-muted-foreground">{c.order_ref} · {c.customer_name}</p>
                  </div>
                  <Button size="sm" onClick={() => { void generate(c); }} disabled={isSubmitting} className="bg-gradient-primary text-primary-foreground"><Tag size={14} className="mr-1" /> Generate</Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="ols-card p-5">
          <h2 className="mb-3 text-sm font-semibold">Recent shipping labels · 100 × 150 mm</h2>
          {labels.length === 0 ? <p className="text-sm text-muted-foreground">None yet.</p> :
            <ul className="space-y-4">
              {labels.slice(0, 4).map(l => (
                <div key={l.id} className="rounded-xl border bg-surface p-3">
                  <div className="flex items-start gap-3">
                    <LabelPreview
                      widthMm={100} heightMm={150}
                      eyebrow="Shipping · 100 × 150 mm"
                      title={l.consignee}
                      lines={[
                        `Invoice ${l.invoice_ref || "—"}`,
                        l.shipping_no,
                        ...shippingCompanyLines(companyPreview),
                      ]}
                      barcode={l.shipping_no}
                      qr={l.qr_ref}
                      scale={0.45}
                      className="mx-0 w-1/2 shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="font-mono text-sm font-semibold">{l.shipping_no}</p>
                      <p className="text-xs text-muted-foreground">To {l.consignee}</p>
                      <p className="text-xs text-muted-foreground">Invoice {l.invoice_ref || "—"}</p>
                      <div className="mt-2 flex items-center justify-between">
                        <StatusPill status={l.status} />
                        <Button size="sm" variant="ghost" onClick={() => setReprint(l)}>
                          <Printer size={14} className="mr-1" /> Reprint
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </ul>}
        </section>
      </div>

      {reprint && (
        <ReprintModal
          open={!!reprint}
          onOpenChange={(o) => !o && setReprint(null)}
          refType="shipping"
          refId={reprint.id}
          refLabel={reprint.shipping_no}
          onConfirmed={async ({ reason, watermark, reprintCount, requestId, actorId, actorName }) => {
            const result = await executeAtomicGovernedReprint({
              surface: "shipping",
              refId: reprint.id,
              barcodeIdentity: reprint.shipping_no,
              qrIdentity: reprint.qr_ref,
              payload: buildShippingLabelPayload({
                consignee: reprint.consignee,
                invoiceRef: reprint.invoice_ref,
                shippingNo: reprint.shipping_no,
                qrRef: reprint.qr_ref,
                company: await loadCompanyIdentity(),
              }),
              reprintReason: reason,
              reprintCount,
              reprintRequestId: requestId,
              watermark,
              actorId,
              actorName,
            });
            if (result.ok === false) throw new Error(result.message);
            await reload();
          }}
        />
      )}
    </div>
  );
}
