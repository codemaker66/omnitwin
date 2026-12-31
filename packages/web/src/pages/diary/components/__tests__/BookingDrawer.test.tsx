import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Booking, CalendarBookingEntry, CalendarRoom } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { roomStanding } from "../../lib/lifecycle-ending.js";
import { BookingDrawer } from "../BookingDrawer.js";
import { giveExpected, numbersReading, numbersWritten } from "../../../../test/event-numbers.js";
import { forgetUnsentWords } from "../../../../lib/unsent-words.js";
import { readByTheClockOf } from "../../../../lib/venue-zone.js";
import { useAuthStore } from "../../../../stores/auth-store.js";

// ---------------------------------------------------------------------------
// The Diary→planner corridor (the "Floor plan" section of the booking drawer).
//
// Since the bind (migration 0090) every provisional and confirmed booking is
// written together with its event, in one transaction, so the drawer no
// longer starts, attaches or detaches a plan: that two-write path could
// orphan an event. The section opens the event's plan; interest only is told
// when its plan starts. events.js stays mocked so any call to create an
// event from the drawer would be caught.
// ---------------------------------------------------------------------------

const {
  createBookingMock,
  updateBookingMock,
  transitionBookingMock,
  convertEnquiryMock,
  bookViewingMock,
  createEventMock,
  getBookingMock,
} = vi.hoisted(() => ({
  createBookingMock: vi.fn(),
  updateBookingMock: vi.fn(),
  transitionBookingMock: vi.fn(),
  convertEnquiryMock: vi.fn(),
  bookViewingMock: vi.fn(),
  createEventMock: vi.fn(),
  getBookingMock: vi.fn(),
}));

// The writes are mocked; reading a refusal over a change made elsewhere
// (changedSinceSeen) is the client's own. A drawer from before that saved
// through updateBooking meets the same stand-in, so it fails on what it sent.
// The id each write goes under is judged in BookingDrawer.unheard.test.tsx.
vi.mock("../../../../api/diary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/diary.js")>(),
  createBooking: createBookingMock,
  updateBooking: updateBookingMock,
  updateBookingAsSeen: (...args: unknown[]): unknown => updateBookingMock(...args.slice(0, 2)),
  transitionBooking: (...args: unknown[]): unknown => transitionBookingMock(...args.slice(0, 6)),
  convertEnquiry: (...args: unknown[]): unknown => convertEnquiryMock(...args.slice(0, 1)),
  bookViewing: bookViewingMock,
  getBooking: getBookingMock,
}));

// What a confirmed booking was confirmed on is read by its own suite
// (BookingDrawer.confirm-rule.test.tsx).
vi.mock("../../../../api/confirm-rule.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/confirm-rule.js")>(),
  getBookingReadiness: () => new Promise(() => undefined),
}));

const eventNumbers = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("../../../../api/events.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/events.js")>(),
  createEvent: createEventMock,
  getEventNumbers: eventNumbers.get,
  setEventNumbers: eventNumbers.set,
}));
// The calls and notes on what is open are proven by themselves (dashboard/notes): here, only what they are of.
vi.mock("../../../../components/dashboard/notes/NotesOn.js", () => ({
  NotesOn: ({ venueId, thing }: { readonly venueId: string; readonly thing: { readonly kind: string; readonly id: string } }) =>
    <p data-testid="notes-on">{`${venueId} ${thing.kind} ${thing.id}`}</p>,
}));

const VENUE = "00000000-0000-4000-8000-000000000001";
const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const BOOKING_ID = "00000000-0000-4000-8000-0000000000c1";
const EVENT_ID = "00000000-0000-4000-8000-0000000000e1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";

