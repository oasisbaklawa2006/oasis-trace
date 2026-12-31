/**
 * Client for Central scan submit via Supabase Edge Function (no secrets in browser).
 */
import { supabase, supabaseConfigured } from "@/lib/supabase";
import { ensureRoles, requireSubmitRole } from "@/lib/roles";
import type { Session } from "@supabase/supabase-js";
import { isReceiptReference, type CentralScanSyncStatus } from "@/lib/centralScanStatus";
import { listTable, updateRow } from "@/lib/data";
import { getScanUserMessage, normalizeScanIdempotencyKey } from "@/lib/scanContract";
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
  /** Correlates the invocation; not evidence of an independent Central read. */
  idempotencyKey?: string;
  /** A service receipt alone cannot establish independent Central readback. */
  readbackStatus?: "unverified" | "confirmed";
  /** Rollout prerequisite not met; defer replay without consuming transport retries. */
  readbackDeferred?: true;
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
  let httpFailureReason: string | undefined;
  if (error && error.context instanceof Response) {
    const httpStatus = error.context.status;
    const body = await error.context.clone().json().catch(() => null);
    if (httpStatus === 409 && body?.duplicate === true) {
      data = body;
      error = null;
    } else if (httpStatus === 409) {
      httpFailureReason = "idempotency_conflict";
    } else if (httpStatus === 401) {
      httpFailureReason = "unauthenticated";
    } else if (httpStatus === 403) {
      httpFailureReason = "forbidden";
    } else if (httpStatus === 400) {
      httpFailureReason = body?.error === "not_verified" ? "not_verified" : "invalid_request";
    }
  }

  if (error) {
    const msg = error.message || "Edge function error";
    const failureReason = httpFailureReason ?? msg;
    if (req.scanHistoryId) {
      await patchScanHistoryMetadata(req.scanHistoryId, {
        central_sync_status: "failed",
        central_failure_reason: failureReason,
      });
    }
    return { ok: false, status: "failed", message: msg, failureReason };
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
    idempotency_key?: string;
    readback_state?: string;
    error?: string;
  } | null;

  if (!result || result.dry_run === true ||
      ((result.ok === true || result.duplicate === true) && result.idempotency_key !== req.idempotencyKey) ||
      ((result.ok === true || result.duplicate === true) &&
        (result.status !== "submitted" || !isReceiptReference(result.central_reference) ||
         typeof result.submitted_at !== "string" || !Number.isFinite(Date.parse(result.submitted_at))))) {
    if (req.scanHistoryId) {
      await patchScanHistoryMetadata(req.scanHistoryId, {
        central_sync_status: "failed",
        central_failure_reason: "unconfirmed_receipt",
        central_readback_status: "unverified",
      });
    }
    return { ok: false, status: "failed", message: "No authoritative Central receipt received", failureReason: "unconfirmed_receipt", readbackStatus: "unverified" };
  }

  // A submission response is not reconciliation proof. Perform a separate
  // authenticated owner-scoped Central readback through Core before acknowledging.
  if (result.ok === true || result.duplicate === true) {
    // The candidate Core #690 contract is not yet deployed. Legacy receipts
    // do not authorize the new readback operation, even if submit is enabled.
    if (import.meta.env.VITE_CENTRAL_SCAN_READBACK_ENABLED !== "true" ||
        result.readback_state !== "confirmed") {
      if (req.scanHistoryId) {
        await patchScanHistoryMetadata(req.scanHistoryId, {
          central_sync_status: "retry_pending",
          central_failure_reason: "unconfirmed_readback",
          central_readback_status: "unverified",
        });
      }
      return { ok: false, status: "retry_pending", message: "Governed Central readback is not available",
        failureReason: "unconfirmed_readback", idempotencyKey: req.idempotencyKey,
        readbackStatus: "unverified", readbackDeferred: true };
    }
    const { data: readback, error: readbackError } = await supabase.functions.invoke("submit-central-scan", {
      body: { action: "readback", idempotency_key: req.idempotencyKey },
    });
    const proof = readback as {
      ok?: boolean; status?: string; readback_state?: string;
      idempotency_key?: string; central_reference?: string; submitted_at?: string;
      dry_run?: boolean;
    } | null;
    if (readbackError || !proof || proof.ok !== true || proof.status !== "submitted" ||
        proof.readback_state !== "confirmed" || proof.dry_run === true ||
        proof.idempotency_key !== req.idempotencyKey ||
        proof.central_reference !== result.central_reference ||
        proof.submitted_at !== result.submitted_at ||
        !isReceiptReference(proof.central_reference)) {
      if (req.scanHistoryId) {
        await patchScanHistoryMetadata(req.scanHistoryId, {
          central_sync_status: "retry_pending",
          central_failure_reason: "unconfirmed_readback",
          central_readback_status: "unverified",
        });
      }
      return { ok: false, status: "failed", message: "Central readback is not independently confirmed",
        failureReason: "unconfirmed_readback", idempotencyKey: req.idempotencyKey,
        readbackStatus: "unverified" };
    }
  }

  if (result.duplicate === true) {
    if (req.scanHistoryId) {
      await patchScanHistoryMetadata(req.scanHistoryId, {
        central_sync_status: "submitted",
        central_reference: result.central_reference,
        central_submitted_at: result.submitted_at,
        central_failure_reason: null,
        central_idempotency_key: req.idempotencyKey,
        central_readback_status: "confirmed",
      });
    }
    return {
      ok: false,
      duplicate: true,
      status: "submitted",
      message: getScanUserMessage("scan_already_recorded"),
      centralReference: result.central_reference,
      submittedAt: result.submitted_at,
      idempotencyKey: req.idempotencyKey,
      readbackStatus: "confirmed",
    };
  }

  if (result.ok !== true) {
    const failureReason = result.failure_reason || result.error || result.message || "Submit failed";
    if (req.scanHistoryId) {
      await patchScanHistoryMetadata(req.scanHistoryId, {
        central_sync_status: "failed",
        central_failure_reason: failureReason,
      });
    }
    return {
      ok: false,
      status: "failed",
      message: failureReason,
      failureReason,
    };
  }

  if (req.scanHistoryId) {
    await patchScanHistoryMetadata(req.scanHistoryId, {
      central_sync_status: "submitted",
      central_reference: result.central_reference,
      central_submitted_at: result.submitted_at,
      central_failure_reason: null,
      central_idempotency_key: req.idempotencyKey,
      central_readback_status: "confirmed",
    });
  }

  return {
    ok: true,
    status: "submitted",
    message: "Submitted to Central",
    centralReference: result.central_reference,
    submittedAt: result.submitted_at,
    idempotencyKey: req.idempotencyKey,
    readbackStatus: "confirmed",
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

  await ensureRoles(req.session);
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

  const idempotencyKey = normalizeScanIdempotencyKey(req.idempotencyKey);
  const contract = validateCentralSubmitEnvelope(idempotencyKey, req.payload);
  if (contract.ok === false) {
    return {
      ok: false,
      status: "failed",
      message: contract.message,
      failureReason: "invalid_contract",
    };
  }

  const normalizedReq: CentralSubmitRequest = { ...req, idempotencyKey, payload: { ...contract.payload } };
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
