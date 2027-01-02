import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ClientDepositView, ClientPayTo, ClientPayments, DepositRequestView } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { IN_SIGHT_EVERY_MS, NOBODY_THERE_MS } from "../../../hooks/use-read-on-return.js";
import { PRESS_SETTLES_MS } from "../../../lib/press-settles.js";
import { standing } from "../../../test/agreed-payments.js";
import { ClientMoney } from "../ClientPayments.js";

const api = vi.hoisted(() => ({ deposit: vi.fn(), checkout: vi.fn(), payments: vi.fn() }));
vi.mock("../../../api/deposits.js", () => ({ getShareDeposit: api.deposit, startShareDepositCheckout: api.checkout }));
vi.mock("../../../api/payments.js", () => ({ getSharePayments: api.payments }));

// ---------------------------------------------------------------------------
// Where a client pays by bank transfer, on their own page (T-NNN): beside what
// is due and nowhere else, never from an older reading, and what is copied is
// what is shown.
// ---------------------------------------------------------------------------

const RIVERBANK: ClientPayTo = { accountName: "Riverbank Rooms Ltd", sortCode: "123456", accountNumber: "12345678" };
const OTHER: ClientPayTo = { ...RIVERBANK, accountNumber: "87654321" };
const ASKED: DepositRequestView = {
  id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "requested", basis: "amount", percentBasisPoints: null, amountMinor: 322_245, currency: "GBP",
  quoteTotalMinor: 1_288_980, proposalVersion: 2, createdAt: "2026-10-27T10:00:00.000Z", cancelledAt: null, payments: [],
};
const deposit = (request: DepositRequestView | null, payable = false): ClientDepositView => ({ mode: "test", request, payable });
/** The API's answer: the details are in it only where it gives them. */
const due = (payTo: ClientPayTo | null = RIVERBANK, told: Parameters<typeof standing>[0] = {}): ClientPayments => ({
  currency: "GBP", receivedMinor: 0, givenBackMinor: 0, payments: [], schedule: standing({ today: "2027-04-01", ...told }), ...(payTo === null ? {} : { payTo }),
});
const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
const NOT_READ = "The venue’s bank details could not be read again just now. Try again before you pay.";
const CHANGED = "The venue has changed its bank details. These are the ones that hold now.";
const GONE = "The venue has taken its bank details off this page.";
const THE_ONES_BEFORE = " If you noted the ones before, do not use them. If this surprises you, ring the venue on a number you already know.";
const COPY_AGAIN = " What you copied before no longer holds. Copy both again.";
const READING = "Reading the bank details again…";
const NOT_A_BOOKING = "Paying does not confirm the booking by itself; the venue team does that.";

