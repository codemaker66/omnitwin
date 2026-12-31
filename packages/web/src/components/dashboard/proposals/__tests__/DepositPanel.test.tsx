import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ClientLetter, DepositPaymentView, DepositRequestView, LetterClient, SentEmail, StaffDepositView } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import type { DepositAndLetters } from "../../../../api/deposits.js";
import { DeskProposalSchema, type DeskProposal } from "../../../../api/proposals.js";
import { DepositPanel } from "../DepositPanel.js";

const { mockGet, mockRequest, mockCancel, mockPayments } = vi.hoisted(() => ({ mockGet: vi.fn(), mockRequest: vi.fn(), mockCancel: vi.fn(), mockPayments: vi.fn() }));
// What the venue took itself has its own cases in RecordedPayments.test.tsx: nothing here.
vi.mock("../../../../api/payments.js", () => ({ getProposalPayments: mockPayments, recordProposalPayment: vi.fn(), reverseProposalPayment: vi.fn() }));
vi.mock("../../../../api/deposits.js", () => ({
  getProposalDeposit: mockGet,
  requestProposalDeposit: mockRequest,
  cancelProposalDeposit: mockCancel,
}));

// ---------------------------------------------------------------------------
// The deposit on the Proposals desk (Plan 19 L5): ask for a percentage of the
// accepted quote, seeing what it comes to before asking; hear a refusal in
// the API's words; withdraw an unpaid request; say test mode every time.
// ---------------------------------------------------------------------------

const PROPOSAL: DeskProposal = DeskProposalSchema.parse({
  id: "6e7c3b2a-0b4d-4a61-8f2e-1c9d8e7f6a5b", venueId: "2f1e0d9c-8b7a-4c6d-9e5f-4a3b2c1d0e9f", opportunityId: null, enquiryId: null,
  configurationId: null, title: "Autumn gala", status: "accepted", currentVersion: 1, shareCode: null, sentAt: "2026-10-20T10:00:00.000Z",
  createdBy: null, createdAt: "2026-10-19T10:00:00.000Z", updatedAt: "2026-10-21T10:00:00.000Z", deletedAt: null,
  sentVersion: 1, latestTotalMinor: 250_000, latestCurrency: "GBP",
});

const REQUEST: DepositRequestView = {
  id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "requested", basis: "percent", percentBasisPoints: 2_500, amountMinor: 62_500,
  currency: "GBP", quoteTotalMinor: 250_000, proposalVersion: 1, createdAt: "2026-10-27T10:00:00.000Z", cancelledAt: null, payments: [],
};
const view = (requests: readonly DepositRequestView[], availability: StaffDepositView["availability"] = "test"): StaffDepositView => ({ availability, requests: [...requests] });

beforeEach(() => {
  mockGet.mockReset(); mockRequest.mockReset(); mockCancel.mockReset(); mockPayments.mockReset();
  mockPayments.mockResolvedValue({
    today: "2026-10-28", open: true, acceptedTotalMinor: 250_000, currency: "GBP", receivedMinor: 0, givenBackMinor: 0, heldMinor: 0, payments: [],
  });
});
afterEach(() => { cleanup(); });

