import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  CONFIRM_RULE_NOT_MET,
  type BookingConfirmation,
  type BookingReadiness,
  type CalendarBookingEntry,
  type CalendarRoom,
  type ConfirmBasis,
  type ConfirmRule,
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

const { readinessMock, transitionMock, getBookingMock } = vi.hoisted(() => ({
  readinessMock: vi.fn(), transitionMock: vi.fn(), getBookingMock: vi.fn(),
}));

vi.mock("../../../../api/confirm-rule.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/confirm-rule.js")>(),
  getBookingReadiness: (...args: unknown[]): unknown => readinessMock(...args.slice(0, 1)),
}));
vi.mock("../../../../api/diary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/diary.js")>(),
  transitionBooking: transitionMock,
  getBooking: getBookingMock,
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

const onSaved = vi.fn<(message: string) => void>();

function open(over: { readonly booking?: CalendarBookingEntry; readonly role?: string; readonly ruleSet?: boolean } = {}): void {
  render(
    <MemoryRouter>
      <BookingDrawer mode={{ kind: "edit", booking: over.booking ?? entry() }} rooms={ROOMS} venueId={VENUE} role={over.role ?? "staff"} nowMs={NOW}
        confirmRuleSet={over.ruleSet ?? true} onClose={vi.fn<() => void>()} onSaved={onSaved} />
    </MemoryRouter>,
  );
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
      "Proposal accepted (version 3), Wed 20 May", "Agreement signed, Fri 22 May", "Deposit received: £500.00 of £500.00 on record, by card",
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

  it("says no sum to somebody who was sent none", async () => {
    readinessMock.mockResolvedValue(readiness({ basis: { ...FULL, deposit: { ...FULL.deposit, amountMinor: null, onRecordMinor: null, currency: null } } }));
    open({ role: "hallkeeper" });
    await waitFor(() => { expect(facts()).toBeTruthy(); });
    expect(within(facts()).getByText("Deposit received, by card")).toBeTruthy();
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
    const none: ConfirmBasis = {
      accepted: { ...FULL.accepted, state: "not_known", proposalId: null, version: null, at: null },
      signed: { state: "not_known", agreementId: null, version: null, at: null },
      deposit: { state: "not_known", requestId: null, stands: null, cameBy: null, amountMinor: null, onRecordMinor: null, currency: null },
    };
    readinessMock.mockResolvedValue(unsigned({ basis: none, unknown: "no_proposal", proposalId: null }));
    open();
    expect(await screen.findByText("No proposal is joined to this booking, so nobody can say what is on record for it.")).toBeTruthy();
    expect(within(facts()).queryAllByRole("listitem")).toEqual([]);
    expect(within(facts()).getByRole("link", { name: "Open the Proposals desk" }).getAttribute("href")).toBe("/dashboard?view=proposals");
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
