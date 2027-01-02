import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHEET_LINE_REFUSALS } from "@omnitwin/types";
import { LOOKS_AGAIN_MS } from "../../components/hallkeeper/useLineWork.js";
import {
  EVENT, STILL_HERE, asksBeforeReload, changeButton, clearTheHall, field, inDoubt, inSight, lookElsewhere, lost, mark, openHall, openSheet, press, row, said, spoken, tap, typed, waits,
} from "../../test/changed-sheet.js";
import { ELAINE, signIn } from "../../test/floor-people.js";
import { LECTERN, TABLE } from "../../test/sheet-hall.js";

// ---------------------------------------------------------------------------
// What becomes of a press on a line of the approved sheet that nobody hears
// the end of, or that ends while the page is elsewhere: the page finds it out
// by itself, says no more than it knows, and writes over nobody's change. And
// the second tap of one finger, which is no press.
// ---------------------------------------------------------------------------

vi.mock("../../lib/idb-cache.js", async (importOriginal) =>
  (await import("../../test/device-store.js")).withDeviceStores(await importOriginal()));
vi.mock("../../components/hallkeeper/HallkeeperStatusBanner.js", () => ({ HallkeeperStatusBanner: () => null }));
// Asked by the page once the sheet is there, which no case here waits for: it would still be on its way when a short one is over.
vi.mock("../../components/hallkeeper/useSheetReviewStatus.js", () => ({ useSheetReviewStatus: () => null }));
vi.mock("../../components/hallkeeper/useHallkeeperContext.js", () => ({
  useHallkeeperContext: () => ({ status: "idle", context: null, error: null, retry: vi.fn() }),
}));

const later = (ms = 60): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, ms); }); });
const connectionBack = (): void => { act(() => { window.dispatchEvent(new Event("online")); }); };
const lookedAtAgain = (): void => { act(() => { document.dispatchEvent(new Event("visibilitychange")); }); };
const NOT_THERE = "No answer came back, and the sheet as it is now does not have your change.";

beforeEach(() => { signIn(ELAINE); });
afterEach(async () => { vi.useRealTimers(); await clearTheHall(); });

