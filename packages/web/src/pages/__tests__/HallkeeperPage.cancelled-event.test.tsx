import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { EventDayOpsBoardSchema, EventInstructionsSchema, EventPhaseGraphSchema, HallkeeperSheetV2Schema, type HallkeeperSheetV2 } from "@omnitwin/types";
import { getConfig, type Configuration } from "../../api/configurations.js";
import { getEventDayOpsBoard } from "../../api/event-day-ops.js";
import { getEventPhaseGraph } from "../../api/events.js";
import { getVenue, type VenueDetail } from "../../api/spaces.js";
import { resolveEventLinkedLayouts } from "../../lib/event-linked-layouts.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { HallkeeperPage } from "../HallkeeperPage.js";

// ---------------------------------------------------------------------------
// A crew sets a room from paper. The sheet opened for an event since cancelled
// said so on the screen, while the browser's print of that same screen gave
// every line to tick and "No booking holds this room yet": a room to set as
// soon as somebody confirms the time. The printed copy now says what the
// screen says. The real page and the real event context run here; only the
// network is replaced.
// ---------------------------------------------------------------------------

vi.mock("../../api/client.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../api/client.js")>(),
  getAuthToken: vi.fn().mockResolvedValue(null),
}));
vi.mock("../../api/configurations.js", () => ({ getConfig: vi.fn() }));
vi.mock("../../api/event-day-ops.js", () => ({ getEventDayOpsBoard: vi.fn() }));
vi.mock("../../api/events.js", () => ({ getEventPhaseGraph: vi.fn() }));
vi.mock("../../api/spaces.js", () => ({ getVenue: vi.fn() }));
vi.mock("../../lib/event-linked-layouts.js", () => ({ resolveEventLinkedLayouts: vi.fn() }));
vi.mock("../../components/hallkeeper/HallkeeperStatusBanner.js", () => ({ HallkeeperStatusBanner: () => null }));
vi.mock("../../components/hallkeeper/useSheetReviewStatus.js", () => ({ useSheetReviewStatus: () => null }));
vi.mock("../../components/hallkeeper/InteractiveFloorPlan.js", () => ({ InteractiveFloorPlan: () => <div role="group" aria-label="Interactive saved floor plan" /> }));
vi.mock("../../lib/progress-sync-queue.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../lib/progress-sync-queue.js")>(),
  listPendingProgress: vi.fn().mockResolvedValue([]),
  ackProgress: vi.fn().mockResolvedValue(undefined),
}));

const CONFIG_ID = "00000000-0000-4000-8000-000000000001";
const VENUE_ID = "00000000-0000-4000-8000-000000000003";
const ROOM_ID = "00000000-0000-4000-8000-000000000004";
const EVENT_ID = "00000000-0000-4000-8000-000000000006";
const NOW = "2026-09-07T12:30:00.000Z";

const SENTENCE = "The requested event is no longer going ahead.";
const ON_SCREEN = `${SENTENCE} The setup sheet remains available.`;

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

// The sheet's API reads a cancelled event as one the layout does not serve: no
// live booking holds the room for this layout, so no hours.
const sheet = HallkeeperSheetV2Schema.parse({
  config: { id: CONFIG_ID, name: "North lunch", guestCount: 40, layoutStyle: "dinner-rounds" },
  venue: { name: "Test venue", address: "Test address", timezone: "Europe/London" },
  space: { name: "North Gallery", widthM: 8, lengthM: 4, heightM: 3 },
  timing: null, instructions: null,
  phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [{ key: "furniture|Centre|Table 01|0", name: "Table 01",
    category: "table", qty: 1, afterDepth: 0, isAccessory: false, notes: "", positions: [] }] }] }],
  totals: { entries: [], totalRows: 1, totalItems: 1 }, diagramUrl: null, floorPlan: null,
  webViewUrl: `https://example.test/hallkeeper/${CONFIG_ID}`, generatedAt: NOW, approval: null,
});

function serveSheet(served: HallkeeperSheetV2): void {
  vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/v2")) return Promise.resolve(new Response(JSON.stringify({ data: served }), { status: 200 }));
    if (url.includes("/progress")) return Promise.resolve(new Response(JSON.stringify({ data: { checked: {} } }), { status: 200 }));
    return Promise.reject(new Error(`Unexpected request: ${url}`));
  }));
}

