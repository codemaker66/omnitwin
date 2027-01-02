import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HallkeeperPage } from "../HallkeeperPage.js";
import { __resetClockForTests } from "../../lib/clock-offset.js";
import { openCache } from "../../lib/idb-cache.js";
import { enqueueProgress, listPendingProgress, progressQueueKey, UNREAD_CHECKS_TIMEOUT_MS, type QueuedProgressOp } from "../../lib/progress-sync-queue.js";
import { emptyDeviceStores } from "../../test/device-store.js";
import { ELAINE, GRAHAM, signIn, workOf } from "../../test/floor-people.js";
import { LAYOUT, LECTERN, openSheetHall, TABLE, type SheetHall } from "../../test/sheet-hall.js";

// ---------------------------------------------------------------------------
// What a setup sheet's check says, and for how long it says it: of how many
// pieces, for which event, and against what a colleague did after it.
//
// The page goes through its real queue on a stand-in device, and the checks are
// kept as the API keeps them (test/sheet-hall.ts).
// ---------------------------------------------------------------------------

vi.mock("../../lib/idb-cache.js", async (importOriginal) =>
  (await import("../../test/device-store.js")).withDeviceStores(await importOriginal()));
vi.mock("../../api/client.js", () => ({ getAuthToken: vi.fn().mockResolvedValue(null) }));
vi.mock("../../components/hallkeeper/HallkeeperStatusBanner.js", () => ({ HallkeeperStatusBanner: () => null }));
vi.mock("../../components/hallkeeper/useHallkeeperContext.js", () => ({
  useHallkeeperContext: () => ({ status: "idle", context: null, error: null, retry: vi.fn() }),
}));

const MINUTE = 60_000;
const ago = (minutes: number): string => new Date(Date.now() - minutes * MINUTE).toISOString();

/** The sheet opened, for an event or with none. */
function openSheet(event: string | null = null): void {
  render(<MemoryRouter initialEntries={[`/hallkeeper/${LAYOUT}${event === null ? "" : `?eventId=${event}`}`]}>
    <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
  </MemoryRouter>);
}

const DINNER = "00000000-0000-4000-8000-0000000000e1";
const LUNCH = "00000000-0000-4000-8000-0000000000e2";

const table = (checked: boolean): Promise<HTMLElement> => screen.findByRole("checkbox", { name: /Round table/u, checked });
const lectern = (checked: boolean): Promise<HTMLElement> => screen.findByRole("checkbox", { name: /Lectern/u, checked });

/** Whether each row on the screen can be pressed. */
const rowsDisabled = (): readonly boolean[] => [...document.querySelectorAll<HTMLButtonElement>(".hkf-check-task")].map((row) => row.disabled);

/** The printed copy, as it would leave the printer now. */
function paper(): string {
  return document.querySelector(".hk-print-only")?.textContent ?? "";
}

/** What her line says of a check that another number, given since, kept from the sheet. */
const NOT_SENT = (stands: number): RegExp =>
  new RegExp(`was not sent, because the row was checked when it said ${String(stands)}, (yesterday )?at [0-9]{2}:[0-9]{2}, after the sheet it was made on was opened`, "u");

/** Long enough for anything already set in motion to reach the server. */
async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 40); }); });
}

async function connectionBack(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
  act(() => { window.dispatchEvent(new Event("online")); });
}

/** Graham's word on the table's row, which waited on a tablet of his own and arrives now. */
async function arrivesFromGraham(word: { readonly checked: boolean; readonly quantity?: number; readonly pressedAt: string }): Promise<void> {
  signIn(GRAHAM);
  await fetch(`/hallkeeper/${LAYOUT}/progress`, { method: "PATCH", body: JSON.stringify({ rowKey: TABLE, ...word }) });
  signIn(ELAINE);
}

beforeEach(() => { signIn(ELAINE); });

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  signIn(null);
  vi.unstubAllGlobals();
  window.localStorage.clear();
  __resetClockForTests();
  await emptyDeviceStores();
});

