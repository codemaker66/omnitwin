import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client.js";
import { keepIssueWhileSending } from "../../../lib/event-day-kept.js";
import { enqueueEventDayObservation, enqueueEventDayTaskStatus, listPendingEventDayOps } from "../../../lib/event-day-offline-queue.js";
import { readNightRows } from "../../../lib/night-kept.js";
import { enqueueProgress, listPendingProgress } from "../../../lib/progress-sync-queue.js";
// Read here already, so that no case waits for the shell to load them.
import "../../../lib/night-outbox.js";
import "../../../lib/send-kept-work.js";
import { emptyDeviceStores } from "../../../test/device-store.js";
import { ELAINE, GRAHAM, signIn, workOf } from "../../../test/floor-people.js";
import { keepClose } from "../../../test/night-rows.js";
import { nightVenue } from "../../../test/night-venue.js";
import { forgetKnownVenueNames, PersistentStaffShell } from "../../dashboard/DashboardLayout.js";

// ---------------------------------------------------------------------------
// Everywhere work waits for somebody, it is said to go when they sign in here.
// A hallkeeper's sign-in lands on the Day Board, which sends facts and steps
// alone: the staff shell sends the rest. The queues run over a stand-in device
// that keeps what it is given; only the API is mocked. The pages under the
// shell are bare, so what goes here is what the shell sends.
// ---------------------------------------------------------------------------

vi.mock("../../../lib/idb-cache.js", async (importOriginal) =>
  (await import("../../../test/device-store.js")).withDeviceStores(await importOriginal()));
const api = vi.hoisted(() => ({ status: vi.fn(), issue: vi.fn(), observe: vi.fn(), venue: vi.fn(), unreadCount: vi.fn(), closeNight: vi.fn() }));
vi.mock("../../../api/night-close.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/night-close.js")>(), closeNight: api.closeNight,
}));
vi.mock("../../../api/event-day-ops.js", () => ({ updateOpsTaskStatus: api.status, createEventDayIssue: api.issue }));
vi.mock("../../../api/observations.js", () => ({ recordVenueObservation: api.observe }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: api.venue }));
vi.mock("../../../api/notifications.js", () => ({ getUnreadNotificationCount: api.unreadCount }));
vi.mock("@clerk/react", () => ({ useClerk: () => ({}) }));
vi.mock("../../../lib/e2e-auth-bypass.js", () => ({ isE2EAuthBypassEnabled: () => true, isE2ELiveSocketEnabled: () => false }));
vi.mock("../../dashboard/NotificationCenter.js", () => ({ NotificationCenter: () => null }));

const id = (end: string): string => `00000000-0000-4000-8000-0000000000${end}`;
const EVENT = id("11"), TASK = id("12"), OTHER_TASK = id("13"), BOOKING = id("15");
const FACT = { bookingId: BOOKING, kind: "doors-open" as const, observedAt: "2026-10-10T18:52:00.000Z", idempotencyKey: id("21") };
const STATUS = { status: "done" as const, expectedStatus: "todo" as const, idempotencyKey: "elaine-1" };
const ISSUE = { id: id("22"), title: "Fire door blocked", detail: "North stair.", severity: "urgent" as const };
const routers: ReturnType<typeof createMemoryRouter>[] = [];

function open(path: string): ReturnType<typeof createMemoryRouter> {
  const router = createMemoryRouter([{
    element: <PersistentStaffShell />,
    children: ["/dashboard", "/hallkeeper/today", "/ops/events/:eventId"].map((page) => ({ path: page, element: <h1>The page</h1> })),
  }], { initialEntries: [path] });
  routers.push(router);
  render(<RouterProvider router={router} />);
  return router;
}
const kinds = async (): Promise<readonly string[]> => (await listPendingEventDayOps()).map((op) => op.kind);
/** Long enough for anything already set in motion to finish. */
const settle = (): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 60); }); });

beforeEach(() => {
  forgetKnownVenueNames();
  for (const call of [api.status, api.issue, api.observe]) call.mockReset().mockResolvedValue({});
  api.venue.mockResolvedValue({ name: "Test venue" });
  api.unreadCount.mockResolvedValue(0);
});
afterEach(async () => {
  cleanup();
  for (const router of routers.splice(0)) router.dispose();
  signIn(null);
  vi.unstubAllGlobals();
  await emptyDeviceStores();
});

