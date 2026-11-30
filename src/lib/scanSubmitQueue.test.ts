import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import {
  enqueuePendingScan,
  flushScanSubmitQueue,
  getPendingScans,
  getPermanentFailures,
  getRetryableQueueSize,
  isPermanentSubmitFailure,
  registerScanQueueSessionProvider,
  removePendingScan,
  subscribeScanSubmitResolution,
  submitWithOfflineRetry,
  unregisterScanQueueSessionProvider,
} from "./scanSubmitQueue";

const CENTRAL_ORDER_ID = "550e8400-e29b-41d4-a716-446655440001";
const CENTRAL_ORDER_ID_B = "550e8400-e29b-41d4-a716-446655440099";

const dispatchPayload = {
  contract_version: "1.0",
  source_app: "barcode_app",
  order_id: CENTRAL_ORDER_ID,
  order_number: "SO-2026-0001",
  scan_type: "dispatch_gate",
  verification_type: "gate_check",
  entity_type: "order",
  barcode_value: "CTN-SO-2026-0001",
  expected_barcode: "CTN-SO-2026-0001",
  verification_status: "verified",
  scan_source: "barcode_app_gate_scan",
};

const dispatchKey = `barcode_app|dispatch_gate|CTN-SO-2026-0001|${CENTRAL_ORDER_ID}`;
const dispatchKeyB = `barcode_app|dispatch_gate|CTN-SO-2026-0001|${CENTRAL_ORDER_ID_B}`;

const session = {
  user: { id: "u1", app_metadata: { ols_roles: ["dispatch"] } },
} as unknown as Session;

const otherSession = {
  user: { id: "u2", app_metadata: { ols_roles: ["dispatch"] } },
} as unknown as Session;

const submitMock = vi.fn();

vi.mock("@/lib/data", () => ({
  isOnline: vi.fn(() => true),
  subscribeOnline: vi.fn(() => () => {}),
}));

vi.mock("@/lib/centralSubmit", () => ({
  submitCentralScan: (...args: unknown[]) => submitMock(...args),
}));

import { isOnline } from "@/lib/data";

describe("isPermanentSubmitFailure", () => {
  it("classifies authority rejections as permanent", () => {
    expect(isPermanentSubmitFailure("forbidden")).toBe(true);
    expect(isPermanentSubmitFailure("not_verified")).toBe(true);
    expect(isPermanentSubmitFailure("unauthenticated")).toBe(true);
    expect(isPermanentSubmitFailure("invalid_contract")).toBe(true);
  });

  it("does not classify network errors as permanent", () => {
    expect(isPermanentSubmitFailure("network_error")).toBe(false);
    expect(isPermanentSubmitFailure(undefined)).toBe(false);
  });
});

