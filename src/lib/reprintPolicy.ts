// Reprint approval policy. Demo mode preserves the local request workflow;
// production approval is governed by Core so authorization is enforced at the
// database mutation boundary rather than by UI role checks alone.
import { listTable, insertRow, updateRow, invokeTraceMutation } from "@/lib/data";
import { audit } from "@/lib/audit";
import type { PrintLogRow } from "@/lib/types";

export const REASON_DELIM = " ‖ ";

export type ReprintRefType = "production_label" | "carton" | "shipping" | "dpl" | "pi";
export type ReprintStatus = "pending" | "approved" | "rejected";

export interface ReprintRow {
  id: string;
  ref_type: ReprintRefType;
  ref_id: string;
  reason: string;
  status: ReprintStatus;
  approved_by?: string | null;
  requested_by?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface ParsedReason {
  category: string;
  details?: string;
  approver?: string;
  remarks?: string;
  override?: string;
}

interface GovernedReprintApproval {
  request_id: string;
  status: "approved";
  approved_by: string;
  idempotency_replayed: boolean;
}

export function packReason(p: ParsedReason): string {
  const parts = [p.category];
  if (p.details) parts.push(`details=${p.details}`);
  if (p.approver) parts.push(`approver=${p.approver}`);
  if (p.remarks) parts.push(`remarks=${p.remarks}`);
  if (p.override) parts.push(`override=${p.override}`);
  return parts.join(REASON_DELIM);
}

export function parseReason(reason?: string | null): ParsedReason {
  if (!reason) return { category: "—" };
  const tokens = reason.split(REASON_DELIM);
  const out: ParsedReason = { category: tokens[0] || "—" };
  for (const t of tokens.slice(1)) {
    const eq = t.indexOf("=");
    if (eq < 0) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim();
    if (k === "details") out.details = v;
    else if (k === "approver") out.approver = v;
    else if (k === "remarks") out.remarks = v;
    else if (k === "override") out.override = v;
  }
  return out;
}

/** Count how many times this ref has already been reprinted. */
export async function getReprintCount(refType: ReprintRefType, refId: string): Promise<number> {
  const logs = await listTable<PrintLogRow>("ols_print_logs");
  return logs.filter(l => l.ref_type === refType && l.ref_id === refId && l.is_reprint).length;
}

/** Approval is required from the 2nd reprint onward. */
export function requiresApproval(priorReprints: number): boolean {
  return priorReprints >= 1;
}

// ---------- Role checks (Sprint 3) ----------
// Production: JWT `app_metadata.ols_roles` via `canApproveReprint(session)`.
// Demo-only: localStorage `ols_role` when Supabase auth is not configured.
import { supabase, supabaseConfigured } from "@/lib/supabase";
import { canApproveReprint, getDemoFallbackRoles, ensureRoles } from "@/lib/roles";

const ROLE_KEY = "ols_role";
export type Role = "operator" | "supervisor" | "admin";

export function getRole(): Role {
  if (supabaseConfigured) return "operator";
  if (typeof localStorage === "undefined") return "operator";
  const r = (localStorage.getItem(ROLE_KEY) || "operator") as Role;
  return r === "supervisor" || r === "admin" ? r : "operator";
}
export function setRole(r: Role) {
  if (supabaseConfigured) return;
  try { localStorage.setItem(ROLE_KEY, r); } catch { /* ignore */ }
}

export async function canApproveAsync(): Promise<boolean> {
  if (supabaseConfigured && supabase) {
    const { data } = await supabase.auth.getSession();
    await ensureRoles(data.session);
    return canApproveReprint(data.session);
  }
  return getDemoFallbackRoles().includes("admin") || getRole() === "admin";
}

export function canOverride(): boolean {
  if (supabaseConfigured) return false;
  const r = getRole();
  return r === "supervisor" || r === "admin";
}
/** @deprecated Use canApproveAsync() for Supabase-authenticated apps. */
export function canApprove(): boolean { return canOverride(); }

// ---------- State machine ----------
export async function createPendingRequest(opts: {
  refType: ReprintRefType; refId: string; refLabel: string;
  parsed: ParsedReason;
}): Promise<ReprintRow> {
  const row = await insertRow<ReprintRow>("ols_reprint_requests", {
    ref_type: opts.refType, ref_id: opts.refId,
    reason: packReason(opts.parsed), status: "pending",
  });
  await audit({
    action: "reprint_requested", entity_type: opts.refType, entity_id: opts.refId,
    details: { ref: opts.refLabel, ...opts.parsed },
  });
  return row;
}

export async function approveRequest(
  row: ReprintRow,
  approver: string,
  remarks?: string,
  approverId?: string,
) {
  const parsed = parseReason(row.reason);
  parsed.approver = approver;
  if (remarks) parsed.remarks = remarks;

  if (supabaseConfigured) {
    if (!approverId) {
      throw new Error("Authenticated approver identity is required in live mode");
    }
    const result = await invokeTraceMutation<GovernedReprintApproval>(
      "trace_approve_reprint_request_v1",
      {
        p_request_id: row.id,
        p_idempotency_key: `trace-reprint-approve:${row.id}`,
      },
    );
    if (
      !result ||
      result.request_id !== row.id ||
      result.status !== "approved" ||
      typeof result.approved_by !== "string" ||
      !result.approved_by ||
      typeof result.idempotency_replayed !== "boolean"
    ) {
      throw new Error("Core returned an invalid reprint approval response");
    }
    return parsed;
  }

  await updateRow("ols_reprint_requests", row.id, {
    status: "approved",
    approved_by: approverId ?? null,
    reason: packReason(parsed),
  });
  await audit({
    action: "reprint_approved", entity_type: row.ref_type, entity_id: row.ref_id,
    details: { approver, approver_id: approverId, remarks },
  });
  return parsed;
}

export async function rejectRequest(row: ReprintRow, approver: string, remarks?: string) {
  const parsed = parseReason(row.reason);
  parsed.approver = approver;
  if (remarks) parsed.remarks = remarks;
  await updateRow("ols_reprint_requests", row.id, {
    status: "rejected",
    reason: packReason(parsed),
  });
  await audit({
    action: "reprint_rejected", entity_type: row.ref_type, entity_id: row.ref_id,
    details: { approver, remarks },
  });
}