describe("a row whose number changed after it was checked", () => {
  it.each([[2, 12, "2 were set. Now 12."], [12, 2, "12 were set. Now 2."], [1, 3, "1 was set. Now 3."]])(
    "is open again at the new number, and is set at it by the next press (%i to %i)", async (was, now, words) => {
      const hall = openSheetHall();
      hall.pieces[TABLE] = now;
      hall.check(TABLE, "Graham", { quantity: was, at: ago(60) });
      hall.check(LECTERN, "Graham", { quantity: 1, at: ago(60) });
      openSheet();

      const row = await table(false);
      expect(row.textContent).toContain(words);
      // The other row reads the number it was checked at.
      expect((await lectern(true)).textContent).not.toMatch(/were set|was set/u);
      expect(paper()).toContain(words);
      expect(paper()).toContain("1 of 2 setup rows checked");

      fireEvent.click(row);
      await waitFor(() => { expect(hall.held(TABLE)).toMatchObject({ by: "Elaine", quantity: now }); });
      expect((await table(true)).textContent).not.toMatch(/were set|was set/u);
      expect(hall.writes()).toEqual([{ rowKey: TABLE, checked: true, quantity: now, pressedAt: expect.any(String) as string }]);
      await settle();
      expect(paper()).toContain("2 of 2 setup rows checked");
    });

  it("stands as before when its check carries no number", async () => {
    const hall = openSheetHall();
    hall.pieces[TABLE] = 12;
    hall.check(TABLE, "Graham", { at: ago(60) });
    openSheet();
    expect((await table(true)).textContent).not.toMatch(/were set|was set/u);
  });

  it("reads as it did before when the API does not say the numbers", async () => {
    const hall = openSheetHall();
    hall.older = true;
    hall.pieces[TABLE] = 12;
    hall.check(TABLE, "Graham", { quantity: 2, at: ago(60) });
    openSheet();
    expect((await table(true)).textContent).not.toMatch(/were set|was set/u);
    // A press takes the check off, and the next puts one on, as they did.
    fireEvent.click(await table(true));
    await waitFor(() => { expect(hall.held(TABLE)).toBeUndefined(); });
    await settle();
    fireEvent.click(await table(false));
    await waitFor(() => { expect(hall.held(TABLE)).toMatchObject({ by: "Elaine", quantity: null }); });
    expect(await table(true)).toBeDefined();
  });

  it("takes a check made with no connection at the number it was made at, and stays open at the new one", async () => {
    const hall = openSheetHall();
    hall.pieces[TABLE] = 12;
    await enqueueProgress(LAYOUT, TABLE, true, null, workOf(ELAINE), { tappedAt: ago(20), quantity: 2 });
    openSheet();
    await waitFor(() => { expect(hall.held(TABLE)).toMatchObject({ by: "Elaine", quantity: 2 }); });
    await settle();
    expect((await table(false)).textContent).toContain("2 were set. Now 12.");
    expect(await listPendingProgress()).toEqual([]);
  });

  it("does not draw a check that waits as one of the number the row reads now, when it was made at another", async () => {
    const hall = openSheetHall();
    hall.pieces[TABLE] = 12;
    // The sheet and its checks are read, and nothing she writes gets through.
    hall.answer = (request) => {
      if (request.method === "PATCH") throw new TypeError("Failed to fetch");
      return undefined;
    };
    await enqueueProgress(LAYOUT, TABLE, true, null, workOf(ELAINE), { tappedAt: ago(20), quantity: 2 });
    await enqueueProgress(LAYOUT, LECTERN, true, null, workOf(ELAINE), { tappedAt: ago(20), quantity: 1 });
    openSheet();
    // The lectern's, at the number it still reads, is drawn as she left it.
    expect(await lectern(true)).toBeDefined();
    await settle();
    expect(await table(false)).toBeDefined();
    expect(await listPendingProgress()).toHaveLength(2);
    expect(hall.held(TABLE)).toBeUndefined();
  });

  it("does not let an older check of another number take the place of a colleague's later one", async () => {
    const hall = openSheetHall();
    hall.pieces[TABLE] = 12;
    hall.check(TABLE, "Graham", { quantity: 12, at: ago(5) });
    await enqueueProgress(LAYOUT, TABLE, true, null, workOf(ELAINE), { tappedAt: ago(20), quantity: 2 });
    openSheet();
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    // Hers does not go without a word: she is told what stands, and when it was given.
    expect(await screen.findByText(NOT_SENT(12))).toBeDefined();
    await settle();
    expect(await table(true)).toBeDefined();
    expect(hall.writes()).toEqual([]);
    expect(hall.held(TABLE)).toMatchObject({ by: "Graham", quantity: 12 });
  });

  it("names to her a check at the new number that a colleague's press at the old one overtook, and reads the row as open", async () => {
    const hall = openSheetHall();
    hall.pieces[TABLE] = 12;
    // She set and checked twelve with no connection. Graham then pressed the
    // row on a sheet from before the plan changed, and his was there first.
    await enqueueProgress(LAYOUT, TABLE, true, null, workOf(ELAINE), { tappedAt: ago(30), quantity: 12, sheetReadAt: ago(45) });
    hall.check(TABLE, "Graham", { quantity: 2, at: ago(20) });
    openSheet();
    expect(await screen.findByText(NOT_SENT(2))).toBeDefined();
    expect((await table(false)).textContent).toContain("2 were set. Now 12.");
    expect(paper()).toContain("0 of 2 setup rows checked");
    expect(await listPendingProgress()).toEqual([]);
    expect(hall.writes()).toEqual([]);
    expect(hall.held(TABLE)).toMatchObject({ by: "Graham", quantity: 2 });

    // The row is hers to press again, at the number it reads.
    fireEvent.click(await table(false));
    await waitFor(() => { expect(hall.held(TABLE)).toMatchObject({ by: "Elaine", quantity: 12 }); });
    expect(await table(true)).toBeDefined();
  });

  it("does not take such a check off a tablet that somebody else has signed in on, and says what becomes of it", async () => {
    const hall = openSheetHall();
    hall.pieces[TABLE] = 12;
    await enqueueProgress(LAYOUT, TABLE, true, null, workOf(ELAINE), { tappedAt: ago(30), quantity: 12, sheetReadAt: ago(45) });
    hall.check(TABLE, "Graham", { quantity: 2, at: ago(20) });
    signIn(GRAHAM);
    openSheet();
    const line = await screen.findByRole("group", { name: "“Round table” checked by Elaine waits on this device" });
    await waitFor(() => {
      expect(line.textContent).toMatch(/It is not sent, because the row was checked when it said 2, (yesterday )?at [0-9]{2}:[0-9]{2}, after the sheet it was made on was opened\./u);
    });
    expect(line.textContent).not.toMatch(/It is sent|check it yourself/u);
    await connectionBack();
    await settle();
    expect(await listPendingProgress()).toHaveLength(1);
    expect(hall.writes()).toEqual([]);
  });

  it("names each of two checks on one row that were overtaken, one after the other", async () => {
    const hall = openSheetHall();
    hall.pieces[TABLE] = 12;
    await enqueueProgress(LAYOUT, TABLE, true, null, workOf(ELAINE), { tappedAt: ago(30), quantity: 12, sheetReadAt: ago(45) });
    hall.check(TABLE, "Graham", { quantity: 2, at: ago(20) });
    openSheet();
    expect(await screen.findAllByText(NOT_SENT(2))).toHaveLength(1);
    // Another of hers comes from a page that kept it before it had heard of his.
    await enqueueProgress(LAYOUT, TABLE, true, null, workOf(ELAINE), { tappedAt: ago(25), quantity: 12, sheetReadAt: ago(45) });
    await connectionBack();
    await waitFor(() => { expect(screen.getAllByText(NOT_SENT(2))).toHaveLength(2); });
    expect(await listPendingProgress()).toEqual([]);
    expect(hall.writes()).toEqual([]);
  });

  it("sets the row by the later of two checks that waited, though a colleague's older one, of another number, arrived first", async () => {
    const hall = openSheetHall();
    hall.pieces[TABLE] = 12;
    await arrivesFromGraham({ checked: true, quantity: 2, pressedAt: ago(60) });
    expect(hall.held(TABLE)).toMatchObject({ by: "Graham", quantity: 2 });
    const pressedAt = ago(30);
    await enqueueProgress(LAYOUT, TABLE, true, null, workOf(ELAINE), { tappedAt: pressedAt, quantity: 12, sheetReadAt: ago(45) });
    openSheet();
    await waitFor(() => { expect(hall.held(TABLE)).toEqual({ by: "Elaine", quantity: 12, at: pressedAt }); });
    await settle();
    expect((await table(true)).textContent).not.toMatch(/were set|was set/u);
    expect(paper()).toContain("1 of 2 setup rows checked");
    expect(await listPendingProgress()).toEqual([]);
  });

  it("keeps the new number for a press that waits for the connection, and sends it", async () => {
    const hall = openSheetHall();
    hall.pieces[TABLE] = 12;
    hall.check(TABLE, "Graham", { quantity: 2, at: ago(60) });
    openSheet();
    const row = await table(false);
    hall.down = true;
    fireEvent.click(row);
    await waitFor(async () => { expect(await listPendingProgress()).toMatchObject([{ rowKey: TABLE, desiredChecked: true, quantity: 12 }]); });
    await settle();
    expect(await table(true)).toBeDefined();
    hall.down = false;
    await connectionBack();
    await waitFor(() => { expect(hall.held(TABLE)).toMatchObject({ by: "Elaine", quantity: 12 }); });
    await settle();
    expect(await table(true)).toBeDefined();
    expect(await listPendingProgress()).toEqual([]);
  });
});

