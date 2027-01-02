import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import type { InvoiceFor, ProposalInvoices } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { DeskProposalSchema, type DeskProposal } from "../../../../api/proposals.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { CONFERENCE, WEDDING, WHOLE, answerOf, came, invoiceOf } from "../../../../test/invoices.js";
import { Invoices } from "../Invoices.js";

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../../../../api/invoices.js", () => ({ getInvoice: api.get }));

// ---------------------------------------------------------------------------
// The invoices of an accepted proposal on the desk: a row for each agreed
// payment, its paper worked out as it is opened, put away where it cannot be
// read again, and what is copied from it.
// ---------------------------------------------------------------------------

const PROPOSAL: DeskProposal = DeskProposalSchema.parse({
  id: "6e7c3b2a-0b4d-4a61-8f2e-1c9d8e7f6a5b", venueId: "2f1e0d9c-8b7a-4c6d-9e5f-4a3b2c1d0e9f", opportunityId: null, enquiryId: null,
  configurationId: null, title: "Anna and Tom's wedding", status: "accepted", currentVersion: 2, shareCode: null, sentAt: "2027-02-20T10:00:00.000Z",
  createdBy: null, createdAt: "2027-02-19T10:00:00.000Z", updatedAt: "2027-02-21T10:00:00.000Z", deletedAt: null,
  sentVersion: 2, latestTotalMinor: 1_288_980, latestCurrency: "GBP",
});
const PERSON: AuthUser = { id: "u1", email: "ada@example.test", role: "sales", platformRole: "none", venueId: PROPOSAL.venueId, name: "Ada Fraser" };
const THREE: readonly InvoiceFor[] = [{ part: 1, name: "Deposit", amountMinor: 322_245 }, { part: 2, name: "Second payment", amountMinor: 644_490 }, { part: 3, name: "Balance", amountMinor: 322_245 }];
const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
const AGAIN = "This could not be read again just now, so it is not shown. Try again.";

const settle = async (): Promise<void> => { await act(async () => { for (let turn = 0; turn < 6; turn += 1) await Promise.resolve(); }); };
/** Half a second in which nothing under a finger is pressed, over. */
const still = (): void => { fireEvent.keyDown(screen.getByTestId("invoices"), { key: "Shift" }); };
const press = async (name: string | RegExp): Promise<void> => {
  still();
  fireEvent.click(screen.getByRole("button", { name }));
  await settle();
};
const answers = (...next: readonly (ProposalInvoices["next"] | ApiError)[]): void => {
  for (const one of next) {
    if (one instanceof ApiError) api.get.mockRejectedValueOnce(one);
    else api.get.mockResolvedValueOnce(answerOf(one));
  }
};
const paper = (): string | null => screen.queryByTestId("invoice-paper")?.textContent ?? null;
const section = ({ children, ...over }: Partial<Parameters<typeof Invoices>[0]> = {}) => (
  <MemoryRouter><div className="pr-panel">
    <section data-testid="recorded-payments"><h3>Payments</h3></section>
    <Invoices proposal={PROPOSAL} invoices={THREE} billToKey={1} onReadAgain={() => undefined} onAnother={() => undefined} {...over}>{children ?? <section data-testid="bill-to-panel"><h4>Whom to invoice</h4></section>}</Invoices>
  </div></MemoryRouter>
);

beforeEach(() => {
  api.get.mockReset();
  useAuthStore.getState().setUser(PERSON);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useAuthStore.getState().setUser(null);
});

