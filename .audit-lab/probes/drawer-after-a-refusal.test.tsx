import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Booking, CalendarBookingEntry, CalendarRoom } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { BookingDrawer } from "../BookingDrawer.js";

// The drawer after a change refused because someone else changed the booking
// since it was shown. Two cases that must hold and, on the change as sent,
// fail: a step to provisional pressed again, and an option number on a
// booking confirmed elsewhere. Two that should already hold: two refusals in a
// row with the board reading again behind the drawer, and words typed while
// the save was on its way.

const { updateBookingMock, transitionBookingMock } = vi.hoisted(() => ({
  updateBookingMock: vi.fn(),
  transitionBookingMock: vi.fn(),
}));

vi.mock("../../../../api/diary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/diary.js")>(),
  createBooking: vi.fn(),
  updateBookingAsSeen: updateBookingMock,
  transitionBooking: transitionBookingMock,
  convertEnquiry: vi.fn(),
  bookViewing: vi.fn(),
}));

vi.mock("../../../../api/events.js", () => ({
  createEvent: vi.fn(),
}));

const VENUE = "00000000-0000-4000-8000-000000000001";
const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const BOOKING_ID = "00000000-0000-4000-8000-0000000000c1";
const OWNER = "00000000-0000-4000-8000-0000000000b1";
// Wednesday 16 September 2026, 16:00 on the venue's clock.
const NOW = Date.parse("2026-09-16T15:00:00.000Z");