describe("a sheet opened before the plan changed, on whose row a colleague checked the new number", () => {
  const SINCE = /Checked when it said 12, at [0-9]{2}:[0-9]{2}, after this sheet was opened\. Open the sheet again to see which number counts now\./u;

  /** Elaine's sheet, opened at two. The plan goes to twelve, and Graham sets
   *  and checks them from a sheet of his own. */
  async function openedAtTwo(): Promise<SheetHall> {
    const hall = openSheetHall();
    hall.pieces[TABLE] = 2;
    openSheet();
    expect((await table(false)).textContent).not.toMatch(/were set|Checked at/u);
    await settle();
    hall.pieces[TABLE] = 12;
    hall.check(TABLE, "Graham", { quantity: 12 });
    await settle();
    return hall;
  }

  it("does not say the older number is the one that counts, and lets no press on the row go until the sheet has been read again", async () => {
    const hall = await openedAtTwo();
    await connectionBack();
    await waitFor(async () => { expect((await table(false)).textContent).toMatch(SINCE); });
    const row = await table(false);
    expect(row.textContent).not.toMatch(/were set|Now 2/u);
    expect(paper()).toMatch(SINCE);
    expect(paper()).not.toMatch(/were set|Now 2/u);

    fireEvent.click(row);
    const said = await screen.findByText(/^“Round table” was not changed\./u);
    expect(said.textContent).toMatch(SINCE);
    expect(said.getAttribute("role")).toBe("alert");
    await settle();
    expect(await table(false)).toBeDefined();
    expect(await listPendingProgress()).toEqual([]);
    expect(hall.writes()).toEqual([]);
    expect(hall.held(TABLE)).toMatchObject({ by: "Graham", quantity: 12 });
    // Another row of the same sheet is pressed as ever.
    fireEvent.click(await lectern(false));
    await waitFor(() => { expect(hall.held(LECTERN)).toMatchObject({ by: "Elaine", quantity: 1 }); });

    // Read again, the sheet has the new number, and the row is set.
    cleanup();
    openSheet();
    expect((await table(true)).textContent).not.toMatch(/were set|Checked at/u);
  });

  it("opens the sheet again by a press beside the sentence, there and where a press on the row was held", async () => {
    const hall = await openedAtTwo();
    await connectionBack();
    const line = (await screen.findByRole("button", { name: "Open the sheet again" })).closest(".hk-notice");
    expect(line?.textContent).toMatch(/^“Round table” was checked when it said 12, at [0-9]{2}:[0-9]{2}, after this sheet was opened\. Open the sheet again to see which number counts now\. Open the sheet again$/u);
    // Paper has the sentence, and no press.
    expect(paper()).toMatch(SINCE);
    expect([...document.querySelectorAll(".hk-print-only button")].map((button) => button.textContent)).not.toContain("Open the sheet again");

    fireEvent.click(await table(false));
    const held = await screen.findByText(/^“Round table” was not changed\./u);
    // Said once, with the one press beside it.
    fireEvent.click(within(held).getByRole("button", { name: "Open the sheet again" }));
    expect((await table(true)).textContent).toMatch(/×12$/u);
    await settle();
    expect(screen.queryByText(/after this sheet was opened/u)).toBeNull();
    expect(screen.queryByRole("button", { name: "Open the sheet again" })).toBeNull();
    expect(hall.writes()).toEqual([]);
  });

  it("keeps the sheet in hand while it is opened again, and when that does not get through", async () => {
    const hall = await openedAtTwo();
    hall.check(LECTERN, "Graham", { quantity: 3 });
    await connectionBack();
    expect((await screen.findByRole("button", { name: "Open the sheet again" })).closest(".hk-notice")?.textContent).toMatch(
      /^2 rows were checked at another number after this sheet was opened\. Each is marked on its row\. Open the sheet again to see which numbers count now\./u);
    hall.down = true;
    fireEvent.click(screen.getByRole("button", { name: "Open the sheet again" }));
    // On its way: the sheet stands, and the press says what it does.
    expect(screen.getByRole("button", { name: "Opening the sheet again…" }).getAttribute("aria-busy")).toBe("true");
    expect((await table(false)).textContent).toMatch(SINCE);
    expect((await screen.findByText("The sheet could not be opened again, so this is still the one from before. Try again in a moment.")).getAttribute("role")).toBe("alert");
    expect((await table(false)).textContent).toMatch(SINCE);

    hall.down = false;
    fireEvent.click(screen.getByRole("button", { name: "Open the sheet again" }));
    expect(screen.queryByText(/could not be opened again/u)).toBeNull();
    expect((await table(true)).textContent).toMatch(/×12$/u);
  });

  it("does not send a check that waited on such a sheet: his stays, and hers is named to her", async () => {
    const hall = await openedAtTwo();
    // Her sheet has not heard of his check when the connection goes.
    hall.down = true;
    fireEvent.click(await table(false));
    await waitFor(async () => { expect(await listPendingProgress()).toMatchObject([{ rowKey: TABLE, desiredChecked: true, quantity: 2 }]); });
    await settle();
    hall.down = false;
    await connectionBack();

    expect(await screen.findByText(/was not sent, because the row was checked when it said 12, at [0-9]{2}:[0-9]{2}, after the sheet it was made on was opened/u)).toBeDefined();
    await waitFor(async () => { expect((await table(false)).textContent).toMatch(SINCE); });
    expect(await listPendingProgress()).toEqual([]);
    expect(hall.writes()).toEqual([]);
    expect(hall.held(TABLE)).toMatchObject({ by: "Graham", quantity: 12 });
  });

  it("says beside a clearing she is asked about why it does not go from such a sheet, and keeps it", async () => {
    const hall = openSheetHall();
    hall.pieces[TABLE] = 2;
    hall.check(TABLE, "Morag", { quantity: 2, at: ago(60) });
    openSheet();
    const row = await table(true);
    hall.down = true;
    fireEvent.click(row);
    await waitFor(async () => { expect(await listPendingProgress()).toMatchObject([{ rowKey: TABLE, desiredChecked: false }]); });
    await settle();
    // So soon after it that two clocks cannot say which came first.
    hall.pieces[TABLE] = 12;
    hall.check(TABLE, "Graham", { quantity: 12 });
    hall.down = false;
    await connectionBack();

    fireEvent.click(await screen.findByRole("button", { name: /^Clear it now/u }));
    const said = await screen.findByText(/^“Round table” was not changed\./u);
    expect(said.textContent).toMatch(SINCE);
    await settle();
    expect(await listPendingProgress()).toHaveLength(1);
    expect(hall.writes()).toEqual([]);
    expect(hall.held(TABLE)).toMatchObject({ by: "Graham", quantity: 12 });
  });
});

