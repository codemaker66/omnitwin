import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HallkeeperSheetV2Schema, type HallkeeperSheetV2 } from "@omnitwin/types";
import { HallkeeperPage } from "../HallkeeperPage.js";
import { keptRowNotes, type SharedChecks } from "../hallkeeper/SheetKeptTicks.js";
import { getAuthToken } from "../../api/client.js";
import { enqueueEventDayTaskStatus, listPendingEventDayOps } from "../../lib/event-day-offline-queue.js";
import { openCache } from "../../lib/idb-cache.js";
import { enqueueProgress, listPendingProgress, progressQueueKey, type QueuedProgressOp } from "../../lib/progress-sync-queue.js";
// Read here already, so that no case waits for the sheet to load it.
import "../../lib/send-kept-work.js";
import { onSheetChecksMoved } from "../../lib/sheet-tick-sender.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { deviceStoreRows, emptyDeviceStores, failStoreWrites } from "../../test/device-store.js";
import { ELAINE, GRAHAM, MORAG, signIn, workOf } from "../../test/floor-people.js";

// ---------------------------------------------------------------------------
// One tablet, people in turn: a check on the setup sheet is recorded under the
// person who made it.
//
// The sheet's real queue runs over a stand-in device that keeps what it is
// given. The "server" stamps a check with its own time and whoever's token the
// request carried, writes nothing for a check of a checked row, and deletes
// whoever's check stands there for a clearing, as the API does. It is a
// quarter to three on 24 October 2026 by the venue's clock.
// ---------------------------------------------------------------------------

vi.mock("../../lib/idb-cache.js", async (importOriginal) =>
  (await import("../../test/device-store.js")).withDeviceStores(await importOriginal()));
vi.mock("../../api/client.js", () => ({ getAuthToken: vi.fn() }));
const board = vi.hoisted(() => ({ status: vi.fn() }));
vi.mock("../../api/event-day-ops.js", () => ({ updateOpsTaskStatus: board.status, createEventDayIssue: vi.fn(), getEventDayOpsBoard: vi.fn() }));
vi.mock("../../components/hallkeeper/HallkeeperStatusBanner.js", () => ({ HallkeeperStatusBanner: () => null }));
vi.mock("../../components/hallkeeper/useHallkeeperContext.js", () => ({
  useHallkeeperContext: () => ({ status: "idle", context: null, error: null, retry: vi.fn() }),
}));

const SHEET = "00000000-0000-4000-8000-00000000000a";
const OTHER_SHEET = "00000000-0000-4000-8000-00000000000b";
const TABLE = "furniture|Centre|Round table|0";
const LECTERN = "furniture|Centre|Lectern|0";
const NOW = "2026-10-24T13:45:00.000Z";
const REFUSED_STORE = "omnitwin-hallkeeper-refused/refused";

function sheet(configId: string): HallkeeperSheetV2 {
  const item = { qty: 1, afterDepth: 0, isAccessory: false, notes: "" };
  return HallkeeperSheetV2Schema.parse({
    config: { id: configId, name: "First dinner", guestCount: 8, layoutStyle: "dinner-rounds" },
    venue: { name: "Test venue", address: "Test address", timezone: "Europe/London" },
    space: { name: "Test room", widthM: 21, lengthM: 10.5, heightM: 6 },
    timing: null, instructions: null, diagramUrl: null, floorPlan: null, approval: null,
    phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [
      { key: TABLE, name: "Round table", category: "table", ...item }, { key: LECTERN, name: "Lectern", category: "other", ...item },
    ] }] }],
    totals: { entries: [], totalRows: 2, totalItems: 2 },
    webViewUrl: `https://example.test/hallkeeper/${configId}`,
    generatedAt: new Date().toISOString(),
  });
}

interface Write {
  readonly by: string | null;
  readonly rowKey: string;
  readonly checked: boolean;
}

