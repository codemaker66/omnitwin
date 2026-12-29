import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HallkeeperSheetV2Schema, SHEET_LINE_REFUSALS, TICK_NOTE_CHANGED_SINCE, type HallkeeperSheetV2, type SheetLineChange, type SheetLineChanges } from "@omnitwin/types";
import { HallkeeperPage } from "../HallkeeperPage.js";
import { __resetClockForTests } from "../../lib/clock-offset.js";
import { forgetUnsentWords, unsentWordsNamed } from "../../lib/unsent-words.js";
import { listPendingProgress } from "../../lib/progress-sync-queue.js";
import { emptyDeviceStores } from "../../test/device-store.js";
import { ELAINE, GRAHAM, signIn } from "../../test/floor-people.js";
import { LAYOUT, LECTERN, TABLE } from "../../test/sheet-hall.js";

// ---------------------------------------------------------------------------
// One line of the approved sheet, changed on its page: three presses and one
// typed field, what the page says while it goes and where it goes wrong, and
// what the floor reads of it afterwards. The requests go through the page's
// own client to a server kept here, which lays its changes over the sheet as
// the API does (packages/api services/change-sheet-line.ts).
// ---------------------------------------------------------------------------

vi.mock("../../lib/idb-cache.js", async (importOriginal) =>
  (await import("../../test/device-store.js")).withDeviceStores(await importOriginal()));
vi.mock("../../components/hallkeeper/HallkeeperStatusBanner.js", () => ({ HallkeeperStatusBanner: () => null }));
vi.mock("../../components/hallkeeper/useHallkeeperContext.js", () => ({
  useHallkeeperContext: () => ({ status: "idle", context: null, error: null, retry: vi.fn() }),
}));

const EVENT = "00000000-0000-4000-8000-0000000000e1";
const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

interface Sent { readonly key: string; readonly body: Readonly<Record<string, unknown>> }
type Answer = Response | Promise<Response>;

