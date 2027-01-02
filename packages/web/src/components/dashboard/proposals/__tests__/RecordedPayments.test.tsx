import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { DepositRequestView, PaymentWritten, ProposalPayments, RecordPayment, RecordedPayment, ReturnablePayment, StaffDepositView } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { DeskProposalSchema, type DeskProposal } from "../../../../api/proposals.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { useToastStore } from "../../../../stores/toast-store.js";
import { DepositPanel, type InvoicesRead } from "../DepositPanel.js";
import { withPayment } from "../payment-format.js";
import { forgetProposalMemory, proposalsWithWords } from "../proposal-memory.js";

const api = vi.hoisted(() => ({ deposit: vi.fn(), payments: vi.fn(), record: vi.fn(), reverse: vi.fn(), which: vi.fn() }));
vi.mock("../../../../api/deposits.js", () => ({ getProposalDeposit: api.deposit, requestProposalDeposit: vi.fn(), cancelProposalDeposit: vi.fn() }));
vi.mock("../../../../api/payments.js", () => ({
  getProposalPayments: api.payments, recordProposalPayment: api.record, reverseProposalPayment: api.reverse, sayWhichPayment: api.which,
}));

// ---------------------------------------------------------------------------
// Payments the venue took itself, on the Proposals desk: three presses and no
// typing for the usual one, what the deposit then says, what is asked once,
// what a lost answer leaves, and a record taken back.
// ---------------------------------------------------------------------------

const ADA: AuthUser = { id: "u1", email: "ada@example.test", role: "staff", platformRole: "none", venueId: "v1", name: "Ada Fraser" };
const PROPOSAL: DeskProposal = DeskProposalSchema.parse({
  id: "6e7c3b2a-0b4d-4a61-8f2e-1c9d8e7f6a5b", venueId: "2f1e0d9c-8b7a-4c6d-9e5f-4a3b2c1d0e9f", opportunityId: null, enquiryId: null,
  configurationId: null, title: "Autumn gala", status: "accepted", currentVersion: 1, shareCode: null, sentAt: "2026-10-20T10:00:00.000Z",
  createdBy: null, createdAt: "2026-10-19T10:00:00.000Z", updatedAt: "2026-10-21T10:00:00.000Z", deletedAt: null,
  sentVersion: 1, latestTotalMinor: 250_000, latestCurrency: "GBP",
});
const OTHER: DeskProposal = { ...PROPOSAL, id: "7e7c3b2a-0b4d-4a61-8f2e-1c9d8e7f6a5c", title: "Winter ball" };
const REQUEST: DepositRequestView = {
  id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "requested", basis: "percent", percentBasisPoints: 2_500, amountMinor: 62_500,
  currency: "GBP", quoteTotalMinor: 250_000, proposalVersion: 1, createdAt: "2026-10-27T10:00:00.000Z", cancelledAt: null, payments: [],
};
const EMPTY: ProposalPayments = {
  today: "2026-10-28", open: true, acceptedTotalMinor: 250_000, currency: "GBP", receivedMinor: 0, givenBackMinor: 0, heldMinor: 0, payments: [],
};
const PAID: RecordedPayment = {
  id: "1a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", direction: "received", amountMinor: 62_500, currency: "GBP", method: "bank_transfer", paidOn: "2026-10-28",
  depositRequestId: REQUEST.id, reference: null, note: null, wordsRemoved: false, recordedBy: "Ada Fraser", recordedAt: "2026-10-28T12:00:00.000Z", takenBack: null,
};
const deposit = (requests: readonly DepositRequestView[] = [REQUEST]): StaffDepositView => ({ availability: "test", requests: [...requests] });
const listed = (...payments: readonly RecordedPayment[]): ProposalPayments => payments.reduce(withPayment, EMPTY);
const written = (payment: RecordedPayment = PAID, cardPage: PaymentWritten["cardPage"] = "none"): PaymentWritten => ({ payment, cardPage });
const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
const USUAL: RecordPayment = {
  direction: "received", amountMinor: 62_500, method: "bank_transfer", paidOn: "2026-10-28", depositRequestId: REQUEST.id, reference: "", note: "",
};

const panel = () => within(screen.getByTestId("recorded-payments"));
const openForm = async (): Promise<void> => { fireEvent.click(await screen.findByTestId("record-payment")); };
const confirm = (): void => { fireEvent.click(screen.getByTestId("payment-confirm")); };
const amount = (): string => screen.getByTestId<HTMLInputElement>("payment-amount").value;

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  api.deposit.mockResolvedValue(deposit());
  api.payments.mockResolvedValue(EMPTY);
  useAuthStore.getState().setUser(ADA);
});
afterEach(() => {
  cleanup();
  forgetProposalMemory();
  useToastStore.setState({ toasts: [] });
  useAuthStore.getState().setUser(null);
});

describe("the payments where every link the client had is closed", () => {
  it("are said to be shown by a new one, and by none where none can be made", async () => {
    const closed = { ...PROPOSAL, openLinks: 0, closedLinks: 1 };
    const first = render(<DepositPanel proposal={closed} />);
    await openForm();
    expect(panel().getByText("The client has no link that opens; a new one shows the amount, the way and the day. Who wrote it down, the reference and the note stay with the team.")).toBeTruthy();
    first.unmount();
    forgetProposalMemory();
    api.payments.mockResolvedValue({ ...listed(PAID), open: false });
    render(<DepositPanel proposal={{ ...closed, status: "archived", linkOpen: true }} readOnly />);
    fireEvent.click(await panel().findByRole("button", { name: /^Take this record back/u }));
    expect(panel().getByText("It stays in the list, marked as taken back, and counts for nothing. No money moves.")).toBeTruthy();
  });
});

