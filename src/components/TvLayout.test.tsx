// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as data from "@/lib/data";
import TvLayout from "./TvLayout";

const renderWall = () =>
  render(
    <MemoryRouter initialEntries={["/tv/gate"]}>
      <Routes>
        <Route element={<TvLayout />}>
          <Route path="/tv/gate" element={<p>board</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

const setOnline = (online: boolean) => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
  act(() => {
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  });
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("wall screen connection notice", () => {
  it("says nothing while connected", () => {
    renderWall();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("warns that the board is not updating when the network drops, and clears when it returns", () => {
    renderWall();
    setOnline(false);
    expect(screen.getByRole("alert").textContent).toContain("Not updating");
    expect(screen.getByText("board")).toBeTruthy();
    setOnline(true);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("warns when the latest read failed although the network is up", () => {
    vi.spyOn(data, "subscribeMode").mockImplementation((listener) => {
      listener("error");
      return () => {};
    });
    renderWall();
    expect(screen.getByRole("alert").textContent).toContain("latest data could not be read");
  });
});