interface VenueServer {
  readonly writes: Write[];
  /** The sheets anything was asked of, by their ids. */
  readonly asked: Set<string>;
  /** Rows by key, each with the server's time of its check. */
  readonly checked: Map<string, string>;
  /** No connection while it is true. */
  cut: boolean;
  /** What a write waits for before it is taken. */
  hold: Promise<void> | null;
}

function serve(): VenueServer {
  const server: VenueServer = { writes: [], asked: new Set(), checked: new Map(), cut: false, hold: null };
  const json = (data: unknown): Response => new Response(JSON.stringify({ data }), { status: 200 });
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const configId = /\/hallkeeper\/([0-9a-f-]{36})\//u.exec(url)?.[1] ?? "";
    if (server.cut) throw new TypeError("Failed to fetch");
    server.asked.add(configId);
    if (url.endsWith("/v2")) return json(sheet(configId));
    if (init?.method !== "PATCH") {
      return json({ configId, eventId: null, linkedEvents: 0, checked: configId === SHEET ? Object.fromEntries(server.checked) : {} });
    }
    const { rowKey, checked } = JSON.parse(typeof init.body === "string" ? init.body : "{}") as { rowKey: string; checked: boolean };
    server.writes.push({ by: new Headers(init.headers).get("Authorization"), rowKey, checked });
    await server.hold;
    if (!checked) server.checked.delete(rowKey);
    else if (!server.checked.has(rowKey)) server.checked.set(rowKey, new Date().toISOString());
    return json({ configId, eventId: null, rowKey, checked });
  }));
  return server;
}

function open(configId = SHEET): void {
  render(<MemoryRouter initialEntries={[`/hallkeeper/${configId}`]}>
    <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
  </MemoryRouter>);
}

const table = (checked: boolean): Promise<HTMLElement> => screen.findByRole("checkbox", { name: /Round table/u, checked });
const line = (item: string): Promise<HTMLElement> => screen.findByRole("group", {
  name: (name) => name === `${item} waits on this device` || name === `${item} wait on this device`,
});
const settle = (): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 60); }); });
const badge = (): HTMLElement | null => screen.queryByRole("status", { name: /pending sync/u });
/** Everything that sends the queue without anybody's press. */
function everyTrigger(): void {
  act(() => {
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
}
/** A tick already on the tablet, tapped at `at` by the venue's clock. */
function waiting(checked: boolean, at: string, author: Parameters<typeof enqueueProgress>[4] = workOf(ELAINE), more: { readonly rowKey?: string; readonly configId?: string; readonly against?: string } = {}): Promise<QueuedProgressOp> {
  return enqueueProgress(more.configId ?? SHEET, more.rowKey ?? TABLE, checked, null, author, { tappedAt: at, ...(more.against === undefined ? {} : { against: more.against }) });
}
const AT_1402 = "2026-10-24T13:02:00.000Z";
const YESTERDAY_1402 = "2026-10-23T13:02:00.000Z";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  vi.mocked(getAuthToken).mockImplementation(() => Promise.resolve(useAuthStore.getState().user?.name ?? null));
});