/** The server: twelve tables with a note and a lectern in version 3, and what was changed on it since. */
function openHall(first: Partial<SheetLineChanges> = {}) {
  const json = (data: unknown, status = 200): Response => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  const plan = { [TABLE]: { qty: 12, notes: "Near the stage" }, [LECTERN]: { qty: 1, notes: "" } };
  const hall = {
    version: 3, mayChange: true, made: [] as SheetLineChange[], sent: [] as Sent[], looked: [] as unknown[], reads: 0, ticks: [] as Readonly<Record<string, unknown>>[],
    checked: {} as Record<string, string>, quantities: {} as Record<string, number>, beforeNote: {} as Record<string, string>,
    /** Another answer than the server's own to a press; a rejection is a lost answer. */
    onPress: null as ((sent: Sent, own: () => Response) => Answer) | null,
    onRead: null as (() => Answer | null) | null,
    onTick: null as (() => Answer) | null,
    more: first as Partial<SheetLineChanges> | null,
    /** The lines that the version in force has. */
    lines: [TABLE, LECTERN] as readonly (keyof typeof plan)[],
    /** A colleague's change, on a page of their own. */
    colleague(rowKey: keyof typeof plan, quantity: number, more: Partial<SheetLineChange> = {}): void { add(rowKey, quantity, { by: "Graham", ...more }); },
    refuse: (status: number, code: string, error: string, details?: unknown): Response => json({ error, code, details }, status),
    sheet,
  };
  function now(rowKey: keyof typeof plan) {
    const own = hall.made.filter((change) => change.rowKey === rowKey);
    const noted = own.filter((change) => change.note !== undefined).at(-1);
    return { quantity: own.at(-1)?.nowQuantity ?? plan[rowKey].qty, notes: noted?.note?.now ?? plan[rowKey].notes, last: own.at(-1)?.number ?? 0, noteChanged: noted !== undefined };
  }
  function add(rowKey: keyof typeof plan, quantity: number, more: Partial<SheetLineChange> = {}): void {
    hall.made = [...hall.made, {
      number: hall.made.length + 1, rowKey, name: rowKey === TABLE ? "Round table" : "Lectern", zone: "Centre", wasQuantity: now(rowKey).quantity, nowQuantity: quantity,
      why: null, by: "Elaine", mine: false, at: new Date().toISOString(), ...more,
    }];
  }
  function sheet(): HallkeeperSheetV2 {
    const row = (key: keyof typeof plan, name: string) => ({ key, name, category: "table", qty: now(key).quantity, afterDepth: 0, isAccessory: false, notes: now(key).notes });
    return HallkeeperSheetV2Schema.parse({
      config: { id: LAYOUT, name: "First dinner", guestCount: 120, layoutStyle: "dinner-rounds" },
      venue: { name: "Test venue", address: "Test address", timezone: "Europe/London" },
      space: { name: "Test room", widthM: 21, lengthM: 10.5, heightM: 6 },
      timing: null, instructions: null, diagramUrl: null, floorPlan: null, webViewUrl: `https://example.test/hallkeeper/${LAYOUT}`,
      phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: hall.lines.map((key) => row(key, key === TABLE ? "Round table" : "Lectern")) }] }],
      totals: { entries: [{ name: "Round table", category: "table", qty: 12 }], totalRows: 2, totalItems: 13 },
      generatedAt: new Date().toISOString(), approval: { version: hall.version, approvedAt: ago(600), approverName: "Venue manager" },
      ...(hall.more === null ? {} : { lineChanges: {
        version: hall.version, eventId: EVENT, mayChange: hall.mayChange, made: hall.made, earlier: null,
        lines: ([TABLE, LECTERN] as const).filter((key) => now(key).last > 0).map((key) => ({ rowKey: key, onPlan: plan[key].qty, noteChanged: now(key).noteChanged, last: now(key).last, ...(now(key).noteChanged ? { approvedNote: plan[key].notes } : {}) })),
        ...hall.more,
      } satisfies SheetLineChanges }),
    });
  }
  function take(sent: Sent): Response {
    const rowKey = sent.body["rowKey"] === LECTERN ? LECTERN : TABLE;
    if (hall.made.some((change) => change.press === sent.key)) return json({ data: { change: 1, sheet: sheet() } });
    const says = now(rowKey);
    if (says.last !== sent.body["read"]) {
      const last = hall.made.find((change) => change.number === says.last);
      return hall.refuse(409, SHEET_LINE_REFUSALS.changedSince, "Changed since.", { quantity: says.quantity, note: says.notes, by: last?.by ?? null, at: last?.at ?? new Date().toISOString(), last: says.last });
    }
    const note = sent.body["note"];
    add(rowKey, Number(sent.body["quantity"]), { mine: true, press: sent.key, ...(typeof note === "string" ? { note: { was: says.notes, now: note } } : {}), why: typeof sent.body["why"] === "string" ? sent.body["why"] : null });
    return json({ data: { change: hall.made.length, sheet: sheet() } }, 201);
  }
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "https://hall.test");
    const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<string, unknown>;
    if (url.pathname.endsWith("/v2")) { hall.reads += 1; return await hall.onRead?.() ?? json({ data: sheet() }); }
    if (url.pathname.endsWith("/line-changes/looked")) { hall.looked.push(body); hall.more = {}; return new Response(null, { status: 204 }); }
    if (url.pathname.endsWith("/line-changes")) {
      const sent: Sent = { key: new Headers(init?.headers).get("idempotency-key") ?? "", body };
      hall.sent.push(sent);
      return hall.onPress === null ? take(sent) : hall.onPress(sent, () => take(sent));
    }
    if (url.pathname.endsWith("/progress")) {
      if (init?.method !== "PATCH") return json({ data: { configId: LAYOUT, eventId: EVENT, linkedEvents: 1, checked: hall.checked, quantities: hall.quantities, beforeNote: hall.beforeNote } });
      hall.ticks.push(body);
      if (hall.onTick !== null) return hall.onTick();
      return json({ data: { configId: LAYOUT, eventId: EVENT, rowKey: body["rowKey"], checked: body["checked"], checkedAt: new Date().toISOString(), quantity: body["quantity"] ?? null } });
    }
    throw new Error(`Unexpected request: ${url.pathname}`);
  }));
  return hall;
}

function openSheet(): void {
  render(<MemoryRouter initialEntries={[`/hallkeeper/${LAYOUT}?eventId=${EVENT}`]}>
    <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
  </MemoryRouter>);
}
const changeButton = (name = "Round table"): Promise<HTMLElement> => screen.findByRole("button", { name: `Change ${name}, Centre` });
const field = (): HTMLInputElement => screen.getByRole("textbox", { name: "Round table: how many now?" });
const row = (): HTMLElement => {
  const line = document.querySelector<HTMLElement>(`[data-row-key="${TABLE}"]`);
  if (line === null) throw new Error("the line is not on the page");
  return line;
};
const press = (name: string): void => { fireEvent.click(screen.getByRole("button", { name })); };
/** Another part of the list is in view: the line is not. */
const lookElsewhere = (): void => { fireEvent.change(screen.getByRole("searchbox", { name: "Find a setup item" }), { target: { value: "Lectern" } }); };
/** What the line says of the words that wait for it, as its button says it too. */
const waits = async (): Promise<string> => document.getElementById((await changeButton()).getAttribute("aria-describedby") ?? "none")?.textContent ?? "";
/** Whether the browser would ask before a reload. */
const asksBeforeReload = (): boolean => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const STILL_HERE = "What you typed is not sent. It is still here when you press Change again.";

