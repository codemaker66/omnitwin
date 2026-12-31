import { act, cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReplyAlarm } from "@omnitwin/types";
import type { EnquiryPage, EnquiryStageCounts } from "../../../api/enquiries.js";
import { EnquiriesView } from "../EnquiriesView.js";
import { forgetAllDeskWords } from "../desk-words.js";

// ---------------------------------------------------------------------------
// The first screen after signing in says how many requests nobody has
// answered, and leads to the one to answer first: one press (T-1117). Nothing
// at all where none waits, where it is not known, and for whoever may not
// answer one.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: {
    countAgreementsUnsigned: vi.fn(), countDepositsToCome: vi.fn(), countEnquiryStages: vi.fn(), readRequestsWaiting: vi.fn(), getReplyAlarm: vi.fn(), getNumbersToPassOn: vi.fn(),
    getSupplierPassesToSend: vi.fn(),
    getVenue: vi.fn(), listEnquiryPage: vi.fn(),
  },
}));

vi.mock("../../../api/enquiries.js", () => ({
  COUNTED_ENQUIRY_STATES: ["submitted", "under_review", "approved", "rejected", "withdrawn"],
  countEnquiryStages: mocks.countEnquiryStages,
  getEnquiry: vi.fn(),
  getEnquiryHistory: vi.fn(),
  getReplyAlarm: mocks.getReplyAlarm,
  listEnquiryPage: mocks.listEnquiryPage,
  recordFirstResponse: vi.fn(),
  transitionEnquiry: vi.fn(),
}));
vi.mock("../../../api/requests.js", () => ({ readRequestsWaiting: mocks.readRequestsWaiting }));
vi.mock("../../../api/numbers-seen.js", () => ({ getNumbersToPassOn: mocks.getNumbersToPassOn }));
vi.mock("../../../api/supplier-coordination.js", () => ({ getSupplierPassesToSend: mocks.getSupplierPassesToSend }));
vi.mock("../../../api/proposals.js", () => ({ countAgreementsUnsigned: mocks.countAgreementsUnsigned, countDepositsToCome: mocks.countDepositsToCome }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));
vi.mock("../../../api/crm.js", () => ({ createOpportunityFromEnquiry: vi.fn() }));
vi.mock("../../../api/diary.js", () => ({ getCalendar: vi.fn(), listEnquiryBookings: vi.fn() }));
vi.mock("../../ai/AIDraftPanel.js", () => ({ AIDraftPanel: () => <div>AI draft</div> }));
vi.mock("../../../hooks/use-ai-drafts-available.js", () => ({ useAIDraftsAvailable: () => false }));

const NOW = Date.parse("2026-09-24T14:00:00.000Z");
const HREF = "/hallkeeper/today?request=first";
const PAGE: EnquiryPage = { rows: [], total: 0, limit: 20, offset: 0, order: "created_desc" };
const COUNTS: EnquiryStageCounts = {
  all: 0, byState: { submitted: 0, under_review: 0, approved: 0, rejected: 0, withdrawn: 0 }, longestWaiting: null,
};
const QUIET: ReplyAlarm = { thresholdHours: 24, asOf: new Date(NOW).toISOString(), overdue: 0, longest: null, enquiries: [], nextDueAt: null };

function open(props: {
  readonly requestsHref?: string | null; readonly agreementsHref?: string | null; readonly depositsHref?: string | null; readonly replyVenueId?: string | null;
  readonly passesNumbersOn?: boolean; readonly makesPasses?: boolean;
} = {}): void {
  render(
    <MemoryRouter>
      <EnquiriesView replyVenueId="venue-1" depositsHref="/dashboard?view=proposals&deposit=to_come" requestsHref={HREF} {...props} />
    </MemoryRouter>,
  );
}

/** Every answer the desk asked for has been given and drawn. */
async function settled(): Promise<void> {
  await screen.findByRole("heading", { name: "No enquiries yet" });
  await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mocks.listEnquiryPage.mockResolvedValue(PAGE);
  mocks.countEnquiryStages.mockResolvedValue(COUNTS);
  mocks.getReplyAlarm.mockResolvedValue(QUIET);
  mocks.getVenue.mockRejectedValue(new Error("not asked here"));
  mocks.countDepositsToCome.mockResolvedValue(0);
  mocks.countAgreementsUnsigned.mockResolvedValue(0);
  mocks.getNumbersToPassOn.mockResolvedValue({ events: 0, soonest: null });
});

afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  vi.useRealTimers();
});

