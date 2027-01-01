import { expect, it } from "vitest";
import { TRACE_ROUTE_SURFACE_CENSUS, blockedRouteGuidance, type DeviceSurface } from "./deviceSurfaceContract";

const routes = [...TRACE_ROUTE_SURFACE_CENSUS.map((row) => row.route), "/tv/gate", "/tv/dispatch"];

it.each(["mobile", "handheld", "tv", "pc"] as DeviceSurface[])("names screens, never paths, on %s", (surface) => {
  for (const route of routes) {
    expect(blockedRouteGuidance(route, surface)).not.toMatch(/(^|\s)\/[a-z]/);
  }
});

it("names the wall screen a phone user opened", () => {
  expect(blockedRouteGuidance("/tv/gate", "mobile")).toMatch(/^Gate TV /);
});
