import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ClientDepositView, DepositPaymentView, DepositRequestView } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { ClientDeposit, depositAskWords, depositStandingWords, earlierDepositWords } from "../ClientDeposit.js";

const { mockGetShareDeposit, mockStartCheckout } = vi.hoisted(() => ({
  mockGetShareDeposit: vi.fn(),
  mockStartCheckout: vi.fn(),
}));
vi.mock("../../../api/deposits.js", () => ({
  getShareDeposit: mockGetShareDeposit,
  startShareDepositCheckout: mockStartCheckout,
}));

// ---------------------------------------------------------------------------
// The client's deposit below their accepted proposal (Plan 19 L5): what is
// asked and from which version, where it stands as Stripe reported it, Pay
// that opens Stripe's page, the test-mode line, and the words when it fails.
// ---------------------------------------------------------------------------

const TOKEN = "a".repeat(43);
const REQUEST: DepositRequestView = {
  id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "requested", basis: "percent", percentBasisPoints: 2_500,
  amountMinor: 62_500, currency: "GBP", quoteTotalMinor: 250_000, proposalVersion: 2,
  createdAt: "2026-10-27T10:00:00.000Z", cancelledAt: null, payments: [],
};
const attempt = (overrides: Partial<DepositPaymentView>): DepositPaymentView => ({
  id: "2a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "open", amountMinor: 62_500, currency: "GBP", amountReceivedMinor: null,
  amountRefundedMinor: 0, failureMessage: null, createdAt: "2026-10-27T11:00:00.000Z", paidAt: null, lastEventAt: null, ...overrides,
});
const view = (request: DepositRequestView | null, payable = true): ClientDepositView => ({ mode: "test", request, payable });

