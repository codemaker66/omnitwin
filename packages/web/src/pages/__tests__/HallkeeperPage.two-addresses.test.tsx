import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HallkeeperPage } from "../HallkeeperPage.js";
import { enqueueProgress, listPendingProgress, SHARED_CHECKS_REFRESH_MS, type QueuedProgressOp } from "../../lib/progress-sync-queue.js";
import { rememberShownScope } from "../../lib/sheet-scope-memory.js";
import { emptyDeviceStores } from "../../test/device-store.js";
import { ELAINE, GRAHAM, signIn, workOf } from "../../test/floor-people.js";
import { LAYOUT, LECTERN, openSheetHall, TABLE, type SheetHall } from "../../test/sheet-hall.js";

// ---------------------------------------------------------------------------
// One layout's setup sheet has two addresses: its own, and the one for its
// event. With one event going ahead the server keeps both sheets' checks in one
// place; with two it does not, and only its answers say which.
//
// Both can be open in two tabs when the connection drops, so a row can wait on
// the tablet once at each address. The newest word on it is the one that counts.
// ---------------------------------------------------------------------------

vi.mock("../../lib/idb-cache.js", async (importOriginal) =>
  (await import("../../test/device-store.js")).withDeviceStores(await importOriginal()));
vi.mock("../../api/client.js", () => ({ getAuthToken: vi.fn().mockResolvedValue(null) }));
vi.mock("../../components/hallkeeper/HallkeeperStatusBanner.js", () => ({ HallkeeperStatusBanner: () => null }));
vi.mock("../../components/hallkeeper/useHallkeeperContext.js", () => ({
  useHallkeeperContext: () => ({ status: "idle", context: null, error: null, retry: vi.fn() }),
}));

const DINNER = "00000000-0000-4000-8000-0000000000e1";
const LUNCH = "00000000-0000-4000-8000-0000000000e2";
const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

function openSheet(event: string | null): void {
  render(<MemoryRouter initialEntries={[`/hallkeeper/${LAYOUT}${event === null ? "" : `?eventId=${event}`}`]}>
    <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
  </MemoryRouter>);
}

const table = (checked: boolean): Promise<HTMLElement> => screen.findByRole("checkbox", { name: /Round table/u, checked });

async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 40); }); });
}

/** Pressed on the table's row with no connection, on the sheet at one address, which may have shown a check given at `shown`. */
function pressed(address: string | null, checked: boolean, minutes: number, person = ELAINE, shown?: string): Promise<QueuedProgressOp> {
  return enqueueProgress(LAYOUT, TABLE, checked, address, workOf(person), {
    tappedAt: ago(minutes), ...(checked ? { quantity: 1 } : shown === undefined ? {} : { against: shown }), ...(address === null ? {} : { countsOn: address }),
  });
}

const emptied = (): Promise<void> => waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });

beforeEach(() => { signIn(ELAINE); });

afterEach(async () => {
  cleanup();
  signIn(null);
  vi.unstubAllGlobals();
  window.localStorage.clear();
  await emptyDeviceStores();
});

const ADDRESSES = [["the layout's own address", null], ["the event's", DINNER]] as const;

describe("a row said twice with no connection, once at each address of one place", () => {
  it.each(ADDRESSES)("stays clear when it was checked first and cleared after, the clearing at %s", async (_at, newer) => {
    const hall = openSheetHall();
    hall.going = [DINNER];
    await pressed(newer === null ? DINNER : null, true, 20);
    await pressed(newer, false, 10);
    openSheet(null);
    await emptied();
    await settle();
    expect(hall.held(TABLE, DINNER)).toBeUndefined();
    expect(await table(false)).toBeDefined();
    // The older word was never sent, before the newer or after it.
    expect(hall.writes().filter((write) => write["checked"] === true)).toEqual([]);
  });

  it.each(ADDRESSES)("stays checked when it was cleared first and checked after, the check at %s", async (_at, newer) => {
    const hall = openSheetHall();
    hall.going = [DINNER];
    hall.check(TABLE, "Graham", { event: DINNER, at: ago(60), quantity: 1 });
    await pressed(newer === null ? DINNER : null, false, 20);
    await pressed(newer, true, 10);
    openSheet(DINNER);
    await emptied();
    await settle();
    expect(hall.held(TABLE, DINNER)).toBeDefined();
    expect(await table(true)).toBeDefined();
    expect(hall.writes().filter((write) => write["checked"] === false)).toEqual([]);
  });

  it("waits, and nothing of it is lost, while the server does not say where one of the two is kept", async () => {
    const hall = openSheetHall();
    hall.going = [DINNER];
    const silent = { on: true };
    hall.answer = (request) => (silent.on && request.method === "GET" && request.asked === DINNER ? new Response("{}", { status: 503 }) : undefined);
    await pressed(null, true, 20);
    await pressed(DINNER, false, 10);
    openSheet(null);
    await table(true);
    await settle();
    expect(hall.writes()).toEqual([]);
    expect(await listPendingProgress()).toHaveLength(2);

    silent.on = false;
    act(() => { window.dispatchEvent(new Event("online")); });
    await emptied();
    expect(hall.held(TABLE, DINNER)).toBeUndefined();
    expect(await table(false)).toBeDefined();
  });
});