describe("writing down a payment the venue took", () => {
  it("takes two presses and no typing for the deposit by bank transfer, and the deposit then reads paid", async () => {
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    api.payments.mockResolvedValue(listed(PAID));
    api.record.mockResolvedValue(written());
    expect(screen.getByTestId("payment-confirm").textContent).toBe("Record £625.00 received");
    confirm();
    await waitFor(() => { expect(screen.getByTestId("payment-said").textContent).toBe("£625.00 received is on record."); });
    expect(api.record).toHaveBeenCalledExactlyOnceWith(PROPOSAL.id, USUAL, expect.stringMatching(/^[0-9a-f-]{36}$/u) as string);
    expect(screen.queryByTestId("payment-form")).toBeNull();
    expect(screen.getByTestId("deposit-state").textContent).toBe("Paid: £625.00 received by bank transfer on Wed 28 Oct 2026.");
    expect(screen.queryByTestId("deposit-withdraw")).toBeNull();
    expect(screen.getByTestId("payments-held").textContent).toBe("The venue holds £625.00 of the £2,500.00 accepted.");
    expect(panel().getByText("Written down by Ada Fraser, Wed 28 Oct, 12:00.")).toBeTruthy();
  });

  it("is told to whoever shows its invoice at once, also where the payments cannot be read again", async () => {
    const told = vi.fn<(read: InvoicesRead | null) => void>();
    api.payments.mockImplementation(() => Promise.resolve({ ...EMPTY, invoices: [{ part: 1, name: null, amountMinor: 250_000 }] }));
    render(<DepositPanel proposal={PROPOSAL} onInvoices={told} />);
    await openForm();
    await waitFor(() => { expect(api.payments).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(told.mock.calls.filter(([read]) => read !== null)).toHaveLength(2); });
    const before = told.mock.lastCall?.[0]?.rows;
    api.payments.mockRejectedValue(LOST);
    api.record.mockResolvedValue(written());
    confirm();
    await waitFor(() => { expect(screen.getByTestId("payment-said")).toBeTruthy(); });
    const after = told.mock.lastCall?.[0]?.rows;
    expect([after === before, after]).toEqual([false, before]);
  });

  it("reads the deposit again as the form opens, so money for one that was asked for meanwhile is not taken for other money", async () => {
    api.deposit.mockResolvedValue(deposit([]));
    render(<DepositPanel proposal={PROPOSAL} />);
    await screen.findByTestId("record-payment");
    api.deposit.mockResolvedValue(deposit());
    await openForm();
    await waitFor(() => { expect(amount()).toBe("625.00"); });
    api.record.mockResolvedValue(written());
    confirm();
    await waitFor(() => { expect(api.record).toHaveBeenCalledTimes(1); });
    expect(api.record.mock.calls[0]?.[1]).toEqual(USUAL);
  });

  /** What the form offers for what the money is for, and which of it is ticked. */
  const offered = (): string[] => within(screen.getByTestId("payment-form")).queryAllByRole<HTMLInputElement>("radio")
    .map((radio) => `${radio.checked ? "(x)" : "( )"}${radio.parentElement?.textContent ?? ""}`).filter((words) => /deposit|booking/u.test(words));

  it("chooses nothing for somebody who was never shown the deposit, and asks what the money was for", async () => {
    let answer: (view: StaffDepositView) => void = () => undefined;
    api.deposit.mockResolvedValueOnce(deposit([])).mockReturnValueOnce(new Promise<StaffDepositView>((resolve) => { answer = resolve; })).mockResolvedValue(deposit());
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    expect(offered()).toEqual([]);
    fireEvent.change(screen.getByTestId("payment-amount"), { target: { value: "625" } });
    // Only now does the read come back with the deposit a colleague asked for.
    act(() => { answer(deposit()); });
    await waitFor(() => { expect(offered()).toEqual(["( ) The deposit of £625.00", "( ) Something else on this booking"]); });
    confirm();
    expect(screen.getByRole("alert").textContent).toBe("Say what this money was for.");
    expect(api.record).not.toHaveBeenCalled();
    expect(amount()).toBe("625");
    fireEvent.click(panel().getByRole("radio", { name: "The deposit of £625.00" }));
    expect(offered()).toEqual(["(x) The deposit of £625.00", "( ) Something else on this booking"]);
    api.record.mockResolvedValue(written());
    confirm();
    await waitFor(() => { expect(api.record).toHaveBeenCalledTimes(1); });
    expect(api.record.mock.calls[0]?.[1]).toEqual(USUAL);
  });

  it("asks the same of a form left half typed, and leaves a choice that was made as it is", async () => {
    api.deposit.mockResolvedValue(deposit([]));
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    fireEvent.change(screen.getByTestId("payment-amount"), { target: { value: "625" } });
    cleanup();
    api.deposit.mockResolvedValue(deposit());
    render(<DepositPanel proposal={PROPOSAL} />);
    await waitFor(() => { expect(offered()).toEqual(["( ) The deposit of £625.00", "( ) Something else on this booking"]); });
    fireEvent.click(panel().getByRole("radio", { name: "Something else on this booking" }));
    cleanup();
    // Another deposit in place of the first: what they said still says it.
    api.deposit.mockResolvedValue(deposit([{ ...REQUEST, id: "9c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", amountMinor: 50_000 }]));
    render(<DepositPanel proposal={PROPOSAL} />);
    await waitFor(() => { expect(offered()).toEqual(["( ) The deposit of £500.00", "(x) Something else on this booking"]); });
  });

  it("shows the record from the press's own answer when neither can be read again", async () => {
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    api.payments.mockRejectedValue(LOST);
    api.deposit.mockRejectedValue(LOST);
    api.record.mockResolvedValue(written());
    confirm();
    await waitFor(() => { expect(screen.getByTestId("deposit-state").textContent).toContain("Paid: £625.00"); });
    expect(await panel().findByText(/The list of payments could not be read again/u)).toBeTruthy();
  });

  it("puts the keyboard in the form as it opens, and on the heading once it is on record", async () => {
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    await waitFor(() => { expect(document.activeElement?.textContent).toBe("Record a payment"); });
    api.record.mockResolvedValue(written());
    screen.getByTestId("payment-confirm").focus();
    confirm();
    await waitFor(() => { expect(document.activeElement?.textContent).toBe("Payments the venue took itself"); });
  });

  it("says what it does and does not do, and what the client is shown", async () => {
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    expect(panel().getByText("This writes down money the venue already has. Nothing is charged or sent, and the Diary stays as it is.")).toBeTruthy();
    expect(panel().getByText(/link shows the amount, the way and the day\./u)).toBeTruthy();
  });

  it("sends what was typed: another amount, in cash, on another day, for something else", async () => {
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    fireEvent.click(panel().getByRole("radio", { name: "Something else on this booking" }));
    expect(amount()).toBe("");
    fireEvent.change(screen.getByTestId("payment-amount"), { target: { value: "1,250.50" } });
    fireEvent.click(panel().getByRole("radio", { name: "Cash" }));
    fireEvent.change(screen.getByTestId("payment-day"), { target: { value: "2026-10-20" } });
    fireEvent.change(screen.getByTestId("payment-reference"), { target: { value: "Receipt 12" } });
    fireEvent.change(screen.getByTestId("payment-note"), { target: { value: "Handed in at the desk" } });
    api.record.mockResolvedValue(written());
    confirm();
    await waitFor(() => { expect(api.record).toHaveBeenCalledTimes(1); });
    expect(api.record.mock.calls[0]?.[1]).toEqual({
      direction: "received", amountMinor: 125_050, method: "cash", paidOn: "2026-10-20", depositRequestId: null, reference: "Receipt 12", note: "Handed in at the desk",
    });
  });

  it("stops a card number and an amount it cannot read, beside the field, with the keyboard there", async () => {
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    fireEvent.change(screen.getByTestId("payment-reference"), { target: { value: "4242 4242 4242 4242" } });
    confirm();
    expect(screen.getByRole("alert").textContent).toBe("This looks like a card number. Never write one here: the last four digits are enough. If it is something else, put a word between the numbers.");
    expect(document.activeElement).toBe(screen.getByTestId("payment-reference"));
    fireEvent.change(screen.getByTestId("payment-reference"), { target: { value: "4242" } });
    fireEvent.change(screen.getByTestId("payment-amount"), { target: { value: "42,50" } });
    confirm();
    expect(screen.getByRole("alert").textContent).toContain("A comma is for thousands");
    expect(document.activeElement).toBe(screen.getByTestId("payment-amount"));
    expect(api.record).not.toHaveBeenCalled();
  });

  it("says the API's refusal and keeps every word", async () => {
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    fireEvent.change(screen.getByTestId("payment-note"), { target: { value: "Rang to say it was sent" } });
    api.record.mockRejectedValue(new ApiError(409, "A payment by card is being settled on this deposit.", "DEPOSIT_SETTLING"));
    confirm();
    expect((await screen.findByTestId("payment-refused")).textContent).toBe("A payment by card is being settled on this deposit.");
    expect(screen.getByTestId<HTMLTextAreaElement>("payment-note").value).toBe("Rang to say it was sent");
    expect(screen.getByTestId("payment-confirm").textContent).toBe("Record £625.00 received");
  });

  it("starts afresh from a payment a colleague wrote down, unless somebody has begun to type", async () => {
    api.payments.mockResolvedValueOnce(EMPTY).mockResolvedValue(listed({ ...PAID, amountMinor: 20_000, recordedBy: "Ben Ross" }));
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    await waitFor(() => { expect(amount()).toBe("425.00"); });
    fireEvent.change(screen.getByTestId("payment-amount"), { target: { value: "300" } });
    await act(async () => { await Promise.resolve(); });
    expect(amount()).toBe("300");
  });
});