describe("the printed copy while a change made here is not on the shared sheet yet", () => {
  /** The table's row as it is printed: whether its box is ticked, and what it says. */
  function printedTable(): { readonly ticked: boolean; readonly words: string } {
    const row = document.querySelector(`.hk-print-only [data-row-key="${TABLE}"]`);
    return { ticked: row?.getAttribute("aria-checked") === "true", words: row?.textContent ?? "" };
  }

  it("counts what is shared, and says beside it what is checked here and waits, until that is shared too", async () => {
    const hall = openSheetHall();
    hall.check(LECTERN, "Graham", { quantity: 1, at: ago(60) });
    openSheet();
    const row = await table(false);
    expect(paper()).toContain("1 of 2 setup rows checked");
    hall.down = true;
    fireEvent.click(row);
    await screen.findByRole("status", { name: /1 offline edit pending sync/u });
    // The screen shows it as checked; the paper does not say that the room has it.
    expect(await table(true)).toBeDefined();
    expect(printedTable().ticked).toBe(false);
    expect(printedTable().words).toContain("Checked here, not yet shared.");
    expect(paper()).toContain("1 of 2 setup rows checked; 1 more checked here, not yet shared");

    hall.down = false;
    await connectionBack();
    await waitFor(() => { expect(paper()).toContain("2 of 2 setup rows checked"); });
    expect(printedTable().ticked).toBe(true);
    expect(paper()).not.toContain("not yet shared");
  });

  it("says so of a check that is on its way, and counts it as soon as the server has it", async () => {
    const hall = openSheetHall();
    openSheet();
    const row = await table(false);
    let answered: () => void = () => undefined;
    const held = new Promise<undefined>((resolve) => { answered = () => { resolve(undefined); }; });
    hall.answer = (request) => (request.method === "PATCH" ? held : undefined);
    fireEvent.click(row);
    await waitFor(() => { expect(hall.writes()).toHaveLength(1); });
    expect(paper()).toContain("0 of 2 setup rows checked; 1 more checked here, not yet shared");
    expect(printedTable()).toMatchObject({ ticked: false });

    const asked = hall.requests.length;
    await act(async () => { answered(); await held; });
    await waitFor(() => { expect(paper()).toContain("1 of 2 setup rows checked"); });
    expect(printedTable().ticked).toBe(true);
    expect(paper()).not.toContain("not yet shared");
    // Its own answer said so: the checks were not read again for it.
    expect(hall.requests).toHaveLength(asked);
  });

  it("keeps the shared check of a row cleared here, and says it is cleared here", async () => {
    const hall = openSheetHall();
    hall.check(TABLE, "Graham", { quantity: 1, at: ago(60) });
    openSheet();
    const row = await table(true);
    hall.down = true;
    fireEvent.click(row);
    await screen.findByRole("status", { name: /1 offline edit pending sync/u });
    expect(await table(false)).toBeDefined();
    expect(printedTable().ticked).toBe(true);
    expect(printedTable().words).toContain("Cleared here, not yet shared.");
    expect(paper()).toContain("1 of 2 setup rows checked; 1 cleared here, not yet shared");
  });

  it("does not call a check unshared that the server took while an older reading was on its way", async () => {
    const hall = openSheetHall();
    openSheet();
    const row = await table(false);
    await settle();
    let answered: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { answered = resolve; });
    // As the checks stood when they were asked for: with none.
    hall.answer = (request) => (request.method === "GET" ? held.then(() => new Response(JSON.stringify({
      data: { configId: LAYOUT, eventId: null, linkedEvents: 0, checked: {}, quantities: {} },
    }))) : undefined);
    const asked = hall.requests.length;
    await connectionBack();
    await waitFor(() => { expect(hall.requests.length).toBeGreaterThan(asked); });
    fireEvent.click(row);
    await waitFor(() => { expect(hall.held(TABLE)).toMatchObject({ by: "Elaine" }); });
    await settle();
    await act(async () => { answered(); await held; });
    await settle();
    expect(await table(true)).toBeDefined();
    expect(paper()).toContain("1 of 2 setup rows checked");
    expect(paper()).not.toContain("not yet shared");
  });
});

describe("a sheet whose shared checks have not been read yet", () => {
  const READING = "Reading the shared checks…";
  const NOT_READ = /^Shared checks could not be loaded\. The layout is available; reload before changing checks\./u;
  const rowNow = (): HTMLElement => screen.getByRole("button", { name: /^Round table/u });

  /** Holds each read of the checks until it is let go; the server then answers it as the checks stand. */
  function holdReads(hall: SheetHall): () => Promise<void> {
    let letGo = (): void => undefined;
    const held = new Promise<undefined>((resolve) => { letGo = () => { resolve(undefined); }; });
    hall.answer = (request) => (request.method === "GET" ? held : undefined);
    return () => act(async () => { hall.answer = null; letGo(); await held; });
  }

  const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it("stands at once with its room, its words and its paper, and no row is pressed or called unchecked before they are", async () => {
    const hall = openSheetHall();
    hall.check(TABLE, "Graham", { quantity: 1, at: ago(60) });
    const letGo = holdReads(hall);
    openSheet();

    await screen.findByText("First dinner", { exact: true, selector: "p" });
    expect(screen.getByText(READING).closest("[role='status']")?.querySelector("[data-activity-indicator]")).not.toBeNull();
    expect(screen.queryByText("Loading sheet…")).toBeNull();
    expect(screen.getByRole("button", { name: "Print" })).toHaveProperty("disabled", false);
    expect(paper()).toContain("Round table");
    expect(paper()).toContain("Shared checks not read yet");
    expect(paper()).not.toContain("setup rows checked");
    // A row says what it is and nothing of how it stands: Graham's check is not known here yet. "Remaining" is the list's own filter.
    expect(screen.queryAllByRole("checkbox")).toEqual([screen.getByRole("checkbox", { name: "Remaining" })]);
    expect(rowNow()).toHaveProperty("disabled", true);
    fireEvent.click(rowNow());

    await letGo();
    expect(await table(true)).toHaveProperty("disabled", false);
    expect(await lectern(false)).toHaveProperty("disabled", false);
    expect(screen.queryByText(READING)).toBeNull();
    expect(paper()).toContain("1 of 2 setup rows checked");
    await settle();
    expect(hall.writes()).toEqual([]);
  });

  it("says after fifteen seconds that they have not come, and reads them again when asked", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const hall = openSheetHall();
    hall.check(TABLE, "Graham", { quantity: 1, at: ago(60) });
    hall.answer = (request) => (request.method === "GET" ? new Promise<undefined>(() => undefined) : undefined);
    openSheet();
    await screen.findByText(READING);
    await pass(UNREAD_CHECKS_TIMEOUT_MS - 3_000);
    expect(screen.getByText(READING)).toBeDefined();
    await pass(4_000);
    const said = screen.getByText(NOT_READ);
    expect(said.getAttribute("role")).toBe("alert");
    expect(screen.queryByText(READING)).toBeNull();
    expect(paper()).toContain("Shared checks unavailable");

    // Asked again, and no answer to that either.
    fireEvent.click(within(said).getByRole("button", { name: "Reload checks" }));
    expect(within(said).getByRole("button", { name: "Reloading checks…" })).toHaveProperty("disabled", true);
    await pass(UNREAD_CHECKS_TIMEOUT_MS + 1_000);
    expect(said.textContent).toContain("Shared checks still could not be loaded.");

    hall.answer = null;
    fireEvent.click(within(said).getByRole("button", { name: "Reload checks" }));
    expect(await table(true)).toHaveProperty("disabled", false);
    expect(screen.queryByText(/could not be loaded/u)).toBeNull();
    expect(screen.getByText("First dinner", { exact: true, selector: "p" })).toBeDefined();
  });

  it("takes an answer that comes after all, once it was given up", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const hall = openSheetHall();
    hall.check(TABLE, "Graham", { quantity: 1, at: ago(60) });
    const letGo = holdReads(hall);
    openSheet();
    await screen.findByText(READING);
    await pass(UNREAD_CHECKS_TIMEOUT_MS + 1_000);
    expect(screen.getByText(NOT_READ)).toBeDefined();
    await letGo();
    expect(await table(true)).toHaveProperty("disabled", false);
    expect(screen.queryByText(/could not be loaded/u)).toBeNull();
  });

  it("does not put a late answer over the checks that were asked for again since", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const hall = openSheetHall();
    let answerLate = (_answer: Response): void => undefined;
    const late = new Promise<Response>((resolve) => { answerLate = resolve; });
    hall.answer = (request) => (request.method === "GET" ? late : undefined);
    openSheet();
    await screen.findByText(READING);
    await pass(UNREAD_CHECKS_TIMEOUT_MS + 1_000);
    hall.answer = null;
    hall.check(TABLE, "Graham", { quantity: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Reload checks" }));
    expect(await table(true)).toBeDefined();
    // As the sheet stood when it was first asked for, before Graham's check.
    await act(async () => {
      answerLate(new Response(JSON.stringify({ data: { configId: LAYOUT, eventId: null, linkedEvents: 0, checked: {}, quantities: {} } })));
      await late;
    });
    await pass(100);
    expect(await table(true)).toBeDefined();
    expect(paper()).toContain("1 of 2 setup rows checked");
  });

  it.each([401, 503])("offers to read them again when the server refuses them (%i), and presses nothing meanwhile", async (status) => {
    const hall = openSheetHall();
    hall.answer = (request) => (request.method === "GET" ? new Response(null, { status }) : undefined);
    openSheet();
    expect((await screen.findByText(NOT_READ)).getAttribute("role")).toBe("alert");
    expect(screen.queryByText(READING)).toBeNull();
    expect(rowsDisabled()).toEqual([true, true]);
    expect(paper()).toContain("Shared checks unavailable");
    hall.answer = null;
    fireEvent.click(screen.getByRole("button", { name: "Reload checks" }));
    expect(await table(false)).toHaveProperty("disabled", false);
  });

  it("sends nothing for a check kept on the device that is pressed meanwhile, and says why", async () => {
    const hall = openSheetHall();
    const letGo = holdReads(hall);
    await openCache<QueuedProgressOp>({ dbName: "omnitwin-hallkeeper", storeName: "progress-queue" })
      .put(progressQueueKey(LAYOUT, TABLE, null), { configId: LAYOUT, eventId: null, rowKey: TABLE, desiredChecked: true, queuedAt: ago(20) });
    openSheet();
    await screen.findByText(READING);
    const line = await screen.findByRole("group", { name: /waits on this device$/u });
    fireEvent.click(within(line).getByRole("button", { name: /^Send it under my name/u }));
    expect(await screen.findByText("The shared checks are still being read, so nothing was changed. Press this again in a moment.")).toBeDefined();
    await settle();
    expect(hall.writes()).toEqual([]);

    await letGo();
    await table(false);
    fireEvent.click(within(line).getByRole("button", { name: /^Send it under my name/u }));
    await waitFor(() => { expect(hall.held(TABLE)).toMatchObject({ by: "Elaine" }); });
  });
});