const ROOMS: readonly CalendarRoom[] = [
  { id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
  { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
];

function booking(overrides: Partial<CalendarBookingEntry> = {}): CalendarBookingEntry {
  return {
    entryType: "booking",
    id: BOOKING_ID,
    spaceId: GRAND_HALL,
    kind: "ink",
    status: "active",
    state: "ink",
    title: "Chamber dinner",
    eventType: "dinner",
    startsAt: "2026-09-18T17:00:00.000Z",
    endsAt: "2026-09-18T22:00:00.000Z",
    rank: null,
    jointFlag: false,
    decisionAt: null,
    ownerUserId: null,
    nextAction: null,
    nextActionDueAt: null,
    eventId: null,
    seriesId: null,
    ...overrides,
  };
}

function saved(entry: CalendarBookingEntry, overrides: Partial<Booking> = {}): Booking {
  return {
    id: entry.id, venueId: VENUE, spaceId: entry.spaceId, eventId: entry.eventId, kind: entry.kind, status: entry.status,
    state: entry.state, title: entry.title, eventType: entry.eventType, startsAt: entry.startsAt, endsAt: entry.endsAt,
    rank: entry.rank, jointFlag: entry.jointFlag, decisionAt: entry.decisionAt, ownerUserId: entry.ownerUserId,
    nextAction: entry.nextAction, nextActionDueAt: entry.nextActionDueAt, seriesId: entry.seriesId, notes: entry.notes ?? null,
    createdBy: null, enquiryId: null, createdAt: "2026-09-01T09:00:00.000Z", updatedAt: "2026-09-16T14:32:00.000Z",
    ...overrides,
  };
}

function changedElsewhere(now: Booking, fields: readonly string[]): ApiError {
  return new ApiError(409, "This booking was changed elsewhere after it was opened here, so nothing was saved.",
    "BOOKING_CHANGED_SINCE_SEEN", { fields, booking: now });
}

function drawer(entry: CalendarBookingEntry, extra: { readonly boardCopy?: CalendarBookingEntry } = {}) {
  return (
    <BookingDrawer
      mode={{ kind: "edit", booking: entry }}
      rooms={ROOMS}
      venueId={VENUE}
      role="staff"
      nowMs={NOW}
      onClose={vi.fn<() => void>()}
      onSaved={vi.fn<(message: string) => void>()}
      ladderPlace={() => ({ kind: "read", rank: 2, holds: [], confirmed: [] })}
      boardCopy={extra.boardCopy}
    />
  );
}

afterEach(() => {
  cleanup();
  updateBookingMock.mockReset();
  transitionBookingMock.mockReset();
});

describe("the drawer after a change refused because someone else changed the booking since", () => {
  it("a step to provisional pressed again after a refusal writes no detail the person left as shown over the one saved elsewhere", async () => {
    const interest = booking({ kind: "prospect", state: "prospect", title: "Guild dinner",
      decisionAt: "2026-10-12T11:00:00.000Z", nextAction: "Call on Tuesday" });
    // Elsewhere, while the question was open: moved a day on, and its
    // decision date and next action rewritten in the same save.
    const elsewhere = saved(interest, { startsAt: "2026-09-19T17:00:00.000Z", endsAt: "2026-09-19T22:00:00.000Z",
      decisionAt: "2026-10-15T11:00:00.000Z", nextAction: "Call on Wednesday" });
    transitionBookingMock
      .mockRejectedValueOnce(changedElsewhere(elsewhere, ["startsAt", "endsAt"]))
      .mockResolvedValueOnce({ booking: { ...elsewhere, kind: "hold", state: "hold", rank: 2 }, promotedToFirst: [] });
    render(drawer(interest));

    fireEvent.click(screen.getByRole("button", { name: "Make it provisional…" }));
    const question = "Make Guild dinner provisional?";
    // Only the date of the next action is written here; the decision date and
    // the next action are left as the drawer showed them.
    fireEvent.change(within(screen.getByRole("group", { name: question })).getByLabelText("Next action due"),
      { target: { value: "2026-10-01T10:00" } });
    fireEvent.click(within(screen.getByRole("group", { name: question })).getByRole("button", { name: "Make it provisional" }));
    await within(screen.getByRole("group", { name: question })).findByRole("alert");
    expect(transitionBookingMock.mock.calls[0]?.[3]).toEqual({ nextActionDueAt: "2026-10-01T09:00:00.000Z", rank: 2 });

    fireEvent.click(within(screen.getByRole("group", { name: question })).getByRole("button", { name: "Make it provisional" }));
    await waitFor(() => { expect(transitionBookingMock).toHaveBeenCalledTimes(2); });
    const hold = (transitionBookingMock.mock.calls[1]?.[3] ?? {}) as Record<string, unknown>;
    // Nobody here touched either: what was saved elsewhere must stand.
    expect(hold["decisionAt"]).not.toBe("2026-10-12T11:00:00.000Z");
    expect(hold["nextAction"]).not.toBe("Call on Tuesday");
  });

  it("a hold confirmed elsewhere while its option was being changed: the next save sends no option number the drawer no longer shows", async () => {
    const guild = booking({ kind: "hold", state: "hold", title: "Guild dinner", rank: 2, ownerUserId: OWNER,
      decisionAt: "2026-09-30T11:00:00.000Z", nextAction: "Send the menus", nextActionDueAt: "2026-09-20T09:00:00.000Z" });
    updateBookingMock
      .mockRejectedValueOnce(changedElsewhere(saved(guild, { kind: "ink", state: "ink", rank: null }), ["rank"]))
      .mockResolvedValueOnce({ title: "Guild dinner and dance" });
    render(drawer(guild));

    fireEvent.change(screen.getByDisplayValue("Guild dinner"), { target: { value: "Guild dinner and dance" } });
    fireEvent.change(screen.getByLabelText(/^Option/u), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText(/^This booking was changed elsewhere at 15:32, so nothing was saved\./u);
    expect(updateBookingMock.mock.calls[0]?.[1]).toMatchObject({ rank: 3, seen: { rank: 2 } });

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(updateBookingMock).toHaveBeenCalledTimes(2); });
    const payload = (updateBookingMock.mock.calls[1]?.[1] ?? {}) as Record<string, unknown>;
    // A confirmed booking takes no option number (the API refuses one with a
    // validation failure); one the person can no longer see must not be sent.
    const optionShown = screen.queryByLabelText(/^Option/u) !== null;
    expect({ optionShown, sendsRank: "rank" in payload }).not.toEqual({ optionShown: false, sendsRank: true });
  });

  it("two refusals in a row, with the board reading again behind the drawer: the save waits each time and nothing either person wrote is lost", async () => {
    const opened = booking({ notes: "Doors at 18:00" });
    const first = saved(opened, { notes: "Doors at 18:30" });
    const second = saved(opened, { notes: "Doors at 18:30\nPiper at 18:45", updatedAt: "2026-09-16T14:40:00.000Z" });
    updateBookingMock
      .mockRejectedValueOnce(changedElsewhere(first, ["notes"]))
      .mockRejectedValueOnce(changedElsewhere(second, ["notes"]))
      .mockResolvedValueOnce({ title: "Chamber dinner" });
    const { rerender } = render(drawer(opened));
    const notes = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    fireEvent.change(notes, { target: { value: "Doors at 18:00\nCake by the south door" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("group", { name: "Notes" });

    // The board reads again: its newer copy names the booking and touches no draft.
    rerender(drawer(opened, { boardCopy: { ...opened, notes: "Doors at 18:30\nPiper at 18:45", ownerName: null } }));
    expect(notes.value).toBe("Doors at 18:00\nCake by the south door");

    fireEvent.click(within(screen.getByRole("group", { name: "Notes" })).getByRole("button", { name: "Keep both" }));
    expect(notes.value).toBe("Doors at 18:30\nCake by the south door");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(updateBookingMock).toHaveBeenCalledTimes(2); });
    expect(updateBookingMock.mock.calls[1]?.[1]).toEqual({
      notes: "Doors at 18:30\nCake by the south door", seen: { notes: "Doors at 18:30" },
    });

    // Refused again: the newer note beside the person's, and the save waits.
    await waitFor(() => {
      expect(within(screen.getByRole("group", { name: "Notes" })).getByText("Theirs").nextElementSibling?.textContent)
        .toBe("Doors at 18:30\nPiper at 18:45");
    });
    const choice = screen.getByRole("group", { name: "Notes" });
    expect(within(choice).getByText("Mine").nextElementSibling?.textContent).toBe("Doors at 18:30\nCake by the south door");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(updateBookingMock).toHaveBeenCalledTimes(2);

    fireEvent.click(within(choice).getByRole("button", { name: "Keep both" }));
    expect(notes.value).toBe("Doors at 18:30\nPiper at 18:45\nCake by the south door");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(updateBookingMock).toHaveBeenCalledTimes(3); });
    expect(updateBookingMock.mock.calls[2]?.[1]).toEqual({
      notes: "Doors at 18:30\nPiper at 18:45\nCake by the south door", seen: { notes: "Doors at 18:30\nPiper at 18:45" },
    });
  });

  it("keeps as the person's own the words typed while the save was on its way", async () => {
    const opened = booking({ notes: "Doors at 18:00" });
    let refuse: (reason: unknown) => void = () => undefined;
    updateBookingMock.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
    render(drawer(opened));
    const notes = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    fireEvent.change(notes, { target: { value: "Doors at 18:00\nCake" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    fireEvent.change(notes, { target: { value: "Doors at 18:00\nCake by the south door" } });
    refuse(changedElsewhere(saved(opened, { notes: "Doors at 18:30" }), ["notes"]));

    const choice = await screen.findByRole("group", { name: "Notes" });
    expect(within(choice).getByText("Mine").nextElementSibling?.textContent).toBe("Doors at 18:00\nCake by the south door");
    expect(notes.value).toBe("Doors at 18:00\nCake by the south door");
  });

  it("drops no words written after a choice when another choice is pressed", async () => {
    const opened = booking({ notes: "Doors at 18:00" });
    updateBookingMock.mockRejectedValueOnce(changedElsewhere(saved(opened, { notes: "Doors at 18:30" }), ["notes"]));
    render(drawer(opened));
    const notes = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    fireEvent.change(notes, { target: { value: "Doors at 18:00\nCake by the south door" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const choice = await screen.findByRole("group", { name: "Notes" });
    fireEvent.click(within(choice).getByRole("button", { name: "Keep both" }));
    expect(notes.value).toBe("Doors at 18:30\nCake by the south door");
    // A line written into the combined note, then Keep mine pressed.
    fireEvent.change(notes, { target: { value: "Doors at 18:30\nCake by the south door\nFlorist at 17:00" } });
    fireEvent.click(within(choice).getByRole("button", { name: "Keep mine" }));
    const inTheBox = notes.value.includes("Florist at 17:00");
    const shownBeside = within(choice).queryAllByText(/Florist at 17:00/u).length > 0;
    expect({ inTheBox, shownBeside }).not.toEqual({ inTheBox: false, shownBeside: false });
  });

  it("leaves on screen the words written in a step to provisional that meets a booking confirmed elsewhere", async () => {
    const interest = booking({ kind: "prospect", state: "prospect", title: "Guild dinner",
      decisionAt: "2026-10-12T11:00:00.000Z", nextAction: "Call on Tuesday" });
    transitionBookingMock.mockRejectedValueOnce(changedElsewhere(saved(interest, { kind: "ink", state: "ink" }), ["state"]));
    render(drawer(interest));
    fireEvent.click(screen.getByRole("button", { name: "Make it provisional…" }));
    const panel = screen.getByRole("group", { name: "Make Guild dinner provisional?" });
    fireEvent.change(within(panel).getByLabelText("Next action"), { target: { value: "Send the dinner menus by Friday" } });
    fireEvent.change(within(panel).getByLabelText("Next action due"), { target: { value: "2026-10-01T10:00" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Make it provisional" }));
    await waitFor(() => { expect(screen.queryByRole("group", { name: "Make Guild dinner provisional?" })).toBeNull(); });
    // The words went nowhere (a confirmed booking keeps no next action): the
    // person still has them in front of them, or nobody told them.
    const asText = screen.queryAllByText(/Send the dinner menus by Friday/u).length;
    const inAField = screen.queryAllByDisplayValue("Send the dinner menus by Friday").length;
    expect(asText + inAField).toBeGreaterThan(0);
  });
});
