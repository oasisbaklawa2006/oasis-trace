import { describe, expect, it, vi } from "vitest";

let fail = true;
vi.mock("./supabase", () => ({
  supabaseConfigured: true,
  supabase: {
    rpc: () => new Promise(() => {}),
    from: () => ({
      select: () => Promise.resolve(fail ? { data: null, error: { message: "boom" } } : { data: [], error: null }),
    }),
  },
}));

describe("load status", () => {
  it("remembers a table that could not be read until it is read again", async () => {
    const { listTable } = await import("./data");
    const { subscribeLoad } = await import("./loadStatus");
    let last = { pending: 0, failed: 0 };
    const off = subscribeLoad((s) => { last = s; });

    fail = true;
    await expect(listTable("ols_cartons")).rejects.toThrow();
    expect(last).toEqual({ pending: 0, failed: 1 });

    fail = false;
    await listTable("ols_cartons");
    expect(last).toEqual({ pending: 0, failed: 0 });
    off();
  });
});

it("counts the reference list refresh as loading, so screens that wait on it say so", async () => {
  const { refreshReferenceCache } = await import("./data");
  const { subscribeLoad } = await import("./loadStatus");
  let pending = 0;
  const off = subscribeLoad((s) => { pending = s.pending; });
  void refreshReferenceCache();
  expect(pending).toBe(1);
  off();
});
