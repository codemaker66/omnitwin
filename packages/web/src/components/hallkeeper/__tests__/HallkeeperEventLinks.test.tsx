import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { EventDayOpsBoardSchema, type EventDayOpsBoard, type EventDayRoomPack } from "@omnitwin/types";
import { HallkeeperEventLinks } from "../HallkeeperEventLinks.js";

// An event in two rooms has a setup sheet and a handoff for each. The board
// linked those of the room that was compiled last, and nothing of the other's.

const EVENT_ID = "00000000-0000-4000-8000-000000005001";
const HALL_LAYOUT = "00000000-0000-4000-8000-000000005002";
const HALL_PACK = "00000000-0000-4000-8000-000000005003";
const SALOON_LAYOUT = "00000000-0000-4000-8000-000000005004";
const SALOON_PACK = "00000000-0000-4000-8000-000000005005";
const NOW = "2026-12-04T09:00:00.000Z";

const HALL: EventDayRoomPack = { handoffPackId: HALL_PACK, configId: HALL_LAYOUT, roomName: "Grand Hall", version: 3, sourceLabel: "Approved configuration snapshot v2" };
const SALOON: EventDayRoomPack = { handoffPackId: SALOON_PACK, configId: SALOON_LAYOUT, roomName: "Saloon", version: 1, sourceLabel: "Approved configuration snapshot v1" };

/** The board of an event whose newest handoff is the Saloon's. */
function board(roomPacks?: readonly EventDayRoomPack[]): EventDayOpsBoard {
  return EventDayOpsBoardSchema.parse({
    event: { id: EVENT_ID, venueId: "00000000-0000-4000-8000-000000005006", createdBy: null, name: "TEST ONLY wedding", eventType: "wedding",
      status: "ready_for_ops", startsAt: NOW, endsAt: null, guestCount: 120, clientName: null, notes: null, createdAt: NOW, updatedAt: NOW },
    phases: [], assignments: [], issues: [], statusUpdates: [],
    handoffPack: {
      pack: { id: SALOON_PACK, eventId: EVENT_ID, configId: SALOON_LAYOUT, snapshotId: "00000000-0000-4000-8000-000000005007", snapshotHash: "a".repeat(64),
        version: 1, status: "compiled", sourceLabel: "Approved configuration snapshot v1", summary: "Internal handoff.", createdBy: null, compiledAt: NOW, updatedAt: NOW },
      taskGroups: [], opsTasks: [], pickListItems: [], supplierInstructions: [], loadInSequence: [], breakdownSequence: [], roomFlipPlans: [],
      furniturePickList: { id: "00000000-0000-4000-8000-000000005008", handoffPackId: SALOON_PACK, title: "Pick list", totalItems: 0, createdAt: NOW },
      beoDocument: { id: "00000000-0000-4000-8000-000000005009", handoffPackId: SALOON_PACK, title: "Internal BEO", body: "Internal handoff.",
        sourceSnapshotHash: "a".repeat(64), safeStatus: "internal_operations_handoff", createdAt: NOW },
      snapshotDiff: { id: "00000000-0000-4000-8000-000000005010", handoffPackId: SALOON_PACK, previousSnapshotHash: null, currentSnapshotHash: "a".repeat(64),
        addedCount: 0, removedCount: 0, changedCount: 0, summary: "First snapshot.", payload: { added: [], removed: [], changed: [] }, createdAt: NOW },
    },
    setupProgress: { totalTasks: 0, doneTasks: 0, blockedTasks: 0, activeTasks: 0, percent: 0 },
    supplierArrivals: [], escalationNotes: [],
    changesSinceLastHandoff: { handoffPackId: SALOON_PACK, summary: "First snapshot.", added: [], removed: [], changed: [], currentSnapshotHash: "a".repeat(64), previousSnapshotHash: null },
    sourceStatus: "ready",
    ...(roomPacks === undefined ? {} : { roomPacks }),
  });
}

/** The section's sentence, and its links as they stand: what each says and where it goes. */
function shown(value: EventDayOpsBoard): { readonly sentence: string | null | undefined; readonly links: readonly (readonly [string | null, string | null])[] } {
  render(<MemoryRouter><HallkeeperEventLinks board={value} /></MemoryRouter>);
  const section = screen.getByRole("region", { name: "Hallkeeper working documents" });
  return {
    sentence: section.querySelector("p")?.textContent,
    links: within(screen.getByRole("navigation", { name: "Open hallkeeper documents" })).getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")] as const),
  };
}

afterEach(cleanup);

describe("the working documents of an event", () => {
  it("links each room's setup sheet and handoff when the event has two", () => {
    expect(shown(board([HALL, SALOON]))).toEqual({
      sentence: "Handoffs for 2 rooms. Setup sheets are current; a handoff is a saved version.",
      links: [
        ["Day Board", "/hallkeeper/today"],
        ["Grand Hall: setup sheet", `/hallkeeper/${HALL_LAYOUT}?eventId=${EVENT_ID}`],
        ["Grand Hall: version 3 handoff", `/ops/handoff/${HALL_PACK}`],
        ["Saloon: setup sheet", `/hallkeeper/${SALOON_LAYOUT}?eventId=${EVENT_ID}`],
        ["Saloon: version 1 handoff", `/ops/handoff/${SALOON_PACK}`],
      ],
    });
  });

  // One room, or an API from before the rooms were named, which sends none.
  it.each<[string, readonly EventDayRoomPack[] | undefined]>([
    ["one room", [SALOON]],
    ["no rooms named", undefined],
  ])("says what it always said with %s", (_, rooms) => {
    expect(shown(board(rooms))).toEqual({
      sentence: "Handoff v1 · Approved configuration snapshot v1. Setup sheet is current; handoff is a saved version.",
      links: [
        ["Day Board", "/hallkeeper/today"],
        ["Open current setup sheet", `/hallkeeper/${SALOON_LAYOUT}?eventId=${EVENT_ID}`],
        ["Open version 1 handoff", `/ops/handoff/${SALOON_PACK}`],
      ],
    });
  });

  it("asks for a handoff while the event has none", () => {
    const none = { ...board([]), handoffPack: null };
    expect(shown(none)).toEqual({ sentence: "Ask the event office to prepare a handoff.", links: [["Day Board", "/hallkeeper/today"]] });
  });
});