describe("a row said twice at two addresses that are two places", () => {
  it.each([[true, false], [false, true]])("keeps each where it was said (at the layout's own address, checked: %s; for the event: %s)", async (own, event) => {
    const hall = openSheetHall();
    hall.going = [DINNER, LUNCH];
    const at = ago(60);
    hall.check(TABLE, "Graham", { at, quantity: 1 });
    hall.check(TABLE, "Graham", { event: DINNER, at, quantity: 1 });
    await pressed(null, own, 20, ELAINE, at);
    await pressed(DINNER, event, 10, ELAINE, at);
    openSheet(null);
    await emptied();
    await settle();
    expect(hall.held(TABLE) !== undefined).toBe(own);
    expect(hall.held(TABLE, DINNER) !== undefined).toBe(event);
  });
});

describe("a row that waits at one address while it is pressed at the other, with a connection", () => {
  /** The event's sheet is open with the table checked, and an older press of the row waits at the layout's own address. */
  async function openWithAnOlderWord(older: boolean): Promise<SheetHall> {
    const hall = openSheetHall();
    hall.going = [DINNER];
    if (!older) hall.clear(TABLE, "Graham", { event: DINNER, at: ago(60) });
    else hall.check(TABLE, "Graham", { event: DINNER, at: ago(60), quantity: 1 });
    openSheet(DINNER);
    await table(older);
    await settle();
    await pressed(null, older, 20);
    return hall;
  }

  it("does not send the waiting check over a clearing on its way, nor after it", async () => {
    const hall = await openWithAnOlderWord(true);
    let answered: () => void = () => undefined;
    const held = new Promise<undefined>((resolve) => { answered = () => { resolve(undefined); }; });
    hall.answer = (request) => (request.method === "PATCH" ? held : undefined);
    fireEvent.click(await table(true));
    await waitFor(() => { expect(hall.writes()).toHaveLength(1); });
    // The page is shown again, and sends what waits on the tablet.
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect(hall.writes()).toEqual([{ rowKey: TABLE, checked: false, pressedAt: expect.any(String) as string, forEvent: DINNER }]);

    hall.answer = null;
    await act(async () => { answered(); await held; });
    await emptied();
    await settle();
    expect(hall.writes().filter((write) => write["checked"] === true)).toEqual([]);
    expect(hall.held(TABLE, DINNER)).toBeUndefined();
    expect(await table(false)).toBeDefined();
  });

  it("does not let the waiting clearing undo a check made after it", async () => {
    const hall = await openWithAnOlderWord(false);
    fireEvent.click(await table(false));
    await waitFor(() => { expect(hall.held(TABLE, DINNER)).toMatchObject({ by: "Elaine" }); });
    await emptied();
    act(() => { window.dispatchEvent(new Event("online")); });
    await settle();
    expect(hall.held(TABLE, DINNER)).toMatchObject({ by: "Elaine" });
    expect(await table(true)).toBeDefined();
  });

  it("sends nothing of hers over what a colleague said after it at the other address, and names it to her", async () => {
    const hall = openSheetHall();
    hall.going = [DINNER];
    // The tablet has shown the event's sheet too, to Graham.
    rememberShownScope(LAYOUT, DINNER, DINNER);
    await pressed(null, true, 20);
    await pressed(DINNER, false, 10, GRAHAM);
    openSheet(null);
    expect(await screen.findByText(
      "The check on “Round table” was not sent, because Graham changed it on this device first. It is not saved, and stays on this device until it is discarded.")).toBeDefined();
    expect(hall.writes()).toEqual([]);
    expect((await listPendingProgress()).map((op) => op.authorName)).toEqual(["Graham"]);
  });
});

/** An answer of the server's that is held until it is let through. */
interface Gate { open: () => void; shut: Promise<undefined> }

