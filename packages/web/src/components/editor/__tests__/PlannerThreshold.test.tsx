import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlannerThreshold } from "../PlannerThreshold.js";
import { PlannerBehindCurtain } from "../PlannerBehindCurtain.js";
import { letter, registerEscapeLayer, registerKeyBindings } from "../../../lib/planner-keys.js";
import { PlannerArrivalShell } from "../PlannerArrivalShell.js";
import { clearRememberedArrivalRoomsForTests, rememberArrivalRoom } from "../../shared/arrival-media.js";
import { useHallViewStore } from "../../../stores/hall-view-store.js";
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
    act(() => {
      usePlannerArrivalStore.getState().markPhotographsHere();
      usePlannerArrivalStore.getState().updateArrival({ stage: "gpu" });
    });
    const initialVideo = container.querySelector("video");
    expect(initialVideo).not.toBeNull();

    act(() => { navToSaved?.(); });

    expect(screen.getByTestId("saved-route")).toBeTruthy();
    // Exact same DOM references: zero unmount/remount, zero video restart.
    expect(screen.getByTestId("planner-threshold")).toBe(initialThreshold);
    expect(container.querySelector("video")).toBe(initialVideo);
    expect(initialThreshold.getAttribute("data-venue-image")).toBe("grand-hall");
  });

  // T-1080: asked for as the curtain came, the film's 1.2 or 2.5 MB went down the line in front of the planner's own
  // files. The 3D view began a second later for it on a phone, and three on a computer on a hall's shared Wi-Fi.
  it.each(["route", "bootstrap", "layout"] as const)("leaves the line to the planner at the stage %s, and asks for its film once the 3D view is being prepared", (stage) => {
    usePlannerArrivalStore.getState().beginArrival({ stage, roomSlug: "grand-hall", roomName: "Grand Hall", isTradesHall: true });
    usePlannerArrivalStore.getState().markPhotographsHere();
    const { container } = render(<MemoryRouter initialEntries={["/plan"]}><PlannerThreshold /></MemoryRouter>);
    expect(screen.getByTestId("planner-threshold").getAttribute("data-venue-image")).toBe("grand-hall");
    expect(container.querySelector("video")).toBeNull();
    act(() => { usePlannerArrivalStore.getState().updateArrival({ stage: "gpu" }); });
    const film = container.querySelector("video");
    expect(film).not.toBeNull();
    act(() => { usePlannerArrivalStore.getState().updateArrival({ stage: "surfaces" }); });
    expect(container.querySelector("video")).toBe(film);
  });

  // Asked for beside them, it took up to two of the photographs' megabytes of that Wi-Fi: the site's host hands out in
  // turns whatever is wanted. The curtain, which waits for them, lifted some two seconds later for it.
  it("keeps the film back until the hall's photographs are here, also where the hall itself fetches them", () => {
    useHallViewStore.setState({ surfaces: null });
    usePlannerArrivalStore.getState().beginArrival({ stage: "gpu", roomSlug: "grand-hall", roomName: "Grand Hall", isTradesHall: true });
    const { container } = render(<MemoryRouter initialEntries={["/plan/k7m2q"]}><PlannerThreshold /></MemoryRouter>);
    expect(screen.getByTestId("planner-threshold").getAttribute("data-venue-image")).toBe("grand-hall");
    expect(container.querySelector("video")).toBeNull();
    act(() => { usePlannerArrivalStore.getState().updateArrival({ stage: "surfaces" }); });
    act(() => { useHallViewStore.getState().startSurfaces(2); });
    act(() => { useHallViewStore.getState().settleSurface(true); });
    expect(container.querySelector("video")).toBeNull();
    act(() => { useHallViewStore.getState().settleSurface(true); });
    expect(container.querySelector("video")).not.toBeNull();
    act(() => { useHallViewStore.getState().endSurfaces(); });
  });

  it("asks for no film once the curtain lifts, and keeps the one that plays until it has gone", () => {
    const arrive = (): number => usePlannerArrivalStore.getState().beginArrival({ stage: "surfaces", roomSlug: "grand-hall", roomName: "Grand Hall", isTradesHall: true });
    const first = arrive();
    const { container } = render(<MemoryRouter initialEntries={["/plan"]}><PlannerThreshold /></MemoryRouter>);
    act(() => { usePlannerArrivalStore.getState().markRevealing(first, "ceiling"); });
    act(() => { usePlannerArrivalStore.getState().markPhotographsHere(); });
    expect(screen.getByTestId("planner-threshold")).toBeTruthy();
    expect(container.querySelector("video")).toBeNull();
    act(() => { usePlannerArrivalStore.getState().finishReveal(first); });

    let second = 0;
    act(() => { second = arrive(); });
    const film = container.querySelector("video");
    expect(film).not.toBeNull();
    act(() => { usePlannerArrivalStore.getState().markRevealing(second); });
    expect(container.querySelector("video")).toBe(film);
  });
});