describe("the requests that wait, on the first screen", () => {
  it.each([
    [1, "1 request waiting", "open it on the Day Board"],
    [2, "2 requests waiting", "open the first on the Day Board"],
  ])("are said in one line that opens the first of them: %i", async (count, words, leads) => {
    mocks.readRequestsWaiting.mockResolvedValue({ count });
    open();
    const link = await screen.findByRole("link", { name: `${words}: ${leads}` });
    expect(link.textContent).toBe(words);
    expect(link.getAttribute("href")).toBe(HREF);
    expect(mocks.readRequestsWaiting).toHaveBeenCalledTimes(1);
  });

  it("say what a client wrote that nobody has opened, under which request, and lead to that one", async () => {
    const WROTE = {
      requestId: "00000000-0000-4000-8000-0000000000d1", about: "Chairs × 10 · Grand Hall", finished: true,
      by: "Morag", words: "Two are broken.", count: 1, at: "2026-09-24T13:55:00.000Z",
    };
    const words = "Morag wrote “Two are broken.” under Chairs × 10 · Grand Hall, which is finished";
    mocks.readRequestsWaiting.mockResolvedValue({ count: 3, wrote: WROTE });
    open();
    const link = await screen.findByRole("link", { name: `${words}: open it on the Day Board` });
    expect(link.textContent).toBe(words);
    expect(link.getAttribute("href")).toBe(`/hallkeeper/today?request=${WROTE.requestId}`);
    // It is one of the three, and the number leads to the first of them.
    const line = screen.getByRole("list", { name: "Waiting on other desks" });
    expect(within(line).getAllByRole("link").map((one) => one.textContent)).toEqual([words, "3 requests waiting"]);
    cleanup();
    // Alone, it is not said twice. Its holder may have left without finishing it.
    mocks.readRequestsWaiting.mockResolvedValue({ count: 1, wrote: { ...WROTE, finished: false } });
    open();
    const alone = await screen.findByRole("list", { name: "Waiting on other desks" });
    expect(within(alone).getAllByRole("link").map((one) => one.textContent)).toEqual(["Morag wrote “Two are broken.” under Chairs × 10 · Grand Hall"]);
  });

  it("come before the agreements and the deposits: somebody is waiting for the one, and nobody for the others", async () => {
    mocks.readRequestsWaiting.mockResolvedValue({ count: 2 });
    mocks.countAgreementsUnsigned.mockResolvedValue(4);
    mocks.countDepositsToCome.mockResolvedValue(3);
    open({ agreementsHref: "/dashboard?view=proposals&agreement=unsigned" });
    await settled();
    const line = screen.getByRole("list", { name: "Waiting on other desks" });
    expect(within(line).getAllByRole("link").map((link) => link.textContent)).toEqual(["2 requests waiting", "4 agreements not signed", "3 deposits not on record"]);
  });

  it("are said to somebody who is told of neither of the others", async () => {
    mocks.readRequestsWaiting.mockResolvedValue({ count: 2 });
    open({ depositsHref: null });
    expect((await screen.findByTestId("requests-waiting")).textContent).toContain("2 requests waiting");
    expect(mocks.countDepositsToCome).not.toHaveBeenCalled();
    expect(mocks.countAgreementsUnsigned).not.toHaveBeenCalled();
  });

  it("are not spoken of where none waits, nor where they cannot be counted, and the desk works on", async () => {
    mocks.readRequestsWaiting.mockResolvedValue({ count: 0, wrote: null });
    open();
    await settled();
    expect(mocks.readRequestsWaiting).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("requests-waiting")).toBeNull();
    cleanup();
    // An API from before the count, or no answer at all.
    mocks.readRequestsWaiting.mockRejectedValue(new Error("offline"));
    open();
    await settled();
    expect(screen.queryByTestId("requests-waiting")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("heading", { name: "Enquiries", level: 1 })).toBeDefined();
  });

  it.each([
    ["who may not answer them", { requestsHref: null }],
    ["outside the venue's commercial team", { replyVenueId: null }],
  ])("are not asked for by somebody %s", async (_, props) => {
    mocks.readRequestsWaiting.mockResolvedValue({ count: 2 });
    open(props);
    await settled();
    expect(mocks.readRequestsWaiting).not.toHaveBeenCalled();
    expect(screen.queryByTestId("requests-waiting")).toBeNull();
  });
});

