import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import type { BuildingCheck, BuildingChecksDay, SupplierArrival } from "@omnitwin/types";
import { BuildingSection, type BuildingSuppliers } from "../DayBoardBuilding.js";
import type { BuildingDay } from "../lib/building-day.js";
import { listKey, type BuildingChecksApi, type CheckOutcome } from "../lib/use-building-checks.js";
import type { ArrivalOutcome } from "../lib/use-supplier-arrivals.js";
import { marksOf, withoutMarks } from "./without-marks.js";

// ---------------------------------------------------------------------------
// The building on the board: when it opens and locks up, or what holds it
// across the day's edge; whoever is marked in and not out, with Gone; the
// venue's own checks ticked by the floor, a tick taken back by whoever made
// it or the office; last night's lock-up while it may still be ticked; and
// the office's lists saved from the list the editor opened on, on today's
// board or a later one. While the suppliers are read, or could not be, the
// line says so; one marked gone here stays named, with Undo. What changes
// under the keyboard keeps it in the section, and is said.
// November is on GMT, so these UTC times are the venue's clock.
// ---------------------------------------------------------------------------

afterEach(() => { cleanup(); });

const TZ = "Europe/London";
const ms = (time: string, day = "14"): number => Date.parse(`2026-11-${day}T${time}:00.000Z`);
const JAMIE = "00000000-0000-4000-8000-0000000000f1";
const ELAINE = "00000000-0000-4000-8000-0000000000f2";
const NOW = ms("15:00");

function check(id: string, kind: BuildingCheck["kind"], label: string, mark: BuildingCheck["mark"] = null, retired = false): BuildingCheck {
  return { id: `00000000-0000-4000-8000-00000000000${id}`, kind, label, retired, mark };
}

const tick = (doneAt: string, doneByName = "Jamie", doneByUserId: string | null = JAMIE): BuildingCheck["mark"] => ({ doneAt, doneByUserId, doneByName });

const DAY: BuildingChecksDay = {
  day: "2026-11-14",
  opening: [check("1", "opening", "Alarm unset", tick("2026-11-14T06:52:00.000Z")), check("2", "opening", "Fire exits unlocked and clear")],
  lockup: [check("3", "lockup", "Fire doors shut"), check("4", "lockup", "Alarm set")],
};

const BUILDING: BuildingDay = {
  openBy: { atMs: ms("07:00"), why: "Merchants' Breakfast Briefing sets up" },
  lockUpAfter: { atMs: ms("01:00", "15"), why: "Morrison–Adeyemi wedding clears" },
  lockUpNotBefore: null,
  heldFrom: null,
  heldUntil: null,
  lastNightLockUpAfter: null,
  lastNightLockUpNotBefore: null,
  longHolds: [],
  stillIn: [],
};

const saved = (): Promise<CheckOutcome> => Promise.resolve("saved");

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

/** When the checks and the suppliers were read: 13:05 at the venue. */
const READ_AT = Date.parse("2026-11-14T13:05:00.000Z");

function api(overrides: Partial<BuildingChecksApi> = {}): BuildingChecksApi {
  return {
    status: "ready", reading: false, day: DAY, readAtMs: READ_AT, busy: new Set(), failures: new Map(), rereading: new Map(), refresh: vi.fn(),
    tick: vi.fn(saved), replace: vi.fn(saved), ...overrides,
  };
}

function inside(name: string, arrivedAt: string): SupplierArrival {
  return {
    id: `00000000-0000-4000-8000-0000000007${String(name.length).padStart(2, "0")}`, venueId: "00000000-0000-4000-8000-000000000001",
    bookingId: "00000000-0000-4000-8000-0000000000b1", supplierName: name, category: null, arrivesAt: arrivedAt, leavesBy: null,
    entrance: null, contact: null, note: null, arrivedAt, arrivedByName: "Elaine", leftAt: null, leftByName: null, revision: 1, updatedAt: arrivedAt,
  };
}

const arrived = (): Promise<ArrivalOutcome> => Promise.resolve("saved");

function suppliersApi(overrides: Partial<BuildingSuppliers> = {}): BuildingSuppliers {
  return {
    status: "ready", readAtMs: READ_AT, arrivals: [], earlier: [], busy: new Set(), failures: new Map(),
    step: vi.fn(arrived), undo: vi.fn(arrived), ...overrides,
  };
}

interface Shown {
  readonly building?: BuildingDay;
  readonly api?: BuildingChecksApi;
  readonly lastNight?: { readonly api: BuildingChecksApi; readonly canTick: boolean } | null;
  readonly canTick?: boolean;
  readonly canPlan?: boolean;
  readonly current?: boolean;
  readonly canMark?: boolean;
  readonly userId?: string | null;
  readonly suppliers?: BuildingSuppliers;
  readonly nowMs?: number;
}

function show(shown: Shown, open = true) {
  const props = {
    building: shown.building ?? BUILDING,
    api: shown.api ?? api(),
    lastNight: shown.lastNight ?? null,
    boardDate: "2026-11-14",
    dayBoundaryHour: 4,
    timeZone: TZ,
    nowMs: shown.nowMs ?? NOW,
    userId: shown.userId === undefined ? JAMIE : shown.userId,
    canTick: shown.canTick ?? true,
    tickNote: "Checks are ticked on the day itself, and last night’s the morning after.",
    canPlan: shown.canPlan ?? false,
    current: shown.current ?? true,
    canMark: shown.canMark ?? false,
    suppliers: shown.suppliers ?? suppliersApi(),
  };
  const view = render(<BuildingSection {...props} />);
  if (open) fireEvent.click(screen.getByText("The building"));
  return { props, view };
}

/** What a box is described by, read as one string. */
function description(element: HTMLElement): string {
  return (element.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id !== "")
    .map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
}

/** The stand-in hook's next read, which a case answers as the server would. */
interface Reads {
  read?: (arrivals: readonly SupplierArrival[]) => void;
}

/**
 * The section as the page holds it, with a stand-in for the suppliers' hook:
 * Gone and Undo answer with the arrival as it now stands, which replaces the
 * hook's copy or joins its list, as the hook does; a read replaces the list;
 * and the day's still-in list follows from it.
 */
