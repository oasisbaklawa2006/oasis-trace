import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DPL from "./DPL";

const mocks = vi.hoisted(() => ({ create: vi.fn(), allocate: vi.fn() }));

vi.mock("@/components/ui/select", () => import("@/test/selectMock"));
vi.mock("@/lib/data", async (original) => ({
  ...(await original<object>()),
  listTable: vi.fn(async (table: string) => {
    if (table === "ols_orders_cache") return [{ id: "o1", order_number: "SO-1", customer_name: "C" }];
    if (table === "ols_cartons") return [{ id: "c1", carton_no: "C1", order_ref: "SO-1", status: "packed", net_weight: 1, gross_weight: 2 }];
    return [];
  }),
}));
vi.mock("@/lib/traceMutations", () => ({ traceMutations: { createDpl: mocks.create } }));
vi.mock("@/lib/numbering", () => ({ productionNum: { dpl: mocks.allocate }, num: {} }));
vi.mock("@/lib/packingContract", () => ({ validateDplHandoffBoundary: () => ({ ok: true }) }));

const mount = async () => {
  render(<MemoryRouter><DPL /></MemoryRouter>);
  await screen.findByRole("option", { name: /SO-1/ });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "SO-1" } });
};
const generate = async (times: number) => {
  const button = screen.getByRole("button", { name: /Generate DPL/ });
  await waitFor(() => expect(button).not.toBeDisabled());
  fireEvent.click(button);
  await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(times));
  await waitFor(() => expect(button).not.toBeDisabled());
};

beforeEach(() => {
  localStorage.clear();
  let n = 0;
  mocks.allocate.mockReset().mockImplementation(async () => `DPL-${++n}`);
  mocks.create.mockReset().mockRejectedValue(new Error("Trace operation rejected: request timed out."));
});
afterEach(cleanup);

describe("DPL idempotency", () => {
  it("retries with the same key and the same payload", async () => {
    await mount(); await generate(1); await generate(2);
    expect(mocks.create.mock.calls[1]).toEqual(mocks.create.mock.calls[0]);
  });

  it("reuses key and payload after a reload", async () => {
    await mount(); await generate(1);
    cleanup(); await mount(); await generate(2);
    expect(mocks.create.mock.calls[1]).toEqual(mocks.create.mock.calls[0]);
  });

  it("allocates a new number when Core rejects the old one as a duplicate", async () => {
    mocks.create.mockRejectedValueOnce(new Error('Trace operation rejected: duplicate key value violates unique constraint "ols_dpl_documents_dpl_no_key".'));
    await mount(); await generate(1); await generate(2);
    expect(mocks.create.mock.calls[1][0].dpl_no).toBe("DPL-2");
  });
});
