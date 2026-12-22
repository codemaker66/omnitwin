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

  it("sets the sentence at 4.5:1 or more against the bar's paper, as small text needs", () => {
    const { container } = render(<BlueprintPage source="editor-store" />);
    const bar = container.querySelector(".bp-status-bar");
    if (!(bar instanceof HTMLElement)) throw new Error("expected the 2D view's status bar");
    const hint = within(bar).getByText(NOT_RECORDED_ASK_HINT);
    const ink = declaredColour(hint.getAttribute("style"), "color");
    const paper = declaredColour(bar.getAttribute("style"), "background");
    expect(contrast(ink, paper), `${ink.join(",")} on ${paper.join(",")}`).toBeGreaterThanOrEqual(4.5);
  });

  it("sets the sentence shown instead, where there is no address to ask, at 4.5:1 or more too", () => {
    venue.status = "other";
    const { container } = render(<BlueprintPage source="editor-store" />);
    const bar = container.querySelector(".bp-status-bar");
    if (!(bar instanceof HTMLElement)) throw new Error("expected the 2D view's status bar");
    expect(within(bar).queryByRole("link", { name: "Ask the events team" })).toBeNull();
    const fallback = within(bar).getByText("Ask the venue's events team when you send your enquiry.");
    const ink = declaredColour(fallback.getAttribute("style"), "color");
    const paper = declaredColour(bar.getAttribute("style"), "background");
    expect(contrast(ink, paper), `${ink.join(",")} on ${paper.join(",")}`).toBeGreaterThanOrEqual(4.5);
  });
});

/** The first colour declared for `property` in an inline style, as written there (#rrggbb or rgb()). */
function declaredColour(style: string | null, property: string): readonly [number, number, number] {
  const match = new RegExp(`(?:^|;)\\s*${property}(?:-color)?\\s*:\\s*([^;]+)`, "u").exec(style ?? "");
  const value = (match?.[1] ?? "").trim();
  const hex = /#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/iu.exec(value);
  if (hex !== null) return [Number.parseInt(hex[1] ?? "", 16), Number.parseInt(hex[2] ?? "", 16), Number.parseInt(hex[3] ?? "", 16)];
  const rgb = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/u.exec(value);
  if (rgb !== null) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  throw new Error(`No ${property} colour in the style "${style ?? ""}"`);
}

function luminance([r, g, b]: readonly [number, number, number]): number {
  const channel = (value: number): number => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
