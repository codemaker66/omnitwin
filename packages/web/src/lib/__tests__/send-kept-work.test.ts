import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../api/client.js";
import { deviceStoreRows, emptyDeviceStores } from "../../test/device-store.js";
import { ELAINE, GRAHAM, signIn, workOf } from "../../test/floor-people.js";
import { keepClose } from "../../test/night-rows.js";
import { nightVenue } from "../../test/night-venue.js";
import {
  enqueueEventDayIssueCreate, enqueueEventDayObservation, enqueueEventDayRequestStep, enqueueEventDayTaskStatus, listPendingEventDayOps,
} from "../event-day-offline-queue.js";
import { keepIssueWhileSending } from "../event-day-kept.js";
import { readNightRows } from "../night-kept.js";
import { enqueueProgress, listPendingProgress } from "../progress-sync-queue.js";
import { sendKeptWork } from "../send-kept-work.js";

// ---------------------------------------------------------------------------
// One more try at what a person left on this device, asked for before they
// sign out: only theirs, each under the key it was kept with, and whatever the
// server does not take stays where it was.
// ---------------------------------------------------------------------------

vi.mock("../idb-cache.js", async (importOriginal) =>
  (await import("../../test/device-store.js")).withDeviceStores(await importOriginal()));
const api = vi.hoisted(() => ({ status: vi.fn(), issue: vi.fn(), observe: vi.fn(), move: vi.fn(), closeNight: vi.fn() }));
vi.mock("../../api/night-close.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../api/night-close.js")>(), closeNight: api.closeNight,
}));
vi.mock("../../api/event-day-ops.js", () => ({ updateOpsTaskStatus: api.status, createEventDayIssue: api.issue }));
vi.mock("../../api/observations.js", () => ({ recordVenueObservation: api.observe }));
vi.mock("../../api/requests.js", () => ({ moveVenueRequest: api.move }));
vi.mock("../../api/client.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../api/client.js")>(), getAuthToken: vi.fn().mockResolvedValue("token"),
}));

const id = (end: string): string => `00000000-0000-4000-8000-0000000000${end}`;
const EVENT = id("11"), TASK = id("12"), OTHER_TASK = id("13"), REQUEST = id("14"), BOOKING = id("15"), SHEET = id("16");
const FACT = { bookingId: BOOKING, kind: "doors-open" as const, observedAt: "2026-10-10T18:52:00.000Z", idempotencyKey: id("21") };
const STATUS = { status: "done" as const, expectedStatus: "todo" as const, idempotencyKey: "elaine-1" };
const ISSUE = { id: id("22"), title: "Lift unavailable", detail: "It stops at two.", severity: "attention" as const };

const step = (commandId: string, to: "acknowledged" | "accepted"): Promise<void> => enqueueEventDayRequestStep({
  venueId: ELAINE.venueId, requestId: REQUEST, bookingId: null, summary: "Chairs × 10", transition: { to },
  expectedState: "sent", expectedOwnerUserId: null, commandId, authorUserId: ELAINE.id, authorName: ELAINE.name,
});

/** The sheet's shared checks, as the API keeps them. */
function sheet(checked: Record<string, string> = {}): { readonly writes: unknown[] } {
  const writes: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") writes.push(JSON.parse(typeof init.body === "string" ? init.body : "{}"));
    return Promise.resolve(new Response(JSON.stringify({ data: { checked } }), { status: 200 }));
  }));
  return { writes };
}

beforeEach(() => {
  for (const call of Object.values(api)) call.mockReset().mockResolvedValue({});
  signIn(ELAINE);
});
afterEach(async () => {
  signIn(null);
  vi.unstubAllGlobals();
  await emptyDeviceStores();
});

