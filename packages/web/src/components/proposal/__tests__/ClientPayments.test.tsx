import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ClientDepositView, ClientPayment, ClientPayments, DepositPaymentView, DepositRequestView } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { depositStandingWords } from "../ClientDeposit.js";
import { THREE_UNDATED, standing } from "../../../test/agreed-payments.js";
import { ClientMoney, clientPaymentLine, clientTotalWords } from "../ClientPayments.js";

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

describe("money the venue gave back itself of what they paid by card", () => {
  const BACK: ClientPayment = { ...PAID, direction: "given_back", amountMinor: 20_000, paidOn: "2026-10-28" };
  const given = { ...REQUEST, state: "partially_refunded" as const, payments: [{ ...CARD, state: "partially_refunded" as const, amountRefundedMinor: 20_000 }] };

  it("is on their page with the rest, also where the venue wrote nothing else down", async () => {
    api.deposit.mockResolvedValue(deposit(given));
    api.payments.mockResolvedValue({ ...records(), cardReturns: [BACK] });
    render(<ClientMoney token={TOKEN} returned={null} />);
    const section = within(await screen.findByTestId("client-payments"));
    expect(section.getByText("£200.00 given back to you by bank transfer on 28 October 2026")).toBeTruthy();
    expect(await screen.findByText("£625.00 paid. £200.00 of it has been refunded.")).toBeTruthy();
  });

  it("stands among the others by its day, and is in no sum that they could not add up themselves", async () => {
    const [first, last] = [{ ...PAID, paidOn: "2026-10-20" }, { ...PAID, paidOn: "2026-10-30", depositRequestId: null }];
    api.payments.mockResolvedValue({ ...records(last, first), cardReturns: [BACK] });
    render(<ClientMoney token={TOKEN} returned={null} />);
    const section = within(await screen.findByTestId("client-payments"));
    expect(section.getAllByRole("listitem").map((item) => item.textContent)).toEqual([last, BACK, first].map(clientPaymentLine));
    expect(clientTotalWords({ ...records(last, first), cardReturns: [BACK] })).toBeNull();
    expect(clientTotalWords(records(last, first))).toBe("In all, the venue has £1,250.00 from you by these records.");
    const agreed = { ...records(), cardReturns: [BACK], schedule: standing({ heldMinor: 42_500 }) };
    expect(clientTotalWords(agreed)).toBe("In all, the venue has £425.00 from you, by card and by these records.");
  });
});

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

