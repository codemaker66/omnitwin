import { useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  BOOKING_CHANGED_SINCE_SEEN,
  CONFIRM_RULE_NOT_MET,
  type BookingConfirmation,
  type BookingReadiness,
  type CalendarBookingEntry,
  type CalendarRoom,
  type ConfirmBasis,
  type ConfirmRule,
  type JoinOption,
} from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { BookingDrawer } from "../BookingDrawer.js";

// ---------------------------------------------------------------------------
// Confirming by the venue's rule, in the booking's drawer (T-1116): what is on
// record, what is missing and where to put it right, one press where the rule
// is met, a reason where the venue allows one without it, and what a confirmed
// booking was confirmed on. The server judges each press; the drawer never says
// a booking is confirmed that was refused.
// ---------------------------------------------------------------------------

const { readinessMock, transitionMock, getBookingMock, updateMock, optionsMock, openEventMock } = vi.hoisted(() => ({
  readinessMock: vi.fn(), transitionMock: vi.fn(), getBookingMock: vi.fn(), updateMock: vi.fn(), optionsMock: vi.fn(), openEventMock: vi.fn(),
}));

vi.mock("../../../../api/confirm-rule.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/confirm-rule.js")>(),
  getBookingReadiness: (...args: unknown[]): unknown => readinessMock(...args.slice(0, 1)),
}));
vi.mock("../../../../api/diary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/diary.js")>(),
  transitionBooking: transitionMock,
  getBooking: getBookingMock,
  updateBookingAsSeen: updateMock,
}));
vi.mock("../../../../api/join-booking.js", () => ({
  getJoinOptions: (...args: unknown[]): unknown => optionsMock(...args.slice(0, 2)),
  openEnquiryEvent: openEventMock,
}));

const VENUE = "00000000-0000-4000-8000-000000000001";
const HALL = "00000000-0000-4000-8000-0000000000a1";
const BOOKING = "00000000-0000-4000-8000-0000000000c1";
const PROPOSAL = "00000000-0000-4000-8000-0000000000d1";
const ROOMS: readonly CalendarRoom[] = [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }];
const NOW = Date.parse("2026-06-01T09:00:00.000Z");
const RULE: ConfirmRule = { needsAccepted: true, needsSigned: true, needsDeposit: true, allowsException: false };

const FULL: ConfirmBasis = {
  accepted: { state: "met", proposalId: PROPOSAL, version: 3, at: "2026-05-20T10:00:00.000Z" },
  signed: { state: "met", agreementId: "00000000-0000-4000-8000-0000000000e1", version: 1, at: "2026-05-22T10:00:00.000Z" },
  deposit: { state: "met", requestId: "00000000-0000-4000-8000-0000000000e2", stands: "paid", cameBy: "card", amountMinor: 50_000, onRecordMinor: 50_000, currency: "GBP" },
};
const NOT_KNOWN: ConfirmBasis = {
  accepted: { ...FULL.accepted, state: "not_known", proposalId: null, version: null, at: null },
  signed: { state: "not_known", agreementId: null, version: null, at: null },
  deposit: { state: "not_known", requestId: null, stands: null, cameBy: null, amountMinor: null, onRecordMinor: null, currency: null },
};
const UNSIGNED: ConfirmBasis = { ...FULL, signed: { state: "missing", agreementId: null, version: null, at: null } };

function readiness(over: Partial<BookingReadiness> = {}): BookingReadiness {
  return { bookingId: BOOKING, rule: RULE, ready: true, basis: FULL, unknown: null, proposalId: PROPOSAL, alsoHeldBy: [], confirmations: [], ...over };
}
function unsigned(over: Partial<BookingReadiness> = {}): BookingReadiness {
  return readiness({ ready: false, basis: UNSIGNED, ...over });
}
const WITH_REASON: ConfirmRule = { ...RULE, allowsException: true };

function entry(over: Partial<CalendarBookingEntry> = {}): CalendarBookingEntry {
  return {
    entryType: "booking", id: BOOKING, spaceId: HALL, kind: "hold", status: "active", state: "hold", title: "Guild dinner", eventType: "dinner",
    startsAt: "2026-09-18T17:00:00.000Z", endsAt: "2026-09-18T22:00:00.000Z", rank: 1, jointFlag: false, decisionAt: "2026-09-10T11:00:00.000Z",
    ownerUserId: null, nextAction: "Call the Guild", nextActionDueAt: "2026-09-08T09:00:00.000Z", eventId: null, seriesId: null, ...over,
  };
}

const onClose = vi.fn<() => void>();
const onSaved = vi.fn<(message: string) => void>();
const onSaidAfterClosing = vi.fn<(message: string) => void>();
const onChangedElsewhere = vi.fn<(now: CalendarBookingEntry) => void>();

interface Opened { readonly booking?: CalendarBookingEntry; readonly role?: string; readonly ruleSet?: boolean }

/** The board shows a booking as the drawer says it stands. */
function Board({ booking, role, ruleSet }: Opened): ReactElement {
  const [shown, setShown] = useState(booking ?? entry());
  return (
    <BookingDrawer mode={{ kind: "edit", booking: shown }} rooms={ROOMS} venueId={VENUE} role={role ?? "staff"} nowMs={NOW}
      confirmRuleSet={ruleSet ?? true} onClose={onClose} onSaved={onSaved} onSaidAfterClosing={onSaidAfterClosing}
      onChangedElsewhere={(now) => { onChangedElsewhere(now); setShown(now); }} />
  );
}

