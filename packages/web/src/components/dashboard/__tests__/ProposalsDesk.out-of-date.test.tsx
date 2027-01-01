import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within, type BoundFunctions, type queries } from "@testing-library/react";
import type { BroughtAlong, HeldDays } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { resetTradesHallVenueReads } from "../../../hooks/use-trades-hall-venue.js";
import { ProposalsDesk } from "../ProposalsDesk.js";
import { forgetProposalMemory } from "../proposals/proposal-memory.js";

// ---------------------------------------------------------------------------
// The Proposals desk and a proposal whose booking was moved after it was sent
// (T-948): marked in the ledger and in its panel until a version for the day
// the hall is held has been sent, with the way to write one, and with its deal
// brought along first where that still says the old day.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  listProposalDesk: vi.fn(), getDeskProposal: vi.fn(), getLatestProposalVersion: vi.fn(), getProposalNextVersion: vi.fn(),
  getProposalHistory: vi.fn(), getProposalComments: vi.fn(), transitionProposal: vi.fn(), listSpaces: vi.fn(), getVenue: vi.fn(), bringDatesAlong: vi.fn(),
}));

vi.mock("../../../api/proposals.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/proposals.js")>(),
  listProposalDesk: mocks.listProposalDesk, getDeskProposal: mocks.getDeskProposal, getLatestProposalVersion: mocks.getLatestProposalVersion,
  getProposalNextVersion: mocks.getProposalNextVersion, getProposalHistory: mocks.getProposalHistory, getProposalComments: mocks.getProposalComments,
  transitionProposal: mocks.transitionProposal,
}));
vi.mock("../../../api/diary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/diary.js")>(), bringDatesAlong: mocks.bringDatesAlong,
}));
vi.mock("../../../api/spaces.js", () => ({ listSpaces: mocks.listSpaces, getVenue: mocks.getVenue }));
vi.mock("../../../api/deposits.js", () => ({
  getProposalDeposit: vi.fn(() => Promise.resolve({ availability: "off", requests: [] })), requestProposalDeposit: vi.fn(), cancelProposalDeposit: vi.fn(),
}));
vi.mock("../../../api/payments.js", () => ({
  getProposalPayments: vi.fn(() => Promise.resolve({
    today: "2027-02-10", open: true, acceptedTotalMinor: 250_000, currency: "GBP", receivedMinor: 0, givenBackMinor: 0, heldMinor: 0, payments: [],
  })), recordProposalPayment: vi.fn(), reverseProposalPayment: vi.fn(),
}));
vi.mock("../../../api/contracts.js", () => ({
  getProposalContract: vi.fn(() => Promise.resolve({ acceptedVersion: null, clientEmail: null, versions: [] })), prepareProposalContract: vi.fn(),
}));
vi.mock("../../../api/agreements.js", () => ({
  getProposalAgreement: vi.fn(() => Promise.resolve({ today: "2027-02-10", agreement: null, toRecord: null, venueTerms: null, recorded: [] })),
  recordProposalSignature: vi.fn(), withdrawProposalSignature: vi.fn(),
}));
vi.mock("../../../hooks/use-ai-drafts-available.js", () => ({ useAIDraftsAvailable: (): boolean => false, markAIDraftsUnavailable: vi.fn() }));
vi.mock("../../../api/pricing.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/pricing.js")>(), listPricingRules: vi.fn(() => Promise.resolve([])),
}));
vi.mock("../../../api/proposal-templates.js", () => ({
  listProposalTemplates: vi.fn(() => Promise.resolve([])), createProposalTemplate: vi.fn(), replaceProposalTemplate: vi.fn(),
  removeProposalTemplate: vi.fn(), restoreProposalTemplate: vi.fn(), getProposalEvent: vi.fn(() => Promise.reject(new Error("not in this test"))),
}));

