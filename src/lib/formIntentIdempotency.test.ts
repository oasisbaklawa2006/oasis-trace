import { beforeEach, describe, expect, it } from "vitest";
import { clearDplIntent, dplIntentScope, loadDplIntent, saveDplIntent } from "./formIntentIdempotency";

beforeEach(() => localStorage.clear());

describe("DPL intent storage", () => {
  it("returns the stored intent until it is cleared", () => {
    const scope = dplIntentScope("SO-1", ["a"]);
    const intent = { idempotencyKey: "create-dpl:1", input: { dpl_no: "DPL-1" }, cartonIds: ["a"] };
    saveDplIntent(scope, intent);
    expect(loadDplIntent(scope)).toEqual(intent);
    clearDplIntent(scope);
    expect(loadDplIntent(scope)).toBeNull();
  });

  it("scopes by carton membership, not carton order", () => {
    expect(dplIntentScope("SO-1", ["b", "a"])).toBe(dplIntentScope("SO-1", ["a", "b"]));
  });
});
