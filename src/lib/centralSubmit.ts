/**
 * Client for Core-owned atomic Central scan receipt RPC (no browser authority).
 */
import { supabase, supabaseConfigured } from "@/lib/supabase";
import { requireSubmitRole } from "@/lib/roles";
import type { Session } from "@supabase/supabase-js";
import type { CentralScanSyncStatus } from "@/lib/centralScanStatus";
import { deterministicScanHistoryId } from "@/lib/scanService";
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function submitViaCore(req: CentralSubmitRequest): Promise<CentralSubmitResult> {
  if (!supabase || !req.session?.user?.id) {
    return { ok: false, status: "failed", message: "Core session required", failureReason: "unauthenticated" };
  }
  const actor = req.session.user.id;
  const history = await deterministicScanHistoryId(req.idempotencyKey);
  if (req.scanHistoryId !== undefined && req.scanHistoryId !== history) {
    return { ok: false, status: "failed", message: "Scan history identity mismatch", failureReason: "invalid_contract" };
  }
  const { data, error } = await supabase.rpc("trace_submit_order_scan_v1", {
    p_idempotency_key: req.idempotencyKey,
    p_payload: req.payload,
    p_scan_history_id: history,
    p_expected_actor_id: actor,
  });
  if (error) {
    const msg = error.message || "Core submission failed";
    const reason = error.code === "42501" || error.code === "P0001" ? "forbidden"
      : error.code === "22023" ? "invalid_contract"
      : error.code === "23505" || error.code === "55000" ? "reconciliation_required"
      : msg;
    return { ok: false, status: "failed", message: msg, failureReason: reason };
  }
  const result = data as {
    ok?: boolean; duplicate?: boolean; status?: CentralScanSyncStatus; central_reference?: string;
    submitted_at?: string; receipt_authority?: string; idempotency_key?: string;
    scan_history_id?: string; actor_id?: string; dry_run?: boolean;
  } | null;
  if (!result || result.dry_run === true || result.status !== "submitted" ||
      result.receipt_authority !== "core_trace_order_scan_v1" ||
      result.idempotency_key !== req.idempotencyKey || result.scan_history_id !== history ||
      result.actor_id !== actor || typeof result.central_reference !== "string" ||
      !UUID.test(result.central_reference) || typeof result.submitted_at !== "string" ||
      !Number.isFinite(Date.parse(result.submitted_at)) ||
      !((result.ok === true && result.duplicate !== true) || (result.ok === false && result.duplicate === true))) {
    return { ok: false, status: "failed", message: "No authoritative Core receipt received", failureReason: "unconfirmed_receipt" };
  }
  return {
    ok: result.ok === true, duplicate: result.duplicate === true ? true : undefined,
    status: "submitted", message: result.duplicate ? getScanUserMessage("scan_already_recorded") : "Submitted to Central",
    centralReference: result.central_reference, submittedAt: result.submitted_at,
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

  return submitViaCore(normalizedReq);
}

/** Retry a failed submit (same idempotency key). */
export async function retryCentralScan(req: CentralSubmitRequest): Promise<CentralSubmitResult> {
  return submitCentralScan(req);
}