describe("scanSubmitQueue", () => {
  beforeEach(() => {
    localStorage.clear();
    submitMock.mockReset();
    unregisterScanQueueSessionProvider();
    vi.mocked(isOnline).mockReturnValue(true);
    vi.stubEnv("VITE_CENTRAL_SCAN_SUBMIT_ENABLED", "true");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("offline enqueue persists envelope with deterministic idempotency key", async () => {
    vi.mocked(isOnline).mockReturnValue(false);

    const r = await submitWithOfflineRetry({
      idempotencyKey: `barcode_app|dispatch_gate|CTN-SO-2026-0001|${CENTRAL_ORDER_ID}`,
      payload: dispatchPayload,
      scanHistoryId: "hist-1",
      session,
    });

    expect(r.queued).toBe(true);
    expect(r.status).toBe("retry_pending");
    expect(submitMock).not.toHaveBeenCalled();

    const pending = getPendingScans();
    expect(pending).toHaveLength(1);
    expect(pending[0].idempotencyKey).toBe(`barcode_app|dispatch_gate|CTN-SO-2026-0001|${CENTRAL_ORDER_ID}`);
    expect(pending[0].payload).toEqual(dispatchPayload);
    expect(pending[0].scanHistoryId).toBe("hist-1");
  });

  it("does not acknowledge an offline scan when durable queue storage fails", async () => {
    vi.mocked(isOnline).mockReturnValue(false);
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    try {
      const result = await submitWithOfflineRetry({ idempotencyKey: dispatchKey, payload: dispatchPayload, session });
      expect(result).toMatchObject({ ok: false, status: "failed", failureReason: "queue_storage_unavailable" });
      expect(result.queued).toBeUndefined();
      expect(submitMock).not.toHaveBeenCalled();
      expect(getPendingScans()).toHaveLength(0);
    } finally { write.mockRestore(); }
  });

  it("does not overwrite unreadable existing queue storage", async () => {
    localStorage.setItem("ols_scan_submit_queue", "{unreadable");
    vi.mocked(isOnline).mockReturnValue(false);
    const result = await submitWithOfflineRetry({ idempotencyKey: dispatchKey, payload: dispatchPayload, session });
    expect(result).toMatchObject({ ok: false, status: "failed", failureReason: "queue_storage_unavailable" });
    expect(result.queued).toBeUndefined();
    expect(localStorage.getItem("ols_scan_submit_queue")).toBe("{unreadable");
  });

  it.each([
    { ok: true, status: "submitted" as const, message: "Submitted" },
    { ok: false, duplicate: true, status: "submitted" as const, message: "Already recorded" },
  ])("preserves unreadable queue and confirmed online receipt ($message)", async (receipt) => {
    localStorage.setItem("ols_scan_submit_queue", "{unreadable");
    submitMock.mockResolvedValueOnce(receipt);
    const result = await submitWithOfflineRetry({ idempotencyKey: dispatchKey, payload: dispatchPayload, session });
    expect(result).toEqual(receipt);
    expect(localStorage.getItem("ols_scan_submit_queue")).toBe("{unreadable");
  });

  it("preserves queue storage when access is denied during confirmed cleanup", async () => {
    enqueuePendingScan({ idempotencyKey: dispatchKey, payload: dispatchPayload, session });
    const stored = localStorage.getItem("ols_scan_submit_queue");
    const receipt = { ok: true, status: "submitted", message: "Submitted" };
    submitMock.mockResolvedValueOnce(receipt);
    const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage blocked", "SecurityError");
    });
    try {
      expect(await submitWithOfflineRetry({ idempotencyKey: dispatchKey, payload: dispatchPayload, session })).toEqual(receipt);
    } finally { read.mockRestore(); }
    expect(localStorage.getItem("ols_scan_submit_queue")).toBe(stored);
  });

  it("preserves unreadable storage created during an in-flight background submission", async () => {
    enqueuePendingScan({ idempotencyKey: dispatchKey, payload: dispatchPayload, session });
    submitMock.mockImplementationOnce(async () => {
      localStorage.setItem("ols_scan_submit_queue", "{unreadable");
      return { ok: true, status: "submitted", message: "Submitted" };
    });
    expect(await flushScanSubmitQueue(session)).toMatchObject({ ok: 1, failed: 0 });
    expect(localStorage.getItem("ols_scan_submit_queue")).toBe("{unreadable");
  });

  it("does not promise online retry when a transport exception is followed by storage failure", async () => {
    submitMock.mockRejectedValueOnce(new Error("Network disconnected"));
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage blocked", "SecurityError");
    });
    try {
      const result = await submitWithOfflineRetry({ idempotencyKey: dispatchKey, payload: dispatchPayload, session });
      expect(result).toMatchObject({ ok: false, status: "failed", failureReason: "queue_storage_unavailable" });
      expect(result.queued).toBeUndefined();
    } finally { write.mockRestore(); }
  });

  it("returns missing Supabase preview without persisting a retry", async () => {
    const preview = {
      ok: false,
      status: "preview_only",
      message: "Local demonstration only — no Central submission",
      failureReason: "missing_supabase",
    };
    submitMock.mockResolvedValueOnce(preview);

    const result = await submitWithOfflineRetry({ idempotencyKey: dispatchKey, payload: dispatchPayload, session });

    expect(result).toEqual(preview);
    expect(getPendingScans()).toHaveLength(0);
  });

  it("rejects invalid contract before offline enqueue", async () => {
    vi.mocked(isOnline).mockReturnValue(false);

    const r = await submitWithOfflineRetry({
      idempotencyKey: "barcode_app|dispatch_gate|CTN-SO-2026-0001|wrong-id",
      payload: dispatchPayload,
      session,
    });

    expect(r.failureReason).toBe("invalid_contract");
    expect(r.queued).toBeUndefined();
    expect(getPendingScans()).toHaveLength(0);
  });

  it("reconnect replay drains queue on flush", async () => {
    enqueuePendingScan({
      idempotencyKey: "k-reconnect",
      payload: dispatchPayload,
      scanHistoryId: "hist-2",
      session,
    });

    submitMock.mockResolvedValueOnce({
      ok: true,
      status: "submitted",
      message: "Submitted to Central",
      centralReference: "CENTRAL-1",
    });

    const result = await flushScanSubmitQueue(session);
    expect(result.ok).toBe(1);
    expect(submitMock).toHaveBeenCalledTimes(1);
    expect(getRetryableQueueSize()).toBe(0);
  });

  it("duplicate retry removes pending item without re-submitting success", async () => {
    enqueuePendingScan({
      idempotencyKey: "k-dup",
      payload: dispatchPayload,
      session,
    });

    submitMock.mockResolvedValueOnce({
      ok: false,
      duplicate: true,
      status: "submitted",
      message: "Scan already recorded",
    });

    const result = await flushScanSubmitQueue(session);
    expect(result.ok).toBe(1);
    expect(getPendingScans()).toHaveLength(0);
  });

  it("reload recovery restores queue from localStorage", () => {
    enqueuePendingScan({
      idempotencyKey: "k-reload",
      payload: dispatchPayload,
      scanHistoryId: "hist-3",
      session,
    });

    const stored = localStorage.getItem("ols_scan_submit_queue");
    expect(stored).toBeTruthy();

    localStorage.setItem("ols_scan_submit_queue", stored!);
    const restored = getPendingScans();
    expect(restored).toHaveLength(1);
    expect(restored[0].idempotencyKey).toBe("k-reload");
  });

  it("permanent rejection is visible and not retried", async () => {
    enqueuePendingScan({
      idempotencyKey: "k-perm",
      payload: dispatchPayload,
      session,
    });

    submitMock.mockResolvedValueOnce({
      ok: false,
      status: "failed",
      message: "Dispatch or security role required",
      failureReason: "forbidden",
    });

    const flush1 = await flushScanSubmitQueue(session);
    expect(flush1.permanent).toBe(1);
    expect(getRetryableQueueSize()).toBe(0);

    const failures = getPermanentFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0].failureReason).toBe("forbidden");
    expect(failures[0].permanentFailure).toBe(true);

    submitMock.mockClear();
    const flush2 = await flushScanSubmitQueue(session);
    expect(flush2.skipped).toBe(0);
    expect(flush2.permanent).toBe(1);
    expect(submitMock).not.toHaveBeenCalled();
  });

  it("invalid_contract rejection is permanent and not silently retried", async () => {
    enqueuePendingScan({
      idempotencyKey: "k-contract",
      payload: dispatchPayload,
      session,
    });

    submitMock.mockResolvedValueOnce({
      ok: false,
      status: "failed",
      message: "Idempotency key does not match payload identity",
      failureReason: "invalid_contract",
    });

    const flush1 = await flushScanSubmitQueue(session);
    expect(flush1.permanent).toBe(1);
    expect(getRetryableQueueSize()).toBe(0);

    const failures = getPermanentFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0].failureReason).toBe("invalid_contract");
    expect(failures[0].permanentFailure).toBe(true);

    submitMock.mockClear();
    const flush2 = await flushScanSubmitQueue(session);
    expect(flush2.permanent).toBe(1);
    expect(submitMock).not.toHaveBeenCalled();
  });

  it("successful queue drain processes FIFO and empties retryable queue", async () => {
    enqueuePendingScan({
      idempotencyKey: "k-a",
      payload: dispatchPayload,
      session,
    });
    enqueuePendingScan({
      idempotencyKey: "k-b",
      payload: { ...dispatchPayload, order_id: "order-2" },
      session,
    });

    submitMock
      .mockResolvedValueOnce({ ok: true, status: "submitted", message: "ok-a" })
      .mockResolvedValueOnce({ ok: true, status: "submitted", message: "ok-b" });

    const result = await flushScanSubmitQueue(session);
    expect(result.ok).toBe(2);
    expect(getRetryableQueueSize()).toBe(0);
    expect(submitMock.mock.calls[0][0].idempotencyKey).toBe("k-a");
    expect(submitMock.mock.calls[1][0].idempotencyKey).toBe("k-b");
  });

  it("transient failure keeps item queued for a later flush", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));

    submitMock.mockResolvedValueOnce({
      ok: false,
      status: "failed",
      message: "Edge function error",
      failureReason: "edge_timeout",
    });

    const r = await submitWithOfflineRetry({
      idempotencyKey: dispatchKey,
      payload: dispatchPayload,
      session,
    });

    expect(r.queued).toBe(true);
    expect(getRetryableQueueSize()).toBe(1);

    vi.advanceTimersByTime(5_000);

    submitMock.mockResolvedValueOnce({
      ok: true,
      status: "submitted",
      message: "Submitted",
    });

    const flush = await flushScanSubmitQueue(session);
    expect(flush.ok).toBe(1);
    expect(getRetryableQueueSize()).toBe(0);

    vi.useRealTimers();
  });

  it("removePendingScan drops acknowledged envelope", () => {
    enqueuePendingScan({
      idempotencyKey: "k-remove",
      payload: dispatchPayload,
      session,
    });
    expect(getPendingScans()).toHaveLength(1);
    removePendingScan("k-remove", "u1");
    expect(getPendingScans()).toHaveLength(0);
  });

  it("persists initial online permanent rejection", async () => {
    submitMock.mockResolvedValueOnce({
      ok: false,
      status: "failed",
      message: "Dispatch or security role required",
      failureReason: "forbidden",
    });

    const r = await submitWithOfflineRetry({
      idempotencyKey: dispatchKey,
      payload: dispatchPayload,
      session,
    });

    expect(r.failureReason).toBe("forbidden");
    const failures = getPermanentFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0].idempotencyKey).toBe(dispatchKey);
    expect(failures[0].ownerUserId).toBe("u1");
  });

  it("strict FIFO: delayed oldest blocks later eligible item", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));

    submitMock.mockResolvedValueOnce({
      ok: false,
      status: "failed",
      message: "Edge function error",
      failureReason: "edge_timeout",
    });

    await submitWithOfflineRetry({
      idempotencyKey: dispatchKey,
      payload: dispatchPayload,
      session,
    });

    enqueuePendingScan({
      idempotencyKey: dispatchKeyB,
      payload: { ...dispatchPayload, order_id: CENTRAL_ORDER_ID_B },
      session,
    });

    submitMock.mockClear();
    const flush = await flushScanSubmitQueue(session);
    expect(flush.skipped).toBe(1);
    expect(submitMock).not.toHaveBeenCalled();
    expect(getPendingScans().map(e => e.idempotencyKey)).toEqual([dispatchKey, dispatchKeyB]);

    vi.useRealTimers();
  });

  it("owner mismatch cannot replay another user's queued scan", async () => {
    enqueuePendingScan({
      idempotencyKey: "k-owner-a",
      payload: dispatchPayload,
      session,
    });

    submitMock.mockClear();
    await flushScanSubmitQueue(otherSession);
    expect(submitMock).not.toHaveBeenCalled();
    expect(getPendingScans()).toHaveLength(1);
    expect(getPendingScans()[0].ownerUserId).toBe("u1");
  });

  it("same canonical key across accounts cannot overwrite or remove another owner envelope", async () => {
    enqueuePendingScan({ idempotencyKey: dispatchKey, payload: dispatchPayload, session });
    enqueuePendingScan({ idempotencyKey: dispatchKey, payload: dispatchPayload, session: otherSession });
    expect(getPendingScans()).toHaveLength(2);
    submitMock.mockResolvedValueOnce({ ok: true, status: "submitted", message: "acknowledged" });
    await flushScanSubmitQueue(otherSession);
    expect(getPendingScans()).toHaveLength(1);
    expect(getPendingScans()[0].ownerUserId).toBe("u1");
  });

  it("getRetryableQueueSize scopes to registered session owner", () => {
    enqueuePendingScan({
      idempotencyKey: "k-session",
      payload: dispatchPayload,
      session,
    });
    registerScanQueueSessionProvider(() => otherSession);
    expect(getRetryableQueueSize()).toBe(0);
    registerScanQueueSessionProvider(() => session);
    expect(getRetryableQueueSize()).toBe(1);
    unregisterScanQueueSessionProvider();
  });

  it("emits resolution when background flush succeeds", async () => {
    const resolved: Array<{ key: string; status: string }> = [];
    const off = subscribeScanSubmitResolution((key, result) => {
      resolved.push({ key, status: result.status });
    });

    enqueuePendingScan({
      idempotencyKey: "k-bg",
      payload: dispatchPayload,
      session,
    });

    submitMock.mockResolvedValueOnce({
      ok: true,
      status: "submitted",
      message: "Submitted to Central",
      centralReference: "CENTRAL-BG-1",
    });

    await flushScanSubmitQueue(session);

    expect(resolved).toEqual([{ key: "k-bg", status: "submitted" }]);
    off();
  });

  it("persists a replay rejection for its owner without notifying the newly active account", async () => {
    let currentSession = session;
    registerScanQueueSessionProvider(() => currentSession);
    enqueuePendingScan({ idempotencyKey: dispatchKey, payload: dispatchPayload, session });
    enqueuePendingScan({ idempotencyKey: dispatchKey, payload: dispatchPayload, session: otherSession });
    const listener = vi.fn();
    const off = subscribeScanSubmitResolution(listener);
    submitMock.mockImplementationOnce(async () => {
      currentSession = otherSession;
      return { ok: false, status: "failed", message: "Forbidden", failureReason: "forbidden" };
    });

    try {
      expect(await flushScanSubmitQueue(session)).toMatchObject({ permanent: 1 });
      expect(getPermanentFailures()).toMatchObject([{ ownerUserId: "u1", failureReason: "forbidden" }]);
      expect(getRetryableQueueSize()).toBe(1);
      expect(listener).not.toHaveBeenCalled();
    } finally {
      off();
    }
  });

  it("emits resolution when background flush hits permanent failure", async () => {
    const resolved: Array<{ key: string; failureReason?: string }> = [];
    const off = subscribeScanSubmitResolution((key, result) => {
      resolved.push({ key, failureReason: result.failureReason });
    });

    enqueuePendingScan({
      idempotencyKey: "k-bg-perm",
      payload: dispatchPayload,
      session,
    });

    submitMock.mockResolvedValueOnce({
      ok: false,
      status: "failed",
      message: "Dispatch or security role required",
      failureReason: "forbidden",
    });

    await flushScanSubmitQueue(session);

    expect(resolved).toEqual([{ key: "k-bg-perm", failureReason: "forbidden" }]);
    off();
  });
});
