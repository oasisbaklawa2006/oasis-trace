/**
 * Scan flow orchestration — CTN-SO verification, Central payload build,
 * idempotency guard, local scan history, ready_to_submit status.
 */
import { insertRow, isDuplicateError } from "@/lib/data";
import { supabaseConfigured } from "@/lib/supabase";
import { validateBarcodeIdentity } from "@/lib/barcodeIdentity";
import {
  buildCartonIdentityScanPayload,
  buildDispatchGateScanPayload,
  generateCartonOrderBarcode,
  getScanUserMessage,
  parseCartonOrderBarcode,
  scanIdempotencyKey,
  verifyCartonBarcodeMatch,
  type CentralCartonIdentityScanPayload,
  type CentralDispatchGateScanPayload,
  type ScanMessageCode,
} from "@/lib/scanContract";
import {
  finalizeCentralScanHandoff,
  resolveCentralOrderId,
  stampContractVersion,
  type CentralOrderRef,
} from "@/lib/centralTraceContract";

export type OrderRef = CentralOrderRef;

// ---------- Legacy (shipping-QR) gate decision ----------
// Pure green/red decision logic for the legacy gate flow, extracted from
// GateScan.tsx so the safety-critical decision chain (what makes a carton
// ALLOWED vs REJECTED/HOLD/DUPLICATE at the exit gate) can be tested without
// rendering React or mocking the data layer's side effects.

export interface LegacyGateResult { kind: "green" | "red"; title: string; reason?: string; ref?: string; }

export interface LegacyGateEntities {
  shippingLabels: Array<{ id: string; qr_ref?: string; shipping_no: string; carton_id?: string; pi_id?: string; status?: string }>;
  cartons: Array<{ id: string; carton_no: string; status?: string }>;
  pis: Array<{ id: string; status?: string; invoice_ref?: string }>;
}

export interface LegacyGateDecision {
  result: LegacyGateResult;
  label?: LegacyGateEntities["shippingLabels"][number];
  carton?: LegacyGateEntities["cartons"][number];
}

/**
 * Decide whether a scanned shipping QR / shipping number should be allowed
 * through the gate. Pure — callers are responsible for persisting the
 * result (gate_scans, cartons/shipping_labels status updates, audit log).
 */
export function resolveLegacyGateDecision(ref: string, entities: LegacyGateEntities): LegacyGateDecision {
  const lbl = entities.shippingLabels.find(l => l.qr_ref === ref || l.shipping_no === ref);
  if (!lbl) {
    return { result: { kind: "red", title: "REJECTED", reason: "Invalid reference / shipping label not found", ref } };
  }

  const ctn = entities.cartons.find(c => c.id === lbl.carton_id);
  const pi = entities.pis.find(p => p.id === lbl.pi_id);

  if (!ctn) return { result: { kind: "red", title: "REJECTED", reason: "Carton missing" }, label: lbl };
  if (ctn.status === "cancelled" || ctn.status === "held") {
    return { result: { kind: "red", title: "HOLD", reason: `Carton status is ${ctn.status}` }, label: lbl, carton: ctn };
  }
  if (ctn.status === "dispatched") {
    return { result: { kind: "red", title: "DUPLICATE", reason: "Carton already dispatched" }, label: lbl, carton: ctn };
  }
  if (!pi || pi.status !== "cleared") {
    return { result: { kind: "red", title: "HOLD", reason: "PI not cleared" }, label: lbl, carton: ctn };
  }
  if (!pi.invoice_ref) {
    return { result: { kind: "red", title: "HOLD", reason: "Invoice missing" }, label: lbl, carton: ctn };
  }
  if (lbl.status === "dispatched") {
    return { result: { kind: "red", title: "DUPLICATE", reason: "Shipping label already dispatched" }, label: lbl, carton: ctn };
  }
  return { result: { kind: "green", title: "ALLOWED", ref: ctn.carton_no }, label: lbl, carton: ctn };
}

export interface GateResolutionContext {
  cartons: Array<{ id: string; order_ref?: string }>;
  shippingLabels: Array<{ id: string; carton_id?: string }>;
}

/**
 * Deterministically resolve the single shipping label for a CTN-SO
 * (order-level) gate scan, when unambiguous. A CTN-SO barcode identifies an
 * order, not a specific carton, so an order with zero or multiple shipping
 * labels has no single correct answer — this returns undefined (never a
 * guess) in that case, matching ols_gate_scans.shipping_label_id's nullable
 * FK. Only the exactly-one-candidate case is a real, provable link.
 */
