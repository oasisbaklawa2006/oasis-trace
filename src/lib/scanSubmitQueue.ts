/**
 * Point 96 — offline / transient-network retry for governed Central scan submit.
 *
 * Persists pending scan envelopes locally (localStorage), replays with the same
 * deterministic idempotency key, bounded exponential backoff, FIFO ordering, and
 * visible permanent-authority rejection (no silent drop or duplicate submit).
 *
 * Does not invent scan success — delegates to centralSubmit + Core edge function.
 */
import type { Session } from "@supabase/supabase-js";
import { isOnline, subscribeOnline } from "@/lib/data";
import {
  submitCentralScan,
  type CentralSubmitRequest,
  type CentralSubmitResult,
} from "@/lib/centralSubmit";
import {
  isPermanentSubmitFailureReason,
  validateCentralSubmitEnvelope,
} from "@/lib/centralTraceContract";
import { errorMessage } from "@/lib/utils";
import { isReceiptReference } from "@/lib/centralScanStatus";
import { normalizeScanIdempotencyKey } from "@/lib/scanContract";

export interface PendingScanEnvelope {
  idempotencyKey: string;
  payload: Record<string, unknown>;
  scanHistoryId?: string;
  /** Immutable owner captured at enqueue time — replay only under matching session. */
  ownerUserId: string;
  enqueuedAt: number;
  attempts: number;
  nextRetryAt: number;
  lastError?: string;
  permanentFailure?: boolean;
  failureReason?: string;
}

export interface ScanSubmitQueueFlushResult {
  ok: number;
  failed: number;
  permanent: number;
  skipped: number;
}

const STORAGE_KEY = "ols_scan_submit_queue";
const MAX_ATTEMPTS = 10;
const BASE_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;
const FLUSH_INTERVAL_MS = 15_000;

type QueueListener = (size: number) => void;
type ResolutionListener = (idempotencyKey: string, result: CentralSubmitResult) => void;
const listeners = new Set<QueueListener>();
const resolutionListeners = new Set<ResolutionListener>();
let flushing = false;

export function isPermanentSubmitFailure(reason?: string): boolean {
  return isPermanentSubmitFailureReason(reason);
}

function currentOwnerId(): string | undefined {
  return sessionProvider?.()?.user?.id;
}

function notify() {
  const size = getRetryableQueueSize();
  listeners.forEach(l => l(size));
}

class QueueStorageError extends Error {}

function loadQueue(strict = false): PendingScanEnvelope[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PendingScanEnvelope[];
    if (!Array.isArray(parsed) || parsed.some(item => !item || typeof item !== "object" ||
      typeof item.idempotencyKey !== "string" || typeof item.ownerUserId !== "string")) {
      throw new QueueStorageError("Invalid scan queue storage");
    }
    return parsed;
  } catch {
    if (strict) throw new QueueStorageError("Scan queue storage cannot be read safely");
    return [];
  }
}

function saveQueue(items: PendingScanEnvelope[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    throw new QueueStorageError("Scan queue storage could not be saved");
  }
  notify();
}

function backoffMs(attempts: number): number {
  const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1));
  return exp;
}

function upsertEnvelope(req: CentralSubmitRequest): PendingScanEnvelope {
  const ownerUserId = req.session?.user?.id;
  if (!ownerUserId) {
    throw new Error("Session required to enqueue scan submission");
  }

  const queue = loadQueue(true);
  const key = normalizeScanIdempotencyKey(req.idempotencyKey);
  const matches = queue.filter(e => normalizeScanIdempotencyKey(e.idempotencyKey) === key);
  // Old localStorage snapshots may contain several padded variants of one key.
  // Reject the entire enqueue if ANY matching entry belongs to another operator.
  // Otherwise filtering duplicates below could silently delete their scan.
  if (matches.some(e => e.ownerUserId !== ownerUserId)) {
    throw new Error("Scan queue ownership conflict");
  }
  const existing = matches.find(e => !e.permanentFailure);
  if (existing && !existing.permanentFailure) {
    return existing;
  }
  const envelope: PendingScanEnvelope = {
    idempotencyKey: key,
    payload: req.payload,
    scanHistoryId: req.scanHistoryId,
    ownerUserId,
    enqueuedAt: Date.now(),
    attempts: 0,
    nextRetryAt: Date.now(),
  };
  const withoutDup = queue.filter(e => normalizeScanIdempotencyKey(e.idempotencyKey) !== key);
  withoutDup.push(envelope);
  saveQueue(withoutDup);
  return envelope;
}

