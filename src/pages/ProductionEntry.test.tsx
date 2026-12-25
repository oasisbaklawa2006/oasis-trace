import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProductionEntry from "./ProductionEntry";

const mocks = vi.hoisted(() => ({ create: vi.fn(), print: vi.fn() }));

vi.mock("@/components/ui/select", () => import("@/test/selectMock"));
vi.mock("@/lib/supabase", () => ({ supabaseConfigured: true, supabase: null }));
vi.mock("@/hooks/useOlsSession", () => ({ useOlsSession: () => ({ session: { user: { id: "u1", email: "operator" } } }) }));
vi.mock("@/lib/data", async (original) => ({
  ...(await original<object>()),
  listTable: vi.fn(async (table: string) => {
    if (table === "ols_departments") return [{ id: "d1", name: "Dept" }];
    if (table === "ols_products_cache") return [{ id: "p1", name: "Prod", sku: "S", default_net_weight: 2 }];
    return [];
  }),
}));
vi.mock("@/lib/productionCreate", () => ({ createProductionWithAuthoritativeIds: mocks.create }));
vi.mock("@/lib/governedPrint", () => ({ executeGovernedPrintBatch: mocks.print, NO_PHYSICAL_PRINT_NOTE: "" }));
vi.mock("@/components/LabelPreview", () => ({ LabelPreview: () => null }));

const mount = async () => {
  render(<MemoryRouter><ProductionEntry /></MemoryRouter>);
  await screen.findByRole("option", { name: "Dept" });
};
const reload = async () => { cleanup(); await mount(); };
const fill = () => {
  const [department, product] = screen.getAllByRole("combobox");
  fireEvent.change(department, { target: { value: "d1" } });
  fireEvent.change(product, { target: { value: "p1" } });
};
const getRemarksTextarea = () => {
  const textareas = screen.getAllByRole("textbox").filter(
    (el): el is HTMLTextAreaElement => el instanceof HTMLTextAreaElement,
  );
  const el = textareas.at(0);
  if (!el) throw new Error("remarks textarea not found");
  return el;
};
const press = async (name: RegExp) => {
  const button = await screen.findByRole("button", { name });
  await waitFor(() => expect(button).not.toBeDisabled());
  fireEvent.click(button);
};
const called = (fn: ReturnType<typeof vi.fn>, times: number) => waitFor(() => expect(fn).toHaveBeenCalledTimes(times));
const GENERATE = /Generate Label/;
const RETRY = /Retry 1 print/;
const NEW_BATCH = /Start new batch/;
const createCallAt = (callIndex: number) => {
  const row = mocks.create.mock.calls.at(callIndex);
  if (!row) throw new Error(`expected createProduction call at index ${callIndex}`);
  return row;
};
const keyAt = (callIndex: number) => {
  const idempotencyKey = createCallAt(callIndex)[2];
  if (typeof idempotencyKey !== "string") throw new Error("expected idempotency key string");
  return idempotencyKey;
};
const payloadAt = (callIndex: number) => createCallAt(callIndex).slice(0, 2);

beforeEach(() => {
  localStorage.clear();
  mocks.create.mockReset().mockResolvedValue({ batch: { batch_no: "B1" }, labels: [{ id: "l1", label_no: "L1" }] });
  mocks.print.mockReset().mockResolvedValue({ results: [{ ok: true }] });
});
afterEach(cleanup);

describe("ProductionEntry save then print", () => {
  it("shows 'Saved, print failed' and retries printing without saving again", async () => {
    mocks.print.mockRejectedValue(new Error("RLS denied"));
    await mount(); fill(); await press(GENERATE);
    expect(await screen.findByText("Saved, print failed:")).toBeInTheDocument();
    await press(RETRY); await called(mocks.print, 2);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it("keeps the print-only retry after a reload", async () => {
    mocks.print.mockRejectedValueOnce(new Error("RLS denied"));
    await mount(); fill(); await press(GENERATE);
    await screen.findByRole("button", { name: RETRY });
    await reload();
    await press(RETRY); await called(mocks.print, 2);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it("lets the operator start the next batch while printing stays denied", async () => {
    mocks.print.mockRejectedValue(new Error("RLS denied"));
    await mount(); fill(); await press(GENERATE);
    await press(NEW_BATCH);
    fill(); await press(GENERATE); await called(mocks.create, 2);
    expect(keyAt(1)).not.toBe(keyAt(0));
  });

  it("does not create a second batch when resubmitting after a successful print retry", async () => {
    mocks.print.mockRejectedValueOnce(new Error("RLS denied"));
    await mount(); fill(); await press(GENERATE);
    await press(RETRY);
    await press(GENERATE);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });
});

describe("ProductionEntry idempotency key", () => {
  it("is reused when the entry is edited after a failed save", async () => {
    mocks.create.mockRejectedValueOnce(new Error("network"));
    await mount(); fill(); await press(GENERATE);
    await screen.findByText("Save failed:");
    fireEvent.change(getRemarksTextarea(), { target: { value: "edited" } });
    await press(GENERATE); await called(mocks.create, 2);
    expect(keyAt(1)).toBe(keyAt(0));
  });

  it("is reused with the same payload after a reload", async () => {
    mocks.create.mockRejectedValueOnce(new Error("network"));
    await mount(); fill();
    fireEvent.change(getRemarksTextarea(), { target: { value: "night run" } });
    await press(GENERATE); await screen.findByText("Save failed:");
    await reload();
    await press(GENERATE); await called(mocks.create, 2);
    expect(keyAt(1)).toBe(keyAt(0));
    expect(payloadAt(1)).toEqual(payloadAt(0));
  });

  it("explains a Core key conflict and offers a new batch", async () => {
    mocks.create.mockRejectedValueOnce(new Error("Trace operation rejected: IDEMPOTENCY_KEY_CONFLICT."));
    await mount(); fill(); await press(GENERATE);
    expect(await screen.findByText(/earlier version of this entry was already saved/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: NEW_BATCH })).toBeInTheDocument();
  });
});
