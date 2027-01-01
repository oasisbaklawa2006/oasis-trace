/** The production Supabase project. A Preview build must never write to it. */
const PRODUCTION_PROJECT = "tcxvcatsqqertcnycuop";

export function assertPreviewDatabase(env: Record<string, string | undefined>): void {
  if (env.VERCEL_ENV === "preview" && env.VITE_SUPABASE_URL?.includes(PRODUCTION_PROJECT)) {
    throw new Error(
      "Preview build refused: VITE_SUPABASE_URL points at the production database. Set the Preview variables to the QA project.",
    );
  }
}
