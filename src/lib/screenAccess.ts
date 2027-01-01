/**
 * Which roles may open which Trace screen. Mirrors Core's `trace_role_allowed_v1`;
 * Core still decides every read and write, this only keeps screens from the wrong staff.
 */
import type { OlsRole } from "@/lib/roles";

const STAFF: OlsRole[] = ["production", "packing", "dispatch", "security", "finance", "operations", "store"];

/** `admin` opens every listed screen and is not repeated here. */
const SCREEN_ROLES: Record<string, OlsRole[]> = {
  "/": STAFF,
  "/trace": STAFF,
  "/production": ["production", "operations"],
  "/stock": ["production", "operations", "store"],
  "/cartons": ["packing", "dispatch", "operations"],
  "/dpl": ["packing", "dispatch", "operations"],
  "/finance": ["finance"],
  "/dispatch": ["dispatch", "operations"],
  "/shipping": ["dispatch", "operations"],
  // Core accepts a gate scan or clearance only from Security (and admin).
  "/gate": ["security"],
  "/tv/gate": ["security", "dispatch", "operations", "display"],
  "/tv/dispatch": ["dispatch", "operations", "display"],
  "/printers": ["production", "packing", "dispatch", "operations"],
  "/print-logs": ["production", "packing", "dispatch", "finance", "operations"],
  "/reprints": [],
  "/templates": [],
  "/reports": ["finance", "operations"],
  "/settings": [],
};

export function canOpenScreen(roles: OlsRole[], pathname: string): boolean {
  const allowed = SCREEN_ROLES[pathname.replace(/(.)\/$/, "$1")];
  if (!allowed) return false;
  return roles.some((role) => role === "admin" || allowed.includes(role));
}
