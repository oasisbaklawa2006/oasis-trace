/** Persist print-only retry payloads after a successful production save. */

const STORAGE_KEY = "ols_production_pending_print_v1";

export interface SerializedGovernedPrintRequest {
  surface: "production_label";
  refId: string;
  barcodeIdentity: string;
  payload: unknown;
  actorId?: string;
  actorName?: string;
}

export interface ProductionPendingPrintState {
  intentScope: string;
  idempotencyKey: string;
  batchNo: string;
  requests: SerializedGovernedPrintRequest[];
}

function readAll(): ProductionPendingPrintState | null {
  if (typeof localStorage === "undefined") return null;
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ProductionPendingPrintState;
    if (!parsed?.intentScope || !parsed.idempotencyKey || !Array.isArray(parsed.requests)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function loadProductionPendingPrint(intentScope: string): ProductionPendingPrintState | null {
  const stored = readAll();
  if (!stored || stored.intentScope !== intentScope) return null;
  return stored;
}

export function saveProductionPendingPrint(state: ProductionPendingPrintState): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function clearProductionPendingPrint(): void {
  if (typeof localStorage === "undefined") return;
  localStorage.removeItem(STORAGE_KEY);
}