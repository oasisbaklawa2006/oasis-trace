/**
 * Role checks for sensitive actions.
 * Production: JWT `app_metadata.ols_roles`, else the caller's Core roles. User
 * metadata is caller-editable and must never grant authority.
 * Demo/offline: optional localStorage fallback only when Supabase auth is off.
 */
import type { Session } from "@supabase/supabase-js";
import { supabase, supabaseConfigured } from "@/lib/supabase";

export type OlsRole =
  | "admin"
  | "dispatch"
  | "security"
  | "production"
  | "finance"
  | "packing"
  | "operations"
  | "store"
  | "display";

const SUBMIT_ROLES: OlsRole[] = ["admin", "dispatch", "security"];

export function getOlsRolesFromSession(session: Session | null | undefined): OlsRole[] {
  if (!session?.user) return [];
  const raw = session.user.app_metadata?.ols_roles;
  if (Array.isArray(raw)) {
    return raw.filter((r): r is OlsRole => typeof r === "string");
  }
  return [];
}

/** Demo-only fallback — never used when Supabase auth is configured. */
export function getDemoFallbackRoles(): OlsRole[] {
  if (supabaseConfigured || typeof localStorage === "undefined") return [];
  try {
    const v = localStorage.getItem("ols_role");
    return v ? [v as OlsRole] : [];
  } catch {
    return [];
  }
}

/** Core role keys → OLS roles. Core still decides every write; this only shapes the screen. */
const FROM_CORE: Record<string, OlsRole> = {
  ADMIN: "admin",
  SUPER_ADMIN: "admin",
  OWNER: "admin",
  DISPATCH: "dispatch",
  DISPATCH_HEAD: "dispatch",
  DISPATCH_MANAGER: "dispatch",
  DISPATCH_INCHARGE: "dispatch",
  SECURITY_CONTROL: "security",
  GATE_SECURITY: "security",
  PRODUCTION: "production",
  PRODUCTION_HEAD: "production",
  PRODUCTION_MANAGER: "production",
  PACKING: "packing",
  PACKING_SUPERVISOR: "packing",
  ASSEMBLY_SUPERVISOR: "packing",
  ASSEMBLY_HEAD: "packing",
  FINANCE: "finance",
  FINANCE_HEAD: "finance",
  FINANCE_EXEC: "finance",
  // Screen access only: deliberately not "dispatch", which may submit scans to Central.
  OPERATIONS_MANAGER: "operations",
  STORE_INCHARGE: "store",
  STORE_READY_GOODS: "store",
  RGS_ADMIN: "store",
  INVENTORY_MANAGER: "store",
  TV_DISPLAY: "display",
  TV_ASSEMBLY: "display",
  TV_READY: "display",
  TV_3PGS: "display",
  TV_DRAGEES: "display",
};

const coreRoles = new Map<string, OlsRole[]>();

/** Reads the signed-in user's Core roles once, for accounts whose token carries no `ols_roles`. */
export async function loadCoreRoles(
  session: Session | null | undefined,
  read: () => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<void> {
  const id = session?.user?.id;
  if (!id || coreRoles.has(id) || getOlsRolesFromSession(session).length > 0) return;
  const { data, error } = await read();
  if (error || !Array.isArray(data)) return;
  const roles = data.map((key) => FROM_CORE[String(key).toUpperCase()]).filter((r): r is OlsRole => !!r);
  coreRoles.set(id, [...new Set(roles)]);
}

/** False while Core has not answered for an account whose token carries no roles. */
export function olsRolesKnown(session: Session | null | undefined): boolean {
  return getOlsRolesFromSession(session).length > 0 || coreRoles.has(session?.user?.id ?? "");
}

export function resolveOlsRoles(session: Session | null | undefined): OlsRole[] {
  const fromJwt = getOlsRolesFromSession(session);
  if (fromJwt.length > 0) return fromJwt;
  const fromCore = coreRoles.get(session?.user?.id ?? "");
  if (fromCore) return fromCore;
  return getDemoFallbackRoles();
}

const coreReprintApproval = new Map<string, boolean>();

/** Asks Core who may approve reprints, so Trace keeps no second approver list. */
async function loadReprintApproval(session: Session | null | undefined): Promise<void> {
  const id = session?.user?.id;
  if (!id || coreReprintApproval.has(id)) return;
  const { data, error } = await supabase!.rpc("trace_reprint_approver_allowed_v1");
  if (!error && typeof data === "boolean") coreReprintApproval.set(id, data);
}

export async function ensureRoles(session: Session | null | undefined): Promise<void> {
  if (!supabase) return;
  try {
    await loadCoreRoles(session, () => supabase!.rpc("get_current_user_roles"));
    await loadReprintApproval(session);
  } catch {
    // Without an answer the user simply has no screen-level roles; Core still refuses writes.
  }
}

export function canSubmitCentralScan(session: Session | null | undefined): boolean {
  return resolveOlsRoles(session).some(r => SUBMIT_ROLES.includes(r));
}

export function canApproveReprint(session: Session | null | undefined): boolean {
  if (supabaseConfigured) return coreReprintApproval.get(session?.user?.id ?? "") === true;
  return resolveOlsRoles(session).includes("admin");
}

export function requireSubmitRole(session: Session | null | undefined): void {
  if (!canSubmitCentralScan(session)) {
    throw new Error("Dispatch or security role required to submit scans to Central.");
  }
}