function WithSuppliers({ start, step, undo, reads }: {
  readonly start: readonly SupplierArrival[];
  readonly step: (arrival: SupplierArrival) => Promise<ArrivalOutcome>;
  readonly undo: (arrival: SupplierArrival) => Promise<ArrivalOutcome>;
  readonly reads?: Reads;
}): ReactElement {
  const [arrivals, setArrivals] = useState(start);
  if (reads !== undefined) reads.read = setArrivals;
  const settle = (arrival: SupplierArrival, leftAt: string | null): void => {
    const now = { ...arrival, leftAt, leftByName: leftAt === null ? null : "Jamie" };
    setArrivals((current) => [...current.filter((item) => item.id !== arrival.id), now]);
  };
  const suppliers = suppliersApi({
    arrivals,
    step: async (arrival) => { const outcome = await step(arrival); if (outcome === "saved") settle(arrival, new Date(NOW).toISOString()); return outcome; },
    undo: async (arrival) => { const outcome = await undo(arrival); if (outcome === "saved") settle(arrival, null); return outcome; },
  });
  const building = { ...BUILDING, stillIn: arrivals.filter((item) => item.arrivedAt !== null && item.leftAt === null) };
  return (
    <BuildingSection building={building} api={api()} boardDate="2026-11-14" dayBoundaryHour={4} timeZone={TZ} nowMs={NOW}
      userId={JAMIE} canTick canPlan={false} canMark suppliers={suppliers} />
  );
}