/** The line's form open, with this number typed. */
async function typed(number: string): Promise<void> {
  fireEvent.click(await changeButton());
  fireEvent.change(field(), { target: { value: number } });
}
const paper = (): string => document.querySelector(".hk-print-only")?.textContent ?? "";
const CLOCK = "(?:yesterday )?\\d\\d:\\d\\d";

beforeEach(() => { signIn(ELAINE); });
afterEach(async () => {
  cleanup();
  forgetUnsentWords();
  signIn(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  __resetClockForTests();
  await emptyDeviceStores();
});

describe("a line changed in three presses", () => {
  it("opens with the number selected, says what the press does, and leaves the line as it reads now with the keyboard on it", async () => {
    const hall = openHall();
    openSheet();
    fireEvent.click(await changeButton());
    const number = field();
    expect(document.activeElement).toBe(number);
    expect(number.value.slice(number.selectionStart ?? 0, number.selectionEnd ?? 0)).toBe("12");
    // The one field that is asked for: the note and the reason are behind a press of their own.
    expect(within(screen.getByRole("form", { name: "Change Round table, Centre" })).getAllByRole("textbox")).toHaveLength(1);
    fireEvent.change(number, { target: { value: "13" } });
    const button = screen.getByRole("button", { name: "Change to 13" });
    expect(document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent)
      .toBe("The hallkeepers are asked to look. Copies already printed will say that they are out of date.");
    fireEvent.click(button);

    await waitFor(() => { expect(row().textContent).toMatch(new RegExp(`Was 12\\. Changed by you, ${CLOCK}\\. The plan shows 12\\.`, "u")); });
    expect(hall.sent.map(({ body }) => body)).toEqual([{ version: 3, forEvent: EVENT, rowKey: TABLE, read: 0, quantity: 13 }]);
    expect(row().textContent).toContain("13");
    expect(screen.queryByRole("form")).toBeNull();
    expect(document.activeElement).toBe(await changeButton());
    expect(screen.getByText("Round table: 13 now. The hallkeepers are asked to look.").getAttribute("role")).toBe("status");
    // It is not kept on the device.
    expect(await listPendingProgress()).toEqual([]);
  });

  it("prints who changed it by name, with the date, and what is still as it was approved", async () => {
    const hall = openHall();
    hall.colleague(TABLE, 13, { by: "Elaine", mine: true, why: "One more table for the band" });
    openSheet();
    await changeButton();
    expect(paper()).toContain("Version 3, with 1 change");
    expect(paper()).toMatch(/Was 12\. Changed by Elaine, \d{1,2} \w{3} \d{2}:\d{2}\. The plan shows 12\./u);
    expect(paper()).toContain("Reason: One more table for the band.");
    expect(paper()).not.toContain("by you");
    expect(paper()).toContain("as approved");
  });

  it("sends one change however often it is pressed while it goes, and holds what was typed meanwhile", async () => {
    const hall = openHall();
    let answer: () => void = () => undefined;
    hall.onPress = (_sent, own) => new Promise((resolve) => { answer = () => { resolve(own()); }; });
    openSheet();
    await typed("13");
    // A double press: the second comes before the page has drawn that the first is on its way.
    const button = screen.getByRole("button", { name: "Change to 13" });
    act(() => { button.click(); button.click(); });
    const going = await screen.findByRole("button", { name: "Changing the line…" });
    fireEvent.click(going);
    fireEvent.keyDown(field(), { key: "Escape" });
    press("Cancel");
    expect(field().readOnly).toBe(true);
    await waitFor(() => { expect(hall.sent).toHaveLength(1); });
    act(() => { answer(); });
    await waitFor(() => { expect(screen.queryByRole("form")).toBeNull(); });
    expect(hall.sent).toHaveLength(1);
    expect(hall.made).toHaveLength(1);
  });

  it("sends the note and the reason only where they were asked for and written", async () => {
    const hall = openHall();
    openSheet();
    fireEvent.click(await changeButton());
    press("Change the note, or say why");
    const note = screen.getByRole("textbox", { name: "Note on this line" });
    expect(document.activeElement).toBe(note);
    expect(note).toHaveProperty("value", "Near the stage");
    // The number is as it was: the button says what the press would do.
    fireEvent.change(note, { target: { value: "Away from the stage" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Why (optional)" }), { target: { value: "The band is louder than it was" } });
    press("Change the note");
    await waitFor(() => { expect(hall.sent[0]?.body).toEqual({ version: 3, forEvent: EVENT, rowKey: TABLE, read: 0, quantity: 12, note: "Away from the stage", why: "The band is louder than it was" }); });
    await waitFor(() => { expect(row().textContent).toMatch(new RegExp(`Note changed by you, ${CLOCK}\\.`, "u")); });
  });

  it("says what is wrong with a number beside the field, and sends nothing", async () => {
    const hall = openHall();
    openSheet();
    for (const [wrong, words] of [["", "Write a whole number, from 0 to 9,999."], ["12.5", "Write a whole number, from 0 to 9,999."], ["-1", "Write a whole number, from 0 to 9,999."], ["12", "The line says 12 already. Write the number it should say."]] as const) {
      await typed(wrong);
      press("Change the number");
      expect(screen.getByRole("alert").textContent).toBe(words);
      expect(field().getAttribute("aria-invalid")).toBe("true");
      expect(document.activeElement).toBe(field());
      press("Cancel");
    }
    await typed("0");
    expect(screen.getByRole("button", { name: "Change to not needed" })).toBeTruthy();
    expect(hall.sent).toEqual([]);
  });

  it("says first that a colleague has checked the line, and that the check goes with the number", async () => {
    const hall = openHall();
    hall.checked[TABLE] = ago(30);
    hall.quantities[TABLE] = 12;
    openSheet();
    await screen.findByRole("checkbox", { name: /Round table/u, checked: true });
    fireEvent.click(await changeButton());
    const form = screen.getByRole("form", { name: "Change Round table, Centre" });
    expect(form.firstElementChild?.textContent).toMatch(new RegExp(`^This line was checked (?:yesterday )?at \\d\\d:\\d\\d\\. That check will not stand once the line is changed\\.$`, "u"));
    fireEvent.change(field(), { target: { value: "13" } });
    press("Change to 13");
    expect((await screen.findByRole("checkbox", { name: /Round table/u, checked: false })).textContent).toContain("12 were set. Now 13.");
  });

  it("keeps what was typed for a line when its form closes, says so at the line, and lets go of it only on Cancel", async () => {
    openHall();
    openSheet();
    await typed("13");
    fireEvent.click(await changeButton("Lectern"));
    expect(screen.getAllByRole("form")).toHaveLength(1);
    expect(await waits()).toBe(STILL_HERE);
    // Escape, and a second press on Change: neither takes the number, and the keyboard is back on the line.
    for (const close of [() => { fireEvent.keyDown(field(), { key: "Escape" }); }, () => { press("Change Round table, Centre"); }]) {
      fireEvent.click(await changeButton());
      expect(field().value).toBe("13");
      expect(screen.queryByText(STILL_HERE)).toBeNull();
      close();
      expect(screen.queryByRole("form")).toBeNull();
      expect(document.activeElement).toBe(await changeButton());
      expect(await waits()).toBe(STILL_HERE);
    }
    fireEvent.click(await changeButton());
    press("Cancel");
    expect(screen.queryByText(STILL_HERE)).toBeNull();
    fireEvent.click(await changeButton());
    expect(field().value).toBe("12");
  });

  it("keeps a note or a reason alone as well, and nothing where nothing was typed", async () => {
    openHall();
    openSheet();
    fireEvent.click(await changeButton());
    press("Change the note, or say why");
    fireEvent.keyDown(field(), { key: "Escape" });
    // Opened and read, and left as it was.
    expect(await waits()).toBe("");
    fireEvent.click(await changeButton());
    expect(screen.queryByRole("textbox", { name: "Note on this line" })).toBeNull();
    for (const name of ["Note on this line", "Why (optional)"]) {
      press("Change the note, or say why");
      fireEvent.change(screen.getByRole("textbox", { name }), { target: { value: "Away from the stage" } });
      fireEvent.keyDown(field(), { key: "Escape" });
      expect(await waits()).toBe(STILL_HERE);
      fireEvent.click(await changeButton());
      expect(screen.getByRole("textbox", { name })).toHaveProperty("value", "Away from the stage");
      press("Cancel");
      fireEvent.click(await changeButton());
    }
  });
});

describe("what was typed and not sent, once the sheet is left", () => {
  const leaveAndOpenAgain = async (): Promise<void> => { cleanup(); openSheet(); await changeButton(); };

  it("is there when the sheet is opened again, is asked about before a reload and at Sign Out, and sends nothing by itself", async () => {
    const hall = openHall();
    openSheet();
    fireEvent.click(await changeButton());
    expect([asksBeforeReload(), unsentWordsNamed(ELAINE.id)]).toEqual([false, []]);
    fireEvent.change(field(), { target: { value: "13" } });
    expect([asksBeforeReload(), unsentWordsNamed(ELAINE.id)]).toEqual([true, ["a change to a line of a setup sheet"]]);
    await leaveAndOpenAgain();
    expect(await waits()).toBe(STILL_HERE);
    expect(hall.sent).toEqual([]);
    fireEvent.click(await changeButton("Lectern"));
    fireEvent.change(screen.getByRole("textbox", { name: "Lectern: how many now?" }), { target: { value: "2" } });
    expect(unsentWordsNamed(ELAINE.id)).toEqual(["changes to 2 lines of setup sheets"]);
    press("Cancel");
    fireEvent.click(await changeButton());
    expect(field().value).toBe("13");
    press("Change to 13");
    await waitFor(() => { expect(hall.made).toHaveLength(1); });
    await waitFor(() => { expect([asksBeforeReload(), unsentWordsNamed(ELAINE.id)]).toEqual([false, []]); });
  });

  it("is held against the sheet as it reads then", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.colleague(TABLE, 14);
    await leaveAndOpenAgain();
    expect(await waits()).toBe("Your change was not made. Press Change to read why: what you typed is still there.");
    fireEvent.click(await changeButton());
    // Nothing was pressed, so nothing is said of a press.
    expect(within(screen.getByRole("form")).getByRole("alert").textContent).toMatch(/^Graham changed this line (?:yesterday )?at \d{2}:\d{2}, after you had read it\. It says 14 now\. Press only if your change is still right\.$/u);
    expect(field().value).toBe("13");
    press("Change to 13");
    await waitFor(() => { expect(hall.made.at(-1)).toMatchObject({ wasQuantity: 14, nowQuantity: 13 }); });
  });

  it("is nobody else's: another person on the same tablet finds the line as it reads", async () => {
    openHall();
    openSheet();
    await typed("13");
    cleanup();
    signIn(GRAHAM);
    openSheet();
    fireEvent.click(await changeButton());
    expect(field().value).toBe("12");
    expect(unsentWordsNamed(GRAHAM.id)).toEqual([]);
  });

  it("says where it is while the line is not in view, and goes there", async () => {
    openHall();
    openSheet();
    await typed("13");
    lookElsewhere();
    expect(screen.getByText("What you typed for “Round table” is not sent. It is still at the line.")).toBeTruthy();
    press("Go to the line");
    expect(field().value).toBe("13");
    expect(screen.queryByRole("button", { name: "Go to the line" })).toBeNull();
  });

  it("says so where the version in force has no such line, or no line can be changed any more, with what was typed, and lets go of it on a press", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    press("Change the note, or say why");
    fireEvent.change(screen.getByRole("textbox", { name: "Note on this line" }), { target: { value: "By the door" } });
    hall.mayChange = false;
    cleanup();
    openSheet();
    expect(await screen.findByText("What you typed for “Round table” is not sent: no line of this sheet can be changed from here now. You had typed 13, the note “By the door”.")).toBeTruthy();
    hall.mayChange = true;
    hall.version = 4;
    hall.lines = [LECTERN];
    cleanup();
    openSheet();
    expect(await screen.findByText("What you typed for “Round table” is not sent: this version of the sheet has no such line. You had typed 13, the note “By the door”.")).toBeTruthy();
    press("Let it go");
    expect(screen.queryByText(/What you typed/u)).toBeNull();
    expect(asksBeforeReload()).toBe(false);
  });
});

describe("who may change a line", () => {
  it("is not the floor: it reads the change with who and when, and is offered none", async () => {
    const hall = openHall();
    hall.mayChange = false;
    hall.colleague(TABLE, 13, { by: "Ailsa" });
    openSheet();
    await waitFor(() => { expect(row().textContent).toMatch(new RegExp(`Was 12\\. Changed by Ailsa, ${CLOCK}\\. The plan shows 12\\.`, "u")); });
    expect(screen.queryByRole("button", { name: /^Change /u })).toBeNull();
  });

  it("is nobody on a sheet from before, or on one that stands for no event, which says how to", async () => {
    const hall = openHall();
    hall.more = null;
    openSheet();
    await screen.findByRole("checkbox", { name: /Round table/u });
    expect(screen.queryByRole("button", { name: /^Change /u })).toBeNull();
    expect(screen.queryByText(/To change a line/u)).toBeNull();
    cleanup();
    openHall({ eventId: null });
    openSheet();
    expect(await screen.findByText("To change a line, open this sheet from its event.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Change /u })).toBeNull();
  });
});

describe("when it goes wrong", () => {
  const said = (): string => within(screen.getByRole("form")).getByRole("alert").textContent ?? "";
  const lost = (): Promise<Response> => Promise.reject(new TypeError("Failed to fetch"));

  it("sends nothing with no connection, says that nothing was changed, and keeps the number in the field and nowhere else", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    press("Change to 13");
    await waitFor(() => { expect(said()).toBe("There is no connection, so nothing was changed. What you typed is still here. Press again once the connection is back."); });
    expect(field().value).toBe("13");
    expect(hall.sent).toEqual([]);
    expect(await listPendingProgress()).toEqual([]);
    online.mockReturnValue(true);
    act(() => { window.dispatchEvent(new Event("online")); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 40); }); });
    // The connection sends nothing by itself.
    expect(hall.sent).toEqual([]);
    press("Change to 13");
    await waitFor(() => { expect(hall.made).toHaveLength(1); });
  });

  it("looks on the sheet after a lost answer, and says that it is changed where it is", async () => {
    const hall = openHall();
    hall.onPress = (_sent, own) => { own(); return lost(); };
    openSheet();
    await typed("13");
    press("Change to 13");
    await waitFor(() => { expect(row().textContent).toContain("Changed by you"); });
    expect(screen.queryByRole("form")).toBeNull();
    expect(hall.sent).toHaveLength(1);
  });

  it("says that the sheet does not have it where it is not there, and sends the same press again", async () => {
    const hall = openHall();
    hall.onPress = () => lost();
    openSheet();
    await typed("13");
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("No answer came back, and the sheet as it is now does not have your change."); });
    hall.onPress = null;
    press("Change to 13");
    await waitFor(() => { expect(hall.made).toHaveLength(1); });
    expect(hall.sent).toHaveLength(2);
    expect(hall.sent[1]).toEqual(hall.sent[0]);
  });

  it("says that nobody can tell where the sheet cannot be read either, and another number is another press", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.onPress = () => lost();
    hall.onRead = () => lost();
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("nobody can tell from here whether the line was changed"); });
    expect(field().value).toBe("13");
    hall.onPress = null;
    hall.onRead = null;
    fireEvent.change(field(), { target: { value: "14" } });
    press("Change to 14");
    await waitFor(() => { expect(row().textContent).toContain("14"); });
    expect(hall.sent[1]?.key).not.toBe(hall.sent[0]?.key);
  });

  it("does not say that nothing of theirs was changed where the change since is their own, whose answer was lost before they typed another number", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.onPress = (_sent, own) => { own(); return lost(); };
    hall.onRead = () => lost();
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("nobody can tell from here whether the line was changed"); });
    fireEvent.change(field(), { target: { value: "14" } });
    // Not sent this time: it is still not known what became of the first.
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    press("Change to 14");
    await waitFor(() => { expect(said()).toContain("There is no connection, and this press was not sent, so nobody can tell from here whether the line was changed the first time."); });
    online.mockReturnValue(true);
    hall.onPress = null;
    hall.onRead = null;
    press("Change to 14");
    await waitFor(() => { expect(said()).toMatch(/^Elaine changed this line (?:yesterday )?at \d{2}:\d{2}, after you had read it\. It says 13 now\. This press changed nothing\. Press again if your change is still right\.$/u); });
    press("Change to 14");
    await waitFor(() => { expect(row().textContent).toContain("Was 13. Changed by you"); });
    expect(hall.made.map((change) => change.nowQuantity)).toEqual([13, 14]);
  });

  it("keeps what was typed after a lost press once that is found on the sheet, and the next press sends it as a change of its own", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.onPress = (_sent, own) => { own(); return lost(); };
    hall.onRead = () => lost();
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("nobody can tell from here whether the line was changed"); });
    fireEvent.change(field(), { target: { value: "14" } });
    hall.onPress = null;
    hall.onRead = null;
    fireEvent.keyDown(field(), { key: "Escape" });
    // The sheet is read again, and has the first.
    await waitFor(() => { expect(row().textContent).toContain("Was 12. Changed by you"); });
    expect(await waits()).toBe(STILL_HERE);
    fireEvent.click(await changeButton());
    expect(field().value).toBe("14");
    press("Change to 14");
    await waitFor(() => { expect(hall.made.map((change) => change.nowQuantity)).toEqual([13, 14]); });
    expect(hall.sent[1]?.key).not.toBe(hall.sent[0]?.key);
  });

  it("says of a line out of view that nobody can tell, or that the change was not made, and never the one for the other", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.onPress = () => lost();
    hall.onRead = () => lost();
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("nobody can tell from here whether the line was changed"); });
    lookElsewhere();
    expect(screen.getByText("Nobody can tell yet whether “Round table” was changed: what to do is said at the line.").closest("[role=status]")).not.toBeNull();
    press("Go to the line");
    expect(said()).toContain("nobody can tell from here whether the line was changed");
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(await waits()).toBe("Nobody can tell yet whether this line was changed. Press Change to read what to do.");
    fireEvent.click(await changeButton());
    hall.onRead = null;
    hall.colleague(TABLE, 15);
    hall.onPress = null;
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("It says 15 now. This press changed nothing."); });
    lookElsewhere();
    expect(screen.getByText("Your change to “Round table” was not made: why is said at the line.")).toBeTruthy();
  });

  it("says that the sign-in has expired: that nothing was changed the first time, and that nobody can tell after a lost answer", async () => {
    const hall = openHall();
    const signedOut = (): Response => hall.refuse(401, "UNAUTHORIZED", "Sign in");
    hall.onPress = signedOut;
    openSheet();
    await typed("13");
    press("Change to 13");
    await waitFor(() => { expect(said()).toBe("Your sign-in has expired, so nothing was changed. Sign in again in another tab, then press again. What you typed is still here."); });
    hall.onPress = () => lost();
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("does not have your change"); });
    hall.onPress = signedOut;
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("Your sign-in has expired, so nobody can tell from here whether the line was changed the first time."); });
    expect(field().value).toBe("13");
  });

  it.each([
    ["the device has no connection now", null, "There is no connection, and this press was not sent"],
    ["the account may not change it now", [403, "FORBIDDEN"], "Your account cannot change a line of this sheet now"],
    ["the server is asked too often", [429, "RATE_LIMITED"], "The server did not take it this time"],
    ["nobody could check the sign-in", [503, "SIGN_IN_UNAVAILABLE"], "The server did not take it this time"],
  ] as const)("after a lost answer says why this press was turned away and claims nothing of the first, where %s", async (_where, refusal, why) => {
    const hall = openHall();
    hall.onPress = () => lost();
    openSheet();
    await typed("13");
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("does not have your change"); });
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(refusal !== null);
    hall.onPress = refusal === null ? null : () => hall.refuse(refusal[0], refusal[1], "Not now");
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain(`${why}, so nobody can tell from here whether the line was changed the first time.`); });
    expect(said()).not.toContain("nothing was changed");
    // It is still the same press, under its own key, once it can go.
    online.mockReturnValue(true);
    hall.onPress = null;
    press("Change to 13");
    await waitFor(() => { expect(hall.made).toHaveLength(1); });
    expect(new Set(hall.sent.map((sent) => sent.key)).size).toBe(1);
  });

  it("names the colleague who changed the line meanwhile and what it says now, keeps the number, and the next press answers that", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.colleague(TABLE, 14);
    press("Change to 13");
    await waitFor(() => { expect(said()).toMatch(/^Graham changed this line (?:yesterday )?at \d{2}:\d{2}, after you had read it\. It says 14 now\. This press changed nothing\. Press again if your change is still right\.$/u); });
    expect(field().value).toBe("13");
    await waitFor(() => { expect(row().textContent).toContain("Changed by Graham"); });
    press("Change to 13");
    await waitFor(() => { expect(row().textContent).toContain("Was 14. Changed by you"); });
    expect(hall.sent.map(({ body }) => body["read"])).toEqual([0, 1]);
    expect(hall.sent[1]?.key).not.toBe("");
  });

  it("says so where the colleague typed the same number", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.colleague(TABLE, 13);
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("It says 13 now. That is the number you typed, so there is nothing left to change."); });
  });

  it("offers to read the sheet again where another version is in force, and keeps what was typed through it", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.onPress = () => hall.refuse(409, SHEET_LINE_REFUSALS.newerVersion, "Version 4 is in force now. Nothing was changed. Read the sheet again.", { version: 4 });
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("Version 4 is in force now. Nothing was changed."); });
    hall.version = 4;
    hall.onPress = null;
    press("Read the sheet again");
    await waitFor(() => { expect(said()).toContain("Version 4 of the sheet is open now, and this line says 12 in it."); });
    expect(field().value).toBe("13");
    press("Change to 13");
    await waitFor(() => { expect(hall.sent.at(-1)?.body).toMatchObject({ version: 4, quantity: 13 }); });
  });

  it("says in plain words that a server of another release could not take it", async () => {
    const hall = openHall();
    hall.onPress = () => hall.refuse(404, "NOT_FOUND", "Route POST /hallkeeper not found");
    openSheet();
    await typed("13");
    press("Change to 13");
    await waitFor(() => { expect(said()).toBe("The server could not take this change, so nothing was changed. Load the page again, then try once more."); });
  });

  it("says that it is changed where only the sheet could not be read again", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.onPress = (_sent, own) => { own(); return new Response(JSON.stringify({ data: { change: 1, sheet: null } }), { status: 201, headers: { "Content-Type": "application/json" } }); };
    hall.onRead = () => new Response(null, { status: 503 });
    press("Change to 13");
    expect((await screen.findByText(/The sheet could not be read again, so the line still reads as it was here\./u)).textContent).toContain("Round table: 13 now.");
    hall.onRead = null;
    press("Read the sheet again");
    await waitFor(() => { expect(row().textContent).toContain("Changed by you"); });
  });
});