describe("the deposit on the desk", () => {
  it("previews the percentage of the accepted quote and asks for exactly that", async () => {
    mockGet.mockResolvedValueOnce(view([])).mockResolvedValue(view([REQUEST]));
    mockRequest.mockResolvedValue(REQUEST);
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.change(await screen.findByTestId("deposit-value"), { target: { value: "25" } });
    expect(screen.getByText("Comes to £625.00 of the £2,500.00 accepted in version 1.")).toBeTruthy();
    const ask = screen.getByTestId("deposit-ask-button");
    expect(ask.textContent).toBe("Ask for £625.00");
    fireEvent.click(ask);
    await waitFor(() => { expect(mockRequest).toHaveBeenCalledWith(PROPOSAL.id, { basis: "percent", percentBasisPoints: 2_500, version: 1 }); });
    expect((await screen.findByTestId("deposit-asked")).textContent).toBe("£625.00, 25% of version 1's £2,500.00");
    expect(screen.getByTestId("deposit-state").textContent).toContain("Waiting for the client");
    expect(screen.getByTestId("deposit-test-mode").textContent).toContain("no real money moves");
  });

  it("will not ask for more than the accepted quote, and says the API's refusal", async () => {
    mockGet.mockResolvedValue(view([]));
    mockRequest.mockRejectedValue(new ApiError(422, "Stripe cannot take a payment this small. The smallest is £0.30.", "DEPOSIT_UNDER_MINIMUM"));
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByRole("radio", { name: /An amount/u }));
    const value = screen.getByTestId("deposit-value");
    fireEvent.change(value, { target: { value: "2600" } });
    expect(screen.getByText("More than the £2,500.00 accepted.")).toBeTruthy();
    expect(screen.getByTestId("deposit-ask-button").hasAttribute("disabled")).toBe(true);
    fireEvent.change(value, { target: { value: "0.10" } });
    fireEvent.click(screen.getByTestId("deposit-ask-button"));
    expect((await screen.findByRole("alert")).textContent).toBe("Stripe cannot take a payment this small. The smallest is £0.30.");
  });

  it("asks for 1,250.50, and marks 42,50 and a percentage it cannot read without asking for either", async () => {
    mockGet.mockResolvedValueOnce(view([])).mockResolvedValue(view([REQUEST]));
    mockRequest.mockResolvedValue(REQUEST);
    render(<DepositPanel proposal={PROPOSAL} />);
    const value = await screen.findByTestId("deposit-value");
    const said = (): string | null => document.getElementById(value.getAttribute("aria-describedby") ?? "")?.textContent ?? null;
    fireEvent.change(value, { target: { value: "a quarter" } });
    expect(value.getAttribute("aria-invalid")).toBe("false");
    fireEvent.blur(value);
    expect(value.getAttribute("aria-invalid")).toBe("true");
    expect(said()).toBe("Enter a percentage of the quote, like 25 or 12.5.");

    fireEvent.click(screen.getByRole("radio", { name: /An amount/u }));
    fireEvent.change(value, { target: { value: "42,50" } });
    // Enter sends a form whose button waits: the press is answered beside the field.
    fireEvent.submit(screen.getByTestId("deposit-ask"));
    expect(value.getAttribute("aria-invalid")).toBe("true");
    expect(said()).toBe("Enter the deposit in pounds, like 500 or 1,250.50. A comma is for thousands, as in 2,800. The pence come after a point, as in 42.50.");
    expect(mockRequest).not.toHaveBeenCalled();

    fireEvent.change(value, { target: { value: "1,250.50" } });
    expect(value.getAttribute("aria-invalid")).toBe("false");
    fireEvent.click(screen.getByTestId("deposit-ask-button"));
    await waitFor(() => { expect(mockRequest).toHaveBeenCalledWith(PROPOSAL.id, { basis: "amount", amountMinor: 125_050, version: 1 }); });
  });

  it("withdraws an unpaid request, and offers no withdrawal once paid", async () => {
    mockGet.mockResolvedValueOnce(view([REQUEST])).mockResolvedValue(view([{ ...REQUEST, state: "cancelled", cancelledAt: "2026-10-27T12:00:00.000Z" }]));
    mockCancel.mockResolvedValue({ ...REQUEST, state: "cancelled" });
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("deposit-withdraw"));
    await waitFor(() => { expect(mockCancel).toHaveBeenCalledWith(PROPOSAL.id, REQUEST.id); });
    expect(await screen.findByTestId("deposit-ask")).toBeTruthy();
    expect(screen.getByText("Earlier requests (1)")).toBeTruthy();
    cleanup();
    mockGet.mockReset();
    mockGet.mockResolvedValue(view([{ ...REQUEST, state: "paid", payments: [{
      id: "2a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "paid", amountMinor: 62_500, currency: "GBP", amountReceivedMinor: 62_500,
      amountRefundedMinor: 0, failureMessage: null, createdAt: "2026-10-27T11:00:00.000Z", paidAt: "2026-10-27T11:05:00.000Z", lastEventAt: null,
    }] }]));
    render(<DepositPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("deposit-state")).textContent).toMatch(/^Paid/u);
    expect(screen.queryByTestId("deposit-withdraw")).toBeNull();
  });

  it("says when deposits are not set up for the venue", async () => {
    mockGet.mockResolvedValue(view([], "off"));
    render(<DepositPanel proposal={PROPOSAL} />);
    expect(await screen.findByText(/Deposits are not set up for this venue/u)).toBeTruthy();
    expect(screen.queryByTestId("deposit-ask")).toBeNull();
  });
});