const box = (): HTMLElement => screen.getByTestId("pay-by-transfer");
const page = (): string => screen.getByTestId("client-standing").textContent ?? "";
const numbers = (): readonly (string | null | undefined)[] => [...box().querySelectorAll(".account-digits [aria-hidden]")].map((one) => one.textContent);
const alerts = (): readonly (string | null)[] => screen.queryAllByRole("alert").map((one) => one.textContent);
const show = async (): Promise<void> => {
  render(<ClientMoney token={"a".repeat(43)} returned={null} agreed />);
  await screen.findByTestId("client-standing");
  await waitFor(() => { expect(screen.queryByText("Checking for a deposit…")).toBeNull(); });
};
/** The client comes back to the page, which reads it all again. */
const comesBack = async (): Promise<void> => {
  const read = api.payments.mock.calls.length;
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  await waitFor(() => { expect(api.payments.mock.calls.length).toBeGreaterThan(read); });
  await act(() => new Promise<void>((rested) => { setTimeout(rested, 0); }));
};
const copy = (which: "sort code" | "account number"): HTMLElement => screen.getByRole("button", { name: `Copy the ${which}` });
const waits = (): readonly boolean[] => [copy("sort code"), copy("account number")].map((one) => one.getAttribute("aria-disabled") === "true");
const said = (): string => within(box()).getAllByRole("status").map((one) => one.textContent).join("");
/** A reading that has no answer before the case gives it one. */
const waiting = (): { readonly answer: (now: ClientPayments) => Promise<void> } => {
  let answer: (now: ClientPayments) => void = () => undefined;
  api.payments.mockReturnValueOnce(new Promise<ClientPayments>((resolve) => { answer = resolve; }));
  return { answer: (now) => act(async () => { answer(now); await Promise.resolve(); }) };
};
/** What has just moved on the page has been drawn, and a finger has had time to see it. */
let later = 0;
const settles = async (): Promise<void> => {
  await act(() => new Promise<void>((drawn) => { requestAnimationFrame(() => { drawn(); }); }));
  later += PRESS_SETTLES_MS;
};
const clipboard = (writeText: ((text: string) => Promise<void>) | null): void => {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: writeText === null ? undefined : { writeText } });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-04-01T10:00:00.000Z") });
  for (const mock of Object.values(api)) mock.mockReset();
  later = 0;
  const clock = performance.now.bind(performance);
  vi.spyOn(performance, "now").mockImplementation(() => clock() + later);
  api.deposit.mockResolvedValue(deposit(null));
  api.payments.mockResolvedValue(due());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("where a client pays by bank transfer", () => {
  it("stands beside what is due, whole, with what to do where others write", async () => {
    await show();
    const view = within(box());
    expect(screen.getByRole("group", { name: "Pay by bank transfer to" })).toBe(box());
    expect(view.getByText("Riverbank Rooms Ltd")).toBeTruthy();
    expect(numbers()).toEqual(["12-34-56", "12345678"]);
    expect([...box().querySelectorAll(".vv-sr-only")].map((one) => one.textContent)).toEqual(["1 2, 3 4, 5 6", "1 2 3 4, 5 6 7 8"]);
    expect(view.getByText("Give your name and the day of your event as the reference.")).toBeTruthy();
    expect(view.getByText("If anybody writes to you with other details, ring the venue on a number you already know before you pay.")).toBeTruthy();
    // It is the answer to how to pay; that paying does not confirm the booking is still said, once.
    expect(page()).not.toContain("Ask the venue team how to pay.");
    expect(page().split(NOT_A_BOOKING)).toHaveLength(2);
    expect(page()).not.toMatch(/verified|checked|secure/iu);
    expect(alerts()).toEqual([]);
  });

  it("says since when it has been there, and what to do for whoever paid into another account before that day", async () => {
    api.payments.mockResolvedValue({ ...due(OTHER), payToSince: "2027-03-28" });
    await show();
    expect(within(box()).getByText("These have been here since 28 March 2027. If you have paid into another account, or anybody writes to you with other details, ring the venue on a number you already know before you pay.")).toBeTruthy();
    // Nothing is known here of a change, so nothing is said of one.
    expect(alerts()).toEqual([]);
  });

  it("is not there where the API gives none, and the page then says whom to ask", async () => {
    api.payments.mockResolvedValue(due(null));
    await show();
    expect(screen.queryByTestId("pay-by-transfer")).toBeNull();
    expect(page()).toContain(`Ask the venue team how to pay. ${NOT_A_BOOKING}`);
  });

  it("stands beside a card request, and gives way to a payment that is on its way", async () => {
    api.deposit.mockResolvedValue(deposit(ASKED, true));
    await show();
    await waitFor(() => { expect(page()).toContain("You can pay it by card below."); });
    expect(numbers()).toEqual(["12-34-56", "12345678"]);
    cleanup();
    api.deposit.mockResolvedValue(deposit({ ...ASKED, state: "processing", payments: [{
      id: "2a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "processing", amountMinor: 322_245, currency: "GBP", amountReceivedMinor: 0, amountRefundedMinor: 0,
      failureMessage: null, createdAt: "2026-10-27T11:00:00.000Z", paidAt: null, lastEventAt: null,
    }] }));
    await show();
    await waitFor(() => { expect(page()).toContain("Where your payment stands is said below."); });
    expect(screen.queryByTestId("pay-by-transfer")).toBeNull();
  });

  it("copies each number as it is shown, and says so", async () => {
    const taken = vi.fn((_text: string) => Promise.resolve());
    clipboard(taken);
    await show();
    expect(said()).toBe("");
    fireEvent.click(copy("sort code"));
    await waitFor(() => { expect(said()).toBe("The sort code is copied."); });
    fireEvent.click(copy("account number"));
    await waitFor(() => { expect(said()).toBe("The account number is copied."); });
    expect(taken.mock.calls.map(([text]) => text)).toEqual(numbers());
  });

  it.each([
    ["refuses", (): Promise<void> => Promise.reject(new Error("denied"))],
    ["has no way to", null],
  ])("says so where the browser %s copy, and leaves the number to be selected", async (_what, writeText) => {
    clipboard(writeText);
    await show();
    fireEvent.click(copy("account number"));
    await waitFor(() => { expect(said()).toBe("The account number could not be copied here. Select the number and copy it by hand."); });
    expect(numbers()).toEqual(["12-34-56", "12345678"]);
  });
});