describe("the changes in one place", () => {
  it("are listed with who and when under the version", async () => {
    const hall = openHall();
    hall.colleague(TABLE, 13, { by: "Ailsa" });
    hall.colleague(LECTERN, 0);
    openSheet();
    const list = (await screen.findByText("Version 3, with 2 changes", { selector: "summary" })).closest("details");
    expect([...(list?.querySelectorAll("li") ?? [])].map((item) => item.textContent)).toEqual([
      expect.stringMatching(/^Round table, Centre: 13, was 12\. Changed by Ailsa, /u), expect.stringMatching(/^Lectern, Centre: not needed, was 1\. Changed by Graham, /u),
    ]);
  });

  it("of the version before are said on the new one until somebody has looked at them", async () => {
    const hall = openHall({ earlier: { version: 2, made: [{ number: 1, rowKey: TABLE, name: "Round table", zone: "Centre", wasQuantity: 12, nowQuantity: 13, why: null, by: "Ailsa", mine: false, at: ago(90) }] } });
    openSheet();
    expect(await screen.findByText("1 change was made to version 2. It is not in this version.", { selector: ".hkf-app strong" })).toBeTruthy();
    press("I have looked at these");
    await waitFor(() => { expect(screen.queryByText(/It is not in this version/u)).toBeNull(); });
    expect(hall.looked).toEqual([{ version: 2, forEvent: EVENT }]);
  });

  it("give the keyboard a place once they were looked at: the list of this version, or the setup's name where it has none, and only if it was on that button", async () => {
    const earlier = { version: 2, made: [{ number: 1, rowKey: TABLE, name: "Round table", zone: "Centre", wasQuantity: 12, nowQuantity: 13, why: null, by: "Ailsa", mine: false, at: ago(90) }] };
    const look = async (from: "the button" | "elsewhere"): Promise<void> => {
      openSheet();
      const button = await screen.findByRole("button", { name: "I have looked at these" });
      const at = from === "the button" ? button : await changeButton();
      act(() => { at.focus(); });
      fireEvent.click(button);
      await waitFor(() => { expect(screen.queryByText(/It is not in this version/u)).toBeNull(); });
    };
    openHall({ earlier });
    await look("the button");
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Test room" }));
    cleanup();
    openHall({ earlier }).colleague(LECTERN, 2);
    await look("the button");
    expect(document.activeElement).toBe(screen.getByText("Version 3, with 1 change", { selector: "summary" }));
    cleanup();
    openHall({ earlier });
    await look("elsewhere");
    expect(document.activeElement).toBe(await changeButton());
  });
});

