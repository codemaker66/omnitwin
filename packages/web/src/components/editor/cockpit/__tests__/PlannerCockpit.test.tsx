import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE } from "@omnitwin/types";
import { useCockpitStore } from "../../../../stores/cockpit-store.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { useChromePresenceStore } from "../../../../stores/chrome-presence-store.js";
import { useSurveyedRoomStore } from "../../../../stores/surveyed-room-store.js";
import {
  registerLayoutTimelinePreviewExit,
  useLayoutTimelinePreviewStore,
  type LayoutTimelinePreviewFrameMetadata,
} from "../../../../stores/layout-timeline-preview-store.js";
import { isLayoutTimelineMutationLocked } from "../../../../lib/layout-timeline-preview-lock.js";
import { registerEscapeLayer } from "../../../../lib/planner-keys.js";

// The cockpit hosts the full editor (App) in its stage; mock it to a stand-in
// so the test stays a structural shell test (no WebGL). The top bar reads
// router + store context of its own, so mock it too for this shell test.
// Counted, so a test can say when the cockpit draws its hall again.
const editorDrawn = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../../../App.js", () => ({ App: () => { editorDrawn.count += 1; return <div data-testid="mock-editor-3d" />; } }));
// The header's save line (headerSaveLabel) stays real: the chrome's save word speaks it.
vi.mock("../ReferenceRoomHeader.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../ReferenceRoomHeader.js")>(),
  ReferenceRoomHeader: () => <header data-testid="reference-room-header-mock" />,
}));
vi.mock("../CockpitRightDock.js", () => ({ CockpitRightDock: () => <aside data-testid="cockpit-dock-mock" /> }));
vi.mock("../CockpitBottom.js", () => ({ CockpitBottom: () => <footer data-testid="cockpit-bottom-mock" /> }));
// The phone lens sheet has its own suite (LensSheet.test.tsx); here only where
// it is mounted matters.
vi.mock("../LensSheet.js", () => ({ LensSheet: () => <div data-testid="lens-sheet-mock" /> }));
// The When ribbon reads router search params (its ?eventId corridor) and
// fetches the calendar — out of scope for a structural shell test. Its stand-in
// holds a field, so a time typed in it shows whether the ribbon stayed mounted.
vi.mock("../WhenRibbon.js", () => ({ WhenRibbon: () => <aside data-testid="when-ribbon-mock"><input aria-label="Typed time" /></aside> }));

const { PlannerCockpit } = await import("../PlannerCockpit.js");

function seedUser(role: string, platformRole: "none" | "admin" = "none"): void {
  useAuthStore.getState().setUser({ id: "operator", role, platformRole, venueId: "venue", name: "Operator", email: "operator@example.test" });
}

function previewFrame(phaseName: string): LayoutTimelinePreviewFrameMetadata {
  return {
    id: `frame-${phaseName}`,
    eventId: "event-1",
    eventName: "Mairi & Struan",
    phaseId: `phase-${phaseName}`,
    phaseName,
    startsAt: "2026-07-18T16:00:00.000Z",
    endsAt: "2026-07-18T17:30:00.000Z",
    venueRuntime: CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.venueRuntime,
  };
}

beforeEach(() => { seedUser("staff"); });
afterEach(() => {
  cleanup();
  useLayoutTimelinePreviewStore.getState().clear();
  useCockpitStore.getState().reset();
  useAuthStore.getState().logout();
});