describe("the rows", () => {
  it("say each payment and its sum, closed, and ask for nothing", async () => {
    render(section());
    await settle();
    expect(within(screen.getByTestId("invoices")).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "Deposit£3,222.45See the paper", "Second payment£6,444.90See the paper", "Balance£3,222.45See the paper",
    ]);
    expect(screen.getByRole("region", { name: "Invoices" }).textContent).toContain("Your invoices get their numbers in your own accounts. Each can be read here, worked out, to copy.");
    expect(api.get).not.toHaveBeenCalled();
  });

  it("are one for a booking without agreed payments, and none, said so, for one without a price", () => {
    const { rerender } = render(section({ invoices: [{ part: 1, name: null, amountMinor: 1_288_980 }] }));
    expect(screen.getByRole("listitem").textContent).toBe("The whole booking£12,889.80See the paper");
    rerender(section({ invoices: [] }));
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.getByTestId("invoices").textContent).toContain("The accepted version has no price, so there is nothing to invoice.");
  });

  it("are not there where the API says nothing of them, and whom to invoice stays in its place, never drawn anew", () => {
    function Typed(): ReturnType<typeof section> {
      const [typed, setTyped] = useState("");
      return <input aria-label="Name" value={typed} onChange={({ target }) => { setTyped(target.value); }} />;
    }
    const { rerender } = render(section({ invoices: null, children: <Typed /> }));
    expect([screen.queryByText("Invoices"), screen.queryByRole("list"), screen.queryByTestId("invoices")]).toEqual([null, null, null]);
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Anna" } });
    rerender(section({ children: <Typed /> }));
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value).toBe("Anna");
    expect(screen.getByRole("heading", { level: 3, name: "Invoices" })).toBeTruthy();
  });
});