describe("a check that waited while a colleague cleared the row", () => {
  const LINE = "Your check on “Round table” waits on this device";
  /** Elaine checked the table with no connection; Graham has cleared it since. */
  async function checkedThenCleared(by: string | null = "Graham"): Promise<ReturnType<typeof openSheetHall>> {
    const hall = openSheetHall();
    hall.clear(TABLE, by, { at: ago(10) });
    await enqueueProgress(LAYOUT, TABLE, true, null, workOf(ELAINE), { tappedAt: ago(20), quantity: 1 });
    openSheet();
    return hall;
  }

  it("is not put over his word: the row stays clear, and says who cleared it and when", async () => {
    const hall = await checkedThenCleared();
    const line = await screen.findByRole("group", { name: LINE });
    expect(line.textContent).toMatch(/^Graham cleared “Round table” (yesterday )?at [0-9]{2}:[0-9]{2}, after you checked it here (yesterday )?at [0-9]{2}:[0-9]{2}, so your check is not on the sheet\. Check it again if it is set now, or leave it cleared\./u);
    expect((await table(false)).textContent).toMatch(/Graham cleared this row .*, after you checked it here .*\. Tap the row if it is set now\./u);
    await settle();
    expect(hall.held(TABLE)).toBeUndefined();
    expect(paper()).toContain("0 of 2 setup rows checked");
    // It waits for her word, and not for a connection.
    expect(screen.queryByRole("status", { name: /pending sync/u })).toBeNull();
    expect(await listPendingProgress()).toHaveLength(1);
  });

  it.each([["the line’s button", false], ["the row itself", true]])("goes on the sheet when she checks it again, by %s, as a press made now", async (_way, byRow) => {
    const hall = await checkedThenCleared();
    const line = await screen.findByRole("group", { name: LINE });
    fireEvent.click(byRow ? await table(false) : within(line).getByRole("button", { name: /^Check it again/u }));
    await waitFor(() => { expect(hall.held(TABLE)).toMatchObject({ by: "Elaine", quantity: 1 }); });
    expect(await table(true)).toBeDefined();
    await waitFor(() => { expect(screen.queryByRole("group", { name: LINE })).toBeNull(); });
    expect(hall.writes().at(-1)).toEqual({ rowKey: TABLE, checked: true, quantity: 1, pressedAt: expect.any(String) as string });
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
  });

  it("goes from the device when she leaves it cleared, and nothing is sent", async () => {
    const hall = await checkedThenCleared();
    const line = await screen.findByRole("group", { name: LINE });
    await settle();
    const sent = hall.writes().length;
    fireEvent.click(within(line).getByRole("button", { name: /^Leave it cleared/u }));
    expect(await screen.findByText("It stays cleared.")).toBeDefined();
    expect(await listPendingProgress()).toEqual([]);
    await connectionBack();
    await settle();
    expect(hall.writes()).toHaveLength(sent);
    expect(hall.held(TABLE)).toBeUndefined();
  });

  it("says a colleague where the account is gone, and says nothing once he has checked it again", async () => {
    const hall = await checkedThenCleared(null);
    const line = await screen.findByRole("group", { name: LINE });
    expect(line.textContent).toMatch(/^A colleague cleared /u);
    hall.check(TABLE, "Graham", { quantity: 1 });
    await connectionBack();
    await waitFor(() => { expect(screen.queryByRole("group", { name: LINE })).toBeNull(); });
    expect(await table(true)).toBeDefined();
    expect(hall.held(TABLE)).toMatchObject({ by: "Graham" });
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
  });

  it("goes by itself when it was pressed after the row was cleared, with the moment it was pressed", async () => {
    const hall = openSheetHall();
    hall.clear(TABLE, "Graham", { at: ago(30) });
    const pressedAt = ago(20);
    await enqueueProgress(LAYOUT, TABLE, true, null, workOf(ELAINE), { tappedAt: pressedAt, quantity: 1 });
    openSheet();
    await waitFor(() => { expect(hall.held(TABLE)).toMatchObject({ by: "Elaine" }); });
    expect(hall.writes()).toEqual([{ rowKey: TABLE, checked: true, quantity: 1, pressedAt }]);
    expect(await table(true)).toBeDefined();
  });

  it("gives way to her clearing when that was pressed after it, though it arrived before", async () => {
    const hall = openSheetHall();
    const his = ago(60);
    await arrivesFromGraham({ checked: true, quantity: 1, pressedAt: his });
    // Her sheet had shown it when the connection went.
    await enqueueProgress(LAYOUT, TABLE, false, null, workOf(ELAINE), { tappedAt: ago(30), against: his });
    openSheet();
    await waitFor(() => { expect(hall.held(TABLE)).toBeUndefined(); });
    await settle();
    expect(await table(false)).toBeDefined();
    expect(paper()).toContain("0 of 2 setup rows checked");
    // She is not told that it was too late.
    expect(screen.queryByText(/was not sent/u)).toBeNull();
    expect(await listPendingProgress()).toEqual([]);
  });

  it("goes as it did to an API that keeps no clearing", async () => {
    const hall = openSheetHall();
    hall.older = true;
    hall.clear(TABLE, "Graham", { at: ago(10) });
    await enqueueProgress(LAYOUT, TABLE, true, null, workOf(ELAINE), { tappedAt: ago(20), quantity: 1 });
    openSheet();
    await waitFor(() => { expect(hall.held(TABLE)).toMatchObject({ by: "Elaine" }); });
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
  });

  it("tells several in one line, and settles them together", async () => {
    const hall = openSheetHall();
    hall.clear(TABLE, "Fiona", { at: ago(12) });
    hall.clear(LECTERN, "Graham", { at: ago(10) });
    await enqueueProgress(LAYOUT, TABLE, true, null, workOf(ELAINE), { tappedAt: ago(20), quantity: 1 });
    await enqueueProgress(LAYOUT, LECTERN, true, null, workOf(ELAINE), { tappedAt: ago(19), quantity: 1 });
    openSheet();
    const line = await screen.findByRole("group", { name: "Your 2 checks wait on this device" });
    expect(line.textContent).toMatch(/2 rows you checked here were cleared after it, the last by Graham /u);
    fireEvent.click(within(line).getByRole("button", { name: /^Check them again/u }));
    await waitFor(() => { expect([hall.held(TABLE)?.by, hall.held(LECTERN)?.by]).toEqual(["Elaine", "Elaine"]); });
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
  });
});

