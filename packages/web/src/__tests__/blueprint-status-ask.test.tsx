import { cleanup, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TradesHallVenueStatus } from "../hooks/use-trades-hall-venue.js";
import { BlueprintPage } from "../pages/BlueprintPage.js";
import { NOT_RECORDED_ASK_HINT } from "../components/editor/cockpit/NotRecorded.js";
import { useEditorStore } from "../stores/editor-store.js";
import { useCockpitStore } from "../stores/cockpit-store.js";
import { openRoom, plannerRoom, resetPlannerTruth } from "../components/editor/cockpit/__tests__/planner-truth-fixtures.js";

// ---------------------------------------------------------------------------
// The 2D status bar's Ask link opens an email with the question written. What
// it does is said in words on the page beside it, as the 3D view's NotRecorded
// says it: a tooltip never shows on a phone or tablet.
// ---------------------------------------------------------------------------

const venue = vi.hoisted(() => ({ status: "trades-hall" as TradesHallVenueStatus }));
vi.mock("../hooks/use-trades-hall-venue.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../hooks/use-trades-hall-venue.js")>()),
  useTradesHallVenueStatus: () => venue.status,
  useTradesHallVenue: () => venue.status === "trades-hall",
}));

beforeEach(() => {
  venue.status = "trades-hall";
  useEditorStore.getState().reset();
  useCockpitStore.getState().reset();
  resetPlannerTruth();
  openRoom(plannerRoom());
});

afterEach(() => {
  cleanup();
  resetPlannerTruth();
  useEditorStore.getState().reset();
  useCockpitStore.getState().reset();
});

describe("the 2D status bar's Ask link", () => {
  it("says beside it, in words on the page, that nothing is sent until you send it", () => {
    const { container } = render(<BlueprintPage source="editor-store" />);
    const bar = container.querySelector(".bp-status-bar");
    if (!(bar instanceof HTMLElement)) throw new Error("expected the 2D view's status bar");
    const ask = within(bar).getByRole("link", { name: "Ask the events team" });
    expect(ask.getAttribute("href")).toMatch(/^mailto:/u);
    const hint = within(bar).getByText(NOT_RECORDED_ASK_HINT);
    expect(hint.id).not.toBe("");
    expect(ask.getAttribute("aria-describedby")).toBe(hint.id);
    expect(ask.hasAttribute("title")).toBe(false);
  });
});