/** Persist a scan envelope for later replay (idempotent on key). */
export function enqueuePendingScan(req: CentralSubmitRequest): PendingScanEnvelope {
  return upsertEnvelope(req);
}

export function removePendingScan(idempotencyKey: string, ownerUserId?: string): void {
  const queue = loadQueue(true);
  const retained = queue.filter(e => normalizeScanIdempotencyKey(e.idempotencyKey) !== normalizeScanIdempotencyKey(idempotencyKey) ||
    (ownerUserId !== undefined && e.ownerUserId !== ownerUserId));
  if (retained.length !== queue.length) saveQueue(retained);
}

export function getPendingScans(): PendingScanEnvelope[] {
  return loadQueue().slice().sort((a, b) => a.enqueuedAt - b.enqueuedAt);
}

export function getRetryableQueueSize(): number {
  const ownerId = currentOwnerId();
  return loadQueue().filter(e => {
    if (e.permanentFailure) return false;
    if (!e.ownerUserId) return false;
    if (ownerId && e.ownerUserId !== ownerId) return false;
    return true;
  }).length;
}

export function getPermanentFailures(): PendingScanEnvelope[] {
  return loadQueue().filter(e => e.permanentFailure);
}

export function subscribeScanQueue(listener: QueueListener): () => void {
  listeners.add(listener);
  listener(getRetryableQueueSize());
  return () => listeners.delete(listener);
}

/** Fired when a queued envelope is resolved (background or inline replay). */
export function subscribeScanSubmitResolution(listener: ResolutionListener): () => void {
  resolutionListeners.add(listener);
  return () => resolutionListeners.delete(listener);
}

function emitScanSubmitResolution(idempotencyKey: string, result: CentralSubmitResult) {
  resolutionListeners.forEach(l => l(idempotencyKey, result));
}

function markPermanentFailure(
  idempotencyKey: string,
  ownerUserId: string,
  result: CentralSubmitResult,
): PendingScanEnvelope | undefined {
  const queue = loadQueue(true);
  const idx = queue.findIndex(e => !e.permanentFailure && e.ownerUserId === ownerUserId && normalizeScanIdempotencyKey(e.idempotencyKey) === normalizeScanIdempotencyKey(idempotencyKey));
  if (idx < 0) return undefined;
  const updated: PendingScanEnvelope = {
    ...queue[idx],
    permanentFailure: true,
    failureReason: result.failureReason || result.message,
    lastError: result.message,
  };
  queue[idx] = updated;
  saveQueue(queue);
  return updated;
}

function recordTransientFailure(idempotencyKey: string, ownerUserId: string, message: string, readbackDeferred = false): void {
  const queue = loadQueue(true);
  const idx = queue.findIndex(e => !e.permanentFailure && e.ownerUserId === ownerUserId && normalizeScanIdempotencyKey(e.idempotencyKey) === normalizeScanIdempotencyKey(idempotencyKey));
  if (idx < 0) return;
  const item = queue[idx];
  // A deployment prerequisite is not a failed transport attempt. Poll at a bounded
  // interval, retaining the original retry budget and operator-scoped envelope.
  if (readbackDeferred) {
    queue[idx] = { ...item, lastError: message, nextRetryAt: Date.now() + MAX_BACKOFF_MS };
    saveQueue(queue);
    return;
  }
  const attempts = item.attempts + 1;
  queue[idx] = {
    ...item,
    attempts,
    lastError: message,
    nextRetryAt: Date.now() + backoffMs(attempts),
    permanentFailure: attempts >= MAX_ATTEMPTS ? true : item.permanentFailure,
    failureReason: attempts >= MAX_ATTEMPTS ? "max_attempts_exceeded" : item.failureReason,
  };
  saveQueue(queue);
}

