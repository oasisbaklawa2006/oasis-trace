/**
 * Submit verified Barcode App scan payloads to Oasis Central.
 * Secrets are server-side only: SUPABASE_SERVICE_ROLE_KEY,
 * CENTRAL_SCAN_INGEST_URL, CENTRAL_SCAN_SIGNING_SECRET.
 *
 * Central must return a v1 HMAC-authenticated receipt in `{ receipt,
 * receipt_signature }`; a 2xx response alone is never proof of submission.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import {
  canonicalJson,
  hasAuthoritativeSubmitRole,
  sameRequestIdentity,
  sha256Hex,
  verifyCentralScanReceipt,
} from "../../../src/lib/centralScanSubmitContract.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

async function hmacSha256Hex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function expectedIdempotencyKey(payload: Record<string, unknown>): string | null {
  if (payload.source_app !== "barcode_app" ||
      !["dispatch_gate", "carton"].includes(String(payload.scan_type)) ||
      typeof payload.barcode_value !== "string" || !payload.barcode_value.trim()) return null;
  const parts = ["barcode_app", payload.scan_type, payload.barcode_value.trim().toUpperCase()];
  if (payload.order_id !== undefined && payload.order_id !== null) {
    if (typeof payload.order_id !== "string" || !payload.order_id.trim()) return null;
    parts.push(payload.order_id);
  }
  if (payload.scan_type === "dispatch_gate" && !payload.order_id) return null;
  return parts.join("|");
}

function serviceUnavailable(message: string) {
  return json({ ok: false, error: "service_unavailable", message }, 503);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return json({ ok: false, error: "unauthenticated", message: "Sign in required" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const centralUrl = Deno.env.get("CENTRAL_SCAN_INGEST_URL");
    const signingSecret = Deno.env.get("CENTRAL_SCAN_SIGNING_SECRET");
    if (!supabaseUrl || !anonKey || !serviceKey || !centralUrl || !signingSecret?.trim()) {
      return serviceUnavailable("Central scan authority is not fully configured");
    }
    let parsedCentralUrl: URL;
    try {
      parsedCentralUrl = new URL(centralUrl);
    } catch {
      return serviceUnavailable("Central scan endpoint is invalid");
    }
    if (parsedCentralUrl.protocol !== "https:") {
      return serviceUnavailable("Central scan endpoint must use HTTPS");
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) {
      return json({ ok: false, error: "unauthenticated", message: "Invalid session" }, 401);
    }
    const actorId = userData.user.id;
    if (!hasAuthoritativeSubmitRole(userData.user.app_metadata)) {
      return json({ ok: false, error: "forbidden", message: "Dispatch or security role required" }, 403);
    }

    let body: Record<string, unknown>;
    try {
      const parsed = await req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid");
      body = parsed as Record<string, unknown>;
    } catch {
      return json({ ok: false, error: "invalid_request", message: "JSON object required" }, 400);
    }

    const idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key.trim() : "";
    const payload = body.payload;
    const scanHistoryId = typeof body.scan_history_id === "string" ? body.scan_history_id : null;
    if (scanHistoryId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(scanHistoryId)) {
      return json({ ok: false, error: "invalid_request", message: "scan_history_id must be a UUID" }, 400);
    }
    if (!idempotencyKey || !payload || typeof payload !== "object" || Array.isArray(payload)) {
      return json({ ok: false, error: "invalid_request", message: "idempotency_key and payload required" }, 400);
    }
    const scanPayload = payload as Record<string, unknown>;
    if (scanPayload.verification_status !== "verified") {
      return json({ ok: false, error: "not_verified", message: "Only verified scans can be submitted" }, 400);
    }
    if (idempotencyKey !== expectedIdempotencyKey(scanPayload)) {
      return json({ ok: false, error: "invalid_contract", message: "Idempotency key does not match scan identity" }, 400);
    }

    const fingerprint = await sha256Hex(canonicalJson({
      operation: "submit-central-scan.v1",
      idempotency_key: idempotencyKey,
      actor_id: actorId,
      scan_history_id: scanHistoryId,
      payload: scanPayload,
    }));
    const admin = createClient(supabaseUrl, serviceKey);
    const { data: existing, error: lookupError } = await admin
      .from("ols_central_scan_submissions")
      .select("id, idempotency_key, payload, scan_history_id, created_by, status, central_reference, submitted_at")
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (lookupError) throw new Error("submission ledger read failed");

    let submission = existing;
    let wasPreviouslySubmitted = existing?.status === "submitted";
    if (existing) {
      if (!sameRequestIdentity(existing, actorId, scanPayload, scanHistoryId)) {
        return json({ ok: false, error: "idempotency_conflict", message: "Submission identity cannot be changed" }, 409);
      }
    } else {
      const { data: inserted, error: insertError } = await admin
        .from("ols_central_scan_submissions")
        .insert({
          idempotency_key: idempotencyKey,
          payload: scanPayload,
          scan_history_id: scanHistoryId,
          created_by: actorId,
          status: "retry_pending",
          failure_reason: null,
        })
        .select("id, idempotency_key, payload, scan_history_id, created_by, status, central_reference, submitted_at")
        .single();
      if (insertError?.code === "23505") {
        const { data: raced, error: raceReadError } = await admin
          .from("ols_central_scan_submissions")
          .select("id, idempotency_key, payload, scan_history_id, created_by, status, central_reference, submitted_at")
          .eq("idempotency_key", idempotencyKey)
          .maybeSingle();
        if (raceReadError || !raced) throw new Error("submission ledger race could not be reconciled");
        if (!sameRequestIdentity(raced, actorId, scanPayload, scanHistoryId)) {
          return json({ ok: false, error: "idempotency_conflict", message: "Submission identity cannot be changed" }, 409);
        }
        submission = raced;
        wasPreviouslySubmitted = raced.status === "submitted";
      } else if (insertError || !inserted) {
        throw new Error("submission ledger insert failed");
      } else {
        submission = inserted;
      }
    }

    if (!submission?.id) throw new Error("submission ledger row missing");
    const { data: pendingRow, error: pendingError } = await admin
      .from("ols_central_scan_submissions")
      .update({ status: "retry_pending", failure_reason: null })
      .eq("id", submission.id)
      .eq("idempotency_key", idempotencyKey)
      .eq("created_by", actorId)
      .select("id")
      .maybeSingle();
    if (pendingError || !pendingRow) throw new Error("submission ledger claim failed");

    const payloadJson = canonicalJson(scanPayload);
    const signedRequest = `${idempotencyKey}\n${fingerprint}\n${actorId}\n${payloadJson}`;
    let centralResponse: Response;
    try {
      centralResponse = await fetch(centralUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Idempotency-Key": idempotencyKey,
          "X-Source-App": "barcode_app",
          "X-Oasis-Actor-Id": actorId,
          "X-Oasis-Request-Fingerprint": fingerprint,
          "X-Oasis-Signature": await hmacSha256Hex(signingSecret, signedRequest),
          "X-Oasis-Receipt-Format": "v1",
        },
        body: JSON.stringify(scanPayload),
      });
    } catch {
      await markSubmissionFailed(admin, submission.id, "Central endpoint unavailable");
      if (scanHistoryId) await patchScanHistory(admin, scanHistoryId, idempotencyKey, scanPayload, {
        central_sync_status: "failed", central_failure_reason: "Central endpoint unavailable",
      });
      return json({ ok: false, status: "failed", failure_reason: "Central endpoint unavailable" }, 502);
    }

    if (!centralResponse.ok) {
      const failureReason = `Central HTTP ${centralResponse.status}`;
      await markSubmissionFailed(admin, submission.id, failureReason);
      if (scanHistoryId) await patchScanHistory(admin, scanHistoryId, idempotencyKey, scanPayload, {
        central_sync_status: "failed", central_failure_reason: failureReason,
      });
      return json({ ok: false, status: "failed", failure_reason: failureReason }, 502);
    }

    const centralBody = await centralResponse.json().catch(() => null);
    const receipt = await verifyCentralScanReceipt(signingSecret, centralBody, {
      idempotency_key: idempotencyKey,
      request_fingerprint: fingerprint,
      actor_id: actorId,
    });
    if (!receipt) {
      await markSubmissionFailed(admin, submission.id, "Central signed receipt invalid or missing");
      if (scanHistoryId) await patchScanHistory(admin, scanHistoryId, idempotencyKey, scanPayload, {
        central_sync_status: "failed", central_failure_reason: "Central signed receipt invalid or missing",
      });
      return json({ ok: false, status: "failed", error: "unconfirmed_receipt" }, 502);
    }

    const { data: committed, error: commitError } = await admin
      .from("ols_central_scan_submissions")
      .update({
        status: "submitted",
        central_reference: receipt.central_reference,
        submitted_at: receipt.submitted_at,
        failure_reason: null,
      })
      .eq("id", submission.id)
      .eq("idempotency_key", idempotencyKey)
      .eq("created_by", actorId)
      .eq("status", "retry_pending")
      .select("id")
      .maybeSingle();
    if (commitError || !committed) throw new Error("verified receipt ledger commit failed");

    if (scanHistoryId) await patchScanHistory(admin, scanHistoryId, idempotencyKey, scanPayload, {
      central_sync_status: "submitted",
      central_reference: receipt.central_reference,
      central_submitted_at: receipt.submitted_at,
      central_failure_reason: null,
    });

    return json({
      ok: !wasPreviouslySubmitted,
      duplicate: wasPreviouslySubmitted,
      status: "submitted",
      central_reference: receipt.central_reference,
      submitted_at: receipt.submitted_at,
      receipt_verified: true,
    }, wasPreviouslySubmitted ? 409 : 200);
  } catch (error) {
    console.error("[submit-central-scan] operation failed", error instanceof Error ? error.message : "unknown");
    return json({ ok: false, error: "internal_error", message: "Scan submission could not be confirmed" }, 500);
  }
});

async function markSubmissionFailed(
  admin: ReturnType<typeof createClient>,
  submissionId: string,
  failureReason: string,
) {
  const { data, error } = await admin
    .from("ols_central_scan_submissions")
    .update({ status: "failed", failure_reason: failureReason })
    .eq("id", submissionId)
    .select("id")
    .maybeSingle();
  if (error || !data) throw new Error("submission ledger failure update failed");
}

async function patchScanHistory(
  admin: ReturnType<typeof createClient>,
  scanHistoryId: string,
  idempotencyKey: string,
  payload: Record<string, unknown>,
  patch: Record<string, unknown>,
) {
  const { data: row, error: readError } = await admin
    .from("ols_scan_history")
    .select("metadata, result")
    .eq("id", scanHistoryId)
    .maybeSingle();
  if (readError) throw new Error("scan history read failed");
  if (!row || row.result !== "green" ||
      row.metadata?.central_idempotency_key !== idempotencyKey ||
      canonicalJson(row.metadata?.central_payload) !== canonicalJson(payload)) {
    throw new Error("scan history identity mismatch");
  }
  const { data, error: updateError } = await admin
    .from("ols_scan_history")
    .update({ metadata: { ...(row.metadata || {}), ...patch } })
    .eq("id", scanHistoryId)
    .contains("metadata", { central_idempotency_key: idempotencyKey })
    .select("id")
    .maybeSingle();
  if (updateError || !data) throw new Error("scan history update failed");
}