describe("a clearing made with no connection", () => {
  /** Elaine's sheet with the table open, or checked by Morag an hour ago, and then no connection. */
  async function sheetWithout(checked: boolean): Promise<{ readonly hall: SheetHall; readonly row: HTMLElement }> {
    const hall = openSheetHall();
    if (checked) hall.check(TABLE, "Morag", { quantity: 1, at: ago(60) });
    openSheet();
    const row = await table(checked);
    await settle();
    hall.down = true;
    return { hall, row };
  }

  /** She checks the row by mistake, and presses it again to put it back. */
  async function aSlipPutBack(): Promise<SheetHall> {
    const { hall, row } = await sheetWithout(false);
    fireEvent.click(row);
    fireEvent.click(await table(true));
    await table(false);
    await waitFor(async () => { expect(await listPendingProgress()).toMatchObject([{ desiredChecked: false }]); });
    await settle();
    return hall;
  }

  it.each([["is still open", false], ["has been checked by a colleague, which her sheet never showed", true]])("that takes back her own check, waiting here too, is settled with it and sends nothing where the row %s", async (_how, byGraham) => {
    const hall = await aSlipPutBack();
    // Nothing of hers is left to send, and the sheet does not say that something is.
    expect(screen.queryByRole("status", { name: /pending sync/u })).toBeNull();
    if (byGraham) hall.check(TABLE, "Graham", { quantity: 1, at: ago(10) });
    hall.down = false;
    await connectionBack();
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(await table(byGraham)).toBeDefined();
    expect(hall.writes()).toEqual([]);
    expect(hall.held(TABLE)?.by).toBe(byGraham ? "Graham" : undefined);
  });

  it("goes where the server had her own check after all, and its answer was lost", async () => {
    const hall = openSheetHall();
    openSheet();
    const row = await table(false);
    await settle();
    // The check gets there, and no answer comes back.
    hall.answer = ({ method, body }) => {
      if (method === "PATCH") hall.check(TABLE, "Elaine", { quantity: 1, at: String(body["pressedAt"]) });
      throw new TypeError("Failed to fetch");
    };
    fireEvent.click(row);
    await screen.findByRole("status", { name: /1 offline edit pending sync/u });
    fireEvent.click(await table(true));
    await table(false);
    await settle();
    hall.answer = null;
    await connectionBack();
    await waitFor(() => { expect(hall.held(TABLE)).toBeUndefined(); });
    expect(hall.writes().at(-1)).toMatchObject({ rowKey: TABLE, checked: false });
    expect(await table(false)).toBeDefined();
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
  });

  it("goes by itself where the check that waited here has been sent since, though the checks could not be read again after it", async () => {
    const { hall, row } = await sheetWithout(false);
    fireEvent.click(row);
    await waitFor(async () => { expect(await listPendingProgress()).toHaveLength(1); });
    await settle();
    hall.answer = (request) => {
      if (request.method === "GET" && hall.writes().length > 0) throw new TypeError("Failed to fetch");
      return undefined;
    };
    hall.down = false;
    await connectionBack();
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    hall.down = true;
    fireEvent.click(await table(true));
    await waitFor(async () => { expect(await listPendingProgress()).toMatchObject([{ desiredChecked: false }]); });
    await settle();
    hall.answer = null;
    hall.down = false;
    await connectionBack();
    await waitFor(() => { expect(hall.held(TABLE)).toBeUndefined(); });
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(screen.queryByRole("group", { name: /waits on this device$/u })).toBeNull();
  });

  it("goes by itself where the check on the sheet is the one it cleared", async () => {
    const { hall, row } = await sheetWithout(true);
    fireEvent.click(row);
    await screen.findByRole("status", { name: /1 offline edit pending sync/u });
    hall.down = false;
    await connectionBack();
    await waitFor(() => { expect(hall.held(TABLE)).toBeUndefined(); });
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
  });

  it("asks her where a colleague has checked the row since, at the new number, though she pressed after him", async () => {
    const { hall, row } = await sheetWithout(true);
    hall.pieces[TABLE] = 12;
    hall.check(TABLE, "Graham", { quantity: 12, at: ago(20) });
    fireEvent.click(row);
    await waitFor(async () => { expect(await listPendingProgress()).toHaveLength(1); });
    hall.down = false;
    await connectionBack();
    const line = await screen.findByRole("group", { name: "Your change, “Round table” cleared, waits on this device" });
    await waitFor(() => { expect(line.textContent).toMatch(/^You cleared the check on “Round table” .* The sheet has it checked .*\d\d:\d\d\. Clear it now if that is still right, or remove your change\./u); });
    await settle();
    expect(hall.writes()).toEqual([]);
    expect(hall.held(TABLE)).toMatchObject({ by: "Graham", quantity: 12 });
    expect(await listPendingProgress()).toHaveLength(1);
  });

  it.each([["waits after a refusal", false], ["is on its way, and finds his there", true]])("does not take a colleague's check with it, with a connection, when her own %s", async (_how, onItsWay) => {
    const hall = openSheetHall();
    openSheet();
    const row = await table(false);
    await settle();
    let letGo = (): void => undefined;
    const held = new Promise<undefined>((resolve) => { letGo = () => { resolve(undefined); }; });
    hall.answer = (request) => (request.method === "GET" ? undefined : onItsWay ? held : new Response(null, { status: 503 }));
    hall.check(TABLE, "Graham", { quantity: 1, at: ago(1) });
    fireEvent.click(row);
    if (!onItsWay) await screen.findByRole("status", { name: /1 offline edit pending sync/u });
    fireEvent.click(await table(true));
    await settle();
    await act(async () => { hall.answer = null; letGo(); await held; });
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    await settle();
    expect(hall.held(TABLE)).toMatchObject({ by: "Graham" });
    expect(await table(true)).toBeDefined();
    expect(hall.writes().map((write) => write["checked"])).toEqual([true]);
  });
});