const VENUE = "00000000-0000-4000-8000-000000000001";
const DEAL = "00000000-0000-4000-8000-0000000000d1";
const ENQUIRY = "00000000-0000-4000-8000-0000000000e1";
const BOOKING = "00000000-0000-4000-8000-0000000000c1";
const authState = vi.hoisted(() => ({
  user: { id: "u1", role: "staff", platformRole: "none" as const, venueId: "00000000-0000-4000-8000-000000000001", email: "staff@example.test", name: "Morag Reid" },
}));
vi.mock("../../../stores/auth-store.js", () => ({
  useAuthStore: Object.assign(
    (selector: (state: { user: typeof authState.user }) => unknown): unknown => selector({ user: authState.user }),
    { getState: (): { user: typeof authState.user } => ({ user: authState.user }) },
  ),
}));

type Row = Record<string, unknown>;
type Panel = BoundFunctions<typeof queries>;
const NOW = "2027-02-10T10:00:00.000Z";
const SATURDAY = "2027-03-13", FRIDAY = "2027-03-12";
const days = (from: string, to = from): HeldDays => ({ from, to });
const MARK = "Out of date: made for Saturday 13 March, the hall is held for Friday 12 March.";
const mark = (of: Row = {}): Row => ({
  madeFor: SATURDAY, heldOn: [days(FRIDAY)], bookingId: BOOKING, takesFrom: { record: "deal", id: DEAL, day: FRIDAY }, readsIt: false, ...of,
});
const BEHIND = { takesFrom: { record: "deal", id: DEAL, day: SATURDAY } };

function sent(overrides: Row = {}): Row {
  return {
    id: "p1", venueId: VENUE, opportunityId: DEAL, enquiryId: ENQUIRY, configurationId: null, title: "A spring wedding", status: "sent",
    currentVersion: 1, sentVersion: 1, shareCode: null, sentAt: "2027-02-02T10:00:00.000Z", createdBy: "u1", createdAt: "2027-02-01T09:00:00.000Z",
    updatedAt: "2027-02-02T10:00:00.000Z", deletedAt: null, dealTitle: "Grant wedding", clientName: "Ailsa Grant", eventDate: FRIDAY,
    guestCount: 120, eventType: "wedding", latestTotalMinor: null, latestCurrency: null, linkOpen: true, outOfDate: mark(), ...overrides,
  };
}

let existing: Row[] = [];
const change = (to: Row): Row => {
  existing = existing.map((row) => row["id"] === "p1" ? { ...row, ...to } : row);
  return existing.find((row) => row["id"] === "p1") ?? {};
};

const row = (id = "p1"): Promise<HTMLElement> => screen.findByTestId(`proposal-row-${id}`);

async function open(): Promise<Panel> {
  fireEvent.click(await row());
  const heading = await screen.findByRole("heading", { level: 2, name: "A spring wedding" });
  await waitFor(() => { expect(document.activeElement).toBe(heading); });
  const panel = heading.closest("section");
  if (panel === null) throw new Error("No panel");
  return within(panel);
}

