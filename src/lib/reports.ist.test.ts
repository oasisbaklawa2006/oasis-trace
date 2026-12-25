import { describe, expect, it, vi } from "vitest";
import { REPORT_BUILDERS } from "./reports";

vi.mock("@/lib/data", async (original) => ({
  ...(await original<object>()),
  listTable: vi.fn(async (table: string) => table === "ols_gate_scans"
    ? [
        { id: "early", qr_ref: "00:30 IST on the 24th", result: "green", scanned_at: "2026-12-23T19:00:00Z" },
        { id: "next", qr_ref: "00:30 IST on the 25th", result: "green", scanned_at: "2026-12-24T19:00:00Z" },
      ]
    : []),
}));

describe("report date range", () => {
  it("selects the Asia/Kolkata calendar day, including 00:30 IST", async () => {
    const key = Object.keys(REPORT_BUILDERS).find(k => /gate/i.test(k)) as keyof typeof REPORT_BUILDERS;
    const day = new Date("2026-12-24");
    const report = await REPORT_BUILDERS[key].build("", { from: day, to: day });
    expect(JSON.stringify(report.rows)).toContain("on the 24th");
    expect(report.rows).toHaveLength(1);
  });
});
