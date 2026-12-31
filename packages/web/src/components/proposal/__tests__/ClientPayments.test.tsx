import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ClientDepositView, ClientPayment, ClientPayments, DepositPaymentView, DepositRequestView } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { depositStandingWords } from "../ClientDeposit.js";
import { ClientMoney, clientPaymentLine } from "../ClientPayments.js";

const api = vi.hoisted(() => ({ deposit: vi.fn(), checkout: vi.fn(), payments: vi.fn() }));
vi.mock("../../../api/deposits.js", () => ({ getShareDeposit: api.deposit, startShareDepositCheckout: api.checkout }));
vi.mock("../../../api/payments.js", () => ({ getSharePayments: api.payments }));

// ---------------------------------------------------------------------------
// What a client reads of money they paid the venue itself: each payment, one
// the venue corrected, and what it makes of the deposit they are asked for.
// ---------------------------------------------------------------------------

const TOKEN = "a".repeat(43);
const REQUEST: DepositRequestView = {
  id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "requested", basis: "percent", percentBasisPoints: 2_500, amountMinor: 62_500, currency: "GBP",
  quoteTotalMinor: 250_000, proposalVersion: 2, createdAt: "2026-10-27T10:00:00.000Z", cancelledAt: null, payments: [],
};
const PAID: ClientPayment = {
  direction: "received", amountMinor: 62_500, currency: "GBP", method: "bank_transfer", paidOn: "2026-10-27", depositRequestId: REQUEST.id, correctedOn: null,
};
const CARD: DepositPaymentView = {
  id: "2a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "paid", amountMinor: 62_500, currency: "GBP", amountReceivedMinor: 62_500,
  amountRefundedMinor: 0, failureMessage: null, createdAt: "2026-10-27T11:00:00.000Z", paidAt: "2026-10-27T11:05:00.000Z", lastEventAt: null,
};
const deposit = (request: DepositRequestView | null, payable = false): ClientDepositView => ({ mode: "test", request, payable });
function records(...payments: readonly ClientPayment[]): ClientPayments {
  const sum = (direction: ClientPayment["direction"]): number => payments
    .filter((payment) => payment.direction === direction && payment.correctedOn === null).reduce((total, { amountMinor }) => total + amountMinor, 0);
  return { currency: "GBP", receivedMinor: sum("received"), givenBackMinor: sum("given_back"), payments: [...payments] };
}
const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  api.deposit.mockResolvedValue(deposit(null));
  api.payments.mockResolvedValue(records());
});
afterEach(() => { cleanup(); });

describe("what the deposit says of money the venue wrote down", () => {
  it("is paid by the venue's record, and by Stripe's word when it was paid there", () => {
    expect(depositStandingWords({ ...REQUEST, state: "paid" }, records(PAID))).toEqual({ words: "£625.00 paid. The venue has it on record.", payable: false });
    expect(depositStandingWords({ ...REQUEST, state: "paid", payments: [CARD] }, records(PAID)).words).toBe("£625.00 paid on 27 October 2026.");
    expect(depositStandingWords({ ...REQUEST, state: "paid" }, null).words).toBe("£625.00 paid. The venue has it on record.");
  });

  it("says why the rest cannot be paid here while part of it is on record", () => {
    expect(depositStandingWords(REQUEST, records({ ...PAID, amountMinor: 20_000 }))).toEqual({
      words: "The venue has £200.00 of this deposit on record, so the £425.00 still to pay cannot be paid on this page. Please ask the venue team how to pay it.", payable: false,
    });
  });

  it("says that the card payment was refunded, and what is still to pay, while the venue holds a part itself", () => {
    const given = { ...REQUEST, payments: [{ ...CARD, state: "refunded" as const, amountRefundedMinor: 62_500 }] };
    expect(depositStandingWords(given, records({ ...PAID, amountMinor: 20_000 }))).toEqual({
      words: "Your card payment of £625.00 has been refunded. The venue has £200.00 of this deposit on record, so the £425.00 still to pay cannot be paid on this page. Please ask the venue team how to pay it.", payable: false,
    });
    expect(depositStandingWords(given, null)).toEqual({ words: "Your card payment of £625.00 has been refunded. Please ask the venue team what is still to pay.", payable: false });
  });

  it("counts neither other money nor a corrected record towards it", () => {
    expect(depositStandingWords(REQUEST, records({ ...PAID, depositRequestId: null }, { ...PAID, correctedOn: "2026-10-28" }))).toEqual({ words: null, payable: true });
  });

  it("says what was given back, and never nought of it", () => {
    const back: ClientPayment = { ...PAID, direction: "given_back", amountMinor: 10_000 };
    expect(depositStandingWords({ ...REQUEST, state: "partially_refunded" }, records(PAID, back)).words).toBe("£625.00 paid. £100.00 of it has been given back.");
    expect(depositStandingWords({ ...REQUEST, state: "partially_refunded" }, null).words).toBe("£625.00 paid. Part of it has been given back.");
    expect(depositStandingWords({ ...REQUEST, state: "refunded" }, records(PAID)).words).toBe("Your £625.00 deposit has been given back.");
  });
});

