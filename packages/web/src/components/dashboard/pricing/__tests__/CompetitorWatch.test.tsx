import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { MarketContext, PricingAdvice } from "@omnitwin/types";
import type { PricingDesk as Desk } from "../../../../api/pricing-desk.js";
import { forgetAllDeskWords } from "../../desk-words.js";
import { PricingDesk } from "../PricingDesk.js";
import { ApiError } from "../../../../api/client.js";
import { ART_CLUB, VOCO, capture, competitor, watch } from "./competitor-watch-fixtures.js";
import { nameOf, rowTitled } from "../../../../test/control-names.js";

// ---------------------------------------------------------------------------
// The competitor watch on the Pricing desk (Blake approved the proposal on
// 17 October 2026): the set for those who set prices, the suggested set in
// one step, figures recorded only from a venue's own page or brochure with
// what saving does said first, the page check only once both are ticked,
// and the market context beside a suggestion: closed until asked, dated,
// sourced, never averaged, ranked or offered to match.
// ---------------------------------------------------------------------------

const VENUE = "v1";
const HALL = "aaaaaaaa-0000-4000-8000-000000000001";
const EVENING = "bbbbbbbb-0000-4000-8000-000000000001";

const mocks = vi.hoisted(() => ({
  getPricingDesk: vi.fn(),
  getPricingAdvice: vi.fn(),
  getCompetitorWatch: vi.fn(),
  getMarketContext: vi.fn(),
  startSuggestedSet: vi.fn(),
  addCompetitor: vi.fn(),
  changeCompetitor: vi.fn(),
  removeCompetitor: vi.fn(),
  markReviewed: vi.fn(),
  allowPageCheck: vi.fn(),
  stopPageCheck: vi.fn(),
  dismissPageChange: vi.fn(),
  recordCapture: vi.fn(),
  markSourceGone: vi.fn(),
  checkPagesNow: vi.fn(),
  getEvidenceLinks: vi.fn(),
  uploadFile: vi.fn(),
}));

vi.mock("../../../../api/pricing-desk.js", () => ({
  getPricingDesk: mocks.getPricingDesk,
  getPricingAdvice: mocks.getPricingAdvice,
  dismissPricingAdvice: vi.fn(),
  restorePricingAdvice: vi.fn(),
}));

vi.mock("../../../../api/pricing.js", async (importOriginal) => ({
  // How a refusal for a colleague's change is read is the module's own.
  rateChangedSinceSeen: (await importOriginal<typeof import("../../../../api/pricing.js")>()).rateChangedSinceSeen,
  createPricingRule: vi.fn(), updatePricingRule: vi.fn(), deletePricingRule: vi.fn(), restorePricingRule: vi.fn(),
}));

vi.mock("../../../../api/competitor-watch.js", async (importOriginal) => ({
  // How a refusal for a colleague's change is read is the module's own.
  competitorChangedSinceSeen: (await importOriginal<typeof import("../../../../api/competitor-watch.js")>()).competitorChangedSinceSeen,
  // A change goes through the bridge that copes with an API from before;
  // the bridge itself is held by api/__tests__/competitor-change-as-seen.
  changeCompetitorAsSeen: mocks.changeCompetitor,
  getCompetitorWatch: mocks.getCompetitorWatch,
  getMarketContext: mocks.getMarketContext,
  startSuggestedSet: mocks.startSuggestedSet,
  addCompetitor: mocks.addCompetitor,
  changeCompetitor: mocks.changeCompetitor,
  removeCompetitor: mocks.removeCompetitor,
  markReviewed: mocks.markReviewed,
  allowPageCheck: mocks.allowPageCheck,
  stopPageCheck: mocks.stopPageCheck,
  dismissPageChange: mocks.dismissPageChange,
  recordCapture: mocks.recordCapture,
  markSourceGone: mocks.markSourceGone,
  checkPagesNow: mocks.checkPagesNow,
  getEvidenceLinks: mocks.getEvidenceLinks,
}));

vi.mock("../../../../api/uploads.js", () => ({ uploadFile: mocks.uploadFile }));

const authState = vi.hoisted(() => ({
  user: { id: "u1", role: "manager", platformRole: "none" as const, venueId: "v1" as string | null, email: "m@test.com", name: "Callum Reid" },
}));

vi.mock("../../../../stores/auth-store.js", () => ({
  useAuthStore: Object.assign(
    (selector: (state: { user: typeof authState.user | null }) => unknown): unknown => selector({ user: authState.user }),
    { getState: (): { user: typeof authState.user | null } => ({ user: authState.user }) },
  ),
}));

