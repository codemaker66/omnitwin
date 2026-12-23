import { Profiler } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TurnaroundRuleSetting, TurnaroundRulesResponse } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { ChangeoverSettings } from "../ChangeoverSettings.js";

// ---------------------------------------------------------------------------
// The Changeovers section: every room's time in plain words, demo values
// kept with one press, a colleague's newer change shown rather than
// overwritten, removal that says what the Diary falls back to, and a scope
// that already has a time never offered twice.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    retire: vi.fn(),
  },
}));

vi.mock("../../../../api/turnaround-rules.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/turnaround-rules.js")>(),
  listTurnaroundRules: mocks.list,
  createTurnaroundRule: mocks.create,
  updateTurnaroundRule: mocks.update,
  retireTurnaroundRule: mocks.retire,
}));

const VENUE = "00000000-0000-4000-8000-000000000100";
const HALL = "00000000-0000-4000-8000-000000000001";
const SALOON = "00000000-0000-4000-8000-000000000002";

/** Rule ids are UUIDs, as the API sends them: a refusal carrying a rule is
 *  parsed with the shared schema. */
function rule(id: string, spaceId: string | null, eventType: string | null, minutes: number,
  confirmed: Partial<Pick<TurnaroundRuleSetting, "confirmedAt" | "updatedByName">> = {}): TurnaroundRuleSetting {
  return {
    id, venueId: VENUE, spaceId, eventType, name: id, minutes, isActive: true,
    confirmedAt: confirmed.confirmedAt ?? null, updatedByName: confirmed.updatedByName ?? null,
    createdAt: "2026-09-20T09:00:00.000Z", updatedAt: "2026-09-20T09:00:00.000Z",
  };
}

function response(rules: TurnaroundRuleSetting[]): TurnaroundRulesResponse {
  return {
    rules,
    rooms: [{ id: HALL, name: "Grand Hall" }, { id: SALOON, name: "Saloon" }],
    eventTypes: ["wedding", "conference"],
  };
}

const ALL = rule("00000000-0000-4000-8000-00000000a001", null, null, 90);
const HALL_RULE = rule("00000000-0000-4000-8000-00000000a002", HALL, null, 120);
const WEDDING = rule("00000000-0000-4000-8000-00000000a003", HALL, "wedding", 180, { confirmedAt: "2026-09-21T10:00:00.000Z", updatedByName: "Morag Sinclair" });

function row(room: string, kind: string): HTMLElement {
  const rows = screen.getAllByRole("listitem");
  const found = rows.find((candidate) => candidate.textContent?.includes(room) === true && candidate.textContent.includes(kind));
  if (found === undefined) throw new Error(`no row for ${room}, ${kind}`);
  return found;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.list.mockResolvedValue(response([ALL, HALL_RULE, WEDDING]));
});

afterEach(() => { cleanup(); });