const day = (panel: Panel): Panel => within(panel.getByTestId("made-for-another-day"));
const words = (element: HTMLElement): string => element.textContent ?? "";

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset();
  resetTradesHallVenueReads();
  forgetProposalMemory();
  authState.user = { ...authState.user, role: "staff" };
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  existing = [sent()];
  mocks.listProposalDesk.mockImplementation(() => Promise.resolve({ rows: existing, total: existing.length, statusCounts: {} }));
  mocks.getDeskProposal.mockImplementation((id: string) => Promise.resolve(existing.find((one) => one["id"] === id)));
  mocks.getLatestProposalVersion.mockImplementation(() => Promise.resolve({
    id: "version-1", proposalId: "p1", version: Number(existing[0]?.["currentVersion"] ?? 1), sourceHash: "a".repeat(64), createdBy: "u1", createdAt: "2027-02-01T09:00:00.000Z",
    payload: { schemaVersion: "venviewer.proposal-version.v1", title: "A spring wedding", clientMessage: null, configurationId: null, layoutRevision: null, capacityNote: null, quote: null },
  }));
  mocks.getProposalNextVersion.mockRejectedValue(new ApiError(404, "Not found", "NOT_FOUND"));
  mocks.getProposalHistory.mockResolvedValue([]);
  mocks.getProposalComments.mockResolvedValue([]);
  mocks.listSpaces.mockResolvedValue([]);
  mocks.getVenue.mockResolvedValue({ id: VENUE, slug: "trades-hall-glasgow", name: "Trades Hall" });
  mocks.transitionProposal.mockImplementation((_id: string, status: string) => Promise.resolve(change({ status })));
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query === "(min-width: 1180px)" || query === "(pointer: fine)", media: query, onchange: null,
    addListener: () => undefined, removeListener: () => undefined,
    addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false,
  }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the mark on the proposals desk", () => {
  it("is in the row, for the eye and in what the row is called, and at the head of the panel", async () => {
    existing = [sent(), sent({ id: "p2", title: "A summer dinner", outOfDate: null }), sent({ id: "p3", title: "From an API before the mark", outOfDate: undefined })];
    render(<ProposalsDesk />);
    expect(words(within(await row()).getByTestId("out-of-date-mark"))).toBe(MARK);
    expect((await row()).getAttribute("aria-label")).toContain(`, ${MARK.slice(0, -1)}, `);
    for (const id of ["p2", "p3"]) {
      expect(within(await row(id)).queryByTestId("out-of-date-mark")).toBeNull();
      expect((await row(id)).getAttribute("aria-label")).not.toContain("Out of date");
    }
    expect(words(day(await open()).getByTestId("out-of-date-mark"))).toBe(MARK);
  });

  it("is not there for a proposal that stands on the day the hall is held", async () => {
    existing = [sent({ outOfDate: null })];
    render(<ProposalsDesk />);
    expect((await open()).queryByTestId("made-for-another-day")).toBeNull();
  });
});

