import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useLayoutEffect, type ReactElement } from "react";
import { ArrivalCurtainLift } from "../ArrivalCurtainLift.js";
import { PlannerArrivalShell } from "../../editor/PlannerArrivalShell.js";
import { clearRememberedArrivalRoomsForTests } from "../arrival-media.js";
import { usePlannerArrivalStore } from "../../../stores/planner-arrival-store.js";

beforeEach(() => {
  usePlannerArrivalStore.getState().reset();
  clearRememberedArrivalRoomsForTests();
});

afterEach(() => {
  cleanup();
  usePlannerArrivalStore.getState().reset();
  clearRememberedArrivalRoomsForTests();
});

/** A planner-path screen that asks the visitor something, with or without the lift. */
function AskingScreen({ lift }: { readonly lift: boolean }): ReactElement {
  return <main>{lift && <ArrivalCurtainLift />}<h1>Choose a saved layout</h1></main>;
}

function Elsewhere(): ReactElement {
  const navigate = useNavigate();
  return <button type="button" onClick={() => { void navigate("/plan"); }}>Open the planner</button>;
}

function renderUnderShell(initialEntry: string, lift: boolean): void {
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route element={<PlannerArrivalShell />}>
          <Route path="/plan" element={<AskingScreen lift={lift} />} />
          <Route path="/elsewhere" element={<Elsewhere />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe("ArrivalCurtainLift", () => {
  it("shows the trap it closes: without it, a screen already rendered under the shell is covered for good", () => {
    renderUnderShell("/plan", false);
    // The child's effects ran before the shell began the arrival, so nothing lifts this curtain.
    expect(usePlannerArrivalStore.getState().phase).toBe("covering");
    expect(screen.getByTestId("planner-threshold")).toBeTruthy();
  });

  it("lifts a curtain the shell begins after the screen's own effects ran", () => {
    renderUnderShell("/plan", true);
    expect(usePlannerArrivalStore.getState().phase).toBe("revealed");
    expect(screen.queryByTestId("planner-threshold")).toBeNull();
    expect(screen.getByRole("heading", { name: "Choose a saved layout" })).toBeTruthy();
  });

  it("lifts it on a client-side entry from another page too", () => {
    renderUnderShell("/elsewhere", true);
    expect(usePlannerArrivalStore.getState().phase).toBe("inactive");
    act(() => { screen.getByRole("button", { name: "Open the planner" }).click(); });
    expect(usePlannerArrivalStore.getState().phase).toBe("revealed");
    expect(screen.queryByTestId("planner-threshold")).toBeNull();
  });

  it("lifts a curtain begun while the screen is showing", () => {
    renderUnderShell("/plan", true);
    act(() => { usePlannerArrivalStore.getState().beginArrival({ stage: "bootstrap" }); });
    expect(usePlannerArrivalStore.getState().phase).toBe("revealed");
  });

  it("lifts an arrival begun again in the same commit as its own dismissal", () => {
    // An ancestor that begins an arrival in its own layout effect runs after the lift's (children first). The lift
    // follows the covering session, not only "covering", so the arrival begun again is lifted too.
    function BeginsOnMount({ children }: { readonly children: ReactElement }): ReactElement {
      useLayoutEffect(() => { usePlannerArrivalStore.getState().beginArrival({ stage: "bootstrap" }); }, []);
      return children;
    }
    usePlannerArrivalStore.getState().beginArrival({ stage: "route" });
    render(<BeginsOnMount><ArrivalCurtainLift /></BeginsOnMount>);
    expect(usePlannerArrivalStore.getState()).toMatchObject({ phase: "revealed", liftedForScreen: true });
  });

  it("leaves a curtain that is already lifting, or none at all, as it is", () => {
    usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" });
    usePlannerArrivalStore.getState().markRevealing();
    render(<ArrivalCurtainLift />);
    expect(usePlannerArrivalStore.getState().phase).toBe("revealing");
    cleanup();
    usePlannerArrivalStore.getState().reset();
    render(<ArrivalCurtainLift />);
    expect(usePlannerArrivalStore.getState().phase).toBe("inactive");
  });
});