describe("what a press on the deposit leaves said", () => {
  const PAGE: DepositPaymentView = {
    id: "2a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "open", amountMinor: 62_500, currency: "GBP", amountReceivedMinor: null,
    amountRefundedMinor: 0, failureMessage: null, createdAt: new Date(Date.now() - 5 * 60_000).toISOString(), paidAt: null, lastEventAt: null,
  };
  const OPENED: DepositRequestView = { ...REQUEST, payments: [PAGE] };
  const GONE: DepositRequestView = { ...OPENED, state: "cancelled", cancelledAt: "2026-10-27T12:00:00.000Z" };
  const NOT_CLOSED = "Withdrawn, but Stripe could not be reached to close the payment page the client has open. If they pay on it, the payment is recorded and shown here.";
  const STALE = "The deposit could not be read again just now, so what shows here may be out of date.";
  const alerts = (): readonly (string | null)[] => screen.queryAllByRole("alert").map((alert) => alert.textContent);
  const list = (): HTMLDetailsElement | null => screen.getByText("Earlier requests (1)").closest("details");
  const press = async (): Promise<void> => { fireEvent.click(await screen.findByTestId("deposit-withdraw")); };

  it("keeps saying a payment page may still be open after the request has moved to the earlier ones, until Stripe says", async () => {
    mockGet.mockResolvedValueOnce(view([OPENED])).mockResolvedValueOnce(view([GONE])).mockResolvedValue(view([{ ...GONE, payments: [{ ...PAGE, state: "expired" }] }]));
    mockCancel.mockRejectedValue(new ApiError(502, NOT_CLOSED, "PAYMENT_PROVIDER_UNAVAILABLE"));
    const { rerender } = render(<DepositPanel proposal={PROPOSAL} readKey={0} />);
    await press();
    expect(await screen.findByTestId("deposit-ask")).toBeTruthy();
    expect(alerts()).toEqual([NOT_CLOSED]);
    expect(list()?.open).toBe(true);
    rerender(<DepositPanel proposal={PROPOSAL} readKey={1} />);
    await waitFor(() => { expect(alerts()).toEqual([]); });
    expect(list()?.open).toBe(false);
  });

  it("keeps saying the client paid as it was withdrawn until the payment itself shows, in sight", async () => {
    const paid = "The client paid as this was withdrawn. The payment stays on record and shows here once Stripe confirms it; refund it in Stripe if it should not stand.";
    mockGet.mockResolvedValueOnce(view([OPENED])).mockResolvedValueOnce(view([GONE]))
      .mockResolvedValue(view([{ ...GONE, state: "paid", payments: [{ ...PAGE, state: "paid", amountReceivedMinor: 62_500, paidAt: "2026-10-27T12:00:00.000Z" }] }]));
    mockCancel.mockRejectedValue(new ApiError(409, paid, "DEPOSIT_PAID_AS_WITHDRAWN"));
    const { rerender } = render(<DepositPanel proposal={PROPOSAL} readKey={0} />);
    await press();
    expect(await screen.findByTestId("deposit-ask")).toBeTruthy();
    expect(alerts()).toEqual([paid]);
    rerender(<DepositPanel proposal={PROPOSAL} readKey={1} />);
    await waitFor(() => { expect(alerts()).toEqual([]); });
    expect(list()?.open).toBe(true);
    expect(list()?.textContent).toMatch(/Withdrawn .*\. Paid /u);
  });

  it("says a page may still be open to whoever reads the deposit later, and not where Stripe answered that it was closed", async () => {
    mockGet.mockResolvedValue(view([GONE]));
    render(<DepositPanel proposal={PROPOSAL} />);
    await waitFor(() => { expect(list()?.open).toBe(true); });
    expect(list()?.textContent).toMatch(/Stripe has not yet said that the payment page opened .+ is closed\. It closes by itself within an hour/u);
    cleanup();

    mockGet.mockResolvedValueOnce(view([OPENED])).mockResolvedValue(view([GONE]));
    mockCancel.mockResolvedValue(GONE);
    render(<DepositPanel proposal={PROPOSAL} />);
    await press();
    expect(await screen.findByTestId("deposit-ask")).toBeTruthy();
    expect(list()?.textContent).not.toContain("Stripe has not yet said");
    expect(alerts()).toEqual([]);
  });

  it("says that the card page may still be open beside a deposit the venue wrote down itself, until Stripe says that it is closed", async () => {
    mockPayments.mockResolvedValue({
      today: "2026-10-28", open: true, acceptedTotalMinor: 250_000, currency: "GBP", receivedMinor: 20_000, givenBackMinor: 0, heldMinor: 20_000,
      payments: [{
        id: "1a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", direction: "received", amountMinor: 20_000, currency: "GBP", method: "bank_transfer", paidOn: "2026-10-28",
        depositRequestId: REQUEST.id, reference: null, note: null, wordsRemoved: false, recordedBy: "Ada Fraser", recordedAt: "2026-10-28T12:00:00.000Z", takenBack: null,
      }],
    });
    mockGet.mockResolvedValueOnce(view([OPENED])).mockResolvedValue(view([{ ...OPENED, payments: [{ ...PAGE, state: "expired" }] }]));
    const { rerender } = render(<DepositPanel proposal={PROPOSAL} readKey={0} />);
    expect((await screen.findByTestId("deposit-page-left")).textContent)
      .toMatch(/^Stripe has not yet said that the payment page opened .+ is closed\. .+ If the client pays on it before then, the payment shows here\.$/u);
    expect(screen.getByTestId("deposit-state").textContent).toBe("£200.00 of it is received, by the venue's own record. £425.00 is still due.");
    rerender(<DepositPanel proposal={PROPOSAL} readKey={1} />);
    await waitFor(() => { expect(screen.queryByTestId("deposit-page-left")).toBeNull(); });
    expect(screen.getByTestId("deposit-state").textContent).toContain("the client cannot pay that by card");
  });

  it("shows the request it made, and the one it withdrew, when the deposit cannot be read again after it", async () => {
    mockGet.mockResolvedValueOnce(view([])).mockRejectedValue(new Error("offline"));
    mockRequest.mockResolvedValue(REQUEST);
    mockCancel.mockResolvedValue({ ...REQUEST, state: "cancelled", cancelledAt: "2026-10-27T12:00:00.000Z" });
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.change(await screen.findByTestId("deposit-value"), { target: { value: "25" } });
    fireEvent.click(screen.getByTestId("deposit-ask-button"));
    expect((await screen.findByTestId("deposit-asked")).textContent).toBe("£625.00, 25% of version 1's £2,500.00");
    await waitFor(() => { expect(alerts()).toEqual([STALE]); });
    await press();
    expect(await screen.findByTestId("deposit-ask")).toBeTruthy();
    expect(list()?.textContent).toMatch(/Withdrawn/u);
    // Read at last: nothing is out of date any more.
    mockGet.mockReset();
    mockGet.mockResolvedValue(view([]));
    fireEvent.click(screen.getByRole("button", { name: "Read it again" }));
    await waitFor(() => { expect(alerts()).toEqual([]); });
  });

  it("reads the deposit again for a request nobody answered, and says which it was", async () => {
    const ask = async (): Promise<void> => {
      fireEvent.change(await screen.findByTestId("deposit-value"), { target: { value: "25" } });
      fireEvent.click(screen.getByTestId("deposit-ask-button"));
    };
    mockRequest.mockRejectedValue(new Error("offline"));
    mockGet.mockResolvedValueOnce(view([])).mockResolvedValue(view([REQUEST]));
    render(<DepositPanel proposal={PROPOSAL} />);
    await ask();
    expect(await screen.findByTestId("deposit-asked")).toBeTruthy();
    expect(alerts()).toEqual([]);
    cleanup();

    mockGet.mockReset();
    mockGet.mockResolvedValueOnce(view([])).mockResolvedValue(view([]));
    render(<DepositPanel proposal={PROPOSAL} />);
    await ask();
    await waitFor(() => { expect(alerts()).toEqual(["No answer came back, and no request is on record. Ask again if you still want one: there is never more than one at a time."]); });
    const value = screen.getByTestId("deposit-value");
    expect(value instanceof HTMLInputElement && value.value).toBe("25");
    cleanup();

    mockGet.mockReset();
    mockGet.mockResolvedValueOnce(view([])).mockRejectedValue(new Error("offline"));
    render(<DepositPanel proposal={PROPOSAL} />);
    await ask();
    await waitFor(() => { expect(alerts()).toEqual([STALE, "No answer came back, so this page cannot tell whether the deposit was asked for."]); });
  });

  it("says what Stripe answered of the page of the one before when another is asked for, and reads the deposit again", async () => {
    const unknown = "Stripe could not be reached to close the payment page of the deposit that was withdrawn, so nothing was asked for. Try again in a moment.";
    const paid = "The client has paid, or is paying, the deposit that was withdrawn, so no other was asked for.";
    const PAID: DepositRequestView = { ...GONE, state: "paid", payments: [{ ...PAGE, state: "paid", amountReceivedMinor: 62_500, paidAt: "2026-10-27T12:00:00.000Z" }] };
    mockGet.mockResolvedValueOnce(view([GONE])).mockResolvedValueOnce(view([GONE])).mockResolvedValue(view([PAID]));
    mockRequest.mockRejectedValueOnce(new ApiError(502, unknown, "PAYMENT_PROVIDER_UNAVAILABLE")).mockRejectedValue(new ApiError(409, paid, "DEPOSIT_HELD"));
    render(<DepositPanel proposal={PROPOSAL} />);
    fireEvent.change(await screen.findByTestId("deposit-value"), { target: { value: "25" } });
    fireEvent.click(screen.getByTestId("deposit-ask-button"));
    await waitFor(() => { expect(alerts()).toEqual([unknown]); });
    await waitFor(() => { expect(screen.getByTestId("deposit-ask-button").hasAttribute("disabled")).toBe(false); });
    fireEvent.click(screen.getByTestId("deposit-ask-button"));
    // The payment has been reported meanwhile: it stands in place of the form.
    expect((await screen.findByTestId("deposit-held-on-withdrawn")).textContent)
      .toBe("The client paid by card on a request that was withdrawn, and £625.00 of that is held. Refund it in full in Stripe before asking for another.");
    expect(screen.queryByTestId("deposit-ask")).toBeNull();
    expect(list()?.open).toBe(true);
  });

  it("says that the client's link takes no payment for one on record beside a withdrawn one that is held", async () => {
    const PAID: DepositRequestView = { ...GONE, id: "7c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "paid", payments: [{ ...PAGE, state: "paid", amountReceivedMinor: 62_500, paidAt: "2026-10-27T12:00:00.000Z" }] };
    mockGet.mockResolvedValue(view([REQUEST, PAID]));
    render(<DepositPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("deposit-held-on-withdrawn")).textContent)
      .toBe("The client paid by card on a request that was withdrawn, and £625.00 of that is held. Until it is refunded in full in Stripe, their link takes no payment for the one below.");
    expect(screen.getByTestId("deposit-asked")).toBeTruthy();
  });

  it("reads the deposit again for a withdrawal nobody answered, and says which it was", async () => {
    mockCancel.mockRejectedValue(new ApiError(504, "Gateway timeout", "UPSTREAM"));
    mockGet.mockResolvedValueOnce(view([REQUEST])).mockResolvedValue(view([{ ...REQUEST, state: "cancelled", cancelledAt: "2026-10-27T12:00:00.000Z" }]));
    render(<DepositPanel proposal={PROPOSAL} />);
    await press();
    expect(await screen.findByTestId("deposit-ask")).toBeTruthy();
    expect(alerts()).toEqual([]);
    cleanup();

    mockGet.mockReset();
    mockGet.mockResolvedValue(view([REQUEST]));
    render(<DepositPanel proposal={PROPOSAL} />);
    await press();
    await waitFor(() => { expect(alerts()).toEqual(["No answer came back, and the request still stands. Withdraw it again if you still want to."]); });
    expect(screen.getByTestId("deposit-withdraw").hasAttribute("disabled")).toBe(false);
    cleanup();

    mockGet.mockReset();
    mockGet.mockResolvedValueOnce(view([REQUEST])).mockRejectedValue(new Error("offline"));
    render(<DepositPanel proposal={PROPOSAL} />);
    await press();
    await waitFor(() => { expect(alerts()).toEqual([STALE, "No answer came back, so this page cannot tell whether the request was withdrawn."]); });
  });
});