describe("what a person left on this device goes when they sign in here", () => {
  it("sends the task and the issue she left as her sign-in lands on the Day Board, once each, and leaves a colleague's", async () => {
    await enqueueEventDayTaskStatus(TASK, STATUS, workOf(ELAINE));
    await keepIssueWhileSending(EVENT, ISSUE, workOf(ELAINE));
    await enqueueEventDayTaskStatus(OTHER_TASK, { ...STATUS, idempotencyKey: "graham-1" }, workOf(GRAHAM));
    signIn(ELAINE);
    open("/hallkeeper/today");
    await waitFor(async () => { expect((await listPendingEventDayOps()).map((op) => op.authorUserId)).toEqual([GRAHAM.id]); });
    expect(await screen.findByRole("heading", { name: "The page" })).toBeTruthy();
    expect(api.status.mock.calls).toEqual([[TASK, STATUS]]);
    expect(api.issue.mock.calls).toEqual([[EVENT, ISSUE]]);
  });

  /** The sheets' shared checks, with none on them yet: what is written to them. */
  function sheets(): readonly unknown[] {
    const writes: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") writes.push(JSON.parse(typeof init.body === "string" ? init.body : "{}"));
      return Promise.resolve(new Response(JSON.stringify({ data: { checked: {} } }), { status: 200 }));
    }));
    return writes;
  }

  it("sends her checks too, wherever in the staff pages she lands", async () => {
    const writes = sheets();
    await enqueueProgress(id("16"), "table", true, null, workOf(ELAINE));
    const [kept] = await listPendingProgress();
    signIn(ELAINE);
    open("/dashboard");
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(writes).toEqual([{ rowKey: "table", checked: true, pressedAt: kept?.queuedAt }]);
  });

  it("leaves her checks to the Day Board, which sends them itself", async () => {
    const writes = sheets();
    await enqueueProgress(id("16"), "table", true, null, workOf(ELAINE));
    await enqueueEventDayTaskStatus(TASK, STATUS, workOf(ELAINE));
    signIn(ELAINE);
    open("/hallkeeper/today");
    // What the shell does send has gone: it has been through what waits.
    await waitFor(async () => { expect(await kinds()).toEqual([]); });
    await settle();
    expect(writes).toEqual([]);
    expect(await listPendingProgress()).toHaveLength(1);
  });

  it("sends the close she left on a night, also where her sign-in lands on the dashboard, and leaves a colleague's", async () => {
    const venue = nightVenue(ELAINE);
    api.closeNight.mockReset().mockImplementation(venue.sender.close);
    await keepClose(ELAINE, "her-close");
    await keepClose(GRAHAM, "his-close");
    signIn(ELAINE);
    open("/dashboard");
    await waitFor(async () => { expect((await readNightRows()).map((row) => row.authorUserId)).toEqual([GRAHAM.id]); });
    expect(venue.arrived).toEqual(["close"]);
  });

  it.each([
    ["the Day Board", "/hallkeeper/today", "observation_record"],
    ["the event-day board", `/ops/events/${EVENT}`, "task_status"],
  ])("leaves to %s what that page sends by itself, so that nothing goes twice", async (_page, path, left) => {
    await enqueueEventDayObservation(ELAINE.venueId, FACT, workOf(ELAINE));
    await enqueueEventDayTaskStatus(TASK, STATUS, workOf(ELAINE));
    signIn(ELAINE);
    open(path);
    await waitFor(async () => { expect(await kinds()).toEqual([left]); });
    await settle();
    expect(await kinds()).toEqual([left]);
    expect(api.observe.mock.calls.length + api.status.mock.calls.length).toBe(1);
  });

  it("tries once for whoever signs in on the page as it stands, and not again at each page they open", async () => {
    // The task has moved on: hers stays for its own board, which names it.
    api.status.mockRejectedValue(new ApiError(409, "The task has moved on.", "STATUS_CONFLICT"));
    await enqueueEventDayTaskStatus(TASK, STATUS, workOf(ELAINE));
    signIn(GRAHAM);
    const router = open("/hallkeeper/today");
    await settle();
    expect(api.status).not.toHaveBeenCalled();
    signIn(ELAINE);
    await waitFor(() => { expect(api.status).toHaveBeenCalledTimes(1); });
    await act(async () => { await router.navigate("/dashboard"); });
    await settle();
    expect(api.status).toHaveBeenCalledTimes(1);
    expect(await kinds()).toEqual(["task_status"]);
  });
});