describe("ChangeoverSettings", () => {
  it("shows the times to someone who may not change them, with no control to press, and says who sets them (dash-ops-2)", async () => {
    render(<ChangeoverSettings venueId={VENUE} canEdit={false} />);
    expect(await screen.findAllByText("Grand Hall", { selector: ".changeovers__room" })).toHaveLength(2);
    expect(screen.getByText("The venue's administrators, managers and office staff set changeover times.")).toBeDefined();
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByText("Add a changeover time")).toBeNull();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.retire).not.toHaveBeenCalled();
  });

  it("says who sets the times, not \"Try again\", when the API refuses the change (dash-ops-2)", async () => {
    mocks.update.mockRejectedValue(new ApiError(403, "Insufficient permissions", "FORBIDDEN"));
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: "Keep 1 hour 30 minutes for All rooms, any event" }));
    expect(await screen.findByText("The venue's administrators, managers and office staff set changeover times. Nothing has changed.")).toBeDefined();
    expect(screen.queryByText(/Try again/u)).toBeNull();
  });

  it("lists each room's time in plain words, and says which are not confirmed", async () => {
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    expect(await screen.findAllByText("Grand Hall", { selector: ".changeovers__room" })).toHaveLength(2);
    expect(mocks.list).toHaveBeenCalledWith(VENUE, expect.any(AbortSignal));
    expect(within(row("All rooms", "Any event")).getByText("1 h 30")).toBeDefined();
    expect(within(row("All rooms", "Any event")).getByText("1 hour 30 minutes")).toBeDefined();
    expect(within(row("All rooms", "Any event")).getByText("Not confirmed")).toBeDefined();
    expect(within(row("Grand Hall", "Wedding")).getByText("Set by Morag Sinclair, 21 Sep 2026")).toBeDefined();
    // A confirmed time offers no "Keep".
    expect(within(row("Grand Hall", "Wedding")).queryByRole("button", { name: /^Keep/u })).toBeNull();
  });

  it("keeps a demo value as it is with one press, and records who set it", async () => {
    mocks.update.mockResolvedValue({ ...ALL, confirmedAt: "2026-09-26T20:00:00.000Z", updatedByName: "Elaine MacGregor",
      updatedAt: "2026-09-26T20:00:00.000Z" });
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: "Keep 1 hour 30 minutes for All rooms, any event" }));
    await waitFor(() => { expect(mocks.update).toHaveBeenCalledWith(VENUE, ALL, 90); });
    expect(await within(row("All rooms", "Any event")).findByText("Set by Elaine MacGregor, 26 Sep 2026")).toBeDefined();
  });

  it("changes a time, and shows a colleague's newer change instead of overwriting it", async () => {
    const current = { ...HALL_RULE, minutes: 150, confirmedAt: "2026-09-26T19:59:00.000Z", updatedByName: "Morag Sinclair",
      updatedAt: "2026-09-26T19:59:00.000Z" };
    mocks.update.mockRejectedValue(new ApiError(409, "Someone changed this", "RULE_CHANGED", current));
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: "Change the time for Grand Hall, any event" }));
    const minutes = screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, any event" });
    fireEvent.change(minutes, { target: { value: "105" } });
    expect(within(row("Grand Hall", "Any event")).getByText("1 h 45")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(mocks.update).toHaveBeenCalledWith(VENUE, HALL_RULE, 105); });
    expect(await screen.findByText("Someone changed this a moment ago. It now says 2 h 30. Nothing of yours has been saved.")).toBeDefined();
    expect(within(row("Grand Hall", "Any event")).getByText("2 h 30")).toBeDefined();
  });

  it("will not save minutes outside a day", async () => {
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: "Change the time for Grand Hall, any event" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, any event" }), { target: { value: "1500" } });
    expect(screen.getByText("Enter 0 to 1,440 minutes")).toBeDefined();
    expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
  });

  it("says what the Diary falls back to before removing a time", async () => {
    mocks.retire.mockResolvedValue(undefined);
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove the time for Grand Hall, wedding" }));
    const confirm = screen.getByRole("group", { name: "Remove the time for Grand Hall, wedding?" });
    expect(within(confirm).getByText("Grand Hall will use the time for Grand Hall: 2 h.")).toBeDefined();
    fireEvent.click(within(confirm).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(mocks.retire).toHaveBeenCalledWith(VENUE, WEDDING); });
    await waitFor(() => { expect(screen.queryByText("Set by Morag Sinclair, 21 Sep 2026")).toBeNull(); });
  });

  it("opens the add form on the first room without a time, never offers one that has one, and adds in its place", async () => {
    mocks.create.mockResolvedValue(rule("00000000-0000-4000-8000-00000000a004", SALOON, null, 45, { confirmedAt: "2026-09-26T20:00:00.000Z", updatedByName: "Elaine MacGregor" }));
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    await screen.findAllByText("Grand Hall", { selector: ".changeovers__room" });
    const addForm = screen.getByRole("form", { name: "Add a changeover time" });
    const room = within(addForm).getByRole("combobox", { name: "Room" });
    // All rooms and the Grand Hall have a time for any event; the Saloon has none.
    expect(room).toHaveProperty("value", SALOON);

    fireEvent.change(room, { target: { value: "" } });
    expect(within(addForm).getByText("All rooms already has a time for any event. Change it above.")).toBeDefined();
    expect(within(addForm).getByRole("button", { name: "Add" }).hasAttribute("disabled")).toBe(true);

    fireEvent.change(room, { target: { value: SALOON } });
    fireEvent.change(within(addForm).getByRole("spinbutton", { name: "Minutes" }), { target: { value: "45" } });
    fireEvent.click(within(addForm).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(mocks.create).toHaveBeenCalledWith(VENUE, { spaceId: SALOON, eventType: null, minutes: 45 }); });
    // The new row is drawn once the save answers.
    const added = await waitFor(() => row("Saloon", "Any event"));
    expect(await within(added).findByText("45 min")).toBeDefined();
    // Listed after the Grand Hall's times, in the venue's room order.
    const rooms = [...document.querySelectorAll(".changeovers__room")].map((node) => node.textContent);
    expect(rooms).toEqual(["All rooms", "Grand Hall", "Grand Hall", "Saloon"]);
    // Every room now has a time, so the form goes back to all rooms.
    await waitFor(() => { expect(within(addForm).getByRole("combobox", { name: "Room" })).toHaveProperty("value", ""); });
  });

  it("keeps keyboard focus with the reader: back to Change after an edit, on to the next row after a removal", async () => {
    mocks.update.mockResolvedValue({ ...HALL_RULE, minutes: 105, confirmedAt: "2026-09-26T20:00:00.000Z", updatedByName: "Elaine MacGregor",
      updatedAt: "2026-09-26T20:00:00.000Z" });
    mocks.retire.mockResolvedValue(undefined);
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: "Change the time for Grand Hall, any event" }));
    expect(document.activeElement).toBe(screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, any event" }));
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change the time for Grand Hall, any event" }));

    fireEvent.click(screen.getByRole("button", { name: "Change the time for Grand Hall, any event" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, any event" }), { target: { value: "105" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change the time for Grand Hall, any event" }));
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove the time for Grand Hall, any event" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Remove the time for Grand Hall, any event?" })).getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change the time for Grand Hall, wedding" }));
    });
  });

  it("starts afresh for another venue, never showing one venue's times under another", async () => {
    const { rerender } = render(<ChangeoverSettings venueId={VENUE} canEdit />);
    await screen.findAllByText("Grand Hall", { selector: ".changeovers__room" });
    mocks.list.mockReturnValueOnce(new Promise(() => undefined));
    rerender(<ChangeoverSettings venueId="00000000-0000-4000-8000-000000000200" canEdit />);
    expect(screen.queryAllByText("Grand Hall", { selector: ".changeovers__room" })).toHaveLength(0);
    expect(screen.getByText("Loading changeover times…")).toBeDefined();
  });

  it("says when the times cannot be loaded, and loads them again on request", async () => {
    mocks.list.mockRejectedValueOnce(new Error("Unavailable"));
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    expect((await screen.findByRole("alert")).textContent).toBe("Changeover times could not be loaded.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findAllByText("Grand Hall", { selector: ".changeovers__room" })).toHaveLength(2);
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });
});

