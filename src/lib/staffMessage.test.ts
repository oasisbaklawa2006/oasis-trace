import { expect, it } from "vitest";
import { staffMessage } from "./staffMessage";

it.each([
  ["NOT_AUTHORIZED: Trace dispatch authority required", "Your login is not allowed to do this. Ask your supervisor."],
  ["TRACE_GATE_SCAN_INVALID", "This could not be saved. Tell your supervisor the code TRACE_GATE_SCAN_INVALID."],
  ["Core denied governed reprint execution", "The system denied the reprint."],
  ["Supabase request timeout", "The connection timed out. Try again."],
  ["Cannot save to database: boom. Check Supabase connection.", "Cannot save: boom. Check the connection."],
  ["Central submit is disabled. Set VITE_CENTRAL_SCAN_SUBMIT_ENABLED=true.", "Sending to Central is switched off. Ask an administrator."],
  ["No correlated independently confirmed Central readback received", "Central has not confirmed receipt yet."],
  ["Central readback is not independently confirmed", "Central has not confirmed receipt yet."],
  ["Carton is already sealed", "Carton is already sealed"],
])("turns %s into plain words", (raw, plain) => {
  expect(staffMessage(raw)).toBe(plain);
});

it("reads errors and falls back when there is nothing to say", () => {
  expect(staffMessage(new Error("Core returned an invalid reprint approval response"))).toBe("The system gave an unexpected answer. Try again.");
  expect(staffMessage(undefined, "Scan failed")).toBe("Scan failed");
});
