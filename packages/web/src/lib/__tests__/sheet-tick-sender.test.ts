import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SEND_HOLDS_SYNC_MS } from "../device-answer.js";
import type { WhyItStays } from "../kept-ticks.js";
import { ackProgressIf, enqueueProgress, listPendingProgress, type QueuedProgressOp } from "../progress-sync-queue.js";
import { onSheetChecksMoved, sendSheetTicks, type SendingPage } from "../sheet-tick-sender.js";
import { emptyDeviceStores } from "../../test/device-store.js";
import { ELAINE, GRAHAM, signIn, workOf } from "../../test/floor-people.js";
import { LAYOUT, LECTERN, openSheetHall, TABLE } from "../../test/sheet-hall.js";

// ---------------------------------------------------------------------------
// The one sender of a setup sheet's waiting checks, whichever page asks: one
// page of the browser at a time, and never a check lost by a page that has no
// place to tell of it.
// ---------------------------------------------------------------------------

vi.mock("../idb-cache.js", async (importOriginal) =>
  (await import("../../test/device-store.js")).withDeviceStores(await importOriginal()));
vi.mock("../../api/client.js", () => ({ getAuthToken: vi.fn().mockResolvedValue(null) }));

const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();
const tick = (rowKey: string, checked = true, minutes = 5): Promise<QueuedProgressOp> =>
  enqueueProgress(LAYOUT, rowKey, checked, null, workOf(ELAINE), { tappedAt: ago(minutes) });

/** A page that says nothing of single checks, as the Day Board; what stays is listed. */
function quietPage(): { readonly page: SendingPage; readonly stayed: string[] } {
  const stayed: string[] = [];
  return { stayed, page: { untaggedEventId: null, stays: (op) => { stayed.push(op.rowKey); } } };
}

/** The browser's locks, with this sheet's in the hands of another tab until it is let go. */
function lockHeldByAnotherTab(): { readonly letGo: () => void; readonly asked: string[] } {
  const asked: string[] = [];
  let letGo: () => void = () => undefined;
  const held = new Promise<void>((free) => { letGo = free; });
  const request = async (name: string, { signal }: { readonly signal: AbortSignal }, run: () => Promise<void>): Promise<void> => {
    asked.push(name);
    await Promise.race([held, new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => { reject(new DOMException("Not given in time.", "AbortError")); });
    })]);
    await run();
  };
  vi.spyOn(navigator, "locks", "get").mockReturnValue(Object.assign({} as LockManager, { request, query: () => Promise.resolve({}) }));
  return { letGo: () => { letGo(); }, asked };
}

