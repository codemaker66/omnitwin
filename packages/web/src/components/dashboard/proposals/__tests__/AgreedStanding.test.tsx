import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { DepositPaymentView, DepositRequestView, PaymentWritten, ProposalPayments, RecordedPayment, Schedule, ScheduleStanding } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { DeskProposalSchema, type DeskProposal } from "../../../../api/proposals.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { useToastStore } from "../../../../stores/toast-store.js";
import { standing } from "../../../../test/agreed-payments.js";
import { DepositPanel } from "../DepositPanel.js";
import { withPayment } from "../payment-format.js";
import { forgetProposalMemory } from "../proposal-memory.js";

const api = vi.hoisted(() => ({ deposit: vi.fn(), payments: vi.fn(), record: vi.fn(), reverse: vi.fn() }));
vi.mock("../../../../api/deposits.js", () => ({ getProposalDeposit: api.deposit, requestProposalDeposit: vi.fn(), cancelProposalDeposit: vi.fn() }));
vi.mock("../../../../api/payments.js", () => ({
  getProposalPayments: api.payments, recordProposalPayment: api.record, reverseProposalPayment: api.reverse,
}));

// ---------------------------------------------------------------------------
// The agreed payments in the money panel: they come with the payments written
// down, move with each press in the same step, and are never guessed at where
// they could not be read.
// ---------------------------------------------------------------------------

const PROPOSAL: DeskProposal = DeskProposalSchema.parse({
  id: "6e7c3b2a-0b4d-4a61-8f2e-1c9d8e7f6a5b", venueId: "2f1e0d9c-8b7a-4c6d-9e5f-4a3b2c1d0e9f", opportunityId: null, enquiryId: null,
  configurationId: null, title: "Crawford wedding", status: "accepted", currentVersion: 2, shareCode: null, sentAt: "2027-03-01T10:00:00.000Z",
  createdBy: null, createdAt: "2027-02-19T10:00:00.000Z", updatedAt: "2027-03-03T10:00:00.000Z", deletedAt: null,
  sentVersion: 2, latestTotalMinor: 1_288_980, latestCurrency: "GBP",
});
const received = (id: string, amountMinor: number): RecordedPayment => ({
  id, direction: "received", amountMinor, currency: "GBP", method: "bank_transfer", paidOn: "2027-04-20", depositRequestId: null,
  reference: null, note: null, wordsRemoved: false, recordedBy: "Ada Fraser", recordedAt: "2027-04-20T09:00:00.000Z", takenBack: null,
});
const DEPOSIT = received("1a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", 322_245);
const PART = received("2a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", 177_755);
const EMPTY: ProposalPayments = {
  today: "2027-04-20", open: true, acceptedTotalMinor: 1_288_980, currency: "GBP", receivedMinor: 0, givenBackMinor: 0, heldMinor: 0, payments: [],
};
/** The panel's own read, as the API answers it: the records, and the agreed payments beside them. */
const read = (schedule: ScheduleStanding | undefined, ...payments: readonly RecordedPayment[]): ProposalPayments => ({ ...payments.reduce(withPayment, EMPTY), schedule });
const ATTEMPT: DepositPaymentView = {
  id: "9a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "processing", amountMinor: 322_245, currency: "GBP", amountReceivedMinor: null, amountRefundedMinor: 0,
  failureMessage: null, createdAt: "2027-04-19T10:05:00.000Z", paidAt: null, lastEventAt: null,
};
/** The client's bank payment for the deposit, on its way and not yet confirmed, after a card that was declined. */
const SETTLING: DepositRequestView = {
  id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "processing", basis: "amount", percentBasisPoints: null, amountMinor: 322_245, currency: "GBP",
  quoteTotalMinor: 1_288_980, proposalVersion: 2, createdAt: "2027-04-19T10:00:00.000Z", cancelledAt: null,
  payments: [{ ...ATTEMPT, id: "7a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "declined", createdAt: "2027-04-19T10:02:00.000Z" }, ATTEMPT],
};
const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
const forever = (): Promise<never> => new Promise(() => undefined);

const listed = async (): Promise<readonly (string | null)[]> => within(await screen.findByTestId("agreed-standing")).getAllByRole("listitem").map((item) => item.textContent);
const notes = (): readonly (string | null)[] => Array.from(screen.getByTestId("agreed-standing").querySelectorAll("p"), (note) => note.textContent);

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  api.deposit.mockResolvedValue({ availability: "off", requests: [] });
  api.payments.mockResolvedValue(read(standing({ heldMinor: 322_245 }), DEPOSIT));
  useAuthStore.getState().setUser({ id: "u1", email: "ada@example.test", role: "staff", platformRole: "none", venueId: "v1", name: "Ada Fraser" });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-04-20T10:00:00.000Z") });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  forgetProposalMemory();
  useToastStore.setState({ toasts: [] });
  useAuthStore.getState().setUser(null);
});

