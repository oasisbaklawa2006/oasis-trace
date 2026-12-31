import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { submitWithOfflineRetry } from "@/lib/scanSubmitQueue";
import GateScan from "./GateScan";

vi.mock("@/lib/data", () => ({ listTable: vi.fn(async () => []), refreshReferenceCache: vi.fn(async () => {}) }));
vi.mock("@/hooks/useOlsSession", () => ({ useOlsSession: () => ({ session: { user: { id: "operator" } }, canSubmitCentral: true }) }));
vi.mock("@/lib/scanService", () => ({
  processDispatchGateCtnSoScan: vi.fn(async () => ({
    ok: true, recorded: true, readyForCentral: true, centralSyncStatus: "ready_to_submit",
    idempotencyKey: "gate-observation", payload: { scan_type: "dispatch_gate" }, userMessage: "Order barcode matched",
  })),
}));
vi.mock("@/lib/legacyGateHandoff", () => ({ executeLegacyGateHandoff: vi.fn() }));
vi.mock("@/lib/scanFeedback", () => ({ feedback: vi.fn(), isFeedbackEnabled: () => false, setFeedbackEnabled: vi.fn() }));
vi.mock("@/lib/leap13Evidence", () => ({ captureLeap13Evidence: vi.fn() }));
vi.mock("@/lib/centralSubmit", () => ({ isCentralSubmitEnabled: () => true }));
vi.mock("@/lib/scanSubmitQueue", () => ({ submitWithOfflineRetry: vi.fn(), subscribeScanSubmitResolution: vi.fn(() => () => {}) }));

afterEach(() => vi.clearAllMocks());

it.each([true, false])("keeps confirmed CTN-SO receipt neutral (first submit: %s)", async ok => {
  vi.mocked(submitWithOfflineRetry).mockResolvedValueOnce({
    ok, duplicate: !ok, status: "submitted", message: "Receipt confirmed",
    idempotencyKey: "gate-observation", readbackStatus: "confirmed",
    centralReference: "CS-real", submittedAt: "2026-12-12T10:00:00Z",
  });
  render(<GateScan />);
  const input = screen.getByRole("textbox", { name: "Gate scan barcode input" });
  fireEvent.change(input, { target: { value: "CTN-SO-2026-000136" } });
  fireEvent.keyDown(input, { key: "Enter" });
  const submit = await screen.findByRole("button", { name: "Submit to Central" });
  const pending = await screen.findByText("Order barcode observation only. No Gate clearance granted.");
  expect(pending.closest('[role="status"]')).not.toHaveClass("border-success");
  fireEvent.click(submit);
  const confirmed = await screen.findByText("Order barcode observation recorded by Core. No Gate clearance granted.");
  const status = confirmed.closest('[role="status"]');
  expect(status).toBeInTheDocument();
  expect(status).not.toHaveClass("border-success");
  expect(status).not.toHaveTextContent("GREEN —");
});