describe("a press still on its way while a colleague changes the row", () => {
  /** Elaine presses the table's row, and her press is held on its way until it is let go. */
  async function pressOnItsWay(hall: SheetHall, from: boolean): Promise<() => Promise<void>> {
    openSheet();
    const row = await table(from);
    await settle();
    let letGo = (): void => undefined;
    const held = new Promise<undefined>((resolve) => { letGo = () => { resolve(undefined); }; });
    hall.answer = (request) => (request.method === "PATCH" ? held : undefined);
    fireEvent.click(row);
    await waitFor(() => { expect(hall.writes()).toHaveLength(1); });
    await settle();
    return () => act(async () => { hall.answer = null; letGo(); await held; });
  }

  it("does not put her check over his clearing made after it, and asks her", async () => {
    const hall = openSheetHall();
    const letGo = await pressOnItsWay(hall, false);
    hall.clear(TABLE, "Graham");
    await letGo();
    const line = await screen.findByRole("group", { name: "Your check on “Round table” waits on this device" });
    expect(line.textContent).toMatch(/^Graham cleared “Round table” /u);
    expect(await table(false)).toBeDefined();
    expect(hall.held(TABLE)).toBeUndefined();
    // Its line says what came of it, and nothing says that it was lost.
    expect(screen.queryByText(/could not be saved/u)).toBeNull();
    expect(await listPendingProgress()).toHaveLength(1);

    fireEvent.click(within(line).getByRole("button", { name: /^Check it again/u }));
    await waitFor(() => { expect(hall.held(TABLE)).toMatchObject({ by: "Elaine", quantity: 1 }); });
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
  });

  it("does not take off with her clearing the check he gave after it, and asks her", async () => {
    const hall = openSheetHall();
    hall.pieces[TABLE] = 2;
    hall.check(TABLE, "Morag", { quantity: 2, at: ago(60) });
    const letGo = await pressOnItsWay(hall, true);
    hall.pieces[TABLE] = 12;
    hall.check(TABLE, "Graham", { quantity: 12 });
    await letGo();
    const line = await screen.findByRole("group", { name: "Your change, “Round table” cleared, waits on this device" });
    await waitFor(() => { expect(line.textContent).toMatch(/^You cleared the check on “Round table” .*\d\d:\d\d.* The sheet has it checked .*\d\d:\d\d/u); });
    expect(hall.held(TABLE)).toMatchObject({ by: "Graham", quantity: 12 });
    expect(screen.queryByText(/could not be saved/u)).toBeNull();
    // It is not sent again until she says so.
    await connectionBack();
    await settle();
    expect(hall.writes()).toHaveLength(1);
    expect(await listPendingProgress()).toHaveLength(1);
  });

  it("does not say that her check stands where his, at another number, was given after it", async () => {
    const hall = openSheetHall();
    hall.pieces[TABLE] = 2;
    const letGo = await pressOnItsWay(hall, false);
    hall.check(TABLE, "Graham", { quantity: 12 });
    await letGo();
    expect(await screen.findByText(NOT_SENT(12))).toBeDefined();
    expect(await table(false)).toBeDefined();
    expect(hall.held(TABLE)).toMatchObject({ by: "Graham", quantity: 12 });
    expect(await listPendingProgress()).toEqual([]);
  });

  it("takes her word on what she was just told, though the tablet's clock has fallen behind", async () => {
    const hall = openSheetHall();
    const letGo = await pressOnItsWay(hall, false);
    hall.clockAhead = 2 * MINUTE;
    hall.clear(TABLE, "Graham");
    await letGo();
    fireEvent.click(await screen.findByRole("button", { name: /^Check it again/u }));
    await waitFor(() => { expect(hall.held(TABLE)).toMatchObject({ by: "Elaine" }); });
    // And so does the clearing of a check that she has seen.
    hall.check(TABLE, "Graham", { quantity: 1 });
    await connectionBack();
    await settle();
    fireEvent.click(await table(true));
    await waitFor(() => { expect(hall.held(TABLE)).toBeUndefined(); });
    expect(await table(false)).toBeDefined();
  });
});

describe("a tablet whose own clock is wrong, on a sheet opened from its own address", () => {
  it.each([["slow", 4], ["fast", -4]])("times a press by the server's clock, which the sheet it has read says (four minutes %s)", async (_which, minutes) => {
    const hall = openSheetHall();
    hall.clockAhead = minutes * MINUTE;
    openSheet();
    const row = await table(false);
    // Graham cleared the row a minute ago. She sets it now, with no connection.
    hall.clear(TABLE, "Graham", { at: ago(1 - minutes) });
    hall.down = true;
    fireEvent.click(row);
    await waitFor(async () => { expect(await listPendingProgress()).toHaveLength(1); });
    // Over a minute after that, he clears the lectern, which she had checked before it.
    fireEvent.click(await lectern(false));
    await waitFor(async () => { expect(await listPendingProgress()).toHaveLength(2); });
    hall.clear(LECTERN, "Graham", { at: ago(-1 - minutes) });
    hall.down = false;
    await connectionBack();

    await waitFor(() => { expect(hall.held(TABLE)).toMatchObject({ by: "Elaine" }); });
    const line = await screen.findByRole("group", { name: "Your check on “Lectern” waits on this device" });
    expect(line.textContent).toMatch(/^Graham cleared “Lectern” /u);
    expect(hall.held(LECTERN)).toBeUndefined();
    expect((await listPendingProgress()).map((op) => op.rowKey)).toEqual([LECTERN]);
  });

  it("asks the server for the sheet each time, though the browser kept the one of an hour ago for the way back to it", async () => {
    const hall = openSheetHall();
    const server = globalThis.fetch;
    const kept = new Map<string, Response>();
    vi.stubGlobal("fetch", async (address: string, init?: RequestInit): Promise<Response> => {
      const stored = init?.cache === "no-store" || init?.method === "PATCH" ? undefined : kept.get(address);
      if (stored !== undefined) return stored.clone();
      const answer = await server(address, init);
      kept.set(address, answer.clone());
      return answer;
    });
    hall.clockAhead = -60 * MINUTE;
    openSheet();
    await table(false);
    // Gone to another page and back again: the app is loaded anew, and has heard no clock yet.
    cleanup();
    __resetClockForTests();
    hall.clockAhead = 0;
    openSheet();
    const row = await table(false);
    hall.down = true;
    const before = Date.now();
    fireEvent.click(row);
    await waitFor(async () => { expect(await listPendingProgress()).toHaveLength(1); });
    const [op] = await listPendingProgress();
    expect(Math.abs(Date.parse(op?.tappedAt ?? "") - before)).toBeLessThan(MINUTE);
  });

  it("shows a colleague's check on the way back to the sheet, though the browser kept the checks of the first opening", async () => {
    const hall = openSheetHall();
    const server = globalThis.fetch;
    const kept = new Map<string, Response>();
    vi.stubGlobal("fetch", async (address: string, init?: RequestInit): Promise<Response> => {
      const stored = init?.cache === "no-store" || init?.method === "PATCH" ? undefined : kept.get(address);
      if (stored !== undefined) return stored.clone();
      const answer = await server(address, init);
      kept.set(address, answer.clone());
      return answer;
    });
    openSheet();
    await table(false);
    cleanup();
    hall.check(TABLE, "Graham");
    openSheet();
    await table(true);
  });
});