describe("a press that nobody heard the end of", () => {
  it.each([["the connection comes back", connectionBack], ["the page is looked at again", lookedAtAgain]])("is looked for on the sheet when %s, and the form closes where it is there", async (_when, happens) => {
    const hall = await inDoubt(true);
    happens();
    await waitFor(() => { expect(screen.queryByRole("form")).toBeNull(); });
    expect(row().textContent).toContain("Was 12. Changed by you");
    expect(spoken()).toBe("Round table: 13 now. The hallkeepers are asked to look.");
    const button = await changeButton();
    await waitFor(() => { expect(document.activeElement).toBe(button); });
    expect(hall.sent).toHaveLength(1);
  });

  it("is looked for once a minute, by one reading at a time, also once a sheet did not have it: the server can still be writing it", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const hall = openHall();
    openSheet();
    await vi.waitFor(() => { expect(document.querySelector("[data-change-row]")).not.toBeNull(); });
    await typed("13");
    hall.onPress = () => lost();
    hall.onRead = () => lost();
    press("Change to 13");
    await vi.waitFor(() => { expect(said()).toContain("nobody can tell from here whether the line was changed"); });
    const minute = async (): Promise<void> => { act(() => { vi.advanceTimersByTime(LOOKS_AGAIN_MS); }); await later(); };
    // The sheet cannot be read yet, so it is asked for again.
    let reads = hall.reads;
    await minute();
    expect(hall.reads).toBe(reads + 1);
    expect(said()).toContain("nobody can tell");
    // One that takes its time is not overtaken by another.
    let answer: () => void = () => undefined;
    hall.onRead = () => new Promise((resolve) => { answer = () => { resolve(new Response(JSON.stringify({ data: hall.sheet() }), { status: 200 })); }; });
    reads = hall.reads;
    await minute();
    connectionBack();
    lookedAtAgain();
    await later();
    expect(hall.reads).toBe(reads + 1);
    await act(async () => { answer(); await Promise.resolve(); });
    await vi.waitFor(() => { expect(said()).toContain(NOT_THERE); });
    // It says so once: what is read aloud is not touched by a look that finds nothing new.
    const alert = within(screen.getByRole("form")).getByRole("alert");
    const touched = vi.fn();
    const watch = new MutationObserver(touched);
    watch.observe(alert, { childList: true, characterData: true, subtree: true });
    hall.onRead = null;
    reads = hall.reads;
    await minute();
    await minute();
    expect(hall.reads).toBe(reads + 2);
    expect(said()).toContain(NOT_THERE);
    expect(touched).not.toHaveBeenCalled();
    watch.disconnect();
    expect(field().value).toBe("13");
    // The press was slow and not lost: the next look finds it, and nobody has to press again.
    const [sent] = hall.sent;
    hall.colleague(TABLE, 13, { by: "Elaine", mine: true, press: sent?.key ?? "" });
    await minute();
    await vi.waitFor(() => { expect(screen.queryByRole("form")).toBeNull(); });
    expect(row().textContent).toContain("Was 12. Changed by you");
    expect(hall.sent).toHaveLength(1);
    // Now it is known, and nothing is left to look for.
    reads = hall.reads;
    await minute();
    expect(hall.reads).toBe(reads);
  });

  it("is not told that the sheet does not have it by a reading that set out before it", async () => {
    const hall = await inDoubt(false);
    let answer: () => void = () => undefined;
    const old = JSON.stringify({ data: hall.sheet() });
    hall.onRead = () => new Promise((resolve) => { answer = () => { resolve(new Response(old, { status: 200 })); }; });
    connectionBack();
    await waitFor(() => { expect(hall.reads).toBeGreaterThan(1); });
    // Pressed again while the page reads: its answer is lost as well, and the page may not read a second time.
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("There is no connection, and this press was not sent"); });
    online.mockReturnValue(true);
    await act(async () => { answer(); await Promise.resolve(); });
    await later();
    expect(said()).toContain("so nobody can tell from here whether the line was changed the first time");
  });

  it("is not called somebody else's change by the mark above the sheet", async () => {
    const hall = openHall();
    hall.check = "by its lines";
    openSheet();
    await typed("13");
    hall.onPress = (_sent, own) => { own(); return lost(); };
    hall.onRead = () => lost();
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("nobody can tell from here whether the line was changed"); });
    connectionBack();
    await waitFor(() => { expect(mark()?.textContent).toContain("A line of this sheet was changed after it was opened. Read it again before you go on."); });
    expect(mark()?.textContent).not.toMatch(/somebody/iu);
    hall.onRead = null;
    connectionBack();
    await waitFor(() => { expect(row().textContent).toContain("Changed by you"); });
    await waitFor(() => { expect(mark()).toBeNull(); });
  });

  it("is not held back by the number on the page: the old one typed back is sent, and the server says what holds", async () => {
    const hall = await inDoubt(true);
    fireEvent.change(field(), { target: { value: "12" } });
    press("Change to 12");
    await waitFor(() => { expect(hall.sent).toHaveLength(2); });
    expect(hall.sent[1]?.body).toMatchObject({ quantity: 12, read: 0 });
    await waitFor(() => { expect(said()).toMatch(/It says 13 now\. This press changed nothing\. Press again if your change is still right\.$/u); });
    press("Change to 12");
    await waitFor(() => { expect(hall.made.map((change) => change.nowQuantity)).toEqual([13, 12]); });
  });

  it("is sent again and said from the sheet that came with the answer, where a colleague has changed the line since", async () => {
    const hall = await inDoubt(true);
    hall.colleague(TABLE, 14, { by: "Graham Hall" });
    press("Change to 13");
    await waitFor(() => { expect(inSight()).toContain("Round table. Your change to 13 was made. Graham Hall has changed it since: it says 14 now."); });
    expect(row().closest(".hkf-task")?.contains(screen.getByText(/Graham Hall has changed it since/u))).toBe(true);
    expect(row().textContent).toContain("×14");
    expect(spoken()).toBe("");
    expect(hall.made).toHaveLength(2);
    press("Close");
    expect(inSight()).toBeNull();
    expect(document.activeElement).toBe(await changeButton());
  });

  it("is said to be made only while the line still reads as it did then", async () => {
    const hall = openHall();
    hall.check = "by its lines";
    openSheet();
    await typed("13");
    press("Change to 13");
    await waitFor(() => { expect(spoken()).toBe("Round table: 13 now. The hallkeepers are asked to look."); });
    hall.colleague(TABLE, 14);
    connectionBack();
    await waitFor(() => { expect(mark()).not.toBeNull(); });
    press("Read the sheet again");
    await waitFor(() => { expect(row().textContent).toContain("Changed by Graham"); });
    expect(spoken()).toBe("");
  });

  it("does not take what was typed after it over a colleague's change that nobody has told of", async () => {
    const hall = await inDoubt(true);
    fireEvent.change(field(), { target: { value: "15" } });
    hall.colleague(TABLE, 14);
    connectionBack();
    // The news speaks of the press, and the form of the colleague's change.
    await waitFor(() => { expect(inSight()).toContain("Your change to 13 was made. Graham has changed it since: it says 14 now."); });
    await waitFor(() => { expect(said()).toMatch(/^Graham changed this line (?:yesterday )?at \d{2}:\d{2}, after you had read it\. It says 14 now\. Press only if your change is still right\.$/u); });
    expect(field().value).toBe("15");
    press("Change to 15");
    await waitFor(() => { expect(hall.made.map((change) => change.nowQuantity)).toEqual([13, 14, 15]); });
    expect(hall.sent.at(-1)?.body).toMatchObject({ read: 2 });
  });

  it.each([
    ["does not have this yet", 404, "NOT_FOUND", "The server could not take this press"],
    ["has it otherwise", 400, "VALIDATION_ERROR", "The server could not take this press"],
    ["was busy with another", 409, "RETRY", "The server did not take it this time"],
  ])("is no better known after a second press that a server %s turned away", async (_what, status, code, why) => {
    const hall = await inDoubt(true);
    hall.onPress = () => hall.refuse(status, code, "Nothing was changed.");
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain(`${why}, so nobody can tell from here whether the line was changed the first time.`); });
    expect(said()).not.toMatch(/nothing was changed/iu);
    // It is still looked for.
    connectionBack();
    await waitFor(() => { expect(row().textContent).toContain("Changed by you"); });
  });

  it("stays unknown where the sheet shows a colleague's change instead of it", async () => {
    const hall = await inDoubt(false);
    hall.colleague(TABLE, 14);
    connectionBack();
    await waitFor(() => { expect(said()).toContain("Graham changed this line"); });
    // Whether the first press comes to anything is not known, so this one is turned away without a word of it.
    hall.onPress = () => hall.refuse(401, "UNAUTHORIZED", "Sign in");
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("Your sign-in has expired, so nobody can tell from here whether the line was changed the first time."); });
  });
});