describe("a proposal opened to write its payment down", () => {
  it("has the form open and filled in, with the keyboard in it, and says so", async () => {
    const opened = vi.fn();
    render(<DepositPanel proposal={PROPOSAL} recordPayment onRecordPaymentOpened={opened} />);
    expect((await screen.findByTestId("payment-confirm")).textContent).toBe("Record £625.00 received");
    await waitFor(() => { expect(document.activeElement?.textContent).toBe("Record a payment"); });
    expect(opened).toHaveBeenCalled();
    expect(proposalsWithWords(ADA.id)).toBe(0);
  });

  it("waits until the deposit is read too, as nobody can say before what the money is for", async () => {
    let answer: (view: StaffDepositView) => void = () => undefined;
    api.deposit.mockReturnValue(new Promise<StaffDepositView>((resolve) => { answer = resolve; }));
    const opened = vi.fn();
    render(<DepositPanel proposal={PROPOSAL} recordPayment onRecordPaymentOpened={opened} />);
    await screen.findByTestId("payments-held");
    expect(screen.queryByTestId("payment-form")).toBeNull();
    expect(opened).not.toHaveBeenCalled();
    act(() => { answer(deposit()); });
    await screen.findByTestId("payment-form");
    await waitFor(() => { expect(opened).toHaveBeenCalled(); });
    expect(amount()).toBe("625.00");
  });

  it("leaves the keyboard with somebody who is typing elsewhere by then", async () => {
    let answer: (view: StaffDepositView) => void = () => undefined;
    api.deposit.mockReturnValue(new Promise<StaffDepositView>((resolve) => { answer = resolve; }));
    render(<><input aria-label="A reply to the client" /><DepositPanel proposal={PROPOSAL} recordPayment /></>);
    await screen.findByTestId("payments-held");
    const reply = screen.getByRole("textbox", { name: "A reply to the client" });
    reply.focus();
    act(() => { answer(deposit()); });
    await screen.findByTestId("payment-form");
    await act(async () => { await Promise.resolve(); });
    expect(document.activeElement).toBe(reply);
  });

  it("opens nothing where no payment can be written down, or none could be read, and asks no more", async () => {
    const closed = vi.fn();
    api.payments.mockResolvedValue({ ...EMPTY, open: false });
    const { unmount } = render(<DepositPanel proposal={PROPOSAL} recordPayment onRecordPaymentOpened={closed} />);
    await waitFor(() => { expect(closed).toHaveBeenCalled(); });
    expect(screen.queryByTestId("payment-form")).toBeNull();
    unmount();
    const unread = vi.fn();
    api.payments.mockRejectedValue(LOST);
    render(<DepositPanel proposal={PROPOSAL} recordPayment onRecordPaymentOpened={unread} />);
    await waitFor(() => { expect(unread).toHaveBeenCalled(); });
    expect(screen.queryByTestId("payment-form")).toBeNull();
  });

  it("lets the wish go where the deposit cannot be read, so the form never opens later unasked", async () => {
    api.deposit.mockRejectedValue(LOST);
    const opened = vi.fn();
    render(<DepositPanel proposal={PROPOSAL} recordPayment onRecordPaymentOpened={opened} />);
    await screen.findByText("The deposit could not be read.");
    await waitFor(() => { expect(opened).toHaveBeenCalled(); });
    expect(screen.queryByTestId("payment-form")).toBeNull();
  });

  it("has the desk read its list again after each press that ended, as a refusal can come of a colleague's record", async () => {
    const changed = vi.fn();
    render(<DepositPanel proposal={PROPOSAL} onPaymentsChanged={changed} />);
    await openForm();
    api.record.mockRejectedValueOnce(new ApiError(422, "A payment cannot be dated ahead of today.", "PAID_ON_AHEAD"));
    confirm();
    await screen.findByTestId("payment-refused");
    await waitFor(() => { expect(changed).toHaveBeenCalledTimes(1); });
    api.record.mockResolvedValue(written());
    confirm();
    await waitFor(() => { expect(changed).toHaveBeenCalledTimes(2); });
  });
});

