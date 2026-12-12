import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { submitCentralScan, retryCentralScan } from "./centralSubmit";
import type { Session } from "@supabase/supabase-js";
import { listTable, updateRow } from "@/lib/data";

const backend = vi.hoisted(() => ({ configured: false, invoke: vi.fn() }));
vi.mock("@/lib/supabase", () => ({
  get supabaseConfigured() { return backend.configured; },
  get supabase() { return backend.configured ? { functions: { invoke: backend.invoke } } : null; },
}));

vi.mock("@/lib/data", () => ({
  listTable: vi.fn(async () => []),
  updateRow: vi.fn(async () => ({})),
}));

const dispatchPayload = {
  source_app: "barcode_app",
  order_id: "550e8400-e29b-41d4-a716-446655440001",
  order_number: "SO-2026-0001",
  scan_type: "dispatch_gate",
  verification_type: "gate_check",
  entity_type: "order",
  barcode_value: "CTN-SO-2026-0001",
  expected_barcode: "CTN-SO-2026-0001",
  verification_status: "verified",
  scan_source: "barcode_app_gate_scan",
};

const session = {
  user: { id: "u1", app_metadata: { ols_roles: ["dispatch"] } },
} as unknown as Session;

describe("submitCentralScan", () => {
  beforeEach(() => {
    localStorage.clear();
    backend.configured = false;
    backend.invoke.mockReset();
    vi.mocked(listTable).mockClear();
    vi.mocked(updateRow).mockClear();
    vi.stubEnv("VITE_CENTRAL_SCAN_SUBMIT_ENABLED", "true");
    vi.stubEnv("VITE_CENTRAL_SCAN_READBACK_ENABLED", "true");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("blocks unauthenticated submit", async () => {
    const r = await submitCentralScan({
      idempotencyKey: "k1",
      payload: dispatchPayload,
      session: null,
    });
    expect(r.ok).toBe(false);
    expect(r.failureReason).toBe("unauthenticated");
  });

  it("blocks without dispatch/security role", async () => {
    const r = await submitCentralScan({
      idempotencyKey: "k2",
      payload: dispatchPayload,
      session: { user: { id: "u2", app_metadata: { ols_roles: ["production"] } } } as unknown as Session,
    });
    expect(r.ok).toBe(false);
    expect(r.failureReason).toBe("forbidden");
  });

  it("blocks non-verified payload", async () => {
    const r = await submitCentralScan({
      idempotencyKey: "barcode_app|dispatch_gate|CTN-SO-2026-0001|550e8400-e29b-41d4-a716-446655440001",
      payload: { ...dispatchPayload, verification_status: "mismatch" },
      session,
    });
    expect(r.ok).toBe(false);
    expect(r.failureReason).toBe("not_verified");
  });

  it("blocks invalid contract envelope (idempotency mismatch)", async () => {
    const r = await submitCentralScan({
      idempotencyKey: "wrong-key",
      payload: dispatchPayload,
      session,
    });
    expect(r.ok).toBe(false);
    expect(r.failureReason).toBe("invalid_contract");
  });

  it("blocks malformed payload missing order_id", async () => {
    const { order_id: _, ...bad } = dispatchPayload;
    const r = await submitCentralScan({
      idempotencyKey: "k-malformed",
      payload: bad,
      session,
    });
    expect(r.ok).toBe(false);
    expect(r.failureReason).toBe("invalid_contract");
  });

  const key = "barcode_app|dispatch_gate|CTN-SO-2026-0001|550e8400-e29b-41d4-a716-446655440001";
  const request = { idempotencyKey: key, payload: dispatchPayload, session, scanHistoryId: "hist-1" };
  const receipt = { ok: true, status: "submitted", readback_state: "confirmed", idempotency_key: key, central_reference: "550e8400-e29b-41d4-a716-446655440099", submitted_at: "2026-11-29T00:00:00Z" };

  const confirmed = { ...receipt, readback_state: "confirmed" };
  function mockSubmitWithReadback(submitData: unknown, submitError: unknown = null) {
    backend.invoke.mockImplementation(async (_name: string, options: { body: { action?: string } }) =>
      options.body.action === "readback"
        ? { data: confirmed, error: null }
        : { data: submitData, error: submitError },
    );
  }

  it.each(["lower", "upper"])("uses the same canonical order UUID in submit and readback: %s", async (variant) => {
    backend.configured = true;
    const orderId = variant === "upper" ? `  ${dispatchPayload.order_id.toUpperCase()}  ` : dispatchPayload.order_id;
    const legacyKey = key.replace(dispatchPayload.order_id, orderId);
    mockSubmitWithReadback(receipt);
    expect(await submitCentralScan({ ...request, idempotencyKey: legacyKey,
      payload: { ...dispatchPayload, order_id: orderId } })).toMatchObject({
      ok: true, status: "submitted", idempotencyKey: key, readbackStatus: "confirmed",
    });
    expect(backend.invoke).toHaveBeenNthCalledWith(1, "submit-central-scan", {
      body: { idempotency_key: key, payload: dispatchPayload, scan_history_id: "hist-1" },
    });
    expect(backend.invoke).toHaveBeenNthCalledWith(2, "submit-central-scan", {
      body: { action: "readback", idempotency_key: key },
    });
  });

  it("keeps demonstration mode preview-only even on retry", async () => {
    const first = await submitCentralScan(request);
    expect(first).toMatchObject({ ok: false, status: "preview_only" });
    expect(first.centralReference).toBeUndefined();
    const retry = await retryCentralScan(request);
    expect(retry).toMatchObject({ ok: false, status: "preview_only" });
    expect(retry.duplicate).toBeUndefined();
    expect(backend.invoke).not.toHaveBeenCalled();
  });

  it("ignores historical mock submissions when retrying with a configured backend", async () => {
    localStorage.setItem("ols_central_scan_submissions_mock", JSON.stringify({ [key]: { status: "submitted" } }));
    backend.configured = true;
    mockSubmitWithReadback(receipt);
    const r = await submitCentralScan({ ...request, idempotencyKey: `  ${key}  ` });
    expect(r).toMatchObject({ ok: true, status: "submitted", centralReference: receipt.central_reference });
    expect(backend.invoke).toHaveBeenCalledWith("submit-central-scan", expect.objectContaining({ body: expect.objectContaining({ idempotency_key: key }) }));
  });

  it.each([
    null,
    { ...receipt, dry_run: true },
    { ...receipt, central_reference: "DRY-RUN-123" },
    { ...receipt, central_reference: "\u00a0dry run 123" },
    { ...receipt, central_reference: "DRY_run-123" },
    { ...receipt, idempotency_key: "another-scan" },
    { ...receipt, central_reference: "MOCK-CENTRAL-123" },
    { ...receipt, central_reference: "CENTRAL-123" },
    { ...receipt, central_reference: "central-123-extra" },
    { ...receipt, central_reference: "fake-123" },
    { ...receipt, central_reference: "synthetic-123" },
    { ...receipt, central_reference: "mock-123" },
    { ...receipt, central_reference: "preview-123" },
    { ...receipt, central_reference: "test_receipt-123" },
    { ...receipt, central_reference: " CS-valid" },
    { ...receipt, central_reference: "CS-valid\u00a0" },
    { ...receipt, central_reference: "X".repeat(256) },
    { ...receipt, central_reference: "😀".repeat(256) },
    { ...receipt, central_reference: "" },
    { ...receipt, idempotency_key: undefined },
    { ...receipt, central_reference: undefined },
    { ...receipt, submitted_at: undefined },
    { ...receipt, status: "retry_pending" },
    { duplicate: true, status: "submitted" },
  ])("rejects an unconfirmed or synthetic receipt: %j", async data => {
    backend.configured = true;
    backend.invoke.mockResolvedValue({ data, error: null });
    const r = await submitCentralScan(request);
    expect(r).toMatchObject({ ok: false, status: "failed", failureReason: "unconfirmed_receipt" });
    expect(r.duplicate).toBeUndefined();
  });

  it("accepts an explicit duplicate only with a committed receipt", async () => {
    backend.configured = true;
    mockSubmitWithReadback({ ...receipt, ok: false, duplicate: true });
    expect(await submitCentralScan(request)).toMatchObject({ ok: false, duplicate: true, status: "submitted", centralReference: receipt.central_reference });
  });

  it("accepts a verified duplicate from an HTTP 409 only with an explicit receipt", async () => {
    backend.configured = true;
    mockSubmitWithReadback(null, { message: "Conflict", context: new Response(JSON.stringify({ ...receipt, ok: false, duplicate: true }), { status: 409 }) });
    expect(await submitCentralScan(request)).toMatchObject({ ok: false, duplicate: true, status: "submitted" });
  });

  it("reconciles a duplicate only after independent owner-scoped readback", async () => {
    backend.configured = true;
    vi.mocked(listTable).mockResolvedValueOnce([{ id: "hist-1", metadata: { retained: true } }]);
    mockSubmitWithReadback({ ...receipt, ok: false, duplicate: true });
    expect(await submitCentralScan(request)).toMatchObject({ duplicate: true, idempotencyKey: key, readbackStatus: "confirmed" });
    expect(updateRow).toHaveBeenCalledWith("ols_scan_history", "hist-1", {
      metadata: expect.objectContaining({
        retained: true,
        central_reference: receipt.central_reference,
        central_idempotency_key: key,
        central_readback_status: "confirmed",
        central_failure_reason: null,
      }),
    });
  });

  it.each(["disabled", "legacy"])("keeps the receipt queued without probing an uncertified endpoint: %s", async (scenario) => {
    backend.configured = true;
    if (scenario === "disabled") vi.stubEnv("VITE_CENTRAL_SCAN_READBACK_ENABLED", "false");
    backend.invoke.mockResolvedValueOnce({ data: scenario === "legacy"
      ? { ...receipt, readback_state: undefined } : receipt, error: null });
    expect(await submitCentralScan(request)).toMatchObject({
      ok: false, status: "retry_pending", failureReason: "unconfirmed_readback", readbackStatus: "unverified", readbackDeferred: true,
    });
    expect(backend.invoke).toHaveBeenCalledTimes(1);
  });

  it("does not acknowledge a valid-looking service receipt without independently confirmed readback", async () => {
    backend.configured = true;
    backend.invoke.mockResolvedValueOnce({ data: receipt, error: null })
      .mockResolvedValueOnce({ data: { ...receipt, readback_state: "unverified" }, error: null });
    const r = await submitCentralScan(request);
    expect(r).toMatchObject({ ok: false, failureReason: "unconfirmed_readback", readbackStatus: "unverified" });
    expect(r.readbackDeferred).toBeUndefined();
    expect(updateRow).not.toHaveBeenCalledWith("ols_scan_history", "hist-1", {
      metadata: expect.objectContaining({ central_sync_status: "submitted" }),
    });
  });

  it("rejects mismatched readback correlation despite an initially valid submission receipt", async () => {
    backend.configured = true;
    backend.invoke.mockResolvedValueOnce({ data: receipt, error: null })
      .mockResolvedValueOnce({ data: { ...confirmed, central_reference: "CS-other" }, error: null });
    expect(await submitCentralScan(request)).toMatchObject({ ok: false, failureReason: "unconfirmed_readback" });
  });

  it.each([[401, "unauthenticated"], [403, "forbidden"], [400, "invalid_request"], [409, "idempotency_conflict"]] as const)(
    "classifies HTTP %s as an authority or contract failure", async (status, failureReason) => {
      backend.configured = true;
      backend.invoke.mockResolvedValue({ data: null, error: {
        message: "Edge function returned a non-2xx status",
        context: new Response("{}", { status }),
      } });
      expect(await submitCentralScan(request)).toMatchObject({ ok: false, status: "failed", failureReason });
    },
  );

  it.each([
    { app_metadata: {}, user_metadata: { ols_roles: ["admin"] } },
    { app_metadata: { ols_roles: ["buyer"] }, user_metadata: { ols_roles: ["security"] } },
    { app_metadata: { ols_roles: "admin" }, user_metadata: { ols_roles: ["dispatch"] } },
  ])("rejects untrusted or malformed client roles without an Edge invocation: %j", async metadata => {
    backend.configured = true;
    const forged = { user: { id: "u2", ...metadata } } as unknown as Session;
    expect(await submitCentralScan({ ...request, session: forged })).toMatchObject({ ok: false, failureReason: "forbidden" });
    expect(backend.invoke).not.toHaveBeenCalled();
  });

  it("does not let caller-editable roles revoke an eligible trusted role", async () => {
    backend.configured = true;
    mockSubmitWithReadback(receipt);
    const trusted = { user: { id: "u1", app_metadata: { ols_roles: ["security"] }, user_metadata: { ols_roles: ["buyer"] } } } as unknown as Session;
    expect(await submitCentralScan({ ...request, session: trusted })).toMatchObject({ ok: true, readbackStatus: "confirmed" });
  });

  it.each([false, undefined])("rejects a success-shaped non-duplicate HTTP 409 (%s)", async duplicate => {
    backend.configured = true;
    vi.mocked(listTable).mockResolvedValueOnce([{ id: "hist-1", metadata: { retained: true } }]);
    backend.invoke.mockResolvedValueOnce({ data: null, error: {
      message: "Conflict",
      context: new Response(JSON.stringify({ ...receipt, duplicate }), { status: 409 }),
    } });
    expect(await submitCentralScan(request)).toMatchObject({ ok: false, status: "failed", failureReason: "idempotency_conflict" });
    expect(backend.invoke).toHaveBeenCalledTimes(1);
    expect(updateRow).not.toHaveBeenCalledWith("ols_scan_history", "hist-1", {
      metadata: expect.objectContaining({ central_sync_status: "submitted" }),
    });
  });

  it("never converts a failed response into a submitted status", async () => {
    backend.configured = true;
    backend.invoke.mockResolvedValue({ data: { ...receipt, ok: false }, error: null });
    expect(await submitCentralScan(request)).toMatchObject({ ok: false, status: "failed" });
  });

  it("keeps transport errors retryable with the same key", async () => {
    backend.configured = true;
    backend.invoke.mockResolvedValueOnce({ data: null, error: { message: "network timeout" } })
      .mockResolvedValueOnce({ data: receipt, error: null })
      .mockResolvedValueOnce({ data: confirmed, error: null });
    expect(await submitCentralScan(request)).toMatchObject({ ok: false, status: "failed" });
    expect(await retryCentralScan(request)).toMatchObject({ ok: true, status: "submitted" });
    expect(backend.invoke.mock.calls.map(call => call[1].body.idempotency_key)).toEqual([key, key, key]);
  });
});
