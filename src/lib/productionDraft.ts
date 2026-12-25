/**
 * The production entry currently being submitted. One draft, one idempotency key:
 * both survive retry, edits and reload until the batch is saved and printed, or
 * the operator explicitly starts a new batch.
 */
import type { executeGovernedPrintBatch } from "@/lib/governedPrint";

const STORAGE_KEY = "ols_production_draft_v1";

export type PendingPrintRequest = Parameters<typeof executeGovernedPrintBatch>[0][number];

export interface ProductionDraft<Form> {
  form: Form;
  idempotencyKey: string;
  /** Present once the batch is saved but its print commands are not recorded. */
  pendingPrint?: { batchNo: string; requests: PendingPrintRequest[] };
}

export function loadProductionDraft<Form>(): ProductionDraft<Form> | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as ProductionDraft<Form> | null;
    return parsed?.form && parsed.idempotencyKey ? parsed : null;
  } catch {
    return null;
  }
}

export function saveProductionDraft<Form>(draft: ProductionDraft<Form>): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
}

export function clearProductionDraft(): void {
  localStorage.removeItem(STORAGE_KEY);
}