describe("ChangeoverSettings when an answer never comes, or a colleague was there first", () => {
  const LOST = new Error("Failed to fetch");
  const LATER = "2026-09-26T20:00:00.000Z";
  const keepAll = async (): Promise<void> => {
    fireEvent.click(await screen.findByRole("button", { name: "Keep 1 hour 30 minutes for All rooms, any event" }));
  };
  const removeWedding = async (): Promise<void> => {
    fireEvent.click(await screen.findByRole("button", { name: "Remove the time for Grand Hall, wedding" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Remove the time for Grand Hall, wedding?" })).getByRole("button", { name: "Remove" }));
  };
  const setHall = async (minutes: string): Promise<void> => {
    fireEvent.click(await screen.findByRole("button", { name: "Change the time for Grand Hall, any event" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, any event" }), { target: { value: minutes } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
  };

  it("shows the time kept when the times, read again, have it kept", async () => {
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    await screen.findAllByText("Grand Hall", { selector: ".changeovers__room" });
    mocks.update.mockRejectedValue(LOST);
    mocks.list.mockResolvedValue(response([{ ...ALL, confirmedAt: LATER, updatedAt: LATER, updatedByName: "Elaine MacGregor" }, HALL_RULE, WEDDING]));
    await keepAll();
    expect(await within(row("All rooms", "Any event")).findByText("Set by Elaine MacGregor, 26 Sep 2026")).toBeDefined();
    expect(screen.queryByText(/could not/u)).toBeNull();
  });

  it("says a change is not there, keeps the minutes typed, and says it cannot tell when the times cannot be read", async () => {
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    await screen.findAllByText("Grand Hall", { selector: ".changeovers__room" });
    mocks.update.mockRejectedValue(LOST);
    await setHall("105");
    expect(await screen.findByText("We could not confirm that save. Read again just now, it still says 2 h. Save it again.")).toBeDefined();
    expect(screen.getByRole<HTMLInputElement>("spinbutton", { name: "Minutes for Grand Hall, any event" }).value).toBe("105");
    mocks.list.mockRejectedValue(LOST);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/We cannot tell whether that was saved/u)).toBeDefined();
  });

  it("shows a colleague's time found by the second read, not this person's as saved", async () => {
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    await screen.findAllByText("Grand Hall", { selector: ".changeovers__room" });
    mocks.update.mockRejectedValue(LOST);
    mocks.list.mockResolvedValue(response([ALL, { ...HALL_RULE, minutes: 150, updatedAt: LATER }, WEDDING]));
    await setHall("105");
    expect(await screen.findByText("Someone changed this a moment ago. It now says 2 h 30. Nothing of yours has been saved.")).toBeDefined();
  });

  it("does not call a late save of this page's own somebody else's change", async () => {
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    await screen.findAllByText("Grand Hall", { selector: ".changeovers__room" });
    mocks.update.mockRejectedValueOnce(LOST);
    await setHall("105");
    await screen.findByText(/We could not confirm that save/u);
    // The 105 minutes arrive after all, before the next press.
    mocks.update.mockRejectedValueOnce(new ApiError(409, "Someone changed this", "RULE_CHANGED", { ...HALL_RULE, minutes: 105, updatedAt: LATER }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, any event" }), { target: { value: "110" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("It now says 1 h 45, the time you asked for earlier. Your last press changed nothing.")).toBeDefined();
    expect(screen.queryByText(/Someone changed this/u)).toBeNull();
    // Said once: the same time found again later is somebody else's to have set.
    mocks.update.mockRejectedValueOnce(new ApiError(409, "Someone changed this", "RULE_CHANGED", { ...HALL_RULE, minutes: 105, updatedAt: "2026-09-26T21:00:00.000Z" }));
    await setHall("110");
    expect(await screen.findByText("Someone changed this a moment ago. It now says 1 h 45. Nothing of yours has been saved.")).toBeDefined();
  });

  it("holds the other rows while one press is out, and leaves what is typed in them", async () => {
    let refuse: (failure: Error) => void = () => undefined;
    mocks.update.mockReturnValueOnce(new Promise<TurnaroundRuleSetting>((_resolve, reject) => { refuse = reject; }));
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: "Change the time for Grand Hall, any event" }));
    const typed = screen.getByRole<HTMLInputElement>("spinbutton", { name: "Minutes for Grand Hall, any event" });
    fireEvent.change(typed, { target: { value: "105" } });
    await keepAll();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true);
    fireEvent.submit(typed);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    // The first press is answered, and its answer is said.
    await act(async () => { refuse(new ApiError(500, "Nope", "INTERNAL_ERROR")); await Promise.resolve(); });
    expect(await screen.findByText(/We could not confirm that save/u)).toBeDefined();
    expect(typed.isConnected).toBe(true);
    expect(typed.value).toBe("105");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false);
  });

  it("checks an open row against the time it was opened on, though the list was read again for another row", async () => {
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: "Change the time for Grand Hall, any event" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, any event" }), { target: { value: "105" } });
    const newer = { ...HALL_RULE, minutes: 150, updatedAt: LATER };
    mocks.update.mockRejectedValueOnce(LOST);
    mocks.list.mockResolvedValue(response([ALL, newer, WEDDING]));
    await keepAll();
    await screen.findByText(/We could not confirm that save/u);
    mocks.update.mockRejectedValueOnce(new ApiError(409, "Someone changed this", "RULE_CHANGED", newer));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Someone changed this a moment ago. It now says 2 h 30. Nothing of yours has been saved.")).toBeDefined();
    expect(mocks.update).toHaveBeenLastCalledWith(VENUE, expect.objectContaining({ id: HALL_RULE.id, updatedAt: HALL_RULE.updatedAt }), 105);
  });

  it("checks a removal against the time it was asked about, though the list was read again for another row", async () => {
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove the time for Grand Hall, wedding" }));
    const newer = { ...WEDDING, minutes: 240, updatedAt: LATER };
    mocks.update.mockRejectedValueOnce(LOST);
    mocks.list.mockResolvedValue(response([ALL, HALL_RULE, newer]));
    await keepAll();
    await screen.findByText(/We could not confirm that save/u);
    mocks.retire.mockRejectedValueOnce(new ApiError(409, "Someone changed this", "RULE_CHANGED", newer));
    fireEvent.click(within(screen.getByRole("group", { name: "Remove the time for Grand Hall, wedding?" })).getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Someone changed this a moment ago. It now says 4 h. It has not been removed.")).toBeDefined();
    expect(mocks.retire).toHaveBeenLastCalledWith(VENUE, expect.objectContaining({ id: WEDDING.id, updatedAt: WEDDING.updatedAt }));
  });

  it("does not remove one time while another is being kept", async () => {
    let answer: (saved: TurnaroundRuleSetting) => void = () => undefined;
    mocks.update.mockReturnValueOnce(new Promise<TurnaroundRuleSetting>((resolve) => { answer = resolve; }));
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove the time for Grand Hall, wedding" }));
    const question = screen.getByRole("group", { name: "Remove the time for Grand Hall, wedding?" });
    await keepAll();
    fireEvent.click(within(question).getByRole("button", { name: "Remove" }));
    expect(mocks.retire).not.toHaveBeenCalled();
    await act(async () => { answer({ ...ALL, confirmedAt: LATER, updatedAt: LATER, updatedByName: "Elaine MacGregor" }); await Promise.resolve(); });
    // The question asked of the other row still stands, and can be answered.
    expect(within(question).getByRole<HTMLButtonElement>("button", { name: "Remove" }).disabled).toBe(false);
    expect(question.isConnected).toBe(true);
  });

  it("puts the keyboard back on the row once a kept time is answered, and never takes it from minutes being typed", async () => {
    let answer: (saved: TurnaroundRuleSetting) => void = () => undefined;
    mocks.update.mockImplementation(() => new Promise<TurnaroundRuleSetting>((resolve) => { answer = resolve; }));
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    const keep = await screen.findByRole("button", { name: "Keep 1 hour 30 minutes for All rooms, any event" });
    keep.focus();
    fireEvent.click(keep);
    const change = screen.getByRole<HTMLButtonElement>("button", { name: "Change the time for All rooms, any event" });
    // A control that is held cannot take the keyboard: it waits for the answer.
    expect(change.disabled).toBe(true);
    expect(document.activeElement).not.toBe(change);
    await act(async () => { answer({ ...ALL, confirmedAt: LATER, updatedAt: LATER }); await Promise.resolve(); });
    await waitFor(() => { expect(document.activeElement).toBe(change); });

    fireEvent.click(screen.getByRole("button", { name: "Change the time for Grand Hall, wedding" }));
    const typing = screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, wedding" });
    fireEvent.click(screen.getByRole("button", { name: "Keep 2 hours for Grand Hall, any event" }));
    typing.focus();
    await act(async () => { answer({ ...HALL_RULE, confirmedAt: LATER, updatedAt: LATER }); await Promise.resolve(); });
    await waitFor(() => { expect(screen.queryByRole("button", { name: "Keep 2 hours for Grand Hall, any event" })).toBeNull(); });
    expect(document.activeElement).toBe(typing);
  });

  it("keeps the keyboard's place for a press made the instant the times appear", async () => {
    let answer: (saved: TurnaroundRuleSetting) => void = () => undefined;
    mocks.update.mockImplementation(() => new Promise<TurnaroundRuleSetting>((resolve) => { answer = resolve; }));
    // Straight after the times are on the page, before anything that waits for a quiet moment has run.
    const pressAtOnce = (): void => {
      queueMicrotask(() => {
        if (mocks.update.mock.calls.length > 0) return;
        screen.queryByRole("button", { name: "Keep 1 hour 30 minutes for All rooms, any event" })?.click();
      });
    };
    render(<Profiler id="changeovers" onRender={pressAtOnce}><ChangeoverSettings venueId={VENUE} canEdit /></Profiler>);
    await waitFor(() => { expect(mocks.update).toHaveBeenCalledOnce(); });
    const change = screen.getByRole<HTMLButtonElement>("button", { name: "Change the time for All rooms, any event" });
    expect(change.disabled).toBe(true);
    expect(document.activeElement).not.toBe(change);
    await act(async () => { answer({ ...ALL, confirmedAt: LATER, updatedAt: LATER }); await Promise.resolve(); });
    await waitFor(() => { expect(document.activeElement).toBe(change); });
  });

  it("takes away a time a colleague has removed, and says that the change was not saved", async () => {
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    await screen.findAllByText("Grand Hall", { selector: ".changeovers__room" });
    mocks.update.mockRejectedValue(new ApiError(404, "Not found", "NOT_FOUND"));
    await setHall("105");
    expect(await screen.findByText(/The time for Grand Hall, any event was removed a moment ago, so yours was not saved/u)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Change the time for Grand Hall, any event" })).toBeNull();
  });

  it("does not remove a time that has changed since it was read: it shows the new one first", async () => {
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    await screen.findAllByText("Grand Hall", { selector: ".changeovers__room" });
    mocks.retire.mockRejectedValueOnce(new ApiError(409, "Someone changed this", "RULE_CHANGED", { ...WEDDING, minutes: 240, updatedAt: LATER }))
      .mockResolvedValueOnce(undefined);
    await removeWedding();
    expect(await screen.findByText("Someone changed this a moment ago. It now says 4 h. It has not been removed.")).toBeDefined();
    expect(within(row("Grand Hall", "Wedding")).getByText("4 h")).toBeDefined();
    // Having seen it, they may still remove it: that press names the time they saw.
    await removeWedding();
    await waitFor(() => { expect(mocks.retire).toHaveBeenLastCalledWith(VENUE, { ...WEDDING, minutes: 240, updatedAt: LATER }); });
    await waitFor(() => { expect(screen.queryByRole("button", { name: "Change the time for Grand Hall, wedding" })).toBeNull(); });
  });

  it.each([
    ["gone already", new ApiError(404, "Not found", "NOT_FOUND"), [ALL, HALL_RULE, WEDDING]],
    ["unanswered, and gone when read again", LOST, [ALL, HALL_RULE]],
  ] as const)("takes the row away when the removal is %s", async (_state, failure, rules) => {
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    await screen.findAllByText("Grand Hall", { selector: ".changeovers__room" });
    mocks.retire.mockRejectedValue(failure);
    mocks.list.mockResolvedValue(response([...rules]));
    await removeWedding();
    await waitFor(() => { expect(screen.queryByRole("button", { name: "Change the time for Grand Hall, wedding" })).toBeNull(); });
    expect(screen.queryByText(/could not/u)).toBeNull();
  });

  it("says a time is still here when its removal went unanswered and did nothing", async () => {
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    await screen.findAllByText("Grand Hall", { selector: ".changeovers__room" });
    mocks.retire.mockRejectedValue(LOST);
    await removeWedding();
    expect(await screen.findByText("We could not confirm that. Read again just now, the time is still here. Remove it again.")).toBeDefined();
  });

  it.each([
    ["there", 45, null],
    ["not there", null, "We could not confirm that. The times, read again just now, do not have it. Add it again."],
    ["there with a colleague's minutes", 60, "Saloon already has a time for any event. It is listed above."],
  ] as const)("says what stands when an added time goes unanswered and is %s", async (_state, minutes, words) => {
    render(<ChangeoverSettings venueId={VENUE} canEdit />);
    await screen.findAllByText("Grand Hall", { selector: ".changeovers__room" });
    mocks.create.mockRejectedValue(LOST);
    if (minutes !== null) mocks.list.mockResolvedValue(response([ALL, HALL_RULE, WEDDING, rule("00000000-0000-4000-8000-00000000a004", SALOON, null, minutes)]));
    const addForm = screen.getByRole("form", { name: "Add a changeover time" });
    fireEvent.change(within(addForm).getByRole("spinbutton", { name: "Minutes" }), { target: { value: "45" } });
    fireEvent.click(within(addForm).getByRole("button", { name: "Add" }));
    if (words !== null) expect(await screen.findByText(words)).toBeDefined();
    if (minutes !== null) expect(await waitFor(() => row("Saloon", "Any event"))).toBeDefined();
    await waitFor(() => { expect(within(addForm).getByRole("button", { name: "Add" }).getAttribute("aria-busy")).toBe("false"); });
    // Added after all: nothing is said of this add. (Once every room has a
    // time, the untouched form says so of "All rooms", as it always has.)
    if (words === null) {
      expect(within(addForm).queryByRole("status")).toBeNull();
      expect(screen.queryByText(/could not|Saloon already has/u)).toBeNull();
    }
  });

  it("changes nothing under another venue when an answer for the one left comes late", async () => {
    let answer: (saved: TurnaroundRuleSetting) => void = () => undefined;
    mocks.update.mockReturnValue(new Promise<TurnaroundRuleSetting>((resolve) => { answer = resolve; }));
    const { rerender } = render(<ChangeoverSettings venueId={VENUE} canEdit />);
    await keepAll();
    mocks.list.mockResolvedValue(response([{ ...ALL, minutes: 30 }]));
    rerender(<ChangeoverSettings venueId="00000000-0000-4000-8000-000000000200" canEdit />);
    expect(await screen.findByText("30 min")).toBeDefined();
    await act(async () => { answer({ ...ALL, minutes: 90, updatedAt: LATER }); await Promise.resolve(); });
    expect(screen.getByText("30 min")).toBeDefined();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Change the time for All rooms, any event" }).disabled).toBe(false);
  });
});