describe("the planner behind the curtain", () => {
  function renderBehind(): { behind: HTMLElement; control: HTMLElement } {
    render(
      <MemoryRouter initialEntries={["/plan"]}>
        <PlannerBehindCurtain>
          <button type="button">A dock control</button>
        </PlannerBehindCurtain>
        <PlannerThreshold />
      </MemoryRouter>,
    );
    return { behind: screen.getByTestId("planner-behind-threshold"), control: screen.getByRole("button", { name: "A dock control" }) };
  }

  it("is out of reach while the curtain covers it, while the curtain's own links stay reachable", () => {
    const session = usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" });
    const { behind, control } = renderBehind();
    expect(behind.hasAttribute("inert")).toBe(true);
    expect(control.closest("[inert]")).toBe(behind);
    expect(screen.getByRole("link", { name: "Venviewer home" }).closest("[inert]")).toBeNull();

    act(() => { usePlannerArrivalStore.getState().markRevealing(session); });
    expect(behind.hasAttribute("inert")).toBe(false);
  });

  it("is reachable at once when the curtain is dismissed, and when no arrival is running", () => {
    usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" });
    const { behind } = renderBehind();
    act(() => { usePlannerArrivalStore.getState().dismissImmediately(); });
    expect(behind.hasAttribute("inert")).toBe(false);

    cleanup();
    usePlannerArrivalStore.getState().reset();
    expect(renderBehind().behind.hasAttribute("inert")).toBe(false);
  });

  it("holds the keyboard until the curtain has gone, its dissolve included: no shortcut acts and Escape goes no further", () => {
    // inert reaches focus and pointers, not the planner's keymap on the window: a restored draft is one undo step,
    // and Escape skips a Grand Assembly held unseen behind the curtain.
    const undo = vi.fn();
    const tool = vi.fn();
    const stepBack = vi.fn();
    const removeBindings = registerKeyBindings([
      { keys: letter("z", { mod: true }), run: undo },
      { keys: letter("m"), run: tool },
    ]);
    const removeLayer = registerEscapeLayer({ kind: "operation", isOpen: () => true, escape: stepBack });
    try {
      const session = usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" });
      renderBehind();

      fireEvent.keyDown(window, { key: "z", code: "KeyZ", ctrlKey: true });
      fireEvent.keyDown(window, { key: "m", code: "KeyM" });
      fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
      expect(undo).not.toHaveBeenCalled();
      expect(tool).not.toHaveBeenCalled();
      expect(stepBack).not.toHaveBeenCalled();

      // As the curtain dissolves the planner is not yet in reach: Escape does not fall through to its layers.
      act(() => { usePlannerArrivalStore.getState().markRevealing(session); });
      fireEvent.keyDown(window, { key: "z", code: "KeyZ", ctrlKey: true });
      fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
      expect(undo).not.toHaveBeenCalled();
      expect(stepBack).not.toHaveBeenCalled();

      act(() => { usePlannerArrivalStore.getState().finishReveal(session); });
      fireEvent.keyDown(window, { key: "z", code: "KeyZ", ctrlKey: true });
      fireEvent.keyDown(window, { key: "m", code: "KeyM" });
      fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
      expect(undo).toHaveBeenCalledOnce();
      expect(tool).toHaveBeenCalledOnce();
      expect(stepBack).toHaveBeenCalledOnce();
    } finally {
      removeBindings();
      removeLayer();
    }
  });

  const announcerNode = (): Element | null => document.querySelector(".vv-arrival__announce");

  it("reads the work line while it covers, then says once, as it lifts, that the room is open, and still says it after", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const session = usePlannerArrivalStore.getState().beginArrival({
      stage: "gpu", roomSlug: "grand-hall", roomName: "Grand Hall", isTradesHall: true,
    });
    renderBehind();
    // One status while it covers: the work line, its activity indicator inside, as the activity convention asks.
    const regions = screen.getAllByRole("status");
    expect(regions).toHaveLength(1);
    expect(regions[0]?.textContent).toContain("Preparing the 3D view…");
    expect(regions[0]?.querySelector("[data-activity-indicator]")).not.toBeNull();
    // The heading is not read out on its own.
    expect(screen.getByRole("heading", { name: "Grand Hall" }).closest("[aria-live]")).toBeNull();
    // The announcer is polite and silent until the lift.
    expect(announcerNode()?.getAttribute("aria-live")).toBe("polite");
    expect(announcerNode()?.textContent).toBe("");

    act(() => { usePlannerArrivalStore.getState().markRevealing(session); });
    expect(announcerNode()?.textContent).toBe("Grand Hall is open.");
    act(() => { vi.advanceTimersByTime(THRESHOLD_REVEAL_MS); });
    expect(screen.queryByTestId("planner-threshold")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(announcerNode()?.textContent).toBe("Grand Hall is open.");
  });

  it("keeps one announcer node from before the arrival to after the lift, so its word is read once", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    renderBehind();
    const node = announcerNode();
    expect(node).not.toBeNull();
    let session = 0;
    act(() => {
      session = usePlannerArrivalStore.getState().beginArrival({
        stage: "gpu", roomSlug: "grand-hall", roomName: "Grand Hall", isTradesHall: true,
      });
    });
    expect(screen.getByTestId("planner-threshold")).toBeTruthy();
    expect(announcerNode()).toBe(node);
    act(() => { usePlannerArrivalStore.getState().markRevealing(session); });
    expect(announcerNode()).toBe(node);
    act(() => { vi.advanceTimersByTime(THRESHOLD_REVEAL_MS); });
    expect(screen.queryByTestId("planner-threshold")).toBeNull();
    expect(announcerNode()).toBe(node);
    expect(node?.textContent).toBe("Grand Hall is open.");

    // The next arrival empties it, so its own "open" is a change that is read, even in the same words.
    act(() => { usePlannerArrivalStore.getState().beginArrival({ stage: "gpu", roomName: "Grand Hall" }); });
    expect(announcerNode()).toBe(node);
    expect(node?.textContent).toBe("");
  });

  it("leaves nothing to be read later when the arrival ends without a lift", () => {
    usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" });
    renderBehind();
    expect(screen.getByRole("status").textContent).toContain("Preparing the 3D view…");
    act(() => { usePlannerArrivalStore.getState().dismissImmediately(); });
    expect(screen.queryByRole("status")).toBeNull();
    expect(announcerNode()?.textContent).toBe("");
  });

  it("says what lifted the curtain, the gate or its ceiling, on the announcer that outlasts it, until the next arrival", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const first = usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" });
    renderBehind();
    expect(announcerNode()?.hasAttribute("data-lift-cause")).toBe(false);
    act(() => { usePlannerArrivalStore.getState().markRevealing(first, "gate"); });
    act(() => { vi.advanceTimersByTime(THRESHOLD_REVEAL_MS); });
    expect(screen.queryByTestId("planner-threshold")).toBeNull();
    expect(announcerNode()?.getAttribute("data-lift-cause")).toBe("gate");
    let second = 0;
    act(() => { second = usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" }); });
    expect(announcerNode()?.hasAttribute("data-lift-cause")).toBe(false);
    act(() => { usePlannerArrivalStore.getState().markRevealing(second, "ceiling"); });
    expect(announcerNode()?.getAttribute("data-lift-cause")).toBe("ceiling");
  });

  /** The planner behind the curtain with its main region, as the cockpit and the chromes give it (#main-content). */
  function renderPlannerWithMain(): { main: HTMLElement; control: HTMLElement } {
    render(
      <MemoryRouter initialEntries={["/plan"]}>
        <PlannerBehindCurtain>
          <main id="main-content" aria-label="The room"><button type="button">A dock control</button></main>
        </PlannerBehindCurtain>
        <button type="button">Outside the planner</button>
        <PlannerThreshold />
      </MemoryRouter>,
    );
    return { main: screen.getByRole("main", { name: "The room" }), control: screen.getByRole("button", { name: "Outside the planner" }) };
  }

  it("hands focus to the planner's main region at the lift when it was on the curtain's own link, without scrolling", () => {
    const session = usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" });
    const { main } = renderPlannerWithMain();
    const link = screen.getByRole("link", { name: "Venviewer home" });
    link.focus();
    expect(document.activeElement).toBe(link);
    const focus = vi.spyOn(main, "focus");
    act(() => { usePlannerArrivalStore.getState().markRevealing(session); });
    expect(document.activeElement).toBe(main);
    expect(main.getAttribute("tabindex")).toBe("-1");
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    // The dissolving curtain takes no focus back on its way out.
    expect(screen.getByTestId("planner-threshold").hasAttribute("inert")).toBe(true);
  });

  it("never moves focus at the lift when it was not on the curtain", () => {
    const session = usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" });
    const { main, control } = renderPlannerWithMain();
    control.focus();
    act(() => { usePlannerArrivalStore.getState().markRevealing(session); });
    expect(document.activeElement).toBe(control);
    expect(main.hasAttribute("tabindex")).toBe(false);
  });

  it("gives an arrival begun within the dissolve its curtain back: the same node covers again, its links in reach", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const first = usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" });
    const { main } = renderPlannerWithMain();
    const curtain = screen.getByTestId("planner-threshold");
    screen.getByRole("link", { name: "Venviewer home" }).focus();
    act(() => { usePlannerArrivalStore.getState().markRevealing(first); });
    expect(curtain.hasAttribute("inert")).toBe(true);
    expect(document.activeElement).toBe(main);
    // A room picked on the slate, or Back to another layout, within the dissolve: no timer has run, so the curtain
    // never unmounted, and the planner goes back behind it.
    act(() => { usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" }); });
    expect(screen.getByTestId("planner-threshold")).toBe(curtain);
    expect(curtain.hasAttribute("inert")).toBe(false);
    expect(screen.getByRole("link", { name: "Venviewer home" }).closest("[inert]")).toBeNull();
    expect(screen.getByTestId("planner-behind-threshold").hasAttribute("inert")).toBe(true);
  });

  it("lets the dark boot ground go once the arrival is over, not before", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    document.documentElement.dataset["routeBoot"] = "planner";
    try {
      // The curtain mounts first, then the shell begins the arrival: mounting does not let the ground go.
      renderBehind();
      expect(document.documentElement.dataset["routeBoot"]).toBe("planner");
      let session = 0;
      act(() => { session = usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" }); });
      expect(document.documentElement.dataset["routeBoot"]).toBe("planner");
      act(() => { usePlannerArrivalStore.getState().markRevealing(session); });
      expect(document.documentElement.dataset["routeBoot"]).toBe("planner");
      act(() => { vi.advanceTimersByTime(THRESHOLD_REVEAL_MS); });
      expect(document.documentElement.dataset["routeBoot"]).toBeUndefined();
    } finally {
      delete document.documentElement.dataset["routeBoot"];
    }
  });
});