describe("writing a new version of one that is with its client", () => {
  it("says what it does before it is done, records why, and goes to where the version is written", async () => {
    render(<ProposalsDesk />);
    const panel = await open();
    expect(words(day(panel).getByTestId("takes-day"))).toBe("A version written now is for Friday 12 March.");
    fireEvent.click(day(panel).getByRole("button", { name: "Write a new version…" }));
    const asked = within(day(panel).getByRole("group", { name: "Start version 2 of this proposal?" }));
    expect(asked.getByText(/^The proposal is marked as changes asked for\. You can write the next version here\. Until you send it, their link shows version 1, on hold\./u)).toBeDefined();
    // What a client reads who has asked for nothing, told before the press.
    expect(words(day(panel).getByTestId("client-reads-hold"))).toBe("Their page says until then: “Changes were asked for on this version. The venue team will send the next one.”");
    expect(mocks.transitionProposal).not.toHaveBeenCalled();
    const go = asked.getByRole("button", { name: "Start version 2" });
    go.focus();
    fireEvent.click(go);
    await waitFor(() => { expect(document.activeElement).toBe(panel.getByTestId("composer-start")); });
    expect(mocks.transitionProposal.mock.calls).toEqual([["p1", "changes_requested", {
      note: "Made for Saturday 13 March. The hall is held for Friday 12 March now.", version: 1,
    }]]);
    // The client still has the version for the 13th, so the mark stands, and the button goes straight there.
    expect(words(day(panel).getByTestId("out-of-date-mark"))).toBe(MARK);
    panel.getByRole("heading", { level: 2 }).focus();
    fireEvent.click(day(panel).getByRole("button", { name: "Write a new version" }));
    expect(document.activeElement).toBe(panel.getByTestId("composer-start"));
    expect(mocks.transitionProposal).toHaveBeenCalledTimes(1);
  });

  it("says nothing of the client's page where its link is closed", async () => {
    existing = [sent({ linkOpen: false })];
    render(<ProposalsDesk />);
    const panel = await open();
    fireEvent.click(day(panel).getByTestId("write-new-version"));
    expect(day(panel).queryByTestId("client-reads-hold")).toBeNull();
  });

  it("can be put away, with focus back on its button", async () => {
    render(<ProposalsDesk />);
    const panel = await open();
    fireEvent.click(day(panel).getByTestId("write-new-version"));
    fireEvent.click(day(panel).getByRole("button", { name: "Not yet" }));
    expect(day(panel).queryByTestId("new-version-confirm")).toBeNull();
    expect(document.activeElement).toBe(day(panel).getByTestId("write-new-version"));
  });

  it("says beside the press that it did not go through, or that nobody can tell", async () => {
    mocks.transitionProposal.mockRejectedValueOnce(new ApiError(400, "No", "VALIDATION_ERROR")).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<ProposalsDesk />);
    const panel = await open();
    fireEvent.click(day(panel).getByTestId("write-new-version"));
    fireEvent.click(day(panel).getByTestId("new-version-start"));
    expect(words(await day(panel).findByRole("alert"))).toBe("That did not go through. The proposal is as it was.");
    fireEvent.click(day(panel).getByTestId("new-version-start"));
    await waitFor(() => {
      expect(words(day(panel).getByRole("alert"))).toBe("We could not confirm whether that went through. The proposal, read again just now, has not moved, so you can press it again.");
    });
    // Its own question is open still, and nothing is said under the next step.
    expect(day(panel).getByTestId("new-version-confirm")).toBeDefined();
    expect(panel.getAllByRole("alert")).toHaveLength(1);
  });

  it("says that a version written since is still to be sent", async () => {
    existing = [sent({ status: "changes_requested", currentVersion: 2 })];
    render(<ProposalsDesk />);
    const panel = await open();
    expect(words(day(panel).getByTestId("written-not-sent"))).toBe("Version 2 is written and not sent yet. This goes once a version for Friday 12 March has been sent.");
    expect(day(panel).queryByTestId("write-new-version")).toBeNull();
  });

  it("names the day of several that its deal says for the version that is still to be sent, and none where that says no such day", async () => {
    const heldOn = [days("2027-03-19", "2027-03-20")];
    for (const [says, goes] of [["2027-03-20", "Saturday 20 March"], [SATURDAY, "a day the hall is held"]] as const) {
      existing = [sent({ status: "changes_requested", currentVersion: 2, outOfDate: mark({ heldOn, takesFrom: { record: "deal", id: DEAL, day: says } }) })];
      const view = render(<ProposalsDesk />);
      expect(words(day(await open()).getByTestId("written-not-sent"))).toBe(`Version 2 is written and not sent yet. This goes once a version for ${goes} has been sent.`);
      view.unmount();
    }
  });

  it("is offered too where the hall is held on its day still and its deal has gone to another", async () => {
    existing = [sent({ eventDate: "2027-03-14", outOfDate: mark({ heldOn: [days(SATURDAY, "2027-03-14")], takesFrom: { record: "deal", id: DEAL, day: "2027-03-14" } }) })];
    render(<ProposalsDesk />);
    expect(words(within(await row()).getByTestId("out-of-date-mark"))).toBe("Made for Saturday 13 March. Its deal now says Sunday 14 March.");
    const panel = await open();
    expect(words(day(panel).getByTestId("takes-day"))).toBe("A version written now is for Sunday 14 March.");
    expect(day(panel).queryByTestId("bring-record")).toBeNull();
    fireEvent.click(day(panel).getByTestId("write-new-version"));
    fireEvent.click(day(panel).getByTestId("new-version-start"));
    await waitFor(() => { expect(mocks.transitionProposal.mock.calls).toEqual([["p1", "changes_requested", { note: "Made for Saturday 13 March. Its deal now says Sunday 14 March.", version: 1 }]]); });
  });

  it("is offered only once its deal is put right, where the client's version is right and the deal says a day no hall is held on", async () => {
    const goneTo = { heldOn: [days(SATURDAY)], takesFrom: { record: "deal", id: DEAL, day: "2027-03-20" } };
    existing = [sent({ eventDate: "2027-03-20", outOfDate: mark(goneTo) })];
    mocks.bringDatesAlong.mockImplementation(() => { change({ eventDate: SATURDAY, outOfDate: null }); return Promise.resolve({ brought: { enquiryIds: [], dealIds: [DEAL] }, left: [] }); });
    const view = render(<ProposalsDesk />);
    const panel = await open();
    expect(words(day(panel).getByTestId("out-of-date-mark"))).toBe("Made for Saturday 13 March. Its deal now says Saturday 20 March.");
    expect(words(day(panel).getByTestId("takes-day"))).toBe("A version written now would be for Saturday 20 March, and no hall is held then.");
    expect(day(panel).queryByTestId("write-new-version")).toBeNull();
    fireEvent.click(day(panel).getByRole("button", { name: "Bring the deal to 13 March" }));
    expect(mocks.bringDatesAlong.mock.calls).toEqual([[BOOKING, { eventDays: [days(SATURDAY)], from: "2027-03-20", to: SATURDAY, enquiryIds: [], dealIds: [DEAL] }]]);
    await waitFor(() => { expect(panel.queryByTestId("out-of-date-mark")).toBeNull(); });
    expect(words(day(panel).getByTestId("dates-brought"))).toBe("The deal is now on Saturday 13 March.");
    view.unmount();
    // One taken back in hand: no version written since takes this mark away, and none is asked for.
    for (const [currentVersion, said] of [[2, "Version 2 is written and not sent yet."], [1, null]] as const) {
      existing = [sent({ status: "changes_requested", currentVersion, outOfDate: mark(goneTo) })];
      const again = render(<ProposalsDesk />);
      const its = day(await open());
      const note = its.queryByTestId("written-not-sent");
      expect([note === null ? null : words(note), its.queryByTestId("write-new-version")]).toEqual([said, null]);
      again.unmount();
    }
  });

  it("names an accepted one the same way, and offers no version of it", async () => {
    existing = [sent({ status: "accepted", outOfDate: mark(BEHIND) })];
    render(<ProposalsDesk />);
    const panel = await open();
    expect(words(day(panel).getByTestId("out-of-date-mark"))).toBe(MARK);
    expect(words(day(panel).getByTestId("takes-day"))).toBe("Its deal still says Saturday 13 March.");
    expect(day(panel).queryByTestId("write-new-version")).toBeNull();
    expect(day(panel).getByRole("button", { name: "Bring the deal to 12 March" })).toBeDefined();
  });
});

