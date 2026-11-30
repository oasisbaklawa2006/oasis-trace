import { describe, expect, it } from "vitest";
import { canSubmitCentralScan } from "../supabase/functions/submit-central-scan/authorization";

describe("submit-central-scan trusted role authorization", () => {
  it.each(["admin", "dispatch", "security"])("permits trusted %s", (role) => {
    expect(canSubmitCentralScan({ app_metadata: { ols_roles: [role] } })).toBe(true);
  });

  it.each(["admin", "dispatch", "security"])("rejects self-asserted %s", (role) => {
    const user = { app_metadata: {}, user_metadata: { ols_roles: [role] } };
    expect(canSubmitCentralScan(user)).toBe(false);
  });

  it("rejects a self-asserted role even when trusted metadata is missing", () => {
    const user = { user_metadata: { ols_roles: ["admin"] } };
    // Keep the optional field explicit to exercise missing metadata.
    expect(canSubmitCentralScan({ ...user, app_metadata: undefined })).toBe(false);
  });

  it("does not elevate a trusted buyer role", () => {
    const user = {
      app_metadata: { ols_roles: ["buyer"] },
      user_metadata: { ols_roles: ["admin", "dispatch", "security"] },
    };
    expect(canSubmitCentralScan(user)).toBe(false);
  });

  it("does not revoke an authorized trusted role based on user metadata", () => {
    const user = {
      app_metadata: { ols_roles: ["dispatch"] },
      user_metadata: { ols_roles: ["buyer"] },
    };
    expect(canSubmitCentralScan(user)).toBe(true);
  });

  it.each([undefined, null, [], "admin", { ols_roles: "admin" }, { ols_roles: [] },
    { ols_roles: [1, "admin"] }, { ols_roles: ["ADMIN"] }, { ols_roles: ["buyer"] }])
    ("fails closed for malformed or unauthorized metadata: %j", (app_metadata) => {
      expect(canSubmitCentralScan({ app_metadata })).toBe(false);
    });
});
