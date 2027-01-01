import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import TvGate from "./TvGate";
import TvDispatch from "./TvDispatch";

const tables: Record<string, unknown[]> = {};
vi.mock("@/lib/supabase", () => ({ supabaseConfigured: false, supabase: null }));
vi.mock("@/lib/data", () => ({
  getMode: () => "demo",
  countTable: vi.fn(async () => 2),
  listTable: vi.fn(async (table: string) => new Map(Object.entries(tables)).get(table) ?? []),
}));
vi.mock("@/lib/leap13Evidence", () => ({ captureLeap13Evidence: vi.fn() }));

beforeEach(() => {
  Object.assign(tables, {
    ols_orders_cache: [{ id: "o", order_number: "SO-1", customer_name: "Al Manzil", destination: "Dubai" }],
    ols_cartons: [
      { id: "c1", carton_no: "CTN-1", order_ref: "SO-1", status: "packed", created_at: new Date().toISOString() },
      { id: "c2", carton_no: "CTN-2", order_ref: "SO-1", status: "dispatched", created_at: new Date().toISOString() },
    ],
    ols_shipping_labels: [{ id: "l", shipping_no: "SH-1", qr_ref: "QR-1", carton_id: "c1" }],
    ols_gate_scans: [{ id: "s", qr_ref: "QR-1", shipping_label_id: "l", result: "red", reason: "PI not cleared", scanned_at: new Date().toISOString() }, { id: "t", qr_ref: "QR-OLD", result: "green", scanned_at: new Date().toISOString() }],
  });
});

it("dispatch screen shows an order card with its next step and struck-through finished cartons", async () => {
  render(<TvDispatch />);
  expect(await screen.findByRole("heading", { level: 2, name: "SO-1" })).toBeInTheDocument();
  expect(screen.getByText("Al Manzil")).toBeInTheDocument();
  expect(screen.getByText("1 of 2 cartons dispatched")).toBeInTheDocument();
  expect(screen.getByText("Next: add to a packing list for Finance")).toBeInTheDocument();
  expect(screen.getByText("CTN-2").closest("li")).toHaveClass("line-through");
});

it("gate screen names the order, who must act, and words the history", async () => {
  render(<TvGate />);
  expect(await screen.findByText("HOLD")).toBeInTheDocument();
  expect(screen.getByText("SO-1 · Al Manzil")).toBeInTheDocument();
  expect(screen.getByText("Do not load. Finance must act.")).toBeInTheDocument();
  expect(screen.getByText("Cleared")).toBeInTheDocument();
  expect(screen.getByText("QR-OLD")).toBeInTheDocument();
  expect(screen.queryByText("green")).toBeNull();
});