let assign: ReturnType<typeof vi.fn>;
beforeEach(() => {
  mockGetShareDeposit.mockReset();
  mockStartCheckout.mockReset();
  assign = vi.fn();
  // Only Pay leaves the page, through location.assign.
  vi.stubGlobal("location", { assign });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("the words", () => {
  it("say what is asked, from the version the client accepted", () => {
    expect(depositAskWords(REQUEST, { version: 2, byVenue: false, on: null })).toBe("A deposit of £625.00, 25% of the £2,500.00 you accepted in version 2.");
  });

  it("say that the venue recorded the acceptance where it did, and no whose of another version's", () => {
    expect(depositAskWords(REQUEST, { version: 2, byVenue: true, on: null })).toBe("A deposit of £625.00, 25% of the £2,500.00 the venue recorded as accepted in version 2.");
    for (const acceptance of [{ version: 3, byVenue: false, on: null }, { version: 3, byVenue: true, on: null }, null]) {
      expect(depositAskWords(REQUEST, acceptance)).toBe("A deposit of £625.00, 25% of the £2,500.00 quoted in version 2.");
    }
  });

  it("say where it stands and whether the client can pay now", () => {
    expect(depositStandingWords(REQUEST)).toEqual({ words: null, payable: true });
    expect(depositStandingWords({ ...REQUEST, payments: [attempt({ state: "declined", failureMessage: "Your card was declined." })] }))
      .toEqual({ words: "Your last attempt did not go through: Your card was declined. You can try again.", payable: true });
    expect(depositStandingWords({ ...REQUEST, state: "paid", payments: [attempt({ state: "paid", paidAt: "2026-10-27T11:05:00.000Z" })] }))
      .toEqual({ words: "£625.00 paid on 27 October 2026.", payable: false });
    expect(depositStandingWords({ ...REQUEST, state: "refunded" }).payable).toBe(false);
    expect(depositStandingWords({ ...REQUEST, state: "processing" }).payable).toBe(false);
    expect(depositStandingWords({ ...REQUEST, state: "mismatch" }).words).toContain("does not match");
  });
});

describe("the deposit section", () => {
  it("shows nothing when the venue has asked for no deposit", async () => {
    mockGetShareDeposit.mockResolvedValue(view(null));
    const { container } = render(<ClientDeposit token={TOKEN} returned={null} />);
    expect(screen.getByRole("status").textContent).toContain("Checking for a deposit");
    await waitFor(() => { expect(container.innerHTML).toBe(""); });
  });

  it("asks, says it is a test, and sends the client to Stripe's page to pay", async () => {
    mockGetShareDeposit.mockResolvedValue(view(REQUEST));
    mockStartCheckout.mockResolvedValue("https://checkout.stripe.com/c/pay/cs_test_1");
    render(<ClientDeposit token={TOKEN} returned={null} />);
    const pay = await screen.findByTestId("pay-deposit");
    expect(pay.textContent).toContain("Pay £625.00");
    expect(screen.getByTestId("deposit-test-mode").textContent).toContain("Stripe takes no real money");
    expect(screen.getByText(/does not confirm the booking/u)).toBeTruthy();
    fireEvent.click(pay);
    expect(pay.getAttribute("aria-busy")).toBe("true");
    expect(pay.textContent).toContain("Opening Stripe…");
    await waitFor(() => { expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/cs_test_1"); });
    expect(mockStartCheckout).toHaveBeenCalledWith(TOKEN, REQUEST.id);
    // The tab keeps the token for the way back; Stripe is never given it.
    expect(window.sessionStorage.getItem("venviewer.deposit-return.token")).toBe(TOKEN);
  });

  it("lets Pay work again, on the deposit read again, when the browser brings the page back as it left for Stripe", async () => {
    mockGetShareDeposit.mockResolvedValueOnce(view(REQUEST)).mockResolvedValue(view({ ...REQUEST, amountMinor: 40_000 }));
    mockStartCheckout.mockResolvedValue("https://checkout.stripe.com/c/pay/cs_test_1");
    render(<ClientDeposit token={TOKEN} returned={null} />);
    fireEvent.click(await screen.findByTestId("pay-deposit"));
    await waitFor(() => { expect(assign).toHaveBeenCalledTimes(1); });
    // Shown for the first time, a page says so too, and nothing changes.
    act(() => { window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: false })); });
    expect(screen.getByTestId("pay-deposit").hasAttribute("disabled")).toBe(true);
    expect(mockGetShareDeposit).toHaveBeenCalledTimes(1);
    act(() => { window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })); });
    await waitFor(() => { expect(screen.getByTestId("pay-deposit").textContent).toBe("Pay £400.00"); });
    expect(screen.getByTestId("pay-deposit").hasAttribute("disabled")).toBe(false);
  });

  it("says plainly when Stripe cannot be reached, and Pay works again", async () => {
    mockGetShareDeposit.mockResolvedValue(view(REQUEST));
    mockStartCheckout.mockRejectedValue(new ApiError(502, "Stripe could not be reached. Nothing was charged. Please try again in a moment.", "PAYMENT_PROVIDER_UNAVAILABLE"));
    render(<ClientDeposit token={TOKEN} returned={null} />);
    fireEvent.click(await screen.findByTestId("pay-deposit"));
    expect((await screen.findByRole("alert")).textContent).toContain("Nothing was charged");
    expect(screen.getByTestId("pay-deposit").hasAttribute("disabled")).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  // A request the API says has changed is never offered as it was.
  const REPLACED: DepositRequestView = { ...REQUEST, id: "9c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d12", basis: "amount", percentBasisPoints: null, amountMinor: 40_000 };

  it.each([
    ["replaced", new ApiError(409, "changed", "DEPOSIT_REQUEST_CHANGED")],
    ["gone", new ApiError(404, "Not found", "NOT_FOUND")],
  ])("takes away a request that was %s until the deposit can be read again", async (_why, refusal) => {
    mockGetShareDeposit.mockResolvedValueOnce(view(REQUEST)).mockRejectedValueOnce(new ApiError(0, "Network error", "NETWORK_ERROR"))
      .mockRejectedValueOnce(new ApiError(0, "Network error", "NETWORK_ERROR")).mockResolvedValue(view(REPLACED));
    mockStartCheckout.mockRejectedValue(refusal);
    render(<ClientDeposit token={TOKEN} returned={null} />);
    fireEvent.click(await screen.findByTestId("pay-deposit"));
    const words = "This deposit request changed while the page was open, and it could not be read again just now. Check again to see it as it stands. Nothing was charged when you pressed Pay.";
    const alert = await screen.findByText(words);
    await waitFor(() => { expect(document.activeElement).toBe(alert); });
    expect(screen.queryByTestId("pay-deposit")).toBeNull();
    expect(screen.getByTestId("client-deposit").textContent).not.toContain("£625.00");
    // Still out of reach: the same sentence, and still nothing to pay.
    fireEvent.click(screen.getByTestId("deposit-check-again"));
    await waitFor(() => { expect(mockGetShareDeposit).toHaveBeenCalledTimes(3); });
    await waitFor(() => { expect(screen.getByTestId("deposit-check-again").getAttribute("aria-disabled")).toBe("false"); });
    expect(screen.queryByTestId("pay-deposit")).toBeNull();
    // Back online: the request in force, to pay as it now stands.
    fireEvent.click(screen.getByTestId("deposit-check-again"));
    expect((await screen.findByTestId("pay-deposit")).textContent).toContain("Pay £400.00");
    expect(screen.getByRole("alert").textContent).toBe("This deposit request changed while the page was open. It is shown as it now stands.");
    expect(mockStartCheckout).toHaveBeenCalledTimes(1);
  });

  it("offers no second payment of one already on its way when the deposit cannot be read again", async () => {
    mockGetShareDeposit.mockResolvedValueOnce(view(REQUEST)).mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    mockStartCheckout.mockRejectedValue(new ApiError(409, "settling", "DEPOSIT_SETTLING"));
    render(<ClientDeposit token={TOKEN} returned={null} />);
    fireEvent.click(await screen.findByTestId("pay-deposit"));
    expect(await screen.findByText("This deposit has been paid, or is being paid. Where it stands could not be read just now.")).toBeTruthy();
    expect(screen.queryByTestId("pay-deposit")).toBeNull();
  });

  it("says the venue withdrew the deposit when that is what the read finds, and does not just vanish", async () => {
    mockGetShareDeposit.mockResolvedValueOnce(view(REQUEST)).mockResolvedValue(view(null));
    mockStartCheckout.mockRejectedValue(new ApiError(409, "changed", "DEPOSIT_REQUEST_CHANGED"));
    render(<ClientDeposit token={TOKEN} returned={null} />);
    fireEvent.click(await screen.findByTestId("pay-deposit"));
    const words = await screen.findByText("The venue team has withdrawn this deposit request. Nothing was charged when you pressed Pay.");
    await waitFor(() => { expect(document.activeElement).toBe(words); });
  });

  it("does not call a deposit withdrawn when the link no longer shows it, as once the link has expired", async () => {
    // The page reads a 404 as null: the request itself may still stand.
    mockGetShareDeposit.mockResolvedValueOnce(view(REQUEST)).mockResolvedValue(null);
    mockStartCheckout.mockRejectedValue(new ApiError(404, "Not found", "NOT_FOUND"));
    render(<ClientDeposit token={TOKEN} returned={null} />);
    fireEvent.click(await screen.findByTestId("pay-deposit"));
    const words = await screen.findByText("This deposit can no longer be paid on this page. Nothing was charged when you pressed Pay. Please contact the venue team.");
    await waitFor(() => { expect(document.activeElement).toBe(words); });
    expect(screen.getByTestId("client-deposit").textContent).not.toContain("withdrawn");
    expect(screen.queryByTestId("pay-deposit")).toBeNull();
  });

  it("says a try past the hour's limit opened nothing, and to try later", async () => {
    mockGetShareDeposit.mockResolvedValue(view(REQUEST));
    mockStartCheckout.mockRejectedValue(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    render(<ClientDeposit token={TOKEN} returned={null} />);
    fireEvent.click(await screen.findByTestId("pay-deposit"));
    expect((await screen.findByRole("alert")).textContent).toContain("Please try again later, or contact the venue team.");
    expect(screen.getByTestId("pay-deposit")).toBeTruthy();
  });

  it("shows a withdrawn request a payment settled on read only, with no Pay", async () => {
    mockGetShareDeposit.mockResolvedValue(view({ ...REQUEST, state: "paid", cancelledAt: "2026-10-27T11:06:00.000Z", payments: [attempt({ state: "paid", paidAt: "2026-10-27T11:05:00.000Z" })] }, false));
    render(<ClientDeposit token={TOKEN} returned={null} />);
    expect((await screen.findByTestId("deposit-standing")).textContent).toContain("paid on 27 October 2026");
    expect(screen.queryByTestId("pay-deposit")).toBeNull();
  });

  describe("beside one withdrawn before it that money came in on", () => {
    const BEFORE: DepositRequestView = {
      ...REQUEST, id: "7c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", basis: "amount", percentBasisPoints: null, amountMinor: 50_000, state: "paid", cancelledAt: "2026-10-27T09:00:00.000Z",
      payments: [attempt({ state: "paid", amountMinor: 50_000, amountReceivedMinor: 50_000, paidAt: "2026-10-26T11:05:00.000Z" })],
    };
    const REFUNDED: DepositRequestView = { ...BEFORE, state: "refunded", payments: [attempt({ state: "refunded", amountMinor: 50_000 })] };
    const PAID = "Before this, the venue asked for a deposit of £500.00 and withdrew it. £500.00 paid on 26 October 2026.";
    const said = (): readonly (string | null)[] => screen.queryAllByTestId(/^deposit-earlier/u).map((line) => line.textContent);

    it("names what was paid and offers no Pay while it is held, and Pay again once it was refunded", async () => {
      mockGetShareDeposit.mockResolvedValue({ ...view(REQUEST, false), earlier: [{ request: BEFORE, held: true }] });
      render(<ClientDeposit token={TOKEN} returned={null} />);
      expect((await screen.findByTestId("client-deposit")).textContent).toContain("A deposit of £625.00");
      expect(said()).toEqual([PAID, "Until that is settled, nothing more can be paid on this page. Please ask the venue team."]);
      expect(screen.queryByTestId("pay-deposit")).toBeNull();
      cleanup();

      mockGetShareDeposit.mockResolvedValue({ ...view(REQUEST), earlier: [{ request: REFUNDED, held: false }] });
      render(<ClientDeposit token={TOKEN} returned={null} />);
      expect((await screen.findByTestId("pay-deposit")).textContent).toBe("Pay £625.00");
      expect(said()).toEqual(["Before this, the venue asked for a deposit of £500.00 and withdrew it. Your £500.00 deposit has been refunded."]);
    });

    it("says that nothing was charged, and names it, where it came to be known as they pressed Pay", async () => {
      mockGetShareDeposit.mockResolvedValueOnce(view(REQUEST)).mockResolvedValue({ ...view(REQUEST, false), earlier: [{ request: BEFORE, held: true }] });
      mockStartCheckout.mockRejectedValue(new ApiError(409, "held", "DEPOSIT_SETTLING"));
      render(<ClientDeposit token={TOKEN} returned={null} />);
      fireEvent.click(await screen.findByTestId("pay-deposit"));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toBe("Nothing was charged when you pressed Pay.");
      await waitFor(() => { expect(document.activeElement).toBe(alert); });
      expect(said()[0]).toBe(PAID);
      expect(screen.queryByTestId("pay-deposit")).toBeNull();
      expect(assign).not.toHaveBeenCalled();
    });

    it("says of money the venue wrote down itself that it has part of it", () => {
      expect(earlierDepositWords({ ...BEFORE, state: "cancelled", payments: [] })).toBe("Before this, the venue asked for a deposit of £500.00 and withdrew it. The venue has part of it on record.");
    });
  });

  it("offers no Pay once the link can no longer pay, even for an unpaid request", async () => {
    mockGetShareDeposit.mockResolvedValue(view(REQUEST, false));
    render(<ClientDeposit token={TOKEN} returned={null} />);
    expect((await screen.findByTestId("client-deposit")).textContent).toContain("A deposit of £625.00");
    expect(screen.queryByTestId("pay-deposit")).toBeNull();
  });

  it("shows a paid deposit without a Pay button", async () => {
    mockGetShareDeposit.mockResolvedValue(view({ ...REQUEST, state: "paid", payments: [attempt({ state: "paid", paidAt: "2026-10-27T11:05:00.000Z" })] }));
    render(<ClientDeposit token={TOKEN} returned={null} />);
    expect((await screen.findByTestId("deposit-standing")).textContent).toContain("£625.00 paid on 27 October 2026.");
    expect(screen.queryByTestId("pay-deposit")).toBeNull();
  });

  it("waits for Stripe's confirmation after the client comes back, then shows it", async () => {
    mockGetShareDeposit
      .mockResolvedValueOnce(view({ ...REQUEST, payments: [attempt({ state: "open" })] }))
      .mockResolvedValue(view({ ...REQUEST, state: "paid", payments: [attempt({ state: "paid", paidAt: "2026-10-27T11:05:00.000Z" })] }));
    render(<ClientDeposit token={TOKEN} returned="returned" />);
    expect(await screen.findByText("Waiting for Stripe to confirm your payment…")).toBeTruthy();
    expect(screen.queryByTestId("pay-deposit")).toBeNull();
    expect((await screen.findByTestId("deposit-standing", {}, { timeout: 4_000 })).textContent).toContain("paid on 27 October 2026");
  });

  it("offers Pay on a deposit asked for since, in a tab that still says the client came back from Stripe", async () => {
    // No page was ever opened for this request: an attempt is on record before its address is given out.
    mockGetShareDeposit.mockResolvedValue(view(REQUEST));
    render(<ClientDeposit token={TOKEN} returned="returned" />);
    expect((await screen.findByTestId("pay-deposit")).textContent).toBe("Pay £625.00");
    expect(screen.queryByText("Waiting for Stripe to confirm your payment…")).toBeNull();
    expect(screen.queryByText(/Stripe has not confirmed a payment yet/u)).toBeNull();
  });

  it("says nothing of a page left before paying on a deposit no page was opened for", async () => {
    mockGetShareDeposit.mockResolvedValue(view(REQUEST));
    render(<ClientDeposit token={TOKEN} returned="left" />);
    expect(await screen.findByTestId("pay-deposit")).toBeTruthy();
    expect(screen.queryByText(/You left Stripe's page/u)).toBeNull();
  });

  it("says a page was left before paying when one was opened, and lets the client pay", async () => {
    mockGetShareDeposit.mockResolvedValue(view({ ...REQUEST, payments: [attempt({ state: "open" })] }));
    render(<ClientDeposit token={TOKEN} returned="left" />);
    expect(await screen.findByText("You left Stripe's page before paying. Nothing was charged.")).toBeTruthy();
    expect(screen.getByTestId("pay-deposit").hasAttribute("disabled")).toBe(false);
  });

  it.each(["returned", "left"] as const)("forgets that the client came back (%s) once Pay sends them to Stripe again, so Back finds Pay and no old news", async (returned) => {
    window.history.replaceState({ idx: 3 }, "", `/proposal-share/${TOKEN}?deposit=${returned}&from=mail#deposit`);
    vi.stubGlobal("location", { assign, href: document.URL });
    mockGetShareDeposit.mockResolvedValueOnce(view({ ...REQUEST, payments: [attempt({ state: "expired" })] }))
      .mockResolvedValue(view({ ...REQUEST, payments: [attempt({ state: "open" })] }));
    mockStartCheckout.mockResolvedValue("https://checkout.stripe.com/c/pay/cs_test_1");
    render(<ClientDeposit token={TOKEN} returned={returned} />);
    fireEvent.click(await screen.findByTestId("pay-deposit"));
    await waitFor(() => { expect(assign).toHaveBeenCalledTimes(1); });
    // A browser that loads the page again on Back reads its address, which no longer says they came back.
    expect(document.URL).toMatch(new RegExp(`/proposal-share/${TOKEN}\\?from=mail#deposit$`, "u"));
    expect(window.history.state).toEqual({ idx: 3 });
    // One that kept the page brings it back as it stood.
    act(() => { window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })); });
    await waitFor(() => { expect(screen.getByTestId("pay-deposit").hasAttribute("disabled")).toBe(false); });
    expect(mockGetShareDeposit).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Waiting for Stripe to confirm your payment…")).toBeNull();
    expect(screen.queryByText(/You left Stripe's page/u)).toBeNull();
    window.history.replaceState(null, "", "/");
  });

  it("still offers Pay in that tab when Stripe's page was opened and the answer to the press was lost", async () => {
    window.history.replaceState(null, "", `/proposal-share/${TOKEN}?deposit=returned`);
    vi.stubGlobal("location", { assign, href: document.URL });
    mockGetShareDeposit.mockResolvedValueOnce(view(REQUEST)).mockResolvedValue(view({ ...REQUEST, payments: [attempt({ state: "open" })] }));
    mockStartCheckout.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    render(<ClientDeposit token={TOKEN} returned="returned" />);
    fireEvent.click(await screen.findByTestId("pay-deposit"));
    expect(await screen.findByText("Stripe's payment page could not be opened. Nothing was charged. Please try again.")).toBeTruthy();
    await waitFor(() => { expect(screen.getByTestId("pay-deposit").hasAttribute("disabled")).toBe(false); });
    expect(screen.queryByText("Waiting for Stripe to confirm your payment…")).toBeNull();
    // Loaded again, the page reads its address: it no longer says they came back.
    expect(document.URL).not.toContain("deposit=");
    window.history.replaceState(null, "", "/");
  });

  it.each([
    ["the answer was lost", new ApiError(0, "Network error", "NETWORK_ERROR"), "Stripe's payment page could not be opened. Nothing was charged. Please try again."],
    ["Stripe is out of reach", new ApiError(502, "Stripe could not be reached. Nothing was charged. Please try again in a moment.", "PAYMENT_PROVIDER_UNAVAILABLE"), "Stripe could not be reached. Nothing was charged. Please try again in a moment."],
    ["the amount no longer matches", new ApiError(409, "This deposit no longer matches the proposal that was accepted, so it cannot be paid.", "DEPOSIT_AMOUNT_MISMATCH"), "This deposit no longer matches the proposal that was accepted, so it cannot be paid."],
    ["too many tries were made", new ApiError(429, "Too many requests", "RATE_LIMITED"), "Stripe's payment page was not opened, and nothing was charged: too many tries were made from your connection in the last hour. Please try again later, or contact the venue team."],
  ])("says only why a press failed (%s), and no more that they left Stripe's page the time before", async (_why, refused, words) => {
    mockGetShareDeposit.mockResolvedValue(view({ ...REQUEST, payments: [attempt({ state: "open" })] }));
    mockStartCheckout.mockRejectedValue(refused);
    render(<ClientDeposit token={TOKEN} returned="left" />);
    expect(await screen.findByText("You left Stripe's page before paying. Nothing was charged.")).toBeTruthy();
    fireEvent.click(screen.getByTestId("pay-deposit"));
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.queryByText(/You left Stripe's page/u)).toBeNull();
    expect(screen.getByTestId("pay-deposit").hasAttribute("disabled")).toBe(false);
  });

  it("sends the client on to Stripe when the browser will not let the address be changed", async () => {
    vi.stubGlobal("location", { assign, href: document.URL });
    const refused = vi.spyOn(window.history, "replaceState").mockImplementation(() => { throw new DOMException("Too many calls", "SecurityError"); });
    mockGetShareDeposit.mockResolvedValue(view({ ...REQUEST, payments: [attempt({ state: "expired" })] }));
    mockStartCheckout.mockResolvedValue("https://checkout.stripe.com/c/pay/cs_test_1");
    render(<ClientDeposit token={TOKEN} returned="returned" />);
    fireEvent.click(await screen.findByTestId("pay-deposit"));
    await waitFor(() => { expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/cs_test_1"); });
    expect(refused).toHaveBeenCalledTimes(1);
    refused.mockRestore();
  });

  it("offers to try again when the deposit cannot be read", async () => {
    mockGetShareDeposit.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(view(REQUEST));
    render(<ClientDeposit token={TOKEN} returned={null} />);
    expect((await screen.findByRole("alert")).textContent).toContain("The deposit could not be loaded.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("pay-deposit")).toBeTruthy();
  });
});