beforeEach(() => { signIn(ELAINE); });
afterEach(async () => {
  signIn(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await emptyDeviceStores();
});

describe("one page of the browser at a time", () => {
  it("asks and sends nothing while another tab sends the sheet's checks, and finds them gone after", async () => {
    const hall = openSheetHall();
    const other = lockHeldByAnotherTab();
    const op = await tick(TABLE);
    const sending = sendSheetTicks(LAYOUT, [op], quietPage().page);
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    expect(other.asked).toEqual([`venviewer:sheet-ticks:${LAYOUT}`]);
    expect(hall.requests).toEqual([]);

    // The other tab's landed, and it cleared the check from the device they share.
    await ackProgressIf(op);
    other.letGo();
    await expect(sending).resolves.toMatchObject({ rest: null });
    expect(hall.writes()).toEqual([]);
  });

  it("goes on without the lock when the tab that has it never lets it go", async () => {
    const hall = openSheetHall();
    lockHeldByAnotherTab();
    const op = await tick(TABLE);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const sending = sendSheetTicks(LAYOUT, [op], quietPage().page);
    await vi.advanceTimersByTimeAsync(SEND_HOLDS_SYNC_MS - 1);
    expect(hall.requests).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await expect(sending).resolves.toMatchObject({ moved: true, cleared: true });
    expect(hall.held(TABLE)).toMatchObject({ by: "Elaine" });
    expect(await listPendingProgress()).toEqual([]);
  });
});

describe("what the server holds now", () => {
  it("is asked of the server, not taken from what the browser kept of an earlier reading", async () => {
    const hall = openSheetHall();
    const server = globalThis.fetch;
    const reads: (RequestCache | undefined)[] = [];
    vi.stubGlobal("fetch", async (address: string, init?: RequestInit): Promise<Response> => {
      if (init?.method !== "PATCH") reads.push(init?.cache);
      return server(address, init);
    });
    await sendSheetTicks(LAYOUT, [await tick(TABLE)], quietPage().page);
    expect(hall.held(TABLE)).toMatchObject({ by: "Elaine" });
    expect(reads.length).toBeGreaterThan(0);
    expect(new Set(reads)).toEqual(new Set(["no-store"]));
  });
});

describe("a page that has no place to tell of a single check", () => {
  it("leaves in the queue what the server refuses for good, what a colleague's check has overtaken, and what is too old to go unasked", async () => {
    const hall = openSheetHall();
    hall.answer = (request) => (request.body["rowKey"] === "refused" ? new Response("{}", { status: 422 }) : undefined);
    hall.check("overtaken", "Graham", { at: ago(5) });
    const ops = [await tick("refused"), await tick("overtaken", false, 40), await tick("old", true, 26 * 60), await tick(LECTERN)];
    const { page, stayed } = quietPage();
    await sendSheetTicks(LAYOUT, ops, page);
    expect([...stayed].sort()).toEqual(["old", "overtaken", "refused"]);
    expect((await listPendingProgress()).map((op) => op.rowKey).sort()).toEqual(["old", "overtaken", "refused"]);
    // What can go went, behind none of them, and nothing of a colleague's was undone.
    expect(hall.held(LECTERN)).toMatchObject({ by: "Elaine" });
    expect(hall.held("overtaken")).toMatchObject({ by: "Graham" });
    expect(hall.writes().map((write) => write["rowKey"]).sort()).toEqual([LECTERN, "refused"]);
  });

  it("leaves a check whose event the layout serves no longer, and gives the next event none of it", async () => {
    const [dinner, lunch] = ["00000000-0000-4000-8000-0000000000e1", "00000000-0000-4000-8000-0000000000e2"];
    const hall = openSheetHall();
    hall.going = [lunch];
    const op = await enqueueProgress(LAYOUT, TABLE, true, dinner, workOf(ELAINE), { tappedAt: ago(5), countsOn: dinner });
    const why: WhyItStays[] = [];
    await sendSheetTicks(LAYOUT, [op], { untaggedEventId: null, stays: (_op, said) => { why.push(said); } });
    expect(why).toEqual([{ why: "event" }]);
    expect(hall.writes()).toEqual([]);
    expect(await listPendingProgress()).toHaveLength(1);
  });

  it("leaves every check of a layout that is gone", async () => {
    const hall = openSheetHall();
    hall.answer = () => new Response("{}", { status: 404 });
    const { page, stayed } = quietPage();
    await expect(sendSheetTicks(LAYOUT, [await tick(TABLE)], page)).resolves.toMatchObject({ moved: false, cleared: false });
    expect(stayed).toEqual([TABLE]);
    expect(await listPendingProgress()).toHaveLength(1);
  });
});

describe("a colleague's check that comes between the reading of the checks and the sending", () => {
  it("stays, and what waited here stays on the device: a clearing for its author to be asked, a check of another number to be judged again", async () => {
    const hall = openSheetHall();
    const cleared = ago(60);
    hall.check(TABLE, "Morag", { at: cleared, quantity: 1 });
    const ops = [
      await enqueueProgress(LAYOUT, TABLE, false, null, workOf(ELAINE), { tappedAt: ago(5), against: cleared }),
      await enqueueProgress(LAYOUT, LECTERN, true, null, workOf(ELAINE), { tappedAt: ago(5), quantity: 2 }),
    ];
    hall.answer = (request) => {
      if (request.method === "PATCH") hall.check(String(request.body["rowKey"]), "Graham", { quantity: 12 });
      return undefined;
    };
    const stayed: (readonly [string, WhyItStays])[] = [];
    await sendSheetTicks(LAYOUT, ops, { untaggedEventId: null, stays: (op, why) => { stayed.push([op.rowKey, why]); } });
    expect(stayed).toEqual([[TABLE, { why: "asked" }]]);
    expect([hall.held(TABLE), hall.held(LECTERN)]).toMatchObject([{ by: "Graham" }, { by: "Graham" }]);
    expect(await listPendingProgress()).toHaveLength(2);
  });
});

describe("a clearing of a row that somebody else has cleared meanwhile", () => {
  it("is still told to the server, which holds it against an earlier check that waits on another device", async () => {
    const hall = openSheetHall();
    const op = await enqueueProgress(LAYOUT, TABLE, false, null, workOf(ELAINE), { tappedAt: ago(5), against: ago(60) });
    await sendSheetTicks(LAYOUT, [op], quietPage().page);
    expect(hall.writes()).toMatchObject([{ rowKey: TABLE, checked: false, pressedAt: op.tappedAt }]);
    expect(await listPendingProgress()).toEqual([]);
  });
});

describe("a check that was given and taken back before either could be sent", () => {
  it("leaves nothing waiting on the device, and nothing for the server to keep", async () => {
    const hall = openSheetHall();
    await enqueueProgress(LAYOUT, TABLE, true, null, workOf(ELAINE), { tappedAt: ago(20), quantity: 1 });
    // The shared sheet has the row open, as the page last heard: the check was this device's alone.
    const back = await enqueueProgress(LAYOUT, TABLE, false, null, workOf(ELAINE), { tappedAt: ago(5) }, true);
    expect(back.undoes).toHaveLength(1);
    await sendSheetTicks(LAYOUT, [back], quietPage().page);
    expect(hall.writes()).toEqual([]);
    expect(await listPendingProgress()).toEqual([]);
  });
});

describe("one row whose words wait at two addresses of the same sheet", () => {
  const DINNER = "00000000-0000-4000-8000-0000000000e1";
  const LUNCH = "00000000-0000-4000-8000-0000000000e2";
  /** Somebody's word on the table, so many minutes ago, at the layout's own address (null) or at an event's. */
  const word = (
    checked: boolean, address: string | null, minutes: number,
    more: { readonly by?: typeof ELAINE; readonly countsOn?: string; readonly against?: string } = {},
  ): Promise<QueuedProgressOp> => enqueueProgress(LAYOUT, TABLE, checked, address, workOf(more.by ?? ELAINE), {
    tappedAt: ago(minutes),
    ...(more.countsOn === undefined ? {} : { countsOn: more.countsOn }),
    ...(more.against === undefined ? {} : { against: more.against }),
  });
  const waiting = async (): Promise<readonly (string | undefined)[]> => (await listPendingProgress()).map((op) => op.opId);

  it("keeps the newest on the device while the other address cannot be read", async () => {
    const hall = openSheetHall();
    hall.going = [DINNER];
    hall.check(TABLE, "Elaine", { event: DINNER, at: ago(5) });
    await word(false, null, 10);
    const newest = await word(true, DINNER, 5);
    hall.answer = (request) => (request.asked === null ? new Response("{}", { status: 503 }) : undefined);
    await sendSheetTicks(LAYOUT, [newest], quietPage().page);
    expect(await waiting()).toContain(newest.opId);
  });

  it("sends the later one where the earlier had already landed", async () => {
    const hall = openSheetHall();
    hall.going = [DINNER];
    const landed = ago(10);
    hall.check(TABLE, "Elaine", { event: DINNER, at: landed });
    const earlier = await word(true, DINNER, 10);
    const later = await word(false, null, 5, { against: landed });
    await sendSheetTicks(LAYOUT, [earlier, later], quietPage().page);
    expect(hall.held(TABLE, DINNER)).toBeUndefined();
    expect(await waiting()).toEqual([]);
  });

  it("leaves a colleague's earlier one on the device for the colleague", async () => {
    const hall = openSheetHall();
    hall.going = [DINNER];
    const theirs = await word(false, null, 10, { by: GRAHAM });
    const own = await word(true, DINNER, 5);
    await sendSheetTicks(LAYOUT, [own], quietPage().page);
    expect(hall.held(TABLE, DINNER)).toMatchObject({ by: "Elaine" });
    expect(await waiting()).toEqual([theirs.opId]);
  });

  it("sends only the later of somebody's own two, and says nothing of the earlier", async () => {
    const hall = openSheetHall();
    hall.going = [DINNER];
    const earlier = await word(true, null, 10);
    const later = await word(false, DINNER, 5);
    const { page, stayed } = quietPage();
    await sendSheetTicks(LAYOUT, [earlier, later], page);
    expect(hall.writes().map((write) => write["checked"])).toEqual([false]);
    expect(stayed).toEqual([]);
    expect(await waiting()).toEqual([]);
  });

  it("leaves one that was for another event where it is, and tells whose it was why", async () => {
    const hall = openSheetHall();
    hall.going = [DINNER];
    const another = await word(false, LUNCH, 10, { countsOn: LUNCH });
    const own = await word(true, DINNER, 5, { countsOn: DINNER });
    const why: WhyItStays[] = [];
    await sendSheetTicks(LAYOUT, [own, another], { untaggedEventId: null, stays: (_op, said) => { why.push(said); } });
    expect(hall.held(TABLE, DINNER)).toMatchObject({ by: "Elaine" });
    expect(why).toEqual([{ why: "event" }]);
    expect(await waiting()).toEqual([another.opId]);
  });
});

describe("who hears that a sheet's checks have moved", () => {
  it("tells of the sheet once its checks have landed, and of nothing when none did", async () => {
    const hall = openSheetHall();
    const heard: string[] = [];
    const stop = onSheetChecksMoved((configId) => { heard.push(configId); });
    const op = await tick(TABLE);
    hall.down = true;
    await sendSheetTicks(LAYOUT, [op], quietPage().page);
    expect(heard).toEqual([]);
    hall.down = false;
    await sendSheetTicks(LAYOUT, [op], quietPage().page);
    expect(heard).toEqual([LAYOUT]);
    stop();
    await sendSheetTicks(LAYOUT, [await tick(LECTERN)], quietPage().page);
    expect(heard).toEqual([LAYOUT]);
  });
});
