/**
 * Client for Central scan submit via Supabase Edge Function (no secrets in browser).
 */
import { supabase, supabaseConfigured } from "@/lib/supabase";
import { requireSubmitRole } from "@/lib/roles";
import type { Session } from "@supabase/supabase-js";
import type { CentralScanSyncStatus } from "@/lib/centralScanStatus";
import { listTable, updateRow } from "@/lib/data";
import { getScanUserMessage } from "@/lib/scanContract";
import { validateCentralSubmitEnvelope } from "@/lib/centralTraceContract";
import { errorMessage } from "@/lib/utils";

export function isCentralSubmitEnabled(): boolean {
  return import.meta.env.VITE_CENTRAL_SCAN_SUBMIT_ENABLED === "true";
}

export interface CentralSubmitRequest {
  idempotencyKey: string;
  payload: Record<string, unknown>;
  scanHistoryId?: string;
  session: Session | null;
}

export interface CentralSubmitResult {
  ok: boolean;
  status: CentralScanSyncStatus;
  duplicate?: boolean;
  message: string;
  centralReference?: string;
  submittedAt?: string;
  failureReason?: string;
}

/** A legacy synthetic or missing reference is never evidence of a committed scan. */
function isReceiptReference(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 &&
    !/^(?:MOCK-CENTRAL-|DRY-RUN-|CENTRAL-)/i.test(value.trim());
}

async function patchScanHistoryMetadata(
  scanHistoryId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  try {
    const rows = await listTable<{ id: string; metadata?: Record<string, unknown> }>(
      "ols_scan_history",
      { limit: 1000 },
    );
    const row = rows.find(r => r.id === scanHistoryId);
    if (!row) return;
    await updateRow("ols_scan_history", scanHistoryId, {
      metadata: { ...(row.metadata || {}), ...patch },
    });
  } catch (err: unknown) {
    // Log metadata patch failures but don't crash submit flows — the scan may still have been recorded in Central.
    console.warn(`[ols] Failed to patch scan history metadata for ${scanHistoryId}:`, errorMessage(err));
  }
}

async function submitViaEdgeFunction(req: CentralSubmitRequest): Promise<CentralSubmitResult> {
  if (!supabase) {
    return {
      ok: false,
      status: "failed",
      message: "Supabase not configured",
      failureReason: "missing_supabase",
    };
  }

  let { data, error } = await supabase.functions.invoke("submit-central-scan", {
    body: {
      idempotency_key: req.idempotencyKey,
      payload: req.payload,
      scan_history_id: req.scanHistoryId ?? null,
    },
  });

  // Supabase exposes HTTP 409 as an invocation error. Only an explicit
  // duplicate receipt may settle it; every other response remains a failure.
  const conflictContext: unknown = error?.context;
  const conflictResponse = conflictContext instanceof Response && conflictContext.status === 409;
  if (conflictResponse) {
    const body = await conflictContext.clone().json().catch(() => null);
    if (body && typeof body === "object") {
      data = body;
      error = null;
    }
  }

  if (error) {
    const msg = error.message || "Edge function error";
    if (req.scanHistoryId) {
      await patchScanHistoryMetadata(req.scanHistoryId, {
        central_sync_status: "failed",
        central_failure_reason: msg,
      });
    }
    return { ok: false, status: "failed", message: msg, failureReason: msg };
  }

  const result = data as {
    ok?: boolean;
    duplicate?: boolean;
    message?: string;
    status?: CentralScanSyncStatus;
    central_reference?: string;
    submitted_at?: string;
    failure_reason?: string;
    dry_run?: boolean;
    error?: string;
    receipt_verified?: boolean;
  } | null;

  if (!result || result.dry_run === true) {
    return { ok: false, status: "failed", message: "No authoritative Central receipt received", failureReason: "unconfirmed_receipt" };
  }

  if ((conflictResponse && result.duplicate !== true) ||
      (result.ok !== true && result.duplicate !== true)) {
    const failureReason = result.error || result.failure_reason || result.message || "Submit failed";
    if (req.scanHistoryId) {
      await patchScanHistoryMetadata(req.scanHistoryId, {
        central_sync_status: "failed",
        central_failure_reason: failureReason,
      });
    }
    return { ok: false, status: "failed", message: failureReason, failureReason };
  }

  if (result.receipt_verified !== true ||
      ((result.ok === true || result.duplicate === true) &&
        (result.status !== "submitted" || !isReceiptReference(result.central_reference) ||
         typeof result.submitted_at !== "string" || !Number.isFinite(Date.parse(result.submitted_at))))) {
    return { ok: false, status: "failed", message: "No authoritative Central receipt received", failureReason: "unconfirmed_receipt" };
  }

  if (result.duplicate === true) {
    return {
      ok: false,
      duplicate: true,
      status: "submitted",
      message: getScanUserMessage("scan_already_recorded"),
      centralReference: result.central_reference,
      submittedAt: result.submitted_at,
    };
  }

  if (req.scanHistoryId) {
    await patchScanHistoryMetadata(req.scanHistoryId, {
      central_sync_status: "submitted",
      central_reference: result.central_reference,
      central_submitted_at: result.submitted_at,
      central_failure_reason: null,
    });
  }

  return {
    ok: true,
    status: "submitted",
    message: "Submitted to Central",
    centralReference: result.central_reference,
    submittedAt: result.submitted_at,
  };
}

/**
 * Submit a verified scan payload to Central; local demonstration is preview-only.
 */
export async function submitCentralScan(req: CentralSubmitRequest): Promise<CentralSubmitResult> {
  if (!req.session?.user) {
    return {
      ok: false,
      status: "failed",
      message: "Sign in required to submit scans",
      failureReason: "unauthenticated",
    };
  }

  try {
    requireSubmitRole(req.session);
  } catch (e: unknown) {
    return {
      ok: false,
      status: "failed",
      message: errorMessage(e),
      failureReason: "forbidden",
    };
  }

  const idempotencyKey = req.idempotencyKey.trim();
  const normalizedReq: CentralSubmitRequest = { ...req, idempotencyKey };

  const contract = validateCentralSubmitEnvelope(idempotencyKey, normalizedReq.payload);
  if (contract.ok === false) {
    return {
      ok: false,
      status: "failed",
      message: contract.message,
      failureReason: "invalid_contract",
    };
  }

  if (normalizedReq.payload.verification_status !== "verified") {
    return {
      ok: false,
      status: "failed",
      message: "Only verified scans can be submitted",
      failureReason: "not_verified",
    };
  }

  if (!isCentralSubmitEnabled()) {
    return {
      ok: false,
      status: "preview_only",
      message: "Central submit is disabled. Set VITE_CENTRAL_SCAN_SUBMIT_ENABLED=true.",
      failureReason: "submit_disabled",
    };
  }

  if (!supabaseConfigured || !supabase) {
    return {
      ok: false,
      status: "preview_only",
      message: "Local demonstration only — no Central submission",
      failureReason: "missing_supabase",
    };
  }

  return submitViaEdgeFunction(normalizedReq);
}

/** Retry a failed submit (same idempotency key). */
export async function retryCentralScan(req: CentralSubmitRequest): Promise<CentralSubmitResult> {
  return submitCentralScan(req);
}