describe("what is asked once before it is written down", () => {
  const ASKED = new ApiError(409, "Please look at this once more. Nothing has been recorded yet.", "PAYMENT_CHECK", {
    checks: [{ kind: "over_total", key: "over_total:312500", acceptedTotalMinor: 250_000, heldMinor: 312_500, currency: "GBP" }],
  });

  it("shows the question in place with the way back first, and records it on a yes", async () => {
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    api.record.mockRejectedValueOnce(ASKED).mockResolvedValue(written());
    screen.getByTestId("payment-confirm").focus();
    confirm();
    const question = await screen.findByTestId("payment-question");
    await waitFor(() => { expect(document.activeElement).toBe(question); });
    expect(question.textContent).toContain("With this the venue would hold £3,125.00, more than the £2,500.00 the client accepted.");
    expect(within(question).getAllByRole("button").map((button) => button.textContent)).toEqual(["Look at it again", "Record it anyway"]);
    expect(screen.queryByTestId("payment-confirm")).toBeNull();
    fireEvent.click(within(question).getByRole("button", { name: "Record it anyway" }));
    await waitFor(() => { expect(screen.getByTestId("payment-said").textContent).toBe("£625.00 received is on record."); });
    expect(api.record.mock.calls.map((call) => call[1] as RecordPayment)).toEqual([USUAL, { ...USUAL, confirmed: ["over_total:312500"] }]);
    expect(api.record.mock.calls[0]?.[2]).toBe(api.record.mock.calls[1]?.[2]);
  });

  it("names every record the money may be already, and says yes to those it named alone", async () => {
    const alike = (key: string, over: Record<string, unknown> = {}) =>
      ({ kind: "same_again", key, paidOn: "2026-10-28", method: "bank_transfer", reference: null, sameReference: null, recordedBy: "Ben Ross", ...over });
    const asks = (checks: readonly unknown[], moreAlike?: number) => new ApiError(409, "Please look at this once more.", "PAYMENT_CHECK", { checks, ...(moreAlike === undefined ? {} : { moreAlike }) });
    const first = [alike("same_again:1"), alike("same_again:2", { paidOn: "2026-10-05", reference: "FT 0099", sameReference: true })];
    api.record.mockRejectedValueOnce(asks(first, 2)).mockRejectedValueOnce(asks([alike("same_again:3")])).mockResolvedValue(written());
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    confirm();
    const question = await screen.findByTestId("payment-question");
    expect(within(question).getAllByRole("listitem").map((line) => line.textContent)).toEqual([
      "Wed 28 Oct 2026 by bank transfer, written down by Ben Ross",
      "Mon 5 Oct 2026 by bank transfer, with the same reference (FT 0099), written down by Ben Ross",
    ]);
    expect(question.textContent).toContain("The same amount is on record already:");
    expect(question.textContent).toContain("2 more like these are asked about next.");
    const yes = (): void => { fireEvent.click(screen.getByRole("button", { name: "Record it anyway" })); };
    yes();
    await waitFor(() => { expect(within(screen.getByTestId("payment-question")).getAllByRole("listitem")).toHaveLength(1); });
    expect(screen.getByTestId("payment-question").textContent).not.toContain("asked about next");
    yes();
    await waitFor(() => { expect(screen.getByTestId("payment-said").textContent).toBe("£625.00 received is on record."); });
    expect(api.record.mock.calls.map((call) => (call[1] as RecordPayment).confirmed)).toEqual([
      undefined, ["same_again:1", "same_again:2"], ["same_again:1", "same_again:2", "same_again:3"],
    ]);
  });

  it("takes a yes to the deposit's own amount as something else for what the money is for, though the page had not known of the deposit", async () => {
    api.deposit.mockResolvedValueOnce(deposit([])).mockResolvedValueOnce(deposit([])).mockResolvedValue(deposit());
    const due = { kind: "deposit_still_due", key: `deposit_still_due:${REQUEST.id}:62500`, depositMinor: 62_500, dueMinor: 62_500, currency: "GBP" };
    api.record.mockRejectedValueOnce(new ApiError(409, "Please look at this once more.", "PAYMENT_CHECK", { checks: [due] })).mockResolvedValue(written({ ...PAID, depositRequestId: null }));
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    fireEvent.change(screen.getByTestId("payment-amount"), { target: { value: "625" } });
    confirm();
    const question = await screen.findByTestId("payment-question");
    expect(question.textContent).toContain("The deposit of £625.00 is still due, and this is exactly that amount. Written down as something else, it leaves the deposit unpaid.");
    // By now the page knows of it, and has ticked nothing.
    await waitFor(() => { expect(panel().getByRole<HTMLInputElement>("radio", { name: "The deposit of £625.00" }).checked).toBe(false); });
    fireEvent.click(within(question).getByRole("button", { name: "Record it anyway" }));
    await waitFor(() => { expect(screen.queryByTestId("payment-form")).toBeNull(); });
    expect(api.record.mock.calls[1]?.[1]).toEqual({ ...USUAL, depositRequestId: null, confirmed: [due.key] });
  });

  it("asks whether money of exactly what the client paid by card is other money, and writes it down once that is said", async () => {
    const card = { kind: "paid_by_card", key: `paid_by_card:${REQUEST.id}:62500`, paidMinor: 62_500, heldMinor: 62_500, paidOn: "2026-10-26", currency: "GBP" };
    api.record.mockRejectedValueOnce(new ApiError(409, "Please look at this once more. Nothing has been recorded yet.", "PAYMENT_CHECK", { checks: [card] })).mockResolvedValue(written());
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    confirm();
    const question = await screen.findByTestId("payment-question");
    expect(question.textContent).toContain("The client paid £625.00 by card on 26 October 2026. Is this other money?");
    fireEvent.click(within(question).getByRole("button", { name: "Record it anyway" }));
    await waitFor(() => { expect(screen.queryByTestId("payment-form")).toBeNull(); });
    expect(api.record.mock.calls[1]?.[1]).toEqual({ ...USUAL, confirmed: [card.key] });
  });

  it("asks the same of a bank payment that is on its way, which has not come yet and may not", async () => {
    const card = { kind: "paid_by_card", key: `paid_by_card:${REQUEST.id}:62500`, paidMinor: 62_500, heldMinor: 62_500, paidOn: "2026-10-26", currency: "GBP", onItsWay: true };
    api.record.mockRejectedValueOnce(new ApiError(409, "Please look at this once more. Nothing has been recorded yet.", "PAYMENT_CHECK", { checks: [card] }));
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    confirm();
    const question = await screen.findByTestId("payment-question");
    expect(question.textContent).toContain("A bank payment of £625.00 from the client has been on its way since 26 October 2026, and can still fail. Is this other money?");
    expect(question.textContent).not.toMatch(/by card|client paid/u);
  });

  it("goes back to the form without sending anything", async () => {
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    api.record.mockRejectedValue(ASKED);
    confirm();
    fireEvent.click(within(await screen.findByTestId("payment-question")).getByRole("button", { name: "Look at it again" }));
    expect(screen.queryByTestId("payment-question")).toBeNull();
    expect(amount()).toBe("625.00");
    expect(api.record).toHaveBeenCalledTimes(1);
  });
});

