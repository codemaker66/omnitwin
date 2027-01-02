import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CreateSupplierArrival, SupplierArrival } from "@omnitwin/types";
import { forgetUnsentWords } from "../../../lib/unsent-words.js";
import { keyboardAsDrawn } from "../../../test/each-drawing.js";
import { SuppliersSection, formsOffTheDay, leavesAFormUnsaved, supplierFormsKept, type SupplierForms, type SupplierTaps } from "../DayBoardSuppliers.js";
import type { DayBoundary } from "../lib/board-day.js";
import type { DayBoardSlot } from "../lib/day-board-state.js";
import { newArrivalKey, type AddOutcome, type ArrivalOutcome, type ChangedArrival, type SupplierArrivalsApi, type TypedIn } from "../lib/use-supplier-arrivals.js";
import { marksOf, withoutMarks } from "./without-marks.js";

// ---------------------------------------------------------------------------
// The booking's suppliers in its panel: when each is due and by which door;
// the floor's Arrived, Gone and Undo on today's board; the office's add,
// change and remove, with times typed for the board's day (the small hours
// are that night), sent from the copy the form opened on, and saved only once
// the venue's night hours are read. The panel lists the board's own day: the
// small hours of the night before are only there for someone still at the
// door, and say their day. Every refusal is said beside the supplier it is
// about, and the keyboard keeps its place.
// November is on GMT, so the venue's clock reads these UTC times as written.
// ---------------------------------------------------------------------------

afterEach(() => { cleanup(); forgetUnsentWords(); });

const TZ = "Europe/London";
const at = (time: string, day = "14"): string => `2026-11-${day}T${time}:00.000Z`;
const BAND = "00000000-0000-4000-8000-0000000005a1";
const FLOWERS = "00000000-0000-4000-8000-0000000005a2";
const CREW_ID = "00000000-0000-4000-8000-0000000005c9";
const MADE = "00000000-0000-4000-8000-0000000005af";
const SLOT = { bookingId: "00000000-0000-4000-8000-0000000000b1", startsAtMs: Date.parse(at("18:00")) } as DayBoardSlot;
/** The floor's door buttons, by the supplier they mark. */
const arrivedButton = (name: string): RegExp => new RegExp(`^(Mark )?${name} arrived$`, "u");
const goneButton = (name: string): RegExp => new RegExp(`^(Mark )?${name} gone$`, "u");

function arrival(overrides: Partial<SupplierArrival> = {}): SupplierArrival {
  return {
    id: BAND, venueId: "00000000-0000-4000-8000-000000000001", bookingId: SLOT.bookingId,
    supplierName: "The Kelvin Reelers", category: "band", arrivesAt: at("20:30"), leavesBy: at("00:45", "15"),
    entrance: "the Glassford Street door", contact: "Siobhan", note: "Five players", arrivedAt: null, arrivedByName: null,
    leftAt: null, leftByName: null, revision: 1, updatedAt: at("09:00"), ...overrides,
  };
}

const saved = (): Promise<ArrivalOutcome> => Promise.resolve("saved");
/** The supplier an add makes, as the server keeps them: what was sent, and nothing else. */
const madeFrom = (body: CreateSupplierArrival): SupplierArrival => arrival({
  id: MADE, supplierName: body.supplierName, category: body.category ?? null, arrivesAt: body.arrivesAt, leavesBy: body.leavesBy ?? null,
  entrance: body.entrance ?? null, contact: body.contact ?? null, note: body.note ?? null,
});
/** An add the server made, answering with the supplier as it keeps them. */
const added = (body: CreateSupplierArrival, _key: string, _form: TypedIn): Promise<AddOutcome> =>
  Promise.resolve({ outcome: "saved", arrival: madeFrom(body) });
/** A change whose supplier, booking and body are not what the case is about. */
const changed = (_arrival: unknown, _revision: number, _body: unknown, _form: TypedIn): Promise<ArrivalOutcome> => Promise.resolve("saved");

/** What a browser does with Enter where the keyboard is: a button is pressed, and a
 *  one-line box of a form sends the form, as a press on its Save would. */
function pressEnter(): void {
  const at = document.activeElement;
  if (at instanceof HTMLButtonElement) fireEvent.click(at);
  else if (at instanceof HTMLInputElement && at.form !== null) fireEvent.submit(at.form);
}

