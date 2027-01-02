import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CONTRACT_CONSENT_STATEMENT, type ClientContractView, type Schedule } from "@omnitwin/types";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ApiError } from "../api/client.js";
import { PublicProposalSchema, type PublicProposal } from "../api/proposals.js";
import { ProposalPage } from "../pages/ProposalPage.js";
import { ProposalPreviewPage } from "../pages/ProposalPreviewPage.js";
import { ONE_PAYMENT, PRICE, THREE_PAYMENTS, THREE_UNDATED, standing } from "../test/agreed-payments.js";

const mocks = vi.hoisted(() => ({
  approveProposalShare: vi.fn(),
  commentOnProposalShare: vi.fn(),
  getProposalPreview: vi.fn(),
  getProposalShare: vi.fn(),
  getPublicProposal: vi.fn(),
  respondToProposal: vi.fn(),
}));
const { getShareContract, getSharePayments } = vi.hoisted(() => ({ getShareContract: vi.fn(), getSharePayments: vi.fn() }));
vi.mock("../api/proposals.js", async (importOriginal) => ({ ...await importOriginal<typeof import("../api/proposals.js")>(), ...mocks }));
vi.mock("../api/deposits.js", () => ({ getShareDeposit: () => Promise.resolve(null), startShareDepositCheckout: vi.fn() }));
vi.mock("../api/payments.js", () => ({ getSharePayments }));
vi.mock("../api/contracts.js", () => ({ getShareContract, signShareContract: vi.fn() }));
vi.mock("../api/agreements.js", () => ({ getShareAgreementRecord: () => Promise.resolve(null) }));
vi.mock("../api/bill-to.js", async () => (await import("../test/whom-to-invoice.js")).NOT_ABOUT_IT);

// ---------------------------------------------------------------------------
// When a quote is to be paid, on the client's page: under the total and where
// they say yes, sent with a yes as shown, and what is said when a yes was
// refused because the page had not shown it, or held back because a payment's
// day had passed since it was drawn.
// ---------------------------------------------------------------------------

const proposal = (overrides: Partial<PublicProposal> = {}): PublicProposal => PublicProposalSchema.parse({
  title: "Crawford wedding", status: "sent", sentAt: "2027-03-01T09:00:00.000Z", venueName: "Trades Hall Glasgow", sentVersion: 2, linkOpen: true,
  facts: { eventDate: "2027-06-05", guestCount: 110, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" },
  clientMessage: null, capacityNote: null, quote: PRICE, version: 2, ...overrides,
});
const PAYS = { schedule: THREE_PAYMENTS };

function open(path: string): void {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/proposal-share/:token" element={<ProposalPage />} />
        <Route path="/proposal/:shareCode" element={<ProposalPage />} />
        <Route path="/proposal-preview/:proposalId" element={<ProposalPreviewPage />} />
      </Routes>
    </MemoryRouter>,
  );
}
const openLink = (): void => { open("/proposal-share/client-token"); };
const payments = (): string => screen.getByTestId("schedule-payments").textContent ?? "";
/** The version's total and its payments, where the client decides. */
const said = (): string => screen.getByTestId("proposal-decision").querySelector(".pd-decision__what")?.textContent ?? "";
const listed = (): (string | null)[] => within(screen.getByTestId("schedule-payments")).getAllByRole("listitem").map((item) => item.textContent);