describe("one more try at what a person left on this device", () => {
  it("sends each of theirs once, under the key and time it was kept with, and leaves a colleague's", async () => {
    const { writes } = sheet();
    await enqueueEventDayObservation(ELAINE.venueId, FACT, workOf(ELAINE));
    await enqueueEventDayTaskStatus(TASK, STATUS, workOf(ELAINE));
    await enqueueEventDayTaskStatus(OTHER_TASK, { ...STATUS, idempotencyKey: "graham-1" }, workOf(GRAHAM));
    await keepIssueWhileSending(EVENT, ISSUE, workOf(ELAINE));
    await step(id("31"), "acknowledged");
    await enqueueProgress(SHEET, "table", true, null, workOf(ELAINE), { quantity: 12 });
    await enqueueProgress(SHEET, "lectern", true, null, workOf(GRAHAM));

    const queued = (await listPendingProgress()).filter((op) => op.authorUserId === ELAINE.id);
    await sendKeptWork(ELAINE.id);
    expect(api.observe.mock.calls).toEqual([[ELAINE.venueId, FACT]]);
    expect(api.status.mock.calls).toEqual([[TASK, STATUS]]);
    expect(api.issue.mock.calls).toEqual([[EVENT, ISSUE]]);
    expect(api.move.mock.calls).toEqual([[REQUEST, { to: "acknowledged", expectedState: "sent", expectedOwnerUserId: null }, id("31")]]);
    const [kept] = queued;
    expect(writes).toEqual([{ rowKey: "table", checked: true, quantity: 12, pressedAt: kept?.queuedAt }]);
    expect((await listPendingEventDayOps()).map((op) => op.authorUserId)).toEqual([GRAHAM.id]);
    expect((await listPendingProgress()).map((op) => op.authorUserId)).toEqual([GRAHAM.id]);
  });

  it("leaves to the open page what that page sends by itself, checks among it", async () => {
    const { writes } = sheet();
    await enqueueEventDayObservation(ELAINE.venueId, FACT, workOf(ELAINE));
    await enqueueEventDayTaskStatus(TASK, STATUS, workOf(ELAINE));
    await enqueueProgress(SHEET, "table", true, null, workOf(ELAINE));
    await sendKeptWork(ELAINE.id, ["task_status", "check"]);
    expect(api.observe).toHaveBeenCalledTimes(1);
    expect(api.status).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect((await listPendingEventDayOps()).map((op) => op.kind)).toEqual(["task_status"]);
    expect(await listPendingProgress()).toHaveLength(1);
  });

  it.each([
    ["the setup sheet, which sends its own checks", "yes", ["check"]],
    ["a page where the rest does not get through", "no", []],
  ] as const)("sends what they closed of a night and waits for it, on %s, and leaves a colleague's", async (_page, rest, sentHere) => {
    sheet();
    const venue = nightVenue(ELAINE);
    api.closeNight.mockImplementation(venue.sender.close);
    if (rest === "no") api.observe.mockRejectedValue(new ApiError(0, "Failed to fetch", "NETWORK_ERROR"));
    await enqueueEventDayObservation(ELAINE.venueId, FACT, workOf(ELAINE));
    await keepClose(ELAINE, `her-close-${rest}`);
    await keepClose(GRAHAM, `his-close-${rest}`);
    await sendKeptWork(ELAINE.id, sentHere);
    expect(venue.arrived).toEqual(["close"]);
    expect((await readNightRows()).map((row) => row.authorUserId)).toEqual([GRAHAM.id]);
  });

  it("leaves what the server refuses for the page it belongs to, and goes on to the rest", async () => {
    sheet();
    api.status.mockRejectedValue(new ApiError(409, "The task has moved on.", "STATUS_CONFLICT"));
    await enqueueEventDayTaskStatus(TASK, STATUS, workOf(ELAINE));
    await enqueueEventDayObservation(ELAINE.venueId, FACT, workOf(ELAINE));
    await sendKeptWork(ELAINE.id);
    expect((await listPendingEventDayOps()).map((op) => op.kind)).toEqual(["task_status"]);
  });

  it("stops at the first sign that nothing gets through, and keeps everything", async () => {
    const { writes } = sheet();
    api.observe.mockRejectedValue(new ApiError(0, "Failed to fetch", "NETWORK_ERROR"));
    await enqueueEventDayObservation(ELAINE.venueId, FACT, workOf(ELAINE));
    await enqueueEventDayTaskStatus(TASK, STATUS, workOf(ELAINE));
    await enqueueProgress(SHEET, "table", true, null, workOf(ELAINE));
    await sendKeptWork(ELAINE.id);
    expect(api.status).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(await listPendingEventDayOps()).toHaveLength(2);
    expect(await listPendingProgress()).toHaveLength(1);
  });

  it("sends no later step on a request whose earlier one was refused", async () => {
    sheet();
    api.move.mockRejectedValueOnce(new ApiError(409, "Graham has this.", "REQUEST_CONFLICT"));
    await step(id("31"), "acknowledged");
    await step(id("32"), "accepted");
    await sendKeptWork(ELAINE.id);
    expect(api.move).toHaveBeenCalledTimes(1);
    expect(await listPendingEventDayOps()).toHaveLength(2);
  });

  it("goes on with nothing of hers once somebody else has signed in", async () => {
    sheet();
    api.observe.mockImplementation(() => { signIn(GRAHAM); return Promise.resolve({}); });
    await enqueueEventDayObservation(ELAINE.venueId, FACT, workOf(ELAINE));
    await enqueueEventDayTaskStatus(TASK, STATUS, workOf(ELAINE));
    await sendKeptWork(ELAINE.id);
    expect(api.status).not.toHaveBeenCalled();
    expect((await listPendingEventDayOps()).map((op) => op.kind)).toEqual(["task_status"]);
  });

  it("leaves an issue from before issues had an id of their own, which a second send would log twice", async () => {
    sheet();
    const { id: _own, ...before } = ISSUE;
    await enqueueEventDayIssueCreate(EVENT, before, workOf(ELAINE));
    await sendKeptWork(ELAINE.id);
    expect(api.issue).not.toHaveBeenCalled();
    expect(await listPendingEventDayOps()).toHaveLength(1);
  });

  it("tells a colleague whose waiting issue hers was written from, and lets theirs go", async () => {
    sheet();
    const his = await keepIssueWhileSending(EVENT, { ...ISSUE, id: id("23") }, workOf(GRAHAM));
    await keepIssueWhileSending(EVENT, ISSUE, workOf(ELAINE), his?.queueKey);
    await sendKeptWork(ELAINE.id);
    expect(await listPendingEventDayOps()).toEqual([]);
    expect((await deviceStoreRows("omnitwin-event-day-told/refused")).map((row) => row.value)).toEqual([
      expect.objectContaining({ value: expect.objectContaining({ work: { op: his, loggedBy: "Elaine" } }) }),
    ]);
  });

  it("does not send a check from yesterday, or a clearing made before the row was checked", async () => {
    const now = Date.now();
    const { writes } = sheet({ lectern: new Date(now - 60 * 60_000).toISOString() });
    await enqueueProgress(SHEET, "table", true, null, workOf(ELAINE), { tappedAt: new Date(now - 24 * 60 * 60_000).toISOString() });
    await enqueueProgress(SHEET, "lectern", false, null, workOf(ELAINE), { tappedAt: new Date(now - 2 * 60 * 60_000).toISOString() });
    await sendKeptWork(ELAINE.id);
    expect(writes).toEqual([]);
    expect(await listPendingProgress()).toHaveLength(2);
  });
});