afterEach(async () => {
  cleanup();
  signIn(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  await emptyDeviceStores();
});

describe("a check is sent only while the person who made it is signed in", () => {
  it("waits for Elaine while Graham has the tablet, tells him so on the open sheet, and goes under her when she is back", async () => {
    const server = serve();
    signIn(ELAINE);
    open();
    await table(false);
    server.cut = true;
    vi.setSystemTime(new Date(AT_1402));
    fireEvent.click(await table(false));
    expect((await screen.findByRole("status", { name: "1 offline edit pending sync" })).textContent).toContain("will sync");
    vi.setSystemTime(new Date(NOW));

    // Graham signs in on the sheet as it stands, with the connection back.
    server.cut = false;
    signIn(GRAHAM);
    everyTrigger();
    expect((await line("“Round table” checked by Elaine")).textContent).toContain(
      "Elaine checked “Round table” at 14:02 on this device. It is sent if Elaine signs in here within twelve hours of that; after that, this sheet asks first. To have it on the sheet now, check it yourself.");
    await settle();
    expect(server.writes).toEqual([]);
    expect(server.checked.size).toBe(0);
    // Not drawn as done, not counted as his, and said on the row.
    const row = await table(false);
    expect(row.textContent).toContain("Elaine checked this at 14:02 on this device. It is sent if Elaine signs in here within twelve hours of that; after that, this sheet asks first.");
    expect(badge()).toBeNull();
    // It is hers to remove for a day.
    expect(screen.queryByRole("button", { name: /Remove/u })).toBeNull();
    expect(await listPendingProgress()).toEqual([expect.objectContaining({ ...workOf(ELAINE), desiredChecked: true, tappedAt: AT_1402 })]);

    signIn(ELAINE);
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(server.writes).toEqual([{ by: "Bearer Elaine", rowKey: TABLE, checked: true }]);
    await table(true);
    expect(screen.queryByRole("group", { name: /waits? on this device/u })).toBeNull();
  });

  it("is drawn for the one who made it and not for the next, with no connection at all", async () => {
    const server = serve();
    signIn(ELAINE);
    open();
    await table(false);
    server.cut = true;
    fireEvent.click(await table(false));
    await waitFor(() => { expect(badge()).not.toBeNull(); });
    signIn(GRAHAM);
    await table(false);
    expect(badge()).toBeNull();
    signIn(ELAINE);
    await table(true);
    await waitFor(() => { expect(badge()).not.toBeNull(); });
  });

  it("goes without a word when Graham checks the row himself", async () => {
    const server = serve();
    await waiting(true, AT_1402);
    signIn(GRAHAM);
    open();
    await line("“Round table” checked by Elaine");
    fireEvent.click(await table(false));
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(server.writes).toEqual([{ by: "Bearer Graham", rowKey: TABLE, checked: true }]);
    await waitFor(() => { expect(screen.queryByRole("group", { name: /waits? on this device/u })).toBeNull(); });
    expect(await deviceStoreRows(REFUSED_STORE)).toEqual([]);
  });

  it("keeps Elaine's check of another event when Graham makes the same one for this event", async () => {
    const LUNCH = "00000000-0000-4000-8000-0000000000e1";
    const DINNER = "00000000-0000-4000-8000-0000000000e2";
    // The link was opened for the lunch. That is cancelled since, and the sheet's checks count for the dinner now.
    const json = (data: unknown): Response => new Response(JSON.stringify({ data }), { status: 200 });
    const writes: string[] = [];
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.split("?", 1)[0]?.endsWith("/v2") === true) return Promise.resolve(json(sheet(SHEET)));
      if (init?.method !== "PATCH") return Promise.resolve(json({ configId: SHEET, eventId: DINNER, linkedEvents: 1, checked: {} }));
      writes.push(new Headers(init.headers).get("Authorization") ?? "nobody");
      return Promise.resolve(json({ configId: SHEET, eventId: DINNER, rowKey: TABLE, checked: true }));
    }));
    await enqueueProgress(SHEET, TABLE, true, LUNCH, workOf(ELAINE), { tappedAt: AT_1402, countsOn: LUNCH });
    signIn(GRAHAM);
    render(<MemoryRouter initialEntries={[`/hallkeeper/${SHEET}?eventId=${LUNCH}`]}>
      <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
    </MemoryRouter>);
    fireEvent.click(await table(false));
    await waitFor(() => { expect(writes).toEqual(["Bearer Graham"]); });
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    // Hers is of the lunch: it is set aside for her, and not lost to his of the dinner.
    expect(await deviceStoreRows(REFUSED_STORE)).toHaveLength(1);
  });

  it("tells the other pages of this tab once a press has landed", async () => {
    serve();
    signIn(GRAHAM);
    const heard: string[] = [];
    const stop = onSheetChecksMoved((configId) => { heard.push(configId); });
    try {
      open();
      fireEvent.click(await table(false));
      await waitFor(() => { expect(heard).toEqual([SHEET]); });
    } finally {
      stop();
    }
  });

  it("goes without a word when the sheet already says the same", async () => {
    const server = serve();
    server.checked.set(TABLE, "2026-10-24T13:20:00.000Z");
    await waiting(true, AT_1402);
    signIn(GRAHAM);
    open();
    await table(true);
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(server.writes).toEqual([]);
    expect(screen.queryByText(/Elaine/u)).toBeNull();
  });

  it("is set aside and named to her when Graham's landed change says something else", async () => {
    const server = serve();
    signIn(GRAHAM);
    open();
    await table(false);
    // Another tab of this device, open since her shift, keeps a clearing of
    // hers between two readings of the sheet; his check then lands.
    await waiting(false, AT_1402);
    fireEvent.click(await table(false));
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    await table(true);
    expect(server.writes).toEqual([{ by: "Bearer Graham", rowKey: TABLE, checked: true }]);
    expect(screen.queryByText(/was not sent/u)).toBeNull();

    signIn(ELAINE);
    expect(await screen.findByText(
      "Clearing the check on “Round table” was not sent, because Graham changed it on this device first. It is not saved, and stays on this device until it is discarded.")).toBeTruthy();
  });

  it("is never replaced by Graham's tap on a tablet that cannot set hers aside: his is taken back", async () => {
    const server = serve();
    signIn(GRAHAM);
    open();
    await table(false);
    await waiting(false, AT_1402);
    server.cut = true;
    failStoreWrites(REFUSED_STORE, true);
    fireEvent.click(await table(false));
    expect(await screen.findByText(/That check could not be saved/u)).toBeTruthy();
    // Hers is all that can wait here, and only until the sheet, which has the
    // row clear as she left it, is read once more.
    expect((await listPendingProgress()).filter((op) => op.authorUserId !== ELAINE.id)).toEqual([]);
    await table(false);
    expect(server.writes).toEqual([]);
  });

  it("is not sent with nobody signed in, or while who it is is still being asked", async () => {
    const server = serve();
    await waiting(true, AT_1402);
    open();
    await table(false);
    everyTrigger();
    await settle();
    expect(server.writes).toEqual([]);
    expect(await listPendingProgress()).toHaveLength(1);
  });

  it("sends her task for the event-day board as well when her sign-in lands on a sheet, once", async () => {
    serve();
    const status = { status: "done" as const, expectedStatus: "todo" as const, idempotencyKey: "elaine-1" };
    await enqueueEventDayTaskStatus("task", status, workOf(ELAINE));
    board.status.mockReset().mockResolvedValue({});
    signIn(GRAHAM);
    open();
    await table(false);
    await settle();
    expect(board.status).not.toHaveBeenCalled();
    signIn(ELAINE);
    await waitFor(async () => { expect(await listPendingEventDayOps()).toEqual([]); });
    expect(board.status.mock.calls).toEqual([["task", status]]);
  });

  it("asks who is signed in again before each check of a sync", async () => {
    const server = serve();
    await waiting(true, AT_1402);
    await waiting(true, AT_1402, workOf(ELAINE), { rowKey: LECTERN });
    let land = (): void => undefined;
    server.hold = new Promise((resolve) => { land = resolve; });
    signIn(ELAINE);
    open();
    await waitFor(() => { expect(server.writes).toHaveLength(1); });
    // Graham signs in while the first of hers is on its way.
    signIn(GRAHAM);
    await act(async () => { land(); await Promise.resolve(); });
    await settle();
    everyTrigger();
    await settle();
    // The answer settled the one that had gone; the other waits for her.
    expect(server.writes.map((write) => write.by)).toEqual(["Bearer Elaine"]);
    const left = await listPendingProgress();
    expect(left).toEqual([expect.objectContaining(workOf(ELAINE))]);
    expect(left[0]?.rowKey).not.toBe(server.writes[0]?.rowKey);
  });

  it("is settled by its answer when that comes after Graham has signed in, with nothing said to him", async () => {
    const server = serve();
    await waiting(true, AT_1402);
    let land: () => void = () => undefined;
    server.hold = new Promise((resolve) => { land = resolve; });
    signIn(ELAINE);
    open();
    await waitFor(() => { expect(server.writes).toHaveLength(1); });
    signIn(GRAHAM);
    act(() => { land(); });
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    await table(true);
    expect(server.writes).toEqual([{ by: "Bearer Elaine", rowKey: TABLE, checked: true }]);
    expect(screen.queryByText(/Elaine/u)).toBeNull();
  });

  it("says a colleague made it where the tablet has no name for them, never an email", async () => {
    serve();
    await waiting(true, AT_1402, { authorUserId: ELAINE.id });
    signIn(GRAHAM);
    open();
    expect((await line("“Round table” checked by a colleague")).textContent).toContain(
      "A colleague checked “Round table” at 14:02 on this device. It is sent if they sign in here within twelve hours of that; after that, this sheet asks first.");
  });
});