const ROOMS: readonly CalendarRoom[] = [
  { id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
  // A second room, so a room change has somewhere to go (T-619).
  { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
];

/** The group that holds both notes after a refusal, named for what it holds:
 *  "Notes" is the note box's own name. */
const NOTE_VERSIONS = "The two versions of the note";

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

/** The standing, room, event and hours a step says it was pressed on (the
 *  owner's decision of 5 December 2026). */
function standing(entry: CalendarBookingEntry): { state: string; spaceId: string; eventId: string | null; startsAt: string; endsAt: string } {
  return { state: entry.state, spaceId: entry.spaceId, eventId: entry.eventId, startsAt: entry.startsAt, endsAt: entry.endsAt };
}

/** The drawer's callbacks are typed, so the spies must be too — an untyped
 *  `vi.fn()` is not assignable to `(message: string) => void`. */
type SavedSpy = ReturnType<typeof vi.fn<(message: string) => void>>;

function renderEdit(
  entry: CalendarBookingEntry,
  onSaved: SavedSpy = vi.fn<(message: string) => void>(),
  role = "staff",
): { onSaved: SavedSpy } {
  render(
    <BookingDrawer
      mode={{ kind: "edit", booking: entry }}
      rooms={ROOMS}
      venueId={VENUE}
      role={role}
      onClose={vi.fn<() => void>()}
      onSaved={onSaved}
    />,
  );
  return { onSaved };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the calls and notes on a booking", () => {
  it("are those on the booking that is open, and a booking not made yet has none", () => {
    renderEdit(booking());
    expect(screen.getByTestId("notes-on").textContent).toBe(`${VENUE} booking ${BOOKING_ID}`);
    cleanup();
    render(
      <BookingDrawer mode={{ kind: "create", spaceId: GRAND_HALL, dayStartMs: 0, ownerUserId: VENUE }} rooms={ROOMS} venueId={VENUE} role="staff"
        onClose={vi.fn<() => void>()} onSaved={vi.fn<(message: string) => void>()} />,
    );
    expect(screen.queryByTestId("notes-on")).toBeNull();
  });
});

describe("BookingDrawer — floor plan section (the bind)", () => {
  it("opens the event's plan directly, at the id the planner reads, in the booking's own room", () => {
    renderEdit(booking({ eventId: EVENT_ID }));
    const link = screen.getByRole("link", { name: "Open the plan" });
    // /plan?eventId= is precisely what use-linked-event.ts binds from, and
    // &space= is what EditorPage's bootstrap opens; without it the planner
    // opens its default room, not the booking's.
    expect(link.getAttribute("href")).toBe(`/plan?eventId=${EVENT_ID}&space=grand-hall`);
  });

  it("omits the room from the plan link when the booking's space is not on the board", () => {
    renderEdit(booking({ eventId: EVENT_ID, spaceId: "00000000-0000-4000-8000-0000000000ff" }));
    const link = screen.getByRole("link", { name: "Open the plan" });
    expect(link.getAttribute("href")).toBe(`/plan?eventId=${EVENT_ID}`);
  });

  it("has no start, attach or detach step: the plan is made with the booking, in one write", () => {
    for (const entry of [booking({ eventId: EVENT_ID }), booking({ kind: "hold", state: "hold", rank: 1, eventId: EVENT_ID })]) {
      renderEdit(entry);
      expect(screen.queryByRole("button", { name: /floor plan|Detach/u })).toBeNull();
      expect(screen.queryByText(/attached|Start a floor plan/u)).toBeNull();
      cleanup();
    }
    // Nothing in the drawer writes an event or a booking's link on its own.
    expect(createEventMock).not.toHaveBeenCalled();
    expect(updateBookingMock).not.toHaveBeenCalled();
  });

  it("tells interest only when its plan starts, and offers no control for it", () => {
    renderEdit(booking({ kind: "prospect", state: "prospect", eventId: null }));
    expect(screen.getByText("Floor plan")).toBeTruthy();
    expect(screen.getByText("The floor plan starts when this date is made provisional or confirmed.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open the plan" })).toBeNull();
  });

  it("shows no plan section for a house block, which never has one", () => {
    renderEdit(booking({ kind: "internal_block", state: "internal_block", eventId: null }));
    expect(screen.queryByText("Floor plan")).toBeNull();
  });

  it("lets a manager open the plan, though the manager does not write the Diary", () => {
    renderEdit(booking({ eventId: EVENT_ID }), vi.fn<(message: string) => void>(), "manager");
    expect(screen.getByRole("link", { name: "Open the plan" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });

  it("offers no plan to a role the planner does not admit", () => {
    render(
      <BookingDrawer
        mode={{ kind: "edit", booking: booking({ eventId: EVENT_ID }) }}
        rooms={ROOMS}
        venueId={VENUE}
        role="hallkeeper"
        onClose={vi.fn<() => void>()}
        onSaved={vi.fn<(message: string) => void>()}
      />,
    );
    expect(screen.queryByText("Floor plan")).toBeNull();
    expect(screen.queryByRole("link", { name: "Open the plan" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Title" }).closest("fieldset")?.disabled).toBe(true);
    fireEvent.submit(document.querySelector("form") as HTMLFormElement);
    expect(updateBookingMock).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
  });

  it("shows no plan section while creating a booking that does not exist yet", () => {
    render(
      <BookingDrawer
        mode={{ kind: "create", spaceId: GRAND_HALL, dayStartMs: 0, ownerUserId: VENUE }}
        rooms={ROOMS}
        venueId={VENUE}
        role="staff"
        onClose={vi.fn<() => void>()}
        onSaved={vi.fn<(message: string) => void>()}
      />,
    );
    expect(screen.queryByText("Floor plan")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Edit-drawer completeness (T-619). An existing booking showed a title, times
// and a DISABLED room select; its note was rendered nowhere and dropped on
// save, and its owner was a uuid the drawer never printed. Each is a fact a
// coordinator needs before answering a phone call about the booking.
// ---------------------------------------------------------------------------
describe("BookingDrawer — edit completeness (T-619)", () => {
  it("names the owner and the linked client instead of leaving them implicit", () => {
    renderEdit(booking({
      ownerName: "Elaine Gray",
      clientName: "Mackenzie & Ross",
      eventName: "Mackenzie–Ross wedding",
      guestCount: 120,
    }));
    const detail = screen.getByLabelText("Booking summary");
    expect(within(detail).getByText("Elaine Gray")).toBeTruthy();
    expect(within(detail).getByText("Mackenzie & Ross")).toBeTruthy();
    expect(within(detail).getByText("Mackenzie–Ross wedding")).toBeTruthy();
    // The label says "Guests"; the value is the number alone.
    expect(within(detail).getByText("Guests")).toBeTruthy();
    expect(within(detail).getByText("120")).toBeTruthy();
  });

  it("leaves the Guests row out while nobody has stated a count, and shows a stated one", () => {
    // An event holds 0 until someone gives a count: 0 is not a count of guests.
    renderEdit(booking({ eventName: "Chamber dinner", guestCount: 0 }));
    const unstated = screen.getByLabelText("Booking summary");
    expect(within(unstated).queryByText("Guests")).toBeNull();
    expect(within(unstated).queryByText("0")).toBeNull();
    cleanup();
    renderEdit(booking({ eventName: "Chamber dinner", guestCount: 1 }));
    const stated = screen.getByLabelText("Booking summary");
    expect(within(stated).getByText("Guests").nextElementSibling?.textContent).toBe("1");
  });

  it("says the absence out loud when there is no owner and no client", () => {
    renderEdit(booking());
    const detail = screen.getByLabelText("Booking summary");
    expect(within(detail).getByText("Nobody yet")).toBeTruthy();
    expect(within(detail).getByText("No client linked")).toBeTruthy();
  });

  it("shows the existing note and saves an edit to it", async () => {
    updateBookingMock.mockResolvedValue({ title: "Chamber dinner" });
    const { onSaved } = renderEdit(booking({ notes: "Cake table by the north door." }));
    const notes = screen.getByLabelText("Notes");
    expect(screen.getByDisplayValue("Cake table by the north door.")).toBe(notes);
    fireEvent.change(notes, { target: { value: "Cake table by the south door." } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(onSaved).toHaveBeenCalled(); });
    expect(updateBookingMock).toHaveBeenCalledWith(BOOKING_ID, {
      notes: "Cake table by the south door.", seen: { notes: "Cake table by the north door." },
    });
  });

  it("clears a note to null rather than leaving the old text on the server", async () => {
    updateBookingMock.mockResolvedValue({ title: "Chamber dinner" });
    const { onSaved } = renderEdit(booking({ notes: "Cake table by the north door." }));
    fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(onSaved).toHaveBeenCalled(); });
    expect(updateBookingMock).toHaveBeenCalledWith(BOOKING_ID, { notes: null, seen: { notes: "Cake table by the north door." } });
  });

  it("allows a room change from the drawer, not only by dragging the block", async () => {
    updateBookingMock.mockResolvedValue({ title: "Chamber dinner" });
    const { onSaved } = renderEdit(booking());
    const room = screen.getByLabelText("Room");
    expect(room.hasAttribute("disabled")).toBe(false);
    fireEvent.change(room, { target: { value: SALOON } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(onSaved).toHaveBeenCalled(); });
    expect(updateBookingMock).toHaveBeenCalledWith(BOOKING_ID, { spaceId: SALOON, seen: { spaceId: GRAND_HALL } });
  });

  it("sends nothing when nothing changed — a reopened note is not an edit", async () => {
    const onClose = vi.fn<() => void>();
    render(
      <BookingDrawer
        mode={{ kind: "edit", booking: booking({ notes: "Unchanged." }) }}
        rooms={ROOMS}
        venueId={VENUE}
        role="staff"
        onClose={onClose}
        onSaved={vi.fn<(message: string) => void>()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(onClose).toHaveBeenCalled(); });
    expect(updateBookingMock).not.toHaveBeenCalled();
  });

  it("promises ownership only when making a booking, never on an existing one", () => {
    renderEdit(booking({ kind: "hold", state: "hold", rank: 1, decisionAt: "2026-09-10T12:00:00.000Z",
      ownerUserId: "00000000-0000-4000-8000-0000000000aa", ownerName: "Elaine Gray",
      nextAction: "Call.", nextActionDueAt: "2026-09-09T09:00:00.000Z" }));
    expect(screen.queryByText("You will own this hold.")).toBeNull();
  });

  it.each(["manager", "sales"])("keeps a %s read-only, as the API does since goal 19 D2 (10 October 2026)", (role) => {
    renderEdit(booking(), vi.fn<(message: string) => void>(), role);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.getByText(/Read-only booking details/)).toBeTruthy();
  });

  it("keeps the hallkeeper read-only", () => {
    renderEdit(booking(), vi.fn<(message: string) => void>(), "hallkeeper");
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.getByText(/Read-only booking details/)).toBeTruthy();
  });
});

describe("BookingDrawer — ending a booking asks first (roadmap N3)", () => {
  const FRASER = "00000000-0000-4000-8000-0000000000c2";
  const ROBERTSON = "00000000-0000-4000-8000-0000000000c3";

  function hold(id: string, title: string, rank: number): CalendarBookingEntry {
    return booking({ id, kind: "hold", state: "hold", title, rank, decisionAt: "2026-09-10T11:00:00.000Z" });
  }

  /** The Friday the bookings stand on, read whole unless `others` is null. */
  function renderEnding(entry: CalendarBookingEntry, others: readonly CalendarBookingEntry[] | null): { onSaved: SavedSpy } {
    const onSaved = vi.fn<(message: string) => void>();
    render(
      <BookingDrawer
        mode={{ kind: "edit", booking: entry }}
        rooms={ROOMS}
        venueId={VENUE}
        role="staff"
        onClose={vi.fn<() => void>()}
        onSaved={onSaved}
        standing={others === null ? null : roomStanding(others, entry, {
          fromMs: Date.parse("2026-09-17T23:00:00.000Z"), toMs: Date.parse("2026-09-18T23:00:00.000Z"),
        })}
      />,
    );
    return { onSaved };
  }

  it("asks before cancelling a confirmed booking, and names the 1st option that can then be confirmed", () => {
    renderEnding(booking(), [hold(FRASER, "Fraser wedding", 1)]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel the booking…" }));
    expect(transitionBookingMock).not.toHaveBeenCalled();

    const question = screen.getByRole("group", { name: "Cancel Chamber dinner?" });
    expect(within(question).getByText(
      "Grand Hall, Fri 18 Sept 18:00–23:00: the confirmed booking ends. Fraser wedding, 1st option, can then be confirmed. Nothing is sent to the client.",
    )).toBeTruthy();

    // Keep it: nothing is sent, and the question's own button takes focus back.
    fireEvent.click(within(question).getByRole("button", { name: "Keep it" }));
    expect(transitionBookingMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("group", { name: "Cancel Chamber dinner?" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel the booking…" }));
  });

  it("releases a 1st option with a reason, and closes by saying who is now 1st option", async () => {
    const macleod = hold(BOOKING_ID, "MacLeod wedding", 1);
    transitionBookingMock.mockResolvedValue({ booking: { title: "MacLeod wedding" }, promotedToFirst: [{ id: ROBERTSON, title: "Robertson ceilidh" }] });
    const { onSaved } = renderEnding(macleod, [hold(ROBERTSON, "Robertson ceilidh", 2)]);
    fireEvent.click(screen.getByRole("button", { name: "Release…" }));

    const question = screen.getByRole("group", { name: "Release MacLeod wedding?" });
    expect(within(question).getByText(
      "Grand Hall, Fri 18 Sept 18:00–23:00: the provisional hold ends. Robertson ceilidh becomes 1st option. Nothing is sent to the client.",
    )).toBeTruthy();
    fireEvent.change(within(question).getByLabelText("Reason (optional, kept with this change)"), { target: { value: "  Chose another date  " } });
    fireEvent.click(within(question).getByRole("button", { name: "Release it" }));

    await waitFor(() => { expect(onSaved.mock.calls[0]?.[0]).toBe("Released MacLeod wedding. Robertson ceilidh is now 1st option."); });
    expect(transitionBookingMock).toHaveBeenCalledWith(BOOKING_ID, "released", "Chose another date", undefined, undefined, standing(macleod));
  });

  it("keeps the reason and says why beside it when ending fails", async () => {
    transitionBookingMock.mockRejectedValue(new ApiError(409, "This booking changed while you were working — reload the diary and try again.", "BOOKING_STATE_CHANGED"));
    renderEnding(hold(BOOKING_ID, "MacLeod wedding", 2), []);
    fireEvent.click(screen.getByRole("button", { name: "Mark lost…" }));
    const question = screen.getByRole("group", { name: "Mark MacLeod wedding lost?" });
    const reason = within(question).getByLabelText<HTMLTextAreaElement>("Reason (optional, kept with this change)");
    fireEvent.change(reason, { target: { value: "Went to another venue" } });
    fireEvent.click(within(question).getByRole("button", { name: "Mark lost" }));

    expect((await within(question).findByRole("alert")).textContent).toBe("This booking changed while you were working — reload the diary and try again.");
    expect(reason.value).toBe("Went to another venue");
    // A 2nd option leaving promotes no one to 1st, so none is named.
    expect(within(question).getByText("Grand Hall, Fri 18 Sept 18:00–23:00: the provisional hold ends. Nothing is sent to the client.")).toBeTruthy();
  });

  it("steps back out of the question with Escape, and leaves the drawer open", () => {
    const onClose = vi.fn<() => void>();
    render(
      <BookingDrawer mode={{ kind: "edit", booking: hold(BOOKING_ID, "MacLeod wedding", 1) }} rooms={ROOMS} venueId={VENUE}
        role="staff" onClose={onClose} onSaved={vi.fn<(message: string) => void>()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Mark expired…" }));
    fireEvent.keyDown(screen.getByRole("group", { name: "Mark MacLeod wedding expired?" }), { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Mark MacLeod wedding expired?" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(transitionBookingMock).not.toHaveBeenCalled();
  });

  it("confirms a hold at once: only a change that ends a booking's claim asks first", async () => {
    transitionBookingMock.mockResolvedValue({ booking: { title: "MacLeod wedding" }, promotedToFirst: [] });
    renderEnding(hold(BOOKING_ID, "MacLeod wedding", 1), []);
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));
    await waitFor(() => {
      expect(transitionBookingMock).toHaveBeenCalledWith(BOOKING_ID, "ink", undefined, undefined, undefined, standing(hold(BOOKING_ID, "MacLeod wedding", 1)));
    });
    // No question was put: the drawer's only groups are its fieldsets.
    expect(screen.queryByRole("group", { name: /\?$/u })).toBeNull();
  });

  it("names no hold from a date the board has not read whole, where the 1st option may be missing", () => {
    // The board has not read that date: its 1st option may lie outside the range read.
    renderEnding(hold(BOOKING_ID, "Guild dinner", 1), null);
    fireEvent.click(screen.getByRole("button", { name: "Release…" }));
    expect(screen.getByText(
      "Grand Hall, Fri 18 Sept 18:00–23:00: the provisional hold ends. Any hold behind it on that date moves up. Nothing is sent to the client.",
    )).toBeTruthy();
    cleanup();
    renderEnding(booking(), null);
    fireEvent.click(screen.getByRole("button", { name: "Cancel the booking…" }));
    expect(screen.getByText("Grand Hall, Fri 18 Sept 18:00–23:00: the confirmed booking ends. Nothing is sent to the client.")).toBeTruthy();
  });

  // Fraser wedding lies under a second confirmed booking too: with the first
  // cancelled the server still refuses to confirm it.
  it("does not say a hold can be confirmed while another confirmed booking stands over it, before or after", async () => {
    transitionBookingMock.mockResolvedValue({ booking: { title: "Chamber dinner" }, promotedToFirst: [] });
    const late = booking({ id: ROBERTSON, title: "Late supper", startsAt: "2026-09-18T22:00:00.000Z", endsAt: "2026-09-18T23:00:00.000Z" });
    const fraser = { ...hold(FRASER, "Fraser wedding", 1), endsAt: "2026-09-18T22:30:00.000Z" };
    const { onSaved } = renderEnding(booking(), [fraser, late]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel the booking…" }));
    expect(screen.getByText("Grand Hall, Fri 18 Sept 18:00–23:00: the confirmed booking ends. Nothing is sent to the client.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel the booking" }));
    await waitFor(() => { expect(onSaved.mock.calls[0]?.[0]).toBe("Cancelled Chamber dinner."); });
  });

  it("calls a 2nd option a 2nd option when a cancelled booking frees it, before and after", async () => {
    transitionBookingMock.mockResolvedValue({ booking: { title: "Chamber dinner" }, promotedToFirst: [] });
    const { onSaved } = renderEnding(booking(), [hold(ROBERTSON, "Robertson ceilidh", 2)]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel the booking…" }));
    expect(screen.getByText(
      "Grand Hall, Fri 18 Sept 18:00–23:00: the confirmed booking ends. Robertson ceilidh, 2nd option, can then be confirmed. Nothing is sent to the client.",
    )).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel the booking" }));
    await waitFor(() => { expect(onSaved.mock.calls[0]?.[0]).toBe("Cancelled Chamber dinner. Robertson ceilidh, 2nd option, can now be confirmed."); });
  });

  it("says what is confirmed on the date a hold becomes 1st option for", () => {
    renderEnding(hold(BOOKING_ID, "MacLeod wedding", 1), [hold(ROBERTSON, "Robertson ceilidh", 2), booking({ id: FRASER })]);
    fireEvent.click(screen.getByRole("button", { name: "Release…" }));
    expect(screen.getByText(
      "Grand Hall, Fri 18 Sept 18:00–23:00: the provisional hold ends. Robertson ceilidh becomes 1st option. Chamber dinner is confirmed then; a hold cannot be confirmed while it stands. Nothing is sent to the client.",
    )).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// A new hold's option follows the ladder (roadmap N3). The drawer used to
// default every new hold to 1st, so a hold placed where a 1st option stood
// made two 1st options. It now takes the next place the board has read, says
// what already holds the time, and follows the room and time until the booker
// sets an option.
// ---------------------------------------------------------------------------

describe("BookingDrawer — a new hold's option follows the ladder (roadmap N3)", () => {
  // Friday 18 September at the venue: its evening window is 17:00–23:00 BST.
  const FRIDAY = Date.parse("2026-09-17T23:00:00.000Z");
  const EVENING = Date.parse("2026-09-18T19:00:00.000Z");
  const fraser = booking({ id: "00000000-0000-4000-8000-0000000000f1", spaceId: SALOON, kind: "hold", state: "hold", title: "Fraser wedding", rank: 1 });
  const chamber = booking({ spaceId: SALOON, title: "Chamber dinner" });
  type Ladder = NonNullable<Parameters<typeof BookingDrawer>[0]["ladderPlace"]>;

  function renderCreate(ladder: Ladder): void {
    render(
      <BookingDrawer
        mode={{ kind: "create", spaceId: SALOON, dayStartMs: FRIDAY, ownerUserId: VENUE }}
        rooms={ROOMS}
        venueId={VENUE}
        role="staff"
        onClose={vi.fn<() => void>()}
        onSaved={vi.fn<(message: string) => void>()}
        ladderPlace={ladder}
      />,
    );
  }

  it("takes the next place, says what holds the time, and follows the time until an option is set", () => {
    // Fraser wedding holds the early evening; later, the Saloon is free.
    renderCreate((_spaceId, startMs) => (startMs < EVENING
      ? { kind: "read", rank: 2, holds: [fraser], confirmed: [chamber] }
      : { kind: "read", rank: 1, holds: [], confirmed: [] }));
    const option = screen.getByRole("spinbutton", { name: "Option" });
    expect((option as HTMLInputElement).value).toBe("2");
    const note = document.getElementById(option.getAttribute("aria-describedby") ?? "");
    expect(note?.textContent).toBe(
      "Chamber dinner is confirmed then; a hold cannot be confirmed while it stands. Held then: Fraser wedding (1st option).",
    );

    fireEvent.change(screen.getByLabelText("Starts"), { target: { value: "2026-09-18T21:00" } });
    expect((option as HTMLInputElement).value).toBe("1");
    expect(screen.getByText("Nothing else holds the Saloon then.")).toBeDefined();

    // Once the booker sets an option, the ladder no longer moves it.
    fireEvent.change(option, { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Starts"), { target: { value: "2026-09-18T18:00" } });
    expect((option as HTMLInputElement).value).toBe("3");
    expect(document.getElementById(option.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/Held then: Fraser wedding \(1st option\)\.$/u);
  });

  it("asks for a room when an enquiry's guest chose none, and holds no date until one is chosen", () => {
    const ladder = vi.fn<Ladder>(() => ({ kind: "read", rank: 1, holds: [], confirmed: [] }));
    render(
      <BookingDrawer
        mode={{
          kind: "convert",
          enquiry: { id: "00000000-0000-4000-8000-0000000000e1", spaceId: SALOON, roomChosen: false, name: "Elaine Fraser", eventType: "wedding", preferredDate: "2026-09-18" },
          ownerUserId: VENUE,
        }}
        rooms={ROOMS}
        venueId={VENUE}
        role="staff"
        onClose={vi.fn<() => void>()}
        onSaved={vi.fn<(message: string) => void>()}
        ladderPlace={ladder}
      />,
    );
    const room = screen.getByRole<HTMLSelectElement>("combobox", { name: "Room" });
    expect(room.value).toBe("");
    expect(room.selectedOptions[0]?.textContent).toBe("Choose a room");
    // No ladder is read for a room nobody has chosen.
    expect(ladder).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Hold the date" }));
    expect(screen.getByText("Choose a room.")).toBeDefined();
    expect(convertEnquiryMock).not.toHaveBeenCalled();

    fireEvent.change(room, { target: { value: SALOON } });
    expect(ladder).toHaveBeenCalled();
    expect(screen.queryByRole("option", { name: "Choose a room" })).toBeNull();
  });

  it("leaves an existing booking's option alone", () => {
    const ladder: Ladder = () => ({ kind: "read", rank: 4, holds: [], confirmed: [] });
    render(
      <BookingDrawer
        mode={{ kind: "edit", booking: fraser }}
        rooms={ROOMS}
        venueId={VENUE}
        role="staff"
        onClose={vi.fn<() => void>()}
        onSaved={vi.fn<(message: string) => void>()}
        ladderPlace={ladder}
      />,
    );
    expect(screen.getByRole<HTMLInputElement>("spinbutton", { name: "Option" }).value).toBe("1");
  });
});

// ---------------------------------------------------------------------------
// Making interest only provisional asks for the hold's details (roadmap N3).
// A live hold carries its place, a decision date and a dated next action,
// and the API now refuses one without; the drawer asks before it acts.
// ---------------------------------------------------------------------------

describe("BookingDrawer — making interest only provisional asks for the hold (roadmap N3)", () => {
  const prospect = booking({ id: "00000000-0000-4000-8000-0000000000f7", spaceId: SALOON, kind: "prospect", state: "prospect", title: "Law Society dinner" });
  type Ladder = NonNullable<Parameters<typeof BookingDrawer>[0]["ladderPlace"]>;
  const fraser = booking({ spaceId: SALOON, kind: "hold", state: "hold", title: "Fraser wedding", rank: 1 });

  function renderProspect(onSaved: SavedSpy = vi.fn<(message: string) => void>()): SavedSpy {
    const ladder: Ladder = () => ({ kind: "read", rank: 2, holds: [fraser], confirmed: [] });
    render(
      <BookingDrawer
        mode={{ kind: "edit", booking: prospect }}
        rooms={ROOMS}
        venueId={VENUE}
        role="staff"
        onClose={vi.fn<() => void>()}
        onSaved={onSaved}
        ladderPlace={ladder}
      />,
    );
    return onSaved;
  }

  it("asks for the place, the decision date and the dated next action, and refuses without them", async () => {
    renderProspect();
    fireEvent.click(screen.getByRole("button", { name: "Make it provisional…" }));
    const panel = screen.getByRole("group", { name: "Make Law Society dinner provisional?" });
    expect(within(panel).getByText(/A provisional hold has an option, a decision date and a dated next action\. You will own this hold\./u)).toBeDefined();
    expect(within(panel).getByText("Held then: Fraser wedding (1st option).")).toBeDefined();
    const option = within(panel).getByRole<HTMLInputElement>("spinbutton", { name: "Option" });
    expect(option.value).toBe("2");
    await waitFor(() => { expect(document.activeElement).toBe(option); });

    fireEvent.click(within(panel).getByRole("button", { name: "Make it provisional" }));
    expect(within(panel).getByText("A provisional hold needs a decision date.")).toBeDefined();
    expect(within(panel).getByText("A provisional hold needs a next action.")).toBeDefined();
    expect(within(panel).getByText("A provisional hold needs a date for its next action.")).toBeDefined();
    expect(transitionBookingMock).not.toHaveBeenCalled();
  });

  it("makes it provisional with what was given, and says where it stands", async () => {
    transitionBookingMock.mockResolvedValue({ booking: { ...prospect, kind: "hold", state: "hold", rank: 2 }, promotedToFirst: [] });
    const onSaved = renderProspect();
    fireEvent.click(screen.getByRole("button", { name: "Make it provisional…" }));
    const panel = screen.getByRole("group", { name: "Make Law Society dinner provisional?" });
    fireEvent.change(within(panel).getByLabelText("Decision date"), { target: { value: "2026-10-12T12:00" } });
    fireEvent.change(within(panel).getByLabelText("Next action"), { target: { value: "Send the dinner menus." } });
    fireEvent.change(within(panel).getByLabelText("Next action due"), { target: { value: "2026-10-01T10:00" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Make it provisional" }));
    await waitFor(() => { expect(onSaved.mock.calls[0]?.[0]).toBe("Law Society dinner is provisional, 2nd option."); });
    // Venue wall time (BST) to instants.
    expect(transitionBookingMock).toHaveBeenCalledWith(prospect.id, "hold", undefined, {
      decisionAt: "2026-10-12T11:00:00.000Z", nextAction: "Send the dinner menus.", nextActionDueAt: "2026-10-01T09:00:00.000Z", rank: 2,
    }, undefined, { ...standing(prospect), decisionAt: null, nextAction: null, nextActionDueAt: null, rank: null });
  });

  it("steps back with Escape, focus on its button, and the booking stays interest only", async () => {
    renderProspect();
    const button = screen.getByRole("button", { name: "Make it provisional…" });
    fireEvent.click(button);
    const panel = screen.getByRole("group", { name: "Make Law Society dinner provisional?" });
    fireEvent.keyDown(within(panel).getByLabelText("Next action"), { key: "Escape" });
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Make it provisional…" })); });
    expect(screen.queryByRole("group", { name: "Make Law Society dinner provisional?" })).toBeNull();
    expect(transitionBookingMock).not.toHaveBeenCalled();
  });
});

describe("BookingDrawer — the facts first, the next step in one place (roadmap N3)", () => {
  const NOW = Date.parse("2026-09-16T09:00:00.000Z");

  function renderAt(entry: CalendarBookingEntry): void {
    render(
      <BookingDrawer
        mode={{ kind: "edit", booking: entry }}
        rooms={ROOMS}
        venueId={VENUE}
        role="staff"
        nowMs={NOW}
        onClose={vi.fn<() => void>()}
        onSaved={vi.fn<(message: string) => void>()}
      />,
    );
  }

  /** The summary's facts as read: each label with its value. */
  function facts(): string[][] {
    return Array.from(document.querySelectorAll(".diary-booking-facts dt")).map((term) =>
      [term.textContent ?? "", term.nextElementSibling?.textContent ?? ""]);
  }

  it("says what a hold is, when and where it stands and when it was to be decided, before who owns it", () => {
    renderAt(booking({
      kind: "hold", state: "hold", rank: 2, title: "Guild dinner", startsAt: "2026-09-19T13:00:00.000Z",
      endsAt: "2026-09-19T22:30:00.000Z", decisionAt: "2026-09-14T11:00:00.000Z", ownerName: "Elaine Gray",
    }));
    const summary = screen.getByLabelText("Booking summary");
    expect(within(summary).getByText("Provisional · 2nd option")).toBeTruthy();
    expect(facts()).toEqual([
      ["When", "Sat 19 Sept · 14:00–23:30"],
      ["Room", "Grand Hall"],
      ["Decision was due", "Mon 14 Sept"],
      ["Owner", "Elaine Gray"],
      ["Client", "No client linked"],
    ]);
    expect(document.querySelector(".diary-booking-facts dd.is-overdue")?.textContent).toBe("Mon 14 Sept");
  });

  it("says a confirmed booking is confirmed, with no decision date, and names both days of one past midnight", () => {
    renderAt(booking({ startsAt: "2026-09-18T21:00:00.000Z", endsAt: "2026-09-19T01:30:00.000Z" }));
    expect(within(screen.getByLabelText("Booking summary")).getByText("Confirmed")).toBeTruthy();
    const when = facts().find(([label]) => label === "When")?.[1] ?? "";
    expect(when).toMatch(/18 Sept?.*22:00.*19 Sept?.*02:30/u);
    expect(facts().map(([label]) => label)).toEqual(["When", "Room", "Owner", "Client"]);
  });

  it("puts the next step under the facts, before the form's first field", () => {
    renderAt(booking({ kind: "hold", state: "hold", rank: 1, decisionAt: "2026-10-02T11:00:00.000Z" }));
    // Document order, read from the drawer's own elements.
    const order = Array.from(screen.getByRole("dialog").querySelectorAll("*"));
    const at = (element: Element): number => order.indexOf(element);
    const summary = at(screen.getByLabelText("Booking summary"));
    const nextStep = at(screen.getByRole("heading", { name: "Next step" }));
    const confirm = at(screen.getByRole("button", { name: "Confirm it" }));
    const title = at(screen.getByLabelText("Title"));
    expect(summary).toBeGreaterThanOrEqual(0);
    expect([summary < nextStep, nextStep < confirm, confirm < title]).toEqual([true, true, true]);
    expect(facts().find(([label]) => label === "Decide by")?.[1]).toBe("Fri 2 Oct");
  });
});

describe("BookingDrawer — extending a hold's decision (roadmap N3)", () => {
  // Wednesday 16 September 2026, 09:00 BST.
  const NOW = Date.parse("2026-09-16T08:00:00.000Z");
  const GUILD = booking({
    kind: "hold", state: "hold", rank: 1, title: "Guild dinner", decisionAt: "2026-09-21T11:00:00.000Z",
    startsAt: "2026-11-14T18:00:00.000Z", endsAt: "2026-11-14T23:00:00.000Z",
  });

  function renderHold(entry: CalendarBookingEntry, onSaved: SavedSpy = vi.fn<(message: string) => void>(), role = "staff"): void {
    render(
      <BookingDrawer
        mode={{ kind: "edit", booking: entry }}
        rooms={ROOMS}
        venueId={VENUE}
        role={role}
        nowMs={NOW}
        onClose={vi.fn<() => void>()}
        onSaved={onSaved}
      />,
    );
  }

  it("offers a week more beside Confirm it, and saves the decision date alone, saying the hold it was pressed on", async () => {
    updateBookingMock.mockResolvedValue({ ...GUILD, title: "Guild dinner" });
    const onSaved = vi.fn<(message: string) => void>();
    renderHold(GUILD, onSaved);
    const actions = screen.getByRole("heading", { name: "Next step" }).parentElement?.querySelectorAll("button") ?? [];
    expect(Array.from(actions).map((button) => button.textContent).slice(0, 2)).toEqual(["Confirm it", "Extend to Mon 28 Sept"]);
    fireEvent.click(screen.getByRole("button", { name: "Extend to Mon 28 Sept" }));
    await waitFor(() => { expect(onSaved.mock.calls[0]?.[0]).toBe("Guild dinner now decides by Mon 28 Sept."); });
    // The date it saw, and the standing, room, event and hours it was worked
    // out from: a hold confirmed, moved or retimed elsewhere since takes none.
    expect(updateBookingMock).toHaveBeenCalledWith(BOOKING_ID, {
      decisionAt: "2026-09-28T11:00:00.000Z", seen: { decisionAt: "2026-09-21T11:00:00.000Z", ...standing(GUILD) },
    });
  });

  it("says why under the next step when the extension cannot be saved, and keeps the drawer open", async () => {
    updateBookingMock.mockRejectedValue(new ApiError(409, "This booking changed while you were editing it.", "BOOKING_STALE"));
    const onSaved = vi.fn<(message: string) => void>();
    renderHold(GUILD, onSaved);
    fireEvent.click(screen.getByRole("button", { name: "Extend to Mon 28 Sept" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("This booking changed while you were editing it.");
    // Under the next step it came from, not below the form it sits above.
    expect(alert.closest(".diary-drawer-transitions")).not.toBeNull();
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Extend to Mon 28 Sept" })).toBeTruthy();
  });

  it("offers no extension when the event leaves no later day, for a confirmed booking, or to a read-only role", () => {
    renderHold({ ...GUILD, decisionAt: "2026-09-24T11:00:00.000Z", startsAt: "2026-09-25T17:00:00.000Z", endsAt: "2026-09-25T22:00:00.000Z" });
    expect(screen.getByRole("button", { name: "Confirm it" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Extend to/u })).toBeNull();
    cleanup();
    renderHold(booking());
    expect(screen.queryByRole("button", { name: /^Extend to/u })).toBeNull();
    cleanup();
    renderHold(GUILD, vi.fn<(message: string) => void>(), "hallkeeper");
    expect(screen.queryByRole("button", { name: /^Extend to/u })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Viewings (migration 0100; Blake, 19 October 2026): a show-round is booked
// from the Diary drawer, and from an enquiry's drawer beside its hold. It
// carries no hold's hygiene, option or event, and its one exit is said as
// the viewing's own.
// ---------------------------------------------------------------------------

// a11y-9: a field's error used to appear in red with nothing said and focus
// left on the button, so a screen reader heard a Save that did nothing. As
// the team and proposal forms do, each error is said as it appears and
// focus moves to the first field in error.
describe("BookingDrawer — a field in error is said and focused (a11y-9)", () => {
  const OWNER = "00000000-0000-4000-8000-0000000000aa";

  function renderCreate(): HTMLElement {
    render(
      <BookingDrawer
        mode={{ kind: "create", spaceId: GRAND_HALL, dayStartMs: Date.parse("2026-09-17T23:00:00.000Z"), ownerUserId: OWNER }}
        rooms={ROOMS}
        venueId={VENUE}
        role="staff"
        onClose={vi.fn<() => void>()}
        onSaved={vi.fn<(message: string) => void>()}
      />,
    );
    return screen.getByRole("dialog", { name: "New booking" });
  }

  it("says why the end cannot be saved and puts focus on it", async () => {
    const drawer = renderCreate();
    fireEvent.change(within(drawer).getByRole("combobox", { name: "Commitment" }), { target: { value: "prospect" } });
    fireEvent.change(within(drawer).getByLabelText("Title"), { target: { value: "Fraser wedding" } });
    const ends = within(drawer).getByLabelText<HTMLInputElement>(/^Ends/u);
    fireEvent.change(ends, { target: { value: "2026-09-18T09:00" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Add to the diary" }));

    const alert = await within(drawer).findByRole("alert");
    expect(alert.textContent).toBe("It must end after it starts.");
    await waitFor(() => { expect(document.activeElement).toBe(ends); });
    expect(ends.getAttribute("aria-invalid")).toBe("true");
    expect(createBookingMock).not.toHaveBeenCalled();
  });

  it("puts focus on the first field in error, in the order the form reads", async () => {
    const drawer = renderCreate();
    fireEvent.change(within(drawer).getByLabelText("Title"), { target: { value: "Fraser wedding" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Add to the diary" }));
    // A new hold without its decision date, next action or its date.
    await waitFor(() => { expect(within(drawer).getAllByRole("alert").length).toBeGreaterThanOrEqual(3); });
    await waitFor(() => { expect(document.activeElement).toBe(within(drawer).getByLabelText(/^Decision date/u)); });
  });
});

describe("BookingDrawer — a time the clocks skip", () => {
  it("is refused under its field with focus on it, nothing sent and what was typed kept, until another is chosen", async () => {
    createBookingMock.mockResolvedValue({ title: "Late ceilidh" });
    render(
      <BookingDrawer
        mode={{ kind: "create", spaceId: GRAND_HALL, dayStartMs: Date.parse("2027-03-28T00:00:00.000Z"), ownerUserId: VENUE }}
        rooms={ROOMS} venueId={VENUE} role="staff" onClose={vi.fn<() => void>()} onSaved={vi.fn<(message: string) => void>()}
        ladderPlace={() => ({ kind: "read", rank: 1, holds: [], confirmed: [] })}
      />,
    );
    fireEvent.change(screen.getByLabelText("Commitment"), { target: { value: "ink" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Late ceilidh" } });
    const starts = screen.getByLabelText<HTMLInputElement>("Starts");
    fireEvent.change(starts, { target: { value: "2027-03-28T01:30" } });
    fireEvent.change(screen.getByLabelText("Ends"), { target: { value: "2027-03-28T04:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Add to the diary" }));

    expect(screen.getByRole("alert").textContent).toBe("The clocks go forward that night and skip this time. Choose an earlier or a later one.");
    expect(starts.getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => { expect(document.activeElement).toBe(starts); });
    expect(starts.value).toBe("2027-03-28T01:30");
    expect(createBookingMock).not.toHaveBeenCalled();

    fireEvent.change(starts, { target: { value: "2027-03-28T02:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Add to the diary" }));
    await waitFor(() => { expect(createBookingMock).toHaveBeenCalledTimes(1); });
    expect(createBookingMock.mock.calls[0]?.[0]).toMatchObject({ startsAt: "2027-03-28T01:30:00.000Z", endsAt: "2027-03-28T03:00:00.000Z" });
  });
});

describe("BookingDrawer — a venue in New York", () => {
  afterEach(() => { readByTheClockOf(null); });

  it("saves six in the evening as six in that hall, and opens it again as six", async () => {
    readByTheClockOf("America/New_York");
    createBookingMock.mockResolvedValue({ title: "Winter ceilidh" });
    const { unmount } = render(
      <BookingDrawer
        mode={{ kind: "create", spaceId: GRAND_HALL, dayStartMs: Date.parse("2027-01-15T05:00:00.000Z"), ownerUserId: VENUE }}
        rooms={ROOMS} venueId={VENUE} role="staff" onClose={vi.fn<() => void>()} onSaved={vi.fn<(message: string) => void>()}
        ladderPlace={() => ({ kind: "read", rank: 1, holds: [], confirmed: [] })}
      />,
    );
    fireEvent.change(screen.getByLabelText("Commitment"), { target: { value: "ink" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Winter ceilidh" } });
    expect(screen.getByLabelText<HTMLInputElement>("Starts").value).toMatch(/^2027-01-15T/u);
    fireEvent.change(screen.getByLabelText("Starts"), { target: { value: "2027-01-15T18:00" } });
    fireEvent.change(screen.getByLabelText("Ends"), { target: { value: "2027-01-15T23:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Add to the diary" }));
    await waitFor(() => { expect(createBookingMock).toHaveBeenCalledTimes(1); });
    const saved = createBookingMock.mock.calls[0]?.[0] as { readonly startsAt: string; readonly endsAt: string };
    expect(saved).toMatchObject({ startsAt: "2027-01-15T23:00:00.000Z", endsAt: "2027-01-16T04:30:00.000Z" });
    unmount();

    render(
      <BookingDrawer
        mode={{ kind: "edit", booking: booking({ kind: "ink", state: "ink", startsAt: saved.startsAt, endsAt: saved.endsAt }) }}
        rooms={ROOMS} venueId={VENUE} role="staff" onClose={vi.fn<() => void>()} onSaved={vi.fn<(message: string) => void>()}
      />,
    );
    expect(screen.getByLabelText<HTMLInputElement>("Starts").value).toBe("2027-01-15T18:00");
    expect(screen.getByLabelText<HTMLInputElement>("Ends").value).toBe("2027-01-15T23:30");
  });
});

describe("BookingDrawer — viewings (migration 0100)", () => {
  const OWNER = "00000000-0000-4000-8000-0000000000aa";
  const ENQUIRY_ID = "00000000-0000-4000-8000-0000000000e9";

  function renderConvert(roomChosen: boolean, onSaved: SavedSpy = vi.fn<(message: string) => void>()): SavedSpy {
    render(
      <BookingDrawer
        mode={{
          kind: "convert",
          enquiry: { id: ENQUIRY_ID, spaceId: SALOON, roomChosen, name: "Elaine Fraser", eventType: "wedding", preferredDate: "2026-09-18" },
          ownerUserId: OWNER,
        }}
        rooms={ROOMS}
        venueId={VENUE}
        role="staff"
        onClose={vi.fn<() => void>()}
        onSaved={onSaved}
      />,
    );
    return onSaved;
  }

  it("offers Viewing when adding a booking, with no hold hygiene, option or event type", async () => {
    createBookingMock.mockResolvedValue({ title: "Law Society viewing" });
    const onSaved = vi.fn<(message: string) => void>();
    render(
      <BookingDrawer
        mode={{ kind: "create", spaceId: GRAND_HALL, dayStartMs: Date.parse("2026-09-17T23:00:00.000Z"), ownerUserId: OWNER }}
        rooms={ROOMS}
        venueId={VENUE}
        role="staff"
        onClose={vi.fn<() => void>()}
        onSaved={onSaved}
      />,
    );
    const commitment = screen.getByRole<HTMLSelectElement>("combobox", { name: "Commitment" });
    expect(Array.from(commitment.options).map((option) => option.textContent))
      .toEqual(["Provisional", "Confirmed", "House block", "Interest only", "Viewing"]);
    fireEvent.change(commitment, { target: { value: "viewing" } });
    expect(screen.queryByRole("spinbutton", { name: "Option" })).toBeNull();
    expect(screen.queryByLabelText("Decision date")).toBeNull();
    expect(screen.queryByLabelText("Event type")).toBeNull();
    expect(screen.getByText("You will host this viewing.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Law Society viewing" } });
    fireEvent.click(screen.getByRole("button", { name: "Add to the diary" }));
    await waitFor(() => { expect(onSaved).toHaveBeenCalledWith("Added Law Society viewing to the diary."); });
    expect(createBookingMock).toHaveBeenCalledWith({
      venueId: VENUE, spaceId: GRAND_HALL, kind: "viewing", title: "Law Society viewing",
      startsAt: "2026-09-18T16:00:00.000Z", endsAt: "2026-09-18T22:00:00.000Z", ownerUserId: OWNER,
    }, expect.stringMatching(/^[0-9a-f-]{36}$/u));
  });

  it("opens an enquiry's drawer on today's hold, unchanged, with a viewing beside it", () => {
    renderConvert(true);
    expect(screen.getByRole("dialog", { name: "Hold a date for this enquiry" })).toBeTruthy();
    const choice = screen.getByRole("group", { name: "For this enquiry" });
    expect(within(choice).getByRole<HTMLInputElement>("radio", { name: "Hold a date" }).checked).toBe(true);
    expect(within(choice).getByRole<HTMLInputElement>("radio", { name: "Book a viewing" }).checked).toBe(false);
    expect(screen.getByText("A provisional date for Elaine Fraser. The enquiry stays at the stage it is at.")).toBeTruthy();
    expect(screen.getByRole("spinbutton", { name: "Option" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hold the date" })).toBeTruthy();
  });

  it("books a viewing for the enquiry: an hour from the same start, its own words, and no hold", async () => {
    bookViewingMock.mockResolvedValue({ title: "Elaine Fraser — Wedding" });
    const onSaved = renderConvert(true);
    fireEvent.click(screen.getByRole("radio", { name: "Book a viewing" }));

    expect(screen.getByRole("dialog", { name: "Book a viewing for this enquiry" })).toBeTruthy();
    expect(screen.getByText("A viewing of a room for Elaine Fraser. It does not hold the date, and the enquiry stays at the stage it is at.")).toBeTruthy();
    expect(screen.queryByRole("spinbutton", { name: "Option" })).toBeNull();
    expect(screen.queryByLabelText("Decision date")).toBeNull();
    expect(screen.queryByLabelText("Event type")).toBeNull();
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Title" }).value).toBe("Elaine Fraser — Wedding");
    expect(screen.getByLabelText<HTMLInputElement>("Ends").value).toBe("2026-09-18T18:00");

    fireEvent.click(screen.getByRole("button", { name: "Book the viewing" }));
    await waitFor(() => { expect(onSaved).toHaveBeenCalledWith("Booked a viewing: Elaine Fraser — Wedding."); });
    expect(bookViewingMock).toHaveBeenCalledWith({
      enquiryId: ENQUIRY_ID, spaceId: SALOON, title: "Elaine Fraser — Wedding",
      startsAt: "2026-09-18T16:00:00.000Z", endsAt: "2026-09-18T17:00:00.000Z", ownerUserId: OWNER,
    });
    expect(convertEnquiryMock).not.toHaveBeenCalled();
  });

  it("asks for a room for a viewing when the guest named none, as the hold does", () => {
    renderConvert(false);
    fireEvent.click(screen.getByRole("radio", { name: "Book a viewing" }));
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Room" }).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Book the viewing" }));
    expect(screen.getByText("Choose a room.")).toBeTruthy();
    expect(bookViewingMock).not.toHaveBeenCalled();
  });

  it("says a viewing as a viewing, and calls it off in its own words", async () => {
    transitionBookingMock.mockResolvedValue({ booking: { title: "Fraser viewing" }, promotedToFirst: [] });
    const onSaved = vi.fn<(message: string) => void>();
    const viewing = booking({ kind: "viewing", state: "viewing", title: "Fraser viewing", eventType: null });
    renderEdit(viewing, onSaved);
    expect(within(screen.getByLabelText("Booking summary")).getByText("Viewing")).toBeTruthy();
    expect(screen.queryByText("Floor plan")).toBeNull();
    expect(screen.queryByLabelText("Event type")).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel the booking…" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Cancel the viewing…" }));
    const question = screen.getByRole("group", { name: "Cancel Fraser viewing?" });
    expect(question.getAttribute("data-tone")).toBe("amber");
    expect(within(question).getByText("Grand Hall, Fri 18 Sept 18:00–23:00: the viewing ends. Nothing is sent to the client.")).toBeTruthy();
    expect(within(question).queryByLabelText("Why it was lost (optional)")).toBeNull();
    fireEvent.click(within(question).getByRole("button", { name: "Cancel the viewing" }));
    await waitFor(() => { expect(onSaved.mock.calls[0]?.[0]).toBe("Cancelled Fraser viewing."); });
    expect(transitionBookingMock).toHaveBeenCalledWith(BOOKING_ID, "cancelled", undefined, undefined, undefined, standing(viewing));
  });
});

describe("BookingDrawer — why a booking was lost (migration 0100)", () => {
  const hold = booking({ kind: "hold", state: "hold", title: "MacLeod wedding", rank: 2, decisionAt: "2026-09-10T11:00:00.000Z" });

  function openLost(): HTMLElement {
    renderEdit(hold);
    fireEvent.click(screen.getByRole("button", { name: "Mark lost…" }));
    return screen.getByRole("group", { name: "Mark MacLeod wedding lost?" });
  }

  it("offers the reasons in plain words, none chosen until one is, beside the note", () => {
    const question = openLost();
    const reason = within(question).getByRole<HTMLSelectElement>("combobox", { name: "Why it was lost (optional)" });
    expect(Array.from(reason.options).map((option) => option.textContent)).toEqual([
      "No reason chosen", "Price", "Date taken by someone else", "Room or capacity didn't suit", "Chose another venue",
      "Plans changed or cancelled", "Stopped replying", "Other",
    ]);
    expect(reason.value).toBe("");
    expect(within(question).getByLabelText("Reason (optional, kept with this change)")).toBeTruthy();
  });

  it("sends the reason chosen with the loss, and the note with it", async () => {
    transitionBookingMock.mockResolvedValue({ booking: { title: "MacLeod wedding" }, promotedToFirst: [] });
    const question = openLost();
    fireEvent.change(within(question).getByLabelText("Why it was lost (optional)"), { target: { value: "chose_elsewhere" } });
    fireEvent.change(within(question).getByLabelText("Reason (optional, kept with this change)"), { target: { value: "Went to the Corinthian." } });
    fireEvent.click(within(question).getByRole("button", { name: "Mark lost" }));
    await waitFor(() => {
      expect(transitionBookingMock).toHaveBeenCalledWith(BOOKING_ID, "lost", "Went to the Corinthian.", undefined, "chose_elsewhere", standing(hold));
    });
  });

  it("still marks it lost when no reason is chosen, and sends none", async () => {
    transitionBookingMock.mockResolvedValue({ booking: { title: "MacLeod wedding" }, promotedToFirst: [] });
    const question = openLost();
    const reason = within(question).getByLabelText("Why it was lost (optional)");
    fireEvent.change(reason, { target: { value: "price" } });
    fireEvent.change(reason, { target: { value: "" } });
    fireEvent.click(within(question).getByRole("button", { name: "Mark lost" }));
    await waitFor(() => { expect(transitionBookingMock).toHaveBeenCalledWith(BOOKING_ID, "lost", undefined, undefined, undefined, standing(hold)); });
  });

  it("asks no reason of any other ending", () => {
    renderEdit(hold);
    fireEvent.click(screen.getByRole("button", { name: "Release…" }));
    expect(screen.getByRole("group", { name: "Release MacLeod wedding?" })).toBeTruthy();
    expect(screen.queryByLabelText("Why it was lost (optional)")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// A change made elsewhere since the drawer opened (the owner's decision of
// 5 December 2026: "Show both notes, let them choose"). The save is held:
// the colleague's note beside the draft, keep one or combine, nothing lost
// whichever is pressed; any other field changed elsewhere too shows its saved
// value and keeps the draft's; a field left alone takes the saved value.
// ---------------------------------------------------------------------------

describe("BookingDrawer — a change made elsewhere since it opened", () => {
  // Wednesday 16 September 2026, 16:00 BST; the colleague saved at 15:32.
  const NOW = Date.parse("2026-09-16T15:00:00.000Z");
  const opened = booking({ notes: "Doors at 18:00" });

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
  function changedElsewhere(booking: Booking, fields: readonly string[]): ApiError {
    return new ApiError(409, "This booking was changed elsewhere after it was opened here, so nothing was saved.",
      "BOOKING_CHANGED_SINCE_SEEN", { fields, booking });
  }
  function renderOpened(entry: CalendarBookingEntry, onSaved: SavedSpy = vi.fn<(message: string) => void>()): SavedSpy {
    render(
      <BookingDrawer
        mode={{ kind: "edit", booking: entry }}
        rooms={ROOMS}
        venueId={VENUE}
        role="staff"
        nowMs={NOW}
        onClose={vi.fn<() => void>()}
        onSaved={onSaved}
      />,
    );
    return onSaved;
  }

  it("holds a note saved over a colleague's, shows theirs beside mine, and saves the one chosen, nothing lost whichever is pressed", async () => {
    updateBookingMock
      .mockRejectedValueOnce(changedElsewhere(saved(opened, { notes: "Doors at 18:30" }), ["notes"]))
      .mockResolvedValueOnce({ title: "Chamber dinner and dance" });
    const onSaved = renderOpened(opened);
    fireEvent.change(screen.getByDisplayValue("Chamber dinner"), { target: { value: "Chamber dinner and dance" } });
    const notes = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    fireEvent.change(notes, { target: { value: "Doors at 18:00\nCake by the south door" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect((await screen.findByRole("alert")).textContent)
      .toBe("This booking was changed elsewhere at 15:32, so nothing was saved. The saved version is shown beside yours.");
    expect(updateBookingMock.mock.calls[0]).toEqual([BOOKING_ID, {
      title: "Chamber dinner and dance", notes: "Doors at 18:00\nCake by the south door",
      seen: { title: "Chamber dinner", notes: "Doors at 18:00" },
    }]);
    const choice = screen.getByRole("group", { name: NOTE_VERSIONS });
    expect(within(choice).getByText("Theirs").nextElementSibling?.textContent).toBe("Doors at 18:30");
    expect(within(choice).getByText("Mine").nextElementSibling?.textContent).toBe("Doors at 18:00\nCake by the south door");
    // The rest of the draft is as the person left it.
    expect(screen.getByDisplayValue("Chamber dinner and dance")).toBeTruthy();

    // The save waits for a choice: nothing is sent, and the choice takes focus.
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(updateBookingMock).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(choice);

    fireEvent.click(within(choice).getByRole("button", { name: "Keep theirs" }));
    expect(notes.value).toBe("Doors at 18:30");
    fireEvent.click(within(choice).getByRole("button", { name: "Keep mine" }));
    expect(notes.value).toBe("Doors at 18:00\nCake by the south door");
    fireEvent.click(within(choice).getByRole("button", { name: "Keep both" }));
    expect(notes.value).toBe("Doors at 18:30\nCake by the south door");
    expect(within(choice).getByRole("button", { name: "Keep both" }).getAttribute("aria-pressed")).toBe("true");
    // Both versions are still there, whichever was pressed.
    expect(within(choice).getByText("Theirs").nextElementSibling?.textContent).toBe("Doors at 18:30");
    expect(within(choice).getByText("Mine").nextElementSibling?.textContent).toBe("Doors at 18:00\nCake by the south door");

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(onSaved.mock.calls[0]?.[0]).toBe("Saved Chamber dinner and dance."); });
    expect(updateBookingMock.mock.calls[1]).toEqual([BOOKING_ID, {
      title: "Chamber dinner and dance", notes: "Doors at 18:30\nCake by the south door",
      seen: { title: "Chamber dinner", notes: "Doors at 18:30" },
    }]);
  });

  it("waits for one of the three to be pressed, and keeps as mine what the person writes with both versions in view", async () => {
    updateBookingMock
      .mockRejectedValueOnce(changedElsewhere(saved(opened, { notes: "Doors at 18:30" }), ["notes"]))
      .mockResolvedValueOnce({ title: "Chamber dinner" });
    renderOpened(opened);
    const notes = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    fireEvent.change(notes, { target: { value: "Doors at 18:00, cake by the south door" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(screen.queryByRole("group", { name: NOTE_VERSIONS })).not.toBeNull(); });
    const choice = screen.getByRole("group", { name: NOTE_VERSIONS });
    expect(within(choice).queryByRole("alert")).toBeNull();
    // Writing is not choosing: the save still waits, and what was written is mine.
    fireEvent.change(notes, { target: { value: "Doors at 18:30, cake by the south door" } });
    expect(within(choice).getByText("Mine").nextElementSibling?.textContent).toBe("Doors at 18:30, cake by the south door");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(updateBookingMock).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(choice);
    // And it says what it waits for, in the group that has focus.
    expect(within(choice).queryByRole("alert")?.textContent).toBe("Choose which note to keep, then save.");
    const waiting = within(choice).getByRole("alert");
    expect(waiting.textContent).toBe("Choose which note to keep, then save.");
    expect(choice.getAttribute("aria-describedby")).toBe(waiting.id);

    fireEvent.click(within(choice).getByRole("button", { name: "Keep theirs" }));
    expect(within(choice).queryByRole("alert")).toBeNull();
    expect(choice.getAttribute("aria-describedby")).toBeNull();
    expect(notes.value).toBe("Doors at 18:30");
    fireEvent.click(within(choice).getByRole("button", { name: "Keep mine" }));
    expect(notes.value).toBe("Doors at 18:30, cake by the south door");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(updateBookingMock).toHaveBeenCalledTimes(2); });
    expect(updateBookingMock.mock.calls[1]).toEqual([BOOKING_ID, {
      notes: "Doors at 18:30, cake by the south door", seen: { notes: "Doors at 18:30" },
    }]);
  });

  it("keeps the draft of another field changed elsewhere too, shows what was saved under it, and takes the saved value of every field left alone", async () => {
    updateBookingMock
      .mockRejectedValueOnce(changedElsewhere(saved(opened, { title: "Chamber supper", eventType: "supper", notes: "Piper at 18:45" }), ["title"]))
      .mockResolvedValueOnce({ title: "Guild dinner" });
    renderOpened(opened);
    fireEvent.change(screen.getByDisplayValue("Chamber dinner"), { target: { value: "Guild dinner" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("Saved elsewhere: Chamber supper")).toBeTruthy();
    expect(screen.getByDisplayValue("Guild dinner")).toBeTruthy();
    // Left alone here: what was saved elsewhere, so the next save cannot put the old back.
    expect(screen.getByDisplayValue("supper")).toBeTruthy();
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" }).value).toBe("Piper at 18:45");
    expect(screen.queryByRole("group", { name: NOTE_VERSIONS })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(updateBookingMock).toHaveBeenCalledTimes(2); });
    expect(updateBookingMock.mock.calls[1]).toEqual([BOOKING_ID, { title: "Guild dinner", seen: { title: "Chamber supper" } }]);
  });

  it("shows the evening as it was saved when a colleague has shortened it to start where the person's own later evening starts (T-1000)", async () => {
    // Opened at 18:00 to 23:00 on the venue's clock. A colleague has it start at 19:00; the person moves the whole evening an hour later.
    const evening = booking({ startsAt: "2026-09-18T17:00:00.000Z", endsAt: "2026-09-18T22:00:00.000Z" });
    const later = { startsAt: "2026-09-18T18:00:00.000Z", endsAt: "2026-09-18T23:00:00.000Z" };
    updateBookingMock
      .mockRejectedValueOnce(changedElsewhere(saved(evening, { startsAt: later.startsAt }), ["startsAt"]))
      .mockResolvedValueOnce({ title: evening.title });
    renderOpened(evening);
    fireEvent.change(screen.getByLabelText("Starts"), { target: { value: "2026-09-18T19:00" } });
    fireEvent.change(screen.getByLabelText("Ends"), { target: { value: "2026-09-19T00:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("This booking was changed elsewhere at 15:32, so nothing was saved. The saved version is shown beside yours.")).toBeTruthy();
    // The start is theirs and the person's alike; the end is what the two differ in.
    const beside = screen.getAllByText(/^Saved elsewhere: /u);
    expect(beside).toHaveLength(1);
    expect(beside[0]?.textContent).toMatch(/23:00/u);
    expect(beside[0]?.closest("label")?.textContent).toMatch(/^Ends/u);
    expect(screen.getByLabelText<HTMLInputElement>(/^Ends/u).value).toBe("2026-09-19T00:00");

    // Pressed again, knowing it: only the end is sent, over the end they were shown.
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(updateBookingMock).toHaveBeenCalledTimes(2); });
    expect(updateBookingMock.mock.calls[0]).toEqual([BOOKING_ID, { ...later, seen: { startsAt: evening.startsAt, endsAt: evening.endsAt } }]);
    expect(updateBookingMock.mock.calls[1]).toEqual([BOOKING_ID, { endsAt: later.endsAt, seen: { endsAt: evening.endsAt } }]);
  });

  it("says a step pressed on a booking moved elsewhere since, shows it as it now stands, and keeps the reason typed", async () => {
    const guild = booking({ kind: "hold", state: "hold", title: "Guild dinner", rank: 2, decisionAt: "2026-09-30T11:00:00.000Z" });
    const moved = saved(guild, { startsAt: "2026-09-18T16:00:00.000Z", endsAt: "2026-09-18T21:00:00.000Z" });
    transitionBookingMock
      .mockRejectedValueOnce(changedElsewhere(moved, ["startsAt", "endsAt"]))
      .mockResolvedValueOnce({ booking: { title: "Guild dinner" }, promotedToFirst: [] });
    renderOpened(guild);
    fireEvent.click(screen.getByRole("button", { name: "Release…" }));
    const question = screen.getByRole("group", { name: "Release Guild dinner?" });
    const reason = within(question).getByLabelText<HTMLTextAreaElement>("Reason (optional, kept with this change)");
    fireEvent.change(reason, { target: { value: "Chose another date" } });
    fireEvent.click(within(question).getByRole("button", { name: "Release it" }));

    expect((await within(question).findByRole("alert")).textContent)
      .toBe("This booking was changed elsewhere at 15:32, so nothing was changed. It now stands as shown above.");
    expect(within(screen.getByLabelText("Booking summary")).getByText("Fri 18 Sept · 17:00–22:00")).toBeTruthy();
    expect(reason.value).toBe("Chose another date");

    fireEvent.click(within(question).getByRole("button", { name: "Release it" }));
    await waitFor(() => { expect(transitionBookingMock).toHaveBeenCalledTimes(2); });
    expect(transitionBookingMock.mock.calls[1]).toEqual([BOOKING_ID, "released", "Chose another date", undefined, undefined,
      { state: "hold", spaceId: GRAND_HALL, eventId: null, startsAt: "2026-09-18T16:00:00.000Z", endsAt: "2026-09-18T21:00:00.000Z" }]);
  });

  it("steps back from a question that no longer stands, and says why under the next step", async () => {
    const guild = booking({ kind: "hold", state: "hold", title: "Guild dinner", rank: 1, decisionAt: "2026-09-30T11:00:00.000Z" });
    transitionBookingMock.mockRejectedValueOnce(changedElsewhere(saved(guild, { kind: "ink", state: "ink", rank: null }), ["state"]));
    renderOpened(guild);
    fireEvent.click(screen.getByRole("button", { name: "Release…" }));
    const question = within(screen.getByRole("group", { name: "Release Guild dinner?" }));
    fireEvent.change(question.getByLabelText("Reason (optional, kept with this change)"), { target: { value: "Chose another date" } });
    fireEvent.click(question.getByRole("button", { name: "Release it" }));
    await waitFor(() => { expect(screen.queryAllByRole("alert")).toHaveLength(2); });
    const alerts = screen.getAllByRole("alert");
    const refusal = alerts.find((alert) => alert.closest(".diary-drawer-transitions") !== null);
    expect(refusal?.textContent).toBe("This booking was changed elsewhere at 15:32, so nothing was changed. It now stands as shown above.");
    // The question that held the reason has gone, so the reason is said.
    expect(alerts.find((alert) => alert !== refusal)?.textContent).toBe("Not saved: Reason, Chose another date");
    expect(screen.queryByRole("group", { name: "Release Guild dinner?" })).toBeNull();
    expect(within(screen.getByLabelText("Booking summary")).getByText("Confirmed")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel the booking…" })).toBeTruthy();
  });

  it("makes interest only provisional sending only the details changed, and shows a detail changed elsewhere too under the person's own", async () => {
    const interest = booking({ id: "00000000-0000-4000-8000-0000000000f8", kind: "prospect", state: "prospect", title: "Law Society dinner",
      decisionAt: "2026-10-12T11:00:00.000Z", nextAction: "Call on Tuesday" });
    transitionBookingMock.mockRejectedValueOnce(changedElsewhere(saved(interest, { nextAction: "Call on Wednesday" }), ["nextAction"]));
    render(
      <BookingDrawer mode={{ kind: "edit", booking: interest }} rooms={ROOMS} venueId={VENUE} role="staff" nowMs={NOW}
        onClose={vi.fn<() => void>()} onSaved={vi.fn<(message: string) => void>()}
        ladderPlace={() => ({ kind: "read", rank: 2, holds: [], confirmed: [] })} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Make it provisional…" }));
    const panel = screen.getByRole("group", { name: "Make Law Society dinner provisional?" });
    fireEvent.change(within(panel).getByLabelText("Next action"), { target: { value: "Call on Monday" } });
    fireEvent.change(within(panel).getByLabelText("Next action due"), { target: { value: "2026-10-01T10:00" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Make it provisional" }));

    await waitFor(() => { expect(within(panel).getByText("Saved elsewhere: Call on Wednesday")).toBeTruthy(); });
    // The decision date was left as shown, so it was not sent.
    expect(transitionBookingMock.mock.calls[0]).toEqual([interest.id, "hold", undefined,
      { nextAction: "Call on Monday", nextActionDueAt: "2026-10-01T09:00:00.000Z", rank: 2 }, undefined,
      { state: "prospect", spaceId: GRAND_HALL, eventId: null, startsAt: interest.startsAt, endsAt: interest.endsAt,
        nextAction: "Call on Tuesday", nextActionDueAt: null, rank: null }]);
    expect(within(panel).getByRole("alert").textContent)
      .toBe("This booking was changed elsewhere at 15:32, so nothing was changed. It now stands as shown above.");
    expect(within(panel).getByDisplayValue("Call on Monday")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// The drawer after a refusal, by the one rule both its forms keep: a detail
// left as it was filled shows what is saved now; one the person changed keeps
// their words, with what was saved beside it where both changed it; what a
// form does not show is never sent; and nobody's own words are thrown away.
// ---------------------------------------------------------------------------

describe("BookingDrawer — after a refusal, both forms by one rule", () => {
  const NOW = Date.parse("2026-09-16T15:00:00.000Z");
  const OWNER = "00000000-0000-4000-8000-0000000000b1";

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
  function changedElsewhere(booking: Booking, fields: readonly string[]): ApiError {
    return new ApiError(409, "This booking was changed elsewhere after it was opened here, so nothing was saved.",
      "BOOKING_CHANGED_SINCE_SEEN", { fields, booking });
  }
  function drawerFor(entry: CalendarBookingEntry, extra: {
    readonly boardCopy?: CalendarBookingEntry;
    readonly onChangedElsewhere?: (asItStands: CalendarBookingEntry) => void;
  } = {}): ReactElement {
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
        onChangedElsewhere={extra.onChangedElsewhere}
      />
    );
  }
  const question = (): HTMLElement => screen.getByRole("group", { name: "Make Guild dinner provisional?" });
  // An answer a case set up and never used (a write that waited, or a case
  // that failed early) goes with the case, never to the next one's write.
  afterEach(() => {
    updateBookingMock.mockReset();
    transitionBookingMock.mockReset();
  });

  it("brings the question up to date when it is refused, so pressed again it writes no detail the person left over one saved elsewhere", async () => {
    const interest = booking({ kind: "prospect", state: "prospect", title: "Guild dinner",
      decisionAt: "2026-10-12T11:00:00.000Z", nextAction: "Call on Tuesday" });
    // Elsewhere, while the question was open: moved a day on, its decision
    // date and next action rewritten in the same save.
    const elsewhere = saved(interest, { startsAt: "2026-09-19T17:00:00.000Z", endsAt: "2026-09-19T22:00:00.000Z",
      decisionAt: "2026-10-15T11:00:00.000Z", nextAction: "Call on Wednesday" });
    transitionBookingMock
      .mockRejectedValueOnce(changedElsewhere(elsewhere, ["startsAt", "endsAt"]))
      .mockResolvedValueOnce({ booking: { ...elsewhere, kind: "hold", state: "hold", rank: 2 }, promotedToFirst: [] });
    render(drawerFor(interest));
    fireEvent.click(screen.getByRole("button", { name: "Make it provisional…" }));
    // Only the date of the next action is written here.
    fireEvent.change(within(question()).getByLabelText("Next action due"), { target: { value: "2026-10-01T10:00" } });
    fireEvent.click(within(question()).getByRole("button", { name: "Make it provisional" }));
    expect((await within(question()).findByRole("alert")).textContent)
      .toBe("This booking was changed elsewhere at 15:32, so nothing was changed. It now stands as shown above.");
    expect(transitionBookingMock.mock.calls[0]?.[3]).toEqual({ nextActionDueAt: "2026-10-01T09:00:00.000Z", rank: 2 });

    // What the person left shows what is saved now; what they wrote stays.
    expect(within(question()).getByDisplayValue("2026-10-15T12:00")).toBeTruthy();
    expect(within(question()).getByDisplayValue("Call on Wednesday")).toBeTruthy();
    expect(within(question()).getByDisplayValue("2026-10-01T10:00")).toBeTruthy();
    expect(within(question()).queryByText(/^Saved elsewhere/u)).toBeNull();

    fireEvent.click(within(question()).getByRole("button", { name: "Make it provisional" }));
    await waitFor(() => { expect(transitionBookingMock).toHaveBeenCalledTimes(2); });
    expect(transitionBookingMock.mock.calls[1]?.[3]).toEqual({ nextActionDueAt: "2026-10-01T09:00:00.000Z", rank: 2 });
    expect(transitionBookingMock.mock.calls[1]?.[5]).toEqual({ state: "prospect", spaceId: GRAND_HALL, eventId: null,
      startsAt: "2026-09-19T17:00:00.000Z", endsAt: "2026-09-19T22:00:00.000Z", nextActionDueAt: null, rank: null });
  });

  it("carries what the person wrote in a question that no longer applies into the form below, beside what was saved", async () => {
    const interest = booking({ kind: "prospect", state: "prospect", title: "Guild dinner",
      decisionAt: "2026-10-12T11:00:00.000Z", nextAction: "Call on Tuesday" });
    // Made provisional elsewhere, with a next action of its own.
    const elsewhere = saved(interest, { kind: "hold", state: "hold", rank: 1, ownerUserId: OWNER,
      nextAction: "Call on Wednesday", nextActionDueAt: "2026-09-30T09:00:00.000Z" });
    transitionBookingMock.mockRejectedValueOnce(changedElsewhere(elsewhere, ["state"]));
    updateBookingMock.mockResolvedValueOnce({ title: "Guild dinner" });
    render(drawerFor(interest));
    fireEvent.click(screen.getByRole("button", { name: "Make it provisional…" }));
    fireEvent.change(within(question()).getByLabelText("Next action"), { target: { value: "Call on Monday" } });
    fireEvent.change(within(question()).getByLabelText("Next action due"), { target: { value: "2026-10-01T10:00" } });
    fireEvent.click(within(question()).getByRole("button", { name: "Make it provisional" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("This booking was changed elsewhere at 15:32, so nothing was changed. It now stands as shown above.");
    expect(alert.closest(".diary-drawer-transitions")).not.toBeNull();
    expect(screen.queryByRole("group", { name: "Make Guild dinner provisional?" })).toBeNull();
    // The person's words, below, with what was saved beside them; the decision
    // date nobody here touched is what is saved.
    expect(screen.getByDisplayValue("Call on Monday")).toBeTruthy();
    expect(screen.getByText("Saved elsewhere: Call on Wednesday")).toBeTruthy();
    expect(screen.getByDisplayValue("2026-10-01T10:00")).toBeTruthy();
    expect(screen.getByText("Saved elsewhere: Wed 30 Sept 10:00")).toBeTruthy();
    expect(screen.getByDisplayValue("2026-10-12T12:00")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(updateBookingMock).toHaveBeenCalledTimes(1); });
    // Details only a hold has: the save says it saw a hold.
    expect(updateBookingMock.mock.calls[0]?.[1]).toEqual({
      nextAction: "Call on Monday", nextActionDueAt: "2026-10-01T09:00:00.000Z",
      seen: { nextAction: "Call on Wednesday", nextActionDueAt: "2026-09-30T09:00:00.000Z", state: "hold" },
    });
  });

  it("sends no option the form no longer shows, once the hold was confirmed elsewhere, and says nothing is beside the draft", async () => {
    const guild = booking({ kind: "hold", state: "hold", title: "Guild dinner", rank: 2, ownerUserId: OWNER,
      decisionAt: "2026-09-30T11:00:00.000Z", nextAction: "Send the menus", nextActionDueAt: "2026-09-20T09:00:00.000Z" });
    updateBookingMock
      .mockRejectedValueOnce(changedElsewhere(saved(guild, { kind: "ink", state: "ink", rank: null }), ["rank"]))
      .mockResolvedValueOnce({ title: "Guild dinner and dance" });
    render(drawerFor(guild));
    fireEvent.change(screen.getByDisplayValue("Guild dinner"), { target: { value: "Guild dinner and dance" } });
    fireEvent.change(screen.getByLabelText(/^Option/u), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const [refusal, unsent] = await screen.findAllByRole("alert");
    expect(refusal?.textContent).toBe("This booking was changed elsewhere at 15:32, so nothing was saved.");
    expect(unsent?.textContent).toBe("Not saved: Option, 3");
    expect(updateBookingMock.mock.calls[0]?.[1]).toMatchObject({ rank: 3, seen: { rank: 2 } });
    expect(screen.queryByLabelText(/^Option/u)).toBeNull();
    // Never sent, so said, where the person can copy it.
    expect(screen.getByText("Not saved: Option, 3")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(updateBookingMock).toHaveBeenCalledTimes(2); });
    expect(updateBookingMock.mock.calls[1]?.[1]).toEqual({ title: "Guild dinner and dance", seen: { title: "Guild dinner" } });
  });

  it("says each detail written in a question that meets a booking confirmed elsewhere, and sends none of them", async () => {
    const interest = booking({ kind: "prospect", state: "prospect", title: "Guild dinner",
      decisionAt: "2026-10-12T11:00:00.000Z", nextAction: "Call on Tuesday" });
    transitionBookingMock.mockRejectedValueOnce(changedElsewhere(saved(interest, { kind: "ink", state: "ink" }), ["state"]));
    const onClose = vi.fn<() => void>();
    render(
      <BookingDrawer mode={{ kind: "edit", booking: interest }} rooms={ROOMS} venueId={VENUE} role="staff" nowMs={NOW}
        onClose={onClose} onSaved={vi.fn<(message: string) => void>()}
        ladderPlace={() => ({ kind: "read", rank: 2, holds: [], confirmed: [] })} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Make it provisional…" }));
    fireEvent.change(within(question()).getByLabelText("Next action"), { target: { value: "Send the dinner menus by Friday" } });
    fireEvent.change(within(question()).getByLabelText("Next action due"), { target: { value: "2026-10-01T10:00" } });
    fireEvent.click(within(question()).getByRole("button", { name: "Make it provisional" }));

    const [refusal, unsent] = await screen.findAllByRole("alert");
    expect(refusal?.textContent).toBe("This booking was changed elsewhere at 15:32, so nothing was changed. It now stands as shown above.");
    const lines = Array.from(unsent?.querySelectorAll("p") ?? []).map((line) => line.textContent);
    expect(lines).toEqual(["Not saved: Next action, Send the dinner menus by Friday", "Not saved: Next action due, Thu 1 Oct 10:00"]);
    // A confirmed booking's form has no next action: nothing hidden is sent.
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(onClose).toHaveBeenCalled(); });
    expect(updateBookingMock).not.toHaveBeenCalled();
  });

  it("loses no line written in the note box when one of the three is pressed after a choice", async () => {
    const opened = booking({ notes: "Doors at 18:00" });
    updateBookingMock.mockRejectedValueOnce(changedElsewhere(saved(opened, { notes: "Doors at 18:30" }), ["notes"]));
    render(drawerFor(opened));
    const notes = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    fireEvent.change(notes, { target: { value: "Doors at 18:00\nCake by the south door" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const choice = await screen.findByRole("group", { name: NOTE_VERSIONS });
    fireEvent.click(within(choice).getByRole("button", { name: "Keep both" }));
    expect(notes.value).toBe("Doors at 18:30\nCake by the south door");
    // Written into the combined note, then another of the three pressed.
    fireEvent.change(notes, { target: { value: "Doors at 18:30\nCake by the south door\nFlorist at 17:00" } });
    fireEvent.click(within(choice).getByRole("button", { name: "Keep mine" }));
    expect(notes.value).toBe("Doors at 18:00\nCake by the south door\nFlorist at 17:00");
    expect(within(choice).getByText("Mine").nextElementSibling?.textContent).toBe("Doors at 18:00\nCake by the south door\nFlorist at 17:00");
    fireEvent.click(within(choice).getByRole("button", { name: "Keep theirs" }));
    expect(notes.value).toBe("Doors at 18:30");
    fireEvent.click(within(choice).getByRole("button", { name: "Keep both" }));
    expect(notes.value).toBe("Doors at 18:30\nCake by the south door\nFlorist at 17:00");
  });

  it("shows both versions when a colleague only took a line out, and Keep both leaves that line out", async () => {
    const opened = booking({ notes: "Doors at 18:00\nPiper at 18:45" });
    updateBookingMock
      .mockRejectedValueOnce(changedElsewhere(saved(opened, { notes: "Doors at 18:00" }), ["notes"]))
      .mockResolvedValueOnce({ title: "Chamber dinner" });
    render(drawerFor(opened));
    const notes = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    fireEvent.change(notes, { target: { value: "Doors at 18:00\nPiper at 18:45\nCake by the south door" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(screen.queryByRole("group", { name: NOTE_VERSIONS })).not.toBeNull(); });
    const choice = screen.getByRole("group", { name: NOTE_VERSIONS });
    expect(Array.from(choice.querySelectorAll(".diary-note-version-text")).map((version) => version.textContent))
      .toEqual(["Doors at 18:00", "Doors at 18:00\nPiper at 18:45\nCake by the south door"]);
    // Nothing is put back unseen: the save waits for one of the three.
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(updateBookingMock).toHaveBeenCalledTimes(1);
    fireEvent.click(within(choice).getByRole("button", { name: "Keep both" }));
    expect(notes.value).toBe("Doors at 18:00\nCake by the south door");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(updateBookingMock).toHaveBeenCalledTimes(2); });
    expect(updateBookingMock.mock.calls[1]?.[1]).toEqual({ notes: "Doors at 18:00\nCake by the south door", seen: { notes: "Doors at 18:00" } });
  });

  it("keeps a line written after Keep theirs that the note began with and the colleague has since taken out", async () => {
    const opened = booking({ notes: "Doors at 18:00" });
    updateBookingMock.mockRejectedValueOnce(changedElsewhere(saved(opened, { notes: "Doors at 19:00" }), ["notes"]));
    render(drawerFor(opened));
    const notes = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    fireEvent.change(notes, { target: { value: "Doors at 18:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const choice = await screen.findByRole("group", { name: NOTE_VERSIONS });
    fireEvent.click(within(choice).getByRole("button", { name: "Keep theirs" }));
    expect(notes.value).toBe("Doors at 19:00");
    // Written back in the colleague's note: the line the note began with.
    fireEvent.change(notes, { target: { value: "Doors at 18:00" } });
    fireEvent.click(within(choice).getByRole("button", { name: "Keep theirs" }));
    expect(within(choice).getByText("Mine").nextElementSibling?.textContent).toBe("Doors at 18:30\nDoors at 18:00");
    fireEvent.click(within(choice).getByRole("button", { name: "Keep mine" }));
    expect(notes.value).toBe("Doors at 18:30\nDoors at 18:00");
  });

  it("refused twice running, with the board reading again behind it, waits for a choice each time and loses nothing either person wrote", async () => {
    const opened = booking({ notes: "Doors at 18:00" });
    const first = saved(opened, { notes: "Doors at 18:30" });
    const second = saved(opened, { notes: "Doors at 18:30\nPiper at 18:45", updatedAt: "2026-09-16T14:40:00.000Z" });
    updateBookingMock
      .mockRejectedValueOnce(changedElsewhere(first, ["notes"]))
      .mockRejectedValueOnce(changedElsewhere(second, ["notes"]))
      .mockResolvedValueOnce({ title: "Chamber dinner" });
    const { rerender } = render(drawerFor(opened));
    const notes = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    fireEvent.change(notes, { target: { value: "Doors at 18:00\nCake by the south door" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("group", { name: NOTE_VERSIONS });
    // The board reads again: its newer copy names the booking and touches no draft.
    rerender(drawerFor(opened, { boardCopy: { ...opened, notes: "Doors at 18:30\nPiper at 18:45", ownerName: null } }));
    expect(notes.value).toBe("Doors at 18:00\nCake by the south door");

    fireEvent.click(within(screen.getByRole("group", { name: NOTE_VERSIONS })).getByRole("button", { name: "Keep both" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(updateBookingMock).toHaveBeenCalledTimes(2); });
    expect(updateBookingMock.mock.calls[1]?.[1]).toEqual({ notes: "Doors at 18:30\nCake by the south door", seen: { notes: "Doors at 18:30" } });

    // Refused again: the newer note beside the person's own (never the two
    // put together), their own back in the box, and the save waits once more.
    await waitFor(() => {
      expect(within(screen.getByRole("group", { name: NOTE_VERSIONS })).getByText("Theirs").nextElementSibling?.textContent)
        .toBe("Doors at 18:30\nPiper at 18:45");
    });
    const choice = screen.getByRole("group", { name: NOTE_VERSIONS });
    expect(within(choice).getByText("Mine").nextElementSibling?.textContent).toBe("Doors at 18:00\nCake by the south door");
    expect(notes.value).toBe("Doors at 18:00\nCake by the south door");
    expect(within(choice).getByRole("button", { name: "Keep both" }).getAttribute("aria-pressed")).toBe("false");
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

  it("keeps as the person's own what they wrote while the save was on its way, and tells the board the booking as it stands", async () => {
    const opened = booking({ notes: "Doors at 18:00" });
    let refuse: (reason: unknown) => void = () => undefined;
    updateBookingMock.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
    const told = vi.fn<(asItStands: CalendarBookingEntry) => void>();
    render(drawerFor(opened, { onChangedElsewhere: told }));
    const notes = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    fireEvent.change(notes, { target: { value: "Doors at 18:00\nCake" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    fireEvent.change(notes, { target: { value: "Doors at 18:00\nCake by the south door" } });
    refuse(changedElsewhere(saved(opened, { notes: "Doors at 18:30", startsAt: "2026-09-18T18:00:00.000Z" }), ["notes"]));

    const choice = await screen.findByRole("group", { name: NOTE_VERSIONS });
    expect(within(choice).getByText("Mine").nextElementSibling?.textContent).toBe("Doors at 18:00\nCake by the south door");
    expect(notes.value).toBe("Doors at 18:00\nCake by the south door");
    expect(told).toHaveBeenCalledTimes(1);
    expect(told.mock.calls[0]?.[0]).toMatchObject({ id: BOOKING_ID, notes: "Doors at 18:30", startsAt: "2026-09-18T18:00:00.000Z" });
  });

  it("saves a hold's next action saying it saw a hold, so one confirmed elsewhere takes none, and a title saying only the title", async () => {
    const guild = booking({ kind: "hold", state: "hold", title: "Guild dinner", rank: 1, ownerUserId: OWNER,
      decisionAt: "2026-09-30T11:00:00.000Z", nextAction: "Send the menus", nextActionDueAt: "2026-09-20T09:00:00.000Z" });
    updateBookingMock.mockResolvedValue(saved(guild));
    render(drawerFor(guild));
    fireEvent.change(screen.getByLabelText("Next action"), { target: { value: "Send the menus by Friday" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(updateBookingMock).toHaveBeenCalledTimes(1); });
    expect(updateBookingMock.mock.calls[0]?.[1]).toEqual({
      nextAction: "Send the menus by Friday", seen: { nextAction: "Send the menus", state: "hold" },
    });
    cleanup();

    // Two people changing two different fields both still save: a title says
    // nothing of the booking's standing.
    render(drawerFor(guild));
    fireEvent.change(screen.getByDisplayValue("Guild dinner"), { target: { value: "Guild dinner and dance" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(updateBookingMock).toHaveBeenCalledTimes(2); });
    expect(updateBookingMock.mock.calls[1]?.[1]).toEqual({ title: "Guild dinner and dance", seen: { title: "Guild dinner" } });
  });

  it("keeps both notes, the choice made and a value saved elsewhere through a save refused over a later change that brings nothing new for them", async () => {
    const guild = booking({ kind: "hold", state: "hold", title: "Guild dinner", rank: 1, ownerUserId: OWNER, notes: "Doors at 18:00",
      decisionAt: "2026-09-30T11:00:00.000Z", nextAction: "Send the menus", nextActionDueAt: "2026-09-20T09:00:00.000Z" });
    const first = saved(guild, { title: "Guild supper", notes: "Doors at 18:30" });
    // Then moved an hour on, the title and the note as they were after the first.
    const moved = saved(guild, { title: "Guild supper", notes: "Doors at 18:30", updatedAt: "2026-09-16T14:40:00.000Z",
      startsAt: "2026-09-18T18:00:00.000Z", endsAt: "2026-09-18T23:00:00.000Z" });
    updateBookingMock
      .mockRejectedValueOnce(changedElsewhere(first, ["title", "notes"]))
      .mockRejectedValueOnce(changedElsewhere(moved, ["endsAt"]));
    render(drawerFor(guild));
    fireEvent.change(screen.getByDisplayValue("Guild dinner"), { target: { value: "Guild dinner and dance" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "Doors at 18:00\nCake by the south door" } });
    // The end is changed here too, so a later save says the hours it saw.
    fireEvent.change(screen.getByLabelText(/^Ends/u), { target: { value: "2026-09-18T23:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const shown = await screen.findByRole("group", { name: NOTE_VERSIONS });
    // A save or a step waits for one of the three.
    fireEvent.click(within(shown).getByRole("button", { name: "Keep both" }));

    // With one pressed a step still waits: the title, the end and the note
    // chosen are the person's, and nobody has saved them. A step that landed
    // would close the drawer over them.
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));
    expect(transitionBookingMock).not.toHaveBeenCalled();
    expect(screen.getByText("Your changes to Title, Ends and Notes are not saved yet, so this step was not taken. Save or discard them first.")).toBeTruthy();

    // Saved again, on the hours shown, it meets the move and is refused.
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("This booking was changed elsewhere at 15:40, so nothing was saved. The saved version is shown beside yours.");
    // It brought nothing new for the title or the note: what was shown beside
    // the draft stays, and so do the choice and what it put in the box.
    expect(screen.queryByText("Saved elsewhere: Guild supper")).not.toBeNull();
    const choice = screen.queryByRole("group", { name: NOTE_VERSIONS });
    expect(Array.from(choice?.querySelectorAll(".diary-note-version-text") ?? []).map((version) => version.textContent))
      .toEqual(["Doors at 18:30", "Doors at 18:00\nCake by the south door"]);
    expect(choice === null ? null : within(choice).getByRole("button", { name: "Keep both" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" }).value).toBe("Doors at 18:30\nCake by the south door");
  });

  it("keeps a detail saved elsewhere beside the question's own through a second refusal that brings nothing new for it", async () => {
    const interest = booking({ kind: "prospect", state: "prospect", title: "Guild dinner",
      decisionAt: "2026-10-12T11:00:00.000Z", nextAction: "Call on Tuesday" });
    const first = saved(interest, { nextAction: "Call on Wednesday" });
    const moved = saved(interest, { nextAction: "Call on Wednesday", updatedAt: "2026-09-16T14:40:00.000Z",
      startsAt: "2026-09-19T17:00:00.000Z", endsAt: "2026-09-19T22:00:00.000Z" });
    transitionBookingMock
      .mockRejectedValueOnce(changedElsewhere(first, ["nextAction"]))
      .mockRejectedValueOnce(changedElsewhere(moved, ["startsAt", "endsAt"]));
    render(drawerFor(interest));
    fireEvent.click(screen.getByRole("button", { name: "Make it provisional…" }));
    fireEvent.change(within(question()).getByLabelText("Next action"), { target: { value: "Call on Monday" } });
    fireEvent.change(within(question()).getByLabelText("Next action due"), { target: { value: "2026-10-01T10:00" } });
    fireEvent.click(within(question()).getByRole("button", { name: "Make it provisional" }));
    await within(question()).findByText("Saved elsewhere: Call on Wednesday");

    fireEvent.click(within(question()).getByRole("button", { name: "Make it provisional" }));
    await within(question()).findByText("This booking was changed elsewhere at 15:40, so nothing was changed. It now stands as shown above.");
    expect(within(question()).queryByText("Saved elsewhere: Call on Wednesday")).not.toBeNull();
    expect(within(question()).getByDisplayValue("Call on Monday")).toBeTruthy();
  });

  describe("the two notes through a change refused over a later move", () => {
    const guild = booking({ kind: "hold", state: "hold", title: "Guild dinner", rank: 1, ownerUserId: OWNER, notes: "Doors at 18:00",
      decisionAt: "2026-09-30T11:00:00.000Z", nextAction: "Send the menus", nextActionDueAt: "2026-09-20T09:00:00.000Z" });
    const moved = { updatedAt: "2026-09-16T14:40:00.000Z", startsAt: "2026-09-18T18:00:00.000Z", endsAt: "2026-09-18T23:00:00.000Z" };
    const MINE = "Doors at 18:00\nCake by the south door";
    /** The note refused against a colleague's 18:30, and one of the three
     *  pressed (`choose`): a save or a step waits until one is. Then a change
     *  refused against the booking moved an hour on, its note then `later`.
     *  By a step (Confirm) where Keep theirs left nothing of the person's
     *  unsaved. Otherwise by a second save: a step waits while the note in
     *  the box is the person's and unsaved, and the end, changed here too,
     *  makes the save say the hours it saw and so meet the move. */
    async function refusedTwice(later: string, choose: (choice: HTMLElement) => void, by: "step" | "save"): Promise<HTMLTextAreaElement> {
      updateBookingMock.mockRejectedValueOnce(changedElsewhere(saved(guild, { notes: "Doors at 18:30" }), ["notes"]));
      const second = changedElsewhere(saved(guild, { ...moved, notes: later }), ["startsAt", "endsAt"]);
      if (by === "step") transitionBookingMock.mockRejectedValueOnce(second);
      else updateBookingMock.mockRejectedValueOnce(second);
      render(drawerFor(guild));
      const notes = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
      fireEvent.change(notes, { target: { value: MINE } });
      if (by === "save") fireEvent.change(screen.getByLabelText(/^Ends/u), { target: { value: "2026-09-18T23:30" } });
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      choose(await screen.findByRole("group", { name: NOTE_VERSIONS }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));
      if (by === "step") {
        await screen.findByText("This booking was changed elsewhere at 15:40, so nothing was changed. It now stands as shown above.");
        return notes;
      }
      // The step waited: nothing of it was sent.
      expect(transitionBookingMock).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      await screen.findByText(/^This booking was changed elsewhere at 15:40, so nothing was saved\./u);
      return notes;
    }
    const versions = (): (string | null)[] => Array.from(screen.queryByRole("group", { name: NOTE_VERSIONS })
      ?.querySelectorAll(".diary-note-version-text") ?? []).map((version) => version.textContent);
    const press = (name: string): void => {
      fireEvent.click(within(screen.getByRole("group", { name: NOTE_VERSIONS })).getByRole("button", { name }));
    };

    it("keeps both after Keep theirs put theirs in the box, and Keep mine brings the person's own words back", async () => {
      const notes = await refusedTwice("Doors at 18:30", (choice) => {
        fireEvent.click(within(choice).getByRole("button", { name: "Keep theirs" }));
      }, "step");
      expect(versions()).toEqual(["Doors at 18:30", MINE]);
      press("Keep mine");
      expect(notes.value).toBe(MINE);
    });

    it("keeps both from the note the person's own began as when theirs has changed again, so Keep both adds only what the person wrote", async () => {
      const notes = await refusedTwice("Doors at 19:00", (choice) => {
        fireEvent.click(within(choice).getByRole("button", { name: "Keep mine" }));
      }, "save");
      expect(versions()).toEqual(["Doors at 19:00", MINE]);
      press("Keep both");
      expect(notes.value).toBe("Doors at 19:00\nCake by the south door");
    });

    it("keeps the person's own as Mine after Keep both, so Keep mine still gives back their own words", async () => {
      const notes = await refusedTwice("Doors at 18:30", (choice) => {
        fireEvent.click(within(choice).getByRole("button", { name: "Keep both" }));
      }, "save");
      expect(versions()).toEqual(["Doors at 18:30", MINE]);
      expect(notes.value).toBe("Doors at 18:30\nCake by the south door");
      press("Keep mine");
      expect(notes.value).toBe(MINE);
    });

    it("asks again after Keep theirs when theirs has changed, with the person's own in the box, and keeps what they write there as theirs", async () => {
      const notes = await refusedTwice("Doors at 19:00", (choice) => {
        fireEvent.click(within(choice).getByRole("button", { name: "Keep theirs" }));
      }, "step");
      expect(versions()).toEqual(["Doors at 19:00", MINE]);
      expect(notes.value).toBe(MINE);
      const group = screen.getByRole("group", { name: NOTE_VERSIONS });
      expect(within(group).getByRole("button", { name: "Keep theirs" }).getAttribute("aria-pressed")).toBe("false");
      fireEvent.change(notes, { target: { value: `${MINE}\nFlorist at 17:00` } });
      expect(versions()).toEqual(["Doors at 19:00", `${MINE}\nFlorist at 17:00`]);
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      expect(updateBookingMock).toHaveBeenCalledTimes(1);
      press("Keep both");
      expect(notes.value).toBe("Doors at 19:00\nCake by the south door\nFlorist at 17:00");
    });

    it("keeps a choice made over the same two, so Save then sends what the box holds without asking again", async () => {
      await refusedTwice("Doors at 18:30", (choice) => {
        fireEvent.click(within(choice).getByRole("button", { name: "Keep both" }));
      }, "save");
      updateBookingMock.mockResolvedValueOnce(saved(guild));
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      await waitFor(() => { expect(updateBookingMock).toHaveBeenCalledTimes(3); });
      // The note as chosen, saying the note it was chosen over; and the end
      // the person set, saying the end the booking has since the move.
      expect(updateBookingMock.mock.calls[2]?.[1]).toEqual({
        endsAt: "2026-09-18T22:30:00.000Z", notes: "Doors at 18:30\nCake by the south door",
        seen: { endsAt: "2026-09-18T23:00:00.000Z", notes: "Doors at 18:30" },
      });
    });
  });
});

// ---------------------------------------------------------------------------
// While both notes wait for a choice, no step lands: a step that lands closes
// the drawer, and the person's note with it. Each one does what Save does.
// ---------------------------------------------------------------------------

describe("BookingDrawer — no step lands over the two notes", () => {
  const NOW = Date.parse("2026-09-16T15:00:00.000Z");
  const WAIT = "Choose which note to keep, then save.";
  const hold = booking({ kind: "hold", state: "hold", title: "Guild dinner", rank: 1, notes: "Doors at 18:00",
    decisionAt: "2026-09-21T11:00:00.000Z", startsAt: "2026-10-10T17:00:00.000Z", endsAt: "2026-10-10T22:00:00.000Z" });
  const interest = booking({ kind: "prospect", state: "prospect", title: "Guild dinner", notes: "Doors at 18:00",
    decisionAt: "2026-10-12T11:00:00.000Z", nextAction: "Call on Tuesday" });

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
  // A step that went ahead would land: what it would answer, so a drawer
  // that lets it go fails on what it sent, not on a missing answer.
  afterEach(() => {
    transitionBookingMock.mockReset();
    updateBookingMock.mockReset();
  });
  function renderAt(entry: CalendarBookingEntry): SavedSpy {
    // Whatever an earlier case left queued is gone before this one starts.
    transitionBookingMock.mockReset();
    updateBookingMock.mockReset();
    transitionBookingMock.mockResolvedValue({ booking: saved(entry, { state: "ink", kind: "ink" }), promotedToFirst: [] });
    updateBookingMock.mockResolvedValue(saved(entry));
    const onSaved = vi.fn<(message: string) => void>();
    render(
      <BookingDrawer mode={{ kind: "edit", booking: entry }} rooms={ROOMS} venueId={VENUE} role="staff" nowMs={NOW}
        onClose={vi.fn<() => void>()} onSaved={onSaved}
        ladderPlace={() => ({ kind: "read", rank: 2, holds: [], confirmed: [] })} />,
    );
    return onSaved;
  }
  /** The person's note refused over a colleague's: both versions shown, none chosen. */
  async function twoNotesWaiting(entry: CalendarBookingEntry): Promise<HTMLElement> {
    updateBookingMock.mockRejectedValueOnce(new ApiError(409, "This booking was changed elsewhere after it was opened here, so nothing was saved.",
      "BOOKING_CHANGED_SINCE_SEEN", { fields: ["notes"], booking: saved(entry, { notes: "Doors at 18:30" }) }));
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "Doors at 18:00\nCake by the south door" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(screen.queryByRole("group", { name: NOTE_VERSIONS })).not.toBeNull(); });
    return screen.getByRole("group", { name: NOTE_VERSIONS });
  }
  /** Nothing was sent or landed, and the group, with focus, says what it waits for. */
  function waited(group: HTMLElement, onSaved: SavedSpy): void {
    expect(transitionBookingMock).not.toHaveBeenCalled();
    expect(updateBookingMock).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(group);
    expect(within(group).queryByRole("alert")?.textContent).toBe(WAIT);
    expect(within(group).getByText("Mine").nextElementSibling?.textContent).toBe("Doors at 18:00\nCake by the south door");
  }

  it("keeps Confirm from landing until one of the three is pressed", async () => {
    const onSaved = renderAt(hold);
    const group = await twoNotesWaiting(hold);
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));
    waited(group, onSaved);
  });

  it("keeps Extend from landing until one of the three is pressed", async () => {
    const onSaved = renderAt(hold);
    const group = await twoNotesWaiting(hold);
    fireEvent.click(screen.getByRole("button", { name: "Extend to Mon 28 Sept" }));
    waited(group, onSaved);
  });

  it("keeps the step to provisional from starting until one of the three is pressed", async () => {
    const onSaved = renderAt(interest);
    const group = await twoNotesWaiting(interest);
    fireEvent.click(screen.getByRole("button", { name: "Make it provisional…" }));
    waited(group, onSaved);
    expect(screen.queryByRole("group", { name: "Make Guild dinner provisional?" })).toBeNull();
  });

  it("keeps an ending from starting until one of the three is pressed", async () => {
    const onSaved = renderAt(hold);
    const group = await twoNotesWaiting(hold);
    fireEvent.click(screen.getByRole("button", { name: "Release…" }));
    waited(group, onSaved);
    expect(screen.queryByRole("group", { name: "Release Guild dinner?" })).toBeNull();
  });

  it("keeps an ending asked before the two notes appeared from landing until one of the three is pressed", async () => {
    const onSaved = renderAt(hold);
    fireEvent.click(screen.getByRole("button", { name: "Release…" }));
    const question = screen.getByRole("group", { name: "Release Guild dinner?" });
    fireEvent.change(within(question).getByLabelText("Reason (optional, kept with this change)"), { target: { value: "They chose the Saloon" } });
    const group = await twoNotesWaiting(hold);
    fireEvent.click(screen.getByRole("button", { name: "Release it" }));
    waited(group, onSaved);
  });

  it("keeps a step to provisional asked before the two notes appeared from landing until one of the three is pressed", async () => {
    const onSaved = renderAt(interest);
    fireEvent.click(screen.getByRole("button", { name: "Make it provisional…" }));
    const group = await twoNotesWaiting(interest);
    fireEvent.click(screen.getByRole("button", { name: "Make it provisional" }));
    waited(group, onSaved);
  });
});

// ---------------------------------------------------------------------------
// A step refused because a colleague ended the booking since: the booking has
// no next step left, so the step area is gone, but the refusal, every "Not
// saved" line and the reason typed are still said, with focus on them.
// ---------------------------------------------------------------------------

describe("BookingDrawer — a step refused over a booking ended elsewhere", () => {
  const NOW = Date.parse("2026-09-16T15:00:00.000Z");
  const REFUSED = "This booking was changed elsewhere at 15:32, so nothing was changed. It now stands as shown above.";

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
  function changedElsewhere(booking: Booking, fields: readonly string[]): ApiError {
    return new ApiError(409, "This booking was changed elsewhere after it was opened here, so nothing was saved.",
      "BOOKING_CHANGED_SINCE_SEEN", { fields, booking });
  }
  function renderAt(entry: CalendarBookingEntry): void {
    render(
      <BookingDrawer mode={{ kind: "edit", booking: entry }} rooms={ROOMS} venueId={VENUE} role="staff" nowMs={NOW}
        onClose={vi.fn<() => void>()} onSaved={vi.fn<(message: string) => void>()}
        ladderPlace={() => ({ kind: "read", rank: 2, holds: [], confirmed: [] })} />,
    );
  }
  const guild = booking({ kind: "hold", state: "hold", title: "Guild dinner", rank: 1, decisionAt: "2026-09-30T11:00:00.000Z" });

  it("says a step to provisional refused over a booking marked lost, and each detail written in it", async () => {
    const interest = booking({ kind: "prospect", state: "prospect", title: "Guild dinner",
      decisionAt: "2026-10-12T11:00:00.000Z", nextAction: "Call on Tuesday" });
    transitionBookingMock.mockRejectedValueOnce(changedElsewhere(saved(interest, { status: "lost", state: "lost" }), ["state"]));
    renderAt(interest);
    fireEvent.click(screen.getByRole("button", { name: "Make it provisional…" }));
    const question = screen.getByRole("group", { name: "Make Guild dinner provisional?" });
    fireEvent.change(within(question).getByLabelText("Next action"), { target: { value: "Ring the client on Tuesday" } });
    fireEvent.change(within(question).getByLabelText("Next action due"), { target: { value: "2026-10-01T10:00" } });
    fireEvent.click(within(question).getByRole("button", { name: "Make it provisional" }));

    await waitFor(() => { expect(screen.queryAllByRole("alert")).toHaveLength(2); });
    const [refusal, unsent] = screen.getAllByRole("alert");
    expect(refusal?.textContent).toBe(REFUSED);
    expect(Array.from(unsent?.querySelectorAll("p") ?? []).map((line) => line.textContent))
      .toEqual(["Not saved: Next action, Ring the client on Tuesday", "Not saved: Next action due, Thu 1 Oct 10:00"]);
    // No next step is left: the booking is lost, and the question has gone.
    expect(screen.queryByRole("heading", { name: "Next step" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Make Guild dinner provisional?" })).toBeNull();
    expect(within(screen.getByLabelText("Booking summary")).getByText("Lost")).toBeTruthy();
    await waitFor(() => { expect(document.activeElement).toBe(refusal?.parentElement); });
  });

  it("says a release refused over a booking marked lost, and the reason typed for it", async () => {
    transitionBookingMock.mockRejectedValueOnce(changedElsewhere(saved(guild, { status: "lost", state: "lost" }), ["state"]));
    renderAt(guild);
    fireEvent.click(screen.getByRole("button", { name: "Release…" }));
    const question = screen.getByRole("group", { name: "Release Guild dinner?" });
    fireEvent.change(within(question).getByLabelText("Reason (optional, kept with this change)"), { target: { value: "  They chose the Saloon  " } });
    fireEvent.click(within(question).getByRole("button", { name: "Release it" }));

    await waitFor(() => { expect(screen.queryAllByRole("alert")).toHaveLength(2); });
    const [refusal, unsent] = screen.getAllByRole("alert");
    expect(refusal?.textContent).toBe(REFUSED);
    expect(unsent?.textContent).toBe("Not saved: Reason, They chose the Saloon");
    expect(screen.queryByRole("group", { name: "Release Guild dinner?" })).toBeNull();
    expect(within(screen.getByLabelText("Booking summary")).getByText("Lost")).toBeTruthy();
    await waitFor(() => { expect(document.activeElement).toBe(refusal?.parentElement); });
  });

  it("says Confirm refused over a booking released, and an extension whose refusal finds it released", async () => {
    transitionBookingMock.mockRejectedValueOnce(changedElsewhere(saved(guild, { status: "released", state: "released" }), ["state"]));
    renderAt(guild);
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));
    await waitFor(() => { expect(screen.queryAllByRole("alert")).toHaveLength(1); });
    const refusal = screen.getByRole("alert");
    expect(refusal.textContent).toBe(REFUSED);
    expect(screen.queryByRole("button", { name: "Confirm it" })).toBeNull();
    expect(within(screen.getByLabelText("Booking summary")).getByText("Released")).toBeTruthy();
    await waitFor(() => { expect(document.activeElement).toBe(refusal.parentElement); });
    cleanup();

    // An extension refused, the booking as the refusal gives it released since
    // (as a refusal replayed by its code is read again).
    const november = { ...guild, startsAt: "2026-11-14T18:00:00.000Z", endsAt: "2026-11-14T23:00:00.000Z" };
    updateBookingMock.mockRejectedValueOnce(changedElsewhere(saved(november, { status: "released", state: "released" }), ["state"]));
    renderAt(november);
    fireEvent.click(screen.getByRole("button", { name: /^Extend to/u }));
    await waitFor(() => { expect(screen.queryAllByRole("alert")).toHaveLength(1); });
    const extension = screen.getByRole("alert");
    expect(extension.textContent).toBe(REFUSED);
    expect(screen.queryByRole("button", { name: /^Extend to/u })).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(extension.parentElement); });
  });
});

// ---------------------------------------------------------------------------
// A next step waits for changes nobody saved. A step that lands closes the
// drawer, and whatever its form held with it; a booking that has ended takes
// no edit afterwards, and a confirmed one none of a hold's details. So
// Confirm, Extend, the step to provisional and every ending wait, and say
// which fields are changed: the person saves or discards them first.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// The server takes no change to a booking that has left the Diary. The drawer
// offered one all the same, and a save over a booking ended since was met with
// a refusal that said nothing of what had been typed.
// ---------------------------------------------------------------------------
describe("BookingDrawer — a booking that has ended is a record", () => {
  const NOW = Date.parse("2026-09-16T15:00:00.000Z");
  const guild = booking({ kind: "hold", state: "hold", title: "Guild dinner", rank: 1, decisionAt: "2026-09-30T11:00:00.000Z", notes: "Doors at 18:00" });
  const notActive = (): ApiError => new ApiError(409, "This booking is no longer active.", "BOOKING_NOT_ACTIVE");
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
  function renderAt(entry: CalendarBookingEntry, onBehind: () => void = () => undefined, confirmed: readonly CalendarBookingEntry[] = []): void {
    render(
      <BookingDrawer mode={{ kind: "edit", booking: entry }} rooms={ROOMS} venueId={VENUE} role="staff" nowMs={NOW}
        onClose={vi.fn<() => void>()} onSaved={vi.fn<(message: string) => void>()} onBehind={onBehind}
        ladderPlace={() => ({ kind: "read", rank: 2, holds: [], confirmed })} />,
    );
  }
  const titleField = (): HTMLInputElement => screen.getByRole<HTMLInputElement>("textbox", { name: "Title" });

  it.each(["released", "expired", "cancelled", "lost"] as const)("opens one that was %s to be read: nothing to change, and focus on Close", (state) => {
    renderAt(booking({ status: state, state }));
    expect(screen.getByText("This booking has ended. It is kept as a record and can no longer be changed.")).toBeTruthy();
    expect(titleField().closest("fieldset")?.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Next step" })).toBeNull();
    // Close, and nothing that reads as if it would throw the booking away.
    expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent)).toEqual(["Close"]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
    fireEvent.submit(document.querySelector("form") as HTMLFormElement);
    expect(updateBookingMock).not.toHaveBeenCalled();
  });

  it("opens the plan of one that has ended, and promises none to interest that was lost", () => {
    renderAt(booking({ status: "released", state: "released", eventId: EVENT_ID }));
    expect(screen.getByRole("link", { name: "Open the plan" })).toBeTruthy();
    cleanup();
    renderAt(booking({ status: "lost", state: "lost", kind: "prospect", eventId: null, rank: null }));
    expect(screen.queryByRole("heading", { name: "Floor plan" })).toBeNull();
    cleanup();
    // While it lives, interest still says when its plan starts.
    renderAt(booking({ kind: "prospect", state: "prospect", eventId: null, rank: null }));
    expect(screen.getByText("The floor plan starts when this date is made provisional or confirmed.")).toBeTruthy();
  });

  it("says each thing typed for one that ended while it was open, shows the record, and offers no more changes", async () => {
    updateBookingMock.mockRejectedValueOnce(notActive());
    getBookingMock.mockResolvedValueOnce(saved(guild, { status: "released", state: "released" }));
    renderAt(guild);
    fireEvent.change(titleField(), { target: { value: "Guild supper" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "Doors at 18:00\nAllergy at table 4" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => { expect(screen.queryAllByRole("alert")).toHaveLength(2); });
    const [refusal, unsent] = screen.getAllByRole("alert");
    expect(refusal?.textContent).toBe("This booking was changed elsewhere at 15:32, so nothing was saved.");
    expect(screen.getByText("This booking has ended. It is kept as a record and can no longer be changed.")).toBeTruthy();
    expect(Array.from(unsent?.querySelectorAll("p") ?? []).map((line) => line.textContent)).toEqual([
      "Not saved: Title, Guild supper", "Not saved: Notes, Doors at 18:00\nAllergy at table 4",
    ]);
    expect(getBookingMock).toHaveBeenCalledWith(BOOKING_ID);
    expect(titleField().value).toBe("Guild dinner");
    expect(titleField().closest("fieldset")?.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Next step" })).toBeNull();
    expect(within(screen.getByLabelText("Booking summary")).getByText("Released")).toBeTruthy();
  });

  // With a question about the booking open, the form's own Save can meet the
  // refusal. Nothing asks that question of a booking that has ended, so what
  // was given in it is said with the rest, and the drawer is one press from closed.
  const interest = booking({ kind: "prospect", state: "prospect", title: "Guild dinner", rank: null, notes: "Doors at 18:00",
    decisionAt: "2026-10-12T11:00:00.000Z", nextAction: "Call on Tuesday" });
  const reasonField = "Reason (optional, kept with this change)";
  it.each<[string, CalendarBookingEntry, string, (question: HTMLElement) => void, readonly string[]]>([
    ["to release it", guild, "Release…", (question) => {
      fireEvent.change(within(question).getByLabelText(reasonField), { target: { value: "They chose the Saloon " } });
    }, ["Not saved: Reason, They chose the Saloon"]],
    ["to mark it lost", interest, "Mark lost…", (question) => {
      fireEvent.change(within(question).getByLabelText("Why it was lost (optional)"), { target: { value: "chose_elsewhere" } });
      fireEvent.change(within(question).getByLabelText(reasonField), { target: { value: "The hotel by the river" } });
    }, ["Not saved: Why it was lost, Chose another venue", "Not saved: Reason, The hotel by the river"]],
    ["to make it provisional", interest, "Make it provisional…", (question) => {
      fireEvent.change(within(question).getByLabelText("Next action"), { target: { value: "Ring the client on Tuesday" } });
    }, ["Not saved: Next action, Ring the client on Tuesday"]],
  ])("says what was given in the open question %s too, and closes at the first Escape", async (_what, entry, asks, give, given) => {
    updateBookingMock.mockRejectedValueOnce(notActive());
    getBookingMock.mockResolvedValueOnce(saved(entry, { status: "expired", state: "expired" }));
    const onClose = vi.fn<() => void>();
    render(
      <BookingDrawer mode={{ kind: "edit", booking: entry }} rooms={ROOMS} venueId={VENUE} role="staff" nowMs={NOW}
        onClose={onClose} onSaved={vi.fn<(message: string) => void>()}
        ladderPlace={() => ({ kind: "read", rank: 2, holds: [], confirmed: [] })} />,
    );
    fireEvent.click(screen.getByRole("button", { name: asks }));
    give(screen.getByRole("group", { name: /Guild dinner/u }));
    fireEvent.change(titleField(), { target: { value: "Guild supper" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => { expect(screen.queryAllByRole("alert")).toHaveLength(2); });
    const said = Array.from(screen.getAllByRole("alert")[1]?.querySelectorAll("p") ?? []).map((line) => line.textContent);
    expect(said).toHaveLength(given.length + 1);
    expect(said).toEqual(expect.arrayContaining(["Not saved: Title, Guild supper", ...given]));
    expect(screen.queryByRole("group", { name: /Guild dinner/u })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says it has ended and keeps what was typed when the record cannot be read, and has the board read again", async () => {
    updateBookingMock.mockRejectedValueOnce(notActive());
    getBookingMock.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    const onBehind = vi.fn<() => void>();
    renderAt(guild, onBehind);
    fireEvent.change(titleField(), { target: { value: "Guild supper" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This booking has ended since you last saw it, so nothing was changed.");
    expect(titleField().value).toBe("Guild supper");
    expect(onBehind).toHaveBeenCalledTimes(1);
  });

  it("names the confirmed bookings that have the room when Confirm is refused, and has the board read again", async () => {
    const chamber = booking({ id: "00000000-0000-4000-8000-0000000000d1" });
    const lodge = booking({ id: "00000000-0000-4000-8000-0000000000d2", title: "Lodge supper" });
    const taken = (): ApiError => new ApiError(409, "That slot is taken.", "INK_SLOT_TAKEN");
    for (const [confirmed, said] of [
      [[chamber], "Chamber dinner is confirmed in Grand Hall at that time, so nothing was changed."],
      [[chamber, lodge], "Chamber dinner and Lodge supper are confirmed in Grand Hall at that time, so nothing was changed."],
      [[], "Another booking is confirmed in that room at that time, so nothing was changed."],
    ] as const) {
      const onBehind = vi.fn<() => void>();
      transitionBookingMock.mockRejectedValueOnce(taken());
      renderAt(guild, onBehind, confirmed);
      fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));
      expect((await screen.findByRole("alert")).textContent).toBe(said);
      expect(onBehind).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });

  it("says before it is pressed what a provisional hold needs, on the fields themselves too", () => {
    renderAt(guild);
    expect(screen.getByText("A provisional hold needs a decision date, a next action and the day it is due.")).toBeTruthy();
    const required = [...document.querySelectorAll("form [aria-required='true']")].map((field) => field.closest("label")?.textContent ?? field.id);
    expect(required).toHaveLength(3);
  });
});

describe("BookingDrawer — keeps what was typed: a next step waits for changes nobody saved", () => {
  // Wednesday 16 September 2026, 09:00 BST.
  const NOW = Date.parse("2026-09-16T08:00:00.000Z");
  const guild = booking({
    kind: "hold", state: "hold", rank: 1, title: "Guild dinner", notes: "Doors at 18:00", decisionAt: "2026-09-21T11:00:00.000Z",
    startsAt: "2026-11-14T18:00:00.000Z", endsAt: "2026-11-14T23:00:00.000Z",
  });
  const interest = booking({ kind: "prospect", state: "prospect", title: "Guild dinner", notes: "Doors at 18:00",
    decisionAt: "2026-10-12T11:00:00.000Z", nextAction: "Call on Tuesday" });
  const waits = (fields: string): string =>
    `Your changes to ${fields} are not saved yet, so this step was not taken. Save or discard them first.`;

  // An answer a case set up and never used goes with the case.
  afterEach(() => {
    transitionBookingMock.mockReset();
    updateBookingMock.mockReset();
  });
  function renderAt(entry: CalendarBookingEntry): SavedSpy {
    // A step that went ahead would land: what it would answer, so a drawer
    // that lets it go fails on what it sent, not on a missing answer.
    transitionBookingMock.mockResolvedValue({ booking: { title: entry.title }, promotedToFirst: [] });
    updateBookingMock.mockResolvedValue({ title: entry.title });
    const onSaved = vi.fn<(message: string) => void>();
    render(
      <BookingDrawer mode={{ kind: "edit", booking: entry }} rooms={ROOMS} venueId={VENUE} role="staff" nowMs={NOW}
        onClose={vi.fn<() => void>()} onSaved={onSaved} />,
    );
    return onSaved;
  }
  function writeNote(value: string): void {
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value } });
  }
  /** Nothing was sent and the drawer is still open, its words as written. */
  function nothingSent(onSaved: SavedSpy): void {
    expect(transitionBookingMock).not.toHaveBeenCalled();
    expect(updateBookingMock).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  }
  /** A save refused because a colleague changed the booking at 08:32: the
   *  fields of it they changed, and the booking as they left it. */
  function changedElsewhere(entry: CalendarBookingEntry, fields: readonly string[], overrides: Partial<Booking>): ApiError {
    const now: Booking = {
      id: entry.id, venueId: VENUE, spaceId: entry.spaceId, eventId: entry.eventId, kind: entry.kind, status: entry.status,
      state: entry.state, title: entry.title, eventType: entry.eventType, startsAt: entry.startsAt, endsAt: entry.endsAt,
      rank: entry.rank, jointFlag: entry.jointFlag, decisionAt: entry.decisionAt, ownerUserId: entry.ownerUserId,
      nextAction: entry.nextAction, nextActionDueAt: entry.nextActionDueAt, seriesId: entry.seriesId, notes: entry.notes ?? null,
      createdBy: null, enquiryId: null, createdAt: "2026-09-01T09:00:00.000Z", updatedAt: "2026-09-16T07:32:00.000Z",
      ...overrides,
    };
    return new ApiError(409, "This booking was changed elsewhere after it was opened here, so nothing was saved.",
      "BOOKING_CHANGED_SINCE_SEEN", { fields, booking: now });
  }

  it("keeps Confirm from landing over a room and a note changed here, says which, and Save then sends them", async () => {
    const onSaved = renderAt(guild);
    fireEvent.change(screen.getByRole("combobox", { name: "Room" }), { target: { value: SALOON } });
    writeNote("Doors at 18:00\nCake by the south door");
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));

    nothingSent(onSaved);
    const said = screen.getByRole("alert");
    expect(said.textContent).toBe(waits("Room and Notes"));
    // Under the next step that was pressed, and the button is still there.
    expect(said.closest(".diary-drawer-transitions")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Confirm it" })).toBeTruthy();
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" }).value).toBe("Doors at 18:00\nCake by the south door");

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(onSaved.mock.calls[0]?.[0]).toBe("Saved Guild dinner."); });
    expect(updateBookingMock).toHaveBeenCalledWith(BOOKING_ID, {
      spaceId: SALOON, notes: "Doors at 18:00\nCake by the south door", seen: { spaceId: GRAND_HALL, notes: "Doors at 18:00" },
    });
    expect(transitionBookingMock).not.toHaveBeenCalled();
  });

  it("names every field changed, in the order the form reads", () => {
    const onSaved = renderAt(guild);
    writeNote("Doors at 18:30");
    fireEvent.change(screen.getByLabelText("Next action due"), { target: { value: "2026-09-18T10:00" } });
    fireEvent.click(screen.getByLabelText("Joint 1st"));
    fireEvent.change(screen.getByLabelText(/^Ends/u), { target: { value: "2026-11-14T23:30" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Guild dinner and dance" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));
    nothingSent(onSaved);
    expect(screen.getByRole("alert").textContent).toBe(waits("Title, Ends, Joint 1st, Next action due and Notes"));
  });

  it.each([
    ["Event type", /^Event type/u, "dinner dance"],
    ["Starts", /^Starts/u, "2026-11-14T18:30"],
    ["Option", /^Option/u, "2"],
    ["Decision date", /^Decision date/u, "2026-09-25T12:00"],
    ["Next action", /^Next action(?! due)/u, "Call the caterer"],
  ] as const)("keeps Confirm from landing over a change to %s alone, and says so", (name, label, value) => {
    const onSaved = renderAt({ ...guild, nextAction: "Call on Tuesday", nextActionDueAt: "2026-09-18T09:00:00.000Z" });
    const field = screen.getByLabelText<HTMLInputElement>(label);
    fireEvent.change(field, { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));
    nothingSent(onSaved);
    expect(screen.getByRole("alert").textContent).toBe(waits(name));
    expect(field.value).toBe(value);
  });

  it("keeps Extend from landing over a note changed here", () => {
    const onSaved = renderAt(guild);
    writeNote("Doors at 18:00\nCake by the south door");
    fireEvent.click(screen.getByRole("button", { name: "Extend to Mon 28 Sept" }));
    nothingSent(onSaved);
    expect(screen.getByRole("alert").textContent).toBe(waits("Notes"));
  });

  it("keeps an ending from starting over a title changed here", () => {
    const onSaved = renderAt(guild);
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Guild dinner and dance" } });
    fireEvent.click(screen.getByRole("button", { name: "Release…" }));
    nothingSent(onSaved);
    expect(screen.queryByRole("group", { name: "Release Guild dinner?" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe(waits("Title"));
  });

  it("keeps the step to provisional from starting over a note changed here", () => {
    const onSaved = renderAt(interest);
    writeNote("Doors at 18:30");
    fireEvent.click(screen.getByRole("button", { name: "Make it provisional…" }));
    nothingSent(onSaved);
    expect(screen.queryByRole("group", { name: "Make Guild dinner provisional?" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe(waits("Notes"));
  });

  it("keeps an ending asked before the change from landing, and says so beside its reason", () => {
    const onSaved = renderAt(guild);
    fireEvent.click(screen.getByRole("button", { name: "Release…" }));
    const question = screen.getByRole("group", { name: "Release Guild dinner?" });
    const reason = within(question).getByLabelText<HTMLTextAreaElement>("Reason (optional, kept with this change)");
    fireEvent.change(reason, { target: { value: "They chose the Saloon" } });
    writeNote("Released: they chose the Saloon");
    fireEvent.click(within(question).getByRole("button", { name: "Release it" }));
    nothingSent(onSaved);
    expect(within(question).getByRole("alert").textContent).toBe(waits("Notes"));
    expect(reason.value).toBe("They chose the Saloon");
  });

  it("keeps a step to provisional asked before the change from landing, and says so in its question", () => {
    const onSaved = renderAt(interest);
    fireEvent.click(screen.getByRole("button", { name: "Make it provisional…" }));
    const question = screen.getByRole("group", { name: "Make Guild dinner provisional?" });
    fireEvent.change(within(question).getByLabelText("Next action due"), { target: { value: "2026-10-01T10:00" } });
    writeNote("Doors at 18:30");
    fireEvent.click(within(question).getByRole("button", { name: "Make it provisional" }));
    nothingSent(onSaved);
    expect(within(question).getByRole("alert").textContent).toBe(waits("Notes"));
    expect(within(question).getByLabelText<HTMLInputElement>("Next action due").value).toBe("2026-10-01T10:00");
  });

  /** The drawer open on `entry`, its Save answered with the booking as saved
   *  with `saved` changed. */
  function renderSavingAs(entry: CalendarBookingEntry, saved: Partial<Booking>): {
    readonly onSaved: ReturnType<typeof vi.fn<(message: string, booking?: Booking, staysOpenOver?: CalendarBookingEntry) => void>>;
    readonly onClose: ReturnType<typeof vi.fn<() => void>>;
  } {
    const answer = (changedElsewhere(entry, [], { updatedAt: "2026-09-16T08:01:00.000Z", ...saved }).details as { booking: Booking }).booking;
    updateBookingMock.mockResolvedValue(answer);
    transitionBookingMock.mockResolvedValue({ booking: answer, promotedToFirst: [] });
    const onSaved = vi.fn<(message: string, booking?: Booking, staysOpenOver?: CalendarBookingEntry) => void>();
    const onClose = vi.fn<() => void>();
    render(
      <BookingDrawer mode={{ kind: "edit", booking: entry }} rooms={ROOMS} venueId={VENUE} role="staff" nowMs={NOW}
        onClose={onClose} onSaved={onSaved} />,
    );
    return { onSaved, onClose };
  }

  it("keeps an ending and its reason open through the Save it waited for, then takes the ending with that reason", async () => {
    const { onSaved, onClose } = renderSavingAs(guild, { notes: "Released: they chose the Saloon" });
    fireEvent.click(screen.getByRole("button", { name: "Release…" }));
    const reason = within(screen.getByRole("group", { name: "Release Guild dinner?" }))
      .getByLabelText<HTMLTextAreaElement>("Reason (optional, kept with this change)");
    fireEvent.change(reason, { target: { value: "They chose the Saloon" } });
    writeNote("Released: they chose the Saloon");
    fireEvent.click(screen.getByRole("button", { name: "Release it" }));
    expect(transitionBookingMock).not.toHaveBeenCalled();

    // As the line says: Save first.
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(onSaved).toHaveBeenCalledTimes(1); });
    expect(updateBookingMock).toHaveBeenCalledWith(BOOKING_ID, {
      notes: "Released: they chose the Saloon", seen: { notes: "Doors at 18:00" },
    });
    // Said as saved, and the drawer stays open over the booking as saved.
    expect(onSaved.mock.calls[0]?.[0]).toBe("Saved Guild dinner.");
    expect(onSaved.mock.calls[0]?.[2]).toMatchObject({ id: BOOKING_ID, notes: "Released: they chose the Saloon" });
    expect(onClose).not.toHaveBeenCalled();
    // The question and its reason are as they were; the form holds nothing unsaved.
    const question = screen.getByRole("group", { name: "Release Guild dinner?" });
    expect(within(question).getByLabelText<HTMLTextAreaElement>("Reason (optional, kept with this change)").value).toBe("They chose the Saloon");
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" }).value).toBe("Released: they chose the Saloon");
    expect(within(question).queryByRole("alert")).toBeNull();

    // The release now goes, with the reason typed before the save.
    fireEvent.click(within(question).getByRole("button", { name: "Release it" }));
    await waitFor(() => { expect(transitionBookingMock).toHaveBeenCalledTimes(1); });
    expect(transitionBookingMock.mock.calls[0]?.[0]).toBe(BOOKING_ID);
    expect(transitionBookingMock.mock.calls[0]?.[2]).toBe("They chose the Saloon");
  });

  it("keeps the step to provisional and its details open through the Save it waited for", async () => {
    const { onSaved, onClose } = renderSavingAs(interest, { notes: "Doors at 18:30" });
    fireEvent.click(screen.getByRole("button", { name: "Make it provisional…" }));
    fireEvent.change(within(screen.getByRole("group", { name: "Make Guild dinner provisional?" })).getByLabelText("Next action due"),
      { target: { value: "2026-10-01T10:00" } });
    writeNote("Doors at 18:30");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(onSaved).toHaveBeenCalledTimes(1); });
    expect(onSaved.mock.calls[0]?.[2]).toMatchObject({ id: BOOKING_ID, notes: "Doors at 18:30" });
    expect(onClose).not.toHaveBeenCalled();
    const question = screen.getByRole("group", { name: "Make Guild dinner provisional?" });
    expect(within(question).getByLabelText<HTMLInputElement>("Next action due").value).toBe("2026-10-01T10:00");
  });

  // A booking cannot be without these once it has them: a change can set
  // them, never empty them. Emptied, Save says so under the field and sends
  // nothing, rather than leaving the value as it was and saying "Saved".
  it.each([
    [/^Starts/u, "Choose when it starts."],
    [/^Ends/u, "Choose when it ends."],
    [/^Option/u, "The option is a whole number, 1 or more."],
    [/^Decision date/u, "A provisional hold needs a decision date."],
    [/^Next action(?! due)/u, "A provisional hold needs a next action."],
    [/^Next action due/u, "A provisional hold needs a date for its next action."],
  ] as const)("says %s cannot be emptied, under it, and saves nothing, also beside another change", async (label, problem) => {
    const onSaved = renderAt({ ...guild, nextAction: "Call on Tuesday", nextActionDueAt: "2026-09-18T09:00:00.000Z" });
    const field = screen.getByLabelText<HTMLInputElement>(label);
    expect(field.value).not.toBe("");
    fireEvent.change(field, { target: { value: "" } });
    writeNote("Doors at 18:30");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => { expect(field.getAttribute("aria-invalid")).toBe("true"); });
    expect(field.closest("label")?.textContent).toContain(problem);
    nothingSent(onSaved);
    // What was typed stays.
    expect(field.value).toBe("");
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" }).value).toBe("Doors at 18:30");
  });

  it("still closes with the save when no next step is being asked", async () => {
    const { onSaved } = renderSavingAs(guild, { notes: "Doors at 18:30" });
    writeNote("Doors at 18:30");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(onSaved).toHaveBeenCalledTimes(1); });
    expect(onSaved.mock.calls[0]?.[2]).toBeUndefined();
  });

  it("waits over a change a save would refuse as it stands, and names its field", () => {
    const onSaved = renderAt(guild);
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));
    nothingSent(onSaved);
    expect(screen.getByRole("alert").textContent).toBe(waits("Title"));
  });

  it("says it waits only while that is so: the line goes when the form changes, and the step goes once the change is put back", async () => {
    renderAt(guild);
    writeNote("Doors at 18:30");
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));
    expect(transitionBookingMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(waits("Notes"));
    // Put back as it was: nothing is unsaved, and nothing says it is.
    writeNote("Doors at 18:00");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));
    await waitFor(() => { expect(transitionBookingMock).toHaveBeenCalledWith(BOOKING_ID, "ink", undefined, undefined, undefined, standing(guild)); });
    expect(screen.queryByText(waits("Notes"))).toBeNull();
  });

  it("takes the line away when the form is changed again, still unsaved, and says it afresh when the step is pressed again", () => {
    const onSaved = renderAt(guild);
    writeNote("Doors at 18:30");
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));
    expect(screen.getByRole("alert").textContent).toBe(waits("Notes"));
    // Written on, neither as it was nor as it stood when the step was
    // pressed: the line spoke of that press, and goes.
    writeNote("Doors at 18:30, cake at 21:00");
    expect(screen.queryByRole("alert")).toBeNull();
    // It is still not saved, so the step still waits, and says what for now.
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Guild dinner and dance" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));
    expect(screen.getByRole("alert").textContent).toBe(waits("Title and Notes"));
    nothingSent(onSaved);
  });

  it("waits over the note chosen from two versions until it is saved, and keeps both versions and the choice", async () => {
    const onSaved = renderAt(guild);
    updateBookingMock.mockReset();
    updateBookingMock.mockRejectedValueOnce(changedElsewhere(guild, ["notes"], { notes: "Doors at 18:30" }));
    writeNote("Doors at 18:00\nCake by the south door");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const choice = await screen.findByRole("group", { name: NOTE_VERSIONS });
    fireEvent.click(within(choice).getByRole("button", { name: "Keep both" }));
    // The note in the box is the person's choice, and nobody has saved it.
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));
    expect(transitionBookingMock).not.toHaveBeenCalled();
    expect(updateBookingMock).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByText(waits("Notes")).closest(".diary-drawer-transitions")).not.toBeNull();
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" }).value).toBe("Doors at 18:30\nCake by the south door");
    expect(within(choice).getByRole("button", { name: "Keep both" }).getAttribute("aria-pressed")).toBe("true");
    expect(Array.from(choice.querySelectorAll(".diary-note-version-text")).map((version) => version.textContent))
      .toEqual(["Doors at 18:30", "Doors at 18:00\nCake by the south door"]);
    // Keep theirs leaves nothing of the person's to save: the step goes, on
    // the booking as it now stands.
    fireEvent.click(within(choice).getByRole("button", { name: "Keep theirs" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));
    await waitFor(() => { expect(transitionBookingMock).toHaveBeenCalledWith(BOOKING_ID, "ink", undefined, undefined, undefined, standing(guild)); });
  });

  it("does not wait over a detail the form no longer shows: it can never be saved, and is already said as not saved", async () => {
    renderAt(guild);
    updateBookingMock.mockReset();
    // Confirmed elsewhere while an option was being set here: a confirmed booking has none.
    updateBookingMock.mockRejectedValueOnce(changedElsewhere(guild, ["rank"], { kind: "ink", state: "ink", rank: null }));
    fireEvent.change(screen.getByLabelText(/^Option/u), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Not saved: Option, 3")).toBeTruthy();
    expect(screen.queryByLabelText(/^Option/u)).toBeNull();
    // Nothing the form shows is changed, so the next step is not held back.
    fireEvent.click(screen.getByRole("button", { name: "Cancel the booking…" }));
    expect(screen.getByRole("group", { name: "Cancel Guild dinner?" })).toBeTruthy();
    expect(screen.queryByText(/are not saved yet/u)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// While a save or a step is on its way the form is held. What is typed then
// is not in what was sent, and a landing closes the drawer over it. A failure
// gives the form back as it was sent, with focus where it was.
// ---------------------------------------------------------------------------

describe("BookingDrawer — keeps what was typed: the form is held while a save or a step is on its way", () => {
  const OWNER = "00000000-0000-4000-8000-0000000000aa";
  const guild = booking({ kind: "hold", state: "hold", rank: 1, title: "Guild dinner", notes: "Doors at 18:00",
    decisionAt: "2026-09-30T11:00:00.000Z" });
  // One nobody answered keeps the form held: BookingDrawer.unheard.test.tsx.
  const refusal = (): ApiError => new ApiError(400, "That note is too long.", "VALIDATION_ERROR");

  afterEach(() => {
    transitionBookingMock.mockReset();
    updateBookingMock.mockReset();
    createBookingMock.mockReset();
  });
  /** The form's fields, all inside the one fieldset that holds them. */
  const fields = (): HTMLFieldSetElement => {
    const found = document.querySelector<HTMLFieldSetElement>("fieldset.diary-form-fields");
    if (found === null) throw new Error("the form has no fieldset");
    return found;
  };

  it("holds every field while a save is on its way, and gives the draft back as it was sent when the save fails", async () => {
    let fail: (reason: unknown) => void = () => undefined;
    updateBookingMock
      .mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }))
      .mockResolvedValueOnce({ title: "Guild dinner" });
    const { onSaved } = renderEdit(guild);
    const notes = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    expect(fields().disabled).toBe(false);
    fireEvent.change(notes, { target: { value: "Doors at 18:00\nCake by the south door" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    // On its way: the room, the title, the hold's details and the note take
    // no typing, being inside the held form.
    expect(fields().disabled).toBe(true);
    for (const field of [notes, screen.getByRole("combobox", { name: "Room" }), screen.getByRole("textbox", { name: "Title" }),
      screen.getByLabelText("Next action"), screen.getByLabelText("Joint 1st")]) {
      expect(field.closest("fieldset.diary-form-fields")).toBe(fields());
    }

    fail(refusal());
    expect((await screen.findByRole("alert")).textContent).toBe("That note is too long.");
    // Not saved: the draft is as it was sent, and can be written in again.
    expect(fields().disabled).toBe(false);
    expect(notes.value).toBe("Doors at 18:00\nCake by the south door");
    fireEvent.change(notes, { target: { value: "Doors at 18:00\nCake by the south door\nPiper at 18:45" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(onSaved.mock.calls[0]?.[0]).toBe("Saved Guild dinner."); });
    expect(updateBookingMock.mock.calls[1]).toEqual([BOOKING_ID, {
      notes: "Doors at 18:00\nCake by the south door\nPiper at 18:45", seen: { notes: "Doors at 18:00" },
    }]);
  });

  it("holds the form while a step is on its way", async () => {
    let land: (answer: unknown) => void = () => undefined;
    transitionBookingMock.mockReturnValueOnce(new Promise((resolve) => { land = resolve; }));
    const { onSaved } = renderEdit(guild);
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }));
    expect(fields().disabled).toBe(true);
    land({ booking: { title: "Guild dinner" }, promotedToFirst: [] });
    await waitFor(() => { expect(onSaved).toHaveBeenCalledTimes(1); });
  });

  it("holds a new booking's form while it is being added, and gives it back when that fails", async () => {
    let fail: (reason: unknown) => void = () => undefined;
    createBookingMock.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
    render(
      <BookingDrawer mode={{ kind: "create", spaceId: GRAND_HALL, dayStartMs: Date.parse("2026-09-17T23:00:00.000Z"), ownerUserId: OWNER }}
        rooms={ROOMS} venueId={VENUE} role="staff" onClose={vi.fn<() => void>()} onSaved={vi.fn<(message: string) => void>()} />,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Commitment" }), { target: { value: "prospect" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Fraser wedding" } });
    fireEvent.click(screen.getByRole("button", { name: "Add to the diary" }));
    expect(fields().disabled).toBe(true);
    fail(refusal());
    await screen.findByRole("alert");
    expect(fields().disabled).toBe(false);
    expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("Fraser wedding");
  });

  it("gives focus back to the field it was in when the wait ends with the drawer still open", async () => {
    let fail: (reason: unknown) => void = () => undefined;
    updateBookingMock.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
    renderEdit(guild);
    const notes = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    notes.focus();
    fireEvent.change(notes, { target: { value: "Doors at 18:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(document.activeElement).toBe(notes);
    // A browser takes focus from a field once it is held.
    notes.blur();
    expect(document.activeElement).toBe(document.body);
    fail(refusal());
    await screen.findByRole("alert");
    expect(document.activeElement).toBe(notes);
  });

  it("leaves focus where the person has put it since, outside the drawer", async () => {
    let fail: (reason: unknown) => void = () => undefined;
    updateBookingMock.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
    renderEdit(guild);
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    try {
      const notes = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
      notes.focus();
      fireEvent.change(notes, { target: { value: "Doors at 18:30" } });
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      elsewhere.focus();
      fail(refusal());
      await screen.findByRole("alert");
      expect(document.activeElement).toBe(elsewhere);
    } finally {
      elsewhere.remove();
    }
  });
});

// ---------------------------------------------------------------------------
// An enquiry holds one live viewing for a room and start. Asked for again
// with a different end, host, title or note, the API refuses it with the
// viewing that stands: the drawer says nothing was booked, and stays open
// with what was typed.
// ---------------------------------------------------------------------------

describe("BookingDrawer — keeps what was typed: a viewing already booked is not reported booked again", () => {
  const OWNER = "00000000-0000-4000-8000-0000000000aa";
  const ENQUIRY_ID = "00000000-0000-4000-8000-0000000000e9";
  // Wednesday 16 September 2026, 09:00 BST.
  const NOW = Date.parse("2026-09-16T08:00:00.000Z");
  /** The viewing the enquiry already has: the Saloon, Friday 18 September, 17:00 to 17:30. */
  const stands: Booking = {
    id: BOOKING_ID, venueId: VENUE, spaceId: SALOON, eventId: null, kind: "viewing", status: "active", state: "viewing",
    title: "Elaine Fraser — Wedding", eventType: null, startsAt: "2026-09-18T16:00:00.000Z", endsAt: "2026-09-18T16:30:00.000Z",
    rank: null, jointFlag: false, decisionAt: null, ownerUserId: OWNER, nextAction: null, nextActionDueAt: null, seriesId: null,
    notes: null, createdBy: OWNER, enquiryId: ENQUIRY_ID, createdAt: "2026-09-15T09:00:00.000Z", updatedAt: "2026-09-15T09:00:00.000Z",
  };
  const refused = (details?: unknown): ApiError => new ApiError(409,
    "This enquiry already has a viewing in that room at that start, with a different end, host, title or notes. Nothing was booked or changed.",
    "VIEWING_EXISTS", details);

  afterEach(() => {
    bookViewingMock.mockReset();
  });
  function renderViewing(): SavedSpy {
    const onSaved = vi.fn<(message: string) => void>();
    render(
      <BookingDrawer
        mode={{
          kind: "convert",
          enquiry: { id: ENQUIRY_ID, spaceId: SALOON, roomChosen: true, name: "Elaine Fraser", eventType: "wedding", preferredDate: "2026-09-18" },
          ownerUserId: OWNER,
        }}
        rooms={ROOMS} venueId={VENUE} role="staff" nowMs={NOW} onClose={vi.fn<() => void>()} onSaved={onSaved} />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Book a viewing" }));
    return onSaved;
  }

  it("says the viewing that stands, books nothing, and keeps the end and the note that were typed", async () => {
    bookViewingMock.mockRejectedValueOnce(refused({ booking: stands }));
    const onSaved = renderViewing();
    const notes = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    fireEvent.change(notes, { target: { value: "Show the gallery first" } });
    fireEvent.click(screen.getByRole("button", { name: "Book the viewing" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "This enquiry already has a viewing in this room starting then (Fri 18 Sept · 17:00–17:30), so nothing was booked and nothing written here was saved. To change that viewing, open it on the board.",
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect(bookViewingMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog", { name: "Book a viewing for this enquiry" })).toBeTruthy();
    expect(notes.value).toBe("Show the gallery first");
    expect(screen.getByLabelText<HTMLInputElement>("Ends").value).toBe("2026-09-18T18:00");
  });

  it("says so without its times when the answer does not carry the viewing", async () => {
    bookViewingMock.mockRejectedValueOnce(refused());
    const onSaved = renderViewing();
    fireEvent.click(screen.getByRole("button", { name: "Book the viewing" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "This enquiry already has a viewing in this room starting then, so nothing was booked and nothing written here was saved. To change that viewing, open it on the board.",
    );
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe("BookingDrawer: the guest numbers of the booking's event", () => {
  const dinner = (overrides: Partial<CalendarBookingEntry> = {}): CalendarBookingEntry =>
    booking({ eventId: EVENT_ID, eventName: "Chamber dinner", guestCount: 120, ...overrides });
  const guests = (): string => within(screen.getByLabelText("Booking summary")).getByText("Guests").nextElementSibling?.textContent ?? "";
  const drawer = (opened: CalendarBookingEntry, onBoard: CalendarBookingEntry | undefined, onBehind: () => void): ReactElement => (
    <BookingDrawer mode={{ kind: "edit", booking: opened }} rooms={ROOMS} venueId={VENUE} role="staff" boardCopy={onBoard}
      onClose={() => undefined} onSaved={() => undefined} onBehind={onBehind} />
  );
  afterEach(() => {
    forgetUnsentWords();
    useAuthStore.setState({ user: null, isAuthenticated: false });
  });

  it("shows the number just given, asks the board to read again, and then shows what the board has read", async () => {
    useAuthStore.setState({
      user: { id: "person-1", name: "Elaine", email: "elaine@example.test", role: "staff", platformRole: "none", venueId: VENUE }, isAuthenticated: true, isLoading: false,
    });
    eventNumbers.get.mockResolvedValue(numbersReading(120));
    eventNumbers.set.mockResolvedValue(numbersWritten(130));
    const onBehind = vi.fn<() => void>();
    const entry = dinner();
    const { rerender } = render(drawer(entry, entry, onBehind));
    expect(guests()).toBe("120");
    await giveExpected("130");
    await waitFor(() => { expect(guests()).toBe("130"); });
    expect(eventNumbers.set).toHaveBeenCalledWith(EVENT_ID, { given: { headcountExpected: 130 }, seen: { headcountExpected: 120 } }, expect.any(AbortSignal));
    expect(onBehind).toHaveBeenCalledTimes(1);
    // The board goes on to other dates before it has read this one again: it has no copy of the booking there.
    rerender(drawer(entry, undefined, onBehind));
    expect(guests()).toBe("130");
    rerender(drawer(entry, dinner({ guestCount: 135 }), onBehind));
    expect(guests()).toBe("135");
    rerender(drawer(entry, undefined, onBehind));
    expect(guests()).toBe("135");
  });

  it("is not offered on a booking that has ended, nor on one without an event", () => {
    useAuthStore.setState({
      user: { id: "person-1", name: "Elaine", email: "elaine@example.test", role: "staff", platformRole: "none", venueId: VENUE }, isAuthenticated: true, isLoading: false,
    });
    renderEdit(dinner({ status: "released", state: "released" }));
    expect(screen.queryByRole("button", { name: "Change the guest numbers" })).toBeNull();
    cleanup();
    renderEdit(dinner({ eventId: null }));
    expect(screen.queryByRole("button", { name: "Change the guest numbers" })).toBeNull();
  });
});
