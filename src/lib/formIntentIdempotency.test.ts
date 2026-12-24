import { afterEach, describe, expect, it } from "vitest";
import {
  clearFormIntentKey,
  dplIntentScope,
  getOrCreateFormIntentKey,
  productionIntentScope,
} from "./formIntentIdempotency";

const PROD_SCOPE = productionIntentScope({
  department_id: "d1",
  product_id: "p1",
  tray_count: "2",
  mfg_date: "2026-12-24",
  shift: "A",
  net_weight: "1",
  gross_weight: "1.1",
  shelf_life_days: "90",
  qc_status: "pending",
});

afterEach(() => {
  clearFormIntentKey("production", PROD_SCOPE);
  clearFormIntentKey("dpl", dplIntentScope("SO-1", ["c-2", "c-1"]));
  localStorage.clear();
});

describe("formIntentIdempotency", () => {
  it("reuses the same key for the same scope across calls", () => {
    const a = getOrCreateFormIntentKey("production", PROD_SCOPE, "create-production");
    const b = getOrCreateFormIntentKey("production", PROD_SCOPE, "create-production");
    expect(a).toBe(b);
    expect(a.startsWith("create-production:")).toBe(true);
  });

  it("clears a stored key so the next call mints a new one", () => {
    const first = getOrCreateFormIntentKey("production", PROD_SCOPE, "create-production");
    clearFormIntentKey("production", PROD_SCOPE);
    const second = getOrCreateFormIntentKey("production", PROD_SCOPE, "create-production");
    expect(second).not.toBe(first);
  });

  it("uses carton order in dplIntentScope without affecting membership", () => {
    expect(dplIntentScope("SO-1", ["b", "a"])).toBe(dplIntentScope("SO-1", ["a", "b"]));
  });
});