describe("a paper", () => {
  it("is asked for as it is opened, with the keyboard on its heading, and gives it back to its button as it is closed", async () => {
    answers(invoiceOf(WEDDING, { part: 2 }));
    render(section());
    await press("See the paper: Second payment");
    expect(api.get.mock.calls).toEqual([[PROPOSAL.id, { part: 2, dueOn: null }]]);
    expect(document.activeElement?.textContent).toBe("Second payment: the invoice, worked out");
    expect(paper()).toContain("To pay £6,444.90, by 6 April 2027");
    still();
    fireEvent.click(screen.getAllByRole("button", { name: "Close: Second payment" })[1] ?? document.body);
    expect([paper(), document.activeElement?.getAttribute("aria-label")]).toEqual([null, "See the paper: Second payment"]);
  });

  it("says that it is being worked out until it is there", async () => {
    let answer: (value: ProposalInvoices) => void = () => undefined;
    api.get.mockReturnValueOnce(new Promise<ProposalInvoices>((resolve) => { answer = resolve; }));
    render(section());
    await press("See the paper: Deposit");
    expect(screen.getByTestId("invoice-open").textContent).toContain("Working out this invoice…");
    await act(async () => { answer(answerOf(invoiceOf(WEDDING))); await Promise.resolve(); });
    expect(screen.getByTestId("invoice-open").textContent).not.toContain("Working out");
    expect(paper()).toContain("£3,222.45");
  });

  it("is asked for anew each time it is opened, and only one is open at a time", async () => {
    answers(invoiceOf(WEDDING), invoiceOf(WEDDING, { part: 3 }), invoiceOf(WEDDING, { happened: [came(322_245)] }));
    render(section());
    await press("See the paper: Deposit");
    await press("See the paper: Balance");
    expect([screen.getAllByTestId("invoice-paper").length, paper()?.includes("Balance")]).toEqual([1, true]);
    await press("See the paper: Deposit");
    expect(api.get).toHaveBeenCalledTimes(3);
    expect(paper()).toContain("Nothing is left to pay.");
  });

  it("is read again as somebody comes back to the page, as a payment or whom it is for changes, and says when it is another one", async () => {
    answers(invoiceOf(WEDDING), invoiceOf(WEDDING), invoiceOf(WEDDING, { happened: [came(100_000)] }), invoiceOf(WEDDING, { happened: [came(100_000)] }));
    const { rerender } = render(section());
    await press("See the paper: Deposit");
    const CHANGED = "This has changed since you opened it. This is how it stands now: hold what was copied or printed before against it.";
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect([api.get.mock.calls.length, screen.queryByText(CHANGED)]).toEqual([2, null]);
    const paid = [...THREE];
    rerender(section({ invoices: paid }));
    await settle();
    expect([api.get.mock.calls.length, screen.queryByText(CHANGED) !== null, paper()?.includes("Left to pay £2,222.45")]).toEqual([3, true, true]);
    // Whom it is for, and nothing else.
    rerender(section({ invoices: paid, billToKey: 2 }));
    await settle();
    // It goes on saying so until it is closed.
    expect([api.get.mock.calls.length, screen.queryByText(CHANGED) !== null]).toEqual([4, true]);
  });

  it("is put away where it cannot be read again, and comes back by a press", async () => {
    answers(invoiceOf(WEDDING), LOST, invoiceOf(WEDDING));
    const { rerender } = render(section());
    await press("See the paper: Deposit");
    rerender(section({ invoices: [...THREE] }));
    await settle();
    expect([paper(), screen.getByRole("alert").textContent]).toEqual([null, AGAIN]);
    expect(screen.queryByRole("button", { name: "Copy the lines" })).toBeNull();
    await press("Try again");
    expect([paper() !== null, screen.queryByRole("alert")]).toEqual([true, null]);
  });

  it("leaves the keyboard on its heading where the button that had it goes", async () => {
    answers(invoiceOf(WEDDING), LOST, invoiceOf(WEDDING));
    const { rerender } = render(section());
    await press("See the paper: Deposit");
    screen.getByRole("button", { name: "Copy the lines" }).focus();
    rerender(section({ invoices: [...THREE] }));
    await settle();
    expect([paper(), document.activeElement?.textContent]).toEqual([null, "Deposit: the invoice, worked out"]);
    screen.getByRole("button", { name: "Try again" }).focus();
    await press("Try again");
    expect([paper() !== null, document.activeElement?.textContent]).toEqual([true, "Deposit: the invoice, worked out"]);
  });

  it("is put away too where no answer has come within fifteen seconds, and one that comes later is shown", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    answers(invoiceOf(WEDDING));
    const { rerender } = render(section());
    await press("See the paper: Deposit");
    let answer: (value: ProposalInvoices) => void = () => undefined;
    api.get.mockReturnValueOnce(new Promise<ProposalInvoices>((resolve) => { answer = resolve; }));
    rerender(section({ invoices: [...THREE] }));
    await act(async () => { await vi.advanceTimersByTimeAsync(14_900); });
    expect(paper()).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect([paper(), screen.getByRole("alert").textContent]).toEqual([null, AGAIN]);
    await act(async () => { answer(answerOf(invoiceOf(WEDDING))); await vi.advanceTimersByTimeAsync(1); });
    expect(paper()).not.toBeNull();
  });

  it("says that the sign-in has run out, where that is why, and what to do about it", async () => {
    answers(invoiceOf(WEDDING), new ApiError(401, "Session expired", "UNAUTHORIZED"));
    const { rerender } = render(section());
    await press("See the paper: Deposit");
    rerender(section({ invoices: [...THREE] }));
    await settle();
    expect([paper(), screen.getByRole("alert").textContent]).toEqual([null, "Your sign-in has expired, so this is not shown. Sign in again in another tab, then press Try again."]);
  });

  describe("that stays in sight", () => {
    /** Forty seconds, after which it is read again. */
    const later = async (ms = 40_000): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
    const CHANGED = /^This has changed since you opened it/u;
    beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: false }); });

    it("is read again by itself, with nothing held back meanwhile, and says when it is another one", async () => {
      answers(invoiceOf(WEDDING));
      render(section());
      await press("See the paper: Deposit");
      let answer: (value: ProposalInvoices) => void = () => undefined;
      api.get.mockReturnValueOnce(new Promise<ProposalInvoices>((resolve) => { answer = resolve; }));
      await later();
      expect([api.get.mock.calls.length, screen.getByRole("button", { name: "Print" }).getAttribute("aria-disabled")]).toEqual([2, "false"]);
      await act(async () => { answer(answerOf(invoiceOf(WEDDING))); await vi.advanceTimersByTimeAsync(1); });
      expect([paper()?.includes("Received"), screen.queryByText(CHANGED)]).toEqual([false, null]);
      answers(invoiceOf(WEDDING, { happened: [came(100_000)] }));
      await later();
      expect([api.get.mock.calls.length, paper()?.includes("Left to pay £2,222.45"), screen.queryByText(CHANGED) !== null]).toEqual([3, true, true]);
    });

    it("stays where it cannot be read once, and is put away where it cannot be read before it is too old to go by", async () => {
      const onAnother = vi.fn();
      answers(invoiceOf(WEDDING), LOST, LOST);
      render(section({ onAnother }));
      await press("See the paper: Deposit");
      await later();
      expect([api.get.mock.calls.length, paper() !== null, screen.queryByRole("alert")]).toEqual([2, true, null]);
      await later();
      expect([api.get.mock.calls.length, paper(), screen.getByRole("alert").textContent, onAnother.mock.calls.length]).toEqual([3, null, AGAIN, 0]);
      // What is not shown asks for nothing by itself.
      await later(10 * 40_000);
      expect(api.get).toHaveBeenCalledTimes(3);
    });

    it("stays where one answer does not come in time, and the next one does", async () => {
      answers(invoiceOf(WEDDING));
      render(section());
      await press("See the paper: Deposit");
      api.get.mockReturnValueOnce(new Promise(() => undefined));
      await later();
      // The fifteen seconds that an answer may take are over, and a minute since the last one is not.
      await later(16_000);
      expect([api.get.mock.calls.length, paper() !== null, screen.queryByRole("alert")]).toEqual([2, true, null]);
      answers(invoiceOf(WEDDING));
      await later(24_000);
      await later(20_000);
      expect([api.get.mock.calls.length, paper() !== null, screen.queryByRole("alert")]).toEqual([3, true, null]);
    });

    it("tells the page round it when it is another one, and not as it is read again for the page's own sake", async () => {
      const onAnother = vi.fn();
      answers(invoiceOf(WEDDING), invoiceOf(WEDDING), invoiceOf(WEDDING, { happened: [came(100_000)] }), invoiceOf(WEDDING, { happened: [came(200_000)] }));
      const { rerender } = render(section({ onAnother }));
      await press("See the paper: Deposit");
      await later();
      expect([api.get.mock.calls.length, onAnother.mock.calls.length]).toEqual([2, 0]);
      await later();
      expect([api.get.mock.calls.length, onAnother.mock.calls.length]).toEqual([3, 1]);
      // What the page then reads brings the rows anew: that asks for the paper again, and not for the page a second time.
      rerender(section({ onAnother, invoices: [...THREE] }));
      await settle();
      expect([api.get.mock.calls.length, paper()?.includes("Left to pay £1,222.45"), onAnother.mock.calls.length]).toEqual([4, true, 1]);
    });

    it.each(["Copy the lines", "Copy the address", "Print"])("is read again, and “%s” does nothing yet, where it is more than a minute old and nothing has read it since", async (name) => {
      const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined), print = vi.fn();
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
      vi.stubGlobal("print", print);
      try {
        answers(invoiceOf(WEDDING), invoiceOf(WEDDING, { happened: [came(100_000)] }));
        render(section());
        await press("See the paper: Deposit");
        // A computer that slept: its clock has gone on, and nothing on the page has run.
        vi.setSystemTime(Date.now() + 3_600_000);
        await press(name);
        expect([api.get.mock.calls.length, writeText.mock.calls.length, print.mock.calls.length]).toEqual([2, 0, 0]);
        expect([paper()?.includes("Left to pay £2,222.45"), screen.queryByText(CHANGED) !== null]).toEqual([true, true]);
        await press(name);
        expect([api.get.mock.calls.length, writeText.mock.calls.length + print.mock.calls.length]).toEqual([2, 1]);
      } finally { Reflect.deleteProperty(navigator, "clipboard"); }
    });

    it("is asked for once where it is due just after somebody came back to the page", async () => {
      answers(invoiceOf(WEDDING));
      render(section());
      await press("See the paper: Deposit");
      await later(35_000);
      api.get.mockReturnValueOnce(new Promise(() => undefined));
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      await later(6_000);
      expect(api.get).toHaveBeenCalledTimes(2);
    });

    it("does not read while nobody is there, and reads, holding back what is pressed, as somebody is again", async () => {
      api.get.mockResolvedValue(answerOf(invoiceOf(WEDDING)));
      render(section());
      await press("See the paper: Deposit");
      await later(20 * 60_000);
      const calls = api.get.mock.calls.length;
      expect(calls).toBeLessThan(18);
      await later(20 * 60_000);
      expect(api.get).toHaveBeenCalledTimes(calls);
      api.get.mockReturnValueOnce(new Promise(() => undefined));
      fireEvent.pointerMove(document.body);
      await settle();
      expect([api.get.mock.calls.length, screen.getByRole("button", { name: "Print" }).getAttribute("aria-disabled")]).toEqual([calls + 1, "true"]);
    });
  });

  it("that never came says so, and that Venviewer is being updated where the API does not know the question yet", async () => {
    answers(LOST, new ApiError(404, "Route not found", "NOT_FOUND"));
    render(section());
    await press("See the paper: Deposit");
    expect(screen.getByRole("alert").textContent).toBe("This invoice could not be worked out just now. Try again.");
    await press("Try again");
    expect(screen.getByRole("alert").textContent).toBe("Venviewer is being updated and cannot do this just yet. Try again in a few minutes.");
  });

  it("has beside it, and not on it, what it cannot know", async () => {
    const note = "£100.00 was given back on 5 July. If your accounts have a credit note for it, this paper does not know of it.";
    answers(invoiceOf(WEDDING, { today: "2027-07-20" }, { back: [{ on: "2027-07-05", amountMinor: 10_000, reported: false }] }));
    render(section());
    await press("See the paper: Deposit");
    expect([screen.queryByText(note) !== null, paper()?.includes("given back")]).toEqual([true, false]);
  });

  it("without bank details says who writes them down, with the way there for who may", async () => {
    answers(invoiceOf(WEDDING, { payTo: null }), invoiceOf(WEDDING, { payTo: null }));
    render(section());
    await press("See the paper: Deposit");
    const WORDS = "The venue’s bank details are not written down here. An administrator does that in Venue settings.";
    expect([paper()?.includes(WORDS), screen.queryByRole("link")]).toEqual([true, null]);
    cleanup();
    useAuthStore.getState().setUser({ ...PERSON, role: "admin" });
    render(section());
    await press("See the paper: Deposit");
    expect([paper()?.includes(WORDS), screen.getByRole("link").getAttribute("href")]).toEqual([true, "/dashboard?view=settings#bank-transfers"]);
  });
});