describe("a press on its way when the sheet is left", () => {
  async function leftWhileGoing(): Promise<{ readonly hall: ReturnType<typeof openHall>; readonly end: (how: "answered" | "lost") => void }> {
    const hall = openHall();
    let end: (how: "answered" | "lost") => void = () => undefined;
    hall.onPress = (_sent, own) => new Promise((resolve, reject) => { end = (how) => { const answer = own(); if (how === "answered") resolve(answer); else reject(new TypeError("Failed to fetch")); }; });
    openSheet();
    await typed("13");
    press("Change to 13");
    await waitFor(() => { expect(hall.sent).toHaveLength(1); });
    cleanup();
    openSheet();
    await changeButton();
    return { hall, end: (how) => { act(() => { end(how); }); } };
  }

  it("is named at the line once the sheet is opened again, which is read when the press ends", async () => {
    const { hall, end } = await leftWhileGoing();
    expect(await waits()).toBe("Your change to this line is on its way.");
    lookElsewhere();
    expect(screen.getByText("Your change to “Round table” is on its way.")).toBeTruthy();
    press("Go to the line");
    expect(screen.getByRole("button", { name: "Changing the line…" })).toBeTruthy();
    end("answered");
    await waitFor(() => { expect(row().textContent).toContain("Was 12. Changed by you"); });
    await waitFor(() => { expect(spoken()).toBe("Round table: 13 now. The hallkeepers are asked to look."); });
    expect(await waits()).toBe("");
    expect(hall.sent).toHaveLength(1);
  });

  it("is said to be made where the sheet cannot be read then", async () => {
    const { hall, end } = await leftWhileGoing();
    hall.onRead = () => new Response(null, { status: 503 });
    end("answered");
    await waitFor(() => { expect(inSight()).toContain("Round table: 13 now. The hallkeepers are asked to look. The sheet could not be read again, so the line still reads as it was here."); });
    expect(row().textContent).toContain("×12");
  });

  it("is looked for at once where its answer is lost", async () => {
    const { end } = await leftWhileGoing();
    end("lost");
    await waitFor(() => { expect(row().textContent).toContain("Was 12. Changed by you"); });
    expect(await waits()).toBe("");
  });
});