describe("a deal that still says the old day", () => {
  const ASKED = { eventDays: [days(FRIDAY)], from: SATURDAY, to: FRIDAY, enquiryIds: [], dealIds: [DEAL] };
  const DONE: BroughtAlong = { brought: { enquiryIds: [], dealIds: [DEAL] }, left: [] };
  const BRING = "Bring the deal to 12 March";

  it("is said before a version is written from it, and brought along with one press, once", async () => {
    existing = [sent({ eventDate: SATURDAY, outOfDate: mark(BEHIND) })];
    let answer: (value: BroughtAlong) => void = () => undefined;
    mocks.bringDatesAlong.mockReturnValue(new Promise<BroughtAlong>((resolve) => { answer = resolve; }));
    render(<ProposalsDesk />);
    const panel = await open();
    expect(words(day(panel).getByTestId("takes-day"))).toBe("Its deal still says Saturday 13 March, so a version written now would be for that day too.");
    const button = day(panel).getByRole("button", { name: BRING });
    button.focus();
    // Pressed twice before the page is drawn again, and once more after.
    act(() => { button.click(); button.click(); });
    fireEvent.click(day(panel).getByRole("button", { name: "Bringing the deal to 12 March" }));
    expect(mocks.bringDatesAlong.mock.calls).toEqual([[BOOKING, ASKED]]);
    change({ eventDate: FRIDAY, outOfDate: mark() });
    await act(async () => { answer(DONE); await Promise.resolve(); });
    expect(words(await day(panel).findByTestId("dates-brought"))).toBe("The deal is now on Friday 12 March.");
    await waitFor(() => { expect(words(day(panel).getByTestId("takes-day"))).toBe("A version written now is for Friday 12 March."); });
    expect(day(panel).queryByTestId("bring-record")).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(day(panel).getByTestId("dates-brought")); });
  });

  it("claims neither yes nor no when no answer comes, and lets it be once it reads as done", async () => {
    existing = [sent({ eventDate: SATURDAY, outOfDate: mark(BEHIND) })];
    mocks.bringDatesAlong.mockRejectedValueOnce(new ApiError(0, "Network error", "NETWORK_ERROR"))
      .mockImplementationOnce(() => { change({ eventDate: FRIDAY, outOfDate: mark() }); return Promise.reject(new ApiError(0, "Network error", "NETWORK_ERROR")); });
    render(<ProposalsDesk />);
    const panel = await open();
    fireEvent.click(day(panel).getByRole("button", { name: BRING }));
    expect(words(await day(panel).findByRole("alert"))).toBe(
      "No answer came back, so it is not known whether the dates were changed. Press again: they are changed once, however often you press.");
    fireEvent.click(day(panel).getByRole("button", { name: BRING }));
    await waitFor(() => { expect(words(day(panel).getByTestId("takes-day"))).toBe("A version written now is for Friday 12 March."); });
    expect(day(panel).queryByRole("alert")).toBeNull();
  });

  it("says when the booking has been moved again, and reads the proposal once more", async () => {
    existing = [sent({ eventDate: SATURDAY, outOfDate: mark(BEHIND) })];
    mocks.bringDatesAlong.mockImplementation(() => {
      change({ outOfDate: mark({ ...BEHIND, heldOn: [days("2027-03-11")] }) });
      return Promise.reject(new ApiError(409, "moved", "BOOKING_MOVED_AGAIN", { held: days("2027-03-11"), eventDays: [days("2027-03-11")] }));
    });
    render(<ProposalsDesk />);
    const panel = await open();
    fireEvent.click(day(panel).getByRole("button", { name: BRING }));
    expect(words(await day(panel).findByRole("alert"))).toBe("This booking has been moved again and is now on Thursday 11 March, so nothing was changed.");
    expect(await day(panel).findByRole("button", { name: "Bring the deal to 11 March" })).toBeDefined();
  });

  it("warns that the client of an older version reads the deal's date, and keeps the word of what was done when the mark goes", async () => {
    existing = [sent({ eventDate: SATURDAY, outOfDate: mark({ ...BEHIND, readsIt: true }) })];
    mocks.bringDatesAlong.mockImplementation(() => { change({ eventDate: FRIDAY, outOfDate: null }); return Promise.resolve(DONE); });
    render(<ProposalsDesk />);
    const panel = await open();
    expect(words(day(panel).getByTestId("reads-record"))).toBe("The proposal sent on 2 February shows the deal’s date. If you move the deal, its client reads 12 March.");
    fireEvent.click(day(panel).getByRole("button", { name: BRING }));
    await waitFor(() => { expect(panel.queryByTestId("out-of-date-mark")).toBeNull(); });
    expect(words(day(panel).getByTestId("dates-brought"))).toBe("The deal is now on Friday 12 March.");
  });

  it("asks which day the wedding is on where the booking stands on several, and brings the deal to the day pressed", async () => {
    const heldOn = [days("2027-03-19", "2027-03-20")];
    existing = [sent({ eventDate: SATURDAY, outOfDate: mark({ ...BEHIND, heldOn, readsIt: true }) })];
    mocks.bringDatesAlong.mockImplementation(() => { change({ eventDate: "2027-03-20", outOfDate: null }); return Promise.resolve(DONE); });
    render(<ProposalsDesk />);
    const panel = await open();
    expect(words(day(panel).getByTestId("out-of-date-mark"))).toBe("Out of date: made for Saturday 13 March, the hall is held from Friday 19 to Saturday 20 March.");
    expect(words(day(panel).getByTestId("reads-record"))).toBe("The proposal sent on 2 February shows the deal’s date. If you move the deal, its client reads the day you choose.");
    const question = within(day(panel).getByRole("group", { name: "Which day is it now?" }));
    expect(question.getAllByRole("button").map(words)).toEqual(["Friday 19 March", "Saturday 20 March"]);
    fireEvent.click(question.getByRole("button", { name: "Saturday 20 March" }));
    expect(mocks.bringDatesAlong.mock.calls).toEqual([[BOOKING, { eventDays: heldOn, from: SATURDAY, to: "2027-03-20", enquiryIds: [], dealIds: [DEAL] }]]);
    await waitFor(() => { expect(words(day(panel).getByTestId("dates-brought"))).toBe("The deal is now on Saturday 20 March."); });
  });

  it("is picked from a list where the booking stands on more than four, with nothing picked beforehand", async () => {
    const heldOn = [days("2027-03-15", "2027-03-19")];
    existing = [sent({ eventDate: SATURDAY, outOfDate: mark({ ...BEHIND, heldOn }) })];
    mocks.bringDatesAlong.mockResolvedValue(DONE);
    render(<ProposalsDesk />);
    const question = within(day(await open()).getByRole("group", { name: "Which day is it now?" }));
    const list = question.getByRole<HTMLSelectElement>("combobox", { name: "Which day is it now?" });
    expect([list.value, within(list).getAllByRole("option").map(words)]).toEqual(["", ["Pick a day", "Monday 15 March", "Tuesday 16 March", "Wednesday 17 March", "Thursday 18 March", "Friday 19 March"]]);
    expect(question.queryByRole("button")).toBeNull();
    fireEvent.change(list, { target: { value: "2027-03-17" } });
    expect(mocks.bringDatesAlong).not.toHaveBeenCalled();
    fireEvent.click(question.getByRole("button", { name: "Bring the deal to 17 March" }));
    expect(mocks.bringDatesAlong.mock.calls).toEqual([[BOOKING, { eventDays: heldOn, from: SATURDAY, to: "2027-03-17", enquiryIds: [], dealIds: [DEAL] }]]);
  });

  it("is asked about too where two bookings of the event stand on two days", async () => {
    const heldOn = [days(FRIDAY), days("2027-03-20")];
    existing = [sent({ outOfDate: mark({ ...BEHIND, heldOn }) })];
    mocks.bringDatesAlong.mockResolvedValue(DONE);
    render(<ProposalsDesk />);
    const question = within(day(await open()).getByRole("group", { name: "Which day is it now?" }));
    expect(question.getAllByRole("button").map(words)).toEqual(["Friday 12 March", "Saturday 20 March"]);
    fireEvent.click(question.getByRole("button", { name: "Saturday 20 March" }));
    expect(mocks.bringDatesAlong.mock.calls).toEqual([[BOOKING, { eventDays: heldOn, from: SATURDAY, to: "2027-03-20", enquiryIds: [], dealIds: [DEAL] }]]);
  });

  it("is only said where the event is on a day that is not among those the hall is held", async () => {
    existing = [sent({ outOfDate: mark({ ...BEHIND, bookingId: null }) })];
    render(<ProposalsDesk />);
    const panel = await open();
    expect(words(day(panel).getByTestId("takes-day"))).toBe("Its deal still says Saturday 13 March, so a version written now would be for that day too.");
    expect(day(panel).queryByTestId("bring-record")).toBeNull();
  });

  it("is brought along from a third day as well, one that neither the version nor the hall is on", async () => {
    existing = [sent({ outOfDate: mark({ takesFrom: { record: "deal", id: DEAL, day: "2027-04-05" } }) })];
    mocks.bringDatesAlong.mockResolvedValue(DONE);
    render(<ProposalsDesk />);
    const panel = await open();
    expect(words(day(panel).getByTestId("takes-day"))).toBe("Its deal says Monday 5 April, so a version written now would be for that day.");
    fireEvent.click(day(panel).getByRole("button", { name: BRING }));
    expect(mocks.bringDatesAlong.mock.calls).toEqual([[BOOKING, { ...ASKED, from: "2027-04-05" }]]);
  });

  it("offers an enquiry's date only to somebody who may move the booking", async () => {
    const ofEnquiry = { takesFrom: { record: "enquiry", id: ENQUIRY, day: SATURDAY } };
    existing = [sent({ opportunityId: null, outOfDate: mark(ofEnquiry) })];
    const view = render(<ProposalsDesk />);
    expect(day(await open()).getByRole("button", { name: "Bring the enquiry to 12 March" })).toBeDefined();
    view.unmount();
    authState.user = { ...authState.user, role: "sales" };
    render(<ProposalsDesk />);
    const panel = await open();
    expect(words(day(panel).getByTestId("takes-day"))).toBe("Its enquiry still says Saturday 13 March, so a version written now would be for that day too.");
    expect(day(panel).queryByTestId("bring-record")).toBeNull();
  });
});
