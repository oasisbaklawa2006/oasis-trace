import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { AppRoutes } from "./App";

const state = vi.hoisted(() => ({ roles: [] as string[], user: "u0", fail: false }));

vi.mock("@/lib/supabase", () => ({
  supabaseConfigured: true,
  supabase: {
    rpc: vi.fn(async () => (state.fail ? { data: null, error: { message: "offline" } } : { data: state.roles, error: null })),
  },
}));
const sessions = new Map<string, unknown>();
vi.mock("@/lib/auth", () => ({
  signOut: vi.fn(),
  useAuthSession: () => {
    if (!sessions.has(state.user)) sessions.set(state.user, { user: { id: state.user, email: "staff@example.test", app_metadata: {} } });
    return { session: sessions.get(state.user), ready: true };
  },
}));
vi.mock("@/lib/data", () => ({ probeLiveMode: vi.fn(), subscribeMode: () => () => {}, subscribeOnline: () => () => {} }));
vi.mock("@/lib/offlineQueue", async (original) => ({
  ...(await original<object>()), subscribeQueue: () => () => {}, flush: vi.fn(),
}));
vi.mock("@/lib/scanSubmitQueue", () => ({
  flushScanSubmitQueue: vi.fn(), subscribeScanQueue: () => () => {},
  registerScanQueueSessionProvider: vi.fn(), unregisterScanQueueSessionProvider: vi.fn(),
}));
vi.mock("./pages/Settings", () => ({ default: () => <p>settings page</p> }));
vi.mock("./pages/ProductionEntry", () => ({ default: () => <p>production page</p> }));
vi.mock("./pages/TvGate", () => ({ default: () => <p>gate wall</p> }));

let n = 0;
beforeEach(() => {
  state.user = `user-${n++}`;
  state.fail = false;
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
});
const at = (path: string, roles: string[]) => {
  state.roles = roles;
  render(<MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter>);
};

it("refuses a production login on Settings and hides it from the menu", async () => {
  at("/settings", ["PRODUCTION"]);
  expect(await screen.findByText(/your role cannot open this screen/i)).toBeInTheDocument();
  expect(screen.queryByText("settings page")).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Production Entry" })).toBeInTheDocument();
  for (const name of ["Settings & Permissions", "Finance PI Bridge", "Label Templates", "Reprint Requests", "Reports"]) {
    expect(screen.queryByRole("link", { name })).not.toBeInTheDocument();
  }
});

it("opens Production Entry for a production login", async () => {
  at("/production", ["PRODUCTION"]);
  expect(await screen.findByText("production page")).toBeInTheDocument();
});

it("says so when roles cannot be read, without opening the screen", async () => {
  state.fail = true;
  at("/settings", ["ADMIN"]);
  expect(await screen.findByText(/could not check your access/i)).toBeInTheDocument();
  expect(screen.queryByText("settings page")).not.toBeInTheDocument();
});

it("shows a wall screen without the sidebar", async () => {
  at("/tv/gate", ["SECURITY_CONTROL"]);
  expect(await screen.findByText("gate wall")).toBeInTheDocument();
  expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
});
