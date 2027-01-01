// Data layer for OASIS LABEL STUDIO.
// Live mode is fail-closed. When Supabase is configured, read/write failures
// (network, timeout, missing table, RLS denial) are surfaced and never switch
// to local demo data. Demo storage is available only when Supabase is explicitly
// not configured. Adds: timeout, retry-on-network, friendly duplicate handling,
// online/offline detection.
import { endRead, startRead } from "@/lib/loadStatus";
import { liveInsert, liveUpdate } from "@/lib/liveWrites";
import { supabase, supabaseConfigured } from "./supabase";
import { demo } from "./demoStore";
import { errorMessage } from "./utils";

type DataError = { message?: string; code?: string };

type DataMode = "live" | "demo" | "error";
type ModeListener = (mode: DataMode, lastError?: string) => void;
const listeners = new Set<ModeListener>();
let currentMode: DataMode | "unknown" = "unknown";
let lastError: string | undefined;

function setMode(mode: DataMode, err?: string) {
  if (mode !== currentMode || err !== lastError) {
    currentMode = mode;
    lastError = err;
    listeners.forEach(l => l(mode, err));
  }
}

export function subscribeMode(l: ModeListener): () => void {
  listeners.add(l);
  if (currentMode !== "unknown") l(currentMode, lastError);
  return () => listeners.delete(l);
}

export function getMode() { return currentMode; }
export function getLastError() { return lastError; }

/** True when reads/writes target live Supabase (not demo fallback). */
export function isAuthoritativeLiveSource(): boolean {
  return supabaseConfigured && getMode() === "live";
}

// ---------- Online/offline ----------
type OnlineListener = (online: boolean) => void;
const onlineListeners = new Set<OnlineListener>();
if (typeof window !== "undefined") {
  window.addEventListener("online", () => onlineListeners.forEach(l => l(true)));
  window.addEventListener("offline", () => onlineListeners.forEach(l => l(false)));
}
export function subscribeOnline(l: OnlineListener): () => void {
  onlineListeners.add(l);
  if (typeof navigator !== "undefined") l(navigator.onLine);
  return () => onlineListeners.delete(l);
}
export function isOnline() { return typeof navigator === "undefined" ? true : navigator.onLine; }

// ---------- Helpers ----------
const TIMEOUT_MS = 10_000;
function withTimeout<T>(p: PromiseLike<T>, ms = TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Supabase request timeout")), ms);
    Promise.resolve(p).then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}
async function withRetry<T>(fn: () => Promise<T>, attempts = 2): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i <= attempts; i++) {
    try { return await fn(); } catch (e: unknown) {
      lastErr = e;
      const msg = errorMessage(e, "").toLowerCase();
      const transient = msg.includes("timeout") || msg.includes("network") || msg.includes("fetch");
      if (!transient || i === attempts) break;
      await new Promise(r => setTimeout(r, 250 * (i + 1)));
    }
  }
  throw lastErr;
}

/** Returns true if a Supabase error is a unique-constraint violation. */
export function isDuplicateError(err: unknown): boolean {
  const e = err as DataError | undefined;
  return e?.code === "23505" || /duplicate key value/i.test(e?.message || "");
}

/** Probe a known ols_ table to confirm live Supabase access. */
export async function probeLiveMode(): Promise<boolean> {
  if (!supabaseConfigured || !supabase) { setMode("demo", "Supabase env vars missing"); return false; }
  try {
    const { error } = await withTimeout(
      supabase.from("ols_departments").select("id", { head: true, count: "exact" }).limit(1)
    );
    if (error) {
      setMode("error", error.message);
      return false;
    }
    setMode("live"); return true;
  } catch (e: unknown) {
    setMode("error", errorMessage(e, "Network error"));
    return false;
  }
}

export async function listTable<T = unknown>(table: string, opts?: { order?: string; limit?: number }): Promise<T[]> {
  if (supabaseConfigured && supabase) {
    startRead();
    try {
      const data = await withRetry(async () => {
        let q = supabase!.from(table).select("*");
        if (opts?.order) q = q.order(opts.order, { ascending: false });
        if (opts?.limit) q = q.limit(opts.limit);
        const { data, error } = await withTimeout(q);
        if (error) throw error;
        return data as T[];
      });
      setMode("live");
      endRead(table, true);
      return data;
    } catch (e: unknown) {
      const message = errorMessage(e);
      setMode("error", message);
      endRead(table, false);
      console.error(`[ols] read ${table} failed in live mode:`, message);
      throw new Error(`Cannot read authoritative database state: ${message}.`);
    }
  }
  return demo.list<T>(table, opts);
}

/**
 * Strict authoritative read for flows where demo fallback could create a
 * false-green result after a governed live mutation. Never falls back to demo.
 */
export async function listTableStrict<T = unknown>(
  table: string,
  opts?: { order?: string; limit?: number },
): Promise<T[]> {
  if (!supabaseConfigured || !supabase) {
    throw new Error("Authoritative Trace read requires a configured Supabase backend.");
  }
  startRead();
  try {
    const data = await withRetry(async () => {
      let q = supabase!.from(table).select("*");
      if (opts?.order) q = q.order(opts.order, { ascending: false });
      if (opts?.limit) q = q.limit(opts.limit);
      const { data, error } = await withTimeout(q);
      if (error) throw error;
      return data as T[];
    });
    setMode("live");
    endRead(table, true);
    return data;
  } catch (e: unknown) {
    const message = errorMessage(e);
    setMode("error", message);
    endRead(table, false);
    console.error(`[ols] strict read ${table} failed in live mode:`, message);
    throw new Error(`Cannot read authoritative database state: ${message}.`);
  }
}