describe("a colleague's change that a sign-in will not send is not said to go", () => {
  it("says of last night's check that its author is asked first, and that is what happens", async () => {
    const server = serve();
    // A quarter to one in the morning: thirteen hours ago, and less than a day.
    await waiting(true, "2026-10-23T23:45:00.000Z");
    vi.setSystemTime(new Date("2026-10-24T12:45:00.000Z"));
    signIn(GRAHAM);
    open();
    expect((await line("“Round table” checked by Elaine")).textContent).toContain(
      "Elaine checked “Round table” at 00:45 on this device. It is not sent by itself: this sheet asks Elaine about it once they sign in here and open it. To have it on the sheet now, check it yourself.");
    expect((await table(false)).textContent).toContain("It is not sent by itself: this sheet asks Elaine about it once they sign in here and open it.");
    signIn(ELAINE);
    await line("Your change, “Round table” checked,");
    everyTrigger();
    await settle();
    expect(server.writes).toEqual([]);
  });

  it("says of a clearing made before Graham's check that it is not sent, and does not ask him to clear the row", async () => {
    const server = serve();
    server.checked.set(TABLE, "2026-10-24T13:20:00.000Z");
    await waiting(false, AT_1402);
    signIn(GRAHAM);
    open();
    const kept = await line("“Round table” cleared by Elaine");
    expect(kept.textContent).toContain("Elaine cleared the check on “Round table” at 14:02 on this device. It is not sent, because the row was checked at 14:20, after it.");
    expect(kept.textContent).not.toContain("clear it yourself");
    expect((await table(true)).textContent).toContain("Elaine cleared this check at 14:02 on this device. It is not sent, because the row was checked at 14:20, after it.");
    expect(server.writes).toEqual([]);
  });

  it("says of several, where not the same becomes of all, that each row says what becomes of it", async () => {
    serve();
    await waiting(true, YESTERDAY_1402);
    await waiting(true, AT_1402, workOf(ELAINE), { rowKey: LECTERN });
    signIn(GRAHAM);
    open();
    const kept = await line("2 changes by Elaine");
    expect(kept.textContent).toContain(
      "Elaine made 2 changes to this sheet on this device, the last at 14:02. Each is marked on its row, with what becomes of it; to have one on the sheet now, set that row yourself.");
    expect((await table(false)).textContent).toContain("It is not sent by itself: this sheet asks Elaine about it once they sign in here and open it.");
    expect((await screen.findByRole("checkbox", { name: /Lectern/u, checked: false })).textContent).toContain("It is sent if Elaine signs in here within twelve hours of that;");
  });

  it("says no more than that it waits for its author while the sheet's checks are not known", () => {
    const op: QueuedProgressOp = { configId: SHEET, eventId: null, rowKey: TABLE, desiredChecked: false, queuedAt: AT_1402, tappedAt: AT_1402, ...workOf(ELAINE) };
    const kept = { mine: [], asks: [], strays: [], cleared: [], asksElsewhere: [], colleagues: [op], nobodys: [], otherSheets: [], anotherVenue: false, said: [] };
    const says = (shared: Partial<SharedChecks>): string | undefined => keptRowNotes(
      kept, { checkedAt: null, quantities: {}, place: undefined, ...shared }, { nowMs: Date.parse(NOW), timeZone: "Europe/London" },
    ).get(TABLE);
    expect(says({})).toBe("Elaine cleared this check at 14:02 on this device. It waits for Elaine to sign in here.");
    // Known, they say more.
    expect(says({ checkedAt: { [TABLE]: "2026-10-24T13:20:00.000Z" } })).toContain("It is not sent, because the row was checked at 14:20, after it.");
  });

  it("says of a check made for another event than the sheet's now that its author is asked first, however new it is", () => {
    const [dinner, lunch] = ["00000000-0000-4000-8000-0000000000e1", "00000000-0000-4000-8000-0000000000e2"];
    const op: QueuedProgressOp = { configId: SHEET, eventId: dinner, rowKey: TABLE, desiredChecked: true, queuedAt: AT_1402, tappedAt: AT_1402, ...workOf(ELAINE) };
    const kept = { mine: [], asks: [], strays: [], cleared: [], asksElsewhere: [], colleagues: [op], nobodys: [], otherSheets: [], anotherVenue: false, said: [] };
    const says = (place: string): string | undefined =>
      keptRowNotes(kept, { checkedAt: {}, quantities: {}, place }, { nowMs: Date.parse(NOW), timeZone: "Europe/London" }).get(TABLE);
    expect(says(lunch)).toBe("Elaine checked this at 14:02 on this device. It was made for an event that this sheet’s checks no longer count on, so it is not sent by itself: this sheet asks Elaine about it once they sign in here and open it.");
    expect(says(dinner)).toContain("It is sent if Elaine signs in here within twelve hours of that;");
  });
});

