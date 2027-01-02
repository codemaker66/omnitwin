import type { ReactElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useSearchParams } from "react-router-dom";
import { EventDayOpsBoardSchema, EventPhaseGraphSchema, HallkeeperSheetV2Schema } from "@omnitwin/types";
import { getConfig, type Configuration } from "../../../api/configurations.js";
import { getEventDayOpsBoard } from "../../../api/event-day-ops.js";
import { getEventPhaseGraph } from "../../../api/events.js";
import { getVenue, type VenueDetail } from "../../../api/spaces.js";
import { resolveEventLinkedLayouts } from "../../../lib/event-linked-layouts.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { HallkeeperWorkspace } from "../HallkeeperWorkspace.js";
import { useHallkeeperContext } from "../useHallkeeperContext.js";
import { useSheetReviewStatus } from "../useSheetReviewStatus.js";

// ---------------------------------------------------------------------------
// A planner tab left open on an event since cancelled, which the layout still
// links, opens the sheet for it. The hallkeeper's sheet read the event and
// showed its own start as "Planned start", what looks like a live event's
// hour on a sheet somebody may print. It now says the event is no longer going
// ahead, and the room and its hours are the layout's own, as with no event
// named. The real event context runs here; only the network is replaced.
// ---------------------------------------------------------------------------

vi.mock("../../../api/configurations.js", () => ({ getConfig: vi.fn() }));
vi.mock("../../../api/event-day-ops.js", () => ({ getEventDayOpsBoard: vi.fn() }));
vi.mock("../../../api/events.js", () => ({ getEventPhaseGraph: vi.fn() }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: vi.fn() }));
vi.mock("../../../lib/event-linked-layouts.js", () => ({ resolveEventLinkedLayouts: vi.fn() }));
vi.mock("../useSheetReviewStatus.js", () => ({ useSheetReviewStatus: vi.fn() }));
vi.mock("../InteractiveFloorPlan.js", () => ({ InteractiveFloorPlan: () => <div role="group" aria-label="Interactive saved floor plan" /> }));

const CONFIG_ID = "00000000-0000-4000-8000-000000000001";
const VENUE_ID = "00000000-0000-4000-8000-000000000003";
const ROOM_ID = "00000000-0000-4000-8000-000000000004";
const EVENT_ID = "00000000-0000-4000-8000-000000000006";
const NOW = "2026-09-07T12:30:00.000Z";

const config: Configuration = { id: CONFIG_ID, venueId: VENUE_ID, spaceId: ROOM_ID, name: "North lunch", userId: null, isPublicPreview: false, revision: 1 };
const venue: VenueDetail = {
  id: VENUE_ID, name: "Test venue", slug: "test-venue", address: "Test address", logoUrl: null, brandColour: null,
  spaces: [{ id: ROOM_ID, venueId: VENUE_ID, name: "North Gallery", slug: "north-gallery", widthM: "8", lengthM: "4", heightM: "3", floorPlanOutline: [] }],
};

function graph(status: "in_planning" | "cancelled") {
  return EventPhaseGraphSchema.parse({
    event: { id: EVENT_ID, venueId: VENUE_ID, createdBy: null, name: "Gallery event", eventType: "reception", status,
      startsAt: "2026-09-19T18:00:00.000Z", endsAt: null, guestCount: 0, clientName: null, notes: null, createdAt: NOW, updatedAt: NOW },
    phases: [], scenarios: [], layoutVariants: [], configurationLinks: [], phaseLayoutSnapshots: [],
  });
}

const sheet = HallkeeperSheetV2Schema.parse({
  config: { id: CONFIG_ID, name: "North lunch", guestCount: 40, layoutStyle: "dinner-rounds" },
  venue: { name: "Test venue", address: "Test address", timezone: "Europe/London" },
  space: { name: "North Gallery", widthM: 8, lengthM: 4, heightM: 3 },
  // The sheet's API reads a cancelled event as one the layout does not serve:
  // no live booking holds the room for this layout, so no hours.
  timing: null, instructions: null,
  phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [{ key: "furniture|Centre|Table 01|0", name: "Table 01",
    category: "table", qty: 1, afterDepth: 0, isAccessory: false, notes: "", positions: [] }] }] }],
  totals: { entries: [], totalRows: 1, totalItems: 1 }, diagramUrl: null, floorPlan: null,
  webViewUrl: `https://example.test/hallkeeper/${CONFIG_ID}`, generatedAt: NOW, approval: null,
});

/** Stands in for the page, which reads the event its address names and hands on what the read gives. */
function SheetWithEvent(): ReactElement {
  const [params] = useSearchParams();
  const eventContext = useHallkeeperContext(sheet.config.id, params.get("eventId"));
  return <HallkeeperWorkspace data={sheet} eventContext={eventContext} checks={{}} onToggle={vi.fn()} highlightedRowKey={null} onHighlight={vi.fn()}
    disabled={false} notices={null} details={null} downloadBusy={false} onDownload={vi.fn()} onPrint={vi.fn()} />;
}

