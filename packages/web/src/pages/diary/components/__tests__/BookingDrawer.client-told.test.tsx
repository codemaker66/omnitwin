import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  CONFIRM_RULE_NOT_MET, CONFIRM_TELLS_OTHERWISE,
  type BookingClient, type BookingReadiness, type CalendarBookingEntry, type CalendarRoom, type ConfirmBasis, type ConfirmRule, type SentEmail,
} from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { BookingDrawer } from "../BookingDrawer.js";

// ---------------------------------------------------------------------------
// Whom confirming a booking tells, in its drawer: said under the button before
// it is pressed, by a venue with a rule and by one without; read out with the
// button; and once it is confirmed, what became of the email and where it is
// sent again.
// ---------------------------------------------------------------------------

const { readinessMock, transitionMock } = vi.hoisted(() => ({ readinessMock: vi.fn(), transitionMock: vi.fn() }));
vi.mock("../../../../api/confirm-rule.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/confirm-rule.js")>(),
  getBookingReadiness: (...args: unknown[]): unknown => readinessMock(...args.slice(0, 1)),
}));
vi.mock("../../../../api/diary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/diary.js")>(),
  transitionBooking: transitionMock,
}));

const VENUE = "00000000-0000-4000-8000-000000000001";
const HALL = "00000000-0000-4000-8000-0000000000a1";
const BOOKING = "00000000-0000-4000-8000-0000000000c1";
const ENQUIRY = "00000000-0000-4000-8000-0000000000f1";
const ROOMS: readonly CalendarRoom[] = [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }];
const NOW = Date.parse("2026-06-01T09:00:00.000Z");
const RULE: ConfirmRule = { needsAccepted: true, needsSigned: false, needsDeposit: false, allowsException: true };
const NOTHING: ConfirmBasis = {
  accepted: { state: "missing", proposalId: null, version: null, at: null },
  signed: { state: "missing", agreementId: null, version: null, at: null },
  deposit: { state: "missing", requestId: null, stands: null, cameBy: null, amountMinor: null, onRecordMinor: null, currency: null },
};
const ISLA: BookingClient = { enquiryId: ENQUIRY, name: "Isla Brannan", address: "isla@example.test", phone: null, settles: true, unsent: null, email: null };
const SAID = { enquiryId: ENQUIRY, address: "isla@example.test", settles: true };
const EMAILED = "Confirming emails Isla Brannan, at isla@example.test, that they are booked, and approves their enquiry.";

const readiness = (over: Partial<BookingReadiness> = {}): BookingReadiness =>
  ({ bookingId: BOOKING, rule: null, ready: false, basis: NOTHING, unknown: null, proposalId: null, alsoHeldBy: [], confirmations: [], client: ISLA, ...over });
const went = (over: Partial<SentEmail>): BookingReadiness =>
  readiness({ client: { ...ISLA, settles: false, email: { state: "sent", sentAt: null, why: null, canSendAgain: false, ...over } } });

function entry(over: Partial<CalendarBookingEntry> = {}): CalendarBookingEntry {
  return {
    entryType: "booking", id: BOOKING, spaceId: HALL, kind: "hold", status: "active", state: "hold", title: "Isla Brannan", eventType: "wedding",
    startsAt: "2026-09-18T11:00:00.000Z", endsAt: "2026-09-18T23:00:00.000Z", rank: 1, jointFlag: false, decisionAt: "2026-09-10T11:00:00.000Z",
    ownerUserId: null, nextAction: "Call Isla", nextActionDueAt: "2026-09-08T09:00:00.000Z", eventId: null, seriesId: null, ...over,
  };
}
const INK = entry({ kind: "ink", state: "ink", rank: null });

