import type { Session } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, from } = vi.hoisted(() => ({
  rpc: vi.fn(async (_fn: string, _args?: unknown) => ({ data: { id: "row-1" }, error: null })),
  from: vi.fn(() => {
    throw new Error("direct table write");
  }),
}));
vi.mock("./supabase", () => ({ supabase: { rpc, from }, supabaseConfigured: true }));

import { insertRow, updateRow } from "./data";
import { canSubmitCentralScan, ensureRoles } from "./roles";

beforeEach(() => rpc.mockClear());

describe("live writes go through Core functions", () => {
  it.each([
    ["ols_cartons", "trace_create_carton_v1"],
    ["ols_print_jobs", "trace_record_print_job_v1"],
    ["ols_print_logs", "trace_record_print_log_v1"],
    ["ols_scan_history", "trace_record_scan_v1"],
    ["ols_reprint_requests", "trace_create_reprint_request_v1"],
    ["ols_label_templates", "trace_save_label_template_v1"],
    ["ols_audit_logs", "trace_record_audit_v1"],
  ])("inserts into %s with %s", async (table, fn) => {
    await expect(insertRow(table, { a: 1 })).resolves.toEqual({ id: "row-1" });
    expect(rpc).toHaveBeenCalledWith(fn, { p_row: { a: 1 } });
    expect(from).not.toHaveBeenCalled();
  });

  it("patches scan sync notes and rejects a reprint request", async () => {
    await updateRow("ols_scan_history", "s1", { metadata: { central_sync_status: "failed" } });
    expect(rpc).toHaveBeenLastCalledWith("trace_update_scan_sync_v1", {
      p_scan_history_id: "s1",
      p_patch: { central_sync_status: "failed" },
    });
    await updateRow("ols_reprint_requests", "r1", { status: "rejected", reason: "no" });
    expect(rpc).toHaveBeenLastCalledWith("trace_reject_reprint_request_v1", { p_request_id: "r1", p_reason: "no" });
  });
});

describe("roles from Core", () => {
  it("lets a Core dispatch user submit scans when the token has no ols_roles", async () => {
    const session = { user: { id: "u1", app_metadata: {} } } as unknown as Session;
    expect(canSubmitCentralScan(session)).toBe(false);
    rpc.mockResolvedValueOnce({ data: ["dispatch_manager"] as never, error: null });
    await ensureRoles(session);
    expect(canSubmitCentralScan(session)).toBe(true);
  });
});