describe("what they agreed to pay", () => {
  const agreed = (told: Parameters<typeof standing>[0], ...payments: readonly ClientPayment[]): ClientPayments => ({ ...records(...payments), schedule: standing(told) });
  const TRANSFER: ClientPayment = { ...PAID, amountMinor: 177_755, paidOn: "2027-04-20", depositRequestId: null };
  const ASKED: DepositRequestView = { ...REQUEST, basis: "amount", percentBasisPoints: null, amountMinor: 322_245, quoteTotalMinor: 1_288_980 };
  const section = async () => within(await screen.findByTestId("client-standing"));
  const next = (): string | null => screen.getByTestId("next-payment").textContent;
  const how = (): string | null | undefined => screen.getByTestId("next-payment").nextElementSibling?.textContent;
  const NOT_A_BOOKING = "Paying does not confirm the booking by itself; the venue team does that.";
  const show = (): void => { render(<ClientMoney token={TOKEN} returned={null} agreed />); };

  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-04-20T10:00:00.000Z") }); });
  afterEach(() => { vi.useRealTimers(); });

  it("comes first, with what has come of each payment and which is next", async () => {
    api.payments.mockResolvedValue(agreed({ heldMinor: 500_000 }, TRANSFER));
    show();
    const view = await section();
    expect(view.getByRole("heading", { level: 2, name: "Your payments" })).toBeTruthy();
    expect(view.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Deposit · £3,222.45 received", "Second payment · £6,444.90 £1,777.55 received, £4,667.35 due since 6 April 2027", "Balance · £3,222.45 due by 22 May 2027",
    ]);
    expect(next()).toBe("Next: £4,667.35, due since 6 April 2027. If you have paid it already, the venue has not written it down yet: please tell them.");
    // The deposit has come, so nothing more is said of the booking.
    expect(how()).toBe("Ask the venue team how to pay.");
    expect(screen.getAllByRole("heading", { level: 2 }).map(({ textContent }) => textContent)).toEqual(["Your payments", "Payments the venue has on record"]);
    // One sum for all of it, the card's money with it. What came which way is not split: one payment can be on record both ways.
    expect(screen.getByText("In all, the venue has £5,000.00 from you, by card and by these records.")).toBeTruthy();
  });

  it("says how to pay: by card where that is asked for, and else as the venue says, which does not confirm the booking", async () => {
    api.payments.mockResolvedValue(agreed({ today: "2027-04-01" }));
    show();
    await section();
    await waitFor(() => { expect(how()).toBe(`Ask the venue team how to pay. ${NOT_A_BOOKING}`); });
    cleanup();
    api.deposit.mockResolvedValue(deposit(ASKED, true));
    show();
    await section();
    await waitFor(() => { expect(how()).toBe("You can pay it by card below."); });
    cleanup();
    api.deposit.mockResolvedValue(deposit({ ...ASKED, amountMinor: 100_000 }, true));
    show();
    await section();
    await waitFor(() => { expect(how()).toBe("You can pay £1,000.00 of it by card below."); });
  });

  it("names all that is due as what is next, and the deposit's card payment as a part of it", async () => {
    api.payments.mockResolvedValue(agreed({ heldMinor: 177_755 }, TRANSFER));
    api.deposit.mockResolvedValue(deposit({ ...ASKED, amountMinor: 144_490 }, true));
    show();
    await section();
    await waitFor(() => { expect(how()).toBe("You can pay £1,444.90 of it by card below."); });
    expect(next()).toBe("Next: £7,889.80, for the two payments that are due. If you have paid any of it already, the venue has not written that down yet: please tell them.");
  });

  it("asks nobody to pay by card more than is left, nor a deposit that has come some other way", async () => {
    api.deposit.mockResolvedValue(deposit(ASKED, true));
    api.payments.mockResolvedValue(agreed({ heldMinor: 100_000, today: "2027-04-01" }, { ...TRANSFER, amountMinor: 100_000 }));
    show();
    await section();
    await waitFor(() => { expect(how()).toBe("The card request below is for £3,222.45. Ask the venue team before you pay more than £2,222.45."); });
    expect(next()).toContain("Next: £2,222.45, due on acceptance");
    cleanup();
    const held = "The card request below is for the deposit, which the venue has on record. Ask the venue team before you pay it.";
    api.payments.mockResolvedValue(agreed({ heldMinor: 322_245 }, { ...TRANSFER, amountMinor: 322_245 }));
    show();
    await section();
    await waitFor(() => { expect(how()).toBe(held); });
    cleanup();
    // Also where nothing is left to pay at all. The button itself stays: the venue asked for this, and can withdraw it.
    api.payments.mockResolvedValue(agreed({ heldMinor: 1_288_980 }, { ...TRANSFER, amountMinor: 1_288_980 }));
    show();
    const view = await section();
    expect(await view.findByText(held)).toBeTruthy();
    expect(screen.queryByTestId("next-payment")).toBeNull();
    expect(screen.getByTestId("pay-deposit")).toBeTruthy();
  });

  it("says that more is there than was agreed, and whom to ask of it", async () => {
    api.payments.mockResolvedValue(agreed({ heldMinor: 1_300_000 }));
    show();
    expect((await section()).getByText("The venue has all of it on record. £110.20 more than was agreed is on record: ask the venue about it.")).toBeTruthy();
  });

  it("agreed before the event had a day is due now, and by what", async () => {
    api.payments.mockResolvedValue(agreed({ schedule: THREE_UNDATED, recordedOn: "2027-04-15", heldMinor: 322_245 }));
    show();
    expect((await section()).getAllByRole("listitem")[1]?.textContent).toBe("Second payment · £6,444.90 due now, 60 days before your event");
    expect(next()).toContain("Next: £6,444.90, due now, 60 days before your event.");
  });

  it("sends nobody to pay again while their bank payment is on its way", async () => {
    api.payments.mockResolvedValue(agreed({ today: "2027-04-01" }));
    api.deposit.mockResolvedValue(deposit({ ...ASKED, state: "processing", payments: [{ ...CARD, state: "processing", amountMinor: 322_245, paidAt: null }] }));
    show();
    await section();
    await waitFor(() => { expect(how()).toBe(`Where your payment stands is said below. ${NOT_A_BOOKING}`); });
    expect(screen.getByTestId("deposit-standing").textContent).toBe("Your bank payment of £3,222.45 is on its way. Bank payments take a few working days to confirm; this page shows it once Stripe has.");
    expect(next()).toBe("Next: £3,222.45, due on acceptance (3 March 2027).");
  });

  it("asks for nothing more where the venue has it all, or the event is off", async () => {
    api.payments.mockResolvedValue(agreed({ heldMinor: 1_288_980 }));
    show();
    expect((await section()).getByText("The venue has all of it on record.")).toBeTruthy();
    expect(screen.queryByTestId("next-payment")).toBeNull();
    cleanup();
    api.payments.mockResolvedValue(agreed({ goingAhead: false, heldMinor: 279_500 }));
    // The request that the venue made while it was on still stands: there is no word of it beside those.
    api.deposit.mockResolvedValue(deposit(ASKED, true));
    show();
    const view = await section();
    await waitFor(() => { expect(screen.queryByText("Checking for a deposit…")).toBeNull(); });
    expect(screen.queryByTestId("client-deposit")).toBeNull();
    expect(view.getByText(/so nothing more is asked for here\. £2,795\.00 from you is on record: ask the venue what becomes of it\.$/u)).toBeTruthy();
    expect(view.queryAllByRole("listitem")).toEqual([]);
    expect(screen.queryByTestId("next-payment")).toBeNull();
  });

  it("keeps the deposit that was paid, or is on its way, once the event is off", async () => {
    api.payments.mockResolvedValue(agreed({ goingAhead: false, heldMinor: 322_245 }));
    api.deposit.mockResolvedValue(deposit({ ...ASKED, state: "paid", payments: [{ ...CARD, amountMinor: 322_245 }] }));
    show();
    expect((await screen.findByTestId("deposit-standing")).textContent).toBe("£3,222.45 paid on 27 October 2026.");
    cleanup();
    api.payments.mockResolvedValue(agreed({ goingAhead: false }));
    api.deposit.mockResolvedValue(deposit({ ...ASKED, state: "processing", payments: [{ ...CARD, state: "processing", amountMinor: 322_245, paidAt: null }] }));
    show();
    expect((await screen.findByTestId("deposit-standing")).textContent).toContain("Your bank payment of £3,222.45 is on its way.");
    cleanup();
    // Just back from the card page: whether it was paid is not known yet.
    api.deposit.mockResolvedValue(deposit({ ...ASKED, payments: [{ ...CARD, state: "open", amountMinor: 322_245, paidAt: null }] }));
    render(<ClientMoney token={TOKEN} returned="returned" agreed />);
    expect(await screen.findByText("Waiting for Stripe to confirm your payment…")).toBeTruthy();
    expect(screen.queryByTestId("pay-deposit")).toBeNull();
  });

  it("answers a press on Pay that came to nothing as the event was called off, and offers no other", async () => {
    const press = async (refusal: ApiError): Promise<void> => {
      cleanup();
      api.payments.mockReset().mockResolvedValueOnce(agreed({})).mockResolvedValue(agreed({ goingAhead: false }));
      api.checkout.mockRejectedValue(refusal);
      show();
      await section();
      fireEvent.click(await screen.findByTestId("pay-deposit"));
      await waitFor(() => { expect(screen.queryByTestId("next-payment")).toBeNull(); });
    };
    api.deposit.mockResolvedValue(deposit(ASKED, true));
    await press(new ApiError(503, "Stripe could not be reached. Nothing was charged.", "PAYMENT_PROVIDER_UNAVAILABLE"));
    expect((await screen.findByRole("alert")).textContent).toBe("Stripe could not be reached. Nothing was charged.");
    expect(screen.queryByTestId("pay-deposit")).toBeNull();
    // Refused because the request had changed, and what stands there now could not be read.
    api.deposit.mockReset().mockResolvedValueOnce(deposit(ASKED, true)).mockRejectedValue(LOST);
    await press(new ApiError(409, "Changed", "DEPOSIT_REQUEST_CHANGED"));
    expect((await screen.findByRole("alert")).textContent).toContain("Nothing was charged when you pressed Pay.");
    expect(screen.queryByTestId("pay-deposit")).toBeNull();
  });

  it("is not known where it could not be read, is read again, and says so where a later read failed", async () => {
    api.payments.mockRejectedValueOnce(LOST).mockResolvedValueOnce(agreed({ heldMinor: 500_000 }, TRANSFER)).mockRejectedValue(LOST);
    api.deposit.mockResolvedValue(deposit(ASKED, true));
    api.checkout.mockRejectedValue(new ApiError(409, "Settling", "DEPOSIT_SETTLING"));
    show();
    expect((await screen.findByRole("alert")).textContent).toBe("What is due, and whether the venue has payments from you on record, could not be read just now.");
    expect(screen.queryByTestId("client-standing")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await section();
    // Pay is refused, so everything is read again, and this read fails.
    fireEvent.click(screen.getByTestId("pay-deposit"));
    expect(await screen.findByText("This may be out of date: it could not be read again just now.")).toBeTruthy();
    expect((await section()).getAllByRole("listitem")).toHaveLength(3);
  });

  describe("on a page left open", () => {
    // 23:58:30 in Glasgow on Monday 5 April 2027: half of the wedding is due the day after.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.parse("2027-04-05T22:58:30.000Z") });
      api.payments.mockResolvedValue(agreed({ heldMinor: 322_245, today: "2027-04-05" }));
    });
    afterEach(() => {
      Reflect.deleteProperty(document, "visibilityState");
      vi.useRealTimers();
    });
    const settle = async (ms = 0): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
    const comesNext = (): string | null | undefined => screen.getByTestId("next-payment").querySelector("strong")?.textContent;
    const sight = (state: "visible" | "hidden"): void => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    };

    it("is read again as the venue's day turns, and never said to be due from the evening before", async () => {
      show();
      await settle();
      expect(comesNext()).toBe("Next: £6,444.90 by 6 April 2027.");
      // The venue wrote their transfer down that evening.
      api.payments.mockResolvedValue(agreed({ heldMinor: 966_735, today: "2027-04-06" }, TRANSFER));
      const [money, card] = [api.payments.mock.calls.length, api.deposit.mock.calls.length];
      await settle(120_000);
      expect(comesNext()).toBe("Next: £3,222.45 by 22 May 2027.");
      expect([api.payments.mock.calls.length, api.deposit.mock.calls.length]).toEqual([money + 1, card + 1]);
    });

    it("is read again once as they come back to it over midnight, not while it is out of sight, and says where that read failed", async () => {
      show();
      await settle();
      sight("hidden");
      const read = api.payments.mock.calls.length;
      await settle(26 * 3_600_000);
      expect(api.payments.mock.calls.length).toBe(read);
      api.payments.mockResolvedValue(agreed({ heldMinor: 500_000, today: "2027-04-07" }, TRANSFER));
      sight("visible");
      await settle();
      expect(api.payments.mock.calls.length).toBe(read + 1);
      expect(comesNext()).toBe("Next: £4,667.35, due since 6 April 2027.");
      // Asleep over another midnight, the page learns of the new day only as it is shown: one read answers both.
      vi.setSystemTime("2027-04-08T10:00:00.000Z");
      sight("visible");
      await settle();
      expect(api.payments.mock.calls.length).toBe(read + 2);
      api.payments.mockRejectedValue(LOST);
      sight("visible");
      await settle();
      expect(comesNext()).toBe("Next: £4,667.35, due since 6 April 2027.");
      expect(screen.getByText("This may be out of date: it could not be read again just now.")).toBeTruthy();
    });

    const answersIn = (ms: number, answer: ClientPayments): Promise<ClientPayments> => new Promise((resolve) => { setTimeout(() => { resolve(answer); }, ms); });
    const line = (): string | null | undefined => screen.getByTestId("client-standing").querySelectorAll("li")[1]?.textContent;
    const OLD = "This may be out of date: it could not be read again just now.";

    it("says until the new reading is there what was true at the last one, also where that comes a minute late", async () => {
      show();
      await settle();
      api.payments.mockImplementation(() => answersIn(60_000, agreed({ heldMinor: 322_245, today: "2027-04-06" })));
      // Midnight comes after a minute and a half: the new reading sets out then.
      await settle(91_000);
      await settle(14_000);
      expect([line(), comesNext(), screen.queryByText(OLD)]).toEqual(["Second payment · £6,444.90 due by 6 April 2027", "Next: £6,444.90 by 6 April 2027.", null]);
      await settle(2_000);
      expect([line(), comesNext()]).toEqual(["Second payment · £6,444.90 due by 6 April 2027", "Next: £6,444.90 by 6 April 2027."]);
      expect(screen.getByText(OLD)).toBeTruthy();
      // What comes after that is taken all the same.
      await settle(50_000);
      expect([line(), comesNext(), screen.queryByText(OLD)]).toEqual(["Second payment · £6,444.90 due today, 6 April 2027", "Next: £6,444.90, due today, 6 April 2027.", null]);
    });

    it("says that it may be out of date where the answer never comes, and lets them try again each time", async () => {
      show();
      await settle();
      api.payments.mockImplementation(() => new Promise(() => undefined));
      await settle(91_000);
      await settle(15_000);
      expect(comesNext()).toBe("Next: £6,444.90 by 6 April 2027.");
      expect(screen.getByText(OLD)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(screen.getByRole("button", { name: "Reading…" })).toBeTruthy();
      await settle(15_000);
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    });

    it("says that it could not be read where the first answer never comes, and takes it when it does", async () => {
      api.payments.mockImplementation(() => answersIn(40_000, agreed({ heldMinor: 322_245, today: "2027-04-05" })));
      show();
      await settle(14_000);
      expect(screen.getByText("Reading what is due…")).toBeTruthy();
      await settle(2_000);
      expect(screen.getByRole("alert").textContent).toBe("What is due, and whether the venue has payments from you on record, could not be read just now.");
      await settle(25_000);
      expect(comesNext()).toBe("Next: £6,444.90 by 6 April 2027.");
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("goes by the day it is at the venue, not in Glasgow: in New York it is still the evening before", async () => {
      // Half past nine in the evening there, half past two in the morning here.
      vi.setSystemTime("2027-04-06T01:30:00.000Z");
      show();
      await settle();
      expect([line(), comesNext()]).toEqual(["Second payment · £6,444.90 due by 6 April 2027", "Next: £6,444.90 by 6 April 2027."]);
      cleanup();
      // A day later there it is due today, and here it would be due since yesterday.
      vi.setSystemTime("2027-04-07T01:30:00.000Z");
      api.payments.mockResolvedValue(agreed({ heldMinor: 322_245, today: "2027-04-06" }));
      show();
      await settle();
      expect([line(), comesNext()]).toEqual(["Second payment · £6,444.90 due today, 6 April 2027", "Next: £6,444.90, due today, 6 April 2027."]);
    });

    it("is left as it was read where no payments were agreed", async () => {
      api.payments.mockResolvedValue(records(PAID));
      render(<ClientMoney token={TOKEN} returned={null} />);
      await settle();
      const read = api.payments.mock.calls.length;
      sight("visible");
      await settle(120_000);
      expect(api.payments.mock.calls.length).toBe(read);
    });
  });

  it("is not spoken of where the API says nothing of any", async () => {
    api.payments.mockResolvedValue(records(PAID));
    show();
    expect(await screen.findByTestId("client-payments")).toBeTruthy();
    expect(screen.queryByTestId("client-standing")).toBeNull();
  });
});