function shouldAttemptNow(item: PendingScanEnvelope, now: number): boolean {
  if (item.permanentFailure) return false;
  return now >= item.nextRetryAt;
}

/** Only a correlated service receipt AND independent Central readback can drain the queue. */
function hasServiceReceipt(result: CentralSubmitResult, key: string): boolean {
  return (result.ok === true || result.duplicate === true) && result.status === "submitted" &&
    isReceiptReference(result.centralReference) &&
    typeof result.submittedAt === "string" && Number.isFinite(Date.parse(result.submittedAt)) &&
    result.idempotencyKey === normalizeScanIdempotencyKey(key) && result.readbackStatus === "confirmed";
}

function unconfirmedResult(result: CentralSubmitResult): CentralSubmitResult {
  if (!result.ok && !result.duplicate && result.status !== "submitted") return result;
  return {
    ok: false,
    status: "failed",
    message: "No correlated independently confirmed Central readback received",
    failureReason: "unconfirmed_receipt",
    readbackStatus: "unverified",
  };
}

/**
 * Submit now or enqueue when offline / on transient failure.
 * Success and Central duplicate both drain the pending envelope.
 */
export async function submitWithOfflineRetry(
  req: CentralSubmitRequest,
): Promise<CentralSubmitResult & { queued?: boolean }> {
  try {
    return await submitWithDurableQueue(req);
  } catch (err) {
    if (!(err instanceof QueueStorageError)) throw err;
    return { ok: false, status: "failed", message: "Local scan queue storage is unavailable; retry was not saved",
      failureReason: "queue_storage_unavailable" };
  }
}

async function submitWithDurableQueue(req: CentralSubmitRequest): Promise<CentralSubmitResult & { queued?: boolean }> {
  if (!req.session?.user) {
    return {
      ok: false,
      status: "failed",
      message: "Sign in required to submit scans",
      failureReason: "unauthenticated",
    };
  }

  const ownerUserId = req.session.user.id;
  req = { ...req, idempotencyKey: normalizeScanIdempotencyKey(req.idempotencyKey) };
  const contract = validateCentralSubmitEnvelope(req.idempotencyKey, req.payload);
  if (contract.ok === false) {
    return {
      ok: false,
      status: "failed",
      message: contract.message,
      failureReason: "invalid_contract",
    };
  }

  req = { ...req, payload: { ...contract.payload } };

  const conflict = loadQueue(true).some(e => normalizeScanIdempotencyKey(e.idempotencyKey) === req.idempotencyKey && e.ownerUserId !== ownerUserId);
  if (conflict) {
    return {
      ok: false,
      status: "failed",
      message: "A pending scan belongs to another signed-in operator",
      failureReason: "forbidden",
    };
  }

  if (!isOnline()) {
    enqueuePendingScan(req);
    return {
      ok: false,
      status: "retry_pending",
      message: "Offline — scan queued for Central submit when connectivity returns",
      queued: true,
    };
  }

  let result: CentralSubmitResult;
  try {
    result = await submitCentralScan(req);
  } catch (err: unknown) {
    enqueuePendingScan(req);
    recordTransientFailure(req.idempotencyKey, ownerUserId, errorMessage(err));
    return {
      ok: false,
      status: "retry_pending",
      message: errorMessage(err, "Network error — queued for retry"),
      failureReason: "network_error",
      queued: true,
    };
  }

  if (hasServiceReceipt(result, req.idempotencyKey)) {
    // A confirmed remote receipt remains true even if local cleanup fails.
    try { removePendingScan(req.idempotencyKey, ownerUserId); }
    catch (err) { if (!(err instanceof QueueStorageError)) throw err; }
    return result;
  }

  if (result.status === "preview_only") return result;
  result = unconfirmedResult(result);
  if (isPermanentSubmitFailure(result.failureReason)) {
    enqueuePendingScan(req);
    markPermanentFailure(req.idempotencyKey, ownerUserId, result);
    return result;
  }

  enqueuePendingScan(req);
  recordTransientFailure(req.idempotencyKey, ownerUserId, result.message, result.readbackDeferred === true);
  return {
    ...result,
    status: "retry_pending",
    queued: true,
  };
}

