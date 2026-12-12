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

function serviceReceipt(key: string, duplicate = false) {
  return {
    ok: !duplicate,
    duplicate,
    status: "submitted",
    message: "Service receipt",
    centralReference: "550e8400-e29b-41d4-a716-446655440098",
    submittedAt: "2026-11-29T00:00:00Z",
    idempotencyKey: key,
    readbackStatus: "confirmed",
  };
}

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
    vi.restoreAllMocks();
    unregisterScanQueueSessionProvider();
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

    submitMock.mockResolvedValueOnce(serviceReceipt("k-reconnect"));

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

    submitMock.mockResolvedValueOnce(serviceReceipt("k-dup", true));

    const result = await flushScanSubmitQueue(session);
    expect(result.ok).toBe(1);
    expect(getPendingScans()).toHaveLength(0);
  });

  it.each([
    { ...serviceReceipt(dispatchKey, true), centralReference: undefined },
    { ...serviceReceipt(dispatchKey), idempotencyKey: dispatchKeyB },
    { ...serviceReceipt(dispatchKey), submittedAt: undefined },
    { ...serviceReceipt(dispatchKey), readbackStatus: "unverified" },
    { ...serviceReceipt(dispatchKey), centralReference: "fake-123" },
    { ...serviceReceipt(dispatchKey), centralReference: "synthetic-123" },
    { ...serviceReceipt(dispatchKey), centralReference: "CS-valid " },
    { ...serviceReceipt(dispatchKey), centralReference: "X".repeat(256) },
  ])("retains a pending scan when receipt is unconfirmed: %j", async (response) => {
    enqueuePendingScan({ idempotencyKey: dispatchKey, payload: dispatchPayload, session });
    submitMock.mockResolvedValueOnce(response);
    const result = await flushScanSubmitQueue(session);
    expect(result.ok).toBe(0);
    expect(result.failed).toBe(1);
    expect(getPendingScans()).toHaveLength(1);
    expect(getPendingScans()[0].attempts).toBe(1);
  });

  it("normalizes padded keys and prevents a second operator replacing the queued envelope", async () => {
    vi.mocked(isOnline).mockReturnValue(false);
    await submitWithOfflineRetry({ idempotencyKey: `  ${dispatchKey}  `, payload: dispatchPayload, session });
    await submitWithOfflineRetry({ idempotencyKey: dispatchKey, payload: dispatchPayload, session });
    vi.mocked(isOnline).mockReturnValue(true);
    const other = await submitWithOfflineRetry({ idempotencyKey: dispatchKey, payload: dispatchPayload, session: otherSession });
    expect(other.failureReason).toBe("forbidden");
    expect(submitMock).not.toHaveBeenCalled();
    expect(getPendingScans()).toHaveLength(1);
    expect(getPendingScans()[0]).toMatchObject({ idempotencyKey: dispatchKey, ownerUserId: "u1" });
  });

  it("preserves all cross-operator entries when legacy padded keys collide", () => {
    const legacy = [
      { idempotencyKey: ` ${dispatchKey} `, payload: dispatchPayload,
        ownerUserId: "u1", enqueuedAt: 1, attempts: 10, nextRetryAt: 1, permanentFailure: true },
      { idempotencyKey: dispatchKey, payload: dispatchPayload,
        ownerUserId: "u2", enqueuedAt: 2, attempts: 0, nextRetryAt: 2 },
    ];
    localStorage.setItem("ols_scan_submit_queue", JSON.stringify(legacy));
    expect(() => enqueuePendingScan({ idempotencyKey: dispatchKey, payload: dispatchPayload, session }))
      .toThrow("Scan queue ownership conflict");
    expect(getPendingScans()).toEqual(legacy);
  });

  it.each(["permanent", "transient", "exception"])("scopes legacy collision failure to replay owner: %s", async (kind) => {
    const foreign = { idempotencyKey: ` ${dispatchKey.replace(CENTRAL_ORDER_ID, CENTRAL_ORDER_ID.toUpperCase())} `, payload: dispatchPayload,
      ownerUserId: "u1", enqueuedAt: 1, attempts: 3, nextRetryAt: 1 };
    const own = { idempotencyKey: dispatchKey, payload: dispatchPayload,
      ownerUserId: "u2", enqueuedAt: 2, attempts: 0, nextRetryAt: 2 };
    localStorage.setItem("ols_scan_submit_queue", JSON.stringify([foreign, own]));
    if (kind === "exception") submitMock.mockRejectedValueOnce(new Error("network"));
    else submitMock.mockResolvedValueOnce({ ok: false, status: "failed",
      message: "failure", failureReason: kind === "permanent" ? "forbidden" : "network_error" });
    await flushScanSubmitQueue(otherSession);
    const pending = getPendingScans();
    expect(pending[0]).toEqual(foreign);
    expect(pending[1]).toMatchObject(kind === "permanent"
      ? { ownerUserId: "u2", permanentFailure: true, failureReason: "forbidden" }
      : { ownerUserId: "u2", attempts: 1, lastError: expect.any(String) });
  });

  it.each(["permanent", "transient", "exception"])("updates the active alias rather than the same-owner failed alias: %s", async (kind) => {
    const archived = { idempotencyKey: ` ${dispatchKey.replace(CENTRAL_ORDER_ID, CENTRAL_ORDER_ID.toUpperCase())} `, payload: dispatchPayload,
      ownerUserId: "u2", enqueuedAt: 1, attempts: 10, nextRetryAt: 1,
      permanentFailure: true, failureReason: "archived" };
    const active = { idempotencyKey: dispatchKey, payload: dispatchPayload,
      ownerUserId: "u2", enqueuedAt: 2, attempts: 0, nextRetryAt: 2 };
    localStorage.setItem("ols_scan_submit_queue", JSON.stringify([archived, active]));
    if (kind === "exception") submitMock.mockRejectedValueOnce(new Error("network"));
    else submitMock.mockResolvedValueOnce({ ok: false, status: "failed",
      message: "failure", failureReason: kind === "permanent" ? "idempotency_conflict" : "network_error" });
    await flushScanSubmitQueue(otherSession);
    const pending = getPendingScans();
    expect(pending[0]).toEqual(archived);
    expect(pending[1]).toMatchObject(kind === "permanent"
      ? { ownerUserId: "u2", permanentFailure: true, failureReason: "idempotency_conflict" }
      : { ownerUserId: "u2", attempts: 1, lastError: expect.any(String) });
  });

  it("drains only the replay owner after a canonical receipt for a legacy uppercase order UUID", async () => {
    const foreign = { idempotencyKey: dispatchKey, payload: dispatchPayload,
      ownerUserId: "u1", enqueuedAt: 1, attempts: 0, nextRetryAt: 1 };
    const own = { idempotencyKey: dispatchKey.replace(CENTRAL_ORDER_ID, CENTRAL_ORDER_ID.toUpperCase()),
      payload: { ...dispatchPayload, order_id: CENTRAL_ORDER_ID.toUpperCase() },
      ownerUserId: "u2", enqueuedAt: 2, attempts: 0, nextRetryAt: 2 };
    localStorage.setItem("ols_scan_submit_queue", JSON.stringify([foreign, own]));
    submitMock.mockResolvedValueOnce(serviceReceipt(dispatchKey));
    const result = await flushScanSubmitQueue(otherSession);
    expect(result.ok).toBe(1);
    expect(submitMock).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: dispatchKey, session: otherSession }));
    expect(getPendingScans()).toEqual([foreign]);
  });

  it.each(["success", "permanent"])("emits canonical settlement keys for legacy aliases: %s", async (kind) => {
    const legacy = { idempotencyKey: `  ${dispatchKey.replace(CENTRAL_ORDER_ID, CENTRAL_ORDER_ID.toUpperCase())}  `,
      payload: dispatchPayload, ownerUserId: "u1", enqueuedAt: 1, attempts: 0, nextRetryAt: 1 };
    localStorage.setItem("ols_scan_submit_queue", JSON.stringify([legacy]));
    const resolved = vi.fn();
    const unsubscribe = subscribeScanSubmitResolution(resolved);
    try {
      const response = kind === "success" ? serviceReceipt(dispatchKey) :
        { ok: false, status: "failed", message: "Conflict", failureReason: "idempotency_conflict" };
      submitMock.mockResolvedValueOnce(response);
      await flushScanSubmitQueue(session);
      expect(resolved).toHaveBeenCalledTimes(1);
      expect(resolved).toHaveBeenCalledWith(dispatchKey, response);
    } finally {
      unsubscribe();
    }
  });

  it("defers rollout-blocked receipts in both queue paths without exhausting retries", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
      const deferred = { ok: false, status: "retry_pending", message: "Readback rollout unavailable",
        failureReason: "unconfirmed_readback", readbackStatus: "unverified", readbackDeferred: true };
      submitMock.mockResolvedValue(deferred);
      const req = { idempotencyKey: dispatchKey, payload: dispatchPayload, session };
      expect(await submitWithOfflineRetry(req)).toMatchObject({ queued: true, readbackDeferred: true });
      expect(getPendingScans()[0]).toMatchObject({ attempts: 0, nextRetryAt: Date.now() + 60_000 });
      for (let i = 0; i < 12; i++) {
        vi.setSystemTime(Date.now() + 60_000);
        await flushScanSubmitQueue(session);
        expect(getPendingScans()[0]).toMatchObject({ attempts: 0, nextRetryAt: Date.now() + 60_000 });
        expect(getPermanentFailures()).toHaveLength(0);
      }
      expect(submitMock).toHaveBeenCalledTimes(13);
      vi.setSystemTime(Date.now() + 60_000);
      submitMock.mockResolvedValueOnce(serviceReceipt(dispatchKey));
      expect(await flushScanSubmitQueue(session)).toMatchObject({ ok: 1 });
      expect(getPendingScans()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("still exhausts the retry budget for genuine transport errors", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
      submitMock.mockResolvedValue({ ok: false, status: "failed", message: "Timeout", failureReason: "network_error" });
      await submitWithOfflineRetry({ idempotencyKey: dispatchKey, payload: dispatchPayload, session });
      for (let i = 1; i < 10; i++) {
        vi.setSystemTime(Date.now() + 60_000);
        await flushScanSubmitQueue(session);
      }
      expect(getPermanentFailures()[0]).toMatchObject({ attempts: 10, failureReason: "max_attempts_exceeded" });
    } finally {
      vi.useRealTimers();
    }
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
      .mockResolvedValueOnce(serviceReceipt("k-a"))
      .mockResolvedValueOnce(serviceReceipt("k-b"));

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

    submitMock.mockResolvedValueOnce(serviceReceipt(dispatchKey));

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
    removePendingScan("k-remove");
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

    submitMock.mockResolvedValueOnce(serviceReceipt("k-bg"));

    await flushScanSubmitQueue(session);

    expect(resolved).toEqual([{ key: "k-bg", status: "submitted" }]);
    off();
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

describe("preserved WA-18 queue durability", () => {
  const storageKey = "ols_scan_submit_queue";
  const request = { idempotencyKey: dispatchKey, payload: dispatchPayload, session };
  beforeEach(() => {
    localStorage.clear();
    submitMock.mockReset();
    unregisterScanQueueSessionProvider();
    vi.mocked(isOnline).mockReturnValue(true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    unregisterScanQueueSessionProvider();
  });

  it("does not promise offline retry when storage quota is exhausted", async () => {
    vi.mocked(isOnline).mockReturnValue(false);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Quota", "QuotaExceededError"); });
    expect(await submitWithOfflineRetry(request)).toMatchObject({ ok: false, status: "failed", failureReason: "queue_storage_unavailable" });
    expect(submitMock).not.toHaveBeenCalled();
    expect(getPendingScans()).toHaveLength(0);
  });

  it.each(["{unreadable", "{}", "[null]"])("preserves malformed queue storage %s", async raw => {
    localStorage.setItem(storageKey, raw);
    vi.mocked(isOnline).mockReturnValue(false);
    const result = await submitWithOfflineRetry(request);
    expect(result.failureReason).toBe("queue_storage_unavailable");
    expect(result.queued).toBeUndefined();
    expect(localStorage.getItem(storageKey)).toBe(raw);
    expect(submitMock).not.toHaveBeenCalled();
  });

  it("does not promise a retry after network and storage failure", async () => {
    submitMock.mockRejectedValueOnce(new Error("disconnected"));
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Blocked", "SecurityError"); });
    const result = await submitWithOfflineRetry(request);
    expect(result).toMatchObject({ ok: false, status: "failed", failureReason: "queue_storage_unavailable" });
    expect(result.queued).toBeUndefined();
  });

  it("preserves unreadable storage created while an independently confirmed receipt is in flight", async () => {
    registerScanQueueSessionProvider(() => session);
    enqueuePendingScan(request);
    const listener = vi.fn();
    const off = subscribeScanSubmitResolution(listener);
    try {
      submitMock.mockImplementationOnce(async () => {
        localStorage.setItem(storageKey, "{unreadable");
        return serviceReceipt(dispatchKey);
      });
      expect(await flushScanSubmitQueue(session)).toMatchObject({ ok: 1, failed: 1 });
      expect(localStorage.getItem(storageKey)).toBe("{unreadable");
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(dispatchKey, serviceReceipt(dispatchKey));
    } finally { off(); }
  });

  it("keeps a confirmed inline receipt true without overwriting unreadable storage", async () => {
    enqueuePendingScan(request);
    submitMock.mockImplementationOnce(async () => {
      localStorage.setItem(storageKey, "{unreadable");
      return serviceReceipt(dispatchKey);
    });
    expect(await submitWithOfflineRetry(request)).toEqual(serviceReceipt(dispatchKey));
    expect(localStorage.getItem(storageKey)).toBe("{unreadable");
  });

  it("does not queue a missing-backend preview", async () => {
    const preview = { ok: false, status: "preview_only", message: "No Central backend", failureReason: "missing_supabase" };
    submitMock.mockResolvedValueOnce(preview);
    expect(await submitWithOfflineRetry(request)).toEqual(preview);
    expect(getPendingScans()).toHaveLength(0);
  });

  it("keeps owner-scoped conflict and suppresses replay notification after account switch", async () => {
    let active = session;
    registerScanQueueSessionProvider(() => active);
    enqueuePendingScan(request);
    expect(() => enqueuePendingScan({ ...request, session: otherSession })).toThrow("Scan queue ownership conflict");
    const listener = vi.fn();
    const off = subscribeScanSubmitResolution(listener);
    try {
      submitMock.mockImplementationOnce(async () => {
        active = otherSession;
        return { ok: false, status: "failed", message: "Conflict", failureReason: "idempotency_conflict" };
      });
      expect(await flushScanSubmitQueue(session)).toMatchObject({ permanent: 1 });
      expect(getPermanentFailures()).toMatchObject([{ ownerUserId: "u1", failureReason: "idempotency_conflict" }]);
      expect(listener).not.toHaveBeenCalled();
    } finally { off(); }
  });
});

it("does not emit a prior owner's receipt after logout unregisters the session provider", async () => {
  localStorage.clear();
  submitMock.mockReset();
  vi.mocked(isOnline).mockReturnValue(true);
  registerScanQueueSessionProvider(() => session);
  enqueuePendingScan({ idempotencyKey: dispatchKey, payload: dispatchPayload, session });
  const listener = vi.fn();
  const off = subscribeScanSubmitResolution(listener);
  try {
    submitMock.mockImplementationOnce(async () => {
      unregisterScanQueueSessionProvider();
      return serviceReceipt(dispatchKey);
    });
    expect(await flushScanSubmitQueue(session)).toMatchObject({ ok: 1, failed: 0 });
    expect(listener).not.toHaveBeenCalled();
  } finally {
    off();
    unregisterScanQueueSessionProvider();
    localStorage.clear();
  }
});