function open(over: Opened = {}): void {
  render(<MemoryRouter><Board {...over} /></MemoryRouter>);
}

const facts = (): HTMLElement => screen.getByRole("region", { name: "What this venue asks for" });
const confirmButton = (): HTMLElement => screen.getByRole("button", { name: /^Confirm it/u });
const confirmed = { booking: { title: "Guild dinner" }, promotedToFirst: [] };
const refusal = (told: BookingReadiness): ApiError =>
  new ApiError(409, "Not confirmed: the agreement is not signed. This venue confirms a booking once …", CONFIRM_RULE_NOT_MET, told);

beforeEach(() => {
  readinessMock.mockResolvedValue(readiness());
  transitionMock.mockResolvedValue(confirmed);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("a booking that has all the venue asks for", () => {
  it("shows each fact with its record and who will be told, and confirms on one press", async () => {
    readinessMock.mockResolvedValue(readiness({ alsoHeldBy: ["Rob Hay", null] }));
    open();
    await waitFor(() => { expect(facts()).toBeTruthy(); });
    expect(within(facts()).getAllByRole("listitem").map((line) => line.textContent)).toEqual([
      "Proposal accepted (version 3), Wed 20 May", "Agreement signed, Fri 22 May", "Deposit received: £500.00 of £500.00 on record, by card in Stripe's test mode: no real money moved",
    ]);
    expect(within(facts()).getByText("Ready to confirm. Rob Hay, who holds the room then too, will be told, and the office will be told about a hold on the room then that nobody owns.")).toBeTruthy();
    expect(within(facts()).queryByRole("link")).toBeNull();
    fireEvent.click(confirmButton());
    await waitFor(() => { expect(onSaved).toHaveBeenCalled(); });
    expect(transitionMock).toHaveBeenCalledTimes(1);
    expect(transitionMock.mock.calls[0]?.slice(0, 2)).toEqual([BOOKING, "ink"]);
    // No reason goes with one that needs none.
    expect(transitionMock.mock.calls[0]?.[7]).toBeUndefined();
  });

  it("says that the room is closed then, whoever reads it and however it stands, and still lets it be confirmed", async () => {
    const closedFor = ["Floor being sanded"];
    readinessMock.mockResolvedValueOnce(readiness({ closedFor }));
    open();
    expect(await within(await screen.findByRole("region", { name: "What this venue asks for" }))
      .findByText("All of it is on record. The room is closed then: Floor being sanded.")).toBeTruthy();
    expect(facts().textContent).not.toContain("Nobody else holds the room");
    fireEvent.click(confirmButton());
    await waitFor(() => { expect(transitionMock).toHaveBeenCalledTimes(1); });
    cleanup();
    readinessMock.mockResolvedValueOnce(readiness({ closedFor }));
    open({ role: "manager" });
    expect(await screen.findByText("The room is closed then: Floor being sanded. All of it is on record. Staff or an administrator can confirm it.")).toBeTruthy();
    cleanup();
    readinessMock.mockResolvedValueOnce(unsigned({ closedFor }));
    open();
    expect(await screen.findByText("The room is closed then: Floor being sanded. Not ready. It can be confirmed once the rest is on record.")).toBeTruthy();
  });

  it("says no sum to somebody who was sent none", async () => {
    readinessMock.mockResolvedValue(readiness({ basis: { ...FULL, deposit: { ...FULL.deposit, amountMinor: null, onRecordMinor: null, currency: null } } }));
    open({ role: "hallkeeper" });
    await waitFor(() => { expect(facts()).toBeTruthy(); });
    expect(within(facts()).getByText("Deposit received, by card in Stripe's test mode: no real money moved")).toBeTruthy();
    expect(facts().textContent).not.toContain("£");
  });

  it("tells a manager it is ready and who can confirm it, with no button the server would refuse", async () => {
    open({ role: "manager" });
    expect(await screen.findByText("Ready to confirm. Staff or an administrator can confirm it.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Confirm it/u })).toBeNull();
  });

  it("says what the server found when it is no longer so, and not that it is confirmed", async () => {
    transitionMock.mockRejectedValue(refusal(unsigned()));
    open();
    await screen.findByText(/^Ready to confirm\./u);
    fireEvent.click(confirmButton());
    expect((await screen.findByRole("alert")).textContent).toBe("Not confirmed: the agreement is not signed.");
    expect(within(facts()).getByText("Agreement not signed")).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe("a booking with something missing", () => {
  it("names it with the way to the proposal, and a press sends nothing, says why and reads again", async () => {
    readinessMock.mockResolvedValueOnce(unsigned());
    open();
    await waitFor(() => { expect(confirmButton().getAttribute("aria-disabled")).toBe("true"); });
    expect(within(facts()).getByText("Not ready. It can be confirmed once the rest is on record.")).toBeTruthy();
    expect(within(facts()).getByRole("link", { name: "Open the proposal" }).getAttribute("href")).toBe(`/dashboard?view=proposals&proposal=${PROPOSAL}`);
    readinessMock.mockResolvedValueOnce(unsigned());
    fireEvent.click(confirmButton());
    expect((await screen.findByRole("alert")).textContent).toBe("Not confirmed: the agreement is not signed.");
    expect(transitionMock).not.toHaveBeenCalled();
    await waitFor(() => { expect(readinessMock).toHaveBeenCalledTimes(2); });
    // Signed since: the next press reads it, and the line goes with what it said.
    fireEvent.click(confirmButton());
    await waitFor(() => { expect(confirmButton().getAttribute("aria-disabled")).toBeNull(); });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(confirmButton());
    await waitFor(() => { expect(transitionMock).toHaveBeenCalledTimes(1); });
  });

  it("says that nobody can tell where no proposal is joined to it", async () => {
    readinessMock.mockResolvedValue(unsigned({ basis: NOT_KNOWN, unknown: "no_proposal", proposalId: null }));
    open();
    expect(await screen.findByText("No proposal is joined to this booking, so nobody can say what is on record for it.")).toBeTruthy();
    expect(within(facts()).queryAllByRole("listitem")).toEqual([]);
    expect(within(facts()).getByRole("link", { name: "Open the Proposals desk" }).getAttribute("href")).toBe("/dashboard?view=proposals");
  });

  it("says both dates where their proposal is for another, and which date the deposit is for where that is all", async () => {
    readinessMock.mockResolvedValueOnce(unsigned({ basis: NOT_KNOWN, unknown: "other_day", days: { proposal: "2026-09-25", from: "2026-09-18", to: "2026-09-18" } }));
    open();
    expect(await screen.findByText("Their proposal is for Friday 25 September 2026, and this booking is for Friday 18 September 2026.")).toBeTruthy();
    expect(within(facts()).queryAllByRole("listitem")).toEqual([]);
    // Nothing more on record would settle it: the dates have to agree.
    expect(within(facts()).getByText("Not ready. It can be confirmed once the two dates agree.")).toBeTruthy();
    expect(within(facts()).getByRole("link", { name: "Open the proposal" })).toBeTruthy();
    cleanup();
    readinessMock.mockResolvedValueOnce(unsigned({ basis: { ...FULL, deposit: NOT_KNOWN.deposit }, depositFor: "2026-09-25" }));
    open();
    expect((await screen.findByText("The deposit on record is for Friday 25 September 2026")).closest("li")?.className).toBe("is-missing");
    expect(facts().textContent).not.toContain("not received");
  });

  it("asks for the reason only where the venue allows one, and sends nothing without it", async () => {
    readinessMock.mockResolvedValue(unsigned({ rule: WITH_REASON }));
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Confirm it…" }));
    const question = screen.getByRole("group", { name: "Confirm Guild dinner all the same?" });
    expect(question.textContent).toContain("The agreement is not signed. This venue confirms a booking like that only with a reason.");
    const reason = within(question).getByLabelText("Why it is confirmed all the same");
    fireEvent.click(within(question).getByRole("button", { name: "Confirm with this reason" }));
    expect(within(question).getByRole("alert").textContent).toBe("Write why first.");
    expect(document.activeElement).toBe(reason);
    fireEvent.change(reason, { target: { value: "4242 4242 4242 4242" } });
    fireEvent.click(within(question).getByRole("button", { name: "Confirm with this reason" }));
    expect(within(question).getByRole("alert").textContent).toBe("This looks like a card number. Never write one here.");
    expect(transitionMock).not.toHaveBeenCalled();
    fireEvent.change(reason, { target: { value: "  The signed copy is on paper in the office.  " } });
    fireEvent.click(within(question).getByRole("button", { name: "Confirm with this reason" }));
    await waitFor(() => { expect(onSaved).toHaveBeenCalled(); });
    expect(transitionMock.mock.calls[0]?.slice(0, 2)).toEqual([BOOKING, "ink"]);
    expect(transitionMock.mock.calls[0]?.[7]).toBe("The signed copy is on paper in the office.");
  });

  it("steps back to the button without confirming", async () => {
    readinessMock.mockResolvedValue(unsigned({ rule: WITH_REASON }));
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Confirm it…" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave it as it is" }));
    expect(screen.queryByRole("group", { name: /all the same/u })).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(confirmButton()); });
    expect(transitionMock).not.toHaveBeenCalled();
  });

  it("says the reason written here where a colleague confirms it while the form is being saved", async () => {
    readinessMock.mockResolvedValue(unsigned({ rule: WITH_REASON }));
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Confirm it…" }));
    fireEvent.change(screen.getByLabelText("Why it is confirmed all the same"), { target: { value: "Signed on paper." } });
    updateMock.mockRejectedValueOnce(new ApiError(409, "This booking was changed elsewhere after it was opened here, so nothing was saved.", BOOKING_CHANGED_SINCE_SEEN, {
      fields: ["state"],
      booking: {
        ...entry({ kind: "ink", state: "ink", rank: null, decisionAt: null }), venueId: VENUE, createdBy: null, enquiryId: null, lostReason: null, notes: null,
        createdAt: "2026-05-01T09:00:00.000Z", updatedAt: "2026-06-01T09:00:00.000Z",
      },
    }));
    fireEvent.change(screen.getByLabelText("Next action"), { target: { value: "Call them on Monday" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/Not saved: Reason, Signed on paper\./u)).toBeTruthy();
    expect(screen.queryByRole("group", { name: /all the same/u })).toBeNull();
  });

  it("asks again for the same confirmation, with the same reason, when no answer came", async () => {
    readinessMock.mockResolvedValue(unsigned({ rule: WITH_REASON }));
    transitionMock.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(confirmed);
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Confirm it…" }));
    fireEvent.change(screen.getByLabelText("Why it is confirmed all the same"), { target: { value: "Signed on paper." } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm with this reason" }));
    fireEvent.click(await screen.findByRole("button", { name: "Ask again" }));
    await waitFor(() => { expect(onSaved).toHaveBeenCalledTimes(1); });
    const [first, second] = transitionMock.mock.calls;
    // The same change under the same id, so the Diary answers with what it did.
    expect(second).toEqual(first);
    expect(first?.[7]).toBe("Signed on paper.");
  });
});

describe("a booking that no proposal is joined to", () => {
  const [OWN, CLIENTS] = ["00000000-0000-4000-8000-0000000000f1", "00000000-0000-4000-8000-0000000000f2"];
  const PLACE = { state: "hold", spaceId: HALL, startsAt: "2026-09-18T17:00:00.000Z", endsAt: "2026-09-18T22:00:00.000Z" };
  const drawn = entry({ eventId: OWN });
  const none = (over: Partial<BookingReadiness> = {}): BookingReadiness => unsigned({ basis: NOT_KNOWN, unknown: "no_proposal", proposalId: null, ...over });
  const option = (over: Partial<JoinOption> = {}): JoinOption =>
    ({ kind: "proposal", id: PROPOSAL, eventId: CLIENTS, name: "Fiona MacLeod", eventType: "wedding", guests: 120, day: "2026-09-18", ...over });
  const found = (...options: JoinOption[]) => ({ from: "2026-09-18", to: "2026-09-18", options, more: false });
  const stands = (eventId: string | null) => ({ ...drawn, status: "active", eventId });
  const box = (): HTMLElement => screen.getByRole("group", { name: "Whose booking is this?" });
  const choose = async (): Promise<void> => { fireEvent.click(await screen.findByRole("button", { name: "Join it to its enquiry" })); };
  const rows = (): (string | null)[] => within(box()).queryAllByRole("listitem").map((row) => row.textContent);
  /** What each press sent: the event, what was seen, and its id. */
  const sent = (): unknown[][] => updateMock.mock.calls.map((call: unknown[]) => [call[0], call[1], call[3]]);

  beforeEach(() => {
    readinessMock.mockResolvedValue(none());
    optionsMock.mockResolvedValue(found(option()));
    updateMock.mockImplementation((_id: string, change: { eventId: string | null }) => Promise.resolve(stands(change.eventId)));
  });

  it("is joined by two presses of a person, says what it did, and is put back by the same way", async () => {
    open({ booking: drawn });
    await choose();
    expect(await within(box()).findByRole("list", { name: "For Friday 18 September 2026" })).toBeTruthy();
    // The list says its one day above the rows, so no row says it again.
    expect(rows()).toEqual(["Fiona MacLeodAccepted proposal · Wedding · 120 guests"]);
    expect(updateMock).not.toHaveBeenCalled();
    readinessMock.mockResolvedValue(readiness());
    const says = within(box()).getAllByRole("status")[0] as HTMLElement;
    fireEvent.click(within(box()).getByRole("button", { name: /^Fiona MacLeod/u }));
    const undo = await within(box()).findByRole("button", { name: "Undo" });
    // Said where a screen reader was listening already.
    expect(says.textContent).toBe("Joined to Fiona MacLeod's proposal. Its option, its owner and its times are as they were.");
    // The event alone, with how the booking stood; the board takes what came back, and what is on record is read again.
    expect(sent()).toEqual([[BOOKING, { eventId: CLIENTS, seen: { ...PLACE, eventId: OWN } }, expect.any(String)]]);
    expect(onChangedElsewhere).toHaveBeenLastCalledWith(expect.objectContaining({ id: BOOKING, eventId: CLIENTS }));
    expect(await screen.findByText(/^Ready to confirm\./u)).toBeTruthy();
    expect(document.activeElement).toBe(box());

    readinessMock.mockResolvedValue(none());
    fireEvent.click(undo);
    await waitFor(() => { expect(says.textContent).toBe("Undone. This booking is as it was before."); });
    expect(sent()[1]).toEqual([BOOKING, { eventId: OWN, seen: { ...PLACE, eventId: CLIENTS } }, expect.any(String)]);
    expect(await screen.findByRole("button", { name: "Join it to its enquiry" })).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("says nothing of whose it was before while what is on record is read again, and keeps Undo where that cannot be read", async () => {
    open({ booking: drawn });
    await choose();
    let fail: () => void = () => undefined;
    readinessMock.mockImplementation(() => new Promise((_resolve, reject) => { fail = () => { reject(new Error("offline")); }; }));
    fireEvent.click(await within(box()).findByRole("button", { name: /^Fiona MacLeod/u }));
    await within(box()).findByRole("button", { name: "Undo" });
    expect(await within(facts()).findByText("Reading what is on record…")).toBeTruthy();
    expect(facts().textContent).not.toMatch(/No proposal is joined|Not ready|Ready to confirm/u);
    expect(document.activeElement).toBe(box());
    fail();
    expect(await screen.findByText(/could not be read\. It is checked again when the booking is confirmed\./u)).toBeTruthy();
    readinessMock.mockResolvedValue(none());
    fireEvent.click(within(box()).getByRole("button", { name: "Undo" }));
    expect(await within(box()).findByRole("button", { name: "Join it to its enquiry" })).toBeTruthy();
    expect(within(box()).getByText("Undone. This booking is as it was before.")).toBeTruthy();
  });

  it("is refused with the way to join it, which stands below in the same drawer, and an enquiry with no proposal yet is named as that", async () => {
    open({ booking: drawn });
    const why = "Not confirmed: no proposal is joined to this booking, so nobody can say what is on record for it.";
    await within(await screen.findByRole("region", { name: "What this venue asks for" })).findByRole("button", { name: "Join it to its enquiry" });
    fireEvent.click(confirmButton());
    await waitFor(() => { expect(screen.getAllByRole("alert").map((line) => line.textContent)).toContain(`${why} “Join it to its enquiry”, below, says whose it is.`); });
    expect(transitionMock).not.toHaveBeenCalled();
    cleanup();
    readinessMock.mockResolvedValue(none({ enquiry: { name: "Fiona MacLeod", own: false } }));
    open({ booking: drawn });
    await screen.findByRole("button", { name: "Join it to another enquiry" });
    fireEvent.click(confirmButton());
    await waitFor(() => { expect(screen.getAllByRole("alert").map((line) => line.textContent)).toContain(`${why} It is joined to an enquiry that has no proposal yet.`); });
  });

  it("says the day on each row where the booking is over more than one", async () => {
    optionsMock.mockResolvedValue({ ...found(option(), option({ kind: "enquiry", id: OWN, day: "2026-09-19" })), to: "2026-09-19" });
    open({ booking: drawn });
    await choose();
    expect(await within(box()).findByRole("list", { name: "For Friday 18 September 2026 to Saturday 19 September 2026" })).toBeTruthy();
    expect(rows()).toEqual([
      "Fiona MacLeodAccepted proposal · Wedding · 120 guests · Friday 18 September 2026",
      "Fiona MacLeodOpen enquiry · Wedding · 120 guests · Saturday 19 September 2026",
    ]);
  });

  it("says both dates before the press where they differ, finds the others by name, and says when it finds nothing", async () => {
    optionsMock.mockImplementation((_id: string, search: string | null) => Promise.resolve(search === null ? found()
      : search === "macl" ? found(option({ kind: "enquiry", day: "2026-09-25" }), option({ kind: "enquiry", id: OWN, name: null, guests: null, day: null })) : found()));
    open({ booking: drawn });
    await choose();
    expect(await within(box()).findByText("No open enquiry and no accepted proposal is for Friday 18 September 2026.")).toBeTruthy();
    const search = within(box()).getByLabelText("Search the others by name");
    fireEvent.change(search, { target: { value: "m" } });
    fireEvent.change(search, { target: { value: "macl" } });
    expect(await within(box()).findByText("2 found.")).toBeTruthy();
    expect(rows()).toEqual([
      "Fiona MacLeodOpen enquiry · Wedding · 120 guests · Friday 25 September 2026Their enquiry is for Friday 25 September 2026, and this booking is for Friday 18 September 2026.",
      "No name givenOpen enquiry · Wedding · names no date",
    ]);
    fireEvent.change(search, { target: { value: "nobody" } });
    expect(await within(box()).findByText("Nothing found for “nobody”. Closed enquiries are not shown, nor one whose dates already lead to more than one event.")).toBeTruthy();
    expect(rows()).toEqual([]);
    // One letter asked nothing.
    expect(optionsMock.mock.calls.map((call: unknown[]) => call[1])).toEqual([null, "macl", "nobody"]);
    fireEvent.keyDown(search, { key: "Escape" });
    await waitFor(() => { expect(document.activeElement).toBe(within(box()).getByRole("button", { name: "Join it to its enquiry" })); });
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("opens an enquiry as an event before it is joined, and then says that it has no proposal yet", async () => {
    optionsMock.mockResolvedValue(found(option({ kind: "enquiry", id: "00000000-0000-4000-8000-0000000000e9", eventId: null })));
    openEventMock.mockResolvedValue({ eventId: CLIENTS });
    open({ booking: drawn });
    await choose();
    readinessMock.mockResolvedValue(none({ enquiry: { name: "Fiona MacLeod", own: false } }));
    fireEvent.click(await within(box()).findByRole("button", { name: /^Fiona MacLeod/u }));
    expect(await within(box()).findByText("Joined to Fiona MacLeod's enquiry. Its option, its owner and its times are as they were.")).toBeTruthy();
    expect(openEventMock.mock.calls).toEqual([["00000000-0000-4000-8000-0000000000e9"]]);
    expect(sent()[0]?.[1]).toMatchObject({ eventId: CLIENTS });
    expect(await within(box()).findByText("It is joined to Fiona MacLeod's enquiry, which has no proposal yet.")).toBeTruthy();
  });

  it("says that nobody can tell when no answer came, and asks again for the same press", async () => {
    updateMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    open({ booking: drawn });
    await choose();
    fireEvent.click(await within(box()).findByRole("button", { name: /^Fiona MacLeod/u }));
    expect((await within(box()).findByText(/^The Diary did not say whether this booking was joined\./u)).getAttribute("role")).toBe("alert");
    expect(within(box()).queryByText(/^Joined/u)).toBeNull();
    fireEvent.click(within(box()).getByRole("button", { name: "Ask again" }));
    expect(await within(box()).findByRole("button", { name: "Undo" })).toBeTruthy();
    expect(sent()[1]).toEqual(sent()[0]);
  });

  it("says so on the page when the drawer is closed before anybody could tell", async () => {
    updateMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    open({ booking: drawn });
    await choose();
    fireEvent.click(await within(box()).findByRole("button", { name: /^Fiona MacLeod/u }));
    await within(box()).findByRole("button", { name: "Ask again" });
    cleanup();
    expect(onSaidAfterClosing.mock.calls).toEqual([["The Diary did not say whether Guild dinner was saved. Look for it on the board before you do it again."]]);
  });

  it("does not undo once somebody else has moved it, and shows it as it stands", async () => {
    open({ booking: drawn });
    await choose();
    fireEvent.click(await within(box()).findByRole("button", { name: /^Fiona MacLeod/u }));
    const undo = await within(box()).findByRole("button", { name: "Undo" });
    const elsewhere = { ...stands(PROPOSAL), id: BOOKING, venueId: VENUE, createdBy: null, enquiryId: null, lostReason: null, notes: null, createdAt: "2026-05-01T09:00:00.000Z", updatedAt: "2026-06-01T09:00:00.000Z" };
    updateMock.mockRejectedValueOnce(new ApiError(409, "This booking was changed elsewhere after it was opened here, so nothing was saved.", BOOKING_CHANGED_SINCE_SEEN, { fields: ["eventId"], booking: elsewhere }));
    fireEvent.click(undo);
    expect((await within(box()).findByText("Not undone. This booking was changed elsewhere since. It is shown as it stands now.")).getAttribute("role")).toBe("alert");
    expect(within(box()).queryByRole("button", { name: "Undo" })).toBeNull();
    expect(onChangedElsewhere).toHaveBeenLastCalledWith(expect.objectContaining({ eventId: PROPOSAL }));
  });

  it("undoes only its own join: a colleague's, which another press has shown meanwhile, is not taken back unseen", async () => {
    open({ booking: drawn });
    await choose();
    readinessMock.mockResolvedValue(readiness());
    fireEvent.click(await within(box()).findByRole("button", { name: /^Fiona MacLeod/u }));
    await screen.findByText(/^Ready to confirm\./u);
    const elsewhere = { ...stands(PROPOSAL), id: BOOKING, venueId: VENUE, createdBy: null, enquiryId: null, lostReason: null, notes: null, createdAt: "2026-05-01T09:00:00.000Z", updatedAt: "2026-06-01T09:00:00.000Z" };
    transitionMock.mockRejectedValueOnce(new ApiError(409, "This booking was changed elsewhere after it was opened here, so nothing was saved.", BOOKING_CHANGED_SINCE_SEEN, { fields: ["eventId"], booking: elsewhere }));
    fireEvent.click(confirmButton());
    await waitFor(() => { expect(onChangedElsewhere).toHaveBeenLastCalledWith(expect.objectContaining({ eventId: PROPOSAL })); });
    fireEvent.click(within(box()).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent()).toHaveLength(2); });
    // What it says it saw is its own join, so the server refuses it over anybody else's.
    expect(sent()[1]?.[1]).toEqual({ eventId: OWN, seen: { ...PLACE, eventId: CLIENTS } });
  });

  it("gives the server's reason where it refuses, and leaves the list to choose from", async () => {
    updateMock.mockRejectedValueOnce(new ApiError(409, "That event belongs to a different venue.", "EVENT_VENUE_MISMATCH"));
    open({ booking: drawn });
    await choose();
    fireEvent.click(await within(box()).findByRole("button", { name: /^Fiona MacLeod/u }));
    expect((await within(box()).findByText("Not joined. That event belongs to a different venue.")).getAttribute("role")).toBe("alert");
    expect(await within(box()).findByRole("button", { name: /^Fiona MacLeod/u })).toBeTruthy();
  });

  it("offers no press for a booking made from an enquiry, nor to somebody who only reads the Diary", async () => {
    readinessMock.mockResolvedValue(none({ enquiry: { name: null, own: true } }));
    open({ booking: drawn });
    expect(await screen.findByText("It is joined to the enquiry that gives no name, which has no proposal yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Join it/u })).toBeNull();
    cleanup();
    readinessMock.mockResolvedValue(none());
    open({ booking: drawn, role: "manager" });
    await screen.findByText(/^No proposal is joined to this booking/u);
    expect(screen.queryByRole("button", { name: /^Join it/u })).toBeNull();
  });
});

describe("something else happens while the question, or the join, stands open", () => {
  const WHY = "The signed copy is on paper in the office.";
  const OWN = "00000000-0000-4000-8000-0000000000f1";
  const CLIENTS = "00000000-0000-4000-8000-0000000000f2";
  const elsewhere = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    ...entry(), id: BOOKING, venueId: VENUE, createdBy: null, enquiryId: null, lostReason: null, notes: null,
    createdAt: "2026-05-01T09:00:00.000Z", updatedAt: "2026-06-01T09:00:00.000Z", ...over,
  });
  const changed = (over: Record<string, unknown>, fields: readonly string[]): ApiError =>
    new ApiError(409, "This booking was changed elsewhere after it was opened here, so nothing was saved.", BOOKING_CHANGED_SINCE_SEEN, { fields, booking: elsewhere(over) });
  /** The question is open and a reason is written in it. */
  const ask = async (): Promise<void> => {
    readinessMock.mockResolvedValue(unsigned({ rule: WITH_REASON }));
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Confirm it…" }));
    fireEvent.change(screen.getByLabelText("Why it is confirmed all the same"), { target: { value: WHY } });
  };
  const pressIt = (): void => { fireEvent.click(screen.getByRole("button", { name: "Confirm with this reason" })); };
  const saveTheForm = (): void => {
    fireEvent.change(screen.getByLabelText("Next action"), { target: { value: "Call them on Monday" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  };
  const question = (): HTMLElement | null => screen.queryByRole("group", { name: /all the same/u });
  const lostWords = (): (string | null)[] => screen.queryAllByText(/^Not saved: /u).map((line) => line.textContent);
  const box = (): HTMLElement => screen.getByRole("group", { name: "Whose booking is this?" });
  const option: JoinOption = { kind: "proposal", id: PROPOSAL, eventId: CLIENTS, name: "Fiona MacLeod", eventType: "wedding", guests: 120, day: "2026-09-18" };
  /** The booking, which has an event of its own, is being joined to Fiona MacLeod's. */
  const joinIt = async (): Promise<void> => {
    readinessMock.mockResolvedValue(unsigned({ basis: NOT_KNOWN, unknown: "no_proposal", proposalId: null }));
    optionsMock.mockResolvedValue({ from: "2026-09-18", to: "2026-09-18", options: [option], more: false });
    open({ booking: entry({ eventId: OWN }) });
    fireEvent.click(await screen.findByRole("button", { name: "Join it to its enquiry" }));
    fireEvent.click(await within(box()).findByRole("button", { name: /^Fiona MacLeod/u }));
  };

  it("says a reason that the venue takes no longer, for it was not saved", async () => {
    await ask();
    transitionMock.mockReset();
    transitionMock.mockRejectedValueOnce(refusal(unsigned()));
    pressIt();
    await waitFor(() => { expect(question()).toBeNull(); });
    expect(lostWords()).toEqual([`Not saved: Reason, ${WHY}`]);
  });

  it("says the reason where a colleague has ended the booking by the time the form is saved", async () => {
    await ask();
    updateMock.mockRejectedValueOnce(changed({ status: "released", state: "released", rank: null }, ["state"]));
    saveTheForm();
    await waitFor(() => { expect(question()).toBeNull(); });
    expect(lostWords()).toContain(`Not saved: Reason, ${WHY}`);
  });

  it("leaves the question and its words as they are when the form is saved", async () => {
    await ask();
    updateMock.mockResolvedValueOnce(elsewhere({ nextAction: "Call them on Monday" }));
    saveTheForm();
    await waitFor(() => { expect(onSaved).toHaveBeenCalled(); });
    expect(onSaved.mock.calls[0]).toHaveLength(3);
    expect(question()).not.toBeNull();
    expect(screen.getByLabelText<HTMLTextAreaElement>("Why it is confirmed all the same").value).toBe(WHY);
  });

  it("steps back from the question at the first Escape", async () => {
    await ask();
    fireEvent.keyDown(screen.getByLabelText("Why it is confirmed all the same"), { key: "Escape" });
    expect(question()).toBeNull();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
  });

  it("does not call it joined where somebody else has joined it to another event", async () => {
    updateMock.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(elsewhere({ eventId: PROPOSAL }));
    await joinIt();
    fireEvent.click(await within(box()).findByRole("button", { name: "Ask again" }));
    expect((await within(box()).findByText(/^Not joined\./u)).getAttribute("role")).toBe("alert");
    expect(within(box()).queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("tells the page of a refused join once the drawer has gone", async () => {
    let refuse: (error: unknown) => void = () => undefined;
    updateMock.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
    await joinIt();
    await waitFor(() => { expect(updateMock).toHaveBeenCalled(); });
    cleanup();
    refuse(new ApiError(409, "That event belongs to a different venue.", "EVENT_VENUE_MISMATCH"));
    await waitFor(() => { expect(onSaidAfterClosing.mock.calls).toEqual([["Guild dinner was not saved. That event belongs to a different venue."]]); });
  });

  it("keeps the drawer open at Escape while the join is on its way", async () => {
    updateMock.mockReturnValue(new Promise(() => undefined));
    await joinIt();
    await waitFor(() => { expect(updateMock).toHaveBeenCalled(); });
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not let an answer asked for before the refusal cover it", async () => {
    let late: (told: BookingReadiness) => void = () => undefined;
    readinessMock.mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(new Promise((resolve) => { late = resolve; }));
    transitionMock.mockReset();
    transitionMock.mockRejectedValueOnce(refusal(unsigned()));
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Read again" }));
    fireEvent.click(confirmButton());
    await screen.findByText(/^Not confirmed/u);
    late(readiness());
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    expect(screen.queryByText(/^Ready to confirm\./u)).toBeNull();
  });

  it("ends a read that nobody answers, and says so", async () => {
    vi.useFakeTimers();
    try {
      readinessMock.mockReturnValue(new Promise(() => undefined));
      open();
      await act(async () => { await vi.advanceTimersByTimeAsync(15_100); });
      expect(screen.queryByText(/could not be read\. It is checked again when the booking is confirmed\./u)).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads again how a booking stands that was moved elsewhere", async () => {
    transitionMock.mockReset();
    transitionMock.mockRejectedValueOnce(changed({ startsAt: "2026-09-25T17:00:00.000Z", endsAt: "2026-09-25T22:00:00.000Z" }, ["startsAt", "endsAt"]));
    open();
    await screen.findByText(/^Ready to confirm\./u);
    fireEvent.click(confirmButton());
    await waitFor(() => { expect(onChangedElsewhere).toHaveBeenCalled(); });
    await waitFor(() => { expect(readinessMock).toHaveBeenCalledTimes(2); });
  });

  it("shows what the newest search found, though an older one is answered after it", async () => {
    let older: (found: unknown) => void = () => undefined;
    const list = (name: string): unknown => ({ from: "2026-09-18", to: "2026-09-18", options: [{ ...option, name }], more: false });
    readinessMock.mockResolvedValue(unsigned({ basis: NOT_KNOWN, unknown: "no_proposal", proposalId: null }));
    optionsMock.mockImplementation((_id: string, search: string | null) => {
      if (search === null) return Promise.resolve({ from: "2026-09-18", to: "2026-09-18", options: [], more: false });
      return search === "Mac" ? new Promise((resolve) => { older = resolve; }) : Promise.resolve(list("Rob Fraser"));
    });
    open({ booking: entry({ eventId: OWN }) });
    fireEvent.click(await screen.findByRole("button", { name: "Join it to its enquiry" }));
    const search = within(box()).getByRole("searchbox");
    fireEvent.change(search, { target: { value: "Mac" } });
    await waitFor(() => { expect(optionsMock.mock.calls.some((call: unknown[]) => call[1] === "Mac")).toBe(true); });
    fireEvent.change(search, { target: { value: "Fra" } });
    await within(box()).findByRole("button", { name: /^Rob Fraser/u });
    older(list("Fiona MacLeod"));
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    expect(within(box()).queryByRole("button", { name: /^Fiona MacLeod/u })).toBeNull();
    expect(within(box()).queryByRole("button", { name: /^Rob Fraser/u })).not.toBeNull();
  });
});

describe("a confirmation answered only when it is asked for again", () => {
  it("does not say that the booking is confirmed where it has been called off since", async () => {
    transitionMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ booking: { title: "Guild dinner", state: "cancelled" }, promotedToFirst: [] });
    open();
    await screen.findByText(/^Ready to confirm\./u);
    fireEvent.click(confirmButton());
    fireEvent.click(await screen.findByRole("button", { name: "Ask again" }));
    await waitFor(() => { expect(onSaved).toHaveBeenCalledTimes(1); });
    expect(onSaved.mock.calls[0]?.[0]).toBe("This booking has been called off since.");
  });
});

describe("a venue with no rule, and a read that fails", () => {
  it("reads nothing, calls nothing ready and confirms as before", async () => {
    open({ ruleSet: false });
    expect(readinessMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "What this venue asks for" })).toBeNull();
    fireEvent.click(confirmButton());
    await waitFor(() => { expect(transitionMock).toHaveBeenCalledTimes(1); });
  });

  it("says that it could not be read, reads again on a press, and leaves the judgement to the server", async () => {
    readinessMock.mockRejectedValueOnce(new Error("offline"));
    open();
    expect(await screen.findByText(/could not be read\. It is checked again when the booking is confirmed\./u)).toBeTruthy();
    expect(confirmButton().getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Read again" }));
    expect(await screen.findByText("Ready to confirm. Nobody else holds the room then.")).toBeTruthy();
  });
});

describe("what a confirmed booking was confirmed on", () => {
  const confirmation = (over: Partial<BookingConfirmation> = {}): BookingConfirmation => ({
    id: "00000000-0000-4000-8000-0000000000f1", confirmedBy: "Sam Example", confirmedAt: "2026-05-26T10:00:00.000Z", rule: RULE, basis: FULL,
    exceptionReason: null, exception: false, reasonRemoved: false, told: 0, ...over,
  });
  const ink = entry({ kind: "ink", state: "ink", rank: null, decisionAt: null, nextAction: null, nextActionDueAt: null });

  it("says who confirmed it, when, on what, why without the rest, and that others were told", async () => {
    readinessMock.mockResolvedValue(readiness({ ready: false, confirmations: [
      confirmation({ basis: UNSIGNED, rule: WITH_REASON, exception: true, exceptionReason: "Signed on paper.", told: 2 }),
      confirmation({ id: "00000000-0000-4000-8000-0000000000f2", confirmedBy: "Former colleague" }),
    ] }));
    // Also where the rule has been turned off since.
    open({ booking: ink, ruleSet: false });
    const kept = await screen.findByRole("region", { name: "How it was confirmed" });
    expect(Array.from(kept.querySelectorAll("p")).map((line) => line.textContent)).toEqual([
      "Confirmed by Sam Example on Tue 26 May: accepted (version 3), not signed, £500.00 of £500.00 on record. The reason given: Signed on paper. "
        + "2 other holds were on the room then, and notices about them went out. Nothing was released.",
      "Confirmed by Former colleague on Tue 26 May: accepted (version 3), signed, £500.00 of £500.00 on record.",
    ]);
  });

  it("says that a reason was given where it has been removed, and nothing for a booking never confirmed by a rule", async () => {
    readinessMock.mockResolvedValueOnce(readiness({ confirmations: [confirmation({ exception: true, reasonRemoved: true })] }));
    open({ booking: ink });
    expect(await screen.findByText(/A reason was given; it has been removed\.$/u)).toBeTruthy();
    cleanup();
    readinessMock.mockResolvedValueOnce(readiness({ confirmations: [] }));
    open({ booking: ink });
    await waitFor(() => { expect(screen.queryByText("Reading what is on record…")).toBeNull(); });
    expect(screen.queryByRole("region", { name: "How it was confirmed" })).toBeNull();
  });
});