describe("the guest numbers still to be passed on, on the first screen", () => {
  const EVENT = "00000000-0000-4000-8000-0000000000e1";

  it.each([
    [1, "1 event with guest numbers to pass on", "open it at its guest numbers"],
    [2, "2 events with guest numbers to pass on", "open the soonest at its guest numbers"],
  ])("are said in one line that opens the soonest event at its numbers: %i", async (events, words, leads) => {
    mocks.readRequestsWaiting.mockResolvedValue({ count: 0 });
    mocks.getNumbersToPassOn.mockResolvedValue({ events, soonest: EVENT });
    open({ passesNumbersOn: true });
    const link = await screen.findByRole("link", { name: `${words}: ${leads}` });
    expect(link.textContent).toBe(words);
    expect(link.getAttribute("href")).toBe(`/ops/events/${EVENT}#guest-numbers`);
  });

  it("stand last, after what somebody outside the house waits for", async () => {
    mocks.readRequestsWaiting.mockResolvedValue({ count: 2 });
    mocks.countAgreementsUnsigned.mockResolvedValue(4);
    mocks.countDepositsToCome.mockResolvedValue(3);
    mocks.getNumbersToPassOn.mockResolvedValue({ events: 1, soonest: EVENT });
    open({ agreementsHref: "/dashboard?view=proposals&agreement=unsigned", passesNumbersOn: true });
    await settled();
    expect(within(screen.getByRole("list", { name: "Waiting on other desks" })).getAllByRole("link").map((link) => link.textContent))
      .toEqual(["2 requests waiting", "4 agreements not signed", "3 deposits not on record", "1 event with guest numbers to pass on"]);
  });

  it("are not spoken of where everybody knows, where nobody is named, nor where they cannot be counted", async () => {
    mocks.readRequestsWaiting.mockResolvedValue({ count: 0 });
    open({ passesNumbersOn: true });
    await settled();
    expect(mocks.getNumbersToPassOn).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("numbers-to-pass-on")).toBeNull();
    cleanup();
    mocks.getNumbersToPassOn.mockRejectedValue(new Error("offline"));
    open({ passesNumbersOn: true });
    await settled();
    expect(screen.queryByTestId("numbers-to-pass-on")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("are not asked for by somebody who does not pass them on", async () => {
    mocks.readRequestsWaiting.mockResolvedValue({ count: 0 });
    open({ passesNumbersOn: false });
    await settled();
    expect(mocks.getNumbersToPassOn).not.toHaveBeenCalled();
  });
});

describe("the suppliers who have no page yet, on the first screen", () => {
  const EVENT = "00000000-0000-4000-8000-0000000000e2";

  it.each([
    [1, "1 event with a supplier's page to send", "open it at its supplier passes"],
    [3, "3 events with a supplier's page to send", "open the soonest at its supplier passes"],
  ])("are said in one line that opens the soonest event at its passes: %i", async (events, words, leads) => {
    mocks.readRequestsWaiting.mockResolvedValue({ count: 0 });
    mocks.getSupplierPassesToSend.mockResolvedValue({ events, soonest: EVENT });
    open({ makesPasses: true });
    const link = await screen.findByRole("link", { name: `${words}: ${leads}` });
    expect(link.textContent).toBe(words);
    expect(link.getAttribute("href")).toBe(`/ops/events/${EVENT}#supplier-passes`);
  });

  it("stand before the guest numbers, which nobody outside the house waits for", async () => {
    mocks.readRequestsWaiting.mockResolvedValue({ count: 2 });
    mocks.getNumbersToPassOn.mockResolvedValue({ events: 1, soonest: EVENT });
    mocks.getSupplierPassesToSend.mockResolvedValue({ events: 1, soonest: EVENT });
    open({ passesNumbersOn: true, makesPasses: true });
    await settled();
    expect(within(screen.getByRole("list", { name: "Waiting on other desks" })).getAllByRole("link").map((link) => link.textContent))
      .toEqual(["2 requests waiting", "1 event with a supplier's page to send", "1 event with guest numbers to pass on"]);
  });

  it("are not spoken of where each has theirs, nor where they cannot be counted, nor by an API from before", async () => {
    mocks.readRequestsWaiting.mockResolvedValue({ count: 0 });
    for (const answer of [() => Promise.resolve({ events: 0, soonest: null }), () => Promise.reject(new Error("offline"))]) {
      mocks.getSupplierPassesToSend.mockImplementation(answer);
      open({ makesPasses: true });
      await settled();
      expect(screen.queryByTestId("supplier-passes-to-send")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      cleanup();
    }
    expect(mocks.getSupplierPassesToSend).toHaveBeenCalledTimes(2);
  });

  it("are not asked for by somebody who makes no passes", async () => {
    mocks.readRequestsWaiting.mockResolvedValue({ count: 0 });
    open({ passesNumbersOn: true });
    await settled();
    expect(mocks.getSupplierPassesToSend).not.toHaveBeenCalled();
  });
});
