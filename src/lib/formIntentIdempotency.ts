/**
 * DPL submit intent. Core fingerprints the whole payload, including dpl_no and
 * carton order, so a retry must resend exactly what was sent the first time.
 */

const STORAGE_PREFIX = "ols_form_intent_v1:dpl";

export interface DplIntent {
  idempotencyKey: string;
  input: Record<string, unknown>;
  cartonIds: string[];
}

export function dplIntentScope(orderRef: string, cartonIds: string[]): string {
  return `${orderRef}\0${[...cartonIds].sort().join(",")}`;
}

export function loadDplIntent(scope: string): DplIntent | null {
  try {
    return JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}:${scope}`) ?? "null") as DplIntent | null;
  } catch {
    return null;
  }
}

export function saveDplIntent(scope: string, intent: DplIntent): void {
  localStorage.setItem(`${STORAGE_PREFIX}:${scope}`, JSON.stringify(intent));
}

export function clearDplIntent(scope: string): void {
  localStorage.removeItem(`${STORAGE_PREFIX}:${scope}`);
}
