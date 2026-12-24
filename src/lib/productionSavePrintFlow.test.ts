import { beforeEach, describe, expect, it, vi } from "vitest";
import { createProductionThenPrint } from "./productionSavePrintFlow";

const createProduction = vi.fn();
const executeGovernedPrintBatch = vi.fn();

vi.mock("@/lib/productionCreate", () => ({
  createProductionWithAuthoritativeIds: (...args: unknown[]) => createProduction(...args),
}));

vi.mock("@/lib/governedPrint", () => ({
  executeGovernedPrintBatch: (...args: unknown[]) => executeGovernedPrintBatch(...args),
}));

const batchInput = {
  product_id: "p1",
  department_id: "d1",
  shift: "A",
  mfg_date: "2026-12-24",
  shelf_life_days: 90,
  qc_status: "pending",
};
const labelInputs = [{
  product_id: "p1",
  department_id: "d1",
  tray_serial: "T-1",
  net_weight: 2,
  gross_weight: 2,
  mfg_date: "2026-12-24",
  best_before: "2027-03-24",
  qc_status: "pending",
  status: "active",
}];

describe("createProductionThenPrint", () => {
  beforeEach(() => {
    createProduction.mockReset();
    executeGovernedPrintBatch.mockReset();
    createProduction.mockResolvedValue({
      batch: { id: "b1", batch_no: "BATCH-1" },
      labels: [{ id: "l1", label_no: "PL-1", tray_serial: "T-1", batch_no: "BATCH-1" }],
    });
    executeGovernedPrintBatch.mockResolvedValue({ results: [{ ok: true }], copiedToClipboard: false });
  });

  it("returns print_failed when print writes throw after a successful save", async () => {
    executeGovernedPrintBatch.mockRejectedValueOnce(new Error("ols_print_logs permission denied"));
    const outcome = await createProductionThenPrint({
      batchInput,
      labelInputs,
      idempotencyKey: "create-production:test",
      printContext: { mfgDate: "2026-12-24", shelfLifeDays: "90", netWeight: "2", grossWeight: "2" },
    });
    expect(outcome.status).toBe("print_failed");
    if (outcome.status === "print_failed") {
      expect(outcome.message).toMatch(/Labels saved/i);
      expect(outcome.pendingRequests).toHaveLength(1);
      expect(outcome.idempotencyKey).toBe("create-production:test");
    }
    expect(createProduction).toHaveBeenCalledWith(batchInput, labelInputs, "create-production:test");
  });

  it("returns save_failed without calling print when save fails", async () => {
    createProduction.mockRejectedValueOnce(new Error("rpc down"));
    const outcome = await createProductionThenPrint({
      batchInput,
      labelInputs,
      idempotencyKey: "create-production:test",
      printContext: { mfgDate: "2026-12-24", shelfLifeDays: "90", netWeight: "2", grossWeight: "2" },
    });
    expect(outcome.status).toBe("save_failed");
    expect(executeGovernedPrintBatch).not.toHaveBeenCalled();
  });
});