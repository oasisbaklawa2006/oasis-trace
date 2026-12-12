// Authorization must come exclusively from server-managed Auth metadata.
const SUBMIT_ROLES = new Set(["admin", "dispatch", "security"]);

export function canSubmitCentralScan(user: { app_metadata?: unknown }): boolean {
  const metadata = user.app_metadata;
  if (metadata === null || typeof metadata !== "object" || Array.isArray(metadata)) {
    return false;
  }
  const roles = (metadata as Record<string, unknown>).ols_roles;
  return Array.isArray(roles) &&
    roles.every((role): role is string => typeof role === "string") &&
    roles.some((role) => SUBMIT_ROLES.has(role));
}