export type CountFilter =
  | { column: string; op: "eq"; value: unknown }
  | { column: string; op: "neq"; value: unknown }
  | { column: string; op: "in"; value: unknown[] };

function normalizeCountFilters(filters?: CountFilter | CountFilter[]): CountFilter[] {
  if (!filters) return [];
  return Array.isArray(filters) ? filters : [filters];
}

/** Server-side row count — avoids polling full table history for kiosk summaries. */
export async function countTable(table: string, filters?: CountFilter | CountFilter[]): Promise<number> {
  const normalized = normalizeCountFilters(filters);
  if (supabaseConfigured && supabase) {
    startRead();
    try {
      const count = await withRetry(async () => {
        let q = supabase!.from(table).select("*", { count: "exact", head: true });
        for (const f of normalized) {
          if (f.op === "eq") q = q.eq(f.column, f.value);
          else if (f.op === "neq") q = q.neq(f.column, f.value);
          else q = q.in(f.column, f.value);
        }
        const { count, error } = await withTimeout(q);
        if (error) throw error;
        return count ?? 0;
      });
      setMode("live");
      endRead(table, true);
      return count;
    } catch (e: unknown) {
      const message = errorMessage(e);
      setMode("error", message);
      endRead(table, false);
      console.error(`[ols] count ${table} failed in live mode:`, message);
      throw new Error(`Cannot read count from database: ${message}`);
    }
  }
  let rows = demo.all(table);
  for (const f of normalized) {
    if (f.op === "eq") rows = rows.filter(r => r[f.column] === f.value);
    else if (f.op === "neq") {
      rows = rows.filter(r => {
        const v = r[f.column];
        return v != null && v !== f.value;
      });
    }
    else rows = rows.filter(r => (f.value as unknown[]).includes(r[f.column]));
  }
  return rows.length;
}

export async function insertRow<T = unknown>(table: string, row: object): Promise<T> {
  if (supabaseConfigured && supabase) {
    const call = liveInsert(table, row);
    try {
      const data = await withRetry(async () => {
        const { data, error } = await withTimeout(
          call ? supabase!.rpc(call.fn, call.args) : supabase!.from(table).insert(row).select().single(),
        );
        if (error) throw error;
        return data as T;
      });
      setMode("live");
      return data;
    } catch (e: unknown) {
      if (isDuplicateError(e)) {
        // Surface a clean error so callers can show a friendly toast.
        const err = new Error("Duplicate entry blocked") as Error & { code: string };
        err.code = "23505";
        throw err;
      }
      // Live mode is configured but the write failed: hard error instead of
      // silent fallback. Deliberately do NOT call setMode("demo", ...) here —
      // no data was written to (or served from) the local demo store, so
      // flipping the app-wide badge to "Demo Fallback Mode" would misrepresent
      // a blocked write as a silent fallback, which is exactly what this
      // hard-fail path exists to prevent (see file header comment above).
      const message = errorMessage(e);
      setMode("error", message);
      console.error(`[ols] insert ${table} failed in live mode:`, message);
      throw new Error(`Cannot save to database: ${message}. Check Supabase connection.`);
    }
  }
  return demo.insert(table, row) as T;
}

export async function updateRow<T = unknown>(table: string, id: string, patch: object): Promise<T | undefined> {
  if (supabaseConfigured && supabase) {
    const call = liveUpdate(table, id, patch);
    try {
      const data = await withRetry(async () => {
        const { data, error } = await withTimeout(
          call ? supabase!.rpc(call.fn, call.args) : supabase!.from(table).update(patch).eq("id", id).select().single(),
        );
        if (error) throw error;
        return data as T;
      });
      setMode("live");
      return data;
    } catch (e: unknown) {
      // Live mode is configured but the write failed: hard error instead of
      // silent fallback. Deliberately do NOT call setMode("demo", ...) here —
      // see the matching comment in insertRow() above.
      const message = errorMessage(e);
      setMode("error", message);
      console.error(`[ols] update ${table} failed in live mode:`, message);
      throw new Error(`Cannot save to database: ${message}. Check Supabase connection.`);
    }
  }
  return demo.update(table, id, patch) as T | undefined;
}

/** Invoke a governed Core RPC. Live mode fails closed; demo mode is unsupported. */
export async function invokeTraceMutation<T>(
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  if (!supabaseConfigured || !supabase) {
    throw new Error("Governed Trace mutations require a configured Supabase backend.");
  }
  try {
    return await withRetry(async () => {
      const { data, error } = await withTimeout(supabase!.rpc(fn, args));
      if (error) throw error;
      setMode("live");
      return data as T;
    });
  } catch (e: unknown) {
    const message = errorMessage(e);
    setMode("error", message);
    console.error(`[ols] RPC ${fn} failed:`, message);
    throw new Error(`Trace operation rejected: ${message}.`);
  }
}

export const sourceLabel = supabaseConfigured ? "Supabase" : "Local demo";

/**
 * Pulls Core's current products and orders into the `ols_*_cache` tables before a screen reads them.
 * Best effort: if Core cannot refresh, the screen still shows what is cached.
 */
export async function refreshReferenceCache(): Promise<void> {
  if (!supabaseConfigured || !supabase) return;
  startRead();
  try {
    const { error } = await withTimeout(supabase.rpc("trace_refresh_reference_cache_v1"));
    if (error) console.warn("Reference list refresh failed", error.message);
  } catch (e) {
    console.warn("Reference list refresh failed", errorMessage(e, "unknown error"));
  } finally {
    // A failed refresh only leaves the lists as they were; the reads that follow report their own failures.
    endRead("reference-lists", true);
  }
}
