import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { clearLoadFailures, endRead, startRead } from "@/lib/loadStatus";
import LoadNotice from "./LoadNotice";

afterEach(() => { clearLoadFailures(); });

it("says loading, then warns that an unread screen is not a real zero", () => {
  render(<LoadNotice />);
  act(() => { startRead(); });
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  act(() => { endRead("ols_cartons", false); });
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load live data");
  expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
});