describe("a check this device sent just before its sheet was found to have moved", () => {
  const MOVED = /The events on this layout changed after/u;
  /** The sheet at the layout's own address, on a layout that serves two events, with its next reading held. */
  async function openWithAReadingOnItsWay(): Promise<{ readonly hall: SheetHall; readonly read: () => Promise<void> }> {
    const hall = openSheetHall();
    hall.going = [DINNER, LUNCH];
    openSheet(null);
    await table(false);
    await settle();
    let answered: () => void = () => undefined;
    const held = new Promise<undefined>((resolve) => { answered = () => { resolve(undefined); }; });
    const reads = hall.requests.length;
    hall.answer = (request) => (request.method === "GET" ? held : undefined);
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(hall.requests.length).toBeGreaterThan(reads); });
    return { hall, read: async () => { hall.answer = null; await act(async () => { answered(); await held; }); } };
  }

  it("is not shown among the checks of the event it moved to, when it was kept where the sheet counted before", async () => {
    const { hall, read } = await openWithAReadingOnItsWay();
    fireEvent.click(await table(false));
    await waitFor(() => { expect(hall.held(TABLE)).toMatchObject({ by: "Elaine" }); });
    await settle();
    hall.going = [LUNCH];
    await read();
    const said = await screen.findByText(MOVED);
    expect(said.textContent).toContain("Checks made here while it counted on no event stay with no event, and aren't shown here.");
    expect(said.textContent).not.toContain("still sending");
    expect(await table(false)).toBeDefined();
  });

  it("is not shown there either when it had waited here, and landed while the sheet was reading its checks", async () => {
    const everyMinute = vi.spyOn(window, "setInterval");
    const hall = openSheetHall();
    hall.going = [DINNER, LUNCH];
    openSheet(null);
    await table(false);
    await settle();
    const readAgain = everyMinute.mock.calls.filter(([, every]) => every === SHARED_CHECKS_REFRESH_MS).at(-1)?.[0] as () => void;
    everyMinute.mockRestore();
    await pressed(null, true, 20);
    await enqueueProgress(LAYOUT, LECTERN, true, null, workOf(ELAINE), { tappedAt: ago(20), quantity: 1 });
    const [tableSent, lecternSent, read] = [0, 0, 0].map(() => {
      const gate = { open: (): void => undefined, shut: Promise.resolve(undefined) };
      gate.shut = new Promise<undefined>((resolve) => { gate.open = () => { resolve(undefined); }; });
      return gate;
    }) as [Gate, Gate, Gate];
    const write = (rowKey: unknown): Promise<undefined> => (rowKey === TABLE ? tableSent.shut : lecternSent.shut);
    hall.answer = (request) => (request.method === "PATCH" ? write(request.body["rowKey"]) : undefined);
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(hall.writes()).toHaveLength(1); });
    await settle();

    // The minute's reading begins with both checks still waiting on the device.
    hall.answer = (request) => (request.method === "PATCH" ? write(request.body["rowKey"]) : read.shut);
    const asked = hall.requests.length;
    act(() => { readAgain(); });
    await waitFor(() => { expect(hall.requests.length).toBeGreaterThan(asked); });
    // The table's lands where the sheet counted; then an event is cancelled, and the reading is answered.
    await act(async () => { tableSent.open(); await tableSent.shut; });
    await waitFor(() => { expect(hall.writes()).toHaveLength(2); });
    expect(hall.held(TABLE)).toMatchObject({ by: "Elaine" });
    hall.going = [LUNCH];
    await act(async () => { read.open(); await read.shut; });
    expect((await screen.findByText(MOVED)).textContent).toContain("Changes this device was still sending count here.");
    expect(await table(false)).toBeDefined();
    expect(await screen.findByRole("checkbox", { name: /Lectern/u, checked: true })).toBeDefined();

    hall.answer = null;
    await act(async () => { lecternSent.open(); await lecternSent.shut; });
    await emptied();
    expect(hall.held(LECTERN, LUNCH)).toMatchObject({ by: "Elaine" });
    expect(await table(false)).toBeDefined();
  });

  it("is said to count there when it was kept where the sheet counts now", async () => {
    const hall = openSheetHall();
    hall.going = [DINNER, LUNCH];
    openSheet(null);
    await table(false);
    await settle();
    await pressed(null, true, 20);
    // One event is cancelled as the waiting check is sent, after the sheet was last read.
    hall.answer = (request) => {
      if (request.method === "PATCH") hall.going = [LUNCH];
      return undefined;
    };
    act(() => { window.dispatchEvent(new Event("online")); });
    const said = await screen.findByText(MOVED);
    expect(hall.held(TABLE, LUNCH)).toMatchObject({ by: "Elaine" });
    expect(await table(true)).toBeDefined();
    expect(await listPendingProgress()).toEqual([]);
    expect(said.textContent).toContain("Changes this device was still sending count here.");
  });
});
