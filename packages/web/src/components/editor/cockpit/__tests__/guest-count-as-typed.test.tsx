import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { GUEST_ENQUIRY_LIMITS } from "@omnitwin/types";
import type { TradesHallVenueStatus } from "../../../../hooks/use-trades-hall-venue.js";

// ---------------------------------------------------------------------------
// The number of guests typed in the planner is the number every lens reads and
// the number the venue is asked about. The guest-flow simulation takes at most
// 500, and that limit is its own: every field that takes the number once cut
// it to 500 as well, so 600 guests asked the venue for a quote for 500.
// ---------------------------------------------------------------------------

const venue = vi.hoisted(() => ({ status: "trades-hall" as TradesHallVenueStatus }));
vi.mock("../../../../hooks/use-trades-hall-venue.js", () => ({
  useTradesHallVenueStatus: () => venue.status,
  useTradesHallVenue: () => venue.status === "trades-hall",
}));

const { GuestsLensPanel } = await import("../GuestsLensPanel.js");
const { FlowLensPanel } = await import("../FlowLensPanel.js");
const { HudSheets } = await import("../../../planner-hud/HudSheets.js");
const { CostsLensPanel } = await import("../CostsLensPanel.js");
const { useCockpitReplay, __resetCockpitReplayCache } = await import("../../../../hooks/use-cockpit-replay.js");
const { usePlacementStore } = await import("../../../../stores/placement-store.js");
const { useRoomDimensionsStore } = await import("../../../../stores/room-dimensions-store.js");
const { useCockpitStore } = await import("../../../../stores/cockpit-store.js");
const { usePlannerHudStore } = await import("../../../../stores/planner-hud-store.js");
const { getCatalogueItemBySlug } = await import("../../../../lib/catalogue.js");
const { createTableGroup } = await import("../../../../lib/table-group.js");
const fixtures = await import("./planner-truth-fixtures.js");

const MOST = GUEST_ENQUIRY_LIMITS.guestCount;
const ROUND = getCatalogueItemBySlug("round-table-6ft-white")?.id ?? "missing-round";

const planned = (): number | null => useCockpitStore.getState().plannedGuestCount;
const field = (testId: string): HTMLInputElement => screen.getByTestId<HTMLInputElement>(testId);
const type = (testId: string, text: string): void => { fireEvent.change(field(testId), { target: { value: text } }); };
const question = (testId: string): string => decodeURIComponent(screen.getByTestId(testId).getAttribute("href") ?? "");

/** The quote the Costs lens drafts to the venue for what is typed so far. */
function quoteQuestion(): string {
  cleanup();
  render(<CostsLensPanel />);
  return question("costs-quote-ask");
}

/** How many guests the simulation runs with, through the hook the lens and the room both use. */
function Walkers(): ReactElement {
  const { artifact } = useCockpitReplay(true);
  return <output data-testid="walkers">{artifact === null ? "" : String(artifact.metrics.agentCount)}</output>;
}

beforeEach(() => {
  venue.status = "trades-hall";
  usePlacementStore.setState({ placedItems: [] });
  useCockpitStore.getState().reset();
  __resetCockpitReplayCache();
  useRoomDimensionsStore.getState().setDimensions({ width: 21, length: 10.5, height: 7 });
  fixtures.resetPlannerTruth();
  fixtures.openRoom(fixtures.plannerRoom());
});

afterEach(() => {
  cleanup();
  usePlannerHudStore.getState().closeSheet();
  usePlacementStore.setState({ placedItems: [] });
  useCockpitStore.getState().reset();
  fixtures.resetPlannerTruth();
});

describe("more guests than the simulation takes", () => {
  it.each([501, 600, MOST])("%i typed in Guests are asked about as typed, in the quote and above the published figure", (guests) => {
    usePlacementStore.setState({ placedItems: [...createTableGroup(ROUND, 0, 0, 0, 10)] });
    render(<GuestsLensPanel />);
    type("guests-count", String(guests));
    expect(planned()).toBe(guests);
    expect(field("guests-count").value).toBe(String(guests));
    expect(question("guests-above-published-ask")).toContain(`We are planning ${String(guests)} guests for dinner in the Grand Hall, more than the published 180.`);
    expect(quoteQuestion()).toContain(`Could you quote for ${guests.toLocaleString("en-GB")} guests in the Grand Hall`);
  });

  it("are still that many after Flow has been opened and left", () => {
    render(<GuestsLensPanel />);
    type("guests-count", "600");
    cleanup();
    render(<FlowLensPanel />);
    expect(field("flow-guest-count").value).toBe("600");
    expect(quoteQuestion()).toContain("quote for 600 guests");
  });

  it.each([501, 600, MOST])("%i typed in Flow are asked about as typed", (guests) => {
    render(<FlowLensPanel />);
    type("flow-guest-count", String(guests));
    expect(planned()).toBe(guests);
    expect(field("flow-guest-count").value).toBe(String(guests));
    expect(quoteQuestion()).toContain(`quote for ${guests.toLocaleString("en-GB")} guests`);
  });

  it.each([501, 600, MOST])("%i typed in the event sheet are asked about as typed, and its steps keep them", (guests) => {
    act(() => { usePlannerHudStore.getState().openSheet("event"); });
    render(<HudSheets />);
    const count = screen.getByRole<HTMLInputElement>("spinbutton", { name: "Guests" });
    fireEvent.change(count, { target: { value: String(guests) } });
    expect(planned()).toBe(guests);
    fireEvent.click(screen.getByRole("button", { name: "10 fewer guests" }));
    fireEvent.click(screen.getByRole("button", { name: "10 more guests" }));
    expect(planned()).toBe(guests);
    expect(count.value).toBe(String(guests));
    expect(quoteQuestion()).toContain(`quote for ${guests.toLocaleString("en-GB")} guests`);
  });

  it("are laid out for as typed, and stay that many once the room is full", () => {
    useCockpitStore.getState().setPlannedGuestCount(600);
    render(<GuestsLensPanel />);
    fireEvent.click(screen.getByTestId("guests-build-dinner-rounds"));
    expect(field("auto-fill-guests").value).toBe("600");
    expect(screen.queryByTestId("auto-fill-invalid")).toBeNull();
    expect(screen.getByTestId("auto-fill-short").textContent).toContain("the venue publishes 180 for a seated dinner.");
    fireEvent.click(screen.getByTestId("auto-fill-place"));
    expect(planned()).toBe(600);
  });

  it("leave the simulation within its own limit", async () => {
    useCockpitStore.getState().setPlannedGuestCount(600);
    render(<Walkers />);
    await waitFor(() => { expect(screen.getByTestId("walkers").textContent).toBe("500"); }, { timeout: 10_000 });
    expect(planned()).toBe(600);
  });
});