describe("another person's check that is over a day old", () => {
  it("can be removed by a colleague, asked in place with whose and what it is", async () => {
    const server = serve();
    await waiting(true, "2026-10-23T12:00:00.000Z");
    signIn(GRAHAM);
    open();
    const kept = await line("“Round table” checked by Elaine");
    fireEvent.click(within(kept).getByRole("button", { name: "Remove it: “Round table” checked by Elaine" }));
    expect(within(kept).getByText(
      "Remove Elaine’s change to this sheet, “Round table” checked yesterday at 13:00, from this device? It was never sent, and it cannot be brought back.")).toBeTruthy();
    expect(await listPendingProgress()).toHaveLength(1);
    fireEvent.click(within(kept).getByRole("button", { name: "Remove it" }));
    expect(await screen.findByText("Removed from this device.")).toBeTruthy();
    expect(await listPendingProgress()).toEqual([]);
    expect(server.writes).toEqual([]);
  });

  it("goes alone when others of theirs are newer, and several are kept or removed together", async () => {
    serve();
    await waiting(true, "2026-10-23T12:00:00.000Z");
    await waiting(true, AT_1402, workOf(ELAINE), { rowKey: LECTERN });
    signIn(GRAHAM);
    open();
    const kept = await line("2 changes by Elaine");
    fireEvent.click(within(kept).getByRole("button", { name: "Remove the one over a day old: 2 changes by Elaine" }));
    expect(within(kept).getByRole("button", { name: "Keep it" })).toBeTruthy();
    fireEvent.click(within(kept).getByRole("button", { name: "Remove the one over a day old" }));
    expect((await line("“Lectern” checked by Elaine")).textContent).not.toContain("Remove");
    expect((await listPendingProgress()).map((op) => op.rowKey)).toEqual([LECTERN]);
    cleanup();

    await waiting(true, "2026-10-23T12:00:00.000Z");
    await waiting(true, "2026-10-23T12:01:00.000Z", workOf(ELAINE), { rowKey: LECTERN });
    open();
    const both = await line("2 changes by Elaine");
    fireEvent.click(within(both).getByRole("button", { name: /^Remove them/u }));
    expect(within(both).getByText(/They were never sent, and they cannot be brought back\.$/u)).toBeTruthy();
    fireEvent.click(within(both).getByRole("button", { name: "Keep them" }));
    expect(await listPendingProgress()).toHaveLength(2);
  });
});

