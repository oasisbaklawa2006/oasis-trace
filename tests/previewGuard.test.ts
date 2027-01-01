import { describe, expect, it } from "vitest";
import { assertPreviewDatabase } from "../scripts/preview-guard";

const PRODUCTION = "https://tcxvcatsqqertcnycuop.supabase.co";

describe("preview build guard", () => {
  it("fails a Vercel Preview build that points at the production database", () => {
    expect(() => assertPreviewDatabase({ VERCEL_ENV: "preview", VITE_SUPABASE_URL: PRODUCTION })).toThrow(/production database/i);
  });

  it.each([
    ["a production build", { VERCEL_ENV: "production", VITE_SUPABASE_URL: PRODUCTION }],
    ["a Preview on the QA database", { VERCEL_ENV: "preview", VITE_SUPABASE_URL: "https://skhpmltfjgqitntkmclb.supabase.co" }],
    ["a Preview with no database", { VERCEL_ENV: "preview" }],
    ["a local build", { VITE_SUPABASE_URL: PRODUCTION }],
  ])("allows %s", (_name, env) => {
    expect(() => assertPreviewDatabase(env)).not.toThrow();
  });
});
