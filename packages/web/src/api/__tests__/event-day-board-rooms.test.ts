import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BOARD_EVERY_ROOM,
  BOARD_ROOMS_HEADER,
  EventDayOpsBoardSchema,
  OpsTaskSchema,
  STAFF_WORDS_AS_WRITTEN,
  STAFF_WORDS_HEADER,
} from "@omnitwin/types";

// ---------------------------------------------------------------------------
// The API gives a page the tasks of every room of the event, or of one
// layout's room, only when the page asks for them: a page from before that
// refuses such a board. The question is a header and never the address, which
// the browser tests and their stand-ins match exactly.
// ---------------------------------------------------------------------------

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const { getEventDayOpsBoard, updateOpsTaskStatus } = await import("../event-day-ops.js");

const EVENT_ID = "00000000-0000-4000-8000-000000004001";
const LAYOUT_ID = "00000000-0000-4000-8000-000000004002";
const TASK_ID = "00000000-0000-4000-8000-000000004003";
const PACK_ID = "00000000-0000-4000-8000-000000004004";
const NOW = "2026-12-04T09:00:00.000Z";

const BOARD = EventDayOpsBoardSchema.parse({
  event: { id: EVENT_ID, venueId: "00000000-0000-4000-8000-000000004005", createdBy: null, name: "TEST ONLY wedding", eventType: "wedding",
    status: "ready_for_ops", startsAt: NOW, endsAt: null, guestCount: 120, clientName: null, notes: null, createdAt: NOW, updatedAt: NOW },
  phases: [], handoffPack: null, assignments: [], issues: [], statusUpdates: [],
  setupProgress: { totalTasks: 0, doneTasks: 0, blockedTasks: 0, activeTasks: 0, percent: 0 },
  supplierArrivals: [], escalationNotes: [],
  changesSinceLastHandoff: { handoffPackId: null, summary: "No handoff.", added: [], removed: [], changed: [], currentSnapshotHash: null, previousSnapshotHash: null },
  sourceStatus: "missing_handoff",
});

const TASK = OpsTaskSchema.parse({
  id: TASK_ID, handoffPackId: PACK_ID, taskGroupId: null, phaseId: null, kind: "setup", title: "Grand Hall: Set 10 x Round table",
  detail: "Place in Centre during Furniture.", status: "done", sortOrder: 0, dueLabel: null, sourceRef: null, createdAt: NOW, updatedAt: NOW,
});

function answer(data: unknown): Response {
  return { ok: true, status: 200, json: () => Promise.resolve({ data }), headers: new Headers() } as Response;
}

/** The last request, as the client passed it to fetch. */
function lastRequest(): { readonly path: string; readonly method: string | undefined; readonly headers: Headers } {
  const [address, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit | undefined];
  const { pathname, search } = new URL(address, "http://localhost");
  return { path: `${pathname}${search}`, method: init?.method, headers: new Headers(init?.headers) };
}

beforeEach(() => { fetchMock.mockReset(); });

describe("what the event-day pages ask the board for", () => {
  it("asks for every room, and still for staff's own words, at the address it always asked", async () => {
    const roomPacks = [{ handoffPackId: PACK_ID, configId: LAYOUT_ID, roomName: "Grand Hall", version: 1, sourceLabel: "Approved configuration snapshot v1" }];
    fetchMock.mockResolvedValue(answer({ ...BOARD, roomPacks }));
    expect((await getEventDayOpsBoard(EVENT_ID)).roomPacks).toEqual(roomPacks);
    const { path, method, headers } = lastRequest();
    expect({ path, method }).toEqual({ path: `/events/${EVENT_ID}/ops-board`, method: "GET" });
    expect(headers.get(BOARD_ROOMS_HEADER)).toBe(BOARD_EVERY_ROOM);
    expect(headers.get(STAFF_WORDS_HEADER)).toBe(STAFF_WORDS_AS_WRITTEN);
  });

  it("asks for a layout's own room for a setup sheet", async () => {
    // An API from before the question answers with one room and names none, and that board is read as it always was.
    fetchMock.mockResolvedValue(answer(BOARD));
    expect(await getEventDayOpsBoard(EVENT_ID, LAYOUT_ID)).toEqual(BOARD);
    const { path, headers } = lastRequest();
    expect(path).toBe(`/events/${EVENT_ID}/ops-board`);
    expect(headers.get(BOARD_ROOMS_HEADER)).toBe(LAYOUT_ID);
    expect(headers.get(STAFF_WORDS_HEADER)).toBe(STAFF_WORDS_AS_WRITTEN);
  });

  it("asks for the room's name in the answer to a press", async () => {
    fetchMock.mockResolvedValue(answer(TASK));
    expect(await updateOpsTaskStatus(TASK_ID, { status: "done" })).toEqual(TASK);
    const { path, method, headers } = lastRequest();
    expect({ path, method }).toEqual({ path: `/ops-tasks/${TASK_ID}/status`, method: "PATCH" });
    expect(headers.get(BOARD_ROOMS_HEADER)).toBe(BOARD_EVERY_ROOM);
  });
});