describe("PlannerCockpit", () => {
  it("does not render an empty booking disclosure for an unknown role", () => {
    seedUser("unknown");
    const { container } = render(<PlannerCockpit hasLinkedEvent />);
    expect(screen.queryByText("Booking time")).toBeNull();
    expect(screen.queryByTestId("when-ribbon-mock")).toBeNull();
    expect(container.querySelector(".reference-when-ribbon")).toBeNull();
  });

  it.each(["client", "planner"])("gives the client's side its own time disclosure, never the office's, for %s (goal 19 S6)", (role) => {
    seedUser(role);
    render(<PlannerCockpit hasLinkedEvent />);
    fireEvent.click(screen.getByText("Your time"));
    expect(screen.queryByText("Booking time")).toBeNull();
    expect(screen.getByTestId("when-ribbon-mock")).toBeTruthy();
  });

  it.each(["client", "planner"])("mounts nothing for %s without a linked event", (role) => {
    seedUser(role);
    const { container } = render(<PlannerCockpit />);
    expect(container.querySelector(".reference-when-ribbon")).toBeNull();
  });

  it.each(["staff", "admin", "hallkeeper"])("keeps the booking disclosure for an authenticated %s", (role) => {
    seedUser(role);
    render(<PlannerCockpit hasLinkedEvent />);
    fireEvent.click(screen.getByText("Booking time"));
    expect(screen.getByTestId("when-ribbon-mock")).toBeTruthy();
  });

  it("keeps the booking disclosure for a platform admin with a customer base role", () => {
    seedUser("planner", "admin");
    render(<PlannerCockpit hasLinkedEvent />);
    expect(screen.getByText("Booking time")).toBeTruthy();
  });

  it.each(["checking", "signed out"])("removes the booking disclosure while %s", (state) => {
    render(<PlannerCockpit hasLinkedEvent />);
    fireEvent.click(screen.getByText("Booking time"));
    expect(screen.getByTestId("when-ribbon-mock")).toBeTruthy();
    act(() => {
      if (state === "checking") useAuthStore.getState().setLoading(true);
      else useAuthStore.getState().logout();
    });
    expect(screen.queryByText("Booking time")).toBeNull();
    expect(screen.queryByTestId("when-ribbon-mock")).toBeNull();
  });

  it.each([
    { role: "client", mobile: true }, { role: "client", mobile: false },
    { role: "planner", mobile: true }, { role: "planner", mobile: false },
  ])("keeps capture failure visible without staff booking controls for $role on mobile=$mobile", ({ role, mobile }) => {
    seedUser(role);
    useCockpitStore.getState().setRoomResolve({ phase: "unavailable", loadedChunks: 1, totalChunks: 12 });
    render(<PlannerCockpit mobile={mobile} hasLinkedEvent />);
    expect(screen.getByTestId("room-resolve-caption").textContent).toContain("Room capture could not load");
    expect(screen.queryByText("Booking time")).toBeNull();
    // The client's side keeps its own ribbon on a desktop; phones get none.
    if (mobile) expect(screen.queryByTestId("when-ribbon-mock")).toBeNull();
    else expect(screen.getByText("Your time")).toBeTruthy();
  });

  it.each([true, false])("keeps settled capture failure visible without working motion on mobile=%s", (mobile) => {
    useCockpitStore.getState().setRoomResolve({ phase: "unavailable", loadedChunks: 1, totalChunks: 12 });
    const { rerender } = render(<PlannerCockpit mobile={mobile} />);
    const caption = screen.getByTestId("room-resolve-caption");
    expect(caption.getAttribute("data-visible")).toBe("true");
    expect(caption.textContent).toContain("Room capture could not load");
    expect(caption.querySelector("svg")).toBeNull();
    useCockpitStore.getState().setRoomResolve({ phase: "degraded", loadedChunks: 11, totalChunks: 12 });
    rerender(<PlannerCockpit mobile={mobile} />);
    expect(screen.getByTestId("room-resolve-caption").textContent).toContain("Part of the room capture");
    expect(screen.getByTestId("room-resolve-caption").querySelector("svg")).toBeNull();
  });
  it.each([true, false])("says that a surveyed room could not load on mobile=%s, and on a phone only then", (mobile) => {
    const store = useSurveyedRoomStore.getState();
    try {
      // Still loading: a phone keeps its stage clear, as it does while a capture loads.
      store.publish({ roomName: "Saloon", phase: "loading", files: { settled: 1, expected: 3 }, failure: null });
      const { rerender } = render(<PlannerCockpit mobile={mobile} />);
      if (mobile) expect(screen.queryByTestId("room-resolve-caption")).toBeNull();
      else expect(screen.getByTestId("room-resolve-caption").textContent).toContain("Loading the Saloon as surveyed");
      act(() => { store.publish({ roomName: "Saloon", phase: "failed", files: { settled: 0, expected: null }, failure: "survey.json (http): HTTP 404" }); });
      rerender(<PlannerCockpit mobile={mobile} />);
      const caption = screen.getByTestId("room-resolve-caption");
      expect(caption.getAttribute("data-visible")).toBe("true");
      expect(caption.textContent).toContain("The surveyed Saloon could not load");
      expect(caption.querySelector("svg")).toBeNull();
    } finally {
      act(() => { store.publish(null); });
    }
  });

  it("keeps booking controls reachable independently of the layout timeline's expansion", () => {
    const { container, rerender } = render(<PlannerCockpit hasLinkedEvent />);
    const disclosure = screen.getByText("Booking time").closest("details");
    expect(disclosure).not.toBeNull();
    fireEvent.click(screen.getByText("Booking time"));
    expect(disclosure?.querySelector('[data-testid="when-ribbon-mock"]')).not.toBeNull();
    expect(container.querySelector(".reference-when-ribbon")?.parentElement).toBe(screen.getByTestId("cockpit-shell"));
    rerender(<PlannerCockpit hasLinkedEvent={false} />);
    expect(screen.queryByText("Booking time")).toBeNull();
  });
  // The ribbon reads the Diary and holds its socket. A fold never opened
  // reads nothing; once opened it stays, so a time typed and not yet sent
  // is still there after folding it away and back.
  it("starts the ribbon at the fold's first opening and keeps a typed time through folding", () => {
    render(<PlannerCockpit hasLinkedEvent />);
    const fold = screen.getByText("Booking time");
    const disclosure = fold.closest("details");
    if (disclosure === null) throw new Error("the booking time sits in a fold");
    expect(screen.queryByTestId("when-ribbon-mock")).toBeNull();

    fireEvent.click(fold);
    expect(disclosure.open).toBe(true);
    const typed = within(screen.getByTestId("when-ribbon-mock")).getByLabelText("Typed time");
    if (!(typed instanceof HTMLInputElement)) throw new Error("the stand-in's field is an input");
    fireEvent.change(typed, { target: { value: "19:30" } });

    fireEvent.click(fold);
    expect(disclosure.open).toBe(false);
    fireEvent.click(fold);
    expect(disclosure.open).toBe(true);
    const again = within(screen.getByTestId("when-ribbon-mock")).getByLabelText("Typed time");
    expect(again).toBe(typed);
    expect(again instanceof HTMLInputElement ? again.value : null).toBe("19:30");
  });

  it("gives phones and tablets the lens sheet in place of the right dock", () => {
    render(<PlannerCockpit mobile />);
    expect(screen.getByTestId("lens-sheet-mock")).toBeTruthy();
    expect(screen.queryByTestId("cockpit-dock-mock")).toBeNull();
  });

  it("keeps lenses in the right dock on a desktop, with no sheet", () => {
    render(<PlannerCockpit />);
    expect(screen.getByTestId("cockpit-dock-mock")).toBeTruthy();
    expect(screen.queryByTestId("lens-sheet-mock")).toBeNull();
  });

  it("renders the grid regions, the live editor, and the nav rail", () => {
    render(<PlannerCockpit />);
    expect(screen.getByTestId("cockpit-shell")).toBeTruthy();
    expect(screen.getByTestId("mock-editor-3d")).toBeTruthy();
    expect(screen.getByTestId("cockpit-rail")).toBeTruthy();
  });

  it("hosts the editor inside the stage region", () => {
    const { container } = render(<PlannerCockpit />);
    const stage = container.querySelector(".cockpit-stage");
    expect(stage).not.toBeNull();
    expect(stage?.querySelector('[data-testid="mock-editor-3d"]')).not.toBeNull();
  });

  it("marks the stage with the active lens (Design by default) so CSS shows tools only in Design", () => {
    const { container } = render(<PlannerCockpit />);
    expect(container.querySelector(".cockpit-stage")?.getAttribute("data-cockpit-mode")).toBe("design");
    fireEvent.click(screen.getByRole("button", { name: /flow/i }));
    expect(container.querySelector(".cockpit-stage")?.getAttribute("data-cockpit-mode")).toBe("flow");
  });

  // CARD A2: the stage exposes the resolve phase as an honesty attribute and
  // hosts the quiet caption while the captured room develops. No spinner.
  it("exposes the resolve phase on the stage and shows the quiet caption while developing", () => {
    useCockpitStore.getState().setRoomResolve({ phase: "developing", loadedChunks: 2, totalChunks: 7 });
    const { container } = render(<PlannerCockpit />);

    expect(container.querySelector(".cockpit-stage")?.getAttribute("data-resolve-phase")).toBe("developing");
    const caption = screen.getByTestId("room-resolve-caption");
    expect(caption.getAttribute("data-visible")).toBe("true");
    expect(caption.textContent).toContain("Loading captured room");
    expect(caption.textContent).toContain("2 of 7 chunks");
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
  });

  it("keeps the caption hidden outside the developing phase", () => {
    useCockpitStore.getState().setRoomResolve({ phase: "fallback", loadedChunks: 0, totalChunks: 0 });
    const { container } = render(<PlannerCockpit />);

    expect(container.querySelector(".cockpit-stage")?.getAttribute("data-resolve-phase")).toBe("fallback");
    expect(screen.getByTestId("room-resolve-caption").getAttribute("data-visible")).toBe("false");
  });

  it("pauses pending capture motion and announcements in Model without claiming unseen chunks are ready", () => {
    useCockpitStore.getState().setRoomResolve({ phase: "developing", loadedChunks: 0, totalChunks: 7 });
    render(<PlannerCockpit />);
    const caption = screen.getByTestId("room-resolve-caption");
    expect(caption.querySelector("svg")).not.toBeNull();
    act(() => { useCockpitStore.getState().setLayerMode("mesh"); });
    expect(caption.getAttribute("data-visible")).toBe("false");
    expect(caption.getAttribute("aria-hidden")).toBe("true");
    expect(caption.getAttribute("aria-live")).toBe("off");
    expect(caption.querySelector("svg")).toBeNull();
    expect(useCockpitStore.getState().roomResolve).toEqual({ phase: "developing", loadedChunks: 0, totalChunks: 7 });
    act(() => { useCockpitStore.getState().setLayerMode("splat"); });
    expect(caption.getAttribute("data-visible")).toBe("true");
    expect(caption.getAttribute("aria-hidden")).toBe("false");
    expect(caption.getAttribute("aria-live")).toBe("polite");
    expect(caption.querySelector("svg")).not.toBeNull();
  });

  it.each(["degraded", "unavailable"] as const)("keeps the terminal %s capture notice visible in Model", (phase) => {
    useCockpitStore.getState().setLayerMode("mesh");
    useCockpitStore.getState().setRoomResolve({ phase, loadedChunks: 0, totalChunks: 7 });
    render(<PlannerCockpit />);
    const caption = screen.getByTestId("room-resolve-caption");
    expect(caption.getAttribute("data-visible")).toBe("true");
    expect(caption.getAttribute("aria-live")).toBe("polite");
    expect(caption.querySelector("svg")).toBeNull();
  });

  describe("the stage while a phase preview holds it", () => {
    const caption = (): HTMLElement => screen.getByTestId("layout-timeline-preview-caption");

    // During a preview the caption is the stage's one voice (the timeline's
    // bar stays quiet), and a region inserted already holding its words is
    // often not said. So it is there, empty, before a preview's first words,
    // such as those of a preview started from the timeline's bar.
    it.each([false, true])("keeps the stage's voice in place, empty, before a preview's first words, and after (mobile=%s)", (mobile) => {
      render(<PlannerCockpit mobile={mobile} />);
      const voice = caption();
      expect(voice.getAttribute("role")).toBe("status");
      expect(voice.textContent).toBe("");
      expect(voice.classList.contains("is-quiet")).toBe(true);

      act(() => { useLayoutTimelinePreviewStore.getState().showPending("Opening the room's timeline…"); });
      expect(caption()).toBe(voice);
      expect(voice.textContent).toBe("Opening the room's timeline…");
      expect(voice.classList.contains("is-quiet")).toBe(false);

      act(() => { useLayoutTimelinePreviewStore.getState().settle(previewFrame("Dinner service"), []); });
      expect(caption()).toBe(voice);
      expect(voice.textContent).toBe("Showing the frozen layout for Dinner service. Nothing here changes your layout.");

      act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
      expect(caption()).toBe(voice);
      expect(voice.textContent).toBe("");
      expect(voice.classList.contains("is-quiet")).toBe(true);
    });

    // Out of sight, never out of the accessibility tree: a voice that is not
    // displayed, or is hidden, is no voice.
    it("puts the quiet caption out of sight without taking it from the accessibility tree", () => {
      const css = readFileSync(resolve(import.meta.dirname, "../PlannerCockpit.css"), "utf8").replace(/\r\n/gu, "\n");
      const rule = /\.layout-timeline-preview-caption\.is-quiet \{([^}]*)\}/u.exec(css)?.[1] ?? "";
      expect(rule).toContain("clip-path: inset(50%);");
      expect(rule).toContain("width: 1px;");
      expect(rule).not.toMatch(/display:\s*none|visibility:\s*hidden|aria-hidden|opacity:\s*0/u);
    });

    it("says the room's timeline is opening, with the working motion, until the read ends", () => {
      useLayoutTimelinePreviewStore.getState().showPending("Opening the room's timeline…");
      render(<PlannerCockpit />);
      expect(caption().textContent).toBe("Opening the room's timeline…");
      expect(caption().querySelector("[data-activity-indicator]")).not.toBeNull();

      act(() => { useLayoutTimelinePreviewStore.getState().showUnavailable(null, "The requested room timeline could not be loaded."); });
      expect(caption().textContent).toBe("The requested room timeline could not be loaded. Nothing is shown in its place.");
      expect(caption().querySelector("[data-activity-indicator]")).toBeNull();
    });

    it("says a linked phase is not there and that nothing stands in for it", () => {
      useLayoutTimelinePreviewStore.getState().showUnavailable(null, "This phase is not in this room's timeline for this day.");
      render(<PlannerCockpit />);
      expect(caption().textContent).toBe("This phase is not in this room's timeline for this day. Nothing is shown in its place.");
      expect(caption().querySelector("[data-activity-indicator]")).toBeNull();
    });

    it("names the phase it shows, in plain British words", () => {
      useLayoutTimelinePreviewStore.getState().settle(previewFrame("Dinner service"), []);
      render(<PlannerCockpit />);
      expect(caption().textContent).toBe("Showing the frozen layout for Dinner service. Nothing here changes your layout.");

      act(() => {
        useLayoutTimelinePreviewStore.getState().beginTransition({
          fromFrame: previewFrame("Dinner service"),
          toFrame: previewFrame("Evening party"),
          fromItems: [],
          toItems: [],
          reducedMotion: false,
          spatialMorphAllowed: true,
        });
      });
      expect(caption().textContent).toBe("Moving from Dinner service to Evening party. Nothing here changes your layout.");
      expect(caption().textContent).not.toMatch(/visuali[sz]/i);
    });

    it("gives the editing-paused panel its way out, by its button and by Escape", () => {
      const exit = vi.fn();
      const unregister = registerLayoutTimelinePreviewExit(exit);
      try {
        useLayoutTimelinePreviewStore.getState().settle(previewFrame("Dinner service"), []);
        render(<PlannerCockpit />);
        const panel = screen.getByTestId("cockpit-preview-lock");
        expect(within(panel).getByText("Editing is paused")).toBeTruthy();
        expect(within(panel).getByText("Your layout is unchanged. Exit the preview, or press Esc, to edit it.")).toBeTruthy();

        fireEvent.click(within(panel).getByRole("button", { name: "Exit preview" }));
        expect(exit).toHaveBeenCalledTimes(1);
        fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
        expect(exit).toHaveBeenCalledTimes(2);
      } finally {
        unregister();
      }
    });

    it("ends the preview from the panel even with no timeline to ask, and gives the dock back", () => {
      useLayoutTimelinePreviewStore.getState().settle(previewFrame("Dinner service"), []);
      render(<PlannerCockpit />);
      expect(screen.queryByTestId("cockpit-dock-mock")).toBeNull();

      fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
      expect(useLayoutTimelinePreviewStore.getState().mode).toBe("inactive");
      expect(isLayoutTimelineMutationLocked()).toBe(false);
      expect(screen.queryByTestId("cockpit-preview-lock")).toBeNull();
      expect(screen.getByTestId("cockpit-dock-mock")).toBeTruthy();
    });

    // The cleared screen keeps the panel and the phase on purpose: hiding the
    // tools must never swap a named phase for the live plan with nothing said.
    it.each([
      ["the crest's Hide the tools", (): void => { useChromePresenceStore.getState().toggleCleared(); }],
      ["the \\ key", (): void => { fireEvent.keyDown(window, { key: "\\", code: "Backslash" }); }],
    ] as const)("keeps the phase, its caption and its panel when the tools are hidden by %s", (_label, hide) => {
      const exit = vi.fn();
      const unregister = registerLayoutTimelinePreviewExit(exit);
      try {
        useLayoutTimelinePreviewStore.getState().settle(previewFrame("Dinner service"), []);
        render(<PlannerCockpit />);
        act(() => { hide(); });
        expect(useChromePresenceStore.getState().cleared).toBe(true);
        expect(exit).not.toHaveBeenCalled();
        expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseName).toBe("Dinner service");
        expect(isLayoutTimelineMutationLocked()).toBe(true);
        expect(caption().textContent).toBe("Showing the frozen layout for Dinner service. Nothing here changes your layout.");
        expect(screen.getByTestId("cockpit-preview-lock")).toBeTruthy();

        // The panel is still in sight, so Esc leaves the preview before it brings the tools back.
        fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
        expect(exit).toHaveBeenCalledTimes(1);
        expect(useChromePresenceStore.getState().cleared).toBe(true);
      } finally {
        unregister();
        useChromePresenceStore.getState().resetCleared();
      }
    });

    it("lets a panel already open close first, then leaves the preview", () => {
      let panelOpen = true;
      const closePanel = vi.fn(() => { panelOpen = false; });
      const removePanel = registerEscapeLayer({ kind: "panel", isOpen: () => panelOpen, escape: closePanel });
      const exit = vi.fn();
      const unregister = registerLayoutTimelinePreviewExit(exit);
      try {
        useLayoutTimelinePreviewStore.getState().settle(previewFrame("Dinner service"), []);
        render(<PlannerCockpit />);
        fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
        expect(closePanel).toHaveBeenCalledTimes(1);
        expect(exit).not.toHaveBeenCalled();
        fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
        expect(exit).toHaveBeenCalledTimes(1);
      } finally {
        unregister();
        removePanel();
      }
    });

    it("says a gap in the schedule in the same plain words", () => {
      useLayoutTimelinePreviewStore.getState().showScheduleGap("No room phase is scheduled now.");
      render(<PlannerCockpit />);
      expect(caption().textContent).toBe("Nothing is scheduled in the room at this time. Nothing is shown in its place.");
    });

    it("titles the panel by what the stage shows", () => {
      useLayoutTimelinePreviewStore.getState().showUnavailable(null, "This phase is not in this room's timeline for this day.");
      render(<PlannerCockpit />);
      expect(within(screen.getByTestId("cockpit-preview-lock")).getByText("Room timeline")).toBeTruthy();
      expect(screen.queryByText("Phase preview")).toBeNull();

      act(() => { useLayoutTimelinePreviewStore.getState().settle(previewFrame("Dinner service"), []); });
      expect(within(screen.getByTestId("cockpit-preview-lock")).getByText("Phase preview")).toBeTruthy();
    });
  });

  // T-680 performance review, 4 Nov: the cockpit itself listened for
  // clear-all, so every clear and restore drew the whole cockpit again, the
  // hall's editor with it (65-103 ms of script a change against 12 idle).
  it("clears and restores the tools without drawing the cockpit or its hall again", () => {
    render(<PlannerCockpit />);
    const drawn = editorDrawn.count;
    act(() => { useChromePresenceStore.getState().clearAll(); });
    expect(document.documentElement.getAttribute("data-planner-chrome")).toBe("cleared");
    act(() => { useChromePresenceStore.getState().restoreAll(); });
    expect(useChromePresenceStore.getState().cleared).toBe(false);
    expect(editorDrawn.count).toBe(drawn);
  });
});
