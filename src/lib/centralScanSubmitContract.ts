export const CENTRAL_SCAN_SUBMIT_ROLES = ["admin", "dispatch", "security"] as const;

export function hasAuthoritativeSubmitRole(appMetadata: unknown): boolean {
  if (!appMetadata || typeof appMetadata !== "object") return false;
  const roles = (appMetadata as { ols_roles?: unknown }).ols_roles;
  return Array.isArray(roles) && roles.some(
    role => typeof role === "string" && CENTRAL_SCAN_SUBMIT_ROLES.includes(role as typeof CENTRAL_SCAN_SUBMIT_ROLES[number]),
  );
}

function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, normalize(item)]),
    );
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalize(value));
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export interface CentralScanReceipt {
  idempotency_key: string;
  request_fingerprint: string;
  actor_id: string;
  central_reference: string;
  submitted_at: string;
  status: "submitted";
}

export interface SignedCentralScanReceipt {
  receipt: CentralScanReceipt;
  receipt_signature: string;
}

function fromHex(value: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) return null;
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export async function signCentralScanReceipt(secret: string, receipt: CentralScanReceipt): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(canonicalJson(receipt)));
  return [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function verifyCentralScanReceipt(
  secret: string,
  signed: unknown,
  expected: Pick<CentralScanReceipt, "idempotency_key" | "request_fingerprint" | "actor_id">,
): Promise<CentralScanReceipt | null> {
  if (!secret.trim() || !signed || typeof signed !== "object") return null;
  const candidate = signed as Partial<SignedCentralScanReceipt>;
  const receipt = candidate.receipt;
  const signature = typeof candidate.receipt_signature === "string" ? fromHex(candidate.receipt_signature) : null;
  if (!receipt || !signature || receipt.status !== "submitted") return null;
  if (receipt.idempotency_key !== expected.idempotency_key ||
      receipt.request_fingerprint !== expected.request_fingerprint || receipt.actor_id !== expected.actor_id ||
      typeof receipt.central_reference !== "string" || !receipt.central_reference.trim() ||
      /^(?:DRY-RUN-|MOCK-CENTRAL-|CENTRAL-)/i.test(receipt.central_reference.trim()) ||
      typeof receipt.submitted_at !== "string" || !Number.isFinite(Date.parse(receipt.submitted_at))) return null;

  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"],
  );
  const valid = await crypto.subtle.verify(
    "HMAC", key, signature, new TextEncoder().encode(canonicalJson(receipt)),
  );
  return valid ? receipt as CentralScanReceipt : null;
}

export function sameRequestIdentity(
  row: { created_by?: unknown; payload?: unknown; scan_history_id?: unknown },
  actorId: string,
  payload: unknown,
  scanHistoryId: string | null,
): boolean {
  return row.created_by === actorId && row.scan_history_id === scanHistoryId &&
    canonicalJson(row.payload) === canonicalJson(payload);
}