describe("the payments a client is shown", () => {
  it("says how much, how and when, and what they come to", async () => {
    api.payments.mockResolvedValue(records({ ...PAID, direction: "given_back", amountMinor: 10_000, method: "cheque", paidOn: "2026-11-02" }, PAID));
    render(<ClientMoney token={TOKEN} returned={null} />);
    const list = within(await screen.findByTestId("client-payments"));
    expect(list.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "£100.00 given back to you by cheque on 2 November 2026", "£625.00 received by bank transfer on 27 October 2026",
    ]);
    expect(list.getByText("In all, the venue has £525.00 from you by these records.")).toBeTruthy();
  });

  it("keeps a corrected line and says that it no longer counts", async () => {
    api.payments.mockResolvedValue(records({ ...PAID, correctedOn: "2026-10-28" }));
    render(<ClientMoney token={TOKEN} returned={null} />);
    expect(await screen.findByText("The venue corrected this on 28 October 2026: it no longer counts.")).toBeTruthy();
  });

  it("leaves out a way it does not know", () => {
    const unheardOf: string = "barter";
    expect(clientPaymentLine({ ...PAID, method: unheardOf as ClientPayment["method"] })).toBe("£625.00 received on 27 October 2026");
  });

  it("says nothing where there is none, or where the link has no such list", async () => {
    for (const answer of [records(), null]) {
      api.payments.mockResolvedValue(answer);
      render(<ClientMoney token={TOKEN} returned={null} />);
      await waitFor(() => { expect(screen.queryByText("Checking for a deposit…")).toBeNull(); });
      expect(screen.queryByTestId("client-payments")).toBeNull();
      cleanup();
    }
  });

  it("shows the deposit when the payments cannot be read, and answers a second try even with none", async () => {
    api.deposit.mockResolvedValue(deposit(REQUEST, true));
    api.payments.mockRejectedValueOnce(LOST).mockResolvedValue(records());
    render(<ClientMoney token={TOKEN} returned={null} />);
    expect(await screen.findByTestId("pay-deposit")).toBeTruthy();
    expect(await screen.findByText("Whether the venue has payments from you on record could not be read just now.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No payment from you is on record here.")).toBeTruthy();
    expect(document.activeElement?.textContent).toBe("Payments the venue has on record");
  });

  it("shows the payments when the deposit cannot be read", async () => {
    api.deposit.mockRejectedValue(LOST);
    api.payments.mockResolvedValue(records(PAID));
    render(<ClientMoney token={TOKEN} returned={null} />);
    expect(await screen.findByText("£625.00 received by bank transfer on 27 October 2026")).toBeTruthy();
    expect(await screen.findByText("The deposit could not be loaded.")).toBeTruthy();
  });

  it("reads both again when Pay is refused since the venue wrote a payment down meanwhile", async () => {
    api.deposit.mockResolvedValueOnce(deposit(REQUEST, true)).mockResolvedValue(deposit({ ...REQUEST, state: "paid" }));
    api.payments.mockResolvedValueOnce(records()).mockResolvedValue(records(PAID));
    api.checkout.mockRejectedValue(new ApiError(409, "The venue has recorded a payment towards this deposit, so it cannot be paid here. Reload the page to see it.", "DEPOSIT_RECORDED"));
    render(<ClientMoney token={TOKEN} returned={null} />);
    fireEvent.click(await screen.findByTestId("pay-deposit"));
    expect(await screen.findByText(/^The venue wrote down a payment towards this deposit while the page was open/u)).toBeTruthy();
    expect(screen.getByTestId("deposit-standing").textContent).toBe("£625.00 paid. The venue has it on record.");
    expect(await screen.findByText("£625.00 received by bank transfer on 27 October 2026")).toBeTruthy();
    expect(screen.queryByTestId("pay-deposit")).toBeNull();
  });
});