const onSaved = vi.fn<(message: string) => void>();
interface Opened { readonly booking?: CalendarBookingEntry; readonly role?: string; readonly ruleSet?: boolean }
const Drawer = ({ booking, role, ruleSet }: Opened): ReactElement => (
  <MemoryRouter>
    <BookingDrawer mode={{ kind: "edit", booking: booking ?? entry() }} rooms={ROOMS} venueId={VENUE} role={role ?? "staff"} nowMs={NOW}
      confirmRuleSet={ruleSet ?? false} onClose={vi.fn<() => void>()} onSaved={onSaved} />
  </MemoryRouter>
);
const confirmButton = (): HTMLElement => screen.getByRole("button", { name: /^Confirm it/u });
const describedBy = (button: HTMLElement): string =>
  (button.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();

beforeEach(() => {
  readinessMock.mockResolvedValue(readiness());
  transitionMock.mockResolvedValue({ booking: { title: "Isla Brannan", state: "ink" }, promotedToFirst: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("before the press", () => {
  it("says whom it emails, with the button, at a venue with no rule; and where to look once it is pressed", async () => {
    render(<Drawer />);
    expect(await screen.findByText(EMAILED)).toBeTruthy();
    expect(describedBy(confirmButton())).toBe(EMAILED);
    expect(screen.queryByRole("region", { name: "What this venue asks for" })).toBeNull();
    fireEvent.click(confirmButton());
    await waitFor(() => { expect(onSaved).toHaveBeenCalledTimes(1); });
    expect(onSaved.mock.calls[0]?.[0]).toBe("Confirmed: Isla Brannan. Open it again to see whether the email telling Isla Brannan went.");
    // The press asks for what was said beside it, and no more.
    expect(transitionMock.mock.lastCall?.[8]).toEqual(SAID);
  });

  it("says why nobody is emailed, and leads to the enquiry", async () => {
    readinessMock.mockResolvedValue(readiness({ client: { ...ISLA, settles: false, unsent: "declined" } }));
    render(<Drawer />);
    expect(await screen.findByText("Confirming emails nobody: Isla Brannan’s enquiry was declined.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the enquiry" }).getAttribute("href")).toBe(`/dashboard?view=enquiries&enquiry=${ENQUIRY}`);
    fireEvent.click(confirmButton());
    await waitFor(() => { expect(onSaved).toHaveBeenCalledTimes(1); });
    expect(onSaved.mock.calls[0]?.[0]).toBe("Confirmed: Isla Brannan.");
    expect(transitionMock.mock.lastCall?.[8]).toBeUndefined();
  });

  it("asks for no email, and for their enquiry to be settled, where they gave no address", async () => {
    readinessMock.mockResolvedValue(readiness({ client: { ...ISLA, address: null, unsent: "no_address" } }));
    render(<Drawer />);
    await screen.findByText("Confirming emails nobody: Isla Brannan gave no address. Tell them yourselves. It approves their enquiry.");
    fireEvent.click(confirmButton());
    await waitFor(() => { expect(transitionMock.mock.lastCall?.[8]).toEqual({ ...SAID, address: null }); });
  });

  // Pressed at once, before anybody has read whom it emails: it waits, and says so.
  it.each([["a venue with no rule", false], ["a venue with one", true]])("sends nothing while whom it emails is still being read, and goes once that is said, at %s", async (_where, ruleSet) => {
    let answer: (value: BookingReadiness) => void = () => undefined;
    readinessMock.mockReturnValue(new Promise<BookingReadiness>((resolve) => { answer = resolve; }));
    render(<Drawer ruleSet={ruleSet} />);
    expect(confirmButton().getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(confirmButton());
    expect(screen.getByRole("alert").textContent).toBe("Whom this emails is still being read. Press Confirm once it is said below.");
    expect(transitionMock).not.toHaveBeenCalled();
    await act(async () => { answer(readiness()); await Promise.resolve(); });
    expect(screen.getByText(EMAILED)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(confirmButton().getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(confirmButton());
    await waitFor(() => { expect(transitionMock.mock.lastCall?.[8]).toEqual(SAID); });
  });

  it("sends nothing with a reason either, while whom it emails is being read", async () => {
    readinessMock.mockResolvedValueOnce(readiness({ rule: RULE })).mockReturnValue(new Promise(() => undefined));
    const { rerender } = render(<Drawer ruleSet />);
    await screen.findByText(EMAILED);
    fireEvent.click(confirmButton());
    fireEvent.change(await screen.findByRole("textbox", { name: /^Why/u }), { target: { value: "They pay on the day" } });
    // Joined to an enquiry's event below, it is somebody's now, and that is read again.
    rerender(<Drawer ruleSet booking={entry({ eventId: "00000000-0000-4000-8000-0000000000e1" })} />);
    const press = screen.getByRole("button", { name: "Confirm with this reason" });
    await waitFor(() => { expect(press.getAttribute("aria-disabled")).toBe("true"); });
    fireEvent.click(press);
    expect(screen.getByRole("alert").textContent).toBe("Whom this emails is still being read. Press Confirm once it is said below.");
    expect(transitionMock).not.toHaveBeenCalled();
  });

  it("says no more whom it told before while that is read again after a refusal, nor where it cannot be", async () => {
    let fail: () => void = () => undefined;
    readinessMock.mockResolvedValueOnce(readiness()).mockReturnValueOnce(new Promise((_resolve, reject) => { fail = () => { reject(new Error("offline")); }; }));
    transitionMock.mockRejectedValueOnce(new ApiError(409, "Changed", CONFIRM_TELLS_OTHERWISE));
    render(<Drawer />);
    await screen.findByText(EMAILED);
    fireEvent.click(confirmButton());
    expect(await screen.findByText("Reading whom this tells…")).toBeTruthy();
    expect(screen.queryByText(EMAILED)).toBeNull();
    expect(confirmButton().getAttribute("aria-disabled")).toBe("true");
    await act(async () => { fail(); await Promise.resolve(); });
    expect(await screen.findByText("Whom this emails could not be read, so confirming it now emails nobody.")).toBeTruthy();
    expect(screen.queryByText(EMAILED)).toBeNull();
    readinessMock.mockResolvedValue(readiness());
    fireEvent.click(screen.getByRole("button", { name: "Read again" }));
    expect(await screen.findByText(EMAILED)).toBeTruthy();
  });

  it("says nothing of the client it had before a join, where that could not be read again and the venue's rule refuses", async () => {
    const nobodys: BookingClient = { enquiryId: null, name: null, address: null, phone: null, settles: false, unsent: "no_enquiry", email: null };
    readinessMock.mockResolvedValueOnce(readiness({ rule: RULE, client: nobodys })).mockRejectedValue(new Error("offline"));
    transitionMock.mockRejectedValue(new ApiError(409, "Not confirmed", CONFIRM_RULE_NOT_MET, readiness({ rule: RULE, client: undefined })));
    const { rerender } = render(<Drawer ruleSet />);
    expect(await screen.findByText(/^Confirming emails nobody: this booking has no enquiry/u)).toBeTruthy();
    rerender(<Drawer ruleSet booking={entry({ eventId: "00000000-0000-4000-8000-0000000000e1" })} />);
    expect(await screen.findByText("Whom this emails could not be read, so confirming it now emails nobody.")).toBeTruthy();
    fireEvent.click(confirmButton());
    expect(await screen.findByRole("button", { name: "Confirm with this reason" })).toBeTruthy();
    expect(screen.queryByText(/this booking has no enquiry/u)).toBeNull();
    expect(screen.getByText("Whom this emails could not be read, so confirming it now emails nobody.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Read again" }).length).toBeGreaterThan(0);
  });

  it("goes on reading of the event it was joined to when a refusal of the press before comes late", async () => {
    let refuse: () => void = () => undefined;
    let answer: () => void = () => undefined;
    readinessMock.mockResolvedValueOnce(readiness({ rule: RULE, ready: true, basis: { ...NOTHING, accepted: { ...NOTHING.accepted, state: "met" } } }))
      .mockReturnValueOnce(new Promise((resolve) => { answer = () => { resolve(readiness({ rule: RULE, client: { ...ISLA, name: "Fiona MacLeod" } })); }; }));
    transitionMock.mockReturnValueOnce(new Promise((_resolve, reject) => {
      refuse = () => { reject(new ApiError(409, "Not confirmed", CONFIRM_RULE_NOT_MET, readiness({ rule: RULE, client: undefined }))); };
    }));
    const { rerender } = render(<Drawer ruleSet />);
    await screen.findByText(EMAILED);
    fireEvent.click(confirmButton());
    rerender(<Drawer ruleSet booking={entry({ eventId: "00000000-0000-4000-8000-0000000000e1" })} />);
    await act(async () => { refuse(); await Promise.resolve(); });
    await act(async () => { answer(); await Promise.resolve(); });
    expect(await screen.findByText("Confirming emails Fiona MacLeod, at isla@example.test, that they are booked, and approves their enquiry.")).toBeTruthy();
    expect(screen.queryByText(/^Reading/u)).toBeNull();
  });

  it.each([["the button", false], ["a reason written", true]])("confirms nothing where it would tell somebody else by now, and says whom it tells now, with %s", async (_what, reasoned) => {
    const rule = reasoned ? { rule: RULE } : {};
    readinessMock.mockResolvedValueOnce(readiness(rule)).mockResolvedValue(readiness({ ...rule, client: { ...ISLA, address: "isla.new@example.test" } }));
    transitionMock.mockRejectedValue(new ApiError(409, "Changed", CONFIRM_TELLS_OTHERWISE));
    render(<Drawer ruleSet={reasoned} />);
    await screen.findByText(EMAILED);
    fireEvent.click(confirmButton());
    if (reasoned) {
      fireEvent.change(await screen.findByRole("textbox", { name: /^Why/u }), { target: { value: "They pay on the day" } });
      fireEvent.click(screen.getByRole("button", { name: "Confirm with this reason" }));
    }
    expect(await screen.findByText("Whom confirming it tells has changed since this was read, so it was not confirmed, and nobody was emailed. Read below whom it tells now, then confirm it.")).toBeTruthy();
    expect(await screen.findByText("Confirming emails Isla Brannan, at isla.new@example.test, that they are booked, and approves their enquiry.")).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    if (reasoned) expect(screen.getByDisplayValue("They pay on the day")).toBeTruthy();
  });

  it("stands beside what the venue asks for, still while a reason is written, and when a refusal says what is on record now", async () => {
    readinessMock.mockResolvedValue(readiness({ rule: RULE, ready: true, basis: { ...NOTHING, accepted: { ...NOTHING.accepted, state: "met" } } }));
    transitionMock.mockRejectedValue(new ApiError(409, "Not confirmed", CONFIRM_RULE_NOT_MET, readiness({ rule: RULE, client: undefined })));
    render(<Drawer ruleSet />);
    expect(await screen.findByText(EMAILED)).toBeTruthy();
    expect(describedBy(confirmButton())).toContain("Ready to confirm.");
    expect(describedBy(confirmButton())).toContain(EMAILED);
    fireEvent.click(confirmButton());
    const withReason = await screen.findByRole("button", { name: "Confirm with this reason" });
    expect(screen.getByText(EMAILED)).toBeTruthy();
    expect(describedBy(withReason)).toContain(EMAILED);
  });

  it("says that it could not be read, reads again on asking, and keeps the button either way", async () => {
    readinessMock.mockRejectedValueOnce(new Error("offline"));
    render(<Drawer />);
    expect(screen.getByText("Reading whom this tells…")).toBeTruthy();
    expect(await screen.findByText("Whom this emails could not be read, so confirming it now emails nobody.")).toBeTruthy();
    expect((confirmButton() as HTMLButtonElement).disabled).toBe(false);
    expect(describedBy(confirmButton())).toBe("Whom this emails could not be read, so confirming it now emails nobody.");
    fireEvent.click(screen.getByRole("button", { name: "Read again" }));
    expect(await screen.findByText(EMAILED)).toBeTruthy();
  });

  it.each([["a venue with no rule", false], ["a venue with one", true]])("emails nobody where it could not be read, and says so before the press and after it, at %s", async (_where, ruleSet) => {
    readinessMock.mockRejectedValue(new Error("offline"));
    render(<Drawer ruleSet={ruleSet} />);
    expect(await screen.findByText("Whom this emails could not be read, so confirming it now emails nobody.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Read again" })).toHaveLength(1);
    fireEvent.click(confirmButton());
    await waitFor(() => { expect(onSaved).toHaveBeenCalledTimes(1); });
    expect(onSaved.mock.calls[0]?.[0]).toBe("Confirmed: Isla Brannan. Nobody was emailed about it.");
    expect(transitionMock.mock.lastCall?.[8]).toBeUndefined();
  });

  it("reads and says nothing of it to somebody who cannot confirm it, nor where the API does not say", async () => {
    render(<Drawer role="hallkeeper" />);
    expect(readinessMock).not.toHaveBeenCalled();
    cleanup();
    readinessMock.mockResolvedValue(readiness({ client: undefined }));
    render(<Drawer />);
    await waitFor(() => { expect(screen.queryByText("Reading whom this tells…")).toBeNull(); });
    expect(screen.queryByText(/emails/u)).toBeNull();
    expect(confirmButton().getAttribute("aria-describedby")).toBeNull();
  });
});

describe("once it is confirmed", () => {
  it("says that the email went, and when", async () => {
    readinessMock.mockResolvedValue(went({ sentAt: "2026-06-01T08:12:00.000Z" }));
    render(<Drawer booking={INK} />);
    expect(await screen.findByText("The email telling Isla Brannan that they are booked went at 09:12.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /enquiry/u })).toBeNull();
  });

  it("says that it did not go, and leads to where it is sent again", async () => {
    readinessMock.mockResolvedValue(went({ state: "not_sent", canSendAgain: true }));
    render(<Drawer booking={INK} />);
    expect(await screen.findByText("The email telling Isla Brannan that they are booked did not go.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Send it again from their enquiry" }).getAttribute("href")).toBe(`/dashboard?view=enquiries&enquiry=${ENQUIRY}`);
  });

  it("says that nobody was emailed, and leads to where they are written to", async () => {
    readinessMock.mockResolvedValue(readiness({ client: { ...ISLA, settles: false, unsent: "confirmed_before" } }));
    render(<Drawer booking={INK} />);
    expect(await screen.findByText("Nobody was emailed when it was last confirmed. If Isla Brannan has not heard, write to them from their enquiry.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open their enquiry" })).toBeTruthy();
  });

  it("says nothing read before a colleague confirmed it, or before it was set back, until it is read again", async () => {
    let fail: () => void = () => undefined;
    readinessMock.mockResolvedValueOnce(readiness()).mockReturnValueOnce(new Promise((_resolve, reject) => { fail = () => { reject(new Error("offline")); }; }));
    const { rerender } = render(<Drawer />);
    await screen.findByText(EMAILED);
    rerender(<Drawer booking={INK} />);
    expect(screen.queryByText(/Isla Brannan that they are booked|emailed/u)).toBeNull();
    await act(async () => { fail(); await Promise.resolve(); });
    expect(await screen.findByText("Whether the client was told of it could not be read.")).toBeTruthy();
    readinessMock.mockResolvedValue(went({}));
    fireEvent.click(screen.getByRole("button", { name: "Read again" }));
    expect(await screen.findByText("The email telling Isla Brannan that they are booked went.")).toBeTruthy();
    readinessMock.mockReturnValue(new Promise(() => undefined));
    rerender(<Drawer />);
    expect(screen.getByText("Reading whom this tells…")).toBeTruthy();
    expect(screen.queryByText(EMAILED)).toBeNull();
  });

  it("says that it could not be read, but not to somebody who confirms nothing", async () => {
    readinessMock.mockRejectedValue(new Error("offline"));
    render(<Drawer booking={INK} />);
    expect(await screen.findByText("Whether the client was told of it could not be read.")).toBeTruthy();
    cleanup();
    render(<Drawer booking={INK} role="hallkeeper" />);
    await act(async () => { await Promise.resolve(); });
    expect(readinessMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Whether the client was told of it could not be read.")).toBeNull();
  });

  it("goes on looking after a look that failed", async () => {
    vi.useFakeTimers();
    readinessMock.mockResolvedValueOnce(went({ state: "going" })).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(went({}));
    render(<Drawer booking={INK} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    await act(async () => { await vi.advanceTimersByTimeAsync(4_100); });
    expect(screen.getByText("The email telling Isla Brannan that they are booked is on its way…")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(4_100); });
    expect(screen.getByText("The email telling Isla Brannan that they are booked went.")).toBeTruthy();
  });

  it("looks again while it is on its way, and says what became of it", async () => {
    vi.useFakeTimers();
    readinessMock.mockResolvedValueOnce(went({ state: "going" })).mockResolvedValueOnce(went({ state: "going" })).mockResolvedValue(went({}));
    render(<Drawer booking={INK} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(screen.getByText("The email telling Isla Brannan that they are booked is on its way…")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(4_100); });
    await act(async () => { await vi.advanceTimersByTimeAsync(4_100); });
    expect(screen.getByText("The email telling Isla Brannan that they are booked went.")).toBeTruthy();
    const reads = readinessMock.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(readinessMock.mock.calls.length).toBe(reads);
  });
});
