// Pure label-payload builders for the three corrected print flows
// (Production, Cartonization, ShippingLabel) — extracted so the exact data
// that becomes the physical label content (and therefore what
// generateLabelCommand/generateTSPL turns into bytes) can be tested without
// rendering the page or mocking Supabase.
import type { LabelPayload } from "@/lib/printerCommands";
import { DEFAULT_COMPANY_IDENTITY, type CompanyIdentity } from "@/lib/companyIdentity";

/** Maker's name, address and licence. Kept short: a 75 mm label fits about 46 characters a line. */
export function makerLines(c: CompanyIdentity): string[] {
  return [c.legalName, ...c.addressLines, `FSSAI ${c.fssai}`];
}

export function cartonCompanyLines(c: CompanyIdentity): string[] {
  return [...makerLines(c), `Care ${c.carePhone}`];
}

export function shippingCompanyLines(c: CompanyIdentity): string[] {
  return ["From:", ...makerLines(c), `GSTIN ${c.gstin}`, `Care ${c.carePhone}`, c.careHours];
}

export function buildProductionLabelPayload(opts: {
  productName?: string;
  sku?: string;
  batchNo: string;
  mfgDate: string;
  shelfLifeDays: string | number;
  netWeight: string | number;
  grossWeight: string | number;
  labelNo: string;
  company?: CompanyIdentity;
}): LabelPayload {
  return {
    widthMm: 75, heightMm: 50,
    title: opts.productName || "Production Label",
    lines: [
      `SKU ${opts.sku || "—"}  Batch ${opts.batchNo}`,
      `MFG ${opts.mfgDate}  Shelf ${opts.shelfLifeDays}d`,
      `Net ${opts.netWeight || "—"} kg  Gross ${opts.grossWeight || opts.netWeight || "—"} kg`,
      ...makerLines(opts.company ?? DEFAULT_COMPANY_IDENTITY),
    ],
    barcode: opts.labelNo,
  };
}

export function buildCartonLabelPayload(opts: {
  customerName?: string;
  orderRef?: string;
  cartonIndex?: number | string;
  itemCount: number;
  netWeightKg: number;
  barcode: string;
  company?: CompanyIdentity;
}): LabelPayload {
  const company = opts.company ?? DEFAULT_COMPANY_IDENTITY;
  return {
    widthMm: 100, heightMm: 75,
    title: opts.customerName || "Customer",
    lines: [
      `Order ${opts.orderRef || "—"}`,
      `Carton ${opts.cartonIndex ?? "—"} · Items ${opts.itemCount}`,
      `Net ${opts.netWeightKg.toFixed(2)} kg`,
      ...cartonCompanyLines(company),
    ],
    barcode: opts.barcode,
  };
}

export function buildShippingLabelPayload(opts: {
  consignee?: string;
  invoiceRef?: string;
  shippingNo: string;
  qrRef: string;
  company?: CompanyIdentity;
}): LabelPayload {
  const company = opts.company ?? DEFAULT_COMPANY_IDENTITY;
  return {
    widthMm: 100, heightMm: 150,
    title: opts.consignee || "Customer",
    lines: [
      `Invoice ${opts.invoiceRef || "—"}`,
      opts.shippingNo,
      ...shippingCompanyLines(company),
    ],
    barcode: opts.shippingNo,
    qr: opts.qrRef,
  };
}