function mount(): void {
  render(
    <MemoryRouter initialEntries={[`/hallkeeper/${CONFIG_ID}?eventId=${EVENT_ID}`]}>
      <SheetWithEvent />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.getState().setUser({ id: "hallkeeper", email: "", name: "Hallkeeper", role: "hallkeeper", platformRole: "none", venueId: VENUE_ID });
  vi.mocked(useSheetReviewStatus).mockReturnValue(null);
  vi.mocked(getConfig).mockResolvedValue(config);
  vi.mocked(getVenue).mockResolvedValue(venue);
  vi.mocked(getEventDayOpsBoard).mockResolvedValue(EventDayOpsBoardSchema.parse({
    event: graph("cancelled").event, phases: [], handoffPack: null, assignments: [], issues: [], statusUpdates: [],
    setupProgress: { totalTasks: 0, doneTasks: 0, blockedTasks: 0, activeTasks: 0, percent: 0 },
    supplierArrivals: [], escalationNotes: [],
    changesSinceLastHandoff: { handoffPackId: null, summary: "No handoff", added: [], removed: [], changed: [], currentSnapshotHash: null, previousSnapshotHash: null },
    sourceStatus: "missing_handoff",
  }));
  vi.mocked(resolveEventLinkedLayouts).mockResolvedValue({ eventName: "Gallery event", roomId: null, roomName: null, unavailableCount: 0,
    layouts: [{ configurationId: CONFIG_ID, name: "North lunch", spaceName: "North Gallery" }] });
});

afterEach(() => { cleanup(); useAuthStore.getState().logout(); });

describe("the sheet opened for an event since cancelled", () => {
  it("never shows the cancelled event's own start as planned, and says it is no longer going ahead", async () => {
    vi.mocked(getEventPhaseGraph).mockResolvedValue(graph("cancelled"));
    mount();
    expect(await screen.findByText("The requested event is no longer going ahead. The setup sheet remains available.")).toBeTruthy();
    expect(screen.queryByText("Planned start")).toBeNull();
  });

  // The room is the layout's own, as with no event named: its plan, its tasks
  // and its running order read as they would there. Nothing is offered again,
  // since reading the event again cannot make it go ahead.
  it("keeps its room's context for an event no longer going ahead, with nothing to retry", async () => {
    vi.mocked(getEventPhaseGraph).mockResolvedValue(graph("cancelled"));
    mount();
    await screen.findByText("The requested event is no longer going ahead. The setup sheet remains available.");
    expect(screen.queryByRole("button", { name: "Retry context" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Room plan" }));
    expect(screen.getByText("No room reference linked")).toBeTruthy();
    expect(screen.queryByText("Room reference unavailable")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Prepare/ }));
    expect(screen.getByText("No supplier tasks supplied in a verified handoff pack.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Hosting/ }));
    expect(screen.getByText("No room running order is linked to this sheet.")).toBeTruthy();
  });

  // The layout serves a second event, which this reader is not let in to: its hours stay with the venue.
  it("says to a reader from outside that the event is no longer going ahead, not to ask for the hours of another", async () => {
    vi.mocked(getEventPhaseGraph).mockResolvedValue(graph("cancelled"));
    function FromOutside(): ReactElement {
      const eventContext = useHallkeeperContext(sheet.config.id, EVENT_ID);
      return <HallkeeperWorkspace data={{ ...sheet, hoursWithVenue: true }} eventContext={eventContext} checks={{}} onToggle={vi.fn()} highlightedRowKey={null} onHighlight={vi.fn()}
        disabled={false} notices={null} details={null} downloadBusy={false} onDownload={vi.fn()} onPrint={vi.fn()} />;
    }
    render(<MemoryRouter initialEntries={[`/hallkeeper/${CONFIG_ID}?eventId=${EVENT_ID}`]}><FromOutside /></MemoryRouter>);
    expect(await screen.findByText("No longer going ahead")).toBeTruthy();
    expect(screen.queryByText("Ask the venue for the hours")).toBeNull();
  });

  // The layout's only event, cancelled: no booking holds the room, so no
  // hours. The time card says why, not that the event is still to come.
  it("says where its time would be that the event is no longer going ahead, never that it is not in the Diary yet", async () => {
    vi.mocked(getEventPhaseGraph).mockResolvedValue(graph("cancelled"));
    mount();
    expect(await screen.findByText("No longer going ahead")).toBeTruthy();
    expect(screen.queryByText("Not in the Diary yet")).toBeNull();
  });

  it("still shows a live event's own start when no booking holds the room, as before", async () => {
    vi.mocked(getEventPhaseGraph).mockResolvedValue(graph("in_planning"));
    mount();
    expect(await screen.findByText("Planned start")).toBeTruthy();
  });
});