describe("the email that tells the client", () => {
  const RUTH: LetterClient = { to: "ruth.adair@example.test", name: "Ruth", why: null, testVenue: false };
  const letter = (state: SentEmail["state"], over: Partial<ClientLetter> = {}): ClientLetter => ({
    about: REQUEST.id, to: "ruth.adair@example.test", openedAt: null,
    email: { state, sentAt: state === "sent" ? "2026-10-27T10:00:04.000Z" : null, why: null, canSendAgain: false }, ...over,
  });
  const withLetters = (requests: readonly DepositRequestView[], client: LetterClient, sent: readonly ClientLetter[] = []): DepositAndLetters =>
    ({ ...view(requests), letters: { client, sent: [...sent] } });
  const quarter = async (): Promise<void> => { fireEvent.change(await screen.findByTestId("deposit-value"), { target: { value: "25" } }); };

  it("goes with the press that says whom it emails, and is said to have gone, to whom", async () => {
    mockGet.mockResolvedValueOnce(withLetters([], RUTH)).mockResolvedValue(withLetters([REQUEST], RUTH, [letter("sent")]));
    mockRequest.mockResolvedValue({ ...REQUEST, letter: letter("sent") });
    render(<DepositPanel proposal={PROPOSAL} />);
    await quarter();
    expect(screen.getByTestId("deposit-ask-button").textContent).toBe("Ask for £625.00 and email Ruth");
    expect(screen.getByTestId("deposit-ask-hint").textContent).toBe(
      "The email goes to ruth.adair@example.test. It says how much and what for, and has a link of its own to the proposal. Links the client already has keep working.");
    fireEvent.click(screen.getByTestId("deposit-ask-button"));
    expect((await screen.findByTestId("deposit-letter")).textContent).toMatch(/^Emailed to ruth\.adair@example\.test on Tue 27 Oct[^.]*\.$/u);
    expect(mockRequest.mock.calls).toEqual([[PROPOSAL.id, { basis: "percent", percentBasisPoints: 2_500, version: 1, emailTo: "ruth.adair@example.test" }]]);
    expect(screen.getByText("Withdrawing closes any payment page the client has open. Nothing is emailed to say so. You can then ask again.")).toBeTruthy();
  });

  it("does not go with Ask without an email, which is one press, and that is said", async () => {
    mockGet.mockResolvedValueOnce(withLetters([], RUTH)).mockResolvedValue(withLetters([REQUEST], RUTH));
    mockRequest.mockResolvedValue({ ...REQUEST, letter: null });
    render(<DepositPanel proposal={PROPOSAL} />);
    await quarter();
    fireEvent.click(screen.getByRole("button", { name: "Ask without an email" }));
    expect((await screen.findByTestId("deposit-letter")).textContent).toBe("No email went with it.");
    expect(mockRequest.mock.calls).toEqual([[PROPOSAL.id, { basis: "percent", percentBasisPoints: 2_500, version: 1 }]]);
  });

  it("names the address where no name is on record, and says why where nobody can be emailed", async () => {
    mockGet.mockResolvedValue(withLetters([], { ...RUTH, name: null }));
    render(<DepositPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("deposit-ask-button")).textContent).toBe("Ask for a deposit and email ruth.adair@example.test");
    cleanup();

    const why = "There is no email address for this client, so nothing is emailed. Add one to their deal or their enquiry.";
    mockGet.mockResolvedValue(withLetters([], { ...RUTH, to: null, why }));
    mockRequest.mockResolvedValue({ ...REQUEST, letter: null });
    render(<DepositPanel proposal={PROPOSAL} />);
    await quarter();
    expect(screen.getByTestId("deposit-ask-button").textContent).toBe("Ask for £625.00");
    expect(screen.queryByTestId("deposit-ask-quietly")).toBeNull();
    expect(screen.getByTestId("deposit-ask-hint").textContent).toBe(`The client sees it on their link and pays on Stripe's page. ${why}`);
    fireEvent.click(screen.getByTestId("deposit-ask-button"));
    await waitFor(() => { expect(mockRequest).toHaveBeenCalledWith(PROPOSAL.id, { basis: "percent", percentBasisPoints: 2_500, version: 1 }); });
  });

  it("that did not go, or that nobody can tell of, is said so beside the deposit, which stands", async () => {
    mockGet.mockResolvedValue(withLetters([REQUEST], RUTH, [letter("not_sent")]));
    render(<DepositPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("deposit-letter")).textContent).toBe("The email did not go. Make a link and send it to them yourself.");
    expect(screen.getByTestId("deposit-state").textContent).toContain("Waiting for the client");
    expect(screen.queryByText(/Nothing is emailed to say so/u)).toBeNull();
    cleanup();

    mockGet.mockResolvedValue(withLetters([REQUEST], RUTH, [letter("unknown")]));
    render(<DepositPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("deposit-letter")).textContent)
      .toBe("Nobody can tell whether the email went: the email service did not say. Ask them whether they have it.");
  });

  it("is asked about again while it is on its way", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mockGet.mockResolvedValueOnce(withLetters([REQUEST], RUTH, [letter("going")])).mockResolvedValue(withLetters([REQUEST], RUTH, [letter("sent")]));
      render(<DepositPanel proposal={PROPOSAL} />);
      expect((await screen.findByTestId("deposit-letter")).textContent).toBe("The email to ruth.adair@example.test is on its way.");
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(screen.getByTestId("deposit-letter").textContent).toMatch(/^Emailed to ruth/u);
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(mockGet).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes to nobody where their address has changed: nothing is asked for, and the button names the new one", async () => {
    mockGet.mockResolvedValueOnce(withLetters([], RUTH)).mockResolvedValue(withLetters([], { ...RUTH, name: "Moira", to: "moira@example.test" }));
    mockRequest.mockRejectedValue(new ApiError(409, "The client's address has changed since you opened this, so nothing was asked for. Check whom it goes to, then ask again.", "CLIENT_ADDRESS_CHANGED"));
    render(<DepositPanel proposal={PROPOSAL} />);
    await quarter();
    fireEvent.click(screen.getByTestId("deposit-ask-button"));
    expect((await screen.findByRole("alert")).textContent).toContain("so nothing was asked for");
    await waitFor(() => { expect(screen.getByTestId("deposit-ask-button").textContent).toBe("Ask for £625.00 and email Moira"); });
  });
});

