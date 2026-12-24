/** Stable idempotency keys for Trace form submits — survives retry and page reload. */

const STORAGE_PREFIX = "ols_form_intent_v1";

export type FormIntentKind = "production" | "dpl";

function intentStorageKey(kind: FormIntentKind, scope: string): string {
  return `${STORAGE_PREFIX}:${kind}:${scope}`;
}

export function getOrCreateFormIntentKey(
  kind: FormIntentKind,
  scope: string,
  rpcPrefix: "create-production" | "create-dpl",
): string {
  const fullKey = intentStorageKey(kind, scope);
  if (typeof localStorage === "undefined") {
    return `${rpcPrefix}:${crypto.randomUUID()}`;
  }
  const existing = localStorage.getItem(fullKey);
  if (existing) return existing;
  const created = `${rpcPrefix}:${crypto.randomUUID()}`;
  localStorage.setItem(fullKey, created);
  return created;
}

export function clearFormIntentKey(kind: FormIntentKind, scope: string): void {
  if (typeof localStorage === "undefined") return;
  localStorage.removeItem(intentStorageKey(kind, scope));
}

export function productionIntentScope(input: {
  department_id: string;
  product_id: string;
  tray_count: string;
  mfg_date: string;
  shift: string;
  net_weight: string;
  gross_weight: string;
  shelf_life_days: string;
  qc_status: string;
}): string {
  return [
    input.department_id,
    input.product_id,
    input.tray_count,
    input.mfg_date,
    input.shift,
    input.net_weight,
    input.gross_weight,
    input.shelf_life_days,
    input.qc_status,
  ].join("\0");
}

export function dplIntentScope(orderRef: string, cartonIds: string[]): string {
  return `${orderRef}\0${[...cartonIds].sort().join(",")}`;
}