describe("the bank details on a page left open", () => {
  it("are read again by the page itself while it is in sight, which is seen only where something changed", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: new Date("2027-04-01T10:00:00.000Z") });
    const taken = vi.fn((_text: string) => Promise.resolve());
    clipboard(taken);
    await show();
    const passes = (): Promise<unknown> => act(() => vi.advanceTimersByTimeAsync(IN_SIGHT_EVERY_MS));
    const quiet = waiting();
    await passes();
    expect([api.payments.mock.calls.length, waits(), said()]).toEqual([2, [false, false], ""]);
    await quiet.answer(due());
    expect(alerts()).toEqual([]);
    // One that has no answer takes nothing away, and the button asks for a new one once the last is old.
    api.payments.mockRejectedValueOnce(LOST);
    await passes();
    expect([alerts(), numbers()]).toEqual([[], ["12-34-56", "12345678"]]);
    api.payments.mockRejectedValueOnce(LOST);
    await passes();
    api.payments.mockResolvedValueOnce(due());
    fireEvent.click(copy("sort code"));
    await waitFor(() => { expect(said()).toBe("Read again just now. You can copy them."); });
    expect(taken).not.toHaveBeenCalled();
    // The venue changes its account while the numbers are being typed at the bank.
    api.payments.mockResolvedValue(due(OTHER));
    await passes();
    expect([numbers(), alerts()]).toEqual([["12-34-56", "87654321"], [CHANGED + THE_ONES_BEFORE]]);
    const asked = api.payments.mock.calls.length;
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await passes();
    await passes();
    expect(api.payments.mock.calls.length).toBe(asked);
  });

  it("go once the page's own readings have had no answer for five minutes, and are back with a press", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: new Date("2027-04-01T10:00:00.000Z") });
    const passes = (): Promise<unknown> => act(() => vi.advanceTimersByTimeAsync(IN_SIGHT_EVERY_MS));
    await show();
    api.payments.mockRejectedValue(LOST);
    // Six readings are four and a half minutes, the seventh is past five.
    for (let time = 0; time < 6; time += 1) await passes();
    expect([numbers(), alerts()]).toEqual([["12-34-56", "12345678"], []]);
    await passes();
    expect([screen.queryByTestId("pay-by-transfer"), alerts().includes(NOT_READ)]).toEqual([null, true]);
    api.payments.mockResolvedValue(due());
    fireEvent.click(screen.getByRole("button", { name: "Read them again" }));
    await waitFor(() => { expect(numbers()).toEqual(["12-34-56", "12345678"]); });
  });

  it("are not read for a page that nobody is at, are not shown there, and are back with the first touch", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: new Date("2027-04-01T10:00:00.000Z") });
    await show();
    const passes = (ms: number): Promise<unknown> => act(() => vi.advanceTimersByTimeAsync(ms));
    await passes(NOBODY_THERE_MS - IN_SIGHT_EVERY_MS);
    expect(numbers()).toEqual(["12-34-56", "12345678"]);
    fireEvent.scroll(document);
    await passes(NOBODY_THERE_MS - IN_SIGHT_EVERY_MS);
    expect(numbers()).toEqual(["12-34-56", "12345678"]);
    await passes(24 * 60 * 60_000);
    const asked = api.payments.mock.calls.length;
    expect(asked).toBeLessThan(30);
    // Nothing failed, so nothing says so.
    expect([alerts(), page().includes("12345678"), page().includes("This page has been open for a while. Read the venue’s bank details again before you pay.")]).toEqual([[], false, true]);
    api.payments.mockResolvedValue(due(OTHER));
    fireEvent.pointerDown(document.body);
    await act(() => new Promise<void>((rested) => { setTimeout(rested, 0); }));
    expect([api.payments.mock.calls.length, numbers(), alerts()]).toEqual([asked + 1, ["12-34-56", "87654321"], [CHANGED + THE_ONES_BEFORE]]);
  });

  it("are copied at the first press where the page itself has read them within the minute, however long it stands open", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: new Date("2027-04-01T10:00:00.000Z") });
    const taken = vi.fn((_text: string) => Promise.resolve());
    clipboard(taken);
    await show();
    const passes = (): Promise<unknown> => act(() => vi.advanceTimersByTimeAsync(IN_SIGHT_EVERY_MS));
    await passes();
    await passes();
    expect(api.payments).toHaveBeenCalledTimes(3);
    fireEvent.click(copy("sort code"));
    await waitFor(() => { expect(taken.mock.calls).toEqual([["12-34-56"]]); });
    expect(api.payments).toHaveBeenCalledTimes(3);
  });

  it("are not read by the page itself where somebody waits for them, where none are shown, or once they could not be read", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: new Date("2027-04-01T10:00:00.000Z") });
    const passes = (): Promise<unknown> => act(() => vi.advanceTimersByTimeAsync(IN_SIGHT_EVERY_MS));
    await show();
    const reading = waiting();
    await comesBack();
    await passes();
    expect(api.payments).toHaveBeenCalledTimes(2);
    await reading.answer(due(null));
    await passes();
    expect(api.payments).toHaveBeenCalledTimes(2);
    api.payments.mockResolvedValue(due());
    await comesBack();
    api.payments.mockRejectedValue(LOST);
    await comesBack();
    await passes();
    expect([api.payments.mock.calls.length, alerts().includes(NOT_READ)]).toEqual([4, true]);
  });

  it("are still said to be other ones where nothing was due for one reading", async () => {
    const taken = vi.fn((_text: string) => Promise.resolve());
    clipboard(taken);
    await show();
    fireEvent.click(copy("sort code"));
    await waitFor(() => { expect(said()).toBe("The sort code is copied."); });
    api.payments.mockResolvedValue(due(OTHER));
    await comesBack();
    // Written down in full by mistake, and corrected: nothing is due for one reading.
    api.payments.mockResolvedValue(due(null, { heldMinor: 1_288_980 }));
    await comesBack();
    expect(alerts()).toEqual([]);
    api.payments.mockResolvedValue(due(OTHER));
    await comesBack();
    expect(alerts()).toEqual([CHANGED + THE_ONES_BEFORE + COPY_AGAIN]);
  });

  it("are gone once a later reading failed, are read again by a press, and leave the keyboard where they were", async () => {
    await show();
    copy("sort code").focus();
    api.payments.mockRejectedValue(LOST);
    await comesBack();
    expect(alerts()).toContain(NOT_READ);
    expect(page()).not.toMatch(/12-34-56|12345678|Riverbank/u);
    expect(page()).not.toContain("Ask the venue team how to pay.");
    expect(document.activeElement?.textContent).toBe("Your payments");
    const again = screen.getByRole("button", { name: "Read them again" });
    fireEvent.click(again);
    fireEvent.click(again);
    await waitFor(() => { expect(screen.getByRole("button", { name: "Read them again" })).toBeTruthy(); });
    expect(api.payments).toHaveBeenCalledTimes(3);
    expect(alerts()).toContain(NOT_READ);
    api.payments.mockResolvedValue(due());
    screen.getByRole("button", { name: "Read them again" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Read them again" }));
    await waitFor(() => { expect(numbers()).toEqual(["12-34-56", "12345678"]); });
    expect(alerts()).toEqual([]);
    expect(document.activeElement?.textContent).toBe("Your payments");
  });

  it("are the new ones at the next reading, and that is said until both numbers have been copied anew", async () => {
    const taken = vi.fn((_text: string) => Promise.resolve());
    clipboard(taken);
    await show();
    fireEvent.click(copy("account number"));
    await waitFor(() => { expect(said()).toBe("The account number is copied."); });
    api.payments.mockResolvedValue(due(OTHER));
    await comesBack();
    expect(alerts()).toEqual([CHANGED + THE_ONES_BEFORE + COPY_AGAIN]);
    expect(numbers()).toEqual(["12-34-56", "87654321"]);
    // What was copied before is not said to be what stands there now.
    expect(said()).toBe("");
    await comesBack();
    expect(alerts()).toEqual([CHANGED + THE_ONES_BEFORE + COPY_AGAIN]);
    await settles();
    fireEvent.click(copy("account number"));
    await waitFor(() => { expect(taken).toHaveBeenLastCalledWith("87654321"); });
    // Also the one that is the same as before: the two belong together.
    await comesBack();
    expect(alerts()).toEqual([CHANGED + THE_ONES_BEFORE + COPY_AGAIN]);
    fireEvent.click(copy("sort code"));
    await waitFor(() => { expect(alerts()).toEqual([]); });
    expect(said()).toBe("The sort code is copied.");
    await comesBack();
    expect([alerts(), numbers()]).toEqual([[], ["12-34-56", "87654321"]]);
  });

  it("are said to be other ones for as long as the page is open, to somebody who copies nothing", async () => {
    await show();
    api.payments.mockResolvedValue(due(OTHER));
    await comesBack();
    // Nothing was copied here before.
    expect(alerts()).toEqual([CHANGED + THE_ONES_BEFORE]);
    await comesBack();
    api.payments.mockRejectedValue(LOST);
    await comesBack();
    api.payments.mockResolvedValue(due(OTHER));
    await comesBack();
    expect(alerts()).toEqual([CHANGED + THE_ONES_BEFORE]);
  });

  it("cannot be copied while they are being read again, and nothing is copied later for a press that came too early", async () => {
    const taken = vi.fn((_text: string) => Promise.resolve());
    clipboard(taken);
    await show();
    expect(waits()).toEqual([false, false]);
    const reading = waiting();
    await comesBack();
    expect([waits(), said()]).toEqual([[true, true], READING]);
    expect([copy("sort code").textContent, copy("sort code").hasAttribute("disabled")]).toEqual(["Reading…", false]);
    fireEvent.click(copy("account number"));
    await reading.answer(due(OTHER));
    expect([waits(), said(), taken.mock.calls]).toEqual([[false, false], "", []]);
    await settles();
    fireEvent.click(copy("account number"));
    await waitFor(() => { expect(taken.mock.calls).toEqual([["87654321"]]); });
  });

  it("are read again by a press on Copy where they were last read more than a minute before, and copied by the next", async () => {
    const taken = vi.fn((_text: string) => Promise.resolve());
    clipboard(taken);
    await show();
    vi.setSystemTime(new Date("2027-04-01T10:01:00.000Z"));
    fireEvent.click(copy("sort code"));
    await waitFor(() => { expect(taken.mock.calls).toEqual([["12-34-56"]]); });
    vi.setSystemTime(new Date("2027-04-01T10:01:01.000Z"));
    const reading = waiting();
    fireEvent.click(copy("account number"));
    expect([waits(), said(), api.payments.mock.calls.length]).toEqual([[true, true], READING, 2]);
    await reading.answer(due());
    await waitFor(() => { expect(said()).toBe("Read again just now. You can copy them."); });
    expect([waits(), taken.mock.calls.length]).toEqual([[false, false], 1]);
    fireEvent.click(copy("account number"));
    await waitFor(() => { expect(taken).toHaveBeenLastCalledWith("12345678"); });
    // A clock that was set back since tells nothing of how old they are.
    vi.setSystemTime(new Date("2027-04-01T09:00:00.000Z"));
    api.payments.mockResolvedValue(due(OTHER));
    fireEvent.click(copy("account number"));
    await waitFor(() => { expect(numbers()).toEqual(["12-34-56", "87654321"]); });
    expect([alerts(), said(), taken.mock.calls.length]).toEqual([[CHANGED + THE_ONES_BEFORE + COPY_AGAIN], "", 2]);
  });

  it("take no tap for half a second after the sentence of a change has moved the buttons, and a key at once", async () => {
    const taken = vi.fn((_text: string) => Promise.resolve());
    clipboard(taken);
    await show();
    api.payments.mockResolvedValue(due(OTHER));
    await comesBack();
    fireEvent.click(copy("sort code"));
    await act(() => new Promise<void>((drawn) => { requestAnimationFrame(() => { drawn(); }); }));
    later += PRESS_SETTLES_MS - 100;
    fireEvent.click(copy("sort code"));
    expect(taken).not.toHaveBeenCalled();
    later += 100;
    fireEvent.click(copy("sort code"));
    await waitFor(() => { expect(taken.mock.calls).toEqual([["12-34-56"]]); });
    // With the second number the sentence goes, and the buttons move once more.
    fireEvent.click(copy("account number"));
    await waitFor(() => { expect(alerts()).toEqual([]); });
    fireEvent.click(copy("sort code"));
    expect(taken).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(copy("sort code"), { key: "Enter" });
    fireEvent.click(copy("sort code"));
    await waitFor(() => { expect(taken).toHaveBeenCalledTimes(3); });
  });

  it("are read again as somebody comes back also where the page has a card payment open", async () => {
    api.deposit.mockResolvedValue(deposit(ASKED, true));
    api.checkout.mockReturnValue(new Promise(() => undefined));
    await show();
    fireEvent.click(await screen.findByRole("button", { name: /^Pay /u }));
    const asked = api.deposit.mock.calls.length;
    api.payments.mockResolvedValue(due(OTHER));
    await comesBack();
    expect([numbers(), alerts()]).toEqual([["12-34-56", "87654321"], [CHANGED + THE_ONES_BEFORE]]);
    // What they pressed is asked for once.
    expect(api.deposit.mock.calls.length).toBe(asked);
  });

  it("are not taken for copied where others came under the press", async () => {
    let copied: () => void = () => undefined;
    clipboard(() => new Promise<void>((done) => { copied = done; }));
    await show();
    fireEvent.click(copy("account number"));
    api.payments.mockResolvedValue(due(OTHER));
    await comesBack();
    expect(alerts()).toEqual([CHANGED + THE_ONES_BEFORE]);
    await act(async () => { copied(); await Promise.resolve(); });
    expect([alerts(), said()]).toEqual([[CHANGED + THE_ONES_BEFORE + COPY_AGAIN], ""]);
  });

  it("are told apart from the ones before them also where a reading failed in between", async () => {
    await show();
    api.payments.mockRejectedValue(LOST);
    await comesBack();
    api.payments.mockResolvedValue(due(OTHER));
    await comesBack();
    expect(alerts()).toEqual([CHANGED + THE_ONES_BEFORE]);
  });

  it("are said to have been taken off, and others that come later to be other ones", async () => {
    await show();
    api.payments.mockResolvedValue(due(null));
    await comesBack();
    expect(alerts()).toEqual([GONE + THE_ONES_BEFORE]);
    expect(page()).toContain("Ask the venue team how to pay.");
    await comesBack();
    expect(alerts()).toEqual([GONE + THE_ONES_BEFORE]);
    api.payments.mockResolvedValue(due(OTHER));
    await comesBack();
    expect(alerts()).toEqual([CHANGED + THE_ONES_BEFORE]);
  });

  it("are the ones before again without a word where they were only gone for a while", async () => {
    await show();
    api.payments.mockResolvedValue(due(null));
    await comesBack();
    api.payments.mockResolvedValue(due());
    await comesBack();
    expect([alerts(), numbers()]).toEqual([[], ["12-34-56", "12345678"]]);
  });

  it("are still said to be other ones where they were gone for a while after a change", async () => {
    await show();
    for (const [payTo, told] of [[OTHER, CHANGED], [null, GONE], [OTHER, CHANGED]] as const) {
      api.payments.mockResolvedValue(due(payTo));
      await comesBack();
      expect(alerts()).toEqual([told + THE_ONES_BEFORE]);
    }
  });

  it("go without a word of the venue's once nothing is due", async () => {
    await show();
    api.payments.mockResolvedValue(due(null, { heldMinor: 1_288_980 }));
    await comesBack();
    expect(alerts()).toEqual([]);
    expect(page()).toContain("The venue has all of it on record.");
    expect(page()).not.toContain("12345678");
  });

  it("were never there to be taken off or missed where the first reading had none", async () => {
    api.payments.mockResolvedValue(due(null));
    await show();
    api.payments.mockRejectedValue(LOST);
    await comesBack();
    expect(alerts()).not.toContain(NOT_READ);
    expect(page()).toContain("Ask the venue team how to pay.");
    api.payments.mockResolvedValue(due());
    await comesBack();
    expect(alerts()).toEqual([]);
    expect(numbers()).toEqual(["12-34-56", "12345678"]);
  });
});