describe("a payment whose answer is lost", () => {
  const lose = async (): Promise<void> => {
    render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    api.record.mockRejectedValueOnce(LOST);
    confirm();
    await screen.findByTestId("payment-unheard");
  };

  it("claims neither, holds the form as it was sent, and sends the same press again", async () => {
    await lose();
    expect(screen.getByTestId("payment-unheard").textContent).toBe("No answer came back, so this page cannot tell whether it is on record. Send it again: unchanged, it goes once.");
    expect(screen.getByTestId<HTMLInputElement>("payment-amount").readOnly).toBe(true);
    fireEvent.click(panel().getByRole("radio", { name: "Cash" }));
    expect(panel().getByRole<HTMLInputElement>("radio", { name: "Bank transfer" }).checked).toBe(true);
    api.record.mockResolvedValue(written());
    fireEvent.click(screen.getByTestId("payment-again"));
    await waitFor(() => { expect(screen.queryByTestId("payment-form")).toBeNull(); });
    expect(api.record.mock.calls[1]).toEqual(api.record.mock.calls[0]);
  });

  it("sends exactly what went before, though the deposit it was for reads paid by now", async () => {
    api.payments.mockResolvedValueOnce(EMPTY).mockResolvedValueOnce(EMPTY).mockResolvedValue(listed(PAID));
    api.deposit.mockResolvedValueOnce(deposit()).mockResolvedValue(deposit([{ ...REQUEST, state: "paid" }]));
    await lose();
    expect(await panel().findByText("Written down by Ada Fraser, Wed 28 Oct, 12:00.")).toBeTruthy();
    api.record.mockResolvedValue(written());
    fireEvent.click(screen.getByTestId("payment-again"));
    await waitFor(() => { expect(screen.queryByTestId("payment-form")).toBeNull(); });
    expect(api.record.mock.calls[1]).toEqual(api.record.mock.calls[0]);
  });

  it("can be closed, and the list is read again to look in", async () => {
    await lose();
    const reads = api.payments.mock.calls.length;
    fireEvent.click(panel().getByRole("button", { name: "Close it, and look in the list" }));
    expect(screen.queryByTestId("payment-form")).toBeNull();
    await waitFor(() => { expect(api.payments.mock.calls.length).toBe(reads + 1); });
  });

  it("is still there after a look at another proposal, and counts as unsaved until it is settled", async () => {
    await lose();
    expect(proposalsWithWords("u1")).toBe(1);
    cleanup();
    render(<DepositPanel proposal={OTHER} />);
    await screen.findByTestId("record-payment");
    expect(screen.queryByTestId("payment-form")).toBeNull();
    cleanup();
    render(<DepositPanel proposal={PROPOSAL} />);
    expect(await screen.findByTestId("payment-unheard")).toBeTruthy();
    expect(amount()).toBe("625.00");
    expect(proposalsWithWords("u1")).toBe(1);
    api.record.mockResolvedValue(written());
    fireEvent.click(screen.getByTestId("payment-again"));
    await waitFor(() => { expect(proposalsWithWords("u1")).toBe(0); });
  });

  it("tells a booker who has moved on, by the proposal's name", async () => {
    let fail: (error: unknown) => void = () => undefined;
    const view = render(<DepositPanel proposal={PROPOSAL} />);
    await openForm();
    api.record.mockReturnValue(new Promise((_resolve, reject) => { fail = reject; }));
    confirm();
    view.unmount();
    await act(async () => { fail(LOST); await Promise.resolve(); });
    await waitFor(() => { expect(useToastStore.getState().toasts.map((toast) => toast.message)).toEqual([
      "Autumn gala: no answer came back, so nobody can tell from here whether the payment was recorded. The form is kept on the proposal, to send again.",
    ]); });
  });
});

