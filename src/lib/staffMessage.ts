/** Turns internal error text into something floor staff can act on. Logs keep the original. */
import { errorMessage } from "@/lib/utils";

const RULES: [RegExp, string][] = [
  [/^NOT_AUTHORIZED.*/s, "Your login is not allowed to do this. Ask your supervisor."],
  [/^NOT_AUTHENTICATED.*/s, "You are signed out. Sign in again."],
  [/^([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)(?::.*)?$/s, "This could not be saved. Tell your supervisor the code $1."],
  [/^Supabase request timeout$/, "The connection timed out. Try again."],
  [/^Cannot save to database: (.*)\. Check Supabase connection\.$/s, "Cannot save: $1. Check the connection."],
  [/^Central submit is disabled\..*/s, "Sending to Central is switched off. Ask an administrator."],
  [/.*(Central readback|Central receipt).*(not |No ).*|^No correlated.*readback.*/is, "Central has not confirmed receipt yet."],
  [/.*Supabase.*(not configured|requires a configured).*|.*requires a configured Supabase.*/is, "This device is not connected to the system. Ask an administrator."],
  [/^Core denied governed reprint execution$/, "The system denied the reprint."],
  [/^Core returned .*|^Invalid .* response from .*/s, "The system gave an unexpected answer. Try again."],
  [/\bCore\b/g, "the system"],
  [/\bSupabase\b/g, "the system"],
];

export function staffMessage(error: unknown, fallback = "Something went wrong"): string {
  let text = errorMessage(error, fallback);
  for (const [pattern, plain] of RULES) text = text.replace(pattern, plain);
  return text;
}
