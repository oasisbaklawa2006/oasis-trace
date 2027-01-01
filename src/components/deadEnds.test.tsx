import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, it, vi } from "vitest";
import RoleRouteGuard from "./RoleRouteGuard";
import SurfaceBlocked from "@/pages/SurfaceBlocked";
import { PageHeader } from "./PageHeader";
import type { OlsRole } from "@/lib/roles";

let roles: OlsRole[] = [];
vi.mock("@/lib/supabase", () => ({ supabaseConfigured: true, supabase: null }));
vi.mock("@/hooks/useOlsSession", () => ({ useOlsSession: () => ({ roles, rolesKnown: true, rolesSettled: true }) }));
let surface = "mobile";
vi.mock("@/context/DeviceSurfaceContext", () => ({ useDeviceSurface: () => ({ surface }) }));

it("sends a wall-screen account to its wall screens", () => {
  roles = ["display"];
  surface = "pc";
  render(<MemoryRouter><Routes><Route element={<RoleRouteGuard />}><Route path="/" element={<p />} /></Route></Routes></MemoryRouter>);
  expect(screen.getByRole("link", { name: "Open Gate TV" })).toHaveAttribute("href", "/tv/gate");
  expect(screen.getByRole("link", { name: "Open Dispatch TV" })).toHaveAttribute("href", "/tv/dispatch");
});

it("offers Gate Scan on a blocked phone screen only to roles that can open it", () => {
  roles = ["finance"];
  render(<MemoryRouter initialEntries={["/production"]}><SurfaceBlocked /></MemoryRouter>);
  expect(screen.queryByRole("link", { name: "Gate Scan" })).toBeNull();
});

it("names the browser tab after the screen", () => {
  render(<PageHeader title="Print Logs" />);
  expect(document.title).toBe("Print Logs · Oasis Trace");
});

it("does not offer wall screens on a phone, where they are blocked", () => {
  roles = ["display"];
  surface = "mobile";
  render(<MemoryRouter><Routes><Route element={<RoleRouteGuard />}><Route path="/" element={<p />} /></Route></Routes></MemoryRouter>);
  expect(screen.queryByRole("link", { name: "Open Gate TV" })).toBeNull();
});