describe("a record that is wrong, and money given back", () => {
  const TAKEN: RecordedPayment = { ...PAID, takenBack: { reason: "entered_twice", note: null, wordsRemoved: false, by: "Ada Fraser", at: "2026-10-28T13:00:00.000Z" } };

  it("is taken back for a reason, stays in the list, and the deposit is due again", async () => {
    api.payments.mockResolvedValue(listed(PAID));
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.click(await panel().findByRole("button", { name: /^Take this record back/u }));
    const form = screen.getByTestId("take-back-form");
    fireEvent.click(within(form).getByTestId("payment-confirm"));
    expect(screen.getByRole("alert").textContent).toBe("Choose why the record is taken back.");
    expect(api.reverse).not.toHaveBeenCalled();
    fireEvent.click(within(form).getByRole("radio", { name: "It was written down twice" }));
    api.reverse.mockResolvedValue(written(TAKEN));
    api.payments.mockResolvedValue(listed(TAKEN));
    fireEvent.click(within(form).getByTestId("payment-confirm"));
    await waitFor(() => { expect(screen.getByTestId("payment-said").textContent).toBe("The record of £625.00 received is taken back. It counts for nothing now."); });
    expect(api.reverse).toHaveBeenCalledExactlyOnceWith(PROPOSAL.id, PAID.id, { reason: "entered_twice", note: "" }, expect.any(String) as string);
    expect(panel().getByText("Taken back by Ada Fraser, Wed 28 Oct, 13:00. It was written down twice.")).toBeTruthy();
    expect(screen.getByTestId("deposit-state").textContent).toBe("Waiting for the client. They have not opened the payment page.");
    expect(panel().queryByRole("button", { name: /^Take this record back/u })).toBeNull();
  });

  it("says so when a colleague took the same record back first", async () => {
    api.payments.mockResolvedValueOnce(listed(PAID)).mockResolvedValue(listed({ ...TAKEN, takenBack: TAKEN.takenBack === null ? null : { ...TAKEN.takenBack, by: "Ben Ross" } }));
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.click(await panel().findByRole("button", { name: /^Take this record back/u }));
    expect(await panel().findByText("This record is taken back now, so there is nothing more to do here.")).toBeTruthy();
    expect(panel().getByText(/^Taken back by Ben Ross/u)).toBeTruthy();
    fireEvent.click(panel().getByRole("button", { name: "Close" }));
    expect(await screen.findByTestId("record-payment")).toBeTruthy();
  });

  it("writes down money given back from what is held", async () => {
    api.payments.mockResolvedValue(listed(PAID));
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("record-given-back"));
    expect(screen.getByTestId("payment-confirm").textContent).toBe("Record £625.00 given back");
    api.record.mockResolvedValue(written({ ...PAID, id: "2a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", direction: "given_back" }));
    confirm();
    await waitFor(() => { expect(api.record).toHaveBeenCalledTimes(1); });
    expect(api.record.mock.calls[0]?.[1]).toEqual({ ...USUAL, direction: "given_back" });
  });
});