describe("work of another venue", () => {
  it("is said to wait, with neither its words nor a name", async () => {
    const server = serve();
    await waiting(true, AT_1402, workOf(ELAINE), { configId: OTHER_SHEET });
    signIn(MORAG);
    open();
    const said = await line("Work of another venue");
    expect(said.textContent).toBe(
      "Work of another venue waits on this device. It is sent when the person who saved it signs in here; there is nothing for you to do.");
    everyTrigger();
    await settle();
    expect(screen.queryByText(/Elaine|14:02/u)).toBeNull();
    expect(server.writes).toEqual([]);
    expect(await listPendingProgress()).toHaveLength(1);
  });

  it("is not named at all when it was kept before rows had a venue and its sheet is not open", async () => {
    serve();
    await waiting(true, AT_1402, { authorUserId: ELAINE.id }, { configId: OTHER_SHEET });
    signIn(MORAG);
    open();
    await table(false);
    await settle();
    expect(screen.queryByRole("group", { name: /waits? on this device/u })).toBeNull();
    expect(await listPendingProgress()).toHaveLength(1);
  });

  it("is told from another sheet of the same venue, which can be opened", async () => {
    const server = serve();
    await waiting(true, AT_1402, workOf(ELAINE), { configId: OTHER_SHEET });
    signIn(GRAHAM);
    open();
    const said = await line("Changes to another sheet");
    expect(said.textContent).toContain("One change for another sheet waits on this device, and not under your name. Open that sheet to read it.");
    // Nothing is asked of that sheet for a check that is not his to send.
    everyTrigger();
    await settle();
    expect([...server.asked]).toEqual([SHEET]);
    fireEvent.click(within(said).getByRole("button", { name: /^Open that sheet/u }));
    await line("“Round table” checked by Elaine");
  });
});