function wideDesk(): void {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query === "(min-width: 1180px)",
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
}

function desk(canSetPrices = true): Desk {
  return {
    venue: { id: VENUE, name: "Trades Hall", timezone: "Europe/London" },
    rooms: [{ id: HALL, name: "Grand Hall" }],
    rules: [{
      id: EVENING, venueId: VENUE, spaceId: HALL, name: "Grand Hall — Evening", type: "flat_rate", amount: "2800.00", currency: "GBP",
      minHours: null, minGuests: null, tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null,
      appliesFrom: "19:00:00", appliesUntil: "00:30:00", isActive: true, validFrom: null, validTo: null,
      createdAt: "2026-01-05T10:00:00.000Z", updatedAt: "2026-10-17T13:32:00.000Z", deletedAt: null, history: [],
    }],
    retired: [],
    setters: ["Callum Reid"],
    canSetPrices,
  };
}

function advice(): PricingAdvice {
  return {
    computedAt: "2026-10-17T12:00:00.000Z", timezone: "Europe/London", from: "2026-10-18", through: "2028-04-17",
    recordsBegin: "2025-06-07", basis: { bookings: 10, enquiries: 3, acceptedQuoteLines: 0 }, conversion: null,
    checked: 2_000, rateHolds: 400, tooLittleHistory: 1_599, dismissed: 0, total: 1,
    items: [{
      key: `${EVENING}:2027-06-12:raise`, kind: "raise", ruleId: EVENING, ruleName: "Grand Hall — Evening", spaceId: HALL, roomName: "Grand Hall",
      date: "2027-06-12", dayPart: "Evening, 19:00–00:30", per: "booking", currency: "GBP", currentMinor: 280_000,
      lowMinor: 300_000, highMinor: 335_000, suggestedMinor: 315_000,
      reasons: [{ text: "A 2nd option is pencilled: two parties want this date.", direction: "up", records: 2 }],
      records: 10, leadDays: 238, accept: "add_dated",
    }],
  };
}

const ART = competitor({
  id: ART_CLUB, name: "Glasgow Art Club", tier: "secondary", website: "https://www.glasgowartclub.co.uk", pricePageUrl: null,
  reason: "A small, intimate heritage rival to the rooms that seat 60 for dinner.",
});

beforeEach(() => {
  wideDesk();
  authState.user = { ...authState.user, role: "manager", venueId: VENUE };
  mocks.getPricingDesk.mockResolvedValue(desk());
  mocks.getPricingAdvice.mockResolvedValue(advice());
  mocks.getCompetitorWatch.mockResolvedValue(watch({ competitors: [competitor({ captures: [capture()] }), ART] }));
});

afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  vi.restoreAllMocks();
  for (const mock of Object.values(mocks)) mock.mockReset();
});

async function openWatch(count: number): Promise<void> {
  render(<PricingDesk />);
  fireEvent.click(await screen.findByRole("button", { name: `${String(count)} Competitors` }));
}