describe("money given back, with the payment that it was of", () => {
  const TRANSFER: ReturnablePayment = { kind: "recorded", id: PAID.id, amountMinor: 30_000, method: "bank_transfer", paidOn: "2026-10-26", leftMinor: 30_000, depositRequestId: null };
  const CARD: ReturnablePayment = { kind: "card", id: "3a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", amountMinor: 62_500, method: "card", paidOn: "2026-10-27", leftMinor: 62_500, depositRequestId: REQUEST.id };
  const BACK: RecordedPayment = { ...PAID, id: "2a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", direction: "given_back", amountMinor: 20_000, depositRequestId: null };
  const BY_TRANSFER: RecordedPayment = { ...PAID, amountMinor: 30_000, paidOn: "2026-10-26", depositRequestId: null };
  const both: ProposalPayments = { ...listed(BY_TRANSFER), returnable: [CARD, TRANSFER] };
  const ticked = (): string[] => panel().getAllByRole<HTMLInputElement>("radio").filter(({ checked }) => checked).map((radio) => radio.parentElement?.textContent?.trim() ?? "");

  it("asks which payment it was, picks none of several, and sends the one that is chosen", async () => {
    api.payments.mockResolvedValue(both);
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("record-given-back"));
    const which = within(screen.getByRole("group", { name: "Which payment it was" }));
    expect(which.getAllByRole("radio").map((radio) => radio.parentElement?.textContent?.trim())).toEqual([
      "£625.00 by card on the client's link on Tue 27 Oct 2026", "£300.00 by bank transfer on Mon 26 Oct 2026",
    ]);
    expect(ticked()).toEqual(["Bank transfer"]);
    confirm();
    expect(screen.getByRole("alert").textContent).toBe("Say which payment it was.");
    expect(api.record).not.toHaveBeenCalled();
    fireEvent.click(which.getByRole("radio", { name: /by card/u }));
    expect(amount()).toBe("625.00");
    api.record.mockResolvedValue(written({ ...BACK, returnOf: CARD }));
    confirm();
    await waitFor(() => { expect(api.record).toHaveBeenCalledTimes(1); });
    expect(api.record.mock.calls[0]?.[1]).toEqual({ ...USUAL, direction: "given_back", returnOf: { kind: "card", id: CARD.id } });
  });

  it("leads from the end of the list to writing down a payment that is not in it, and says what comes after", async () => {
    api.payments.mockResolvedValue(both);
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("record-given-back"));
    confirm();
    expect(screen.getByRole("alert").textContent).toBe("Say which payment it was.");
    fireEvent.click(within(screen.getByRole("group", { name: "Which payment it was" })).getByRole("button", { name: "It is not here: write it down first" }));
    expect(screen.getByTestId("payment-said").textContent).toBe("Write that payment down first, and then the money given back. Of that, nothing is recorded yet.");
    expect(document.activeElement?.textContent).toBe("Record a payment");
    expect(screen.queryByRole("group", { name: "Which payment it was" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(api.record).not.toHaveBeenCalled();
  });

  it("offers no way out of a press that is on its way", async () => {
    api.payments.mockResolvedValue({ ...EMPTY, returnable: [CARD] });
    api.record.mockReturnValue(new Promise(() => undefined));
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("record-given-back"));
    expect(panel().getByRole("button", { name: /^It is not here/u })).toBeTruthy();
    confirm();
    await waitFor(() => { expect(api.record).toHaveBeenCalledTimes(1); });
    expect(panel().queryByRole("button", { name: /^It is not here/u })).toBeNull();
  });

  it("has the only payment there is picked already, also one by card alone, and shows which it is", async () => {
    api.payments.mockResolvedValue({ ...EMPTY, returnable: [CARD] });
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("record-given-back"));
    expect(ticked()).toEqual(["£625.00 by card on the client's link on Tue 27 Oct 2026", "Bank transfer"]);
    expect(screen.getByTestId("payment-confirm").textContent).toBe("Record £625.00 given back");
  });

  it("offers none to give back where nothing is left of any", async () => {
    api.payments.mockResolvedValue({ ...listed(BY_TRANSFER), returnable: [] });
    render(<DepositPanel proposal={PROPOSAL} />);
    await screen.findByTestId("record-payment");
    expect(screen.queryByTestId("record-given-back")).toBeNull();
  });

  it("records as much as is left of the first, says so beforehand, and opens again for the rest with the keyboard in it", async () => {
    api.payments.mockResolvedValue(both);
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("record-given-back"));
    fireEvent.click(panel().getByRole("radio", { name: /£300.00 by bank transfer/u }));
    fireEvent.change(screen.getByTestId("payment-amount"), { target: { value: "500" } });
    expect(panel().getByText("Only £300.00 is left of that payment. That much is recorded of it first, and the form then opens again for the other £200.00.")).toBeTruthy();
    expect(screen.getByTestId("payment-confirm").textContent).toBe("Record £300.00 given back");
    const made = { ...BACK, amountMinor: 30_000, returnOf: TRANSFER };
    const after = { ...listed(BY_TRANSFER, made), returnable: [CARD] };
    api.record.mockResolvedValue({ ...written(made), payments: after });
    api.payments.mockResolvedValue(after);
    screen.getByTestId("payment-confirm").focus();
    confirm();
    await waitFor(() => { expect(amount()).toBe("200.00"); });
    expect(screen.getByTestId("payment-said").textContent).toBe("£300.00 given back is on record, of the £300.00 by bank transfer on Mon 26 Oct 2026. The other £200.00 is still to be recorded.");
    expect(ticked()).toEqual(["£625.00 by card on the client's link on Tue 27 Oct 2026", "Bank transfer"]);
    expect(document.activeElement?.textContent).toBe("Record money given back");
    api.record.mockResolvedValue(written({ ...BACK, returnOf: CARD }));
    confirm();
    await waitFor(() => { expect(api.record).toHaveBeenCalledTimes(2); });
    expect(api.record.mock.calls.map(([, body]: readonly unknown[]) => body)).toEqual([
      { ...USUAL, direction: "given_back", amountMinor: 30_000, depositRequestId: null, returnOf: { kind: "recorded", id: PAID.id } },
      { ...USUAL, direction: "given_back", amountMinor: 20_000, returnOf: { kind: "card", id: CARD.id }, confirmed: [`same_again:${made.id}`] },
    ]);
  });

  it("asks nothing where two halves went back in one transfer: it takes one after the other, each a record of that day", async () => {
    const half: RecordedPayment = { ...BY_TRANSFER, id: "4a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", method: "cash" };
    const HALF: ReturnablePayment = { ...TRANSFER, id: half.id, method: "cash" };
    api.payments.mockResolvedValue({ ...listed(BY_TRANSFER, half), returnable: [TRANSFER, HALF] });
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("record-given-back"));
    expect(ticked()).toEqual(["Bank transfer"]);
    fireEvent.change(screen.getByTestId("payment-amount"), { target: { value: "600" } });
    expect(ticked()).toEqual(["£300.00 by bank transfer on Mon 26 Oct 2026", "Bank transfer"]);
    expect(panel().getByText("Only £300.00 is left of that payment. That much is recorded of it first, and the form then opens again for the other £300.00.")).toBeTruthy();
    const made = { ...BACK, amountMinor: 30_000, returnOf: TRANSFER };
    const after = { ...listed(BY_TRANSFER, half, made), returnable: [HALF] };
    api.record.mockResolvedValue({ ...written(made), payments: after });
    api.payments.mockResolvedValue(after);
    confirm();
    await waitFor(() => { expect(amount()).toBe("300.00"); });
    expect(screen.queryByRole("alert")).toBeNull();
    confirm();
    await waitFor(() => { expect(api.record).toHaveBeenCalledTimes(2); });
    const sent = { ...USUAL, direction: "given_back", amountMinor: 30_000, depositRequestId: null };
    expect(api.record.mock.calls.map(([, body]: readonly unknown[]) => body)).toEqual([
      { ...sent, returnOf: { kind: "recorded", id: PAID.id } },
      { ...sent, returnOf: { kind: "recorded", id: half.id }, confirmed: [`same_again:${made.id}`] },
    ]);
  });

  it("stands in the list with its payment, where the card payment is the client's own too", async () => {
    api.payments.mockResolvedValue({ ...EMPTY, returnable: [], cardReturns: [{ ...BACK, returnOf: CARD }] });
    render(<DepositPanel proposal={PROPOSAL} />);
    expect(await panel().findByText("£200.00 given back by bank transfer on Wed 28 Oct 2026")).toBeTruthy();
    expect(panel().getByText("Of the £625.00 by card on the client's link on Tue 27 Oct 2026.")).toBeTruthy();
    expect(screen.queryByTestId("payments-held")).toBeNull();
    api.reverse.mockResolvedValue(written(BACK));
    fireEvent.click(panel().getByRole("button", { name: /^Take this record back/u }));
    expect(screen.getByTestId("take-back-form")).toBeTruthy();
  });

  describe("of a record that does not say", () => {
    const unsaid: ProposalPayments = { ...listed(BY_TRANSFER, { ...BACK, couldBe: [TRANSFER, { ...TRANSFER, id: "4a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", method: "cash" }] }), returnable: [TRANSFER] };
    const openWhich = async (): Promise<void> => {
      fireEvent.click(await panel().findByRole("button", { name: "Say which payment it was: £200.00 given back by bank transfer on Wed 28 Oct 2026" }));
    };

    it("asks it there, guesses nothing, and shows what the answer makes of it at once", async () => {
      api.payments.mockResolvedValue(unsaid);
      render(<DepositPanel proposal={PROPOSAL} />);
      expect(await panel().findByText("It is not said which payment this was.")).toBeTruthy();
      await openWhich();
      const form = within(screen.getByTestId("which-form"));
      expect(form.getAllByRole<HTMLInputElement>("radio").some(({ checked }) => checked)).toBe(false);
      fireEvent.click(form.getByTestId("payment-confirm"));
      expect(screen.getByRole("alert").textContent).toBe("Say which payment it was.");
      fireEvent.click(form.getByRole("radio", { name: "£300.00 by bank transfer on Mon 26 Oct 2026" }));
      const old: RecordedPayment = { ...BACK, takenBack: { reason: "other", note: "Written again, with the payment that it was.", wordsRemoved: false, by: "Ada Fraser", at: "2026-10-28T13:00:00.000Z" } };
      const made: RecordedPayment = { ...BACK, id: "7a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", returnOf: TRANSFER };
      const after = { ...listed(BY_TRANSFER, old, made), returnable: [{ ...TRANSFER, leftMinor: 10_000 }] };
      api.which.mockResolvedValue({ ...written(made), payments: after });
      // Neither can be read again: the press's own answer shows all of it.
      api.payments.mockRejectedValue(LOST);
      fireEvent.click(form.getByTestId("payment-confirm"));
      await waitFor(() => { expect(screen.getByTestId("payment-said").textContent).toBe("£200.00 given back is on record, of the £300.00 by bank transfer on Mon 26 Oct 2026."); });
      expect(api.which).toHaveBeenCalledExactlyOnceWith(PROPOSAL.id, BACK.id, { returnOf: { kind: "recorded", id: PAID.id } }, expect.any(String) as string);
      expect(panel().getByText("Of the £300.00 by bank transfer on Mon 26 Oct 2026.")).toBeTruthy();
      expect(panel().getByText("Taken back by Ada Fraser, Wed 28 Oct, 13:00. Written again, with the payment that it was.")).toBeTruthy();
      expect(panel().queryByText("It is not said which payment this was.")).toBeNull();
    });

    it.each([
      ["when a colleague said it first", { returnOf: TRANSFER }, "It is on record now which payment this was, so there is nothing more to do here."],
      ["when so much is left of none of them any more", { couldBe: [] }, "It is more than is left of any one payment now, so it cannot be said here."],
    ])("says so %s", async (_when, now, words) => {
      api.payments.mockResolvedValueOnce(unsaid).mockResolvedValue({ ...listed(BY_TRANSFER, { ...BACK, ...now }), returnable: [] });
      render(<DepositPanel proposal={PROPOSAL} />);
      await openWhich();
      expect(await panel().findByText(words)).toBeTruthy();
      fireEvent.click(panel().getByRole("button", { name: "Close" }));
      expect(await screen.findByTestId("record-payment")).toBeTruthy();
    });

    it.each([
      ["not for the deposit", null], ["for the same deposit", REQUEST.id],
    ])("leads to writing the payment down where it is none of those, and says that it is offered only if it is %s", async (place, depositRequestId) => {
      api.payments.mockResolvedValue({ ...unsaid, payments: unsaid.payments.map((one) => ({ ...one, depositRequestId })) });
      render(<DepositPanel proposal={PROPOSAL} />);
      await openWhich();
      fireEvent.click(within(screen.getByTestId("which-form")).getByRole("button", { name: "It is not here: write it down first" }));
      expect(screen.getByTestId("payment-said").textContent).toBe(`Write that payment down first, and then say that the money given back was of it. It is offered there only if it is written down as ${place}.`);
      expect(screen.queryByTestId("which-form")).toBeNull();
      expect(document.activeElement?.textContent).toBe("Record a payment");
      expect(api.which).not.toHaveBeenCalled();
    });

    it("says which it was where no payment can be written down any more, and leads to no form for one", async () => {
      api.payments.mockResolvedValue({ ...unsaid, open: false });
      render(<DepositPanel proposal={PROPOSAL} />);
      await openWhich();
      const form = within(screen.getByTestId("which-form"));
      expect(form.getAllByRole("radio")).toHaveLength(2);
      expect(form.queryByRole("button", { name: /^It is not here/u })).toBeNull();
    });

    it("says what to do where it was more than is left of any one of them", async () => {
      api.payments.mockResolvedValue({ ...listed(BY_TRANSFER, { ...BACK, couldBe: [] }), returnable: [] });
      render(<DepositPanel proposal={PROPOSAL} />);
      expect(await panel().findByText("It is not said which payment this was, and it is more than is left of any one. Take this record back, and write down what went back of each.")).toBeTruthy();
      expect(panel().queryByRole("button", { name: /^Say which/u })).toBeNull();
      expect(panel().getByRole("button", { name: /^Take this record back: £200.00 given back/u })).toBeTruthy();
    });
  });
});