describe("why there is none", () => {
  const refused = async (next: ProposalInvoices["next"], role: AuthUser["role"] = "sales", over: Partial<Parameters<typeof Invoices>[0]> = {}): Promise<HTMLElement> => {
    answers(next);
    useAuthStore.getState().setUser({ ...PERSON, role });
    render(section(over));
    await press(/^See the paper: (?:Deposit|The whole booking)$/u);
    return screen.getByTestId("invoice-refused");
  };
  const BARE = { ...WEDDING.venue, legalName: null, vat: null };

  it("stands where the paper would, with the way to Venue settings for who sets them, and who does for who does not", async () => {
    const words = "The venue's name on invoices is not set. Nobody has said yet whether the venue is registered for VAT.";
    const forSales = await refused(invoiceOf(WEDDING, { venue: BARE }));
    expect([forSales.textContent, within(forSales).queryByRole("link")]).toEqual([`${words}An administrator or manager sets them.`, null]);
    cleanup();
    for (const role of ["manager", "admin"] as const) {
      const one = await refused(invoiceOf(WEDDING, { venue: BARE }), role);
      expect([one.textContent, within(one).getByRole("link").getAttribute("href")]).toEqual([`${words}Set them in Venue settings`, "/dashboard?view=settings"]);
      cleanup();
    }
  });

  it("leads to whom to invoice, and to the payments, on the same page", async () => {
    await refused(invoiceOf(WEDDING, { billTo: null }));
    await press("Say whom to invoice");
    expect(document.activeElement?.textContent).toBe("Whom to invoice");
    cleanup();
    await refused(invoiceOf(WEDDING, { happened: [came(200_000), came(200_000, "2027-03-02"), { what: "money went back", on: "2027-03-03", amountMinor: 5_000 }] }));
    expect(screen.getByTestId("invoice-refused").textContent).toContain("£50.00 was given back on 3 March. Say which payment it was.");
    await press("See the payments");
    expect(document.activeElement?.textContent).toBe("Payments");
  });

  // The sentences here are this case's own: the sums have theirs, and the page has none.
  it.each([
    ["WHICH_PAYMENT", true], ["SEVERAL_PAYMENTS", true], ["SEVERAL_PAYMENTS", false], ["PAYMENT_MISSING", undefined],
  ])("says what the API says of %s (early: %s), and leads to the payments, where one is written down and a return taken back", async (refusal, early) => {
    const error = `The API's own words of ${refusal}${early === true ? ", of money that came later" : ""}.`;
    const said = await refused({ refusal, error, details: { on: "2027-04-03", amountMinor: 150_000, early } });
    expect(said.textContent).toContain(error);
    await press("See the payments");
    expect(document.activeElement?.textContent).toBe("Payments");
  });

  it("reads the payments again where the version has no such payment any more", async () => {
    const onReadAgain = vi.fn();
    await refused(invoiceOf(WEDDING, { part: 5 }), "sales", { onReadAgain });
    await press("Read the payments again");
    expect(onReadAgain).toHaveBeenCalledTimes(1);
  });

  it("goes with its payment where that is agreed no more, and leaves the keyboard on the heading", async () => {
    answers(invoiceOf(WEDDING, { part: 3 }));
    const { rerender } = render(section());
    await press("See the paper: Balance");
    act(() => { screen.getByRole("button", { name: "Print" }).focus(); });
    rerender(section({ invoices: THREE.slice(0, 2) }));
    await settle();
    expect([screen.queryByTestId("invoice-open"), document.activeElement?.textContent]).toEqual([null, "Invoices"]);
  });

  it("has no button where there is nothing that one could do, nor for a reason this page does not know", async () => {
    const off = await refused(invoiceOf(WEDDING, { event: { day: "2027-06-05", goingAhead: false } }));
    expect([off.textContent?.startsWith("This event is not going ahead"), within(off).queryByRole("button"), within(off).queryByRole("link")]).toEqual([true, null, null]);
    cleanup();
    const later = await refused({ refusal: "A_LATER_REASON", error: "Something a later release says.", details: {} });
    expect([later.textContent, within(later).queryByRole("button")]).toEqual(["Something a later release says.", null]);
  });

  it("asks for one day where none was agreed, and has the paper as soon as it is there", async () => {
    answers(invoiceOf(WHOLE), invoiceOf(WHOLE, { dueOn: "2027-03-02" }), invoiceOf(WHOLE, { dueOn: "2027-03-31" }));
    render(section({ invoices: [{ part: 1, name: null, amountMinor: 1_288_980 }] }));
    await press("See the paper: The whole booking");
    expect(screen.getByTestId("invoice-refused").textContent).toBe("No payments were agreed in version 2. Say by when this is to be paid.");
    const field = screen.getByLabelText<HTMLInputElement>("To be paid by");
    // A year on its way is no day to ask about.
    fireEvent.change(field, { target: { value: "0202-03-02" } });
    expect(api.get).toHaveBeenCalledTimes(1);
    fireEvent.change(field, { target: { value: "2027-03-02" } });
    await settle();
    expect([screen.getByRole("alert").textContent, screen.queryByTestId("invoice-refused"), screen.getByLabelText("To be paid by").getAttribute("aria-invalid")]).toEqual(["That day has passed. Say by when this is to be paid.", null, "true"]);
    fireEvent.change(field, { target: { value: "2027-03-31" } });
    await settle();
    expect(api.get.mock.calls.at(-1)).toEqual([PROPOSAL.id, { part: 1, dueOn: "2027-03-31" }]);
    expect([paper()?.includes("To pay £12,889.80, by 31 March 2027"), screen.getByLabelText<HTMLInputElement>("To be paid by").value, screen.queryByText(/has changed since/u)]).toEqual([true, "2027-03-31", null]);
    // Typed over and the same again: it is the paper that stands there, and nothing is being worked out.
    for (const value of ["0202-03-31", "2027-03-31"]) fireEvent.change(field, { target: { value } });
    await settle();
    expect([api.get.mock.calls.length, paper()?.includes("by 31 March 2027"), screen.queryByText("Working out this invoice…")]).toEqual([3, true, null]);
    // Another day asked for is another paper, and not one that somebody has changed.
    answers(invoiceOf(WHOLE, { dueOn: "2027-04-15" }));
    fireEvent.change(field, { target: { value: "2027-04-15" } });
    await settle();
    expect([api.get.mock.calls.length, paper()?.includes("by 15 April 2027"), screen.queryByText(/has changed since/u)]).toEqual([4, true, null]);
  });
});

