import { describe, expect, it } from "vitest";
import {
  hasAuthoritativeSubmitRole,
  sameRequestIdentity,
  signCentralScanReceipt,
  verifyCentralScanReceipt,
} from "./centralScanSubmitContract";

const secret = "test-only-shared-secret";
const identity = {
  idempotency_key: "barcode_app|dispatch_gate|CTN-SO-2026-0001|order-1",
  request_fingerprint: "f".repeat(64),
  actor_id: "actor-1",
};
const receipt = {
  ...identity,
  central_reference: "550e8400-e29b-41d4-a716-446655440099",
  submitted_at: "2026-12-10T12:00:00.000Z",
  status: "submitted" as const,
};

describe("submit-central-scan signed authority contract", () => {
  it("accepts only trusted app_metadata role claims", () => {
    expect(hasAuthoritativeSubmitRole({ ols_roles: ["dispatch"] })).toBe(true);
    // user_metadata is deliberately not an input to this authorization contract.
    expect(hasAuthoritativeSubmitRole(undefined)).toBe(false);
    expect(hasAuthoritativeSubmitRole({ ols_roles: ["buyer"] })).toBe(false);
    expect(hasAuthoritativeSubmitRole({ user_metadata: { ols_roles: ["admin"] } })).toBe(false);
  });

  it("verifies an authenticated receipt bound to actor, operation, and fingerprint", async () => {
    const signed = { receipt, receipt_signature: await signCentralScanReceipt(secret, receipt) };
    await expect(verifyCentralScanReceipt(secret, signed, identity)).resolves.toEqual(receipt);
  });

  it.each([
    undefined,
    { receipt, receipt_signature: "00".repeat(32) },
    { receipt: { ...receipt, actor_id: "other-actor" }, receipt_signature: "00".repeat(32) },
    { receipt: { ...receipt, central_reference: "DRY-RUN-123" }, receipt_signature: "00".repeat(32) },
    { receipt: { ...receipt, central_reference: "CENTRAL-not-real" }, receipt_signature: "00".repeat(32) },
  ])("rejects absent, forged, or synthetic receipts", async signed => {
    await expect(verifyCentralScanReceipt(secret, signed, identity)).resolves.toBeNull();
  });

  it("fails closed when the signing secret is absent", async () => {
    const signed = { receipt, receipt_signature: await signCentralScanReceipt(secret, receipt) };
    await expect(verifyCentralScanReceipt("", signed, identity)).resolves.toBeNull();
  });

  it("detects actor, payload, or scan-history changes on an idempotency replay", () => {
    const row = { created_by: "actor-1", payload: { b: 2, a: 1 }, scan_history_id: "hist-1" };
    expect(sameRequestIdentity(row, "actor-1", { a: 1, b: 2 }, "hist-1")).toBe(true);
    expect(sameRequestIdentity(row, "actor-2", { a: 1, b: 2 }, "hist-1")).toBe(false);
    expect(sameRequestIdentity(row, "actor-1", { a: 2, b: 1 }, "hist-1")).toBe(false);
    expect(sameRequestIdentity(row, "actor-1", { a: 1, b: 2 }, "hist-2")).toBe(false);
  });
});
