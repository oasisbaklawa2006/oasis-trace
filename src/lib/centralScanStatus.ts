/** Central scan sync lifecycle (stored in scan history metadata + submissions table). */
export type CentralScanSyncStatus =
  | "preview_only"
  | "ready_to_submit"
  | "submitted"
  | "failed"
  | "retry_pending";

export function isVerifiedReadyStatus(status: CentralScanSyncStatus | undefined): boolean {
  return status === "ready_to_submit" || status === "retry_pending" || status === "failed";
}

export function statusLabel(status: CentralScanSyncStatus | undefined): string {
  switch (status) {
    case "preview_only": return "Preview only";
    case "ready_to_submit": return "Ready to submit";
    case "submitted": return "Submitted to Central";
    case "failed": return "Submit failed";
    case "retry_pending": return "Retry pending";
    default: return "Unknown";
  }
}

/** Match the Core WA-18 candidate proof.ts canonical receipt predicate. */
export function isReceiptReference(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 510 &&
    Array.from(value).length <= 255 && value === value.trim() &&
    !/^(?:dry[\s_-]*run|(?:mock|fake|synthetic|test[\s_-]*receipt|preview|central-\d+)(?:[\s_-]|$))/i.test(value);
}
