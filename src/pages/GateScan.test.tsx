import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { submitWithOfflineRetry } from "@/lib/scanSubmitQueue";
import GateScan from "./GateScan";

vi.mock("@/lib/data", () => ({ listTable: vi.fn(async () => []) }));
vi.mock("@/hooks/useOlsSession", () => ({
  useOlsSession: () => ({ session: { user: { id: "operator" } }, canSubmitCentral: true }),
}));
vi.mock("@/lib/scanService", () => ({
  processDispatchGateCtnSoScan: vi.fn(async () => ({
    ok: true,
    recorded: false,
    readyForCentral: true,
    idempotencyKey: "gate-observation",
    payload: { scan_type: "dispatch_gate" },
    userMessage: "Order barcode matches — awaiting Core receipt, not Gate release",
  })),
}));
vi.mock("@/lib/scanSubmitQueue", () => ({
  submitWithOfflineRetry: vi.fn(),
  subscribeScanSubmitResolution: vi.fn(() => () => {}),
}));

afterEach(() => vi.unstubAllEnvs());

it.each([
  { ok: true, duplicate: undefined, message: "Submitted to Central" },
  { ok: false, duplicate: true, message: "Scan already recorded" },
])("shows a neutral Gate observation after a Core receipt ($message)", async (result) => {
  vi.stubEnv("VITE_CENTRAL_SCAN_SUBMIT_ENABLED", "true");
  vi.mocked(submitWithOfflineRetry).mockResolvedValueOnce({ ...result, status: "submitted" });
  render(<GateScan />);

  const input = screen.getByRole("textbox", { name: "Gate scan barcode input" });
  fireEvent.change(input, { target: { value: "CTN-SO-2026-000136" } });
  fireEvent.keyDown(input, { key: "Enter" });
  const submit = await screen.findByRole("button", { name: "Submit to Central" });
  expect(screen.getByRole("status")).toHaveTextContent("awaiting Core receipt");

  fireEvent.click(submit);
  const observation = await screen.findByText("Order barcode observation recorded by Core. No Gate clearance granted.");
  expect(screen.getByRole("status")).toContainElement(observation);
  expect(screen.getByRole("status")).not.toHaveClass("border-success");
  expect(screen.queryByText(/awaiting Core receipt/)).not.toBeInTheDocument();
});