describe("what stands when a part cannot be read", () => {
  it("shows the deposit without the payments, and offers to read them again", async () => {
    api.payments.mockRejectedValueOnce(LOST).mockResolvedValue(listed(PAID));
    render(<DepositPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("deposit-asked")).textContent).toContain("£625.00");
    expect(await panel().findByText("The payments the venue wrote down could not be read.")).toBeTruthy();
    expect(screen.queryByTestId("record-payment")).toBeNull();
    fireEvent.click(panel().getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("payments-held")).toBeTruthy();
  });

  it("shows the payments without the deposit, and offers no form while nobody can say what one would be for", async () => {
    api.deposit.mockRejectedValue(LOST);
    api.payments.mockResolvedValue(listed(PAID));
    render(<DepositPanel proposal={PROPOSAL} />);
    expect(await panel().findByText("£625.00 received by bank transfer on Wed 28 Oct 2026")).toBeTruthy();
    expect(screen.queryByTestId("record-payment")).toBeNull();
    expect(panel().getByText("One can be written down once the deposit above has been read.")).toBeTruthy();
  });

  it("offers it where deposits by card are not set up, and not where the proposal takes none", async () => {
    api.deposit.mockResolvedValue({ availability: "off", requests: [] });
    render(<DepositPanel proposal={PROPOSAL} />);
    expect(await screen.findByTestId("record-payment")).toBeTruthy();
    cleanup();
    api.payments.mockResolvedValue({ ...EMPTY, open: false });
    render(<DepositPanel proposal={PROPOSAL} />);
    expect(await screen.findByTestId("payments-held")).toBeTruthy();
    expect(screen.queryByTestId("record-payment")).toBeNull();
  });
});