describe("what was typed for an event that this layout is no longer used for", () => {
  async function eventGone(eventId: string | null): Promise<ReturnType<typeof openHall>> {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.onPress = () => hall.refuse(409, SHEET_LINE_REFUSALS.eventNotServed, "The event is not going ahead, or no longer uses this layout. Nothing was changed.");
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("no longer uses this layout"); });
    hall.onPress = null;
    hall.more = { eventId };
    press("Read the sheet again");
    await screen.findByText("What you typed for “Round table” is not sent: no line of this sheet can be changed from here now. You had typed 13.");
    return hall;
  }

  it("is there with what was typed, and goes on a press", async () => {
    await eventGone(null);
    expect(asksBeforeReload()).toBe(true);
    press("Let it go");
    await waitFor(() => { expect(screen.queryByText(/What you typed/u)).toBeNull(); });
    expect(asksBeforeReload()).toBe(false);
  });

  it("is never sent for another event that the sheet stands for now", async () => {
    const OTHER = "00000000-0000-4000-8000-0000000000e2";
    const hall = await eventGone(OTHER);
    tap(await changeButton());
    expect(field().value).toBe("12");
    fireEvent.change(field(), { target: { value: "20" } });
    press("Change to 20");
    await waitFor(() => { expect(hall.sent.at(-1)?.body).toMatchObject({ forEvent: OTHER, quantity: 20 }); });
    expect(screen.getByText(/You had typed 13\./u)).toBeTruthy();
    // Opened from the event it was typed for, and that serves again, it is at the line.
    cleanup();
    hall.more = {};
    openSheet(EVENT);
    await waitFor(async () => { expect(await waits()).toContain("Your change was not made."); });
  });
});

describe("what is said of a changed note", () => {
  it.each([
    ["alone", "12", "Change the note", "Round table: the note was changed. The hallkeepers are asked to look."],
    ["with the number", "13", "Change to 13 and the note", "Round table: 13 now, and the note was changed. The hallkeepers are asked to look."],
  ])("%s names what was changed and nothing else", async (_what, number, button, words) => {
    openHall();
    openSheet();
    await typed(number);
    press("Change the note, or say why");
    const note = screen.getByRole("textbox", { name: "Note on this line", description: "Read by the floor, and by whoever drew the plan if the event is open to them." });
    expect(screen.getByRole("textbox", { name: "Why (optional)", description: "Printed on the venue's own copies." })).toBeTruthy();
    fireEvent.change(note, { target: { value: "Away from the stage" } });
    press(button);
    await waitFor(() => { expect(spoken()).toBe(words); });
  });

  it("and of a colleague's note after it, that the note is another now", async () => {
    const hall = await inDoubt(true);
    hall.colleague(TABLE, 13, { note: { was: "Near the stage", now: "By the door" } });
    connectionBack();
    await waitFor(() => { expect(inSight()).toContain("Your change to 13 was made. Graham has changed it since: its note is another now."); });
  });
});