function actions(overrides: Partial<SupplierArrivalsApi> = {}): SupplierArrivalsApi {
  return {
    status: "ready", readAtMs: Date.parse(at("13:05")), reading: false, arrivals: [], earlier: [], byBooking: new Map(), ofBooking: null, answered: new Map(), busy: new Set(), failures: new Map(), refresh: vi.fn(),
    step: vi.fn(saved), undo: vi.fn(saved), add: vi.fn(added), change: vi.fn(saved), remove: vi.fn(saved), noteUnsaved: vi.fn(),
    failedAbout: new Map(), sayAgainstBooking: vi.fn(), forgetRefusal: vi.fn(), ...overrides,
  };
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

interface Shown {
  readonly slot?: DayBoardSlot;
  readonly arrivals?: readonly SupplierArrival[];
  readonly boardDate?: string;
  readonly dayBoundaryHour?: number;
  readonly boundary?: DayBoundary["state"];
  readonly nowMs?: number;
  readonly today?: boolean;
  readonly canPlan?: boolean;
  readonly canMark?: boolean;
  readonly api?: SupplierArrivalsApi;
  /** The open forms kept above the panel; a new store unless a case shares one. */
  readonly forms?: SupplierForms;
  /** Who the floor tapped on each board day, kept above the panel; a new store unless a case shares one. */
  readonly taps?: SupplierTaps;
}

/** The open forms of somebody who has none yet. */
let people = 0;
function nobodysForms(): SupplierForms {
  people += 1;
  return { person: `person ${String(people)}`, venueId: "venue" };
}

function show(shown: Shown) {
  const props = {
    slot: shown.slot ?? SLOT,
    arrivals: shown.arrivals ?? [],
    boardDate: shown.boardDate ?? "2026-11-14",
    dayBoundaryHour: shown.dayBoundaryHour ?? 4,
    boundary: shown.boundary ?? "known",
    timeZone: TZ,
    nowMs: shown.nowMs ?? Date.parse(at("12:00")),
    today: shown.today ?? true,
    canPlan: shown.canPlan ?? false,
    canMark: shown.canMark ?? false,
    actions: shown.api ?? actions(),
    forms: shown.forms ?? nobodysForms(),
    taps: shown.taps ?? new Map(),
  };
  const view = render(<SuppliersSection {...props} />);
  return { api: props.actions, props, view };
}

/** The list item a supplier's name stands in. */
function itemOf(name: string): HTMLElement {
  const item = screen.getByText(name).closest("li");
  if (item === null) throw new Error(`No list item for ${name}`);
  return item;
}

/** Fill the add form's supplier and times. */
function fillAdd(form: HTMLElement, name: string, arrives: string, leaves = ""): void {
  fireEvent.change(within(form).getByLabelText("Supplier"), { target: { value: name } });
  fireEvent.change(within(form).getByLabelText("Arrives"), { target: { value: arrives } });
  if (leaves !== "") fireEvent.change(within(form).getByLabelText("Leaves by"), { target: { value: leaves } });
}

describe("SuppliersSection", () => {
  it("says when each supplier is due, by which door, and who to ring", () => {
    show({ arrivals: [arrival()] });
    const section = screen.getByRole("region", { name: "Suppliers" });
    expect(within(section).getByText("The Kelvin Reelers")).toBeTruthy();
    expect(within(section).getByText("20:30–00:45 · the Glassford Street door")).toBeTruthy();
    expect(within(section).getByText("Siobhan · Five players")).toBeTruthy();
    // The floor's own buttons only where the floor may mark the door.
    expect(within(section).queryByRole("button")).toBeNull();
  });

  it("lets the floor mark a supplier in and gone, and undo a mistaken tap, with buttons named for what they do", async () => {
    const waiting = show({ arrivals: [arrival()], canMark: true });
    fireEvent.click(screen.getByRole("button", { name: "Mark The Kelvin Reelers arrived" }));
    expect(waiting.api.step).toHaveBeenCalledWith(expect.objectContaining({ id: BAND }), "arrived");
    await act(async () => { await Promise.resolve(); });
    cleanup();

    const inside = show({ arrivals: [arrival({ arrivedAt: at("20:34"), arrivedByName: "Jamie" })], canMark: true });
    expect(screen.getByText("In at 20:34 · Jamie")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark The Kelvin Reelers gone" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo: The Kelvin Reelers marked in" }));
    expect(inside.api.undo).toHaveBeenCalledWith(expect.objectContaining({ id: BAND }), "arrived");
    await act(async () => { await Promise.resolve(); });
    cleanup();

    const gone = show({ arrivals: [arrival({ arrivedAt: at("20:34"), arrivedByName: "Jamie", leftAt: at("23:50"), leftByName: "Ngozi" })], canMark: true });
    // Two people marked the door: both are named.
    expect(screen.getByText("In at 20:34 · Jamie, gone at 23:50 · Ngozi")).toBeTruthy();
    // Marked gone, only the last tap can be undone.
    expect(screen.queryByRole("button", { name: "Undo: The Kelvin Reelers marked in" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Undo: The Kelvin Reelers marked gone" }));
    expect(gone.api.undo).toHaveBeenCalledWith(expect.objectContaining({ id: BAND }), "left");
    await act(async () => { await Promise.resolve(); });
    cleanup();

    // One person both times: named once.
    show({ arrivals: [arrival({ arrivedAt: at("20:34"), arrivedByName: "Jamie", leftAt: at("23:50"), leftByName: "Jamie" })] });
    expect(screen.getByText("In at 20:34, gone at 23:50 · Jamie")).toBeTruthy();
  });

  it("keeps the keyboard on the supplier when Arrived gives way to Gone, and says it was done", async () => {
    const tapped = deferred<ArrivalOutcome>();
    const { props, view } = show({ arrivals: [arrival()], canMark: true, api: actions({ step: vi.fn(() => tapped.promise) }) });
    const button = screen.getByRole("button", { name: arrivedButton("The Kelvin Reelers") });
    button.focus();
    fireEvent.click(button);
    // The board holds the supplier as now in before the tap's promise settles.
    view.rerender(<SuppliersSection {...props} arrivals={[arrival({ arrivedAt: at("20:40"), arrivedByName: "Jamie" })]} />);
    expect(document.activeElement).toBe(document.body);
    await act(async () => { tapped.resolve("saved"); await tapped.promise; });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: goneButton("The Kelvin Reelers") }));
    expect(document.querySelector(".dayboard-sr")?.textContent).toBe("The Kelvin Reelers marked in.");
  });

  it("calls a supplier nobody has marked in late, in copper, only on today's board while expected", () => {
    show({ arrivals: [arrival()], nowMs: Date.parse(at("20:41")) });
    expect(screen.getByText("Not marked in yet").className).toContain("is-late");
    cleanup();
    // Not yet ten minutes past due: nothing is said.
    show({ arrivals: [arrival()], nowMs: Date.parse(at("20:35")) });
    expect(screen.queryByText(/marked in/u)).toBeNull();
    cleanup();
    // Past the time they were to leave, it is a plain fact, not a call to the door.
    show({ arrivals: [arrival()], nowMs: Date.parse(at("01:00", "15")) });
    expect(screen.getByText("Not marked in").className).not.toContain("is-late");
    cleanup();
    // On another day's board, a week on.
    show({ arrivals: [arrival()], nowMs: Date.parse(at("12:00", "21")), today: false });
    expect(screen.getByText("Not marked in").className).not.toContain("is-late");
  });

  it("calls nobody late in copper from a read that has since failed: it says what was last read", () => {
    show({ arrivals: [arrival()], nowMs: Date.parse(at("20:41")), canMark: true, api: actions({ status: "failed" }) });
    expect(screen.queryByText("Not marked in yet")).toBeNull();
    expect(screen.getByText("Not marked in").className).not.toContain("is-late");
    expect(marksOf(screen.getByRole("region", { name: "Suppliers" }))).toEqual(["Suppliers: as read at 13:05"]);
    // The door can still be marked: the server keeps the first tap.
    expect(screen.getByRole("button", { name: arrivedButton("The Kelvin Reelers") })).toBeTruthy();
  });

  it("lists the board's own night, not the small hours of the night before, and names the day of one still at the door", () => {
    // Saturday's board at 00:20 on Sunday: its read holds Saturday 00:30 (Friday's
    // night, never marked) and Sunday 00:30 (Saturday's own night).
    const lastNight = arrival({ id: FLOWERS, supplierName: "Overnight security", arrivesAt: at("00:30"), leavesBy: null, entrance: null });
    const tonight = arrival({ supplierName: "Overnight security", arrivesAt: at("00:30", "15"), leavesBy: null, entrance: null });
    const { api } = show({ arrivals: [lastNight, tonight], nowMs: Date.parse(at("00:20", "15")), canMark: true });
    const door = screen.getAllByRole("button", { name: arrivedButton("Overnight security") });
    expect(door).toHaveLength(1);
    expect(screen.getAllByText(/^From 00:30/u).map((line) => line.textContent)).toEqual(["From 00:30"]);
    fireEvent.click(door[0] ?? document.body);
    expect(api.step).toHaveBeenCalledWith(expect.objectContaining({ id: BAND }), "arrived");
    cleanup();

    // Marked in last night and not out: still the floor's to mark gone, and its line says when it was due.
    show({ arrivals: [{ ...lastNight, arrivedAt: at("00:35"), arrivedByName: "Elaine" }, tonight], nowMs: Date.parse(at("00:20", "15")), canMark: true });
    expect(screen.getByText("From 00:30 on Sat 14 Nov")).toBeTruthy();
    expect(screen.getByText("In at 00:35 · Elaine")).toBeTruthy();
    expect(screen.getByText("From 00:30")).toBeTruthy();
    cleanup();

    // Late at the door now, from the night before: listed while they are, with its day.
    show({ arrivals: [arrival({ supplierName: "Govan Hire", arrivesAt: at("03:55"), leavesBy: null, entrance: null })], nowMs: Date.parse(at("04:10")), canMark: true });
    expect(screen.getByText("From 03:55 on Sat 14 Nov")).toBeTruthy();
    expect(screen.getByText("Not marked in yet").className).toContain("is-late");
  });

  it("keeps someone from last night this board marked gone or took back, with their Undo, until the board's day turns", async () => {
    // Overnight security was due on Saturday at 00:30 (Friday's night) and is
    // in. On Saturday's board at 08:00 the floor marks them gone.
    const inside = arrival({ id: FLOWERS, supplierName: "Overnight security", arrivesAt: at("00:30"), leavesBy: null, entrance: null, arrivedAt: at("00:31"), arrivedByName: "Elaine" });
    const gone = { ...inside, leftAt: at("08:00"), leftByName: "Jamie" };
    const { api, props, view } = show({ arrivals: [inside], nowMs: Date.parse(at("08:00")), canMark: true });
    fireEvent.click(screen.getByRole("button", { name: goneButton("Overnight security") }));
    await waitFor(() => { expect(api.step).toHaveBeenCalledWith(expect.objectContaining({ id: FLOWERS }), "left"); });
    // The read comes back with them gone: the row stays, so a mistaken Gone can be taken back.
    view.rerender(<SuppliersSection {...props} arrivals={[gone]} />);
    expect(await screen.findByRole("button", { name: "Undo: Overnight security marked gone" })).toBeTruthy();
    cleanup();

    // A panel drawn afresh that day still lists them: they left on this board's day.
    show({ arrivals: [gone], nowMs: Date.parse(at("08:05")), canMark: true });
    expect(screen.getByRole("button", { name: "Undo: Overnight security marked gone" })).toBeTruthy();
    cleanup();

    // A mistaken Undo of their arrival leaves them listed, to be marked in again.
    const again = show({ arrivals: [inside], nowMs: Date.parse(at("08:00")), canMark: true });
    fireEvent.click(screen.getByRole("button", { name: "Undo: Overnight security marked in" }));
    await waitFor(() => { expect(again.api.undo).toHaveBeenCalledWith(expect.objectContaining({ id: FLOWERS }), "arrived"); });
    again.view.rerender(<SuppliersSection {...again.props} arrivals={[{ ...inside, arrivedAt: null, arrivedByName: null }]} />);
    expect(await screen.findByRole("button", { name: arrivedButton("Overnight security") })).toBeTruthy();
    cleanup();

    // The next board's day lists them no more.
    show({ arrivals: [gone], boardDate: "2026-11-15", nowMs: Date.parse(at("09:00", "15")), canMark: true });
    expect(screen.queryByText("Overnight security")).toBeNull();
  });

  it("asks before taking back an arrival that would move the supplier with their booking, and keeps their row where the answer put them, that board day", async () => {
    // The crew came in on Friday at 08:05; the exhibition was then brought forward a day, so they hold a day's move back.
    const inside = arrival({ id: FLOWERS, supplierName: "Clyde Staging", category: null, arrivesAt: at("08:00"), leavesBy: null, entrance: null, contact: null, note: null,
      arrivedAt: at("08:05"), arrivedByName: "Elaine", heldMoveMs: -24 * 3_600_000 });
    const moved = { ...inside, arrivesAt: at("08:00", "13"), arrivedAt: null, arrivedByName: null, heldMoveMs: 0, revision: 2 };
    const taps: SupplierTaps = new Map();
    const { api, props, view } = show({ arrivals: [inside], nowMs: Date.parse(at("12:00")), canMark: true, taps });
    fireEvent.click(screen.getByRole("button", { name: "Undo: Clyde Staging marked in" }));
    // Asked first, with where they would go; Keep leaves them in.
    const asked = screen.getByRole("group", { name: "Take back Clyde Staging’s arrival?" });
    expect(asked.textContent).toContain("They would then be due Fri 13 Nov at 08:00, with the booking.");
    expect(document.activeElement).toBe(within(asked).getByRole("button", { name: "Keep" }));
    fireEvent.click(within(asked).getByRole("button", { name: "Keep" }));
    expect(api.undo).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Undo: Clyde Staging marked in" }));
    // Taken back: the answer is due on Friday, off the day, and its row stays, saying where they went.
    fireEvent.click(screen.getByRole("button", { name: "Undo: Clyde Staging marked in" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Take back Clyde Staging’s arrival?" })).getByRole("button", { name: "Take back" }));
    await waitFor(() => { expect(api.undo).toHaveBeenCalledWith(expect.objectContaining({ id: FLOWERS }), "arrived"); });
    view.rerender(<SuppliersSection {...props} arrivals={[]} actions={{ ...props.actions, answered: new Map([[FLOWERS, moved]]) }} />);
    expect(within(itemOf("Clyde Staging")).getByText("Not marked in · now due Fri 13 Nov at 08:00, with the booking")).toBeTruthy();
    cleanup();
    // A panel drawn afresh that day keeps it too.
    show({ arrivals: [], nowMs: Date.parse(at("12:10")), canMark: true, taps, api: actions({ answered: new Map([[FLOWERS, moved]]) }) });
    expect(screen.getByText("Clyde Staging")).toBeTruthy();
  });

  it("keeps someone from last night whose arrival this board took back listed in a panel drawn afresh that day, to be marked in again", async () => {
    // Held above the panel for the board's day, as the open forms are.
    const taps: SupplierTaps = new Map();
    const inside = arrival({ id: FLOWERS, supplierName: "Overnight security", arrivesAt: at("00:30"), leavesBy: null, entrance: null, arrivedAt: at("00:31"), arrivedByName: "Elaine" });
    const undone = { ...inside, arrivedAt: null, arrivedByName: null };
    // On Saturday's board at 08:00 the floor takes their arrival back by mistake.
    const first = show({ arrivals: [inside], nowMs: Date.parse(at("08:00")), canMark: true, taps });
    fireEvent.click(screen.getByRole("button", { name: "Undo: Overnight security marked in" }));
    await waitFor(() => { expect(first.api.undo).toHaveBeenCalledWith(expect.objectContaining({ id: FLOWERS }), "arrived"); });
    // The panel closes: another booking is opened.
    cleanup();

    // Opened again that morning: not in, not late, not gone today, and still listed, to be marked in again.
    show({ arrivals: [undone], nowMs: Date.parse(at("08:10")), canMark: true, taps });
    expect(screen.getByRole("button", { name: arrivedButton("Overnight security") })).toBeTruthy();
    cleanup();

    // The next board's day lists them no more.
    show({ arrivals: [undone], boardDate: "2026-11-15", nowMs: Date.parse(at("09:00", "15")), canMark: true, taps });
    expect(screen.queryByText("Overnight security")).toBeNull();
  });

  it("names each day after the time it dates, for a stay that runs into a later night", () => {
    // Due on Saturday at 00:30 (Friday's night), in, and staying until Sunday at 12:30.
    show({ arrivals: [arrival({ id: FLOWERS, supplierName: "Stand crew", arrivesAt: at("00:30"), leavesBy: at("12:30", "15"), entrance: null, arrivedAt: at("00:31"), arrivedByName: "Elaine" })], nowMs: Date.parse(at("08:00")), canMark: true });
    expect(screen.getByText("00:30 on Sat 14 Nov–12:30 on Sun 15 Nov")).toBeTruthy();
  });

  it("names the day of a tap made on another board's day than the one they were due", () => {
    show({ arrivals: [
      arrival({ arrivedAt: at("19:00", "13"), arrivedByName: "Jamie" }),
      arrival({ id: FLOWERS, supplierName: "Thistle & Fern Flowers", arrivesAt: at("23:30"), leavesBy: null, arrivedAt: at("00:20", "15"), arrivedByName: "Ngozi" }),
    ] });
    expect(screen.getByText("In at 19:00 on Fri 13 Nov · Jamie")).toBeTruthy();
    // After midnight is still the same night.
    expect(screen.getByText("In at 00:20 · Ngozi")).toBeTruthy();
  });

  it("lets the office add a supplier on the board's day, a time in the small hours on that night", async () => {
    const { api } = show({ canPlan: true });
    expect(screen.getByText("No suppliers are due today for this booking.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    const form = screen.getByRole("form", { name: "Add a supplier" });
    expect(document.activeElement).toBe(within(form).getByLabelText("Supplier"));
    expect(within(form).getByText("For Sat 14 Nov.")).toBeTruthy();
    fillAdd(form, "  DJ Morven ", "00:30", "02:00");
    // The form says back what it will save, date and all.
    expect(within(form).getByText("Due Sun 15 Nov at 00:30, leaving by 02:00.")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(api.add).toHaveBeenCalled(); });
    expect(api.add).toHaveBeenCalledWith({
      bookingId: SLOT.bookingId, supplierName: "DJ Morven", category: null, arrivesAt: at("00:30", "15"), leavesBy: at("02:00", "15"),
      entrance: null, contact: null, note: null,
    }, expect.stringMatching(/^[0-9a-f-]{36}$/u), expect.objectContaining({ earlierUnanswered: false }));
    await waitFor(() => { expect(screen.queryByRole("form", { name: "Add a supplier" })).toBeNull(); });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a supplier" }));
    await waitFor(() => { expect(document.querySelector(".dayboard-sr")?.textContent).toBe("DJ Morven added."); });
  });

  it("sends one key with every Save of one add form, so a resend adds once, and a new key with the next form", async () => {
    const add = vi.fn((_body: unknown, _key: string): Promise<AddOutcome> => Promise.resolve({ outcome: "unsure", arrival: null }));
    show({ canPlan: true, api: actions({ add }) });
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    const form = screen.getByRole("form", { name: "Add a supplier" });
    fillAdd(form, "Clydeside Kitchen Co.", "15:00");
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await act(async () => { await Promise.resolve(); });
    // The answer was lost: the form stays, and Save again carries the same key.
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await act(async () => { await Promise.resolve(); });
    expect(add).toHaveBeenCalledTimes(2);
    const [first, second] = add.mock.calls;
    expect(first?.[1]).toBe(second?.[1]);
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    const next = screen.getByRole("form", { name: "Add a supplier" });
    fillAdd(next, "Govan Hire", "16:00");
    fireEvent.click(within(next).getByRole("button", { name: "Add" }));
    await act(async () => { await Promise.resolve(); });
    expect(add.mock.calls[2]?.[1]).not.toBe(first?.[1]);
  });

  it("goes on as a change of the supplier already made, when a Save put right since is answered with the first one", async () => {
    // The first Save landed and its answer was lost; the name and the time were
    // put right before Save again, and the server answers with the first add.
    const add = vi.fn(added);
    add.mockResolvedValueOnce({ outcome: "unsure", arrival: null });
    const change = vi.fn(changed);
    const { props, view } = show({ canPlan: true, api: actions({ add, change }) });
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    const form = screen.getByRole("form", { name: "Add a supplier" });
    fillAdd(form, "DJ Morven", "22:00");
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await act(async () => { await Promise.resolve(); });
    const sent = add.mock.calls[0]?.[0];
    if (sent === undefined) throw new Error("expected an add to be sent");
    const made = madeFrom(sent);
    add.mockResolvedValueOnce({ outcome: "saved", arrival: made });
    fillAdd(form, "DJ Morven and band", "22:30");
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    // Not closed on the first one's words: what was put right is still to save.
    const going = await screen.findByRole("form", { name: "Change DJ Morven" });
    expect(within(going).getByLabelText<HTMLInputElement>("Supplier").value).toBe("DJ Morven and band");
    expect(within(going).getByLabelText<HTMLInputElement>("Arrives").value).toBe("22:30");
    expect(within(going).getByRole("status").textContent).toBe("Added, but without your latest changes: check the form, then save again.");
    expect(document.querySelector(".dayboard-sr")?.textContent).toBe("");
    // The second Save knew that the one before it had no answer.
    expect(add.mock.calls.map((call) => call[2].earlierUnanswered)).toEqual([false, true]);
    // On the board now, they are there once: as the form.
    view.rerender(<SuppliersSection {...props} arrivals={[made]} />);
    expect(screen.getAllByRole("form")).toEqual([going]);
    expect(screen.queryByRole("button", { name: "Change DJ Morven" })).toBeNull();
    fireEvent.click(within(going).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(screen.queryByRole("form")).toBeNull(); });
    expect(add).toHaveBeenCalledTimes(2);
    expect(change).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledWith(expect.objectContaining({ id: MADE, bookingId: SLOT.bookingId }), 1,
      expect.objectContaining({ supplierName: "DJ Morven and band", arrivesAt: at("22:30") }), expect.objectContaining({ earlierUnanswered: false }));
    await waitFor(() => { expect(document.querySelector(".dayboard-sr")?.textContent).toBe("DJ Morven and band saved."); });
  });

  it("keeps what is typed while an add is on its way, in the field it is typed in, as a change of the supplier it made", async () => {
    const answer = deferred<AddOutcome>();
    const add = vi.fn((_body: CreateSupplierArrival, _key: string, _form: TypedIn): Promise<AddOutcome> => answer.promise);
    const change = vi.fn(changed);
    const { props, view } = show({ canPlan: true, api: actions({ add, change }) });
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    const form = screen.getByRole("form", { name: "Add a supplier" });
    fillAdd(form, "DJ Morven", "22:00");
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    const note = within(form).getByLabelText<HTMLTextAreaElement>("Note");
    note.focus();
    fireEvent.change(note, { target: { value: "Keys at the desk" } });
    const sent = add.mock.calls[0]?.[0];
    if (sent === undefined) throw new Error("expected an add to be sent");
    const made = madeFrom(sent);
    await act(async () => { answer.resolve({ outcome: "saved", arrival: made }); await answer.promise; });
    const going = screen.getByRole("form", { name: "Change DJ Morven" });
    // The very field, with the keyboard and the place in it.
    expect(within(going).getByLabelText("Note")).toBe(note);
    expect(note.value).toBe("Keys at the desk");
    expect(document.activeElement).toBe(note);
    view.rerender(<SuppliersSection {...props} arrivals={[made]} />);
    expect(document.activeElement).toBe(note);
    fireEvent.click(within(going).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(change).toHaveBeenCalledWith(expect.objectContaining({ id: MADE }), 1, expect.objectContaining({ supplierName: "DJ Morven", note: "Keys at the desk" }), expect.anything()); });
  });

  it("does not take a supplier only just added for one who has left the board, until a read has held them", async () => {
    const answer = deferred<AddOutcome>();
    const add = vi.fn((_body: CreateSupplierArrival, _key: string, _form: TypedIn): Promise<AddOutcome> => answer.promise);
    const noteUnsaved = vi.fn();
    const { props, view } = show({ canPlan: true, api: actions({ add, noteUnsaved }) });
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    const form = screen.getByRole("form", { name: "Add a supplier" });
    fillAdd(form, "DJ Morven", "22:00");
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    fireEvent.change(within(form).getByLabelText("Note"), { target: { value: "Keys at the desk" } });
    const sent = add.mock.calls[0]?.[0];
    if (sent === undefined) throw new Error("expected an add to be sent");
    const made = madeFrom(sent);
    await act(async () => { answer.resolve({ outcome: "saved", arrival: made }); await answer.promise; });
    // The day as last read has not heard of them yet: the form stays.
    expect(screen.getByRole("form", { name: "Change DJ Morven" })).toBeTruthy();
    expect(noteUnsaved).not.toHaveBeenCalled();
    view.rerender(<SuppliersSection {...props} arrivals={[made]} />);
    expect(noteUnsaved).not.toHaveBeenCalled();
    // Held by a read, and then by none: a colleague removed them.
    view.rerender(<SuppliersSection {...props} arrivals={[]} />);
    expect(screen.queryByRole("form")).toBeNull();
    expect(noteUnsaved).toHaveBeenCalledWith(SLOT.bookingId, "DJ Morven", "none");
  });

  it("keeps what is typed while a change is on its way, says that it is not saved, and saves it from the copy just made", async () => {
    const answer = deferred<ArrivalOutcome>();
    const change = vi.fn(changed);
    change.mockReturnValueOnce(answer.promise);
    const { props, view } = show({ arrivals: [arrival()], canPlan: true, api: actions({ change }) });
    fireEvent.click(screen.getByRole("button", { name: "Change The Kelvin Reelers" }));
    const form = screen.getByRole("form", { name: "Change The Kelvin Reelers" });
    fireEvent.change(within(form).getByLabelText("Note"), { target: { value: "Six players" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.change(within(form).getByLabelText("Door"), { target: { value: "the Hutcheson Street door" } });
    // The answer comes with the supplier as they now stand.
    view.rerender(<SuppliersSection {...props} arrivals={[arrival({ revision: 2, note: "Six players" })]} />);
    await act(async () => { answer.resolve("saved"); await answer.promise; });
    expect(within(form).getByLabelText<HTMLInputElement>("Door").value).toBe("the Hutcheson Street door");
    const SAVED_WITHOUT = "Saved, but without your latest changes: check the form, then save again.";
    expect(within(form).getByRole("status").textContent).toBe(SAVED_WITHOUT);
    expect(within(form).queryByRole("group")).toBeNull();
    // Another form asked for over it takes none of that away.
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    expect(within(form).getByRole("status").textContent).toBe(`${SAVED_WITHOUT} Save or cancel this first, then open another.`);
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ id: BAND }), 2,
      expect.objectContaining({ note: "Six players", entrance: "the Hutcheson Street door" }), expect.objectContaining({ earlierUnanswered: false }));
    await waitFor(() => { expect(screen.queryByRole("form")).toBeNull(); });
  });

  it("opens no other form over one that is written in: it says to finish that one, with the keyboard on that sentence, where another Enter saves nothing", () => {
    const FINISH = "Save or cancel this first, then open another.";
    const flowers = arrival({ id: FLOWERS, supplierName: "Thistle & Fern Flowers", arrivesAt: at("15:00"), leavesBy: null });
    const saved = { change: vi.fn(changed), add: vi.fn(added) };
    show({ arrivals: [arrival(), flowers], canPlan: true, api: actions(saved) });
    const press = (name: string): void => {
      const button = screen.getByRole("button", { name });
      button.focus();
      fireEvent.click(button);
    };
    // Nothing typed in it, a form gives way to the next.
    press("Change The Kelvin Reelers");
    press("Change Thistle & Fern Flowers");
    expect(screen.getAllByRole("form").map((one) => one.getAttribute("aria-label"))).toEqual(["Change Thistle & Fern Flowers"]);
    const change = screen.getByRole("form", { name: "Change Thistle & Fern Flowers" });
    fireEvent.change(within(change).getByLabelText("Note"), { target: { value: "Two buckets" } });

    for (const other of ["Change The Kelvin Reelers", "Add a supplier"]) {
      press(other);
      expect(screen.getAllByRole("form")).toEqual([change]);
      expect(within(change).getByLabelText<HTMLTextAreaElement>("Note").value).toBe("Two buckets");
      expect(within(change).getByRole("status").textContent).toBe(FINISH);
      expect(document.activeElement).toBe(within(change).getByRole("status"));
      // The same Enter again, or held down.
      pressEnter();
      expect(saved.change).not.toHaveBeenCalled();
      expect(within(change).getByLabelText<HTMLTextAreaElement>("Note").value).toBe("Two buckets");
    }
    // Taken out again there is nothing to finish, and nothing in the way.
    fireEvent.change(within(change).getByLabelText("Note"), { target: { value: "Five players" } });
    expect(within(change).getByRole("status").textContent).toBe("");
    press("Add a supplier");
    const add = screen.getByRole("form", { name: "Add a supplier" });
    expect(screen.getAllByRole("form")).toEqual([add]);
    fireEvent.change(within(add).getByLabelText("Supplier"), { target: { value: "DJ Morven" } });
    press("Change The Kelvin Reelers");
    expect(screen.getAllByRole("form")).toEqual([add]);
    expect(within(add).getByRole("status").textContent).toBe("Add or cancel this first, then open another.");
    expect(document.activeElement).toBe(within(add).getByRole("status"));
    pressEnter();
    expect(saved.add).not.toHaveBeenCalled();
  });

  it("the keyboard is not taken back while the person types on", () => {
    const flowers = arrival({ id: FLOWERS, supplierName: "Thistle & Fern Flowers", arrivesAt: at("15:00"), leavesBy: null });
    show({ arrivals: [arrival(), flowers], canPlan: true, api: actions({ change: vi.fn(changed) }) });
    fireEvent.click(screen.getByRole("button", { name: "Change Thistle & Fern Flowers" }));
    const form = screen.getByRole("form", { name: "Change Thistle & Fern Flowers" });
    const note = within(form).getByLabelText<HTMLTextAreaElement>("Note");
    fireEvent.change(note, { target: { value: "Two buckets" } });
    fireEvent.click(screen.getByRole("button", { name: "Change The Kelvin Reelers" }));
    expect(document.activeElement).toBe(within(form).getByRole("status"));
    note.focus();
    fireEvent.change(note, { target: { value: "Two buckets o" } });
    fireEvent.change(note, { target: { value: "Two buckets of" } });
    expect(document.activeElement).toBe(note);
  });

  it("the sentence can take the keyboard", () => {
    show({ arrivals: [arrival()], canPlan: true, api: actions({ change: vi.fn(changed) }) });
    fireEvent.click(screen.getByRole("button", { name: "Change The Kelvin Reelers" }));
    expect(within(screen.getByRole("form", { name: "Change The Kelvin Reelers" })).getByRole("status").getAttribute("tabindex")).toBe("-1");
  });

  it("does not say that an add with no answer is not saved when another form is asked for, before and after they are listed", async () => {
    const add = vi.fn((_body: CreateSupplierArrival, _key: string): Promise<AddOutcome> => Promise.resolve({ outcome: "unsure", arrival: null }));
    const { props, view } = show({ arrivals: [arrival()], canPlan: true, api: actions({ add }) });
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    const form = screen.getByRole("form", { name: "Add a supplier" });
    fillAdd(form, "DJ Morven", "22:00");
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await act(async () => { await Promise.resolve(); });
    const sent = add.mock.calls[0]?.[0];
    if (sent === undefined) throw new Error("expected an add to be sent");
    const asksFor = (name: string): void => {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(screen.getAllByRole("form")).toEqual([form]);
      expect(within(form).getByRole("status").textContent).toBe("Add or cancel this first, then open another.");
      expect(screen.getByRole("region", { name: "Suppliers" }).textContent).not.toMatch(/not saved|saved yet/iu);
    };
    // Nobody can tell whether they were added.
    asksFor("Change The Kelvin Reelers");
    // They were: the read that follows lists them above the very form that added them.
    view.rerender(<SuppliersSection {...props} arrivals={[arrival(), madeFrom(sent)]} />);
    asksFor("Change DJ Morven");
  });

  it("opens no other form over one that is being saved, and says to wait only until it is answered", async () => {
    const answer = deferred<ArrivalOutcome>();
    show({ arrivals: [arrival()], canPlan: true, api: actions({ change: vi.fn(() => answer.promise) }) });
    fireEvent.click(screen.getByRole("button", { name: "Change The Kelvin Reelers" }));
    const form = screen.getByRole("form", { name: "Change The Kelvin Reelers" });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    expect(screen.getAllByRole("form")).toEqual([form]);
    expect(within(form).getByRole("status").textContent).toBe("This is still being saved. Wait for its answer first.");
    await act(async () => { answer.resolve("failed"); await answer.promise; });
    expect(within(form).getByRole("status").textContent).toBe("");
  });

  it.each(["Add a supplier", "Change The Kelvin Reelers"])("says whose change is kept, and when its form opens, to a press of “%s” before its supplier is listed", (other) => {
    const KEPT = "Your change to Night porter is kept, and opens here once all the suppliers are read. Save or cancel it then, before you open another.";
    const porter = arrival({ id: FLOWERS, supplierName: "Night porter", arrivesAt: at("00:30", "15"), leavesBy: null, entrance: null });
    const forms = nobodysForms();
    const first = show({ arrivals: [arrival(), porter], canPlan: true, forms });
    const note = (): HTMLTextAreaElement => within(screen.getByRole("form", { name: "Change Night porter" })).getByLabelText<HTMLTextAreaElement>("Note");
    fireEvent.click(screen.getByRole("button", { name: "Change Night porter" }));
    fireEvent.change(note(), { target: { value: "Keys at the desk" } });
    first.view.unmount();
    // The board come back to works to midnight until the night hours are read: nobody due at 00:30 is on it.
    const { props, view } = show({ arrivals: [arrival()], canPlan: true, forms, dayBoundaryHour: 0, boundary: "reading" });
    expect(screen.queryByText(KEPT)).toBeNull();
    const button = screen.getByRole("button", { name: other });
    button.focus();
    fireEvent.click(button);
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.getByText(KEPT).getAttribute("role")).toBe("status");
    expect(document.activeElement).toBe(button);
    // The hours read, and the day with them: the form is as it was left, and the line has gone.
    view.rerender(<SuppliersSection {...props} arrivals={[arrival(), porter]} dayBoundaryHour={4} boundary="known" />);
    expect(note().value).toBe("Keys at the desk");
    expect(screen.queryByText(KEPT)).toBeNull();
  });

  it("says that a change is still being saved, and only that it is kept once no answer came, to a press before the suppliers are read", async () => {
    const answer = deferred<ArrivalOutcome>();
    const forms = nobodysForms();
    const first = show({ arrivals: [arrival()], canPlan: true, forms, api: actions({ change: vi.fn(() => answer.promise) }) });
    fireEvent.click(screen.getByRole("button", { name: "Change The Kelvin Reelers" }));
    const form = screen.getByRole("form", { name: "Change The Kelvin Reelers" });
    fireEvent.change(within(form).getByLabelText("Note"), { target: { value: "Six players" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    first.view.unmount();
    show({ canPlan: true, forms, api: actions({ status: "loading" }) });
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.getByText("Your change to The Kelvin Reelers is still being saved. Wait for its answer first.")).toBeTruthy();
    await act(async () => { answer.resolve("unsure"); await answer.promise; });
    expect(screen.getByText("Your change to The Kelvin Reelers is kept, and opens here once all the suppliers are read. Save or cancel it then, before you open another.")).toBeTruthy();
  });

  it("shows under the row that nothing was left to save, until another form is opened or the supplier changes", async () => {
    const LEFT = "Nothing left to save: The Kelvin Reelers stands as you typed it.";
    const close = async (): Promise<ReturnType<typeof show>> => {
      const shown = show({ arrivals: [arrival()], canPlan: true, api: actions({ change: vi.fn(() => Promise.resolve<ArrivalOutcome>("unsure")) }) });
      fireEvent.click(screen.getByRole("button", { name: "Change The Kelvin Reelers" }));
      const form = screen.getByRole("form", { name: "Change The Kelvin Reelers" });
      fireEvent.change(within(form).getByLabelText("Note"), { target: { value: "Six players" } });
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
      await act(async () => { await Promise.resolve(); });
      shown.view.rerender(<SuppliersSection {...shown.props} arrivals={[arrival({ revision: 2, note: "Six players" })]} />);
      return shown;
    };
    const line = (): HTMLElement => within(itemOf("The Kelvin Reelers")).getByRole("status");
    await close();
    expect(screen.queryByRole("form")).toBeNull();
    expect(line().textContent).toBe(LEFT);
    // For everybody to see, and not in a refusal's colour.
    expect(line().closest(".dayboard-sr")).toBeNull();
    expect(line().classList.contains("is-settled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    expect(screen.queryByText(LEFT)).toBeNull();
    cleanup();

    const { props, view } = await close();
    expect(line().textContent).toBe(LEFT);
    view.rerender(<SuppliersSection {...props} arrivals={[arrival({ revision: 3, note: "Seven players" })]} />);
    expect(line().textContent).toBe("");
  });

  it.each([
    ["was refused", "failed", "none"],
    ["had no answer", "unsure", "unanswered"],
  ] as const)("says of a supplier gone from the board whether a change that %s may have been saved", async (_how, outcome, before) => {
    const noteUnsaved = vi.fn();
    const { props, view } = show({ arrivals: [arrival()], canPlan: true, api: actions({ noteUnsaved, change: vi.fn(() => Promise.resolve<ArrivalOutcome>(outcome)) }) });
    fireEvent.click(screen.getByRole("button", { name: "Change The Kelvin Reelers" }));
    const form = screen.getByRole("form", { name: "Change The Kelvin Reelers" });
    fireEvent.change(within(form).getByLabelText("Note"), { target: { value: "Six players" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await act(async () => { await Promise.resolve(); });
    view.rerender(<SuppliersSection {...props} arrivals={[]} />);
    expect(noteUnsaved).toHaveBeenCalledWith(SLOT.bookingId, "The Kelvin Reelers", before);
  });

  it("says of a supplier gone from the board that the change was saved, when it was answered and more was typed after it", async () => {
    const noteUnsaved = vi.fn();
    const answer = deferred<ArrivalOutcome>();
    const { props, view } = show({ arrivals: [arrival()], canPlan: true, api: actions({ noteUnsaved, change: vi.fn(() => answer.promise) }) });
    fireEvent.click(screen.getByRole("button", { name: "Change The Kelvin Reelers" }));
    const form = screen.getByRole("form", { name: "Change The Kelvin Reelers" });
    fireEvent.change(within(form).getByLabelText("Note"), { target: { value: "Six players" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.change(within(form).getByLabelText("Door"), { target: { value: "the Hutcheson Street door" } });
    await act(async () => { answer.resolve("saved"); await answer.promise; });
    view.rerender(<SuppliersSection {...props} arrivals={[]} />);
    expect(noteUnsaved).toHaveBeenCalledWith(SLOT.bookingId, "The Kelvin Reelers", "saved");
  });

  it("keeps an open form and what is typed in it above the panel, so a panel drawn again opens it as it was, for its own day and booking", async () => {
    const forms = nobodysForms();
    const add = vi.fn((_body: unknown, _key: string): Promise<AddOutcome> => Promise.resolve({ outcome: "unsure", arrival: null }));
    const first = show({ canPlan: true, api: actions({ add }), forms });
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    fillAdd(screen.getByRole("form", { name: "Add a supplier" }), "Night porter", "00:30");
    fireEvent.click(within(screen.getByRole("form", { name: "Add a supplier" })).getByRole("button", { name: "Add" }));
    await act(async () => { await Promise.resolve(); });
    // The board goes, and comes back with the day read again: the keyboard,
    // left with the document, goes back to the form.
    first.view.unmount();
    const again = show({ canPlan: true, api: actions({ add }), forms });
    const form = screen.getByRole("form", { name: "Add a supplier" });
    expect(within(form).getByLabelText<HTMLInputElement>("Supplier").value).toBe("Night porter");
    expect(within(form).getByLabelText<HTMLInputElement>("Arrives").value).toBe("00:30");
    expect(within(form).getByText("Due Sun 15 Nov at 00:30.")).toBeTruthy();
    expect(document.activeElement).toBe(within(form).getByLabelText("Supplier"));
    // Saved again, it is the same add: the key it was first saved with.
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await act(async () => { await Promise.resolve(); });
    expect(add).toHaveBeenCalledTimes(2);
    expect(add.mock.calls[1]?.[1]).toBe(add.mock.calls[0]?.[1]);
    again.view.unmount();
    // Another day's panel for the booking opens nothing typed for this one.
    const sunday = show({ canPlan: true, api: actions({ add }), forms, boardDate: "2026-11-15" });
    expect(screen.queryByRole("form", { name: "Add a supplier" })).toBeNull();
    sunday.view.unmount();
    // Back on its own day it is there again, but leaves the keyboard where it is held.
    const arrows = document.createElement("button");
    document.body.append(arrows);
    arrows.focus();
    const back = show({ canPlan: true, api: actions({ add }), forms });
    expect(screen.getByRole("form", { name: "Add a supplier" })).toBeTruthy();
    expect(document.activeElement).toBe(arrows);
    arrows.remove();
    back.view.unmount();
    // Cancelled, the form is let go.
    show({ canPlan: true, api: actions({ add }), forms });
    fireEvent.click(within(screen.getByRole("form", { name: "Add a supplier" })).getByRole("button", { name: "Cancel" }));
    cleanup();
    show({ canPlan: true, api: actions({ add }), forms });
    expect(screen.queryByRole("form", { name: "Add a supplier" })).toBeNull();
    cleanup();

    // A change keeps what was typed, and goes from the copy it was opened on.
    const change = vi.fn((_arrival: ChangedArrival, _revision: number, _body: unknown): Promise<ArrivalOutcome> => Promise.resolve("saved"));
    const opened = show({ canPlan: true, arrivals: [arrival()], api: actions({ change }), forms });
    fireEvent.click(screen.getByRole("button", { name: "Change The Kelvin Reelers" }));
    fireEvent.change(within(screen.getByRole("form", { name: "Change The Kelvin Reelers" })).getByLabelText("Note"), { target: { value: "Six players" } });
    opened.view.unmount();
    show({ canPlan: true, arrivals: [arrival({ revision: 2, note: "Five players, and a piper" })], api: actions({ change }), forms });
    const changing = screen.getByRole("form", { name: "Change The Kelvin Reelers" });
    expect(within(changing).getByLabelText<HTMLTextAreaElement>("Note").value).toBe("Six players");
    fireEvent.click(within(changing).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(change).toHaveBeenCalledWith(expect.objectContaining({ id: BAND }), 1, expect.objectContaining({ note: "Six players" }), expect.anything()); });
  });

  it("places no time on the board's night until the venue's night hours are read, and says so", async () => {
    // Before the venue's boundary hour arrives the board assumes midnight.
    const { api, props, view } = show({ canPlan: true, boundary: "reading", dayBoundaryHour: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    fillAdd(screen.getByRole("form", { name: "Add a supplier" }), "DJ Morven", "00:30", "02:00");
    expect(within(screen.getByRole("form", { name: "Add a supplier" })).getByText("Reading the venue’s night hours…")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("form", { name: "Add a supplier" })).getByRole("button", { name: "Add" }));
    expect(screen.getByText("The venue’s night hours are not read yet, so these times cannot be placed. Save again in a moment.")).toBeTruthy();
    expect(api.add).not.toHaveBeenCalled();
    // A failed read says so, and still saves nothing.
    view.rerender(<SuppliersSection {...props} boundary="retrying" />);
    expect(screen.getByText("The venue’s night hours could not be read yet; trying again.")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("form", { name: "Add a supplier" })).getByRole("button", { name: "Add" }));
    expect(api.add).not.toHaveBeenCalled();
    // Read: 00:30 is that night's, the next date's.
    view.rerender(<SuppliersSection {...props} boundary="known" dayBoundaryHour={4} />);
    expect(screen.getByText("Due Sun 15 Nov at 00:30, leaving by 02:00.")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("form", { name: "Add a supplier" })).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(api.add).toHaveBeenCalledWith(expect.objectContaining({ arrivesAt: at("00:30", "15") }), expect.any(String), expect.anything()); });
  });

  it("adds from the day shown, not the first day of a booking that spans several", async () => {
    // An exhibition from Friday, opened from Saturday's board.
    const exhibition = { ...SLOT, startsAtMs: Date.parse(at("08:00", "13")) };
    const { api } = show({ slot: exhibition, canPlan: true });
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    const form = screen.getByRole("form", { name: "Add a supplier" });
    fillAdd(form, "Clydeside Kitchen Co.", "22:00", "05:00");
    expect(within(form).getByText("Due Sat 14 Nov at 22:00, leaving by Sun 15 Nov at 05:00.")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(api.add).toHaveBeenCalledWith(expect.objectContaining({ arrivesAt: at("22:00"), leavesBy: at("05:00", "15") }), expect.any(String), expect.anything()); });
  });

  it("asks for a name and a time before it sends anything, in a status line that was there all along", () => {
    const { api } = show({ canPlan: true });
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    const form = screen.getByRole("form", { name: "Add a supplier" });
    // Mounted while empty, so what is put in it is heard.
    const line = within(form).getByRole("status");
    expect(line.textContent).toBe("");
    fireEvent.submit(form);
    expect(line.textContent).toBe("Name the supplier and when they arrive.");
    expect(api.add).not.toHaveBeenCalled();
  });

  it("hides an empty status line from sight only, never from a screen reader", () => {
    const sheet = readFileSync(resolve("src/pages/hallkeeper/day-board.css"), "utf8").replaceAll(/\/\*[\s\S]*?\*\//gu, "");
    const empty = /\.dayboard-supplier-problem:empty\s*\{([^}]*)\}/u.exec(sheet)?.[1] ?? "";
    expect(empty).toContain("clip-path: inset(50%)");
    expect(sheet).not.toMatch(/\.dayboard-supplier-problem[^{]*\{[^}]*display:\s*none/u);
  });

  it("names a time the clocks skip, and saves what it reads instead only once asked again", async () => {
    // Saturday 27 March 2027: the clocks go forward at 01:00 that night.
    const { api } = show({ canPlan: true, boardDate: "2027-03-27", nowMs: Date.parse("2027-03-27T12:00:00.000Z") });
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    const form = screen.getByRole("form", { name: "Add a supplier" });
    fillAdd(form, "The Kelvin Reelers", "20:00", "01:30");
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(within(form).getByText("The clocks go forward that night, so there is no 01:30. It reads 02:30 now; save again to keep it.")).toBeTruthy();
    expect(within(form).getByLabelText<HTMLInputElement>("Leaves by").value).toBe("02:30");
    expect(api.add).not.toHaveBeenCalled();
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(api.add).toHaveBeenCalled(); });
    // 02:30 BST is 01:30 UTC.
    expect(api.add).toHaveBeenCalledWith(expect.objectContaining({ arrivesAt: "2027-03-27T20:00:00.000Z", leavesBy: "2027-03-28T01:30:00.000Z" }), expect.any(String), expect.anything());
  });

  it("names the second 01:30 on the night the clocks go back", () => {
    // Saturday 24 October 2026: at 02:00 BST on the Sunday the clocks go back to 01:00.
    show({ canPlan: true, boardDate: "2026-10-24", nowMs: Date.parse("2026-10-24T12:00:00.000Z") });
    fireEvent.click(screen.getByRole("button", { name: "Add a supplier" }));
    const form = screen.getByRole("form", { name: "Add a supplier" });
    fillAdd(form, "The Kelvin Reelers", "20:30", "01:30");
    expect(within(form).getByText("Due Sat 24 Oct at 20:30, leaving by Sun 25 Oct at 01:30. 01:30 comes twice that night, as the clocks go back; this is the second.")).toBeTruthy();
  });

  it("changes a supplier from the copy the form opened on, not a newer one read since", async () => {
    const { api, props, view } = show({ arrivals: [arrival()], canPlan: true });
    fireEvent.click(screen.getByRole("button", { name: "Change The Kelvin Reelers" }));
    // The minute's read brings a colleague's change while the form is open.
    view.rerender(<SuppliersSection {...props} arrivals={[arrival({ revision: 2, entrance: "the Hutcheson Street door" })]} />);
    const form = screen.getByRole("form", { name: "Change The Kelvin Reelers" });
    expect(within(form).getByLabelText<HTMLInputElement>("Arrives").value).toBe("20:30");
    fireEvent.change(within(form).getByLabelText("Arrives"), { target: { value: "21:00" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(api.change).toHaveBeenCalled(); });
    // Revision 1, the one the form showed: the server refuses it rather than undo the colleague.
    expect(api.change).toHaveBeenCalledWith(expect.objectContaining({ id: BAND }), 1, expect.objectContaining({ arrivesAt: at("21:00"), leavesBy: at("00:45", "15") }), expect.anything());
    await waitFor(() => { expect(screen.queryByRole("form", { name: "Change The Kelvin Reelers" })).toBeNull(); });
    await waitFor(() => { expect(document.querySelector(".dayboard-sr")?.textContent).toBe("The Kelvin Reelers saved."); });
  });

  it("changes a supplier due after midnight on their own night", async () => {
    const { api } = show({ arrivals: [arrival({ supplierName: "DJ Morven", arrivesAt: at("00:30", "15"), leavesBy: at("02:00", "15") })], canPlan: true });
    fireEvent.click(screen.getByRole("button", { name: "Change DJ Morven" }));
    const form = screen.getByRole("form", { name: "Change DJ Morven" });
    fireEvent.change(within(form).getByLabelText("Arrives"), { target: { value: "23:45" } });
    expect(within(form).getByText("Due Sat 14 Nov at 23:45, leaving by Sun 15 Nov at 02:00.")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(api.change).toHaveBeenCalledWith(expect.anything(), 1, expect.objectContaining({ arrivesAt: at("23:45"), leavesBy: at("02:00", "15") }), expect.anything()); });
  });

  it("closes the form when someone changed the supplier first and nothing was typed, and keeps it when the change did not go", async () => {
    const stale = show({ arrivals: [arrival()], canPlan: true, api: actions({ change: vi.fn(() => Promise.resolve<ArrivalOutcome>("stale")) }) });
    fireEvent.click(screen.getByRole("button", { name: "Change The Kelvin Reelers" }));
    fireEvent.click(within(screen.getByRole("form", { name: "Change The Kelvin Reelers" })).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(stale.api.change).toHaveBeenCalled(); });
    // Until the supplier is read again there is nothing newer to show.
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("form", { name: "Change The Kelvin Reelers" })).toBeTruthy();
    stale.view.rerender(<SuppliersSection {...stale.props} arrivals={[arrival({ revision: 2, note: "Four players" })]} />);
    await waitFor(() => { expect(screen.queryByRole("form", { name: "Change The Kelvin Reelers" })).toBeNull(); });
    expect(stale.api.forgetRefusal).toHaveBeenCalledWith(BAND);
    expect(screen.getByText("Nothing left to save: The Kelvin Reelers now shows as it stands.")).toBeTruthy();
    expect(screen.getByText("Siobhan · Four players")).toBeTruthy();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change The Kelvin Reelers" })); });
    cleanup();

    const failed = show({ arrivals: [arrival()], canPlan: true, api: actions({ change: vi.fn(() => Promise.resolve<ArrivalOutcome>("failed")) }) });
    fireEvent.click(screen.getByRole("button", { name: "Change The Kelvin Reelers" }));
    fireEvent.click(within(screen.getByRole("form", { name: "Change The Kelvin Reelers" })).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(failed.api.change).toHaveBeenCalled(); });
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("form", { name: "Change The Kelvin Reelers" })).toBeTruthy();
  });

  it("asks about each box that both changed before it saves again, and saves what was chosen from the newer copy", async () => {
    const change = vi.fn(saved);
    change.mockResolvedValueOnce("stale");
    const { props, view } = show({ arrivals: [arrival()], canPlan: true, api: actions({ change }) });
    fireEvent.click(screen.getByRole("button", { name: "Change The Kelvin Reelers" }));
    const form = screen.getByRole("form", { name: "Change The Kelvin Reelers" });
    const save = within(form).getByRole("button", { name: "Save" });
    fireEvent.change(within(form).getByLabelText("Arrives"), { target: { value: "21:00" } });
    fireEvent.change(within(form).getByLabelText("Contact on the day"), { target: { value: "" } });
    save.focus();
    fireEvent.click(save);
    await waitFor(() => { expect(change).toHaveBeenCalledTimes(1); });
    await act(async () => { await Promise.resolve(); });
    view.rerender(<SuppliersSection {...props} arrivals={[arrival({ revision: 4, arrivesAt: at("20:00"), contact: "Ewan", entrance: "the Hutcheson Street door" })]} />);

    const question = await within(form).findByRole("group", { name: "Not saved yet: this supplier was changed since you opened it. Choose what each of these is to say, then save again." });
    await waitFor(() => { expect(document.activeElement).toBe(question); });
    expect(question.textContent).toContain("ArrivesSaved now20:00Yours21:00");
    expect(question.textContent).toContain("Contact on the daySaved nowEwanYoursNothing");
    expect(within(form).getByLabelText<HTMLInputElement>("Door").value).toBe("the Hutcheson Street door");
    // Neither is saved over the other unread.
    fireEvent.click(save);
    expect(within(form).getByText("Choose what each of these is to say first.")).toBeTruthy();
    expect(change).toHaveBeenCalledTimes(1);

    fireEvent.click(within(question).getByRole("button", { name: "Use what is saved: Contact on the day" }));
    expect(within(form).getByLabelText<HTMLInputElement>("Contact on the day").value).toBe("Ewan");
    fireEvent.click(within(question).getByRole("button", { name: "Keep mine: Arrives" }));
    expect(within(form).queryByRole("group")).toBeNull();
    expect(within(form).queryByText("Choose what each of these is to say first.")).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(save); });
    fireEvent.click(save);
    await waitFor(() => { expect(change).toHaveBeenCalledTimes(2); });
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ id: BAND }), 4,
      expect.objectContaining({ arrivesAt: at("21:00"), contact: "Ewan", entrance: "the Hutcheson Street door" }), expect.anything());
    await waitFor(() => { expect(screen.queryByRole("form", { name: "Change The Kelvin Reelers" })).toBeNull(); });
  });

  it("lets a box it asks about be typed in without taking the keyboard, saves once it says what is saved, and asks nothing from that press on", async () => {
    const change = vi.fn(saved);
    change.mockResolvedValueOnce("stale");
    const { props, view } = show({ arrivals: [arrival()], canPlan: true, api: actions({ change }) });
    fireEvent.click(screen.getByRole("button", { name: "Change The Kelvin Reelers" }));
    const form = screen.getByRole("form", { name: "Change The Kelvin Reelers" });
    const note = within(form).getByLabelText<HTMLTextAreaElement>("Note");
    fireEvent.change(note, { target: { value: "Seven players" } });
    fireEvent.change(within(form).getByLabelText("Contact on the day"), { target: { value: "Morag" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(change).toHaveBeenCalledTimes(1); });
    await act(async () => { await Promise.resolve(); });
    view.rerender(<SuppliersSection {...props} arrivals={[arrival({ revision: 2, note: "Six", contact: "Ewan" })]} />);
    const question = await within(form).findByRole("group");
    await waitFor(() => { expect(document.activeElement).toBe(question); });

    // Letter by letter through what is saved, and past it.
    note.focus();
    for (const value of ["Si", "Six", "Six p"]) {
      fireEvent.change(note, { target: { value } });
      await act(async () => { await Promise.resolve(); });
      expect(document.activeElement).toBe(note);
    }
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(change).toHaveBeenCalledTimes(1);
    fireEvent.change(note, { target: { value: "Six" } });
    fireEvent.change(within(form).getByLabelText("Contact on the day"), { target: { value: "Ewan" } });
    const answer = deferred<ArrivalOutcome>();
    change.mockReturnValueOnce(answer.promise);
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(change).toHaveBeenCalledTimes(2); });
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ id: BAND }), 2, expect.objectContaining({ note: "Six", contact: "Ewan" }), expect.anything());
    // Whether it is saved is that Save's to say: while it is on its way, and when no answer comes.
    expect(within(form).queryByRole("group")).toBeNull();
    expect(within(form).queryByText(/^Not saved yet:/u)).toBeNull();
    await act(async () => { answer.resolve("unsure"); await answer.promise; });
    expect(within(form).getByRole("button", { name: "Save" }).getAttribute("aria-busy")).toBe("false");
    expect(within(form).queryByRole("group")).toBeNull();
    expect(within(form).queryByText(/^Not saved yet:/u)).toBeNull();
  });

  it("leaves a form alone when its supplier is read again and no Save from it was refused", async () => {
    const { props, view } = show({ arrivals: [arrival()], canPlan: true });
    fireEvent.click(screen.getByRole("button", { name: "Change The Kelvin Reelers" }));
    const form = screen.getByRole("form", { name: "Change The Kelvin Reelers" });
    fireEvent.change(within(form).getByLabelText("Note"), { target: { value: "Six players" } });
    view.rerender(<SuppliersSection {...props} arrivals={[arrival({ revision: 2, note: "Four players" })]} />);
    await act(async () => { await Promise.resolve(); });
    expect(within(form).queryByRole("group")).toBeNull();
    expect(within(form).getByLabelText<HTMLTextAreaElement>("Note").value).toBe("Six players");
  });

  it("closes a change whose supplier a colleague removed, and keeps the keyboard and the reason with the booking", async () => {
    const change = vi.fn((): Promise<ArrivalOutcome> => Promise.resolve("gone"));
    const { props, view } = show({ arrivals: [arrival({ supplierName: "Govan Hire" })], canPlan: true, api: actions({ change }) });
    fireEvent.click(screen.getByRole("button", { name: "Change Govan Hire" }));
    fireEvent.click(within(screen.getByRole("form", { name: "Change Govan Hire" })).getByRole("button", { name: "Save" }));
    await act(async () => { await Promise.resolve(); });
    // The removal reaches the board: the supplier goes, and the booking says why.
    view.rerender(<SuppliersSection {...props} arrivals={[]} actions={{
      ...props.actions,
      failures: new Map([[newArrivalKey(SLOT.bookingId), "Couldn’t save that: Govan Hire is no longer on the board."]]),
    }} />);
    expect(screen.queryByRole("form", { name: "Change Govan Hire" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a supplier" }));
    expect(screen.getByText("Couldn’t save that: Govan Hire is no longer on the board.").getAttribute("role")).toBe("status");
    cleanup();

    // The floor taps a supplier removed meanwhile: the panel stays to say so, and keeps the keyboard.
    const step = vi.fn((): Promise<ArrivalOutcome> => Promise.resolve("gone"));
    const floor = show({ arrivals: [arrival({ supplierName: "Govan Hire", arrivesAt: at("11:00"), leavesBy: null })], canMark: true, api: actions({ step }) });
    const tapped = screen.getByRole("button", { name: arrivedButton("Govan Hire") });
    tapped.focus();
    fireEvent.click(tapped);
    floor.view.rerender(<SuppliersSection {...floor.props} arrivals={[]} actions={{
      ...floor.props.actions,
      failures: new Map([[newArrivalKey(SLOT.bookingId), "Couldn’t mark that: Govan Hire is no longer on the board."]]),
    }} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText("Couldn’t mark that: Govan Hire is no longer on the board.")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Suppliers" }));
  });

  it("closes a change whose supplier the board's read no longer holds, before Save, says so against the booking and keeps the keyboard", async () => {
    const noteUnsaved = vi.fn();
    const { api, props, view } = show({ arrivals: [arrival({ supplierName: "Govan Hire" })], canPlan: true, api: actions({ noteUnsaved }) });
    fireEvent.click(screen.getByRole("button", { name: "Change Govan Hire" }));
    const note = within(screen.getByRole("form", { name: "Change Govan Hire" })).getByLabelText("Note");
    note.focus();
    fireEvent.change(note, { target: { value: "Two vans" } });
    // A colleague removes them at another desk, and the minute's read lands without them.
    view.rerender(<SuppliersSection {...props} arrivals={[]} />);
    expect(screen.queryByRole("form", { name: "Change Govan Hire" })).toBeNull();
    // Nothing was sent; why it was not saved is said against the booking.
    expect(api.change).not.toHaveBeenCalled();
    expect(noteUnsaved).toHaveBeenCalledWith(SLOT.bookingId, "Govan Hire", "none");
    expect(noteUnsaved).toHaveBeenCalledTimes(1);
    // And the keyboard goes to "Add a supplier", not the page.
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a supplier" })); });
    // A failed read says nothing about who left: the form opened on what was last read stays.
    cleanup();
    const failed = show({ arrivals: [arrival({ supplierName: "Govan Hire" })], canPlan: true, api: actions({ noteUnsaved }) });
    fireEvent.click(screen.getByRole("button", { name: "Change Govan Hire" }));
    failed.view.rerender(<SuppliersSection {...failed.props} arrivals={[]} actions={{ ...failed.props.actions, status: "loading" }} />);
    expect(noteUnsaved).toHaveBeenCalledTimes(1);
  });

  it("leaves a change whose Save is out to that Save's answer when a read drops the supplier first", async () => {
    const answer = deferred<ArrivalOutcome>();
    const noteUnsaved = vi.fn();
    const { props, view } = show({ arrivals: [arrival({ supplierName: "Govan Hire" })], canPlan: true, api: actions({ change: vi.fn(() => answer.promise), noteUnsaved }) });
    fireEvent.click(screen.getByRole("button", { name: "Change Govan Hire" }));
    fireEvent.click(within(screen.getByRole("form", { name: "Change Govan Hire" })).getByRole("button", { name: "Save" }));
    view.rerender(<SuppliersSection {...props} arrivals={[]} />);
    // The Save's own answer says what became of it, once: not a second word from the read.
    await act(async () => { answer.resolve("gone"); await answer.promise; });
    expect(screen.queryByRole("form", { name: "Change Govan Hire" })).toBeNull();
    expect(noteUnsaved).not.toHaveBeenCalled();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a supplier" })); });
  });

  it("keeps a change on a supplier due after midnight while the venue's night hours are unread, as the day is read to midnight alone until then", () => {
    const porter = arrival({ id: FLOWERS, supplierName: "Night porter", arrivesAt: at("00:30", "15"), leavesBy: null, entrance: null });
    const noteUnsaved = vi.fn();
    const booking = { startsAtMs: Date.parse(at("18:00")), endsAtMs: Date.parse(at("01:00", "15")) };
    const api = actions({ noteUnsaved, ofBooking: { bookingId: SLOT.bookingId, status: "ready", arrivals: [porter], booking } });
    const { props, view } = show({ arrivals: [porter], canPlan: true, api });
    const note = (): HTMLTextAreaElement => within(screen.getByRole("form", { name: "Change Night porter" })).getByLabelText<HTMLTextAreaElement>("Note");
    fireEvent.click(screen.getByRole("button", { name: "Change Night porter" }));
    fireEvent.change(note(), { target: { value: "Keys at the desk" } });
    // The board left and come back to: it works to midnight until the hours are read, and between two tries at them.
    for (const boundary of ["reading", "retrying"] as const) {
      view.rerender(<SuppliersSection {...props} arrivals={[]} dayBoundaryHour={0} boundary={boundary} />);
      expect(noteUnsaved).not.toHaveBeenCalled();
    }
    // Read, and the day with them: the form is as it was left.
    view.rerender(<SuppliersSection {...props} />);
    expect(note().value).toBe("Keys at the desk");
    // A read to the venue's own hour that no longer holds them does close it.
    view.rerender(<SuppliersSection {...props} arrivals={[]} actions={{ ...api, ofBooking: { bookingId: SLOT.bookingId, status: "ready", arrivals: [], booking } }} />);
    expect(noteUnsaved).toHaveBeenCalledTimes(1);
  });

  it("keeps a change open while its supplier is still read, after their row would have left the list", () => {
    // Last night's porter, due on Saturday at 03:00 and never marked in, is
    // late on Saturday's board until 06:00; the office opens their Change at 05:59.
    const porter = arrival({ id: FLOWERS, supplierName: "Night porter", arrivesAt: at("03:00"), leavesBy: null, entrance: null });
    const noteUnsaved = vi.fn();
    const { props, view } = show({ arrivals: [porter], canPlan: true, nowMs: Date.parse(at("05:59")), api: actions({ noteUnsaved }) });
    fireEvent.click(screen.getByRole("button", { name: "Change Night porter" }));
    fireEvent.change(within(screen.getByRole("form", { name: "Change Night porter" })).getByLabelText("Note"), { target: { value: "Keys at the desk" } });
    // 06:00: no longer late, but still in the board's read, so the form and what is typed stay.
    view.rerender(<SuppliersSection {...props} nowMs={Date.parse(at("06:00"))} />);
    const form = screen.getByRole("form", { name: "Change Night porter" });
    expect(within(form).getByLabelText<HTMLTextAreaElement>("Note").value).toBe("Keys at the desk");
    expect(noteUnsaved).not.toHaveBeenCalled();
    // Cancelled, the row goes with it: it was there for the form.
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Night porter")).toBeNull();
  });

  it("keeps the form of a supplier whose change is refused as stale, and their row that board day when only the form was keeping it", async () => {
    // Last night's porter, due on Saturday at 03:00 and never marked in, is
    // late until 06:00; the office opens their Change at 05:59.
    const porter = arrival({ id: FLOWERS, supplierName: "Night porter", arrivesAt: at("03:00"), leavesBy: null, entrance: null });
    const answer = deferred<ArrivalOutcome>();
    const taps: SupplierTaps = new Map();
    const { props, view } = show({ arrivals: [porter], canPlan: true, nowMs: Date.parse(at("05:59")), taps, api: actions({ change: vi.fn(() => answer.promise) }) });
    fireEvent.click(screen.getByRole("button", { name: "Change Night porter" }));
    fireEvent.change(within(screen.getByRole("form", { name: "Change Night porter" })).getByLabelText("Note"), { target: { value: "Keys at the desk" } });
    // 06:02: no longer late; a colleague changed the porter at another desk meanwhile, so Save is refused.
    view.rerender(<SuppliersSection {...props} nowMs={Date.parse(at("06:02"))} />);
    fireEvent.click(within(screen.getByRole("form", { name: "Change Night porter" })).getByRole("button", { name: "Save" }));
    const refusal = "Couldn’t save that: it has changed since you opened it.";
    await act(async () => { answer.resolve("stale"); await answer.promise; });
    view.rerender(<SuppliersSection {...props} nowMs={Date.parse(at("06:02"))} actions={{ ...props.actions, failures: new Map([[FLOWERS, refusal]]) }} />);
    // The form stays with what was typed, and why beneath it.
    const form = screen.getByRole("form", { name: "Change Night porter" });
    expect(within(form).getByLabelText<HTMLTextAreaElement>("Note").value).toBe("Keys at the desk");
    expect(screen.getByText(refusal)).toBeTruthy();
    // Let go, the row stays, as it now stands, and the keyboard on its Change.
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(within(itemOf("Night porter")).getByRole("status").textContent).toBe(refusal);
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change Night porter" })); });
    cleanup();
    // Kept above the panel for the board's day: a panel drawn afresh still holds it.
    show({ arrivals: [porter], canPlan: true, nowMs: Date.parse(at("06:10")), taps });
    expect(screen.getByText("Night porter")).toBeTruthy();
  });

  it("keeps the row of a supplier whose removal is refused as stale when only the late window was keeping it", async () => {
    const porter = arrival({ id: FLOWERS, supplierName: "Night porter", arrivesAt: at("03:00"), leavesBy: null, entrance: null });
    const answer = deferred<ArrivalOutcome>();
    const { props, view } = show({ arrivals: [porter], canPlan: true, nowMs: Date.parse(at("05:59")), api: actions({ remove: vi.fn(() => answer.promise) }) });
    fireEvent.click(screen.getByRole("button", { name: "Remove Night porter" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Remove Night porter?" })).getByRole("button", { name: "Remove" }));
    // 06:02: no longer late; a colleague changed the porter meanwhile, so the removal is refused.
    view.rerender(<SuppliersSection {...props} nowMs={Date.parse(at("06:02"))} />);
    await act(async () => { answer.resolve("stale"); await answer.promise; });
    const refusal = "Couldn’t remove that: it has changed since the board last read it, so it now shows as it stands.";
    view.rerender(<SuppliersSection {...props} nowMs={Date.parse(at("06:02"))} actions={{ ...props.actions, failures: new Map([[FLOWERS, refusal]]) }} />);
    expect(within(itemOf("Night porter")).getByRole("status").textContent).toBe(refusal);
  });

  it("says beside the booking a refusal kept against a supplier this panel no longer draws, once the reads stand", () => {
    const sayAgainstBooking = vi.fn();
    const refused = { failures: new Map([[CREW_ID, "Couldn’t save that: it has changed since you opened it."]]), failedAbout: new Map([[CREW_ID, SLOT.bookingId]]) };
    // While the day is read, nothing moves; nor another booking's refusal.
    const { props, view } = show({ canPlan: true, api: actions({ ...refused, status: "loading", sayAgainstBooking }) });
    expect(sayAgainstBooking).not.toHaveBeenCalled();
    view.rerender(<SuppliersSection {...props} actions={{ ...props.actions, status: "ready", failedAbout: new Map([[CREW_ID, "00000000-0000-4000-8000-0000000000b9"]]) }} />);
    expect(sayAgainstBooking).not.toHaveBeenCalled();
    // Read, and the supplier drawn nowhere here: said beside the booking.
    view.rerender(<SuppliersSection {...props} actions={{ ...props.actions, status: "ready" }} />);
    expect(sayAgainstBooking).toHaveBeenCalledWith(CREW_ID);
  });

  it("puts the keyboard back where it came from: Keep and Cancel on what opened them, a removal and the add form on Add a supplier", async () => {
    show({ arrivals: [arrival()], canPlan: true });
    const changeButton = (): HTMLElement => screen.getByRole("button", { name: "Change The Kelvin Reelers" });
    const removeButton = (): HTMLElement => screen.getByRole("button", { name: "Remove The Kelvin Reelers" });
    const addButton = (): HTMLElement => screen.getByRole("button", { name: "Add a supplier" });

    fireEvent.click(removeButton());
    fireEvent.click(within(screen.getByRole("group", { name: "Remove The Kelvin Reelers?" })).getByRole("button", { name: "Keep" }));
    expect(document.activeElement).toBe(removeButton());

    fireEvent.click(changeButton());
    fireEvent.click(within(screen.getByRole("form", { name: "Change The Kelvin Reelers" })).getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(changeButton());

    // An answer brings this one, not a press: the keyboard comes with the button, in the drawing that shows it again.
    fireEvent.click(changeButton());
    const onChange = keyboardAsDrawn(() => screen.queryByRole("button", { name: "Change The Kelvin Reelers" }));
    fireEvent.click(within(screen.getByRole("form", { name: "Change The Kelvin Reelers" })).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(screen.queryByRole("form", { name: "Change The Kelvin Reelers" })).toBeNull(); });
    expect(onChange()).toBe(true);
    expect(document.activeElement).toBe(changeButton());

    fireEvent.click(addButton());
    fireEvent.click(within(screen.getByRole("form", { name: "Add a supplier" })).getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(addButton());

    fireEvent.click(removeButton());
    fireEvent.click(within(screen.getByRole("group", { name: "Remove The Kelvin Reelers?" })).getByRole("button", { name: "Remove" }));
    await act(async () => { await Promise.resolve(); });
    expect(document.activeElement).toBe(addButton());
  });

  it("says why a change failed beside the supplier it is about, and no other", () => {
    show({
      arrivals: [arrival(), arrival({ id: FLOWERS, supplierName: "Thistle & Fern Flowers", arrivesAt: at("15:00"), leavesBy: null })],
      canMark: true,
      canPlan: true,
      api: actions({ failures: new Map([
        [FLOWERS, "Couldn’t mark that: Thistle & Fern Flowers is not due yet."],
        [newArrivalKey("00000000-0000-4000-8000-0000000000b9"), "Couldn’t add that: another booking’s form."],
      ]) }),
    });
    expect(within(itemOf("Thistle & Fern Flowers")).getByRole("status").textContent).toBe("Couldn’t mark that: Thistle & Fern Flowers is not due yet.");
    expect(within(itemOf("The Kelvin Reelers")).getByRole("status").textContent).toBe("");
    expect(screen.queryByText("Couldn’t add that: another booking’s form.")).toBeNull();
  });

  it("removes a supplier once asked, and once however fast the tap", async () => {
    const removing = deferred<ArrivalOutcome>();
    const remove = vi.fn(() => removing.promise);
    show({ arrivals: [arrival()], canPlan: true, api: actions({ remove }) });
    fireEvent.click(screen.getByRole("button", { name: "Remove The Kelvin Reelers" }));
    const confirm = screen.getByRole("group", { name: "Remove The Kelvin Reelers?" });
    // The question takes the keyboard to its safe answer.
    expect(document.activeElement).toBe(within(confirm).getByRole("button", { name: "Keep" }));
    const button = within(confirm).getByRole("button", { name: "Remove" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(remove).toHaveBeenCalledTimes(1);
    await act(async () => { removing.resolve("saved"); await removing.promise; });
    expect(document.querySelector(".dayboard-sr")?.textContent).toBe("The Kelvin Reelers removed.");
  });

  it("says it is reading the suppliers, to the floor too, not that there are none, until the read comes back", () => {
    show({ canPlan: true, api: actions({ status: "loading" }) });
    expect(screen.getByText("Reading the suppliers…")).toBeTruthy();
    expect(screen.queryByText(/No suppliers are/u)).toBeNull();
    cleanup();
    show({ canMark: true, api: actions({ status: "loading" }) });
    expect(screen.getByText("Reading the suppliers…")).toBeTruthy();
    cleanup();
    // Read, with none for this booking: the floor's panel says nothing at all.
    show({ canMark: true });
    expect(screen.queryByRole("region", { name: "Suppliers" })).toBeNull();
  });

  it("says no supplier is due on the board's day, rather than none for the booking", () => {
    show({ canPlan: true });
    expect(screen.getByText("No suppliers are due today for this booking.")).toBeTruthy();
    cleanup();
    // Next Saturday's board: the stand builder entered on another day is not this day's.
    show({ canPlan: true, today: false, boardDate: "2026-11-21", arrivals: [arrival()] });
    expect(screen.getByText("No suppliers are due for this booking on Sat 21 Nov.")).toBeTruthy();
    expect(screen.queryByText("The Kelvin Reelers")).toBeNull();
  });

  it("says when the suppliers could not be read, and shows Try again at work once pressed", () => {
    const api = actions({ status: "failed", readAtMs: null });
    const { props, view } = show({ canMark: true, api });
    expect(screen.getByText("The suppliers could not be read just now.")).toBeTruthy();
    expect(screen.queryByText(/No suppliers are/u)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(api.refresh).toHaveBeenCalled();
    view.rerender(<SuppliersSection {...props} actions={{ ...api, reading: true }} />);
    expect(screen.getByRole("button", { name: "Try again" }).getAttribute("aria-busy")).toBe("true");
  });

  it("moves nothing under the finger when a later read fails: the heading says from when they are", () => {
    const porter = arrival({ id: CREW_ID, supplierName: "Night porter", arrivesAt: at("18:00"), leavesBy: null, arrivedAt: at("17:55"), arrivedByName: "Jamie" });
    const { props, view } = show({ arrivals: [porter, arrival()], canMark: true, canPlan: true });
    const section = screen.getByRole("region", { name: "Suppliers" });
    const before = section.innerHTML;
    view.rerender(<SuppliersSection {...props} actions={{ ...props.actions, status: "failed" }} />);
    expect(marksOf(section)).toEqual(["Suppliers: as read at 13:05"]);
    expect(withoutMarks(section)).toBe(before);
    view.rerender(<SuppliersSection {...props} actions={{ ...props.actions, status: "failed", reading: true }} />);
    expect(withoutMarks(section)).toBe(before);
    cleanup();
    // With nobody due, the office reads the same words, and the floor, which has no section, gets none.
    const office = show({ canPlan: true });
    const none = screen.getByRole("region", { name: "Suppliers" });
    const words = none.innerHTML;
    office.view.rerender(<SuppliersSection {...office.props} actions={{ ...office.props.actions, status: "failed" }} />);
    expect(withoutMarks(none)).toBe(words);
    cleanup();
    const floor = show({ canMark: true });
    expect(floor.view.container.innerHTML).toBe("");
    floor.view.rerender(<SuppliersSection {...floor.props} actions={{ ...floor.props.actions, status: "failed" }} />);
    expect(floor.view.container.innerHTML).toBe("");
  });
});

describe("formsOffTheDay", () => {
  it("lets go of the forms of a booking no longer on the day, saying what a change or a typed add held, and keeps the rest", () => {
    const empty = { supplierName: "", category: "", arrives: "", leaves: "", entrance: "", contact: "", note: "" };
    const forms = nobodysForms();
    const kept = { was: empty, sent: [], stale: false, asked: [], unsaved: null, awaited: false, saving: false };
    supplierFormsKept.change(forms.person, forms.venueId, () => new Map([
      ["2026-11-14|a", { ...kept, form: { kind: "change", id: BAND, revision: 1, name: "Govan Hire" }, draft: null, boardDate: "2026-11-14", bookingId: "a", bookingTitle: "Wedding" }],
      ["2026-11-14|b", { ...kept, form: { kind: "add", key: "k1" }, draft: { ...empty, supplierName: "Ferry Road Cakes" }, boardDate: "2026-11-14", bookingId: "b", bookingTitle: "Lunch" }],
      ["2026-11-14|c", { ...kept, form: { kind: "add", key: "k2" }, draft: { ...empty, note: "  " }, boardDate: "2026-11-14", bookingId: "c", bookingTitle: "Supper" }],
      ["2026-11-14|d", { ...kept, form: { kind: "add", key: "k3" }, draft: { ...empty, note: "Side door" }, boardDate: "2026-11-14", bookingId: "d", bookingTitle: "Talk" }],
      ["2026-11-14|e", { ...kept, form: { kind: "change", id: FLOWERS, revision: 2, name: "Thistle & Fern" }, draft: null, boardDate: "2026-11-14", bookingId: "e", bookingTitle: "Ball" }],
      ["2026-11-15|a", { ...kept, form: { kind: "change", id: BAND, revision: 1, name: "Govan Hire" }, draft: null, boardDate: "2026-11-15", bookingId: "a", bookingTitle: "Wedding" }],
    ]));
    expect(formsOffTheDay(forms, "2026-11-14", new Set(["e"]))).toEqual([
      { boardDate: "2026-11-14", words: "Wedding is no longer on this day, so the change to Govan Hire was not saved." },
      { boardDate: "2026-11-14", words: "Lunch is no longer on this day, so Ferry Road Cakes was not added." },
      { boardDate: "2026-11-14", words: "Talk is no longer on this day, so the supplier being added was not added." },
    ]);
    // Nothing typed was lost with the supper; the ball is still on the day; Sunday's form is Sunday's.
    expect([...supplierFormsKept.recall(forms.person, forms.venueId)?.keys() ?? []]).toEqual(["2026-11-14|e", "2026-11-15|a"]);
  });

  const empty = { supplierName: "", category: "", arrives: "", leaves: "", entrance: "", contact: "", note: "" };
  const cakes = { ...empty, supplierName: "Ferry Road Cakes", arrives: "15:00" };

  it("says of a form whose Save had no answer that nobody can tell what became of it, by the name it was sent under", () => {
    const forms = nobodysForms();
    const kept = { was: empty, stale: false, asked: [], unsaved: null, awaited: false, saving: false, boardDate: "2026-11-14" };
    supplierFormsKept.change(forms.person, forms.venueId, () => new Map([
      ["2026-11-14|a", { ...kept, form: { kind: "change", id: BAND, revision: 1, name: "Govan Hire" }, draft: { ...empty, note: "Two vans" }, sent: [{ ...empty, note: "Two vans" }], bookingId: "a", bookingTitle: "Wedding" }],
      ["2026-11-14|b", { ...kept, form: { kind: "add", key: "k1" }, draft: { ...cakes, supplierName: "" }, sent: [cakes], bookingId: "b", bookingTitle: "Lunch" }],
      // Answered, and typed in after it: that Save is in, whatever became of the booking.
      ["2026-11-14|c", { ...kept, form: { kind: "change", id: FLOWERS, revision: 1, name: "Thistle & Fern Flowers" }, draft: { ...empty, note: "Three vans" }, sent: [{ ...empty, note: "Two vans" }], unsaved: "saved", bookingId: "c", bookingTitle: "Ball" }],
    ]));
    expect(formsOffTheDay(forms, "2026-11-14", new Set())).toEqual([
      { boardDate: "2026-11-14", words: "Wedding is no longer on this day. No answer came to say that the change to Govan Hire was saved, so nobody can tell from here whether it was. Look at the booking on its own day before you make it again." },
      { boardDate: "2026-11-14", words: "Lunch is no longer on this day. No answer came to say that Ferry Road Cakes was added, so nobody can tell from here whether they were. Look at the booking on its own day before you add them again." },
      { boardDate: "2026-11-14", words: "Ball is no longer on this day. The change to Thistle & Fern Flowers was saved, but not what was typed after it." },
    ]);
    expect(supplierFormsKept.recall(forms.person, forms.venueId)).toBeNull();
  });

  it("leaves a form whose Save is on its way to that Save's answer, and promises no notice for it", () => {
    const forms = nobodysForms();
    const talk = { form: { kind: "add", key: "k1" } as const, was: empty, draft: cakes, sent: [cakes], stale: false, asked: [], unsaved: null, awaited: false, saving: true, boardDate: "2026-11-14", bookingId: "d", bookingTitle: "Talk" };
    supplierFormsKept.change(forms.person, forms.venueId, () => new Map([["2026-11-14|d", talk]]));
    expect(leavesAFormUnsaved(forms, "2026-11-14", "d")).toBe(false);
    expect(formsOffTheDay(forms, "2026-11-14", new Set())).toEqual([]);
    expect(supplierFormsKept.recall(forms.person, forms.venueId)?.get("2026-11-14|d")).toBe(talk);
    // It ended without going in, as far as is known: the day read again lets the form go, with words.
    supplierFormsKept.change(forms.person, forms.venueId, () => new Map([["2026-11-14|d", { ...talk, saving: false }]]));
    expect(leavesAFormUnsaved(forms, "2026-11-14", "d")).toBe(true);
    expect(formsOffTheDay(forms, "2026-11-14", new Set())).toHaveLength(1);
    expect(supplierFormsKept.recall(forms.person, forms.venueId)).toBeNull();
  });
});

describe("SuppliersSection: a supplier due on a day the booking does not cover", () => {
  // A fair from Friday 09:00 to Saturday 23:30 whose Friday was dropped: the
  // start alone moved, so the build crew kept Friday (Blake, 7 December 2026).
  const FAIR = { bookingId: SLOT.bookingId, startsAtMs: Date.parse(at("09:00")), endsAtMs: Date.parse(at("23:30")) } as DayBoardSlot;
  const CREW = "00000000-0000-4000-8000-0000000005c1";
  const crew = arrival({ id: CREW, supplierName: "Clyde Staging", category: "staging", arrivesAt: at("10:00", "13"), leavesBy: at("13:00", "13"), entrance: null, contact: null, note: null });
  const ofBooking = (arrivals: readonly SupplierArrival[], bookingId = SLOT.bookingId): SupplierArrivalsApi["ofBooking"] => ({ bookingId, status: "ready", arrivals, booking: null });

  it("names them on the booking's panel, and lets the office put them on the day shown", async () => {
    const { api } = show({ slot: FAIR, arrivals: [arrival()], canPlan: true, api: actions({ ofBooking: ofBooking([crew, arrival()]) }) });
    const item = itemOf("Clyde Staging");
    expect(within(item).getByText("Due Fri 13 Nov at 10:00–13:00, before this booking’s first day")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Due on days this booking does not cover" })).toBeTruthy();
    // The band, due on the day shown, is named once, in its own place.
    expect(screen.getAllByText("The Kelvin Reelers")).toHaveLength(1);
    fireEvent.click(within(item).getByRole("button", { name: "Change Clyde Staging" }));
    const form = screen.getByRole("form", { name: "Change Clyde Staging" });
    // Typed for the day shown, and the form says so before it is saved.
    expect(within(form).getByText("Due Sat 14 Nov at 10:00, leaving by 13:00.")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(api.change).toHaveBeenCalledTimes(1); });
    expect(api.change).toHaveBeenCalledWith(expect.objectContaining({ id: CREW }), 1, expect.objectContaining({ arrivesAt: at("10:00"), leavesBy: at("13:00") }), expect.anything());
  });

  it("names the board day of one due in the small hours, and says whether they fall before the booking or after it", () => {
    // An exhibition from Friday 20:00 to Sunday 18:00 whose start alone moved to Saturday 08:00:
    // its overnight crew, due at Saturday 01:00, is on Friday night's board, which it no longer reaches.
    const exhibition = { bookingId: SLOT.bookingId, startsAtMs: Date.parse(at("08:00")), endsAtMs: Date.parse(at("18:00", "15")) } as DayBoardSlot;
    const overnight = arrival({ id: CREW, supplierName: "Clyde Staging", category: null, arrivesAt: at("01:00"), leavesBy: at("05:00"), entrance: null, contact: null, note: null });
    const after = arrival({ id: FLOWERS, supplierName: "Govan Hire (collection)", category: null, arrivesAt: at("10:00", "16"), leavesBy: null, entrance: null, contact: null, note: null });
    show({ slot: exhibition, canPlan: true, api: actions({ ofBooking: ofBooking([overnight, after]) }) });
    expect(within(itemOf("Clyde Staging")).getByText("Due 01:00–05:00 on Sat 14 Nov (Friday night’s board), before this booking’s first day")).toBeTruthy();
    expect(within(itemOf("Govan Hire (collection)")).getByText("Due Mon 16 Nov at 10:00, after this booking’s last day")).toBeTruthy();
  });

  it("judges the booking's days by the hours its own read found, and offers no Change onto a day the board still shows but the booking has left", () => {
    // The board still has the fair on Saturday (its socket is down); the booking's read has it moved whole to Sunday, the florist with it.
    const sunday = { startsAtMs: Date.parse(at("09:00", "15")), endsAtMs: Date.parse(at("23:30", "15")) };
    const florist = arrival({ id: FLOWERS, supplierName: "Thistle & Fern Flowers", category: null, arrivesAt: at("11:00", "15"), leavesBy: null, entrance: null, contact: null, note: null });
    show({ slot: FAIR, canPlan: true, api: actions({ ofBooking: { bookingId: SLOT.bookingId, status: "ready", arrivals: [crew, florist], booking: sunday } }) });
    // The florist is due on Sunday, which the booking covers as read: not listed as on a day it does not cover.
    expect(screen.queryByText("Thistle & Fern Flowers")).toBeNull();
    // The crew is, before its first day; but Change would put them on Saturday, which it has left.
    const item = itemOf("Clyde Staging");
    expect(within(item).getByText("Due Fri 13 Nov at 10:00–13:00, before this booking’s first day")).toBeTruthy();
    expect(within(item).queryByRole("button", { name: "Change Clyde Staging" })).toBeNull();
    expect(within(item).getByRole("button", { name: "Remove Clyde Staging" })).toBeTruthy();
  });

  it("lets the office remove them", async () => {
    const { api } = show({ slot: FAIR, canPlan: true, api: actions({ ofBooking: ofBooking([crew]) }) });
    fireEvent.click(screen.getByRole("button", { name: "Remove Clyde Staging" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Remove Clyde Staging?" })).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(api.remove).toHaveBeenCalledWith(expect.objectContaining({ id: CREW })); });
  });

  it("tells the floor of them without planning, and names nobody marked in, on a day the booking covers, or of another booking", () => {
    const marked = arrival({ id: FLOWERS, supplierName: "Thistle & Fern Flowers", arrivesAt: at("11:00", "13"), leavesBy: null, arrivedAt: at("11:02", "13"), arrivedByName: "Jamie" });
    const covered = arrival({ id: "00000000-0000-4000-8000-0000000005c2", supplierName: "Govan Hire", arrivesAt: at("15:00"), leavesBy: null });
    show({ slot: FAIR, canMark: true, api: actions({ ofBooking: ofBooking([crew, marked, covered]) }) });
    expect(within(itemOf("Clyde Staging")).queryByRole("button")).toBeNull();
    expect(screen.queryByText("Thistle & Fern Flowers")).toBeNull();
    expect(screen.queryByText("Govan Hire")).toBeNull();
    cleanup();
    show({ slot: FAIR, canPlan: true, api: actions({ ofBooking: ofBooking([crew], "00000000-0000-4000-8000-0000000000b9") }) });
    expect(screen.queryByText("Clyde Staging")).toBeNull();
    cleanup();
    // Which board day a time falls on waits for the venue's night hours.
    show({ slot: FAIR, canPlan: true, boundary: "reading", api: actions({ ofBooking: ofBooking([crew]) }) });
    expect(screen.queryByText("Clyde Staging")).toBeNull();
  });

  it("keeps a change open while the day's read and the booking's, landing apart, disagree about whether the supplier is on the day shown", () => {
    const noteUnsaved = vi.fn();
    // A colleague puts the crew on Saturday: the booking's read has it first.
    const moved = { ...crew, arrivesAt: at("10:00"), leavesBy: at("13:00"), revision: 2 };
    const first = show({ slot: FAIR, canPlan: true, api: actions({ noteUnsaved, ofBooking: ofBooking([crew]) }) });
    fireEvent.click(screen.getByRole("button", { name: "Change Clyde Staging" }));
    first.view.rerender(<SuppliersSection {...first.props} actions={{ ...first.props.actions, ofBooking: ofBooking([moved]) }} />);
    expect(noteUnsaved).not.toHaveBeenCalled();
    first.view.rerender(<SuppliersSection {...first.props} arrivals={[moved]} actions={{ ...first.props.actions, ofBooking: ofBooking([moved]) }} />);
    expect(screen.getByRole("form", { name: "Change Clyde Staging" })).toBeTruthy();
    cleanup();
    // A colleague puts the band on Friday, a day the booking does not cover: the day's read has it first.
    const band = arrival();
    const friday = { ...band, arrivesAt: at("20:30", "13"), leavesBy: at("23:00", "13"), revision: 2 };
    const second = show({ slot: FAIR, canPlan: true, arrivals: [band], api: actions({ noteUnsaved, ofBooking: ofBooking([band]) }) });
    fireEvent.click(screen.getByRole("button", { name: "Change The Kelvin Reelers" }));
    second.view.rerender(<SuppliersSection {...second.props} arrivals={[]} />);
    expect(noteUnsaved).not.toHaveBeenCalled();
    second.view.rerender(<SuppliersSection {...second.props} arrivals={[]} actions={{ ...second.props.actions, ofBooking: ofBooking([friday]) }} />);
    expect(within(screen.getByRole("list", { name: "Due on days this booking does not cover" })).getByRole("form", { name: "Change The Kelvin Reelers" })).toBeTruthy();
    expect(noteUnsaved).not.toHaveBeenCalled();
  });

  it("keeps a change open while the day's bookings are read again, as its booking may be leaving the day, which the page says", () => {
    const noteUnsaved = vi.fn();
    const { props, view } = show({ arrivals: [arrival({ supplierName: "Govan Hire" })], canPlan: true, api: actions({ noteUnsaved }) });
    fireEvent.click(screen.getByRole("button", { name: "Change Govan Hire" }));
    view.rerender(<SuppliersSection {...props} arrivals={[]} dayReading />);
    expect(noteUnsaved).not.toHaveBeenCalled();
    // Read, and the booking still on the day: the supplier left it, and the panel says so.
    view.rerender(<SuppliersSection {...props} arrivals={[]} dayReading={false} />);
    expect(noteUnsaved).toHaveBeenCalledWith(SLOT.bookingId, "Govan Hire", "none");
  });

  it("keeps a change on them while the venue's night hours are unread, when they are not listed", () => {
    const noteUnsaved = vi.fn();
    const { props, view } = show({ slot: FAIR, canPlan: true, api: actions({ noteUnsaved, ofBooking: ofBooking([crew]) }) });
    fireEvent.click(screen.getByRole("button", { name: "Change Clyde Staging" }));
    view.rerender(<SuppliersSection {...props} dayBoundaryHour={0} boundary="reading" />);
    expect(noteUnsaved).not.toHaveBeenCalled();
    view.rerender(<SuppliersSection {...props} />);
    expect(screen.getByRole("form", { name: "Change Clyde Staging" })).toBeTruthy();
  });

  it("keeps a change on them when their booking's first read has failed, which says nothing about who left", () => {
    const noteUnsaved = vi.fn();
    const { props, view } = show({ slot: FAIR, canPlan: true, api: actions({ noteUnsaved, ofBooking: ofBooking([crew]) }) });
    fireEvent.click(screen.getByRole("button", { name: "Change Clyde Staging" }));
    view.rerender(<SuppliersSection {...props} actions={{ ...props.actions, ofBooking: { bookingId: SLOT.bookingId, status: "failed", arrivals: [], booking: null } }} />);
    expect(noteUnsaved).not.toHaveBeenCalled();
    view.rerender(<SuppliersSection {...props} />);
    expect(screen.getByRole("form", { name: "Change Clyde Staging" })).toBeTruthy();
    // One that failed after a read keeps what that read knew: they had left the booking by then.
    const read = { startsAtMs: FAIR.startsAtMs, endsAtMs: FAIR.endsAtMs };
    view.rerender(<SuppliersSection {...props} actions={{ ...props.actions, ofBooking: { bookingId: SLOT.bookingId, status: "failed", arrivals: [], booking: read } }} />);
    expect(noteUnsaved).toHaveBeenCalledTimes(1);
  });

  it("keeps a change on them while their booking's read is read afresh, and closes it with words once a read no longer holds them", () => {
    const noteUnsaved = vi.fn();
    const { props, view } = show({ slot: FAIR, canPlan: true, api: actions({ noteUnsaved, ofBooking: ofBooking([crew]) }) });
    fireEvent.click(screen.getByRole("button", { name: "Change Clyde Staging" }));
    // Read afresh (another booking's panel was open between): until it is in,
    // nothing is said, and the form is there again once it is.
    view.rerender(<SuppliersSection {...props} actions={{ ...props.actions, ofBooking: { bookingId: SLOT.bookingId, status: "loading", arrivals: [], booking: null } }} />);
    expect(noteUnsaved).not.toHaveBeenCalled();
    view.rerender(<SuppliersSection {...props} actions={{ ...props.actions, ofBooking: ofBooking([crew]) }} />);
    expect(screen.getByRole("form", { name: "Change Clyde Staging" })).toBeTruthy();
    // A colleague removed them: the booking's read no longer holds them.
    view.rerender(<SuppliersSection {...props} actions={{ ...props.actions, ofBooking: ofBooking([]) }} />);
    expect(screen.queryByRole("form", { name: "Change Clyde Staging" })).toBeNull();
    expect(noteUnsaved).toHaveBeenCalledWith(SLOT.bookingId, "Clyde Staging", "none");
  });
});