function mount(served: HallkeeperSheetV2 = sheet): void {
  serveSheet(served);
  render(<MemoryRouter initialEntries={[`/hallkeeper/${CONFIG_ID}?eventId=${EVENT_ID}`]}>
    <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
  </MemoryRouter>);
}

/** The words of the copy the browser prints: some stand on the screen too, so they are looked for here alone. */
const printCopy = (): string => {
  const copy = document.querySelector<HTMLElement>(".hk-print-only");
  if (copy === null) throw new Error("No print copy");
  return copy.textContent ?? "";
};

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.getState().setUser({ id: "hallkeeper", email: "", name: "Hallkeeper", role: "hallkeeper", platformRole: "none", venueId: VENUE_ID });
  vi.mocked(getConfig).mockResolvedValue(config);
  vi.mocked(getVenue).mockResolvedValue(venue);
  vi.mocked(getEventPhaseGraph).mockResolvedValue(graph("cancelled"));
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

afterEach(() => {
  cleanup();
  useAuthStore.getState().logout();
  vi.unstubAllGlobals();
});

describe("the browser's print of a sheet opened for an event since cancelled", () => {
  it("prints that the event is no longer going ahead, as the screen says", async () => {
    mount();
    await screen.findByText(ON_SCREEN);
    await screen.findByRole("checkbox", { name: /Table 01/u });
    const copy = printCopy();
    expect(copy).toContain(SENTENCE);
    expect(copy).toContain("setup rows checked");
    expect(copy.indexOf(SENTENCE)).toBeLessThan(copy.indexOf("setup rows checked"));
    // On paper the screen's second sentence would read as leave to go on.
    expect(copy).not.toContain("The setup sheet remains available.");
  });

  it("prints no booking still to come where its time would be", async () => {
    mount();
    await screen.findByText(ON_SCREEN);
    expect(printCopy()).toContain("No longer going ahead");
    expect(printCopy()).not.toContain("No booking holds this room yet");
  });

  // Another event's booking holds the room for this layout: its hours stand,
  // and the sentence must not go with them.
  it("prints it beside the hours of the event that is going ahead", async () => {
    mount({ ...sheet, timing: { eventStart: "2026-10-17T18:00:00.000Z", setupBy: "2026-10-17T16:30:00.000Z", bufferMinutes: 90 } });
    await screen.findByText(ON_SCREEN);
    expect(printCopy()).toContain(SENTENCE);
    expect(printCopy()).toContain("19:00");
    expect(printCopy()).not.toContain("No longer going ahead");
  });

  it("keeps the planner's own time on the print", async () => {
    mount({ ...sheet, instructions: EventInstructionsSchema.parse({ phaseDeadlines: [{ phase: "final", deadline: "2026-10-17T16:30:00.000Z" }] }) });
    await screen.findByText(ON_SCREEN);
    expect(printCopy()).toContain(SENTENCE);
    expect(printCopy()).toContain("Ready by 17:30 · The planner's time · no booking holds this room yet");
  });

  // Each read asks the server for the layout, the venue, the event's phases,
  // its linked layouts and its board.
  it("reads the event once for the screen and the print", async () => {
    mount();
    await screen.findByText(ON_SCREEN);
    expect(getEventPhaseGraph).toHaveBeenCalledExactlyOnceWith(EVENT_ID);
  });

  it("prints as before for an event going ahead", async () => {
    vi.mocked(getEventPhaseGraph).mockResolvedValue(graph("in_planning"));
    mount();
    await screen.findByText("Planned start");
    expect(printCopy()).not.toMatch(/going ahead/iu);
    expect(printCopy()).toContain("No booking holds this room yet");
  });

  // The event is the venue's internal record: a customer's screen never reads
  // it, so their paper cannot tell them of it either.
  it("does not print it for a customer", async () => {
    useAuthStore.getState().setUser({ id: "customer", email: "", name: "Customer", role: "client", platformRole: "none", venueId: null });
    mount();
    // The layout's own context has settled, with no event asked for.
    await screen.findByText("Open it from its event to see issues.");
    expect(getEventPhaseGraph).not.toHaveBeenCalled();
    expect(printCopy()).not.toMatch(/going ahead/iu);
    expect(printCopy()).toContain("No booking holds this room yet");
  });
});