describe("the agreed payments in the money panel", () => {
  it("stand between the deposit and the payments written down, and what is due is read as words", async () => {
    render(<DepositPanel proposal={PROPOSAL} />);
    expect(await listed()).toEqual([
      "Deposit · £3,222.45 paid", "Second payment · £6,444.90 £6,444.90 due since 6 April 2027", "Balance · £3,222.45 by 22 May 2027",
    ]);
    expect(notes()).toEqual(["£3,222.45 of £12,889.80 is on record."]);
    expect(screen.getAllByRole("heading", { level: 3 }).map(({ textContent }) => textContent)).toEqual(["Deposit", "Agreed payments", "Payments the venue took itself"]);
    expect(screen.getByTestId("deposit-agreed").textContent).toBe("No card request was made. £3,222.45 is on record for the agreed deposit.");
  });

  it("move with a payment written down and with one taken back, before anything is read again", async () => {
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("record-payment"));
    const amount = screen.getByTestId<HTMLInputElement>("payment-amount");
    // What is due next is there already.
    expect(amount.value).toBe("6444.90");
    fireEvent.change(amount, { target: { value: "1777.55" } });
    api.payments.mockImplementation(forever);
    api.deposit.mockImplementation(forever);
    api.record.mockResolvedValue({ payment: PART, cardPage: "none", schedule: standing({ heldMinor: 500_000 }) } satisfies PaymentWritten);
    fireEvent.click(screen.getByTestId("payment-confirm"));
    await waitFor(() => { expect(notes()).toEqual(["£5,000.00 of £12,889.80 is on record."]); });
    expect((await listed())[1]).toBe("Second payment · £6,444.90 £4,667.35 due since 6 April 2027, £1,777.55 on record");
    // What is held of it all stands under the agreed payments already.
    expect(screen.queryByTestId("payments-held")).toBeNull();

    api.reverse.mockResolvedValue({
      payment: { ...PART, takenBack: { by: "Ada Fraser", at: "2027-04-20T09:30:00.000Z", reason: "wrong_amount", note: null, wordsRemoved: false } },
      cardPage: "none", schedule: standing({ heldMinor: 322_245 }),
    } satisfies PaymentWritten);
    fireEvent.click(screen.getByRole("button", { name: /^Take this record back: £1,777\.55/u }));
    fireEvent.click(screen.getByRole("radio", { name: "The amount was wrong" }));
    fireEvent.click(screen.getByRole("button", { name: "Take the record back" }));
    await waitFor(() => { expect(notes()).toEqual(["£3,222.45 of £12,889.80 is on record."]); });
    expect((await listed())[1]).toBe("Second payment · £6,444.90 £6,444.90 due since 6 April 2027");
  });

  it("say with the records what came by card, too", async () => {
    api.payments.mockResolvedValue(read(standing({ heldMinor: 500_000 }), PART));
    render(<DepositPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("payments-held")).textContent).toBe("£3,222.45 of what is on record came by card on the client's link.");
  });

  it("say of a bank payment on its way that it is not counted yet, by one name with the deposit above, and do not press for what it is for", async () => {
    api.deposit.mockResolvedValue({ availability: "test", requests: [SETTLING] });
    api.payments.mockResolvedValue(read(standing()));
    render(<DepositPanel proposal={PROPOSAL} />);
    expect((await listed()).slice(0, 2)).toEqual([
      "Deposit · £3,222.45 £3,222.45 due since 3 March 2027, when it was accepted", "Second payment · £6,444.90 £6,444.90 due since 6 April 2027",
    ]);
    await waitFor(() => { expect(notes()).toEqual(["Nothing of £12,889.80 is on record.", "A bank payment of £3,222.45 is on its way. It is not counted here yet."]); });
    expect(screen.getByTestId("deposit-state").textContent).toMatch(/^Not paid yet: a bank payment of £3,222\.45 is on its way\./u);
    expect(document.body.textContent).not.toMatch(/card payment/iu);
    expect(Array.from(screen.getByTestId("agreed-standing").querySelectorAll("strong"), (heavy) => heavy.textContent)).toEqual(["£6,444.90 due since 6 April 2027"]);
  });

  it("leave the form without a sum while all that is next is on its way, so nobody writes it down by one press", async () => {
    api.deposit.mockResolvedValue({ availability: "test", requests: [SETTLING] });
    api.payments.mockResolvedValue(read(standing()));
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("record-payment"));
    expect(screen.getByTestId<HTMLInputElement>("payment-amount").value).toBe("");
    fireEvent.click(screen.getByTestId("payment-confirm"));
    expect(api.record).not.toHaveBeenCalled();
  });

  it.each([
    ["under the payments", () => { api.payments.mockRejectedValueOnce(LOST); }, "What is due, and the payments the venue wrote down, could not be read.", "Try again"],
    ["under the deposit", () => { api.deposit.mockReset().mockRejectedValueOnce(LOST); }, "The deposit could not be read.", "Try again"],
  ] as const)("say the same as the deposit after the button %s: both are read by it", async (_where, fail, missed, again) => {
    api.deposit.mockResolvedValueOnce({ availability: "test", requests: [SETTLING] });
    api.payments.mockResolvedValue(read(standing()));
    fail();
    render(<DepositPanel proposal={PROPOSAL} agrees />);
    expect(await screen.findByText(missed)).toBeTruthy();
    // It comes while the page stands.
    api.deposit.mockResolvedValue({ availability: "test", requests: [{ ...SETTLING, state: "paid", payments: [{ ...ATTEMPT, state: "paid", amountReceivedMinor: 322_245, paidAt: "2027-04-20T09:00:00.000Z" }] }] });
    api.payments.mockResolvedValue(read(standing({ heldMinor: 322_245 })));
    fireEvent.click(screen.getByRole("button", { name: again }));
    await waitFor(() => { expect(screen.getByTestId("deposit-state").textContent).toMatch(/^Paid /u); });
    await waitFor(() => { expect(notes()).toEqual(["£3,222.45 of £12,889.80 is on record."]); });
    expect((await listed())[0]).toBe("Deposit · £3,222.45 paid");
  });

  it("and the deposit above ask for nothing more once the event is off, and the form begins with no sum", async () => {
    const asked: DepositRequestView = { ...SETTLING, state: "requested", payments: [] };
    api.deposit.mockResolvedValue({ availability: "test", requests: [asked] });
    api.payments.mockResolvedValue(read(standing({ goingAhead: false, heldMinor: 100_000 }), { ...PART, amountMinor: 100_000, depositRequestId: asked.id }));
    render(<DepositPanel proposal={PROPOSAL} />);
    await listed();
    await waitFor(() => { expect(screen.getByTestId("deposit-state").textContent).toBe("£1,000.00 of it is received, by the venue's own record."); });
    expect(screen.getByTestId("deposit-asked").textContent).toBe("£3,222.45, against version 2's £12,889.80");
    expect(screen.getByTestId("deposit-panel").textContent).not.toMatch(/\bdue\b/u);
    fireEvent.click(screen.getByTestId("record-payment"));
    expect(screen.getByTestId<HTMLInputElement>("payment-amount").value).toBe("");
  });

  it("leave no way to ask for a deposit once the event is off, where none was asked for", async () => {
    api.deposit.mockResolvedValue({ availability: "test", requests: [] });
    api.payments.mockResolvedValue(read(standing()));
    const { rerender } = render(<DepositPanel proposal={PROPOSAL} agrees />);
    await listed();
    expect(within(screen.getByTestId("deposit-panel")).getByRole("button", { name: /^Ask for/u })).toBeTruthy();
    api.payments.mockResolvedValue(read(standing({ goingAhead: false })));
    rerender(<DepositPanel proposal={PROPOSAL} agrees readKey={1} />);
    expect((await screen.findByTestId("deposit-event-off")).textContent).toBe("This event is not going ahead, so no deposit is asked for.");
    expect(within(screen.getByTestId("deposit-panel")).queryByRole("button")).toBeNull();
    expect(within(screen.getByTestId("deposit-panel")).queryByRole("textbox")).toBeNull();
  });

  it("are not known where the read failed: that is said, and nothing is taken for due or for none", async () => {
    api.payments.mockRejectedValueOnce(LOST);
    render(<DepositPanel proposal={PROPOSAL} agrees />);
    expect(await screen.findByText("What is due, and the payments the venue wrote down, could not be read.")).toBeTruthy();
    expect(screen.queryByTestId("agreed-standing")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await listed()).toHaveLength(3);
  });

  it("stay as they were read before where a later read fails, and say so", async () => {
    const { rerender } = render(<DepositPanel proposal={PROPOSAL} agrees />);
    const before = await listed();
    api.payments.mockRejectedValue(LOST);
    rerender(<DepositPanel proposal={PROPOSAL} agrees readKey={1} />);
    expect(await screen.findByText("This may be out of date: the payments could not be read again just now.")).toBeTruthy();
    expect(await listed()).toEqual(before);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("are not spoken of where the API says nothing of any, and go with an answer that says nothing of them", async () => {
    api.payments.mockResolvedValue(read(undefined, DEPOSIT));
    render(<DepositPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("payments-held")).textContent).toBe("The venue holds £3,222.45 of the £12,889.80 accepted.");
    expect(screen.queryByTestId("agreed-standing")).toBeNull();
    expect(screen.queryByTestId("deposit-agreed")).toBeNull();
    cleanup();
    api.payments.mockResolvedValue(read(standing({ heldMinor: 322_245 }), DEPOSIT));
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("record-payment"));
    api.payments.mockImplementation(forever);
    api.record.mockResolvedValue({ payment: PART, cardPage: "none" } satisfies PaymentWritten);
    fireEvent.click(screen.getByTestId("payment-confirm"));
    await waitFor(() => { expect(screen.queryByTestId("agreed-standing")).toBeNull(); });
  });

  describe("whose answer is slow", () => {
    const settle = async (ms = 0): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
    const second = (): string | null | undefined => screen.getByTestId("agreed-standing").querySelectorAll("li")[1]?.textContent;
    const OLD = "This may be out of date: the payments could not be read again just now.";
    beforeEach(() => { vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date("2027-04-05T22:59:00.000Z") }); });

    it("say what was true at the last reading until the new one is there, and that it is late after fifteen seconds", async () => {
      api.payments.mockResolvedValue(read(standing({ heldMinor: 322_245, today: "2027-04-05" }), DEPOSIT));
      const { rerender } = render(<DepositPanel proposal={PROPOSAL} agrees />);
      await settle();
      api.payments.mockImplementation(() => new Promise((resolve) => { setTimeout(() => { resolve(read(standing({ heldMinor: 322_245, today: "2027-04-06" }), DEPOSIT)); }, 60_000); }));
      rerender(<DepositPanel proposal={PROPOSAL} agrees readKey={1} />);
      await settle(14_000);
      expect([second(), screen.queryByText(OLD)]).toEqual(["Second payment · £6,444.90 by 6 April 2027", null]);
      await settle(2_000);
      expect(second()).toBe("Second payment · £6,444.90 by 6 April 2027");
      expect(screen.getByText(OLD)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Read it again" })).toBeTruthy();
      await settle(45_000);
      expect([second(), screen.queryByText(OLD)]).toEqual(["Second payment · £6,444.90 £6,444.90 due today, 6 April 2027", null]);
    });

    it("are said not to be read where no answer comes at all, and can be tried again each time", async () => {
      api.payments.mockImplementation(forever);
      render(<DepositPanel proposal={PROPOSAL} agrees />);
      await settle(15_000);
      expect(screen.getByText("What is due, and the payments the venue wrote down, could not be read.")).toBeTruthy();
      // Tried again, it says that it reads, and the keyboard stays in the section whose button has gone.
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(screen.getByText("Reading the payments…")).toBeTruthy();
      expect([screen.queryByRole("button", { name: "Try again" }), document.activeElement?.textContent]).toEqual([null, "Payments the venue took itself"]);
      await settle(15_000);
      api.payments.mockResolvedValue(read(standing({ heldMinor: 322_245, today: "2027-04-06" }), DEPOSIT));
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await settle();
      expect(second()).toBe("Second payment · £6,444.90 £6,444.90 due today, 6 April 2027");
    });
  });

  it.each([
    ["winter", "2027-02-09", "2027-02-10", "2027-02-10T00:00:00.000Z"], ["summer", "2027-06-09", "2027-06-10", "2027-06-09T23:00:00.000Z"],
  ])("are not called due by a page left open over midnight before they have been read again, in %s", async (_, today, day, midnight) => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.parse(midnight) - 1_000 });
    const schedule: Schedule = { parts: [{ share: { of: "rest" }, due: { on: "date", date: day }, amountMinor: 1_288_980, dueOn: day }] };
    api.payments.mockResolvedValue(read(standing({ schedule, recordedOn: "2027-01-05", today })));
    const { rerender } = render(<DepositPanel proposal={PROPOSAL} />);
    await act(async () => { await Promise.resolve(); });
    const line = (): string | null | undefined => screen.getByTestId("agreed-standing").querySelector("li")?.textContent;
    expect(line()).toMatch(/^Payment in full · £12,889\.80 by 10 /u);
    act(() => { vi.advanceTimersByTime(1_100); });
    expect(line()).toMatch(/^Payment in full · £12,889\.80 by 10 /u);
    api.payments.mockResolvedValue(read(standing({ schedule, recordedOn: "2027-01-05", today: day })));
    rerender(<DepositPanel proposal={PROPOSAL} readKey={1} />);
    await act(async () => { await Promise.resolve(); });
    expect(line()).toMatch(/^Payment in full · £12,889\.80 £12,889\.80 due today, 10 /u);
  });
});
