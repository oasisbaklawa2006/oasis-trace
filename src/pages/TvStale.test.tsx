import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import TvGate from "./TvGate";
import TvDispatch from "./TvDispatch";

vi.mock("@/lib/supabase", () => ({ supabaseConfigured: true, supabase: null }));
vi.mock("@/lib/data", () => ({
  getMode: () => "error",
  countTable: vi.fn(async () => { throw new Error("down"); }),
  listTable: vi.fn(async () => { throw new Error("down"); }),
}));
vi.mock("@/lib/leap13Evidence", () => ({ captureLeap13Evidence: vi.fn() }));

it.each([["gate", TvGate], ["dispatch", TvDispatch]])("%s wall screen never claims to be live when it cannot read", async (_name, Page) => {
  render(<Page />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Not updating");
  expect(screen.getByRole("heading", { level: 1 }).textContent).not.toMatch(/Live|Demo/);
  expect(screen.queryByText("Awaiting gate scan…")).toBeNull();
});
