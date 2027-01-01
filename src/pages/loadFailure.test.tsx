import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeviceSurfaceProvider } from "@/context/DeviceSurfaceContext";
import { clearLoadFailures } from "@/lib/loadStatus";
import Cartonization from "./Cartonization";
import Dashboard from "./Dashboard";
import DispatchBundle from "./DispatchBundle";
import FinancePI from "./FinancePI";
import PrintLogs from "./PrintLogs";
import Reports from "./Reports";
import Reprints from "./Reprints";
import StockUnits from "./StockUnits";

// Every read fails the way lib/data reports it. The rejection is swallowed by a never-settling
// promise so the screen stays exactly as it is when its reads have failed.
vi.mock("@/lib/data", async () => {
  const { endRead } = await import("@/lib/loadStatus");
  const fail = (table: string) => {
    endRead(table, false);
    return new Promise<never>(() => {});
  };
  return {
    getMode: () => "error",
    subscribeOnline: () => () => {},
    subscribeMode: () => () => {},
    listTable: vi.fn(fail),
    countTable: vi.fn(fail),
    refreshReferenceCache: vi.fn(async () => {}),
    insertRow: vi.fn(),
    updateRow: vi.fn(),
    invokeTraceMutation: vi.fn(),
  };
});

const EMPTY = /No printers configured|Activity will appear here|No production yet|No stock units|No cartons yet|No PIs yet|No bundles yet|No prints yet|No requests|No report yet/;

afterEach(() => {
  clearLoadFailures();
});

describe("a screen whose reads failed", () => {
  it.each([
    ["Dashboard", Dashboard],
    ["StockUnits", StockUnits],
    ["Cartonization", Cartonization],
    ["FinancePI", FinancePI],
    ["DispatchBundle", DispatchBundle],
    ["PrintLogs", PrintLogs],
    ["Reprints", Reprints],
    ["Reports", Reports],
  ])("%s says it could not load and claims nothing is empty", async (_name, Page) => {
    const { container } = render(<MemoryRouter><DeviceSurfaceProvider pathname="/"><Page /></DeviceSurfaceProvider></MemoryRouter>);
    await waitFor(() => {
      expect(screen.getAllByText(/Could not load/).length).toBeGreaterThan(0);
    });
    expect(container.textContent).not.toMatch(EMPTY);
  });
});

it("Dashboard shows dashes, not zeros, when its reads failed", async () => {
  const { container } = render(<MemoryRouter><Dashboard /></MemoryRouter>);
  await screen.findAllByText(/Could not load/);
  const values = [...container.querySelectorAll(".ols-stat-num")].map((el) => el.textContent);
  expect(values).toEqual(Array(8).fill("—"));
});
