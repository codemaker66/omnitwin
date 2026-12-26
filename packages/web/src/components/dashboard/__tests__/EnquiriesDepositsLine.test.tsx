import { act, cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReplyAlarm } from "@omnitwin/types";
import type { EnquiryPage, EnquiryStageCounts } from "../../../api/enquiries.js";
import { EnquiriesView } from "../EnquiriesView.js";
import { forgetAllDeskWords } from "../desk-words.js";

// ---------------------------------------------------------------------------
// The first screen after signing in says how many accepted proposals have no
// whole deposit on record, and leads to them: one press, then the proposal,
// then "Record payment" (T-943). Nothing at all where there is none, where it
// is not known, and for whoever the proposals refuse.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: { countDepositsToCome: vi.fn(), countEnquiryStages: vi.fn(), getReplyAlarm: vi.fn(), getVenue: vi.fn(), listEnquiryPage: vi.fn() },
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
vi.mock("../../../api/proposals.js", () => ({ countDepositsToCome: mocks.countDepositsToCome }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));
vi.mock("../../../api/crm.js", () => ({ createOpportunityFromEnquiry: vi.fn() }));
vi.mock("../../../api/diary.js", () => ({ getCalendar: vi.fn(), listEnquiryBookings: vi.fn() }));
vi.mock("../../ai/AIDraftPanel.js", () => ({ AIDraftPanel: () => <div>AI draft</div> }));
vi.mock("../../../hooks/use-ai-drafts-available.js", () => ({ useAIDraftsAvailable: () => false }));

const NOW = Date.parse("2026-09-24T14:00:00.000Z");
const HREF = "/dashboard?view=proposals&deposit=to_come";
const PAGE: EnquiryPage = { rows: [], total: 0, limit: 20, offset: 0, order: "created_desc" };
const COUNTS: EnquiryStageCounts = {
  all: 0, byState: { submitted: 0, under_review: 0, approved: 0, rejected: 0, withdrawn: 0 }, longestWaiting: null,
};
const QUIET: ReplyAlarm = { thresholdHours: 24, asOf: new Date(NOW).toISOString(), overdue: 0, longest: null, enquiries: [], nextDueAt: null };

function open(props: { readonly depositsHref?: string | null; readonly replyVenueId?: string | null } = {}): void {
  render(<MemoryRouter><EnquiriesView replyVenueId="venue-1" depositsHref={HREF} {...props} /></MemoryRouter>);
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
});

afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  vi.useRealTimers();
});

describe("the deposits not on record, on the first screen", () => {
  it.each([[1, "1 deposit not on record"], [2, "2 deposits not on record"], [1_204, "1,204 deposits not on record"]])(
    "are said in one line that opens them: %i", async (count, words) => {
      mocks.countDepositsToCome.mockResolvedValue(count);
      open();
      const link = await screen.findByRole("link", { name: `${words}: show them on the Proposals desk` });
      expect(link.textContent).toBe(words);
      expect(link.getAttribute("href")).toBe(HREF);
      expect(mocks.countDepositsToCome).toHaveBeenCalledTimes(1);
    });

  it.each([["there is none", 0], ["the API does not say", null]])("are not spoken of where %s", async (_, count) => {
    mocks.countDepositsToCome.mockResolvedValue(count);
    open();
    await settled();
    expect(mocks.countDepositsToCome).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("deposits-not-on-record")).toBeNull();
  });

  it("are not spoken of where they cannot be read, and the desk works on", async () => {
    mocks.countDepositsToCome.mockRejectedValue(new Error("offline"));
    open();
    await settled();
    expect(screen.queryByTestId("deposits-not-on-record")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("heading", { name: "Enquiries", level: 1 })).toBeDefined();
  });

  it.each([
    ["who has no address for them", { depositsHref: null }],
    ["outside the venue's commercial team", { replyVenueId: null }],
  ])("are not asked for by somebody %s", async (_, props) => {
    mocks.countDepositsToCome.mockResolvedValue(2);
    open(props);
    await settled();
    expect(mocks.countDepositsToCome).not.toHaveBeenCalled();
    expect(screen.queryByTestId("deposits-not-on-record")).toBeNull();
  });

  it("have their place kept from the start, so that nothing moves when they are said", async () => {
    let say: ((count: number) => void) | undefined;
    mocks.countDepositsToCome.mockReturnValue(new Promise<number>((resolve) => { say = resolve; }));
    open();
    await settled();
    const place = (): HTMLElement | null => document.querySelector<HTMLElement>(".enq-head__day--due");
    expect(place()).not.toBeNull();
    await act(async () => { say?.(2); await Promise.resolve(); });
    const line = place();
    expect(line === null ? null : within(line).getByRole("link").textContent).toBe("2 deposits not on record");
    cleanup();
    // No place is kept for whoever never sees them.
    open({ replyVenueId: null });
    await settled();
    expect(place()).toBeNull();
  });
});