describe("a check with nobody's name", () => {
  /** As a page of before names were kept wrote it. */
  async function older(): Promise<void> {
    await openCache<QueuedProgressOp>({ dbName: "omnitwin-hallkeeper", storeName: "progress-queue" })
      .put(progressQueueKey(SHEET, TABLE, null), { configId: SHEET, eventId: null, rowKey: TABLE, desiredChecked: true, queuedAt: AT_1402 });
  }

  it("is never sent by itself, and goes under the name of the person who presses", async () => {
    const server = serve();
    await older();
    signIn(GRAHAM);
    open();
    const kept = await line("“Round table” checked");
    expect(kept.textContent).toContain(
      "Saved on this device, and nobody’s name is with it: “Round table” checked at 14:02. Send it under your name if you know that it is so, or remove it.");
    everyTrigger();
    await settle();
    expect(server.writes).toEqual([]);
    expect(badge()).toBeNull();
    fireEvent.click(within(kept).getByRole("button", { name: /^Send it under my name/u }));
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(server.writes).toEqual([{ by: "Bearer Graham", rowKey: TABLE, checked: true }]);
    await waitFor(() => { expect(screen.queryByRole("group", { name: /waits? on this device/u })).toBeNull(); });
  });

  it("is removed after a question, and the tablet then holds nothing", async () => {
    const server = serve();
    await older();
    signIn(GRAHAM);
    open();
    const kept = await line("“Round table” checked");
    fireEvent.click(within(kept).getByRole("button", { name: /^Remove it/u }));
    expect(await listPendingProgress()).toHaveLength(1);
    fireEvent.click(within(kept).getByRole("button", { name: "Remove it" }));
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(server.writes).toEqual([]);
  });
});