/**
 * Replay pending envelopes in FIFO order. Requires a live session.
 */
export async function flushScanSubmitQueue(
  session: Session | null,
): Promise<ScanSubmitQueueFlushResult> {
  if (flushing) return { ok: 0, failed: 0, permanent: 0, skipped: 0 };
  if (!session?.user || !isOnline()) return { ok: 0, failed: 0, permanent: 0, skipped: 0 };

  // A replay started with a registered auth source must stop and suppress
  // notifications after logout, even if the source is subsequently unregistered.
  const startedWithProvider = sessionProvider !== null;
  const ownerStillActive = () => !startedWithProvider && !sessionProvider || currentOwnerId() === session.user.id;
  flushing = true;
  let ok = 0;
  let failed = 0;
  let permanent = 0;
  let skipped = 0;

  try {
    const now = Date.now();
    const queue = loadQueue(true).slice().sort((a, b) => a.enqueuedAt - b.enqueuedAt);

    for (const item of queue) {
      if (!ownerStillActive()) break;
      if (item.permanentFailure) {
        permanent++;
        continue;
      }
      if (!item.ownerUserId || item.ownerUserId !== session.user.id) {
        continue;
      }
      if (!shouldAttemptNow(item, now)) {
        skipped++;
        break;
      }

      const req: CentralSubmitRequest = {
        idempotencyKey: normalizeScanIdempotencyKey(item.idempotencyKey),
        payload: item.payload,
        scanHistoryId: item.scanHistoryId,
        session,
      };

      let result: CentralSubmitResult;
      try {
        result = await submitCentralScan(req);
      } catch (err: unknown) {
        recordTransientFailure(item.idempotencyKey, session.user.id, errorMessage(err));
        failed++;
        break;
      }

      if (hasServiceReceipt(result, item.idempotencyKey)) {
        ok++;
        let cleanupFailed = false;
        try { removePendingScan(item.idempotencyKey, item.ownerUserId); }
        catch (err) {
          if (!(err instanceof QueueStorageError)) throw err;
          failed++;
          cleanupFailed = true;
        }
        // Confirmed remote evidence must reach the active owner even when
        // local storage cannot be cleaned. Do not replay further entries.
        if (ownerStillActive()) emitScanSubmitResolution(req.idempotencyKey, result);
        if (cleanupFailed) break;
        continue;
      }

      result = unconfirmedResult(result);
      if (isPermanentSubmitFailure(result.failureReason)) {
        markPermanentFailure(item.idempotencyKey, session.user.id, result);
        if (ownerStillActive()) emitScanSubmitResolution(req.idempotencyKey, result);
        permanent++;
        continue;
      }

      recordTransientFailure(item.idempotencyKey, session.user.id, result.message, result.readbackDeferred === true);
      failed++;
      break;
    }
  } catch (err) {
    if (!(err instanceof QueueStorageError)) throw err;
    failed++;
  } finally {
    flushing = false;
  }

  return { ok, failed, permanent, skipped };
}

let sessionProvider: (() => Session | null) | null = null;

/** Register auth session source for reconnect / interval auto-flush. */
export function registerScanQueueSessionProvider(provider: () => Session | null) {
  sessionProvider = provider;
  notify();
}

/** Clear session provider on unmount/logout to prevent stale-session replay. */
export function unregisterScanQueueSessionProvider() {
  sessionProvider = null;
  notify();
}

// Auto-replay on reconnect + periodic flush while retryable items remain.
if (typeof window !== "undefined") {
  subscribeOnline((online) => {
    if (online && sessionProvider) {
      void flushScanSubmitQueue(sessionProvider());
    }
  });

  setInterval(() => {
    if (getRetryableQueueSize() > 0 && sessionProvider) {
      void flushScanSubmitQueue(sessionProvider());
    }
  }, FLUSH_INTERVAL_MS);
}
