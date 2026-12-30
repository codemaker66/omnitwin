import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ClientDepositView, ClientPayTo, ClientPayments, DepositRequestView } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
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
const clipboard = (writeText: ((text: string) => Promise<void>) | null): void => {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: writeText === null ? undefined : { writeText } });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-04-01T10:00:00.000Z") });
  for (const mock of Object.values(api)) mock.mockReset();
  api.deposit.mockResolvedValue(deposit(null));
  api.payments.mockResolvedValue(due());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
    const said = within(box()).getByRole("status");
    expect(said.textContent).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Copy the sort code" }));
    await waitFor(() => { expect(said.textContent).toBe("The sort code is copied."); });
    fireEvent.click(screen.getByRole("button", { name: "Copy the account number" }));
    await waitFor(() => { expect(said.textContent).toBe("The account number is copied."); });
    expect(taken.mock.calls.map(([text]) => text)).toEqual(numbers());
  });

  it.each([
    ["refuses", (): Promise<void> => Promise.reject(new Error("denied"))],
    ["has no way to", null],
  ])("says so where the browser %s copy, and leaves the number to be selected", async (_what, writeText) => {
    clipboard(writeText);
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Copy the account number" }));
    await waitFor(() => { expect(within(box()).getByRole("status").textContent).toBe("The account number could not be copied here. Select the number and copy it by hand."); });
    expect(numbers()).toEqual(["12-34-56", "12345678"]);
  });
});

describe("the bank details on a page left open", () => {
  it("are gone once a later reading failed, are read again by a press, and leave the keyboard where they were", async () => {
    await show();
    screen.getByRole("button", { name: "Copy the sort code" }).focus();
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

  it("are the new ones at the next reading, and that is said once", async () => {
    const taken = vi.fn((_text: string) => Promise.resolve());
    clipboard(taken);
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Copy the account number" }));
    await waitFor(() => { expect(within(box()).getByRole("status").textContent).toBe("The account number is copied."); });
    api.payments.mockResolvedValue(due(OTHER));
    await comesBack();
    expect(alerts()).toEqual([CHANGED]);
    expect(numbers()).toEqual(["12-34-56", "87654321"]);
    // What was copied before is not said to be what stands there now.
    expect(within(box()).getByRole("status").textContent).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Copy the account number" }));
    await waitFor(() => { expect(taken).toHaveBeenLastCalledWith("87654321"); });
    await comesBack();
    expect(alerts()).toEqual([]);
    expect(numbers()).toEqual(["12-34-56", "87654321"]);
  });

  it("are told apart from the ones before them also where a reading failed in between", async () => {
    await show();
    api.payments.mockRejectedValue(LOST);
    await comesBack();
    api.payments.mockResolvedValue(due(OTHER));
    await comesBack();
    expect(alerts()).toEqual([CHANGED]);
  });

  it("are said to have been taken off, and others that come later to be other ones", async () => {
    await show();
    api.payments.mockResolvedValue(due(null));
    await comesBack();
    expect(alerts()).toEqual([GONE]);
    expect(page()).toContain("Ask the venue team how to pay.");
    await comesBack();
    expect(alerts()).toEqual([]);
    api.payments.mockResolvedValue(due(OTHER));
    await comesBack();
    expect(alerts()).toEqual([CHANGED]);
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