describe("a check that waited while its event left the layout", () => {
  const LINE = "Your change, “Round table” checked, waits on this device";
  /** Elaine checked the table for the dinner, with no connection; the layout serves only the lunch since. */
  async function checkedForTheDinner(tap: { readonly countsOn?: string } = { countsOn: DINNER }): Promise<ReturnType<typeof openSheetHall>> {
    const hall = openSheetHall();
    hall.going = [LUNCH];
    await enqueueProgress(LAYOUT, TABLE, true, DINNER, workOf(ELAINE), { tappedAt: ago(20), quantity: 1, ...tap });
    return hall;
  }

  it.each([["", { countsOn: DINNER }], [" (from before checks kept it)", {}]])("is not given to the next event, and says so%s", async (_from, tap) => {
    const hall = await checkedForTheDinner(tap);
    openSheet(DINNER);
    const line = await screen.findByRole("group", { name: LINE });
    expect(line.textContent).toMatch(/^You checked “Round table” (yesterday )?at [0-9]{2}:[0-9]{2} for an event that this sheet’s checks no longer count on, so it was not sent\. Check it now if that is right here too, or remove your change\./u);
    expect((await table(false)).textContent).toMatch(/You checked this .* for an event that this sheet’s checks no longer count on, so it was not sent\. Tap the row if that is right here too\./u);
    await settle();
    expect(hall.writes()).toEqual([]);
    expect(hall.held(TABLE, LUNCH)).toBeUndefined();
    expect(paper()).toContain("0 of 2 setup rows checked");
    expect(screen.queryByRole("status", { name: /pending sync/u })).toBeNull();
    expect(await listPendingProgress()).toHaveLength(1);
  });

  it("is not taken for the next event's own check on the same row", async () => {
    const hall = await checkedForTheDinner();
    hall.check(TABLE, "Graham", { event: LUNCH, at: ago(5) });
    openSheet(DINNER);
    const line = await screen.findByRole("group", { name: LINE });
    expect(line.textContent).toContain("The row reads the same here, so there is nothing to save.");
    expect(within(line).queryByRole("button", { name: /^Check it now/u })).toBeNull();
    expect(await table(true)).toBeDefined();
    await settle();
    expect(await listPendingProgress()).toHaveLength(1);
    expect(hall.held(TABLE, LUNCH)).toMatchObject({ by: "Graham" });
  });

  it("goes to the event the sheet shows now on her press, and no sooner", async () => {
    const hall = await checkedForTheDinner();
    openSheet(DINNER);
    fireEvent.click(within(await screen.findByRole("group", { name: LINE })).getByRole("button", { name: /^Check it now/u }));
    await waitFor(() => { expect(hall.held(TABLE, LUNCH)).toMatchObject({ by: "Elaine", quantity: 1 }); });
    expect(hall.writes()).toEqual([{ rowKey: TABLE, checked: true, quantity: 1, pressedAt: expect.any(String) as string, forEvent: LUNCH }]);
    expect(await table(true)).toBeDefined();
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
  });

  it("goes by itself once the layout serves its event again", async () => {
    const hall = await checkedForTheDinner();
    openSheet(DINNER);
    await screen.findByRole("group", { name: LINE });
    await settle();
    hall.going = [DINNER, LUNCH];
    await connectionBack();
    await waitFor(() => { expect(hall.held(TABLE, DINNER)).toMatchObject({ by: "Elaine" }); });
    expect(hall.held(TABLE, LUNCH)).toBeUndefined();
    expect(await table(true)).toBeDefined();
    await waitFor(() => { expect(screen.queryByRole("group", { name: LINE })).toBeNull(); });
  });

  it("is refused by the server when its event leaves between the reading and the sending", async () => {
    const hall = await checkedForTheDinner();
    hall.going = [DINNER, LUNCH];
    hall.answer = (request) => {
      if (request.method === "PATCH") hall.going = [LUNCH];
      return undefined;
    };
    openSheet(DINNER);
    await screen.findByRole("group", { name: LINE });
    expect(hall.held(TABLE, LUNCH)).toBeUndefined();
    expect(await table(false)).toBeDefined();
    expect(await listPendingProgress()).toHaveLength(1);
  });

  it("takes a press made now back when its event has just left, says so, and gives the next event none of it", async () => {
    const hall = openSheetHall();
    hall.going = [DINNER, LUNCH];
    openSheet(DINNER);
    const row = await table(false);
    hall.going = [LUNCH];
    fireEvent.click(row);
    expect(await screen.findByText("That change was not saved: it was for an event that this sheet’s checks no longer count on. Make it again if it is right here too.")).toBeDefined();
    expect(await screen.findByText(/Its checks now count on the only event going ahead/u)).toBeDefined();
    expect(await table(false)).toBeDefined();
    await settle();
    expect([hall.held(TABLE, DINNER), hall.held(TABLE, LUNCH)]).toEqual([undefined, undefined]);
    expect(await listPendingProgress()).toEqual([]);
  });

  it("goes where the server keeps its sheet's checks now when the sheet was opened with no event, as before", async () => {
    const hall = openSheetHall();
    hall.going = [LUNCH];
    await enqueueProgress(LAYOUT, TABLE, true, null, workOf(ELAINE), { tappedAt: ago(20), quantity: 1 });
    openSheet();
    await waitFor(() => { expect(hall.held(TABLE, LUNCH)).toMatchObject({ by: "Elaine" }); });
    expect(hall.writes()).toMatchObject([{ rowKey: TABLE, checked: true }]);
    expect(hall.writes()[0]).not.toHaveProperty("forEvent");
  });
});