describe("BuildingSection", () => {
  it("says in one line when the building opens, when it can be locked up, and the checks done", () => {
    show({});
    const section = screen.getByRole("region", { name: "The building" });
    expect(within(section).getByText("Open by 07:00 · Lock up after 01:00, after midnight · opening 1 of 2 · lock-up 0 of 2")).toBeTruthy();
    expect(within(section).getByText("· Merchants' Breakfast Briefing sets up", { exact: false })).toBeTruthy();
  });

  it("says last night's lock-up first until the night is out, with why", () => {
    // Saturday's board on a venue whose day turns at midnight: an exhibition's
    // get-in ran on from Friday's supper to 02:00, which Friday's board could not read.
    const building = { ...BUILDING, lastNightLockUpAfter: { atMs: ms("02:00"), why: "Print fair get-in ends", untilMs: ms("06:00") } };
    show({ building, nowMs: ms("00:30") });
    const section = screen.getByRole("region", { name: "The building" });
    expect(within(section).getByText("Last night: lock up after 02:00 · Open by 07:00 · Lock up after 01:00, after midnight · opening 1 of 2 · lock-up 0 of 2")).toBeTruthy();
    expect(within(section).getByText("· Print fair get-in ends", { exact: false })).toBeTruthy();
    cleanup();
    // Once the night is out, it is no longer said.
    show({ building, nowMs: ms("06:00") });
    expect(screen.queryByText(/Last night: lock up/u)).toBeNull();
  });

  it("says only that the building is not locked up before a time, tonight or last night, when that is all the Diary holds", () => {
    // A late opening of an exhibition running on past tonight: its own hours after it are not on the Diary.
    const exhibition = { title: "Glasgow Trades in Print", fromMs: ms("09:00", "12"), toMs: ms("17:45", "16"), setsUp: true, days: true, provisional: false, startsToday: false, endsToday: false };
    const building = {
      ...BUILDING, lockUpAfter: null, lockUpNotBefore: { atMs: ms("22:00"), why: "Glasgow Trades in Print late opening ends" }, longHolds: [exhibition],
      lastNightLockUpNotBefore: { atMs: ms("01:00"), why: "Glasgow Trades in Print late opening ends", untilMs: ms("06:00") },
    };
    show({ building, nowMs: ms("00:30") });
    const section = screen.getByRole("region", { name: "The building" });
    expect(within(section).getByText("Last night: lock up not before 01:00 · Open by 07:00 · Lock up not before 22:00 · Glasgow Trades in Print runs all day · opening 1 of 2 · lock-up 0 of 2")).toBeTruthy();
    expect(within(section).getByText("Lock up not before 22:00").closest("p")?.textContent).toBe("Lock up not before 22:00 · Glasgow Trades in Print late opening ends");
    expect(within(section).getByText("Last night: lock up not before 01:00").closest("p")?.textContent).toBe("Last night: lock up not before 01:00 · Glasgow Trades in Print late opening ends");
    expect(within(section).getByText("Glasgow Trades in Print runs from Thu 12 Nov to Mon 16 Nov; its daily hours are not on the Diary.")).toBeTruthy();
    expect(within(section).queryByText(/Lock up after/u)).toBeNull();
  });

  it("hands the keyboard to the list, and a failure to its line, when a read takes away the row it was on", async () => {
    const { props, view } = show({});
    act(() => { screen.getByRole("checkbox", { name: "Alarm set" }).focus(); });
    // A colleague took the alarm check off the list; the tick sent meanwhile was refused.
    const failures = new Map([[check("4", "lockup", "").id, "Couldn't tick that: it is no longer on the list."]]);
    view.rerender(<BuildingSection {...props} api={api({ day: { ...DAY, lockup: DAY.lockup.slice(0, 1) }, failures })} />);
    const group = screen.getByRole("group", { name: "Lock-up checks" });
    await waitFor(() => { expect(document.activeElement).toBe(group); });
    expect(within(group).getByText("Couldn't tick that: it is no longer on the list.")).toBeTruthy();
  });

  it("lets a vanished check's failure go at the next change made in the list, and carries none the office's own save took off", async () => {
    const failure = "Couldn't tick that: it is no longer on the list.";
    const alarm = check("4", "lockup", "").id;
    const { props, view } = show({ canPlan: true });
    // A colleague took the alarm check off; the tick sent meanwhile was refused, and its failure went to the list's line.
    view.rerender(<BuildingSection {...props} api={api({ day: { ...DAY, lockup: DAY.lockup.slice(0, 1) }, failures: new Map([[alarm, failure]]) })} />);
    const group = screen.getByRole("group", { name: "Lock-up checks" });
    expect(within(group).getByText(failure)).toBeTruthy();
    // The next tick in the list lets it go.
    fireEvent.click(within(group).getByRole("checkbox", { name: "Fire doors shut" }));
    expect(within(group).queryByText(failure)).toBeNull();
    cleanup();
    // The office's tick on the alarm check was refused; the office then takes the check off and saves.
    const save = deferred<CheckOutcome>();
    const replace = vi.fn<BuildingChecksApi["replace"]>(() => save.promise);
    const failures = new Map([[alarm, failure]]);
    const office = show({ canPlan: true, api: api({ failures, replace }) });
    fireEvent.click(screen.getByRole("button", { name: "Change the lock-up checks" }));
    const form = screen.getByRole("form", { name: "Change the lock-up checks" });
    fireEvent.click(within(form).getByRole("button", { name: "Take off “Alarm set”" }));
    fireEvent.click(within(form).getByRole("button", { name: "Save the list" }));
    await waitFor(() => { expect(replace).toHaveBeenCalled(); });
    // As the hook does, the save's answer settles the list before the save says it landed.
    office.view.rerender(<BuildingSection {...office.props} api={api({ day: { ...DAY, lockup: DAY.lockup.slice(0, 1) }, failures, replace })} />);
    await act(async () => { save.resolve("saved"); await save.promise; });
    const lockup = screen.getByRole("group", { name: "Lock-up checks" });
    expect(within(lockup).queryByText(failure)).toBeNull();
  });

  it("hands the keyboard to the still-in list, and a refused Gone to its line, when a read takes away the row it was on", async () => {
    const clyde = inside("Clyde Staging", "2026-11-13T20:05:00.000Z");
    const flowers = inside("Thistle & Fern Flowers", "2026-11-14T11:31:00.000Z");
    const { props, view } = show({ building: { ...BUILDING, stillIn: [clyde, flowers] }, canMark: true });
    act(() => { screen.getByRole("button", { name: "Mark Clyde Staging gone" }).focus(); });
    // A colleague marked Clyde Staging gone at the other door; the Gone sent here meanwhile was refused.
    const refused = "Couldn't mark that: someone else changed it meanwhile.";
    view.rerender(<BuildingSection {...props} building={{ ...BUILDING, stillIn: [flowers] }} suppliers={suppliersApi({ failures: new Map([[clyde.id, refused]]) })} />);
    const group = screen.getByRole("group", { name: "Marked in, not out" });
    await waitFor(() => { expect(document.activeElement).toBe(group); });
    expect(within(group).getByText(refused)).toBeTruthy();
    // The next tap in the list lets it go.
    fireEvent.click(within(group).getByRole("button", { name: "Mark Thistle & Fern Flowers gone" }));
    expect(within(group).queryByText(refused)).toBeNull();
    await act(async () => { await Promise.resolve(); });
    cleanup();
    // When that read leaves nobody in, the list goes: the keyboard goes on to the lock-up checks, and the refusal is said.
    const alone = show({ building: { ...BUILDING, stillIn: [clyde] }, canMark: true });
    act(() => { screen.getByRole("button", { name: "Mark Clyde Staging gone" }).focus(); });
    alone.view.rerender(<BuildingSection {...alone.props} building={{ ...BUILDING, stillIn: [] }} suppliers={suppliersApi({ failures: new Map([[clyde.id, refused]]) })} />);
    expect(screen.queryByRole("group", { name: "Marked in, not out" })).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("group", { name: "Lock-up checks" })); });
    const section = screen.getByRole("region", { name: "The building" });
    expect(within(section).getAllByRole("status").map((status) => status.textContent)).toContain(refused);
  });

  it("lets the floor tick a check, and says who ticked one and when", () => {
    const { props } = show({});
    const opening = screen.getByRole("group", { name: "Opening checks" });
    expect(within(opening).getByText("Jamie · 06:52")).toBeTruthy();
    fireEvent.click(within(opening).getByRole("checkbox", { name: "Fire exits unlocked and clear" }));
    expect(props.api.tick).toHaveBeenCalledWith(expect.objectContaining({ label: "Fire exits unlocked and clear" }), true);
    // Their own tick is taken back with the same box.
    fireEvent.click(within(opening).getByRole("checkbox", { name: "Alarm unset" }));
    expect(props.api.tick).toHaveBeenCalledWith(expect.objectContaining({ label: "Alarm unset" }), false);
  });

  it("leaves a colleague's tick for them or the office to take back", () => {
    show({ userId: ELAINE });
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Alarm unset" }).disabled).toBe(true);
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Fire exits unlocked and clear" }).disabled).toBe(false);
    cleanup();
    show({ userId: ELAINE, canPlan: true });
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Alarm unset" }).disabled).toBe(false);
  });

  it("says the day a tick was made when it is not the list's own", () => {
    show({ api: api({ day: { ...DAY, opening: [check("1", "opening", "Alarm unset", tick("2026-11-13T16:00:00.000Z"))] } }) });
    expect(screen.getByText("Jamie · 16:00 on Fri 13 Nov")).toBeTruthy();
  });

  it("offers no ticking where the floor may not, and no list changes outside the office", () => {
    show({ canTick: false });
    for (const box of screen.getAllByRole<HTMLInputElement>("checkbox")) expect(box.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: /Change the/u })).toBeNull();
  });

  it("names whoever is marked in and not out, with Gone, even when the checks could not be read", async () => {
    const { props } = show({
      api: api({ status: "failed", day: null }),
      building: { ...BUILDING, stillIn: [inside("Clyde Staging", "2026-11-13T20:05:00.000Z"), inside("Thistle & Fern Flowers", "2026-11-14T11:31:00.000Z")] },
      canMark: true,
    });
    const section = screen.getByRole("region", { name: "The building" });
    expect(within(section).getByText(/2 marked in, not out$/u)).toBeTruthy();
    const still = within(section).getByRole("group", { name: "Marked in, not out" });
    expect(within(still).getByText("Clyde Staging · in at 20:05 on Fri 13 Nov")).toBeTruthy();
    expect(within(still).getByText("Thistle & Fern Flowers · in at 11:31")).toBeTruthy();
    fireEvent.click(within(still).getByRole("button", { name: "Mark Clyde Staging gone" }));
    expect(props.suppliers.step).toHaveBeenCalledWith(expect.objectContaining({ supplierName: "Clyde Staging" }), "left");
    await act(async () => { await Promise.resolve(); });
  });

  it("stays on the board for the floor when there are no checks but the building has times or people in it", () => {
    const empty = api({ day: { day: "2026-11-14", opening: [], lockup: [] } });
    show({ api: empty, building: { ...BUILDING, openBy: null } }, false);
    expect(screen.getByRole("region", { name: "The building" })).toBeTruthy();
    cleanup();
    show({ api: empty, building: { ...BUILDING, openBy: null, lockUpAfter: null, stillIn: [inside("Clyde Staging", "2026-11-13T20:05:00.000Z")] } }, false);
    expect(screen.getByRole("region", { name: "The building" })).toBeTruthy();
    cleanup();
    // With nothing to say at all, the floor's board leaves it out.
    show({ api: empty, building: { ...BUILDING, openBy: null, lockUpAfter: null } }, false);
    expect(screen.queryByRole("region", { name: "The building" })).toBeNull();
  });

  it("names a booking running for days beside the day's own times, and its hours as not on the Diary", () => {
    const exhibition = { title: "Glasgow Trades in Print", fromMs: ms("09:00", "12"), toMs: ms("17:45", "16"), setsUp: true, days: true, provisional: false, startsToday: false, endsToday: false };
    show({ building: { ...BUILDING, longHolds: [exhibition] } });
    expect(screen.getByText("Open by 07:00 · Lock up after 01:00, after midnight · Glasgow Trades in Print runs all day · opening 1 of 2 · lock-up 0 of 2")).toBeTruthy();
    expect(screen.getByText("Glasgow Trades in Print runs from Thu 12 Nov to Mon 16 Nov; its daily hours are not on the Diary.")).toBeTruthy();
    cleanup();
    // On its last day its lock-up is the Diary's, but not its opening: a breakdown that opens the building at 17:00 says nothing of the fair's own morning.
    show({ building: { ...BUILDING, openBy: { atMs: ms("17:00", "16"), why: "Glasgow Trades in Print breakdown begins" }, longHolds: [{ ...exhibition, endsToday: true }] } });
    expect(screen.getByText("Glasgow Trades in Print runs from Thu 12 Nov to Mon 16 Nov; its opening hour today is not on the Diary.")).toBeTruthy();
    cleanup();
    // On its first day its opening is the Diary's, but not its closing.
    show({ building: { ...BUILDING, openBy: null, lockUpAfter: null, longHolds: [{ ...exhibition, startsToday: true }] } });
    expect(screen.getByText("Glasgow Trades in Print runs on to Mon 16 Nov · opening 1 of 2 · lock-up 0 of 2")).toBeTruthy();
    expect(screen.getByText("Glasgow Trades in Print runs from Thu 12 Nov to Mon 16 Nov; its closing hour today is not on the Diary.")).toBeTruthy();
    cleanup();
    // Begun and ended within the one board day, both are.
    show({ building: { ...BUILDING, longHolds: [{ ...exhibition, startsToday: true, endsToday: true }] } });
    expect(screen.getByText("Glasgow Trades in Print runs from Thu 12 Nov to Mon 16 Nov.")).toBeTruthy();
    cleanup();
    show({ building: { ...BUILDING, openBy: null, longHolds: [{ ...exhibition, endsToday: true }] } });
    expect(screen.getByText(/^Lock up after 01:00, after midnight · Glasgow Trades in Print ends today/u)).toBeTruthy();
    cleanup();
    const conference = { title: "Trades conference", fromMs: ms("22:00", "13"), toMs: ms("18:00"), setsUp: true, days: false, provisional: false };
    show({ building: { ...BUILDING, openBy: null, heldFrom: conference } });
    expect(screen.getByText(/^Open since last night · Lock up after 01:00/u)).toBeTruthy();
    expect(screen.getByText("Open since last night: Trades conference sets up through the night.")).toBeTruthy();
    cleanup();
    show({ building: { ...BUILDING, lockUpAfter: null, heldUntil: { ...conference, fromMs: ms("22:00"), toMs: ms("18:00", "15") } } });
    expect(screen.getByText(/^Open by 07:00 · No lock-up tonight/u)).toBeTruthy();
    expect(screen.getByText("No lock-up tonight: Trades conference sets up through the night.")).toBeTruthy();
    cleanup();
    // A provisional booking says so wherever it is named.
    show({ building: { ...BUILDING, longHolds: [{ ...exhibition, title: "Burns weekend", provisional: true }], heldUntil: { ...conference, provisional: true }, lockUpAfter: null } });
    expect(screen.getByText(/· Burns weekend \(provisional\) runs all day ·/u)).toBeTruthy();
    expect(screen.getByText("Burns weekend (provisional) runs from Thu 12 Nov to Mon 16 Nov; its daily hours are not on the Diary.")).toBeTruthy();
    expect(screen.getByText("No lock-up tonight: Trades conference (provisional) sets up through the night.")).toBeTruthy();
  });

  it("puts last night's lock-up on the board while it is not done, ticked against last night", () => {
    const lastNight = api({ day: { day: "2026-11-13", opening: [], lockup: [check("5", "lockup", "Alarm set", tick("2026-11-14T01:10:00.000Z")), check("6", "lockup", "Keys in the safe")] } });
    show({ lastNight: { api: lastNight, canTick: true } });
    expect(screen.getByText(/· last night’s lock-up 1 of 2 ·/u)).toBeTruthy();
    const list = screen.getByRole("group", { name: "Last night’s lock-up, Fri 13 Nov" });
    fireEvent.click(within(list).getByRole("checkbox", { name: "Keys in the safe" }));
    expect(lastNight.tick).toHaveBeenCalledWith(expect.objectContaining({ label: "Keys in the safe" }), true);
    cleanup();
    // Done, it leaves the board.
    const doneNight = api({ day: { day: "2026-11-13", opening: [], lockup: [check("5", "lockup", "Alarm set", tick("2026-11-14T01:10:00.000Z"))] } });
    show({ lastNight: { api: doneNight, canTick: true } });
    expect(screen.queryByRole("group", { name: /Last night’s lock-up/u })).toBeNull();
  });

  it("says why a tick failed beside its own check", () => {
    show({ api: api({ failures: new Map([[check("2", "opening", "").id, "Couldn’t tick that: the server refused it."]]) }) });
    const opening = screen.getByRole("group", { name: "Opening checks" });
    const item = within(opening).getByText("Fire exits unlocked and clear").closest("li");
    if (item === null) throw new Error("no list item");
    expect(within(item).getByRole("status").textContent).toBe("Couldn’t tick that: the server refused it.");
  });

  it("says a building with no checks has none, and asks the office to write its own", () => {
    const empty = api({ day: { day: "2026-11-14", opening: [], lockup: [] } });
    show({ api: empty });
    expect(screen.getByText("No opening checks are set up. The office can write the building’s own.")).toBeTruthy();
    cleanup();
    show({ api: empty, canPlan: true });
    expect(screen.getByText("No opening checks yet. Write the building’s own.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Write the opening checks" })).toBeTruthy();
  });

  it("lets the office rename, move, take off and add checks, and saves the list from the one it opened", async () => {
    const { props, view } = show({ canPlan: true });
    fireEvent.click(screen.getByRole("button", { name: "Change the lock-up checks" }));
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Lock-up checks, 1" }));
    // A colleague's list arrives while the editor is open: the save still names the list it opened on.
    const newer = api({ day: { ...DAY, lockup: [...DAY.lockup, check("7", "lockup", "Keys back in the safe")] }, replace: props.api.replace });
    view.rerender(<BuildingSection {...props} api={newer} />);
    const form = screen.getByRole("form", { name: "Change the lock-up checks" });
    fireEvent.click(within(form).getByRole("button", { name: "Move “Alarm set” up" }));
    fireEvent.change(within(form).getByRole("textbox", { name: "Lock-up checks, 1" }), { target: { value: "Alarm set, all zones" } });
    fireEvent.click(within(form).getByRole("button", { name: "Take off “Fire doors shut”" }));
    // The keyboard stays in the list.
    expect(document.activeElement).toBe(within(form).getByRole("textbox", { name: "Lock-up checks, 1" }));
    fireEvent.click(within(form).getByRole("button", { name: "Add a check" }));
    expect(document.activeElement).toBe(within(form).getByRole("textbox", { name: "Lock-up checks, 2" }));
    fireEvent.change(within(form).getByRole("textbox", { name: "Lock-up checks, 2" }), { target: { value: "Heating off" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save the list" }));
    await waitFor(() => { expect(props.api.replace).toHaveBeenCalled(); });
    expect(props.api.replace).toHaveBeenCalledWith("lockup", [
      { id: check("4", "lockup", "").id, label: "Alarm set, all zones" },
      { label: "Heating off" },
    ], [check("3", "lockup", "").id, check("4", "lockup", "").id]);
    await waitFor(() => { expect(screen.queryByRole("form", { name: "Change the lock-up checks" })).toBeNull(); });
  });

  it("keeps the editor and its typing when someone changed the list first, beside the list as it stands, and saves over that; keeps it when the save did not go", async () => {
    const replace = vi.fn<BuildingChecksApi["replace"]>(() => Promise.resolve<CheckOutcome>("stale"));
    const { props, view } = show({ canPlan: true, api: api({ replace }) });
    fireEvent.click(screen.getByRole("button", { name: "Change the lock-up checks" }));
    const form = screen.getByRole("form", { name: "Change the lock-up checks" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Lock-up checks, 1" }), { target: { value: "Fire doors shut and wedged" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save the list" }));
    await waitFor(() => { expect(replace).toHaveBeenCalledTimes(1); });
    // A colleague had added a check; the read after the refusal brings it.
    view.rerender(<BuildingSection {...props} api={api({ day: { ...DAY, lockup: [...DAY.lockup, check("7", "lockup", "Keys back in the safe")] }, replace })} />);
    expect(await within(form).findByText("Someone else changed this list meanwhile. It now reads:")).toBeTruthy();
    expect(within(form).getByText("Keys back in the safe")).toBeTruthy();
    expect(within(form).getByRole<HTMLInputElement>("textbox", { name: "Lock-up checks, 1" }).value).toBe("Fire doors shut and wedged");
    // Saved again, it goes in over the list as it now stands.
    replace.mockResolvedValueOnce("saved");
    fireEvent.click(within(form).getByRole("button", { name: "Save the list" }));
    await waitFor(() => { expect(replace).toHaveBeenCalledTimes(2); });
    expect(replace.mock.calls[1]?.[2]).toEqual([check("3", "lockup", "").id, check("4", "lockup", "").id, check("7", "lockup", "").id]);
    await waitFor(() => { expect(screen.queryByRole("form", { name: "Change the lock-up checks" })).toBeNull(); });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change the lock-up checks" }));
    cleanup();
    const failed = vi.fn(() => Promise.resolve<CheckOutcome>("failed"));
    show({ canPlan: true, api: api({ replace: failed }) });
    fireEvent.click(screen.getByRole("button", { name: "Change the opening checks" }));
    fireEvent.click(within(screen.getByRole("form", { name: "Change the opening checks" })).getByRole("button", { name: "Save the list" }));
    await waitFor(() => { expect(failed).toHaveBeenCalled(); });
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("form", { name: "Change the opening checks" })).toBeTruthy();
  });

  it("after a refusal, says the list is being read and holds Save until a read lands, and says when that read failed, in one status", async () => {
    const replace = vi.fn<BuildingChecksApi["replace"]>(() => Promise.resolve<CheckOutcome>("stale"));
    const refresh = vi.fn();
    // The hook's words for the refusal, on the list's own line throughout.
    const failures = new Map([[listKey("lockup"), "Couldn’t save the list: someone else changed this list meanwhile."]]);
    const { props, view } = show({ canPlan: true, api: api({ replace, refresh }) });
    fireEvent.click(screen.getByRole("button", { name: "Change the lock-up checks" }));
    const form = screen.getByRole("form", { name: "Change the lock-up checks" });
    const mounted = within(form).getAllByRole("status");
    const save = within(form).getByRole("button", { name: "Save the list" });
    fireEvent.click(save);
    const answered = (rereading?: "reading" | "failed" | "retrying", day = DAY): void => {
      view.rerender(<BuildingSection {...props} api={api({ replace, refresh, failures, day, rereading: new Map(rereading === undefined ? [] : [[listKey("lockup"), rereading]]) })} />);
    };
    // Refused: the read after the refusal is on its way, and the day held is still the list as opened.
    answered("reading");
    const reading = await within(form).findByText("Someone else changed this list meanwhile. Reading it as it now stands…");
    // One status, mounted with the editor, says each step in turn.
    const status = reading.closest("[role=status]");
    expect(status !== null && mounted.includes(status as HTMLElement)).toBe(true);
    expect(status?.querySelector("[data-activity-indicator]")).not.toBeNull();
    expect(within(form).queryByText(/It now reads/u)).toBeNull();
    expect(save.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(save);
    expect(replace).toHaveBeenCalledTimes(1);
    // The list's line agrees with the box.
    const group = screen.getByRole("group", { name: "Lock-up checks" });
    expect(within(group).getByText("Couldn’t save the list: someone else changed this list meanwhile.")).toBeTruthy();
    expect(screen.queryByText(/so it now shows as it stands/u)).toBeNull();
    // That read failed: the same status says so, Try again is offered, and Save still waits.
    answered("failed");
    expect(within(form).getByText("Someone else changed this list meanwhile, and it could not be read just now.")).toBe(status);
    expect(within(form).queryByText(/It now reads/u)).toBeNull();
    const again = within(form).getByRole("button", { name: "Try again" });
    again.focus();
    // A read the board makes by itself (the minute's read) keeps Try again, and the keyboard, at work.
    answered("retrying");
    expect(document.activeElement).toBe(again);
    expect(again.getAttribute("aria-busy")).toBe("true");
    expect(status?.textContent).toBe("Someone else changed this list meanwhile, and it could not be read just now.");
    answered("failed");
    expect(document.activeElement).toBe(again);
    fireEvent.click(again);
    expect(refresh).toHaveBeenCalledTimes(1);
    fireEvent.click(save);
    expect(replace).toHaveBeenCalledTimes(1);
    // Read again, at Try again\x27s asking: it keeps the keyboard, at work.
    answered("retrying");
    expect(document.activeElement).toBe(again);
    expect(again.getAttribute("aria-busy")).toBe("true");
    // A read landed: the list as it now stands, in the same status, and the keyboard on Save, to save again.
    answered(undefined, { ...DAY, lockup: [...DAY.lockup, check("7", "lockup", "Keys back in the safe")] });
    expect(within(form).getByText("Someone else changed this list meanwhile. It now reads:")).toBe(status);
    expect(within(form).getByText("Keys back in the safe")).toBeTruthy();
    expect(save.getAttribute("aria-disabled")).toBe("false");
    await waitFor(() => { expect(document.activeElement).toBe(save); });
  });

  it("holds a list to forty checks, and asks for each check's words before it saves", () => {
    const forty = Array.from({ length: 40 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(100 + index).padStart(12, "0")}`, kind: "opening" as const, label: `Check ${String(index + 1)}`, retired: false, mark: null,
    }));
    const { props } = show({ canPlan: true, api: api({ day: { ...DAY, opening: forty } }) });
    fireEvent.click(screen.getByRole("button", { name: "Change the opening checks" }));
    const form = screen.getByRole("form", { name: "Change the opening checks" });
    fireEvent.click(within(form).getByRole("button", { name: "Add a check" }));
    expect(within(form).getAllByRole("textbox")).toHaveLength(40);
    expect(within(form).getByText("A list holds 40 checks at most.")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Take off “Check 1”" }));
    fireEvent.click(within(form).getByRole("button", { name: "Add a check" }));
    fireEvent.submit(form);
    expect(screen.getByText("Write each check, or take it off.")).toBeTruthy();
    expect(props.api.replace).not.toHaveBeenCalled();
  });

  it("says when the checks could not be read, and shows Try again at work once pressed", () => {
    const { props, view } = show({ api: api({ status: "failed", day: null, readAtMs: null }) });
    expect(screen.getByText("The building’s checks could not be read just now.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(props.api.refresh).toHaveBeenCalled();
    view.rerender(<BuildingSection {...props} api={{ ...props.api, reading: true }} />);
    expect(screen.getByRole("button", { name: "Try again" }).getAttribute("aria-busy")).toBe("true");
  });

  it("says on the line while the suppliers are first read", () => {
    show({ building: { ...BUILDING, stillIn: [] }, suppliers: suppliersApi({ status: "loading", readAtMs: null }) }, false);
    const line = screen.getByText(/reading the suppliers…$/u).closest(".dayboard-building-line");
    expect(line?.textContent).toBe("Open by 07:00 · Lock up after 01:00, after midnight · opening 1 of 2 · lock-up 0 of 2 · reading the suppliers…");
    expect(line?.querySelector("[data-activity-indicator]")).not.toBeNull();
  });

  it("moves nothing, on its line or open, when a later read fails: each heading says from when its part is", () => {
    const stillIn = [inside("Clyde Staging", "2026-11-13T20:05:00.000Z")];
    const { props, view } = show({ building: { ...BUILDING, stillIn }, suppliers: suppliersApi({ earlier: stillIn }), canMark: true, canPlan: true });
    const section = screen.getByRole("region", { name: "The building" });
    const before = section.innerHTML;
    expect(marksOf(section)).toEqual([]);
    view.rerender(<BuildingSection {...props} api={{ ...props.api, status: "failed" }} suppliers={{ ...props.suppliers, status: "failed" }} />);
    expect(marksOf(section)).toEqual([
      "Marked in, not out: as read at 13:05", "Opening checks 1 of 2: as read at 13:05", "Lock-up checks 0 of 2: as read at 13:05",
    ]);
    expect(withoutMarks(section)).toBe(before);
    // Asked for again, and failing again, it stays so.
    view.rerender(<BuildingSection {...props} api={{ ...props.api, status: "failed", reading: true }} suppliers={{ ...props.suppliers, status: "failed" }} />);
    expect(withoutMarks(section)).toBe(before);
  });

  it("says beside its times that suppliers never read are not counted in them, and does not come for them alone", () => {
    const unread = suppliersApi({ status: "failed", readAtMs: null });
    show({ suppliers: unread }, false);
    expect(screen.getByText("Open by 07:00 · Lock up after 01:00, after midnight · opening 1 of 2 · lock-up 0 of 2 · suppliers not counted")).toBeTruthy();
    cleanup();
    // Without a time there is nothing they are missing from.
    show({ building: { ...BUILDING, openBy: null, lockUpAfter: null }, suppliers: unread }, false);
    expect(screen.getByText("opening 1 of 2 · lock-up 0 of 2")).toBeTruthy();
    cleanup();
    const nothing = { ...BUILDING, openBy: null, lockUpAfter: null };
    show({ api: api({ day: { day: "2026-11-14", opening: [], lockup: [] } }), building: nothing, suppliers: unread }, false);
    expect(document.body.textContent).toBe("");
    cleanup();
    show({ api: api({ status: "failed", day: null, readAtMs: null }), building: nothing }, false);
    expect(document.body.textContent).toBe("");
  });

  it("keeps a supplier marked gone here named with Undo, says so, and keeps the keyboard on the row", async () => {
    const clyde = inside("Clyde Staging", "2026-11-13T20:05:00.000Z");
    const flowers = inside("Thistle & Fern Flowers", "2026-11-14T11:31:00.000Z");
    const step = vi.fn(arrived);
    const undo = vi.fn(arrived);
    render(<WithSuppliers start={[clyde, flowers]} step={step} undo={undo} />);
    fireEvent.click(screen.getByText("The building"));
    expect(screen.getByText(/· 2 marked in, not out$/u)).toBeTruthy();
    const still = screen.getByRole("group", { name: "Marked in, not out" });
    const gone = within(still).getByRole("button", { name: "Mark Clyde Staging gone" });
    gone.focus();
    fireEvent.click(gone);
    const back = await within(still).findByRole("button", { name: "Undo: Clyde Staging marked gone" });
    expect(step).toHaveBeenCalledWith(expect.objectContaining({ supplierName: "Clyde Staging" }));
    expect(within(still).getByText("Clyde Staging · in at 20:05 on Fri 13 Nov, gone at 15:00")).toBeTruthy();
    await waitFor(() => { expect(document.activeElement).toBe(back); });
    expect(within(still).getByText("Clyde Staging marked gone.")).toBeTruthy();
    expect(screen.getByText(/· 1 marked in, not out$/u)).toBeTruthy();
    // The wrong row, put back where it was tapped.
    fireEvent.click(back);
    const again = await within(still).findByRole("button", { name: "Mark Clyde Staging gone" });
    expect(undo).toHaveBeenCalledWith(expect.objectContaining({ supplierName: "Clyde Staging" }));
    await waitFor(() => { expect(document.activeElement).toBe(again); });
    expect(within(still).getByText("Clyde Staging no longer marked gone.")).toBeTruthy();
    expect(screen.getByText(/· 2 marked in, not out$/u)).toBeTruthy();
  });

  it("keeps a supplier marked gone here, with Undo, once a read no longer carries them as their booking has been cancelled", async () => {
    const clyde = inside("Clyde Staging", "2026-11-13T20:05:00.000Z");
    const flowers = inside("Thistle & Fern Flowers", "2026-11-14T11:31:00.000Z");
    const undo = vi.fn(arrived);
    const reads: Reads = {};
    render(<WithSuppliers start={[clyde, flowers]} step={vi.fn(arrived)} undo={undo} reads={reads} />);
    fireEvent.click(screen.getByText("The building"));
    const still = screen.getByRole("group", { name: "Marked in, not out" });
    // Gone for Thistle & Fern was meant; the tap landed on Clyde Staging.
    fireEvent.click(within(still).getByRole("button", { name: "Mark Clyde Staging gone" }));
    await within(still).findByRole("button", { name: "Undo: Clyde Staging marked gone" });
    // Clyde's wedding was cancelled: a supplier gone from a booking off the Diary leaves the next read.
    act(() => { reads.read?.([flowers]); });
    expect(within(still).getByText("Clyde Staging · in at 20:05 on Fri 13 Nov, gone at 15:00")).toBeTruthy();
    fireEvent.click(within(still).getByRole("button", { name: "Undo: Clyde Staging marked gone" }));
    // Put back from the Gone the board read, and in again.
    await within(still).findByRole("button", { name: "Mark Clyde Staging gone" });
    expect(undo).toHaveBeenCalledWith(expect.objectContaining({ id: clyde.id, leftAt: new Date(NOW).toISOString() }));
    expect(screen.getByText(/· 2 marked in, not out$/u)).toBeTruthy();
  });

  it("names a supplier once, with one Undo, when marked gone here again after that Gone was taken back elsewhere", async () => {
    const clyde = inside("Clyde Staging", "2026-11-13T20:05:00.000Z");
    const reads: Reads = {};
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      render(<WithSuppliers start={[clyde]} step={vi.fn(arrived)} undo={vi.fn(arrived)} reads={reads} />);
      fireEvent.click(screen.getByText("The building"));
      const still = screen.getByRole("group", { name: "Marked in, not out" });
      fireEvent.click(within(still).getByRole("button", { name: "Mark Clyde Staging gone" }));
      await within(still).findByRole("button", { name: "Undo: Clyde Staging marked gone" });
      // Taken back from the booking's panel, or on another phone: the next read has them in.
      act(() => { reads.read?.([clyde]); });
      fireEvent.click(await within(still).findByRole("button", { name: "Mark Clyde Staging gone" }));
      await within(still).findByRole("button", { name: "Undo: Clyde Staging marked gone" });
      expect(within(still).getAllByRole("listitem")).toHaveLength(1);
      expect(within(still).getAllByRole("button", { name: /Clyde Staging/u })).toHaveLength(1);
      expect(errors.mock.calls.flat().map(String).join(" ")).not.toMatch(/same key/u);
    } finally {
      errors.mockRestore();
    }
  });

  it("offers the lists' changes only on today's board or a later one, never from a past day's list", () => {
    show({ canPlan: true, current: false });
    expect(screen.queryByRole("button", { name: /Change the/u })).toBeNull();
    cleanup();
    show({ canPlan: true, current: false, api: api({ day: { day: "2026-11-14", opening: [], lockup: [] } }) });
    expect(screen.getByText("No opening checks were set up for this day.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Write the/u })).toBeNull();
  });

  it("says last night's lock-up is done once its last check is ticked, and keeps the keyboard in the section", async () => {
    const open = api({ day: { day: "2026-11-13", opening: [], lockup: [check("5", "lockup", "Keys in the safe")] } });
    const { props, view } = show({ lastNight: { api: open, canTick: true } });
    const box = within(screen.getByRole("group", { name: "Last night’s lock-up, Fri 13 Nov" })).getByRole("checkbox", { name: "Keys in the safe" });
    box.focus();
    fireEvent.click(box);
    expect(open.tick).toHaveBeenCalledWith(expect.objectContaining({ label: "Keys in the safe" }), true);
    // The tick lands: the list is done, and leaves.
    const doneNight = api({ day: { day: "2026-11-13", opening: [], lockup: [check("5", "lockup", "Keys in the safe", tick("2026-11-14T05:10:00.000Z"))] } });
    box.blur();
    view.rerender(<BuildingSection {...props} lastNight={{ api: doneNight, canTick: true }} />);
    expect(screen.queryByRole("group", { name: /Last night’s lock-up/u })).toBeNull();
    await waitFor(() => { expect(screen.getByText("Last night’s lock-up is done.")).toBeTruthy(); });
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Lock-up checks" }));
  });

  it("says on the page that last night's lock-up is done, until it is open again or the board moves on", () => {
    const night = (mark: BuildingCheck["mark"]): BuildingChecksApi => api({ day: { day: "2026-11-13", opening: [], lockup: [check("5", "lockup", "Keys in the safe", mark)] } });
    const doneNight = night(tick("2026-11-14T05:10:00.000Z"));
    const { props, view } = show({ lastNight: { api: night(null), canTick: true } });
    expect(screen.queryByText("Last night’s lock-up is done.")).toBeNull();
    view.rerender(<BuildingSection {...props} lastNight={{ api: doneNight, canTick: true }} />);
    const said = screen.getByText("Last night’s lock-up is done.");
    expect([said.className, said.getAttribute("role")]).toEqual(["dayboard-building-said", "status"]);
    // Taken back from the office's own screen, the list stands here again, and the words go.
    view.rerender(<BuildingSection {...props} lastNight={{ api: night(null), canTick: true }} />);
    expect(screen.getByRole("group", { name: "Last night’s lock-up, Fri 13 Nov" })).toBeTruthy();
    expect(screen.queryByText("Last night’s lock-up is done.")).toBeNull();
    // Done again, and then the next day on the board: these words were about the night before.
    view.rerender(<BuildingSection {...props} lastNight={{ api: doneNight, canTick: true }} />);
    expect(screen.getByText("Last night’s lock-up is done.")).toBeTruthy();
    view.rerender(<BuildingSection {...props} boardDate="2026-11-15" lastNight={null} />);
    expect(screen.queryByText("Last night’s lock-up is done.")).toBeNull();
  });

  it("keeps the keyboard on a moved check, and says where it went", () => {
    show({ canPlan: true });
    fireEvent.click(screen.getByRole("button", { name: "Change the lock-up checks" }));
    const form = screen.getByRole("form", { name: "Change the lock-up checks" });
    const down = within(form).getByRole("button", { name: "Move “Fire doors shut” down" });
    down.focus();
    fireEvent.click(down);
    // At the foot of the list its down arrow stops: the keyboard goes to its words.
    expect(document.activeElement).toBe(within(form).getByRole("textbox", { name: "Lock-up checks, 2" }));
    expect(within(form).getByRole<HTMLInputElement>("textbox", { name: "Lock-up checks, 2" }).value).toBe("Fire doors shut");
    expect(within(form).getByText("“Fire doors shut” moved to 2 of 2.")).toBeTruthy();
    const up = within(form).getByRole("button", { name: "Move “Fire doors shut” up" });
    up.focus();
    fireEvent.click(up);
    expect(document.activeElement).toBe(within(form).getByRole("textbox", { name: "Lock-up checks, 1" }));
    // Moved within the list, it keeps the arrow it was moved with.
    fireEvent.click(within(form).getByRole("button", { name: "Add a check" }));
    fireEvent.change(within(form).getByRole("textbox", { name: "Lock-up checks, 3" }), { target: { value: "Keys back in the safe" } });
    const keys = within(form).getByRole("button", { name: "Move “Keys back in the safe” up" });
    keys.focus();
    fireEvent.click(keys);
    expect(document.activeElement).toBe(within(form).getByRole("button", { name: "Move “Keys back in the safe” up" }));
    expect(within(form).getByRole<HTMLInputElement>("textbox", { name: "Lock-up checks, 2" }).value).toBe("Keys back in the safe");
    expect(within(form).getByText("“Keys back in the safe” moved to 2 of 3.")).toBeTruthy();
  });

  it("names a new check by its place, and takes the keyboard to the first check still without words", () => {
    const { props } = show({ canPlan: true });
    fireEvent.click(screen.getByRole("button", { name: "Change the opening checks" }));
    const form = screen.getByRole("form", { name: "Change the opening checks" });
    fireEvent.click(within(form).getByRole("button", { name: "Add a check" }));
    expect(within(form).getByRole("button", { name: "Move new check 3 up" })).toBeTruthy();
    expect(within(form).getByRole("button", { name: "Take off new check 3" })).toBeTruthy();
    within(form).getByRole("button", { name: "Add a check" }).focus();
    fireEvent.submit(form);
    const empty = within(form).getByRole("textbox", { name: "Opening checks, 3" });
    expect(document.activeElement).toBe(empty);
    expect(empty.getAttribute("aria-invalid")).toBe("true");
    expect(description(empty)).toBe("Write each check, or take it off.");
    expect(within(form).getByText("Write each check, or take it off.").getAttribute("role")).toBe("status");
    expect(props.api.replace).not.toHaveBeenCalled();
  });

  it("says once above each list why its boxes do not answer, for everybody and not only for a screen reader", () => {
    const why = "Checks are ticked on the day itself, and last night’s the morning after.";
    show({ canTick: false });
    for (const name of ["Opening checks", "Lock-up checks"]) {
      const list = screen.getByRole("group", { name });
      expect(within(list).getAllByText(why).map((note) => note.className)).toEqual(["dayboard-checks-note"]);
    }
    cleanup();
    // Elaine may tick, and not take back what others ticked: said of the list, however many are theirs.
    const both = api({ day: { ...DAY, opening: [check("1", "opening", "Alarm unset", tick("2026-11-14T06:52:00.000Z")), check("2", "opening", "Fire exits unlocked and clear", tick("2026-11-14T06:55:00.000Z", "Ngozi", "00000000-0000-4000-8000-0000000000aa"))] } });
    const back = "Only whoever ticked a check, or the office, can take it back.";
    show({ userId: ELAINE, api: both });
    expect(screen.getAllByText(back).map((note) => note.className)).toEqual(["dayboard-checks-note"]);
    cleanup();
    // The office may take back anyone's, and Jamie his own: there is nothing to explain.
    show({ userId: ELAINE, canPlan: true, api: both });
    expect(screen.queryByText(back)).toBeNull();
    cleanup();
    show({ userId: JAMIE });
    expect(screen.queryByText(back)).toBeNull();
  });

  it("reads who ticked a check, and why a box cannot be ticked, with the box", () => {
    show({ userId: ELAINE });
    expect(description(screen.getByRole("checkbox", { name: "Alarm unset" }))).toBe("Jamie · 06:52 Only whoever ticked a check, or the office, can take it back.");
    expect(description(screen.getByRole("checkbox", { name: "Fire exits unlocked and clear" }))).toBe("");
    cleanup();
    show({ canTick: false });
    expect(description(screen.getByRole("checkbox", { name: "Fire exits unlocked and clear" }))).toBe("Checks are ticked on the day itself, and last night’s the morning after.");
    expect(description(screen.getByRole("checkbox", { name: "Alarm unset" }))).toBe("Jamie · 06:52 Checks are ticked on the day itself, and last night’s the morning after.");
  });
});