describe("what is copied and printed", () => {
  const open = async (next = invoiceOf(CONFERENCE, { part: 2 })): Promise<void> => {
    answers(next);
    render(section({ invoices: [{ part: 2, name: "Balance", amountMinor: 99_750 }] }));
    await press("See the paper: Balance");
  };
  const said = (): string => screen.getByText((_words, element) => element?.className === "pr-inv__copied").textContent ?? "";
  const clipboard = (writeText?: (text: string) => Promise<void>): void => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: writeText === undefined ? undefined : { writeText } }); };
  const copies = () => vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  afterEach(() => { Reflect.deleteProperty(navigator, "clipboard"); });

  it("is each said once it is copied", async () => {
    const writeText = copies();
    clipboard(writeText);
    await open();
    await press("Copy the lines");
    expect([writeText.mock.calls.at(-1)?.[0].split("\n")[0], said()]).toEqual(["Meeting room\t1\t450.00\t450.00\tExempt\t0.00\t450.00", "The lines are copied."]);
    await press("Copy the address");
    expect([writeText.mock.calls.at(-1)?.[0], said()]).toEqual(["Anna Example and Tom Example\n2 Sample Road\nExampletown\nEX2 2BB", "The address is copied."]);
  });

  it("is said not to be where the browser refuses, or has no clipboard at all", async () => {
    clipboard(() => Promise.reject(new Error("no")));
    await open();
    await press("Copy the lines");
    expect(said()).toBe("The lines are not copied: this browser did not allow it. Select the words above and copy them by hand.");
    clipboard();
    await press("Copy the address");
    expect(said()).toBe("The address is not copied: this browser did not allow it. Select the words above and copy them by hand.");
  });

  it.each(["Copy the lines", "Copy the address", "Print"])("is nothing while the paper is being read again, and “%s” says so in the place of what was copied before", async (name) => {
    const writeText = copies(), print = vi.fn();
    clipboard(writeText);
    vi.stubGlobal("print", print);
    await open();
    await press("Copy the lines");
    writeText.mockClear();
    let answer: (value: ProposalInvoices) => void = () => undefined;
    api.get.mockReturnValueOnce(new Promise<ProposalInvoices>((resolve) => { answer = resolve; }));
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect(said()).toBe("The lines are copied.");
    expect(screen.getByRole("button", { name }).getAttribute("aria-disabled")).toBe("true");
    await press(name);
    expect(said()).toBe("This is being read again just now. Press again in a moment.");
    expect([writeText.mock.calls.length, print.mock.calls.length]).toEqual([0, 0]);
    await act(async () => { answer(answerOf(invoiceOf(CONFERENCE, { part: 2 }))); await Promise.resolve(); });
    expect(said()).toBe("");
  });

  it("is, in print, the paper by itself: there for as long as the browser prints, and without what is said on the page alone", async () => {
    const printed: (string | null)[] = [];
    vi.stubGlobal("print", () => { printed.push(screen.queryByTestId("invoice-print")?.textContent ?? null); });
    await open(invoiceOf(CONFERENCE, { part: 2, payTo: null }));
    expect(screen.queryByTestId("invoice-print")).toBeNull();
    await press("Print");
    expect([printed.length, printed[0]?.includes("To pay £997.50"), printed[0]?.includes("bank details are not written down"), screen.getByTestId("invoice-print").parentElement === document.body]).toEqual([1, true, false, true]);
    act(() => { window.dispatchEvent(new Event("afterprint")); });
    expect(screen.queryByTestId("invoice-print")).toBeNull();
  });
});

describe("a second tap", () => {
  it("that lands on what has just come under the finger is not taken", async () => {
    vi.useFakeTimers({ toFake: ["performance", "requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout"] });
    answers(invoiceOf(WEDDING), invoiceOf(WEDDING));
    render(section());
    fireEvent.click(screen.getByRole("button", { name: "See the paper: Deposit" }));
    fireEvent.click(screen.getByRole("button", { name: "See the paper: Second payment" }));
    await settle();
    expect(api.get.mock.calls.map(([, asked]) => (asked as { readonly part: number }).part)).toEqual([1]);
  });
});