describe("a check of a line whose note was changed", () => {
  it("is shown as given before it, and has to be given again", async () => {
    const hall = openHall();
    hall.colleague(TABLE, 12, { by: "Ailsa", note: { was: "Near the stage", now: "Away from the stage" } });
    hall.beforeNote[TABLE] = ago(200);
    openSheet();
    const line = await screen.findByRole("checkbox", { name: /Round table/u, checked: false });
    await waitFor(() => { expect(line.textContent).toMatch(/Checked (?:yesterday )?at \d{2}:\d{2}, before its note was changed, so it has to be checked again\./u); });
    expect(line.textContent).toContain("Away from the stage");
    fireEvent.click(line);
    await waitFor(() => { expect(hall.ticks[0]).toMatchObject({ rowKey: TABLE, checked: true, lineRead: { version: 3, last: 1 } }); });
  });

  it("that was refused for a note not read yet stays on the device, says who changed it, and is sent once that is read", async () => {
    const hall = openHall();
    openSheet();
    const line = await screen.findByRole("checkbox", { name: /Round table/u, checked: false });
    hall.colleague(TABLE, 12, { by: "Ailsa", note: { was: "Near the stage", now: "Away from the stage" } });
    hall.onTick = () => hall.refuse(409, TICK_NOTE_CHANGED_SINCE, "Changed since.", { changedBy: "Ailsa", changedAt: new Date().toISOString() });
    fireEvent.click(line);
    // Off the row, on the device, and the new words are on the page.
    await waitFor(() => { expect(row().getAttribute("aria-checked")).toBe("false"); });
    await waitFor(() => { expect(row().textContent).toContain("Away from the stage"); });
    const kept = await screen.findByRole("group", { name: /wait/u });
    expect(kept.textContent).toContain("Ailsa changed the note on “Round table”");
    expect(await listPendingProgress()).toHaveLength(1);
    hall.onTick = null;
    fireEvent.click(within(kept).getByRole("button", { name: /^Check it again/u }));
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(hall.ticks.at(-1)).toMatchObject({ rowKey: TABLE, checked: true, lineRead: { version: 3, last: 1 } });
  });
});