/** The name typed and the button pressed. */
async function accept(): Promise<void> {
  fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Elaine Crawford" } });
  fireEvent.click(screen.getByRole("button", { name: "Accept version 2" }));
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  getShareContract.mockReset().mockResolvedValue(null);
  getSharePayments.mockReset().mockResolvedValue(null);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime("2027-03-03T12:00:00.000Z");
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("when a quote is to be paid, on the client's page", () => {
  it("stands straight under the total, and in one breath where the client says yes", async () => {
    mocks.getProposalShare.mockResolvedValue(proposal(PAYS));
    openLink();
    const total = await screen.findByTestId("proposal-total");
    const payments = screen.getByTestId("schedule-payments");
    expect(total.nextElementSibling).toBe(payments);
    expect(within(payments).getByRole("heading", { level: 3, name: "Payments" })).toBeTruthy();
    // Each line is one sentence to a screen reader too: its words, a space, its amount.
    expect(listed()).toEqual(["Deposit, on acceptance £3,222.45", "Second payment, by 6 April 2027 £6,444.90", "Balance, by 22 May 2027 £3,222.45"]);
    expect(screen.getByText("Version 2 comes to £12,889.80. £3,222.45 is due on acceptance, £6,444.90 by 6 April 2027 and £3,222.45 by 22 May 2027.")).toBeTruthy();
    expect(screen.queryByText(/has passed/u)).toBeNull();
  });

  it("says what a day that has passed means, in both places", async () => {
    vi.setSystemTime("2027-05-03T12:00:00.000Z");
    mocks.getProposalShare.mockResolvedValue(proposal({ schedule: ONE_PAYMENT }));
    openLink();
    expect((await screen.findByTestId("schedule-payments")).textContent)
      .toBe("PaymentsPayment in full, by 29 April 2027 £12,889.80This day has passed. If you accept now, the payment is due on acceptance.");
    expect(screen.getByText("Version 2 comes to £12,889.80. All of it is due on acceptance: its day, 29 April 2027, has passed.")).toBeTruthy();
  });

  it("counts from the event while it has no day, says the day once it has one, and counts again when that goes", async () => {
    const read = async (eventDay: string | null): Promise<readonly [string, string]> => {
      cleanup();
      mocks.getProposalShare.mockResolvedValue(proposal({ schedule: THREE_UNDATED, eventDay }));
      openLink();
      await screen.findByTestId("schedule-payments");
      return [payments(), said()];
    };
    const [list, sentence] = await read(null);
    expect(list).toContain("Balance, 14 days before your event £3,222.45These days are counted once your event has a date.");
    expect(sentence).toContain("£3,222.45 is due 14 days before your event.");
    expect(await read("2027-06-05")).toEqual([
      "PaymentsDeposit, on acceptance £3,222.45Second payment, by 6 April 2027 £6,444.90Balance, by 22 May 2027 £3,222.45",
      "Version 2 comes to £12,889.80. £3,222.45 is due on acceptance, £6,444.90 by 6 April 2027 and £3,222.45 by 22 May 2027.",
    ]);
    expect(await read(null)).toEqual([list, sentence]);
  });

  it("stays under the total of what was accepted, with what was agreed of a day that had passed", async () => {
    mocks.getProposalShare.mockResolvedValue(proposal({ ...PAYS, status: "accepted", accepted: { by: "Elaine Crawford", at: "2027-04-08T09:30:00.000Z" } }));
    openLink();
    expect((await screen.findByTestId("schedule-payments")).textContent).toContain("A payment whose day had passed when the proposal was accepted, on 8 April 2027, became due that day.");
    expect(screen.queryByText(/If you accept now/u)).toBeNull();
  });

  it("names the day that the venue wrote a yes down, where the page has the day it was given on as well", async () => {
    mocks.getProposalShare.mockResolvedValue(proposal({ ...PAYS, status: "accepted", accepted: {
      by: null, at: "2027-04-02T12:00:00.000Z", recorded: { by: "Elaine Crawford", how: "phone", on: "2027-04-02", at: "2027-04-09T09:00:00.000Z" },
    } }));
    openLink();
    expect((await screen.findByTestId("schedule-payments")).textContent).toContain("A payment whose day had passed by 9 April 2027, when the acceptance was recorded, became due that day.");
    expect(screen.getByTestId("proposal-standing").textContent).toContain("on 9 April 2027, as Elaine Crawford gave it by phone on 2 April 2027.");
  });

  it("gives a payment one day under the total and among what is due, where the venue wrote the yes down after its own", async () => {
    // Given by telephone on 1 April, written down on the 10th; the second payment was due on the 6th.
    vi.setSystemTime("2027-04-11T12:00:00.000Z");
    const written = { recordedOn: "2027-04-10", recordedByVenue: true, today: "2027-04-11" };
    getSharePayments.mockResolvedValue({ currency: "GBP", receivedMinor: 0, givenBackMinor: 0, payments: [], schedule: standing(written) });
    mocks.getProposalShare.mockResolvedValue(proposal({ ...PAYS, status: "accepted", accepted: {
      by: null, at: "2027-04-01T12:00:00.000Z", recorded: { by: "Elaine Crawford", how: "phone", on: "2027-04-01", at: "2027-04-10T09:00:00.000Z" },
    } }));
    openLink();
    const due = within(await screen.findByTestId("client-standing")).getAllByRole("listitem").map((item) => item.textContent);
    expect(due).toEqual([
      "Deposit · £3,222.45 due on acceptance (recorded 10 April 2027)", "Second payment · £6,444.90 due on acceptance (recorded 10 April 2027)", "Balance · £3,222.45 due by 22 May 2027",
    ]);
    expect(payments()).toContain("A payment whose day had passed by 10 April 2027, when the acceptance was recorded, became due that day.");
  });

  it("says in the agreement what it says under the total, by the day of the yes and not by the day the agreement was prepared", async () => {
    vi.setSystemTime("2027-04-20T10:00:00.000Z");
    const agreement = (schedule: Schedule): ClientContractView => ({ consentStatement: CONTRACT_CONSENT_STATEMENT, contract: {
      version: 2, documentHash: "b".repeat(64), signature: null, signable: true,
      document: {
        schemaVersion: "venviewer.contract.v1", contractVersion: 2, preparedAt: "2027-04-10T09:00:00.000Z",
        venue: { name: "Trades Hall Glasgow", address: "" }, client: { name: "Elaine Crawford", email: "client@example.test" },
        proposal: { title: "Crawford wedding", version: 2, versionHash: "a".repeat(64) },
        event: { eventDate: null, guestCount: 110, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" },
        quote: PRICE, schedule, terms: "1. The date is held once the deposit is paid.",
      },
    } });
    const read = async (at: string, schedule = THREE_PAYMENTS): Promise<readonly [string, string]> => {
      cleanup();
      getShareContract.mockResolvedValue(agreement(schedule));
      mocks.getProposalShare.mockResolvedValue(proposal({ schedule, eventDay: "2027-06-05", status: "accepted", accepted: { by: "Elaine Crawford", at } }));
      openLink();
      return [(await screen.findByTestId("agreed-payments")).textContent ?? "", payments()];
    };
    // Accepted on the first of April, when no day had passed, and prepared again after one had.
    const none = await read("2027-04-01T10:00:00.000Z");
    expect(none[0]).toBe("PaymentsDeposit, on acceptance: £3,222.45Second payment, by 6 April 2027: £6,444.90Balance, by 22 May 2027: £3,222.45");
    expect(none[1]).not.toContain("passed");
    const late = "A payment whose day had passed when the proposal was accepted, on 8 April 2027, became due that day.";
    for (const words of await read("2027-04-08T10:00:00.000Z")) expect(words.endsWith(late)).toBe(true);
    // Where no day stood there as they accepted, none had passed: the one that is there now was counted since.
    for (const words of await read("2027-04-08T10:00:00.000Z", THREE_UNDATED)) {
      expect(words).toContain("Second payment, by 6 April 2027");
      expect(words).not.toContain("passed");
    }
  });

  it("is what the team's preview shows of it, word for word", async () => {
    mocks.getProposalPreview.mockResolvedValue(proposal({ ...PAYS, status: "draft", sentVersion: null }));
    open("/proposal-preview/p1");
    await screen.findByTestId("schedule-payments");
    expect(listed()).toHaveLength(3);
    expect(within(screen.getByTestId("preview-decision")).getByText("Version 2 comes to £12,889.80. £3,222.45 is due on acceptance, £6,444.90 by 6 April 2027 and £3,222.45 by 22 May 2027.")).toBeTruthy();
  });

  it("says and sends nothing of it where the version agrees none", async () => {
    mocks.getProposalShare.mockResolvedValue(proposal());
    mocks.approveProposalShare.mockResolvedValue({ status: "accepted" });
    openLink();
    await accept();
    await waitFor(() => { expect(mocks.approveProposalShare).toHaveBeenCalledWith("client-token", { authorName: "Elaine Crawford", version: 2 }); });
    expect(screen.queryByTestId("schedule-payments")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Payments|is due/u);
  });
});

describe("a yes, and the payments it was shown", () => {
  const refusal = (): Promise<HTMLElement> => screen.findByRole("alert");
  const NOT_SHOWN = new ApiError(409, "This proposal says when payments are due, and this page did not show it.", "SCHEDULE_NOT_SHOWN");
  const CANNOT_SHOW = "This proposal says when payments are due, and this page cannot show it. Nothing has been accepted. Reload the page to read it, or ask the venue team if it is still not there.";

  it("tells the venue that the page showed them", async () => {
    mocks.getProposalShare.mockResolvedValue(proposal(PAYS));
    mocks.approveProposalShare.mockResolvedValue({ status: "accepted" });
    openLink();
    await accept();
    await waitFor(() => { expect(mocks.approveProposalShare).toHaveBeenCalledWith("client-token", { authorName: "Elaine Crawford", version: 2, scheduleShown: true }); });
  });

  it("refused for want of them, shows them, keeps the name, and goes through on the next press", async () => {
    mocks.getProposalShare.mockResolvedValueOnce(proposal()).mockResolvedValue(proposal(PAYS));
    mocks.approveProposalShare.mockRejectedValueOnce(NOT_SHOWN).mockResolvedValue({ status: "accepted" });
    openLink();
    await accept();
    expect((await refusal()).textContent).toBe("This page had not shown you when payments are due. It does now, above; what you typed is still here.");
    expect(listed()).toHaveLength(3);
    expect(screen.getByLabelText<HTMLInputElement>("Your name").value).toBe("Elaine Crawford");
    expect(screen.queryByText(/may have gone through|did not reach/u)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Accept version 2" }));
    await waitFor(() => { expect(mocks.approveProposalShare).toHaveBeenLastCalledWith("client-token", { authorName: "Elaine Crawford", version: 2, scheduleShown: true }); });
  });

  it("never says that they are shown above where they are not: read again without them, or not read at all", async () => {
    mocks.approveProposalShare.mockRejectedValue(NOT_SHOWN);
    mocks.getProposalShare.mockResolvedValue(proposal());
    openLink();
    await accept();
    expect((await refusal()).textContent).toBe(CANNOT_SHOW);
    cleanup();

    mocks.getProposalShare.mockReset();
    mocks.getProposalShare.mockResolvedValueOnce(proposal()).mockRejectedValue(new Error("network"));
    openLink();
    await accept();
    expect((await refusal()).textContent).toBe(CANNOT_SHOW);
    expect(screen.getByLabelText<HTMLInputElement>("Your name").value).toBe("Elaine Crawford");
  });

  it("speaks of the newer version where one had come in the meantime", async () => {
    mocks.approveProposalShare.mockRejectedValue(NOT_SHOWN);
    mocks.getProposalShare.mockResolvedValueOnce(proposal()).mockResolvedValue(proposal({ ...PAYS, version: 3, sentVersion: 3 }));
    openLink();
    await accept();
    expect((await refusal()).textContent).toBe("A newer version arrived after you opened this page. It is shown above now; what you typed is still here.");
  });

  it("is refused on the older six-letter link too, which shows none, and claims nothing was accepted", async () => {
    mocks.getPublicProposal.mockResolvedValue(proposal());
    mocks.respondToProposal.mockRejectedValue(NOT_SHOWN);
    open("/proposal/abcdef");
    fireEvent.click(await screen.findByRole("button", { name: "Accept version 2" }));
    expect((await refusal()).textContent).toBe(CANNOT_SHOW);
    expect(mocks.respondToProposal).toHaveBeenCalledWith("abcdef", "accept", undefined, 2);
  });

  it("never holds back a request for changes", async () => {
    mocks.getProposalShare.mockResolvedValue(proposal(PAYS));
    mocks.commentOnProposalShare.mockResolvedValue({ kind: "request_changes" });
    openLink();
    fireEvent.click(await screen.findByRole("button", { name: "Ask for changes…" }));
    fireEvent.change(screen.getByLabelText("What would you like changed?"), { target: { value: "Could we pay in May?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the venue team" }));
    await waitFor(() => { expect(mocks.commentOnProposalShare).toHaveBeenCalledTimes(1); });
    expect(mocks.approveProposalShare).not.toHaveBeenCalled();
  });
});

describe("a page left open past the end of a payment's day", () => {
  const BEFORE = "£3,222.45 is due on acceptance, £6,444.90 by 6 April 2027 and £3,222.45 by 22 May 2027.";
  const AFTER = "£3,222.45 is due on acceptance. £6,444.90 is due on acceptance too: its day, 6 April 2027, has passed. £3,222.45 is due by 22 May 2027.";
  const LATE = "One of these days has passed. If you accept now, that payment is due on acceptance.";
  const TURNED = "A payment's day passed while this page was open. What is due now is said below.";
  const NOT_SENT = "A payment's day passed while this page was open, so your answer was not sent: please read above what is due now, then press Accept again.";
  const name = (): string => screen.getByLabelText<HTMLInputElement>("Your name").value;
  const notice = (): string | null => screen.queryByText(TURNED)?.getAttribute("role") ?? null;
  /** The list under the total and the sentence behind it, which may never say different things. */
  const reads = (words: "before" | "after"): void => {
    expect(said()).toBe(`Version 2 comes to £12,889.80. ${words === "before" ? BEFORE : AFTER}`);
    expect(payments().endsWith(LATE)).toBe(words === "after");
  };
  const sentOnce = async (): Promise<void> => {
    await waitFor(() => { expect(mocks.approveProposalShare).toHaveBeenCalledTimes(1); });
    expect(mocks.approveProposalShare).toHaveBeenCalledWith("client-token", { authorName: "Elaine Crawford", version: 2, scheduleShown: true });
  };

  /** Opened at ten to midnight in Glasgow on that day, the name typed. */
  async function lateInTheEvening(): Promise<void> {
    vi.setSystemTime("2027-04-06T22:50:00.000Z");
    mocks.getProposalShare.mockResolvedValue(proposal(PAYS));
    mocks.approveProposalShare.mockResolvedValue({ status: "accepted" });
    openLink();
    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Elaine Crawford" } });
    reads("before");
  }
  /** The page's own clock does not ring: it slept, or the press came first. */
  const afterMidnight = (): void => { vi.setSystemTime("2027-04-06T23:10:00.000Z"); };

  it("draws the words again at the venue's midnight, in both places, says so, and keeps what was typed", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    await lateInTheEvening();
    act(() => { vi.advanceTimersByTime(9 * 60_000); });
    reads("before");
    act(() => { vi.advanceTimersByTime(2 * 60_000); });
    reads("after");
    expect(notice()).toBe("status");
    expect(name()).toBe("Elaine Crawford");
    // It has been said, so the press is a yes to it.
    fireEvent.click(screen.getByRole("button", { name: "Accept version 2" }));
    await sentOnce();
  });

  it("draws them again when it is shown again", async () => {
    await lateInTheEvening();
    afterMidnight();
    reads("before");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    reads("after");
    expect(notice()).toBe("status");
  });

  it("never sends a yes to words that no longer hold: it shows the new ones, says so beside the button, and the next press goes through", async () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(5_000);
    await lateInTheEvening();
    afterMidnight();
    const button = screen.getByRole("button", { name: "Accept version 2" });
    fireEvent.click(button);
    reads("after");
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe(NOT_SENT);
    expect(button.closest("form")?.contains(alert)).toBe(true);
    // Said once, where they are looking.
    expect(notice()).toBeNull();
    expect(name()).toBe("Elaine Crawford");
    // The second half of a double press has read nothing.
    clock.mockReturnValue(5_400);
    fireEvent.click(button);
    expect(mocks.approveProposalShare).not.toHaveBeenCalled();
    clock.mockReturnValue(6_500);
    fireEvent.click(button);
    clock.mockRestore();
    await sentOnce();
  });

  it("asks for a missing name in that same press", async () => {
    await lateInTheEvening();
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: " " } });
    afterMidnight();
    fireEvent.click(screen.getByRole("button", { name: "Accept version 2" }));
    expect(screen.getAllByRole("alert").map(({ textContent }) => textContent)).toEqual(["Please give your name to accept.", NOT_SENT]);
    expect(document.activeElement).toBe(screen.getByLabelText("Your name"));
    reads("after");
  });

  it("holds back nothing where the new day changes no word, and never a request for changes", async () => {
    vi.setSystemTime("2027-04-04T09:00:00.000Z");
    mocks.getProposalShare.mockResolvedValue(proposal(PAYS));
    mocks.approveProposalShare.mockResolvedValue({ status: "accepted" });
    openLink();
    await screen.findByLabelText("Your name");
    vi.setSystemTime("2027-04-05T09:00:00.000Z");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(notice()).toBeNull();
    // And one more that the page has not noticed as the button is pressed.
    vi.setSystemTime("2027-04-06T09:00:00.000Z");
    await accept();
    await sentOnce();

    cleanup();
    await lateInTheEvening();
    afterMidnight();
    mocks.commentOnProposalShare.mockResolvedValue({ kind: "request_changes" });
    fireEvent.click(screen.getByRole("button", { name: "Ask for changes…" }));
    fireEvent.change(screen.getByLabelText("What would you like changed?"), { target: { value: "Could we pay in May?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the venue team" }));
    await waitFor(() => { expect(mocks.commentOnProposalShare).toHaveBeenCalledTimes(1); });
  });

  it("turns in the team's preview as well, in both places", async () => {
    vi.setSystemTime("2027-04-06T22:50:00.000Z");
    mocks.getProposalPreview.mockResolvedValue(proposal(PAYS));
    open("/proposal-preview/p1");
    const decision = await screen.findByTestId("preview-decision");
    expect(decision.textContent).toContain(BEFORE);
    afterMidnight();
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(decision.textContent).toContain(AFTER);
    expect(payments().endsWith(LATE)).toBe(true);
  });
});
