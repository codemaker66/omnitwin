import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VerticalToolbox } from "../VerticalToolbox.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";

// The Diary opens the planner for one event (/plan/<layout>?eventId=<event>).
// A layout can serve two events, and the sheet prints the hours, and counts
// the ticks, of the event its address names. The planner's Sheet buttons
// (Events Sheet on a desk, Sheet in a phone's More) opened it with the layout
// alone, so it printed the earlier event's hours and its ticks counted for
// neither. They now carry the event the planner was opened for.

const media = vi.hoisted(() => ({ narrow: false, coarse: false }));
vi.mock("../../../hooks/use-media-query.js", () => ({
  useIsNarrowViewport: () => media.narrow,
  useIsCoarsePointer: () => media.coarse,
}));
vi.mock("../../../hooks/use-trades-hall-venue.js", () => ({ useTradesHallVenue: () => true }));

const LAYOUT = "11111111-1111-4111-8111-111111111111";
const LATER_EVENT = "22222222-2222-4222-8222-222222222222";

function renderPlannerToolbox(address: string): void {
  render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="*" element={<VerticalToolbox compactDesktop />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** Opens the desk's folded tools and presses Events Sheet. */
function pressDesktopSheet(): void {
  fireEvent.click(screen.getByRole("button", { name: "More planner tools" }));
  fireEvent.click(within(screen.getByTestId("planner-toolbar")).getByRole("button", { name: "Events Sheet" }));
}

/** Opens the touch dock's More sheet and presses Sheet. */
function pressPhoneSheet(): void {
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  fireEvent.click(within(screen.getByTestId("mobile-more-sheet")).getByRole("button", { name: "Sheet" }));
}

const opened = vi.fn<(url?: string | URL, target?: string) => Window | null>(() => null);

beforeEach(() => {
  media.narrow = false;
  media.coarse = false;
  window.localStorage.clear();
  window.localStorage.setItem("omnitwin_onboarding_seen", "1");
  opened.mockClear();
  vi.spyOn(window, "open").mockImplementation(opened);
  useEditorStore.setState({ configId: LAYOUT });
  useAuthStore.getState().setUser({ id: "u1", email: "", role: "staff", platformRole: "none", venueId: "venue", name: "Staff" });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useAuthStore.getState().logout();
  useEditorStore.setState({ configId: null });
});

describe("the planner's Sheet buttons", () => {
  it("open the sheet for the event the planner was opened for, on a desk", () => {
    renderPlannerToolbox(`/plan/${LAYOUT}?eventId=${LATER_EVENT}`);
    pressDesktopSheet();
    expect(opened).toHaveBeenCalledTimes(1);
    expect(opened).toHaveBeenCalledWith(`/hallkeeper/${LAYOUT}?eventId=${LATER_EVENT}`, "_blank");
  });

  it("open the sheet for the event the planner was opened for, on a phone", () => {
    media.narrow = true;
    media.coarse = true;
    renderPlannerToolbox(`/plan/${LAYOUT}?eventId=${LATER_EVENT}&space=grand-hall`);
    pressPhoneSheet();
    expect(opened).toHaveBeenCalledWith(`/hallkeeper/${LAYOUT}?eventId=${LATER_EVENT}`, "_blank");
  });

  it("open the layout's own sheet when the planner names no event, as before", () => {
    renderPlannerToolbox(`/plan/${LAYOUT}`);
    pressDesktopSheet();
    expect(opened).toHaveBeenCalledWith(`/hallkeeper/${LAYOUT}`, "_blank");
  });

  it("carry the event's id as an address part, whatever the address holds", () => {
    renderPlannerToolbox(`/plan/${LAYOUT}?eventId=${encodeURIComponent("a&b=c d")}`);
    pressDesktopSheet();
    expect(opened).toHaveBeenCalledWith(`/hallkeeper/${LAYOUT}?eventId=${encodeURIComponent("a&b=c d")}`, "_blank");
  });
});