describe("the deposit on a proposal archived from acceptance", () => {
  const ARCHIVED: DeskProposal = { ...PROPOSAL, status: "archived" };
  const PAID_ATTEMPT = {
    id: "2a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "paid" as const, amountMinor: 62_500, currency: "GBP" as const, amountReceivedMinor: 62_500,
    amountRefundedMinor: 0, failureMessage: null, createdAt: "2026-10-27T11:00:00.000Z", paidAt: "2026-10-27T11:05:00.000Z", lastEventAt: null,
  };

  it("shows what is on record, read only: no withdrawal and nothing to ask for", async () => {
    mockGet.mockResolvedValue(view([{ ...REQUEST, state: "paid", payments: [PAID_ATTEMPT] }]));
    render(<DepositPanel proposal={ARCHIVED} readOnly />);
    expect((await screen.findByTestId("deposit-state")).textContent).toMatch(/^Paid/u);
    expect(screen.getByTestId("deposit-asked").textContent).toBe("£625.00, 25% of version 1's £2,500.00");
    expect(screen.queryByTestId("deposit-withdraw")).toBeNull();
    expect(screen.queryByTestId("deposit-ask")).toBeNull();
  });

  it("says a request on record was not paid, offering no withdrawal, and says when none was asked for", async () => {
    mockGet.mockResolvedValue(view([REQUEST]));
    render(<DepositPanel proposal={ARCHIVED} readOnly />);
    expect((await screen.findByTestId("deposit-state")).textContent).toBe("Not paid.");
    expect(screen.queryByTestId("deposit-withdraw")).toBeNull();
    cleanup();

    mockGet.mockResolvedValue(view([], "off"));
    render(<DepositPanel proposal={ARCHIVED} readOnly />);
    expect((await screen.findByTestId("deposit-none")).textContent).toBe("No deposit was asked for.");
    expect(screen.queryByTestId("deposit-ask")).toBeNull();
    expect(screen.queryByText(/Deposits are not set up/u)).toBeNull();
  });

  it("shows a withdrawn request that a payment settled on unfolded, so the payment is in sight", async () => {
    mockGet.mockResolvedValue(view([{ ...REQUEST, state: "paid", cancelledAt: "2026-10-27T11:04:00.000Z", payments: [PAID_ATTEMPT] }]));
    render(<DepositPanel proposal={ARCHIVED} readOnly />);
    const earlier = (await screen.findByText("Earlier requests (1)")).closest("details");
    expect(earlier?.open).toBe(true);
    expect(earlier?.textContent).toMatch(/Paid/u);
  });

  it("reads the deposit again when asked, keeping what is on screen meanwhile", async () => {
    let answer: (value: StaffDepositView) => void = () => undefined;
    mockGet.mockResolvedValueOnce(view([REQUEST])).mockReturnValueOnce(new Promise<StaffDepositView>((resolve) => { answer = resolve; }));
    const { rerender } = render(<DepositPanel proposal={PROPOSAL} readKey={0} />);
    expect((await screen.findByTestId("deposit-state")).textContent).toContain("Waiting for the client");
    rerender(<DepositPanel proposal={PROPOSAL} readKey={1} />);
    await waitFor(() => { expect(mockGet).toHaveBeenCalledTimes(2); });
    expect(screen.getByTestId("deposit-state").textContent).toContain("Waiting for the client");
    answer(view([{ ...REQUEST, state: "paid", payments: [PAID_ATTEMPT] }]));
    await waitFor(() => { expect(screen.getByTestId("deposit-state").textContent).toMatch(/^Paid/u); });
  });
});

describe("what the deposit tells the next step", () => {
  it("tells what is due on it after each read, with the read that was asked for", async () => {
    const told = vi.fn();
    mockGet.mockResolvedValueOnce(view([REQUEST])).mockResolvedValue(view([{ ...REQUEST, state: "cancelled", cancelledAt: "2026-10-27T12:00:00.000Z" }]));
    const { rerender } = render(<DepositPanel proposal={PROPOSAL} readKey={4} onDue={told} />);
    await waitFor(() => { expect(told).toHaveBeenLastCalledWith("unpaid", 4); });
    // Read again under a newer key, and withdrawn meanwhile: nothing is due.
    rerender(<DepositPanel proposal={PROPOSAL} readKey={5} onDue={told} />);
    await waitFor(() => { expect(told).toHaveBeenLastCalledWith(null, 5); });
  });
});