describe("a colleague's new note", () => {
  const NUTS = "Nut allergy at 4";
  /** A note typed on the tables' line, and not sent. */
  const noteTyped = async (text: string): Promise<void> => {
    tap(await changeButton());
    press("Change the note, or say why");
    fireEvent.change(screen.getByRole("textbox", { name: "Note on this line" }), { target: { value: text } });
  };
  /** The page is told that its sheet is old, and somebody reads it again. */
  const readAgain = async (): Promise<void> => {
    connectionBack();
    await waitFor(() => { expect(mark()?.textContent).toContain("Read it again"); });
    press("Read the sheet again");
  };

  it("is told before anybody writes over it: the form says it, and says it was not read", async () => {
    const hall = openHall();
    hall.check = "by its lines";
    openSheet();
    await noteTyped("By the window");
    hall.colleague(TABLE, 12, { note: { was: "Near the stage", now: NUTS } });
    await readAgain();
    await waitFor(() => { expect(said()).toContain("Graham changed this line"); });
    expect(said()).toContain(`It says 12 now. Its note says: “${NUTS}” Press only if your change is still right.`);
    expect(hall.sent).toEqual([]);
  });

  it("is told again once it was put back to what the line said first, by the sheet or by the next press", async () => {
    const hall = openHall();
    hall.check = "by its lines";
    openSheet();
    await noteTyped("By the window");
    hall.colleague(TABLE, 12, { note: { was: "Near the stage", now: NUTS } });
    // This time the server says it, to a press, and the sheet cannot be read.
    hall.onRead = () => lost();
    press("Change the note");
    await waitFor(() => { expect(said()).toContain(`Its note says: “${NUTS}” This press changed nothing.`); });
    hall.colleague(TABLE, 12, { note: { was: NUTS, now: "Near the stage" } });
    press("Change the note");
    await waitFor(() => { expect(said()).toContain("Its note says: “Near the stage” This press changed nothing."); });
    hall.colleague(TABLE, 12, { note: { was: "Near the stage", now: NUTS } });
    press("Change the note");
    await waitFor(() => { expect(said()).toContain(`Its note says: “${NUTS}” This press changed nothing.`); });
    // And now the sheet says it, which can be read again.
    hall.colleague(TABLE, 12, { note: { was: NUTS, now: "Near the stage" } });
    hall.onRead = null;
    await readAgain();
    await waitFor(() => { expect(said()).toContain("Its note says: “Near the stage” Press only if your change is still right."); });
  });

  it("is told where it was taken off", async () => {
    const hall = openHall();
    hall.check = "by its lines";
    openSheet();
    await noteTyped("By the window");
    hall.colleague(TABLE, 12, { note: { was: "Near the stage", now: "" } });
    await readAgain();
    await waitFor(() => { expect(said()).toContain("Its note was taken off. Press only if your change is still right."); });
  });

  it("is not told where only the number is another", async () => {
    const hall = openHall();
    hall.check = "by its lines";
    openSheet();
    await noteTyped("By the window");
    hall.colleague(TABLE, 14);
    await readAgain();
    await waitFor(() => { expect(said()).toContain("It says 14 now. Press only"); });
    expect(said()).not.toContain("Its note");
  });

  it("is told of what was typed after a press whose answer was lost, held against the note that the press had left", async () => {
    const hall = openHall();
    hall.check = "by its lines";
    openSheet();
    await noteTyped("By the window");
    hall.onPress = (_sent, own) => { own(); return lost(); };
    hall.onRead = () => lost();
    press("Change the note");
    await waitFor(() => { expect(said()).toContain("nobody can tell from here whether the line was changed"); });
    fireEvent.change(field(), { target: { value: "15" } });
    hall.onRead = null;
    connectionBack();
    // Its own note is no news to whoever wrote it.
    await waitFor(() => { expect(row().textContent).toContain("By the window"); });
    expect(within(screen.getByRole("form")).queryByRole("alert")?.textContent ?? "").not.toContain("Its note");
    hall.colleague(TABLE, 12, { note: { was: "By the window", now: NUTS } });
    await readAgain();
    await waitFor(() => { expect(said()).toContain(`Its note says: “${NUTS}”`); });
  });

  it("is not told of one's own note, which the same reading brings with a colleague's number", async () => {
    const hall = openHall();
    hall.check = "by its lines";
    openSheet();
    await noteTyped("By the window");
    hall.onPress = (_sent, own) => { own(); return lost(); };
    hall.onRead = () => lost();
    press("Change the note");
    await waitFor(() => { expect(said()).toContain("nobody can tell from here whether the line was changed"); });
    fireEvent.change(field(), { target: { value: "15" } });
    hall.colleague(TABLE, 14);
    hall.onRead = null;
    connectionBack();
    await waitFor(() => { expect(said()).toContain("Graham changed this line"); });
    expect(said()).toContain("It says 14 now. Press only if your change is still right.");
    expect(said()).not.toContain("Its note");
  });
});