describe("the competitor set", () => {
  it("is offered only to those who set prices, and never read for anyone else", async () => {
    authState.user = { ...authState.user, role: "staff" };
    mocks.getPricingDesk.mockResolvedValue(desk(false));
    render(<PricingDesk />);
    await screen.findByRole("button", { name: rowTitled("Grand Hall — Evening") });
    expect(screen.queryByRole("button", { name: /Competitors$/u })).toBeNull();
    expect(mocks.getCompetitorWatch).not.toHaveBeenCalled();
  });

  it("shows a working state, says plainly when it cannot be read, and reads it again", async () => {
    mocks.getCompetitorWatch.mockRejectedValueOnce(new Error("Unavailable"));
    render(<PricingDesk />);
    fireEvent.click(await screen.findByRole("button", { name: "Competitors" }));
    expect(await screen.findByText("The competitor watch could not be read. The price list is unaffected.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(nameOf(await screen.findByRole("button", { name: rowTitled("voco Grand Central") }))).toMatch(/£130 a head/u);
  });

  it("starts from the suggested set in one step, saying first what it adds", async () => {
    mocks.getCompetitorWatch.mockResolvedValue(watch({ suggestedSetOffered: true }));
    mocks.startSuggestedSet.mockResolvedValue(watch({ competitors: [competitor(), ART] }));
    await openWatch(0);
    const overview = within(screen.getByRole("complementary", { name: "The competitor watch" }));
    expect(overview.getByText(/Adds these ten, each with the reason it is in the set/u)).toBeTruthy();
    expect(overview.getByText("The Merchants House of Glasgow")).toBeTruthy();
    expect(overview.getByText("Glasgow Art Club")).toBeTruthy();
    fireEvent.click(overview.getByRole("button", { name: "Start from the suggested set" }));
    await waitFor(() => { expect(mocks.startSuggestedSet).toHaveBeenCalledWith(VENUE); });
    expect(await screen.findByText("Added the suggested set: 2 venues, each with its reason.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "2 Competitors" })).toBeTruthy();
  });

  it("says under the counts, in the server's words, when the suggested set could not be added", async () => {
    mocks.getCompetitorWatch.mockResolvedValue(watch({ suggestedSetOffered: true }));
    mocks.startSuggestedSet.mockRejectedValue(new Error("The set has already been started. Add or change venues one at a time."));
    await openWatch(0);
    fireEvent.click(within(screen.getByRole("complementary", { name: "The competitor watch" })).getByRole("button", { name: "Start from the suggested set" }));
    expect(await screen.findByText("The set has already been started. Add or change venues one at a time.")).toBeTruthy();
  });

  it("lists each venue with its newest dated figure and what needs a person, primary first", async () => {
    mocks.getCompetitorWatch.mockResolvedValue(watch({ competitors: [
      competitor({ captures: [capture()], reviewDue: true, pageCheck: { ...competitor().pageCheck, allowedAt: "2026-10-17T09:00:00.000Z", changedAt: "2026-10-18T06:00:00.000Z" } }),
      ART,
    ] }));
    await openWatch(2);
    // Named by the venue, its figure and what wants doing, then the package and
    // when the figure was seen; not the reason it is watched, nor the short tile.
    const row = await screen.findByRole("button", { name: rowTitled("voco Grand Central") });
    expect(nameOf(row)).toBe("voco Grand Central £130 a head, at least 150 guests Page changed: re-capture Review due , Grand Central Package, Seen 17 Oct 2026 by Callum Reid · Current");
    expect(screen.getByRole("heading", { name: /^Primary set/u })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /^Secondary set/u })).toBeTruthy();
    expect(nameOf(screen.getByRole("button", { name: rowTitled("Glasgow Art Club") }))).toBe("Glasgow Art Club , No figure recorded yet, Next review 17 Apr 2027");
  });

  it("says what removing a venue keeps before it removes it", async () => {
    mocks.removeCompetitor.mockResolvedValue(watch({ competitors: [ART] }));
    await openWatch(2);
    fireEvent.click(await screen.findByRole("button", { name: rowTitled("voco Grand Central") }));
    fireEvent.click(screen.getByRole("button", { name: "Remove…" }));
    expect(screen.getByText("It leaves the set and the market context. Its figures and the deals lost to it are kept, under its name.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(mocks.removeCompetitor).toHaveBeenCalledWith(VENUE, VOCO); });
    expect(await screen.findByText("Removed voco Grand Central from the set. Its figures are kept.")).toBeTruthy();
  });
});

describe("recording a figure", () => {
  it("refuses a listing site with the reason, and saves only what was seen, with what saving does said first", async () => {
    mocks.recordCapture.mockResolvedValue({ id: "cccccccc-3333-4333-8333-000000000001", watch: watch({ competitors: [competitor({ captures: [capture()] }), ART] }) });
    await openWatch(2);
    fireEvent.click(await screen.findByRole("button", { name: rowTitled("Glasgow Art Club") }));
    fireEvent.click(screen.getByRole("button", { name: "Record a figure" }));
    const form = within(screen.getByRole("complementary", { name: "Record a figure" }));
    expect(form.getByText(/It is never edited afterwards; a newer figure replaces it\./u)).toBeTruthy();

    fireEvent.change(form.getByLabelText("The page's address"), { target: { value: "https://www.tagvenue.com/venues/glasgow/art-club" } });
    fireEvent.change(form.getByLabelText("Package, as they name it"), { target: { value: "Dinner in the gallery" } });
    fireEvent.change(form.getByLabelText("Price, £"), { target: { value: "75" } });
    fireEvent.change(form.getByLabelText("The year it is for"), { target: { value: "2027" } });
    fireEvent.click(form.getByLabelText("Catering"));
    fireEvent.click(form.getByLabelText("Plus VAT"));
    fireEvent.click(form.getByRole("button", { name: "Save the figure" }));
    expect(form.getByRole("alert").textContent).toBe("That address is on tagvenue.com, a site that lists many venues. Record the figure from the venue's own page or brochure, and use the listing only to find it.");
    expect(mocks.recordCapture).not.toHaveBeenCalled();

    fireEvent.change(form.getByLabelText("The page's address"), { target: { value: "https://www.glasgowartclub.co.uk/hire" } });
    fireEvent.click(form.getByRole("button", { name: "Save the figure" }));
    await waitFor(() => {
      expect(mocks.recordCapture).toHaveBeenCalledWith(VENUE, ART_CLUB, {
        sourceUrl: "https://www.glasgowartclub.co.uk/hire", sourceKind: "own_page", seenOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/u) as string,
        packageName: "Dinner in the gallery", amountMinor: 7_500, currency: "GBP", priceBasis: "per_head", guests: null, priceYear: 2027,
        includes: ["catering"], includesNote: null, vat: "excluded", evidenceFileId: null, note: null, supersedesId: null,
      });
    });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect(await screen.findByText("Recorded Dinner in the gallery for Glasgow Art Club.")).toBeTruthy();
  });

  it("asks for the year, or that the page gives none, and names the figure it replaces", async () => {
    mocks.recordCapture.mockResolvedValue({ id: "cccccccc-3333-4333-8333-000000000002", watch: watch({ competitors: [competitor({ captures: [capture()] }), ART] }) });
    await openWatch(2);
    fireEvent.click(await screen.findByRole("button", { name: rowTitled("voco Grand Central") }));
    fireEvent.click(screen.getAllByRole("button", { name: "Record a newer figure" })[0] as HTMLElement);
    const form = within(screen.getByRole("complementary", { name: "Record a newer figure" }));
    expect(form.getByText(/It replaces the figure seen 17 Oct 2026\./u)).toBeTruthy();
    fireEvent.change(form.getByLabelText("Price, £"), { target: { value: "135" } });
    fireEvent.click(form.getByLabelText("The page gives no year"));
    fireEvent.click(form.getByRole("button", { name: "Save the figure" }));
    await waitFor(() => { expect(mocks.recordCapture).toHaveBeenCalledTimes(1); });
    expect(mocks.recordCapture.mock.calls[0]?.[2]).toMatchObject({ amountMinor: 13_500, priceYear: null, supersedesId: capture().id, vat: "not_stated" });
  });

  it("marks a price it cannot read beside the price, once, and records 11,000 as it is typed", async () => {
    mocks.recordCapture.mockResolvedValue({ id: "cccccccc-3333-4333-8333-000000000002", watch: watch({ competitors: [competitor({ captures: [capture()] }), ART] }) });
    await openWatch(2);
    fireEvent.click(await screen.findByRole("button", { name: rowTitled("voco Grand Central") }));
    fireEvent.click(screen.getAllByRole("button", { name: "Record a newer figure" })[0] as HTMLElement);
    const form = within(screen.getByRole("complementary", { name: "Record a newer figure" }));
    fireEvent.click(form.getByLabelText("The page gives no year"));
    const price = form.getByLabelText("Price, £");
    fireEvent.change(price, { target: { value: "42,50" } });
    expect(form.queryByRole("alert")).toBeNull();
    fireEvent.blur(price);
    const words = "Give the price in pounds, such as 130 or 11,000. A comma is for thousands, as in 2,800. The pence come after a point, as in 42.50.";
    expect(price.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(price.getAttribute("aria-describedby") ?? "")?.textContent).toBe(words);
    fireEvent.click(form.getByRole("button", { name: "Save the figure" }));
    expect(form.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([words]);
    expect(mocks.recordCapture).not.toHaveBeenCalled();

    fireEvent.change(price, { target: { value: "11,000" } });
    fireEvent.click(form.getByRole("button", { name: "Save the figure" }));
    await waitFor(() => { expect(mocks.recordCapture).toHaveBeenCalledTimes(1); });
    expect(mocks.recordCapture.mock.calls[0]?.[2]).toMatchObject({ amountMinor: 1_100_000 });
  });

  it("opens a kept screenshot from its figure, and says plainly when it cannot be opened", async () => {
    const kept = "dddddddd-4444-4444-8444-000000000001";
    mocks.getCompetitorWatch.mockResolvedValue(watch({ competitors: [competitor({ captures: [capture({ evidenceFileId: kept })] }), ART] }));
    mocks.getEvidenceLinks.mockResolvedValueOnce(new Map([[kept, "https://files.example.test/signed/voco.png"]])).mockRejectedValueOnce(new Error("Unavailable"));
    await openWatch(2);
    fireEvent.click(await screen.findByRole("button", { name: rowTitled("voco Grand Central") }));
    const link = await screen.findByRole("link", { name: /^Open the screenshot/u });
    expect(link.getAttribute("href")).toBe("https://files.example.test/signed/voco.png");
    expect(mocks.getEvidenceLinks).toHaveBeenCalledWith(VOCO, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(await screen.findByRole("button", { name: rowTitled("voco Grand Central") }));
    expect(await screen.findByText("A screenshot is kept with it; it cannot be opened from here.")).toBeTruthy();
  });

  // Release audit assets-2: the uploads route signs each link for five
  // minutes (X-Amz-Expires=300), and the panel read them once, so a panel
  // left open offered a link that had lapsed.
  it("reads a kept screenshot's link again before it lapses, and offers none once it has", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    try {
      const kept = "dddddddd-4444-4444-8444-000000000001";
      const signed = (signature: string): string =>
        `https://files.example.test/signed/voco.png?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=300&X-Amz-Signature=${signature}`;
      mocks.getCompetitorWatch.mockResolvedValue(watch({ competitors: [competitor({ captures: [capture({ evidenceFileId: kept })] }), ART] }));
      let answerLate: ((links: ReadonlyMap<string, string | null>) => void) | null = null;
      mocks.getEvidenceLinks
        .mockResolvedValueOnce(new Map([[kept, signed("first")]]))
        .mockResolvedValueOnce(new Map([[kept, signed("second")]]))
        .mockImplementationOnce(() => new Promise((resolve) => { answerLate = resolve; }));
      await openWatch(2);
      fireEvent.click(await screen.findByRole("button", { name: rowTitled("voco Grand Central") }));
      const link = (): string | null => screen.queryByRole("link", { name: /^Open the screenshot/u })?.getAttribute("href") ?? null;
      await waitFor(() => { expect(link()).toBe(signed("first")); });

      // Four and a half minutes on, the panel still open: read again before it lapses.
      await act(async () => { await vi.advanceTimersByTimeAsync(270_000); });
      expect(mocks.getEvidenceLinks).toHaveBeenCalledTimes(2);
      expect(link()).toBe(signed("second"));

      // A laptop asleep past the lapse: no lapsed link is offered while it is read again.
      vi.setSystemTime(Date.now() + 3_600_000);
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      expect(mocks.getEvidenceLinks).toHaveBeenCalledTimes(3);
      expect(link()).toBeNull();
      expect(screen.getByText("A screenshot is kept with it.")).toBeTruthy();
      await act(async () => { answerLate?.(new Map([[kept, signed("third")]])); await vi.advanceTimersByTimeAsync(0); });
      expect(link()).toBe(signed("third"));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the weekly page check", () => {
  it("turns on only once the terms and robots.txt are both recorded as read", async () => {
    mocks.allowPageCheck.mockResolvedValue(watch({ competitors: [competitor({ pageCheck: { ...competitor().pageCheck, allowedAt: "2026-10-17T11:00:00.000Z", allowedByName: "Callum Reid" } }), ART] }));
    await openWatch(2);
    fireEvent.click(await screen.findByRole("button", { name: rowTitled("voco Grand Central") }));
    const allow = screen.getByRole("button", { name: "Allow the weekly check" });
    expect((allow as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/It never reads a price\. Your name and the date are recorded\./u)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("I have read the site's terms, and they allow an automated check"));
    expect((allow as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("I have read its robots.txt, and it allows this page"));
    expect((allow as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(allow);
    // It names the site whose terms and robots.txt the person read.
    await waitFor(() => {
      expect(mocks.allowPageCheck).toHaveBeenCalledWith(VENUE, VOCO, {
        website: "https://grandcentral.vocohotels.com", pricePageUrl: "https://grandcentral.vocohotels.com/wedding-packages/",
      });
    });
    expect(await screen.findByText("The weekly page check for voco Grand Central is on, under your name.")).toBeTruthy();
  });

  it("allows nothing for a site a colleague put in since, shows it, and asks for the ticks again", async () => {
    const moved = competitor({ website: "https://www.glasgowartclub.co.uk", pricePageUrl: "https://www.glasgowartclub.co.uk/weddings/" });
    mocks.allowPageCheck.mockRejectedValueOnce(new ApiError(409, "This venue was changed elsewhere after it was opened here, so nothing was changed.",
      "COMPETITOR_CHANGED_SINCE_SEEN", { fields: ["website", "pricePageUrl"], changedAt: "2026-10-17T13:32:00.000Z", watch: watch({ competitors: [moved, ART] }) }));
    await openWatch(2);
    fireEvent.click(await screen.findByRole("button", { name: rowTitled("voco Grand Central") }));
    fireEvent.click(screen.getByLabelText("I have read the site's terms, and they allow an automated check"));
    fireEvent.click(screen.getByLabelText("I have read its robots.txt, and it allows this page"));
    fireEvent.click(screen.getByRole("button", { name: "Allow the weekly check" }));

    expect(await screen.findByText(/^This venue was changed elsewhere (at|on) [^,]*14:32, so nothing was changed\. It now stands as shown above\.$/u)).toBeTruthy();
    expect(screen.getByRole("link", { name: "https://www.glasgowartclub.co.uk/weddings/ (opens in a new tab)" })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("I have read the site's terms, and they allow an automated check").checked).toBe(false);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Allow the weekly check" }).disabled).toBe(true);
    expect(screen.queryByText("The weekly page check for voco Grand Central is on, under your name.")).toBeNull();
  });

  it("checks the allowed pages on request and says what it did", async () => {
    const allowed = competitor({ pageCheck: { ...competitor().pageCheck, allowedAt: "2026-10-17T09:00:00.000Z", allowedByName: "Callum Reid" } });
    mocks.getCompetitorWatch.mockResolvedValue(watch({ competitors: [allowed, ART] }));
    mocks.checkPagesNow.mockResolvedValue({
      run: { checkedAt: "2026-10-17T12:00:00.000Z", results: [
        { competitorId: VOCO, outcome: "changed", nextCheckAfter: "2026-10-24T12:00:00.000Z" },
        { competitorId: ART_CLUB, outcome: "not_allowed", nextCheckAfter: null },
      ] },
      watch: watch({ competitors: [competitor({ pageCheck: { ...allowed.pageCheck, changedAt: "2026-10-17T12:00:00.000Z" } }), ART] }),
    });
    await openWatch(2);
    const overview = within(screen.getByRole("complementary", { name: "The competitor watch" }));
    fireEvent.click(overview.getByRole("button", { name: "Check the pages now" }));
    await waitFor(() => { expect(mocks.checkPagesNow).toHaveBeenCalledWith(VENUE); });
    expect(await screen.findByText("Checked 1 page: 1 changed. 1 with the check off.")).toBeTruthy();
  });
});

describe("beside a suggestion", () => {
  function context(): MarketContext {
    return {
      year: 2027, today: "2026-10-17", more: 0, checkDue: 2,
      lines: [{
        captureId: capture().id, competitorId: VOCO, competitorName: "voco Grand Central", tier: "primary",
        packageName: "Grand Central Package", amountMinor: 13_000, currency: "GBP", priceBasis: "per_head", guests: 150,
        priceYear: 2027, includes: ["room_hire", "catering"], includesNote: null, vat: "not_stated", seenOn: "2026-10-17",
        capturedByName: "Callum Reid", sourceUrl: "https://grandcentral.vocohotels.com/wedding-packages/", sourceKind: "own_page",
      }],
    };
  }

  it("keeps the market context closed until asked, then shows dated, sourced figures as context only", async () => {
    mocks.getMarketContext.mockResolvedValue(context());
    render(<PricingDesk />);
    fireEvent.click(await screen.findByRole("button", { name: "1 Suggestions" }));
    fireEvent.click(await screen.findByRole("button", { name: rowTitled("Grand Hall — Evening") }));
    expect(screen.getByText("Context only. Not used to set the suggestion.")).toBeTruthy();
    expect(mocks.getMarketContext).not.toHaveBeenCalled();

    const disclosure = screen.getByRole("button", { name: /^Market context/u });
    expect(disclosure.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(disclosure);
    await waitFor(() => { expect(mocks.getMarketContext).toHaveBeenCalledWith(VENUE, 2027, expect.any(AbortSignal)); });
    expect(await screen.findByText("£130 a head, at least 150 guests")).toBeTruthy();
    expect(screen.getByText(/^Seen 17 Oct 2026 by Callum Reid · Own site, grandcentral\.vocohotels\.com/u)).toBeTruthy();
    expect(screen.getByText("This rate is charged a booking. Each figure below keeps its own basis; none is converted, averaged or ranked.")).toBeTruthy();
    expect(screen.getByText("2 due a check are not shown.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Open the source/u }).getAttribute("rel")).toBe("noopener noreferrer");
    // Never a way to match, undercut or average.
    expect(screen.queryByRole("button", { name: /match|undercut|average/iu })).toBeNull();
    expect(screen.queryByText(/average of|undercut/iu)).toBeNull();
  });

  it("says when the figures cannot be read, and that the suggestion is unaffected", async () => {
    mocks.getMarketContext.mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValueOnce(context());
    render(<PricingDesk />);
    fireEvent.click(await screen.findByRole("button", { name: "1 Suggestions" }));
    fireEvent.click(await screen.findByRole("button", { name: rowTitled("Grand Hall — Evening") }));
    fireEvent.click(screen.getByRole("button", { name: /^Market context/u }));
    expect(await screen.findByText("The figures could not be read. The suggestion is unaffected.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("£130 a head, at least 150 guests")).toBeTruthy();
  });
});

describe("changing a venue in the set", () => {
  const SEEN_REASON = "The only rival that publishes headline prices on its own site.";
  const THEIR_PAGE = "https://grandcentral.vocohotels.com/weddings/";

  async function openChange(): Promise<void> {
    await openWatch(2);
    fireEvent.click(await screen.findByRole("button", { name: rowTitled("voco Grand Central") }));
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
  }

  it("sends only the reason the manager changed, with what they saw of it, never the address from the form's old copy", async () => {
    mocks.changeCompetitor.mockResolvedValue({ checkReset: false, watch: watch({ competitors: [competitor({ reason: "Large hotel weddings." }), ART] }) });
    await openChange();
    fireEvent.change(screen.getByLabelText("Why it is in the set"), { target: { value: "Large hotel weddings." } });
    fireEvent.click(screen.getByRole("button", { name: "Save the change" }));
    await waitFor(() => {
      expect(mocks.changeCompetitor).toHaveBeenCalledWith(VENUE, VOCO, { reason: "Large hotel weddings.", seen: { reason: SEEN_REASON } });
    });
    expect(await screen.findByText("Saved voco Grand Central.")).toBeTruthy();
  });

  it("keeps the reason typed beside a colleague's, takes the page they set, and saves once pressed again", async () => {
    const theirs = competitor({
      reason: "Hotel weddings for 150 and more.", pricePageUrl: THEIR_PAGE,
      pageCheck: { ...competitor().pageCheck, allowedAt: "2026-10-17T13:30:00.000Z", allowedByName: "Moira Stewart" },
    });
    mocks.changeCompetitor
      .mockRejectedValueOnce(new ApiError(409, "This venue was changed elsewhere after it was opened here, so nothing was saved.",
        "COMPETITOR_CHANGED_SINCE_SEEN", { fields: ["reason"], changedAt: "2026-10-17T13:32:00.000Z", watch: watch({ competitors: [theirs, ART] }) }))
      .mockResolvedValueOnce({ checkReset: false, watch: watch({ competitors: [competitor({ ...theirs, reason: "Large hotel weddings." }), ART] }) });
    await openChange();
    fireEvent.change(screen.getByLabelText("Why it is in the set"), { target: { value: "Large hotel weddings." } });
    fireEvent.click(screen.getByRole("button", { name: "Save the change" }));

    expect(await screen.findByText(/^This venue was changed elsewhere (at|on) [^,]*14:32, so nothing was saved\. The saved version is shown beside yours\.$/u)).toBeTruthy();
    expect(screen.getByTestId("competitor-reason-elsewhere").textContent).toBe("Saved elsewhere: Hotel weddings for 150 and more.");
    expect(screen.getByLabelText<HTMLTextAreaElement>("Why it is in the set").value).toBe("Large hotel weddings.");
    // The page the person left alone is the colleague's now, and is never sent back.
    expect(screen.getByLabelText<HTMLInputElement>("The page with their prices, on that website (optional)").value).toBe(THEIR_PAGE);
    expect(screen.queryByTestId("competitor-pricePageUrl-elsewhere")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save the change" }));
    await waitFor(() => {
      expect(mocks.changeCompetitor).toHaveBeenLastCalledWith(VENUE, VOCO, { reason: "Large hotel weddings.", seen: { reason: "Hotel weddings for 150 and more." } });
    });
    expect(await screen.findByText("Saved voco Grand Central.")).toBeTruthy();
  });

  it("names a page cleared elsewhere as left blank", async () => {
    const theirs = competitor({ pricePageUrl: null });
    mocks.changeCompetitor.mockRejectedValueOnce(new ApiError(409, "This venue was changed elsewhere after it was opened here, so nothing was saved.",
      "COMPETITOR_CHANGED_SINCE_SEEN", { fields: ["pricePageUrl"], changedAt: "2026-10-17T13:32:00.000Z", watch: watch({ competitors: [theirs, ART] }) }));
    await openChange();
    fireEvent.change(screen.getByLabelText("The page with their prices, on that website (optional)"), { target: { value: "https://grandcentral.vocohotels.com/prices/" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the change" }));
    expect((await screen.findByTestId("competitor-pricePageUrl-elsewhere")).textContent).toBe("Saved elsewhere: left blank");
    expect(mocks.changeCompetitor).toHaveBeenCalledWith(VENUE, VOCO, {
      pricePageUrl: "https://grandcentral.vocohotels.com/prices/", seen: { pricePageUrl: "https://grandcentral.vocohotels.com/wedding-packages/" },
    });
  });

  it("reads the watch when a refusal carries no details, and shows what was saved beside the words", async () => {
    const theirs = competitor({ reason: "Hotel weddings for 150 and more." });
    mocks.getCompetitorWatch.mockResolvedValueOnce(watch({ competitors: [competitor({ captures: [capture()] }), ART] }))
      .mockResolvedValue(watch({ competitors: [theirs, ART] }));
    mocks.changeCompetitor.mockRejectedValueOnce(new ApiError(409, "This venue was changed elsewhere after it was opened here, so nothing was saved.",
      "COMPETITOR_CHANGED_SINCE_SEEN"));
    await openChange();
    fireEvent.change(screen.getByLabelText("Why it is in the set"), { target: { value: "Large hotel weddings." } });
    fireEvent.click(screen.getByRole("button", { name: "Save the change" }));
    expect(await screen.findByText("This venue was changed elsewhere, so nothing was saved. The saved version is shown beside yours.")).toBeTruthy();
    expect(screen.getByTestId("competitor-reason-elsewhere").textContent).toBe("Saved elsewhere: Hotel weddings for 150 and more.");
    expect(screen.getByLabelText<HTMLTextAreaElement>("Why it is in the set").value).toBe("Large hotel weddings.");
  });

  it("ties each Saved elsewhere hint to the field it speaks of, so the field says it when it is read", async () => {
    const theirs = competitor({
      name: "voco Grand Central Hotel", website: "https://www.vocohotels.com", pricePageUrl: null, tier: "secondary",
      reason: "Hotel weddings for 150 and more.",
    });
    mocks.changeCompetitor.mockRejectedValueOnce(new ApiError(409, "This venue was changed elsewhere after it was opened here, so nothing was saved.",
      "COMPETITOR_CHANGED_SINCE_SEEN", {
        fields: ["name", "website", "pricePageUrl", "tier", "reason"], changedAt: "2026-10-17T13:32:00.000Z", watch: watch({ competitors: [theirs, ART] }),
      }));
    await openChange();
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Grand Central" } });
    fireEvent.change(screen.getByLabelText("Their website"), { target: { value: "https://grandcentral.vocohotels.com/hotel" } });
    fireEvent.change(screen.getByLabelText("The page with their prices, on that website (optional)"), { target: { value: THEIR_PAGE } });
    fireEvent.click(screen.getByRole("radio", { name: "Secondary" }));
    fireEvent.change(screen.getByLabelText("Why it is in the set"), { target: { value: "Large hotel weddings." } });
    fireEvent.click(screen.getByRole("button", { name: "Save the change" }));
    await screen.findByTestId("competitor-reason-elsewhere");

    const described = (control: HTMLElement): string => (control.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id !== "")
      .map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    expect(described(screen.getByRole("textbox", { name: "Name" }))).toBe("Saved elsewhere: voco Grand Central Hotel");
    expect(described(screen.getByLabelText("Their website"))).toBe("Saved elsewhere: https://www.vocohotels.com");
    expect(described(screen.getByLabelText("The page with their prices, on that website (optional)"))).toBe("Saved elsewhere: left blank");
    // Both chose Secondary, so there is nothing of a colleague's to set beside it.
    expect(described(screen.getByRole("group", { name: "In the set as" }))).toBe("");
    expect(described(screen.getByLabelText("Why it is in the set"))).toBe("Saved elsewhere: Hotel weddings for 150 and more.");
  });

  it("sends nothing when the form is saved as it was opened", async () => {
    await openChange();
    fireEvent.click(screen.getByRole("button", { name: "Save the change" }));
    expect(mocks.changeCompetitor).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Save the change" })).toBeNull();
  });
});
