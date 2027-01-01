import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import TvLayout from "@/components/TvLayout";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import TvGate from "./TvGate";
import TvDispatch from "./TvDispatch";

vi.mock("@/lib/supabase", () => ({ supabaseConfigured: false, supabase: null }));
vi.mock("@/lib/data", () => ({
  getMode: () => "demo",
  subscribeOnline: () => () => {},
  subscribeMode: () => () => {},
  countTable: vi.fn(async () => 3),
  listTable: vi.fn(async (table: string) =>
    table === "ols_gate_scans"
      ? [{ id: "1", qr_ref: "CTN-1", result: "red", reason: "Not cleared" }]
      : [{ id: "c", carton_no: "CTN-2", status: "packed" }]),
}));
vi.mock("@/lib/leap13Evidence", () => ({ captureLeap13Evidence: vi.fn() }));

// Anything smaller than text-xl (20px at 1080p) cannot be read from the floor.
const SMALL = /(^|\s)text-(xs|sm|base|lg|\[\d+px\])(\s|$)/;

it.each([
  ["gate", TvGate, "CTN-1"],
  ["dispatch", TvDispatch, "CTN-2"],
])("%s wall screen has readable text, even digits and no scrolling", async (_name, Page, ref) => {
  const { container, unmount } = render(
    <MemoryRouter><Routes><Route element={<TvLayout />}><Route path="/" element={<Page />} /></Route></Routes></MemoryRouter>,
  );
  await screen.findAllByText(ref);
  const small = [...container.querySelectorAll("*")].map((el) => el.getAttribute("class") ?? "").filter((c) => SMALL.test(c));
  expect(small).toEqual([]);
  expect(container.firstElementChild).toHaveClass("tabular-nums", "h-screen", "overflow-hidden", "dark");
  expect(document.documentElement).toHaveClass("tv-root");
  unmount();
  expect(document.documentElement).not.toHaveClass("tv-root");
});