describe("the second tap of one finger", () => {
  /** A finger that does not wait. */
  const again = (element: Element): void => { fireEvent.pointerDown(element); fireEvent.click(element); };
  const lectern = (): HTMLElement => {
    const line = document.querySelector<HTMLElement>(`[data-row-key="${LECTERN}"]`);
    if (line === null) throw new Error("the lectern is not on the page");
    return line;
  };

  it("on Change leaves the form open, and half a second later closes it", async () => {
    openHall();
    openSheet();
    const button = await changeButton();
    tap(button);
    again(button);
    expect(screen.getByRole("form")).toBeTruthy();
    tap(button);
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("does not check the line that the form closed over, nor press what an answer brought under it", async () => {
    const hall = openHall();
    openSheet();
    await screen.findByRole("checkbox", { name: /Round table/u, checked: false });
    await typed("13");
    press("Cancel");
    again(row());
    again(await changeButton("Lectern"));
    expect(screen.queryByRole("form")).toBeNull();
    await typed("13");
    press("Change to 13");
    await waitFor(() => { expect(screen.queryByRole("form")).toBeNull(); });
    again(row());
    await later();
    expect(row().getAttribute("aria-checked")).toBe("false");
    expect(hall.ticks).toEqual([]);
    tap(row());
    await waitFor(() => { expect(hall.ticks).toHaveLength(1); });
  });

  it("does not check the line that comes up as a message above it is closed", async () => {
    const hall = await inDoubt(true);
    hall.colleague(TABLE, 14);
    press("Change to 13");
    await waitFor(() => { expect(inSight()).toContain("Your change to 13 was made. Graham has changed it since: it says 14 now."); });
    press("Close");
    expect(inSight()).toBeNull();
    again(lectern());
    await later();
    expect(hall.ticks).toEqual([]);
    tap(lectern());
    await waitFor(() => { expect(hall.ticks).toHaveLength(1); });
  });

  it("does not check the line that comes up as words that waited are let go", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.version = 4;
    hall.lines = [LECTERN];
    cleanup();
    openSheet();
    await screen.findByText(/^What you typed for “Round table” is not sent: this version of the sheet has no such line/u);
    press("Let it go");
    again(lectern());
    await later();
    expect(hall.ticks).toEqual([]);
    tap(lectern());
    await waitFor(() => { expect(hall.ticks).toHaveLength(1); });
  });

  it("is told from the keyboard, which waits for nothing, and from a key held down, which is no press", async () => {
    const hall = openHall();
    openSheet();
    const button = await changeButton();
    // Enter on Change, and at once Tab and Enter on the button that sends.
    const enter = (element: Element, repeat = false): void => { fireEvent.keyDown(element, { key: "Enter", repeat }); fireEvent.click(element); };
    enter(button);
    fireEvent.change(field(), { target: { value: "13" } });
    enter(screen.getByRole("button", { name: "Change to 13" }), true);
    expect(hall.sent).toEqual([]);
    enter(screen.getByRole("button", { name: "Change to 13" }));
    await waitFor(() => { expect(hall.sent).toHaveLength(1); });
  });

  it("is none where a number was typed in between: the press after it is taken at once", async () => {
    const hall = openHall();
    openSheet();
    tap(await changeButton());
    fireEvent.keyDown(field(), { key: "3" });
    fireEvent.change(field(), { target: { value: "13" } });
    again(screen.getByRole("button", { name: "Change to 13" }));
    await waitFor(() => { expect(hall.sent).toHaveLength(1); });
  });

  it("does not follow another line: what was typed there is kept", async () => {
    openHall();
    openSheet();
    await typed("13");
    tap(await changeButton("Lectern"));
    again(within(screen.getByRole("form")).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("form", { name: "Change Lectern, Centre" })).toBeTruthy();
    expect(await waits()).toBe(STILL_HERE);
    expect(document.querySelector(`[data-row-key="${LECTERN}"]`)?.getAttribute("aria-checked")).toBe("false");
  });
});
