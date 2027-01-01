/** Turns carton, order and scan rows into what the two wall screens show. Nothing here is guessed data. */
import type { Carton, GateScanRow, OrderCache, ShippingLabelRow } from "./types";

/** Most blocking first. An order card takes the stage of its least advanced carton. */
export const STAGES = ["held", "pack", "packed", "finance", "labelled"] as const;
export type Stage = (typeof STAGES)[number];
export type CartonStage = Stage | "dispatched";

export const STAGE_TEXT: Record<CartonStage, { word: string; next: string }> = {
  held: { word: "Held", next: "resolve the hold" },
  pack: { word: "To pack", next: "finish packing" },
  packed: { word: "Packed", next: "add to a packing list for Finance" },
  finance: { word: "With Finance", next: "Finance clearance, then shipping label" },
  labelled: { word: "Labelled", next: "gate scan and load" },
  dispatched: { word: "Dispatched", next: "" },
};

export function cartonStage(status: string): CartonStage {
  switch (status) {
    case "held": return "held";
    case "packed": return "packed";
    case "finance_received": return "finance";
    case "shipping_labelled": return "labelled";
    case "dispatched": return "dispatched";
    default: return "pack";
  }
}

export interface OrderCard {
  orderNo: string;
  customer?: string;
  route?: string;
  stage: Stage;
  next: string;
  since?: string;
  total: number;
  dispatched: number;
  notStarted: number;
  cartons: { id: string; cartonNo: string; stage: CartonStage }[];
}

const NO_ORDER = "No order number";
const rank = (stage: CartonStage) => (stage === "dispatched" ? STAGES.length : STAGES.indexOf(stage));

/**
 * `truncated` means older cartons exist outside the rows given, so a short carton
 * count cannot be read as "not made yet".
 */
export function buildOrderBoard(cartons: Carton[], orders: OrderCache[], truncated: boolean): OrderCard[] {
  const groups = new Map<string, Carton[]>();
  for (const c of cartons) {
    if (c.status === "cancelled") continue;
    const key = c.order_ref || NO_ORDER;
    const group = groups.get(key);
    if (group) group.push(c);
    else groups.set(key, [c]);
  }

  const cards: OrderCard[] = [];
  for (const [orderNo, rows] of groups) {
    const order = orders.find((o) => o.order_number === orderNo);
    const list = rows
      .map((c) => ({ id: c.id, cartonNo: c.carton_no, stage: cartonStage(c.status), created: c.created_at }))
      .sort((a, b) => rank(a.stage) - rank(b.stage) || a.cartonNo.localeCompare(b.cartonNo, undefined, { numeric: true }));
    const expected = orderNo === NO_ORDER || truncated ? 0 : Math.max(0, ...rows.map((c) => c.carton_total ?? 0));
    const notStarted = Math.max(0, expected - rows.length);
    const open = list.filter((c) => c.stage !== "dispatched");
    if (open.length === 0 && notStarted === 0) continue;

    let stage: Stage = notStarted > 0 ? "pack" : "labelled";
    for (const c of open) if (c.stage !== "dispatched" && rank(c.stage) < rank(stage)) stage = c.stage;
    const dates = (open.length > 0 ? open : list).map((c) => c.created).filter((d): d is string => Boolean(d)).sort();
    cards.push({
      orderNo,
      customer: order?.customer_name || rows.find((c) => c.customer_name)?.customer_name,
      route: [order?.destination, order?.transport_mode].filter(Boolean).join(" · ") || undefined,
      stage,
      next: STAGE_TEXT[stage].next,
      since: dates[0],
      total: rows.length + notStarted,
      dispatched: list.length - open.length,
      notStarted,
      cartons: list.map(({ id, cartonNo, stage: s }) => ({ id, cartonNo, stage: s })),
    });
  }

  const held = (c: OrderCard) => (c.stage === "held" ? 0 : 1);
  return cards.sort((a, b) => held(a) - held(b) || (a.since ?? "").localeCompare(b.since ?? ""));
}

export function ageLabel(from: string | undefined, now: Date): string | null {
  if (!from) return null;
  const minutes = Math.floor((now.getTime() - new Date(from).getTime()) / 60_000);
  if (!Number.isFinite(minutes)) return null;
  if (minutes < 60) return `${Math.max(0, minutes)} min`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${Math.floor(minutes / (24 * 60))} days`;
}

export const clockTime = (date: Date) => date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Only reasons Trace itself writes are assigned to a department. */
export function gateOwner(reason: string | undefined): "Finance" | "Dispatch" | null {
  if (!reason) return null;
  if (reason === "PI not cleared" || reason === "Invoice missing") return "Finance";
  if (/^(Carton |Shipping label |Invalid reference)/.test(reason)) return "Dispatch";
  return null;
}

export interface ScanContext {
  orderNo?: string;
  customer?: string;
  cartonNo?: string;
  vehicle?: string;
}

export function scanContext(
  scan: GateScanRow,
  labels: ShippingLabelRow[],
  cartons: Carton[],
  orders: OrderCache[],
): ScanContext {
  const label = labels.find((l) => l.id === scan.shipping_label_id || (scan.qr_ref && l.qr_ref === scan.qr_ref));
  const carton = cartons.find((c) => c.id === label?.carton_id || (scan.qr_ref && c.carton_no === scan.qr_ref));
  if (!carton) return label?.transport_ref ? { vehicle: label.transport_ref } : {};
  const order = orders.find((o) => o.order_number === carton.order_ref);
  const found: ScanContext = {
    orderNo: carton.order_ref,
    customer: order?.customer_name || carton.customer_name,
    cartonNo: carton.carton_no,
    vehicle: label?.transport_ref,
  };
  return Object.fromEntries(Object.entries(found).filter(([, v]) => v));
}

/**
 * Card heights in rem, matching OrderCardView. The wall screen scales its root font with
 * the panel, so one set of figures serves 1080p and 4K.
 */
const CARD = { border: 0.125, head: 7.25, route: 1.75, progress: 2.75, row: 2.625, more: 1.75, next: 4.375, nextLine: 1.75, gap: 1 };
const NEXT_ONE_LINE = 28;

export function cardHeight(card: OrderCard, rows: number): number {
  const more = card.cartons.length > rows || card.notStarted > 0;
  return CARD.border + CARD.head + (card.route ? CARD.route : 0) + CARD.progress + rows * CARD.row +
    (more ? CARD.more : 0) + CARD.next + (`Next: ${card.next}`.length > NEXT_ONE_LINE ? CARD.nextLine : 0);
}

export interface PlacedCard {
  card: OrderCard;
  /** Carton rows to show; the rest are counted on the card. */
  rows: number;
}

/**
 * Stacks cards down the columns of a page. Cards are taken most urgent first; each goes to the
 * first column with room for it, so a short later order can fill the gap under an earlier one.
 */
export function layoutBoard(cards: OrderCard[], height: number, columns: number): PlacedCard[][][] {
  const pages: { used: number; cards: PlacedCard[] }[][] = [];
  for (const card of cards) {
    let rows = card.cartons.length;
    while (rows > 1 && cardHeight(card, rows) > height) rows -= 1;
    const size = cardHeight(card, rows);
    const page = pages.at(-1);
    const column = page?.find((c) => c.used + CARD.gap + size <= height);
    if (column) {
      column.cards.push({ card, rows });
      column.used += CARD.gap + size;
    } else if (page && page.length < columns) {
      page.push({ used: size, cards: [{ card, rows }] });
    } else {
      pages.push([{ used: size, cards: [{ card, rows }] }]);
    }
  }
  return pages.map((page) => page.map((column) => column.cards));
}
