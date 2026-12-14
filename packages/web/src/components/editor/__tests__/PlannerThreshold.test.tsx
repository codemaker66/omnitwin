import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlannerThreshold } from "../PlannerThreshold.js";
import { PlannerArrivalShell } from "../PlannerArrivalShell.js";
import { clearRememberedArrivalRoomsForTests, rememberArrivalRoom } from "../../shared/arrival-media.js";
import {
  THRESHOLD_REVEAL_MS,
  usePlannerArrivalStore,
} from "../../../stores/planner-arrival-store.js";

beforeEach(() => {
  usePlannerArrivalStore.getState().reset();
  clearRememberedArrivalRoomsForTests();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  usePlannerArrivalStore.getState().reset();
  clearRememberedArrivalRoomsForTests();
});

describe("PlannerThreshold", () => {
  it("renders nothing while inactive", () => {
    render(
      <MemoryRouter initialEntries={["/plan"]}>
        <PlannerThreshold />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId("planner-threshold")).toBeNull();
  });

  it("covers the planner with honest stage status and unmounts after the reveal dissolve", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const session = usePlannerArrivalStore.getState().beginArrival({
      stage: "gpu",
      roomSlug: "grand-hall",
      roomName: "Grand Hall",
      isTradesHall: true,
    });
    render(
      <MemoryRouter initialEntries={["/plan/cfg-1"]}>
        <PlannerThreshold />
      </MemoryRouter>,
    );
    const curtain = screen.getByTestId("planner-threshold");
    expect(curtain.getAttribute("data-revealing")).toBe("false");
    expect(curtain.getAttribute("data-venue-image")).toBe("grand-hall");
    expect(screen.getByRole("heading", { name: "Grand Hall" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Preparing the 3D view…");

    act(() => { usePlannerArrivalStore.getState().markRevealing(session); });
    expect(screen.getByTestId("planner-threshold").getAttribute("data-revealing")).toBe("true");

    act(() => { vi.advanceTimersByTime(THRESHOLD_REVEAL_MS - 1); });
    expect(screen.getByTestId("planner-threshold")).toBeTruthy();

    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.queryByTestId("planner-threshold")).toBeNull();
    expect(usePlannerArrivalStore.getState().phase).toBe("revealed");
  });

  it("unmounts immediately when dismissed on error or 2D switch", () => {
    usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" });
    render(
      <MemoryRouter initialEntries={["/plan/cfg-1"]}>
        <PlannerThreshold />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("planner-threshold")).toBeTruthy();
    act(() => { usePlannerArrivalStore.getState().dismissImmediately(); });
    expect(screen.queryByTestId("planner-threshold")).toBeNull();
  });

  it("keeps the exact same threshold and video DOM nodes mounted across /plan -> /plan/:code redirect", () => {
    let navToSaved: (() => void) | null = null;
    function BarePlanStub() {
      const navigate = useNavigate();
      navToSaved = () => {
        rememberArrivalRoom("cfg-grand-42", {
          roomSlug: "grand-hall",
          roomName: "Grand Hall",
          venueName: "Trades Hall of Glasgow",
          isTradesHall: true,
        });
        usePlannerArrivalStore.getState().updateArrival({
          roomSlug: "grand-hall",
          roomName: "Grand Hall",
          isTradesHall: true,
        });
        void navigate("/plan/cfg-grand-42", { replace: true });
      };
      return <div data-testid="bare-route" />;
    }
    const { container } = render(
      <MemoryRouter initialEntries={["/plan"]}>
        <Routes>
          <Route element={<PlannerArrivalShell />}>
            <Route path="/plan" element={<BarePlanStub />} />
            <Route path="/plan/:code" element={<div data-testid="saved-route" />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    const initialThreshold = screen.getByTestId("planner-threshold");
    const initialVideo = container.querySelector("video");
    expect(initialVideo).not.toBeNull();

    act(() => { navToSaved?.(); });

    expect(screen.getByTestId("saved-route")).toBeTruthy();
    // Exact same DOM references: zero unmount/remount, zero video restart.
    expect(screen.getByTestId("planner-threshold")).toBe(initialThreshold);
    expect(container.querySelector("video")).toBe(initialVideo);
    expect(initialThreshold.getAttribute("data-venue-image")).toBe("grand-hall");
  });
});