function resolveUnambiguousShippingLabelId(orderNumber: string, ctx?: GateResolutionContext): string | undefined {
  if (!ctx) return undefined;
  const orderCartonIds = new Set(ctx.cartons.filter(c => c.order_ref?.toUpperCase() === orderNumber.toUpperCase()).map(c => c.id));
  const candidates = ctx.shippingLabels.filter(s => s.carton_id && orderCartonIds.has(s.carton_id));
  return candidates.length === 1 ? candidates[0].id : undefined;
}

export interface ScanFlowResult {
  ok: boolean;
  userMessage: string;
  messageCode?: ScanMessageCode;
  idempotencyKey?: string;
  scanHistoryId?: string;
  payload?: CentralDispatchGateScanPayload | CentralCartonIdentityScanPayload;
  readyForCentral: boolean;
  centralSyncStatus?: "ready_to_submit" | "preview_only";
  duplicate?: boolean;
  recorded?: boolean;
}

/** Deterministic ols_scan_history PK from canonical central_idempotency_key. */
export async function deterministicScanHistoryId(idempotencyKey: string): Promise<string> {
  const data = new TextEncoder().encode(`ols_scan_history:${idempotencyKey}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(hash.slice(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

type RecordScanEventResult =
  | { ok: true; scanHistoryId: string; persisted: boolean }
  | { ok: false; duplicate: true };

async function recordCentralScanEvent(opts: {
  scan_value: string;
  scan_context: string;
  result: "green" | "red";
  idempotencyKey: string;
  payload?: CentralDispatchGateScanPayload | CentralCartonIdentityScanPayload;
  messageCode?: ScanMessageCode;
  userMessage?: string;
  syncStatus?: "preview_only" | "ready_to_submit";
}): Promise<RecordScanEventResult> {
  const scanHistoryId = await deterministicScanHistoryId(opts.idempotencyKey);
  // Live history is written only by the atomic Core RPC, not by the browser.
  if (supabaseConfigured) return { ok: true, scanHistoryId, persisted: false };
  try {
    await insertRow<{ id: string }>("ols_scan_history", {
      id: scanHistoryId,
      scan_value: opts.scan_value,
      scan_context: opts.scan_context,
      result: opts.result,
      metadata: {
        central_idempotency_key: opts.idempotencyKey,
        central_payload: opts.payload ?? null,
        message_code: opts.messageCode ?? null,
        user_message: opts.userMessage ?? null,
        central_sync_status: opts.syncStatus ?? (opts.result === "green" ? "ready_to_submit" : "preview_only"),
      },
    });
    return { ok: true, scanHistoryId, persisted: true };
  } catch (err: unknown) {
    if (isDuplicateError(err)) {
      return { ok: false, duplicate: true };
    }
    throw err;
  }
}

function duplicateScanResult(idempotencyKey: string): ScanFlowResult {
  return {
    ok: false,
    userMessage: getScanUserMessage("scan_already_recorded"),
    messageCode: "scan_already_recorded",
    idempotencyKey,
    duplicate: true,
    readyForCentral: false,
  };
}

export async function processDispatchGateCtnSoScan(
  scannedBarcode: string,
  orders: OrderRef[],
  resolutionCtx?: GateResolutionContext,
): Promise<ScanFlowResult> {
  const identityCheck = validateBarcodeIdentity(scannedBarcode, { expectedKind: "central_carton" });
  if (!identityCheck.ok) {
    return {
      ok: false,
      userMessage: getScanUserMessage("barcode_format_invalid"),
      messageCode: "barcode_format_invalid",
      readyForCentral: false,
    };
  }

  const parsed = parseCartonOrderBarcode(scannedBarcode);
  if (!parsed.valid || !parsed.orderNumber) {
    return {
      ok: false,
      userMessage: getScanUserMessage("barcode_format_invalid"),
      messageCode: "barcode_format_invalid",
      readyForCentral: false,
    };
  }

  const order = orders.find(o => o.order_number.toUpperCase() === parsed.orderNumber);
  if (!order) {
    return {
      ok: false,
      userMessage: getScanUserMessage("order_not_found"),
      messageCode: "order_not_found",
      readyForCentral: false,
    };
  }

  const expected = generateCartonOrderBarcode(order.order_number);
  const match = verifyCartonBarcodeMatch(scannedBarcode, expected);
  if (!match.match) {
    return {
      ok: false,
      userMessage: getScanUserMessage("wrong_carton_for_order"),
      messageCode: "wrong_carton_for_order",
      readyForCentral: false,
      payload: buildDispatchGateScanPayload({
        order_id: order.id,
        order_number: order.order_number,
        barcode_value: match.scanned,
        expected_barcode: match.expected,
        verification_status: "mismatch",
      }),
    };
  }

  const centralOrderId = resolveCentralOrderId(order);
  if (!centralOrderId) {
    const idempotencyKey = scanIdempotencyKey("dispatch_gate", match.scanned, order.id);
    const payload = stampContractVersion(
      buildDispatchGateScanPayload({
        order_id: order.id,
        order_number: order.order_number,
        barcode_value: match.scanned,
        expected_barcode: match.expected,
        verification_status: "verified",
      }),
    );
    const recorded = await recordCentralScanEvent({
      scan_value: match.scanned,
      scan_context: "gate_ctn_so",
      result: "green",
      idempotencyKey,
      payload,
      messageCode: "central_order_unbound",
      userMessage: getScanUserMessage("central_order_unbound"),
      syncStatus: "preview_only",
    });
    if (!recorded.ok) return duplicateScanResult(idempotencyKey);
    return {
      ok: true,
      userMessage: getScanUserMessage("central_order_unbound"),
      messageCode: "central_order_unbound",
      idempotencyKey,
      scanHistoryId: recorded.scanHistoryId,
      payload,
      readyForCentral: false,
      centralSyncStatus: "preview_only",
      recorded: recorded.persisted,
    };
  }

  const idempotencyKey = scanIdempotencyKey("dispatch_gate", match.scanned, centralOrderId);

  const payload = buildDispatchGateScanPayload({
    order_id: centralOrderId,
    order_number: order.order_number,
    barcode_value: match.scanned,
    expected_barcode: match.expected,
    verification_status: "verified",
  });

  const handoff = finalizeCentralScanHandoff(idempotencyKey, payload);
  if (handoff.ok === false) {
    return {
      ok: false,
      userMessage: handoff.message,
      messageCode: "barcode_format_invalid",
      readyForCentral: false,
    };
  }

  const stampedPayload = handoff.payload;

  const recorded = await recordCentralScanEvent({
    scan_value: match.scanned,
    scan_context: "gate_ctn_so",
    result: "green",
    idempotencyKey,
    payload: stampedPayload,
    messageCode: "gate_scan_verified",
    userMessage: supabaseConfigured ? "Order barcode matches — awaiting Core receipt, not Gate release" : getScanUserMessage("gate_scan_verified"),
    syncStatus: "ready_to_submit",
  });
  if (!recorded.ok) return duplicateScanResult(idempotencyKey);

  // Real FK when unambiguous; never a guess when the order has zero or
  // multiple shipping labels (see resolveUnambiguousShippingLabelId).
  const shippingLabelId = resolveUnambiguousShippingLabelId(order.order_number, resolutionCtx);

  if (recorded.persisted) await insertRow("ols_gate_scans", {
    qr_ref: match.scanned,
    shipping_label_id: shippingLabelId,
    result: "green",
    reason: "CTN-SO gate verified — ready for Central submit",
  });

  return {
    ok: true,
    userMessage: supabaseConfigured ? "Order barcode matches — awaiting Core receipt, not Gate release" : getScanUserMessage("gate_scan_verified"),
    messageCode: "gate_scan_verified",
    idempotencyKey,
    scanHistoryId: recorded.scanHistoryId,
    payload: stampedPayload,
    readyForCentral: true,
    centralSyncStatus: "ready_to_submit",
    recorded: recorded.persisted,
  };
}

export async function processCartonIdentityScan(
  scannedBarcode: string,
  activeOrderRef: string,
  orders: OrderRef[],
): Promise<ScanFlowResult> {
  const identityCheck = validateBarcodeIdentity(scannedBarcode, { expectedKind: "central_carton" });
  if (!identityCheck.ok) {
    return {
      ok: false,
      userMessage: getScanUserMessage("barcode_format_invalid"),
      messageCode: "barcode_format_invalid",
      readyForCentral: false,
    };
  }

  const parsed = parseCartonOrderBarcode(scannedBarcode);
  if (!parsed.valid || !parsed.orderNumber) {
    return {
      ok: false,
      userMessage: getScanUserMessage("barcode_format_invalid"),
      messageCode: "barcode_format_invalid",
      readyForCentral: false,
    };
  }

  const order = orders.find(o => o.order_number.toUpperCase() === activeOrderRef.toUpperCase());
  if (!order) {
    return {
      ok: false,
      userMessage: getScanUserMessage("order_not_found"),
      messageCode: "order_not_found",
      readyForCentral: false,
    };
  }

  const expected = generateCartonOrderBarcode(order.order_number);
  const match = verifyCartonBarcodeMatch(scannedBarcode, expected);

  if (parsed.orderNumber !== order.order_number.toUpperCase()) {
    return {
      ok: false,
      userMessage: getScanUserMessage("wrong_carton_for_order"),
      messageCode: "wrong_carton_for_order",
      readyForCentral: false,
      payload: buildCartonIdentityScanPayload({
        order_id: order.id,
        order_number: order.order_number,
        barcode_value: match.scanned,
        expected_barcode: match.expected,
        verification_status: "mismatch",
      }),
    };
  }

  if (!match.match) {
    return {
      ok: false,
      userMessage: getScanUserMessage("wrong_carton_for_order"),
      messageCode: "wrong_carton_for_order",
      readyForCentral: false,
      payload: buildCartonIdentityScanPayload({
        order_id: order.id,
        order_number: order.order_number,
        barcode_value: match.scanned,
        expected_barcode: match.expected,
        verification_status: "mismatch",
      }),
    };
  }

  const centralOrderId = resolveCentralOrderId(order);
  if (!centralOrderId) {
    const idempotencyKey = scanIdempotencyKey("carton", match.scanned, order.id);
    const payload = stampContractVersion(
      buildCartonIdentityScanPayload({
        order_id: order.id,
        order_number: order.order_number,
        barcode_value: match.scanned,
        expected_barcode: match.expected,
        verification_status: "verified",
      }),
    );
    const recorded = await recordCentralScanEvent({
      scan_value: match.scanned,
      scan_context: "carton_identity",
      result: "green",
      idempotencyKey,
      payload,
      messageCode: "central_order_unbound",
      userMessage: getScanUserMessage("central_order_unbound"),
      syncStatus: "preview_only",
    });
    if (!recorded.ok) return duplicateScanResult(idempotencyKey);
    return {
      ok: true,
      userMessage: getScanUserMessage("central_order_unbound"),
      messageCode: "central_order_unbound",
      idempotencyKey,
      scanHistoryId: recorded.scanHistoryId,
      payload,
      readyForCentral: false,
      centralSyncStatus: "preview_only",
      recorded: recorded.persisted,
    };
  }

  const idempotencyKey = scanIdempotencyKey("carton", match.scanned, centralOrderId);

  const payload = buildCartonIdentityScanPayload({
    order_id: centralOrderId,
    order_number: order.order_number,
    barcode_value: match.scanned,
    expected_barcode: match.expected,
    verification_status: "verified",
  });

  const handoff = finalizeCentralScanHandoff(idempotencyKey, payload);
  if (handoff.ok === false) {
    return {
      ok: false,
      userMessage: handoff.message,
      messageCode: "barcode_format_invalid",
      readyForCentral: false,
    };
  }

  const stampedPayload = handoff.payload;

  const recorded = await recordCentralScanEvent({
    scan_value: match.scanned,
    scan_context: "carton_identity",
    result: "green",
    idempotencyKey,
    payload: stampedPayload,
    messageCode: "carton_identity_verified",
    userMessage: supabaseConfigured ? "Order barcode matches — awaiting Core receipt" : getScanUserMessage("carton_identity_verified"),
    syncStatus: "ready_to_submit",
  });
  if (!recorded.ok) return duplicateScanResult(idempotencyKey);

  return {
    ok: true,
    userMessage: supabaseConfigured ? "Order barcode matches — awaiting Core receipt" : getScanUserMessage("carton_identity_verified"),
    messageCode: "carton_identity_verified",
    idempotencyKey,
    scanHistoryId: recorded.scanHistoryId,
    payload: stampedPayload,
    readyForCentral: true,
    centralSyncStatus: "ready_to_submit",
    recorded: recorded.persisted,
  };
}