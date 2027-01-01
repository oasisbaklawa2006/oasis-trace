import { describe, expect, it } from "vitest";
import type { Session } from "@supabase/supabase-js";
import { canOpenScreen } from "./screenAccess";
import { canSubmitCentralScan, loadCoreRoles, resolveOlsRoles, type OlsRole } from "./roles";

const ALL = ["/", "/trace", "/production", "/stock", "/cartons", "/dpl", "/finance", "/dispatch",
  "/shipping", "/gate", "/tv/gate", "/tv/dispatch", "/printers", "/templates", "/print-logs",
  "/reprints", "/reports", "/settings"];
const open = (roles: OlsRole[]) => ALL.filter((path) => canOpenScreen(roles, path));

describe("screen access by role", () => {
  it.each<[OlsRole, string[]]>([
    ["admin", ALL],
    ["production", ["/", "/trace", "/production", "/stock", "/printers", "/print-logs"]],
    ["store", ["/", "/trace", "/stock"]],
    ["packing", ["/", "/trace", "/cartons", "/dpl", "/printers", "/print-logs"]],
    ["dispatch", ["/", "/trace", "/cartons", "/dpl", "/dispatch", "/shipping", "/gate",
      "/tv/gate", "/tv/dispatch", "/printers", "/print-logs"]],
    ["security", ["/", "/trace", "/gate", "/tv/gate"]],
    ["finance", ["/", "/trace", "/finance", "/print-logs", "/reports"]],
    ["operations", ["/", "/trace", "/production", "/stock", "/cartons", "/dpl", "/dispatch",
      "/shipping", "/tv/gate", "/tv/dispatch", "/printers", "/print-logs", "/reports"]],
    ["display", ["/tv/gate", "/tv/dispatch"]],
  ])("%s opens only its screens", (role, expected) => {
    expect(open([role]).sort()).toEqual([...expected].sort());
  });

  it("opens nothing without a role, and nothing for an unknown path", () => {
    expect(open([])).toEqual([]);
    expect(canOpenScreen(["production"], "/not-a-screen")).toBe(false);
  });

  it("ignores a trailing slash", () => {
    expect(canOpenScreen(["production"], "/settings/")).toBe(false);
    expect(canOpenScreen(["production"], "/production/")).toBe(true);
  });

  it.each<[string, OlsRole]>([
    ["PRODUCTION_MANAGER", "production"], ["ASSEMBLY_HEAD", "packing"], ["FINANCE_EXEC", "finance"],
    ["OPERATIONS_MANAGER", "operations"], ["TV_DISPLAY", "display"],
    ["STORE_INCHARGE", "store"], ["STORE_READY_GOODS", "store"], ["RGS_ADMIN", "store"], ["INVENTORY_MANAGER", "store"],
  ])("maps Core role %s", async (key, role) => {
    const session = { user: { id: `u-${key}`, app_metadata: {} } } as unknown as Session;
    await loadCoreRoles(session, async () => ({ data: [key], error: null }));
    expect(resolveOlsRoles(session)).toEqual([role]);
    // Screen access must not widen who may submit a scan to Central.
    expect(canSubmitCentralScan(session)).toBe(false);
  });
});
