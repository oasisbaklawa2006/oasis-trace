import { describe, expect, it } from "vitest";
import { ageLabel, buildOrderBoard, cardHeight, gateOwner, layoutBoard, scanContext } from "./tvBoard";
import type { Carton, GateScanRow, OrderCache, ShippingLabelRow } from "./types";

const carton = (carton_no: string, status: string, extra: Partial<Carton> = {}): Carton => ({
  id: carton_no, carton_no, status, order_ref: "SO-1", created_at: "2027-01-01T06:00:00Z", ...extra,
});
const orders: OrderCache[] = [{ id: "o", order_number: "SO-1", customer_name: "Al Manzil", destination: "Dubai", transport_mode: "Truck" }];

describe("buildOrderBoard", () => {
  it("groups cartons into one card per order with customer and route", () => {
    const [card, ...rest] = buildOrderBoard([carton("C1", "packed"), carton("C2", "dispatched")], orders, false);
    expect(rest).toEqual([]);
    expect(card).toMatchObject({ orderNo: "SO-1", customer: "Al Manzil", route: "Dubai · Truck", dispatched: 1, total: 2, stage: "packed" });
  });

  it("takes the next step from the least advanced carton", () => {
    const [card] = buildOrderBoard([carton("C1", "shipping_labelled"), carton("C2", "finance_received")], [], false);
    expect(card.stage).toBe("finance");
    expect(card.next).toBe("Finance clearance, then shipping label");
  });

  it("puts held orders first, then the longest waiting", () => {
    const board = buildOrderBoard([
      carton("C1", "packed", { order_ref: "NEW", created_at: "2027-01-01T07:00:00Z" }),
      carton("C2", "packed", { order_ref: "OLD", created_at: "2027-01-01T01:00:00Z" }),
      carton("C3", "held", { order_ref: "HELD", created_at: "2027-01-01T07:30:00Z" }),
    ], [], false);
    expect(board.map((c) => c.orderNo)).toEqual(["HELD", "OLD", "NEW"]);
  });

  it("drops finished and cancelled orders", () => {
    expect(buildOrderBoard([carton("C1", "dispatched"), carton("C2", "cancelled")], [], false)).toEqual([]);
  });

  it("counts cartons not made yet, but not when older cartons may be outside the read", () => {
    const rows = [carton("C1", "dispatched", { carton_total: 3 })];
    expect(buildOrderBoard(rows, [], false)[0]).toMatchObject({ notStarted: 2, total: 3, stage: "pack" });
    expect(buildOrderBoard(rows, [], true)).toEqual([]);
  });
});

it("words waiting time", () => {
  const now = new Date("2027-01-01T08:00:00Z");
  expect(ageLabel("2027-01-01T07:48:00Z", now)).toBe("12 min");
  expect(ageLabel("2027-01-01T05:50:00Z", now)).toBe("2 h 10 min");
  expect(ageLabel("2026-12-29T08:00:00Z", now)).toBe("3 days");
  expect(ageLabel(undefined, now)).toBeNull();
});

it("names who must act only for reasons it knows", () => {
  expect(gateOwner("PI not cleared")).toBe("Finance");
  expect(gateOwner("Invoice missing")).toBe("Finance");
  expect(gateOwner("Carton status is packed")).toBe("Dispatch");
  expect(gateOwner("something else")).toBeNull();
});

it("finds the order behind a scan through its shipping label and carton", () => {
  const scan: GateScanRow = { id: "s", result: "red", shipping_label_id: "l" };
  const labels: ShippingLabelRow[] = [{ id: "l", shipping_no: "SH-1", qr_ref: "Q", carton_id: "C1", transport_ref: "DL01AB1234" }];
  expect(scanContext(scan, labels, [carton("C1", "packed")], orders)).toEqual({
    orderNo: "SO-1", customer: "Al Manzil", cartonNo: "C1", vehicle: "DL01AB1234",
  });
  expect(scanContext({ id: "x", result: "red", qr_ref: "??" }, labels, [], orders)).toEqual({});
});

describe("layoutBoard", () => {
  const order = (orderNo: string, cartons: number) =>
    buildOrderBoard(Array.from({ length: cartons }, (_, i) => carton(`${orderNo}-${i}`, "packed", { order_ref: orderNo })), [], false)[0];
  const names = (pages: ReturnType<typeof layoutBoard>) =>
    pages.map((columns) => columns.map((column) => column.map((p) => p.card.orderNo)));

  it("starts the next order under the one before it while there is room", () => {
    expect(names(layoutBoard([order("A", 3), order("B", 3), order("C", 3)], 56, 4))).toEqual([[["A", "B"], ["C"]]]);
  });

  it("fills a gap under an earlier card with a later order that fits", () => {
    expect(names(layoutBoard([order("A", 3), order("B", 10), order("C", 3)], 56, 4))).toEqual([[["A", "C"], ["B"]]]);
  });

  it("opens a new page when every column is full, keeping the order of urgency", () => {
    expect(names(layoutBoard([order("A", 3), order("B", 3), order("C", 3)], 30, 2))).toEqual([[["A"], ["B"]], [["C"]]]);
  });

  it("shows only as many cartons as one column can hold", () => {
    const [[[placed]]] = layoutBoard([order("A", 40)], 56, 4);
    expect(placed.rows).toBeGreaterThan(7);
    expect(placed.rows).toBeLessThan(40);
    expect(cardHeight(placed.card, placed.rows)).toBeLessThanOrEqual(56);
  });

  it("has no pages without orders", () => {
    expect(layoutBoard([], 56, 4)).toEqual([]);
  });
});