describe("an old check is not sent by itself, and a later one is not undone", () => {
  it("asks her about yesterday's check, and saves it under her on her word", async () => {
    const server = serve();
    await waiting(true, YESTERDAY_1402);
    signIn(ELAINE);
    open();
    const asked = await line("Your change, “Round table” checked,");
    expect(asked.textContent).toContain("You checked “Round table” yesterday at 14:02. The sheet does not have it.");
    expect((await table(false)).textContent).toContain("You checked this yesterday at 14:02. The sheet does not have it.");
    everyTrigger();
    await settle();
    expect(server.writes).toEqual([]);
    expect(badge()).toBeNull();
    fireEvent.click(within(asked).getByRole("button", { name: /^Check it now/u }));
    await table(true);
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(server.writes).toEqual([{ by: "Bearer Elaine", rowKey: TABLE, checked: true }]);
  });

  it("removes yesterday's check on her word, after asking", async () => {
    const server = serve();
    await waiting(true, YESTERDAY_1402);
    signIn(ELAINE);
    open();
    const asked = await line("Your change, “Round table” checked,");
    fireEvent.click(within(asked).getByRole("button", { name: /^Remove it/u }));
    expect(within(asked).getByText(/^Remove your change to this sheet, “Round table” checked yesterday at 14:02, from this device\?/u)).toBeTruthy();
    fireEvent.click(within(asked).getByRole("button", { name: "Remove it" }));
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(server.writes).toEqual([]);
  });

  it("says on another sheet that yesterday's check waits for her word on its own", async () => {
    serve();
    await waiting(true, YESTERDAY_1402, workOf(ELAINE), { configId: OTHER_SHEET });
    signIn(ELAINE);
    open();
    expect((await line("Your changes to another sheet")).textContent).toContain(
      "A change you made to another sheet waits on this device for your word: it is not sent by itself.");
  });

  it("does not send her clearing over a check made after it, and names it to her", async () => {
    const server = serve();
    server.checked.set(TABLE, "2026-10-24T13:20:00.000Z");
    await waiting(false, AT_1402);
    signIn(ELAINE);
    open();
    expect(await screen.findByText(
      "Clearing the check on “Round table” was not sent, because the row was checked at 14:20, after it. It is not saved, and stays on this device until it is discarded.")).toBeTruthy();
    expect(server.writes).toEqual([]);
    expect(server.checked.get(TABLE)).toBe("2026-10-24T13:20:00.000Z");
    expect(await listPendingProgress()).toEqual([]);
    await table(true);
  });

  it("asks where the check and her clearing are within a few minutes of each other", async () => {
    const server = serve();
    server.checked.set(TABLE, "2026-10-24T13:04:00.000Z");
    await waiting(false, AT_1402);
    signIn(ELAINE);
    open();
    const asked = await line("Your change, “Round table” cleared,");
    expect(asked.textContent).toContain("You cleared the check on “Round table” at 14:02. The sheet has it checked at 14:04.");
    await settle();
    expect(server.writes).toEqual([]);
    fireEvent.click(within(asked).getByRole("button", { name: /^Clear it now/u }));
    await table(false);
    expect(server.writes).toEqual([{ by: "Bearer Elaine", rowKey: TABLE, checked: false }]);
  });

  it("sends her clearing of a check she made a minute before, with no question", async () => {
    const server = serve();
    signIn(ELAINE);
    open();
    fireEvent.click(await table(false));
    await waitFor(() => { expect(server.checked.has(TABLE)).toBe(true); });
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    vi.setSystemTime(new Date("2026-10-24T13:46:00.000Z"));
    server.cut = true;
    fireEvent.click(await table(true));
    await waitFor(() => { expect(badge()).not.toBeNull(); });
    server.cut = false;
    everyTrigger();
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(server.writes.map((write) => write.checked)).toEqual([true, false]);
    expect(server.checked.size).toBe(0);
  });

  it("asks about several at once in one line, each marked on its row", async () => {
    const server = serve();
    await waiting(true, YESTERDAY_1402);
    await waiting(true, "2026-10-23T13:05:00.000Z", workOf(ELAINE), { rowKey: LECTERN });
    signIn(ELAINE);
    open();
    const asked = await line("Your 2 changes");
    expect(asked.textContent).toContain("You made 2 changes to this sheet on this device that it does not have, the last yesterday at 14:05.");
    fireEvent.click(within(asked).getByRole("button", { name: /^Save them now/u }));
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(server.writes.map((write) => write.rowKey).sort()).toEqual([LECTERN, TABLE]);
  });
});
