/**
 * Who sees Approve/Reject on a reprint request must be Core's answer
 * (trace_reprint_approver_allowed_v1), not a second role list in Trace.
 */
import { describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabaseConfigured: true, supabase: { rpc } }));

import { canApproveReprint, ensureRoles } from "./roles";

const session = (id: string, roles: string[] = []) =>
  ({ user: { id, app_metadata: roles.length ? { ols_roles: roles } : {} } }) as unknown as Session;

function coreAnswers(roleKeys: string[], approver: unknown, error: unknown = null) {
  rpc.mockImplementation(async (fn: string) =>
    fn === "trace_reprint_approver_allowed_v1" ? { data: approver, error } : { data: roleKeys, error: null },
  );
}

describe("reprint approval follows Core", () => {
  it("offers approval to a supervisor Core accepts", async () => {
    coreAnswers(["ASSEMBLY_SUPERVISOR"], true);
    await ensureRoles(session("supervisor"));
    expect(canApproveReprint(session("supervisor"))).toBe(true);
  });

  it("does not offer approval to a super admin Core refuses", async () => {
    coreAnswers(["SUPER_ADMIN"], false);
    await ensureRoles(session("super"));
    expect(canApproveReprint(session("super"))).toBe(false);
  });

  it("asks Core even when the token already carries roles", async () => {
    coreAnswers([], false);
    await ensureRoles(session("token-admin", ["admin"]));
    expect(canApproveReprint(session("token-admin", ["admin"]))).toBe(false);
  });

  it("offers nothing when Core does not answer", async () => {
    coreAnswers(["ADMIN"], null, new Error("offline"));
    await ensureRoles(session("unknown"));
    expect(canApproveReprint(session("unknown"))).toBe(false);
  });
});
