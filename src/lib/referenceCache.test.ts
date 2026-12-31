import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("./supabase", () => ({ supabase: { rpc }, supabaseConfigured: true }));

import { refreshReferenceCache } from "./data";

describe("refreshReferenceCache", () => {
  beforeEach(() => {
    rpc.mockReset();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("asks Core to refresh the product and order lists", async () => {
    rpc.mockResolvedValue({ error: null });
    await refreshReferenceCache();
    expect(rpc).toHaveBeenCalledWith("trace_refresh_reference_cache_v1");
  });

  it("does not block the screen when Core refuses or the request fails", async () => {
    rpc.mockResolvedValue({ error: { message: "function does not exist" } });
    await expect(refreshReferenceCache()).resolves.toBeUndefined();
    rpc.mockRejectedValue(new Error("network"));
    await expect(refreshReferenceCache()).resolves.toBeUndefined();
  });
});
