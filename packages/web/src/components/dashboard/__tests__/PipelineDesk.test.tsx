import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within, type BoundFunctions, type queries } from "@testing-library/react";
import { Profiler, StrictMode } from "react";
import { ApiError } from "../../../api/client.js";
import { readByTheClockOf } from "../../../lib/venue-zone.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { PipelineDesk } from "../PipelineDesk.js";
import { proposalStatusWords } from "../clients/clients-desk-format.js";
import { forgetNoteRecords, noteKept, openRecord } from "../notes/note-records.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { ToastContainer } from "../../shared/ToastContainer.js";
import { giveExpected, numbersReading, numbersWritten } from "../../../test/event-numbers.js";
import { forgetUnsentWords } from "../../../lib/unsent-words.js";

// ---------------------------------------------------------------------------
// The pipeline desk (roadmap X1): open deals by when their next step is due,
// the live stages on the copper plane with what they are worth, and one deal
// in the forest panel with the one next step its stage allows. Closing a deal
// asks why; every failure says what is and is not true afterwards.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  addFollowUpTask: vi.fn(),
  addOpportunityActivity: vi.fn(),
  createOpportunity: vi.fn(),
  createProposal: vi.fn(),
  getOpportunity: vi.fn(),
  getPipeline: vi.fn(),
  updateFollowUpTaskStatus: vi.fn(),
  updateOpportunity: vi.fn(),
}));

vi.mock("../../../api/crm.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/crm.js")>(),
  addFollowUpTask: mocks.addFollowUpTask,
  addOpportunityActivity: mocks.addOpportunityActivity,
  createOpportunity: mocks.createOpportunity,
  getOpportunity: mocks.getOpportunity,
  getPipeline: mocks.getPipeline,
  updateFollowUpTaskStatus: mocks.updateFollowUpTaskStatus,
  updateOpportunity: mocks.updateOpportunity,
}));

vi.mock("../../../api/proposals.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/proposals.js")>(),
  createProposal: mocks.createProposal,
}));

// Who won a lost deal is chosen from the venue's competitor set (the
// competitor watch); its names come from here.
const competitorNames = vi.hoisted(() => vi.fn());
vi.mock("../../../api/competitor-watch.js", () => ({ getCompetitorNames: competitorNames }));

// What a page does with an event's guest numbers, changed on it (T-1081).
const eventNumbers = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("../../../api/events.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/events.js")>(),
  getEventNumbers: eventNumbers.get,
  setEventNumbers: eventNumbers.set,
}));

// The person signed in goes through the real auth store, which tells the
// notices who they are.
const STAFF = { id: "u1", role: "staff", platformRole: "none" as const, venueId: "v1" as string | null, email: "", name: "Catherine Tait" };

/** 11:00 in Glasgow on Friday 2 October 2026. */
const NOW = "2026-10-02T10:00:00.000Z";

/** What a move says it saw of the deal's step and its date, which it replaces. */
const SEEN_STEP = { nextAction: "Confirm the date and numbers", nextActionDueAt: "2026-10-02T12:00:00.000Z" };

function deal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "opp1", venueId: "v1", clientAccountId: "acct1", primaryContactId: "contact1", sourceEnquiryId: "enq1", ownerUserId: "u1",
    title: "Henderson wedding", stage: "new", eventType: "wedding", preferredDate: "2027-06-05", guestCount: 160,
    estimatedValueMinor: 1_840_000, currency: "GBP", nextAction: "Confirm the date and numbers", nextActionDueAt: "2026-10-02T12:00:00.000Z",
    createdAt: "2026-09-20T09:00:00.000Z", updatedAt: "2026-09-30T09:00:00.000Z", closedAt: null, deletedAt: null,
    contactName: "Ailsa Henderson",
    ...overrides,
  };
}

function followUp(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "task1", opportunityId: "opp1", assignedTo: "u1", title: "Send the menu", dueAt: "2026-10-01T12:00:00.000Z", status: "open",
    completedAt: null, createdAt: "2026-09-28T09:00:00.000Z", updatedAt: "2026-09-28T09:00:00.000Z", opportunityTitle: "Henderson wedding",
    ...overrides,
  };
}

function proposal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "prop1", venueId: "v1", opportunityId: "opp1", enquiryId: "enq1", configurationId: null, title: "Henderson wedding proposal",
    status: "draft", currentVersion: 0, shareCode: null, sentAt: null, createdBy: "u1", createdAt: NOW, updatedAt: NOW, deletedAt: null,
    ...overrides,
  };
}

function pipeline(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const rows = (overrides["opportunities"] as unknown[] | undefined) ?? [deal()];
  return {
    opportunities: rows,
    todayTasks: [followUp()],
    stageCounts: { new: 1, qualified: 4, proposal_drafting: 0, proposal_sent: 2, negotiation: 1, won: 3, lost: 1, archived: 2 },
    stageValues: { new: 1_840_000, qualified: 1_200_000, proposal_drafting: 0, proposal_sent: 900_000, negotiation: 400_000, won: 5_000_000, lost: 0, archived: 0 },
    due: { overdue: 1, today: 2 },
    // Served, never summed from the rows: the ledger shows one page.
    pipelineValueMinor: 4_340_000,
    currency: "GBP",
    page: { total: rows.length, limit: 50, offset: 0, taskTotal: 1, taskLimit: 50, taskOffset: 0 },
    ...overrides,
  };
}

function detail(overrides: Record<string, unknown> = {}, dealOverrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    opportunity: deal(dealOverrides),
    activities: [{ id: "act1", opportunityId: "opp1", type: "note", body: "Prefers a later start.", createdBy: "u1", createdAt: "2026-09-29T09:00:00.000Z" }],
    tasks: [followUp()],
    proposals: [],
    history: [],
    contact: { id: "contact1", name: "Ailsa Henderson", email: "ailsa@example.test", phone: "0141 555 0100", accountName: "Henderson Family" },
    room: "Grand Hall",
    latestQuote: null,
    ...overrides,
  };
}

function quote(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "quote1", name: "Henderson wedding proposal quote", status: "draft", currency: "GBP", totalMinor: 1_580_000,
    createdAt: "2026-09-30T09:00:00.000Z", ...overrides,
  };
}

function wideDesk(): void {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query === "(min-width: 1180px)" || query === "(pointer: fine)",
    media: query, onchange: null,
    addListener: () => undefined, removeListener: () => undefined,
    addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false,
  }));
}

function row(name: RegExp): HTMLElement {
  const match = [...document.querySelectorAll<HTMLElement>("button[data-deal-id]")]
    .find((button) => name.test(button.getAttribute("aria-label") ?? ""));
  if (match === undefined) throw new Error(`No deal row for ${String(name)}`);
  return match;
}

async function openDeal(name = /^Henderson wedding,/u): Promise<HTMLElement> {
  fireEvent.click(await waitFor(() => row(name)));
  const heading = await screen.findByRole("heading", { level: 2, name: "Henderson wedding" });
  const panel = heading.closest("section");
  if (panel === null) throw new Error("No panel");
  return panel;
}

/** What a control says it is described by, as a reader of the page hears it. */
function describedBy(control: HTMLElement): string {
  return (control.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id !== "")
    .map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
}

/** Lets what is already settled reach the page. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 6; turn += 1) await act(async () => { await Promise.resolve(); });
}

function groupLabels(): string[] {
  return [...document.querySelectorAll(".enq-group")].map((heading) => heading.firstChild?.textContent ?? "");
}

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset();
  useAuthStore.getState().setUser(STAFF);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mocks.getPipeline.mockResolvedValue(pipeline());
  mocks.getOpportunity.mockResolvedValue(detail());
  competitorNames.mockReset();
  competitorNames.mockResolvedValue([
    { id: "aaaaaaaa-1111-4111-8111-000000000001", name: "voco Grand Central" },
    { id: "aaaaaaaa-1111-4111-8111-000000000002", name: "The Merchants House of Glasgow" },
  ]);
  wideDesk();
});

afterEach(() => {
  cleanup();
  forgetUnsentWords();
  forgetNoteRecords();
  useAuthStore.getState().logout();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the ledger", () => {
  it("lists open deals by when their next step is due, then the won and lost, in the venue's words", async () => {
    mocks.getPipeline.mockResolvedValue(pipeline({
      opportunities: [
        deal({ id: "o1", title: "Overdue ball", nextActionDueAt: "2026-09-29T12:00:00.000Z" }),
        deal({ id: "o2", title: "Today's dinner", nextActionDueAt: "2026-10-02T15:00:00.000Z" }),
        deal({ id: "o3", title: "Thursday lunch", nextActionDueAt: "2026-10-08T12:00:00.000Z" }),
        deal({ id: "o4", title: "Spring gala", nextActionDueAt: "2026-11-20T12:00:00.000Z" }),
        deal({ id: "o5", title: "Undated party", nextActionDueAt: null, guestCount: null }),
        deal({ id: "o6", title: "Won wedding", stage: "won", closedAt: "2026-09-30T10:00:00.000Z" }),
      ],
    }));
    render(<PipelineDesk />);

    await waitFor(() => row(/^Overdue ball/u));
    expect(mocks.getPipeline).toHaveBeenCalledWith({ order: "due", limit: 50 });
    expect(groupLabels()).toEqual(["Overdue", "Due today", "This week", "Later", "No date set", "Won and lost"]);
    expect(row(/^Overdue ball/u).getAttribute("aria-label")).toBe(
      "Overdue ball, New, event Saturday 5 June 2027, Ailsa Henderson, Wedding, 160 guests, £18,400, overdue by 3 days: Confirm the date and numbers",
    );
    expect(row(/^Thursday lunch/u).getAttribute("aria-label")).toContain("due Thursday: Confirm");
    expect(row(/^Spring gala/u).getAttribute("aria-label")).toContain("due 20 Nov: Confirm");
    // A guest count still to come is left out rather than printed as "null guests".
    expect(row(/^Undated party/u).getAttribute("aria-label")).not.toMatch(/guests/u);
    expect(row(/^Won wedding/u).getAttribute("aria-label")).toMatch(/, Won 2 days ago$/u);
  });

  it("says what is owed today and what is open, from the pipeline's own figures", async () => {
    render(<PipelineDesk />);
    expect((await screen.findByTestId("pipeline-summary")).textContent)
      .toBe("2 deals have a step due today, and 1 is overdue. £43,400 is open across 8 deals.");
  });

  it("shows each live stage's count and worth, and filters the ledger by it", async () => {
    render(<PipelineDesk />);
    const qualified = await screen.findByRole("button", { name: "Qualified, 4, £12,000" });
    expect(screen.getByRole("button", { name: "All open, 8, £43,400" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(qualified);
    await waitFor(() => { expect(mocks.getPipeline).toHaveBeenLastCalledWith({ order: "due", limit: 50, stage: "qualified" }); });
    expect(qualified.getAttribute("aria-pressed")).toBe("true");
  });

  it("offers the rest of the pipeline on request, and no paging for a single page", async () => {
    mocks.getPipeline.mockResolvedValueOnce(pipeline({ page: { total: 51, limit: 50, offset: 0, taskTotal: 1, taskLimit: 50, taskOffset: 0 } }))
      .mockResolvedValueOnce(pipeline({ opportunities: [deal({ id: "o51", title: "Last dinner" })] }));
    render(<PipelineDesk />);
    fireEvent.click(await screen.findByRole("button", { name: "Show more (50 more)" }));
    await waitFor(() => row(/^Last dinner/u));
    expect(mocks.getPipeline).toHaveBeenLastCalledWith({ order: "due", limit: 50, offset: 1 });
    cleanup();

    mocks.getPipeline.mockResolvedValue(pipeline());
    render(<PipelineDesk />);
    await waitFor(() => row(/^Henderson wedding/u));
    expect(screen.queryByRole("button", { name: /^Show more/u })).toBeNull();
  });

  it("keeps the ledger when the pipeline cannot be read again, and tries again", async () => {
    mocks.getPipeline.mockRejectedValueOnce(new Error("Unavailable"));
    render(<PipelineDesk />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The pipeline could not be read.");
    // A pipeline not read is never said to owe nothing.
    const overview = screen.getByRole("complementary", { name: "Pipeline overview" });
    expect(overview.textContent).toContain("What is owed shows here once the pipeline is read.");
    expect(overview.textContent).not.toContain("Nothing is owed");
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => row(/^Henderson wedding/u));
    expect(screen.getByRole("complementary", { name: "Pipeline overview" }).textContent).not.toContain("once the pipeline is read");
  });

  // Release audit dash-commercial-4: the desk took "now" once, as it opened,
  // so a desk left open past midnight grouped yesterday's deals while the
  // sentence above it, read again from the server, counted today's.
  it("turns the day at the venue's midnight while open, and reads the pipeline again so its sentence counts the same day", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    // 23:58:30 in Glasgow on Tuesday 14 July 2026 (BST): still 22:58 in UTC,
    // so the day turns at the venue's midnight, an hour before UTC's.
    vi.setSystemTime("2026-07-14T22:58:30.000Z");
    const rows = [
      deal({ id: "o1", title: "Kerr dinner", nextActionDueAt: "2026-07-14T11:00:00.000Z" }),
      deal({ id: "o2", title: "Lindsay lunch", nextActionDueAt: "2026-07-15T09:00:00.000Z" }),
    ];
    mocks.getPipeline
      .mockResolvedValueOnce(pipeline({ opportunities: rows, todayTasks: [], due: { overdue: 0, today: 1 } }))
      .mockResolvedValue(pipeline({ opportunities: rows, todayTasks: [], due: { overdue: 1, today: 1 } }));
    render(<PipelineDesk />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(groupLabels()).toEqual(["Due today", "This week"]);
    expect(row(/^Lindsay lunch/u).getAttribute("aria-label")).toContain("due tomorrow");
    expect(screen.getByTestId("pipeline-summary").textContent).toMatch(/^1 deal has a step due today\./u);
    expect(screen.getByText("Tuesday 14 July")).toBeDefined();

    // Two minutes on: 00:00:30 on Wednesday 15 July in Glasgow.
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(mocks.getPipeline).toHaveBeenCalledTimes(2);
    expect(groupLabels()).toEqual(["Overdue", "Due today"]);
    expect(row(/^Kerr dinner/u).getAttribute("aria-label")).toContain("due yesterday");
    expect(row(/^Lindsay lunch/u).getAttribute("aria-label")).toContain("due today");
    expect(screen.getByTestId("pipeline-summary").textContent).toMatch(/^1 deal has a step due today, and 1 is overdue\./u);
    expect(screen.getByText("Wednesday 15 July")).toBeDefined();
  });
});

describe("the open deal", () => {
  it("opens a deal linked from the address, even under React's development double run, and says which is open", async () => {
    const shown = vi.fn();
    render(<StrictMode><PipelineDesk opportunityId="opp1" onOpportunityShown={shown} /></StrictMode>);
    expect(await screen.findByRole("heading", { level: 2, name: "Henderson wedding" })).toBeDefined();
    expect(shown).toHaveBeenLastCalledWith("opp1");
    expect(shown).not.toHaveBeenCalledWith(null);
  });

  it("never lets an older answer replace a newer one", async () => {
    let answerFirst: (value: unknown) => void = () => undefined;
    mocks.getOpportunity
      .mockImplementationOnce(() => new Promise((resolve) => { answerFirst = resolve; }))
      .mockResolvedValueOnce(detail({}, { id: "opp2", title: "Merchants' dinner" }));
    const shown = vi.fn();
    const view = render(<PipelineDesk opportunityId="opp1" onOpportunityShown={shown} />);
    await waitFor(() => { expect(shown).toHaveBeenCalledWith("opp1"); });
    view.rerender(<PipelineDesk opportunityId="opp2" onOpportunityShown={shown} />);
    expect(await screen.findByRole("heading", { level: 2, name: "Merchants' dinner" })).toBeDefined();
    await act(async () => { answerFirst(detail()); await Promise.resolve(); });
    expect(screen.queryByRole("heading", { level: 2, name: "Henderson wedding" })).toBeNull();
    expect(shown).toHaveBeenLastCalledWith("opp2");
  });

  it("says which version the client was sent where a newer one has been saved since, and none on a draft", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({
      proposals: [
        proposal({ id: "prop1", title: "Wedding, reworked", status: "changes_requested", currentVersion: 3, sentVersion: 2 }),
        proposal({ id: "prop2", title: "Wedding, as sent", status: "sent", currentVersion: 2, sentVersion: 2 }),
        proposal({ id: "prop3", title: "Wedding, begun" }),
      ],
    }));
    render(<PipelineDesk />);
    await openDeal();
    const said = [...document.querySelectorAll(".cl-item")].map((item) => item.querySelector(".cl-item__detail")?.textContent);
    expect(said).toEqual([
      `${proposalStatusWords("changes_requested")} · version 3, the client was sent version 2`,
      `${proposalStatusWords("sent")} · version 2`,
      proposalStatusWords("draft"),
    ]);
  });

  it("shows the deal's facts, path, who it is with, its proposals and its timeline", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({
      proposals: [proposal({ status: "sent", currentVersion: 2 })],
      history: [{ id: "h1", fromStage: "new", toStage: "qualified", note: "Date and numbers confirmed", changedByName: "Catherine Tait", createdAt: "2026-09-25T09:00:00.000Z" }],
    }, { stage: "qualified" }));
    const onOpenProposal = vi.fn();
    const onOpenClient = vi.fn();
    render(<PipelineDesk onOpenProposal={onOpenProposal} onOpenClient={onOpenClient} />);
    const panel = within(await openDeal());

    await waitFor(() => { expect(document.activeElement?.textContent).toBe("Henderson wedding"); });
    expect(panel.getByText("Deal · Wedding")).toBeDefined();
    const facts = [...document.querySelectorAll(".pl-facts > div")].map((fact) => fact.textContent);
    expect(facts).toEqual(["Saturday, in 8 months5 Jun 2027", "guests160", "roomGrand Hall"]);
    expect(panel.getByText("£18,400")).toBeDefined();
    const path = [...document.querySelectorAll(".pl-path li")].map((stop) => `${stop.textContent ?? ""}:${stop.getAttribute("data-state") ?? ""}`);
    expect(path).toEqual(["New:done", "Qualified:current", "Drafting:ahead", "Sent:ahead", "Won:ahead"]);
    expect(panel.getByRole("link", { name: "0141 555 0100" }).getAttribute("href")).toBe("tel:01415550100");
    fireEvent.click(panel.getByRole("button", { name: "Open in Clients" }));
    expect(onOpenClient).toHaveBeenCalledWith("contact1");
    fireEvent.click(panel.getByRole("button", { name: /^Henderson wedding proposal/u }));
    expect(onOpenProposal).toHaveBeenCalledWith("prop1");
    const timeline = [...document.querySelectorAll(".enq-timeline li strong")].map((moment) => moment.textContent);
    expect(timeline).toEqual(["Note", "Catherine Tait moved it to Qualified.", "The deal was opened."]);
    expect(panel.getByText("Date and numbers confirmed")).toBeDefined();
  });

  it.each([
    ["+44 (0)7700 900123", "tel:+447700900123"],
    ["0141 496 0142 ext 12", "tel:01414960142"],
    ["07700 900123 / 0141 496 0142", "tel:07700900123"],
  ])("dials the contact's number %s, as it was typed, as %s", async (typed, dialled) => {
    mocks.getOpportunity.mockResolvedValue(detail({
      contact: { id: "contact1", name: "Ailsa Henderson", email: "ailsa@example.test", phone: typed, accountName: "Henderson Family" },
    }, { stage: "qualified" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    expect(panel.getByRole("link", { name: typed }).getAttribute("href")).toBe(dialled);
  });

  it("opens a deal from an enquiry with one entry for its start", async () => {
    const openedAt = "2026-09-20T09:00:00.000Z";
    mocks.getOpportunity.mockResolvedValue(detail({
      activities: [
        { id: "act0", opportunityId: "opp1", type: "system", createdBy: "u1", createdAt: openedAt,
          body: "Opportunity created from enquiry. Planning details still require venue-team review." },
        { id: "act1", opportunityId: "opp1", type: "note", body: "Prefers a later start.", createdBy: "u1", createdAt: "2026-09-29T09:00:00.000Z" },
      ],
      history: [{ id: "h0", fromStage: "new", toStage: "new", note: "Created from enquiry", changedByName: "Catherine Tait", createdAt: openedAt }],
    }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    const timeline = [...document.querySelectorAll(".enq-timeline li strong")].map((moment) => moment.textContent);
    expect(timeline).toEqual(["Note", "Catherine Tait opened the deal from an enquiry."]);
    expect([...document.querySelectorAll(".enq-timeline q")].map((quoted) => quoted.textContent)).toEqual(["Prefers a later start."]);
    // The opening row still says since when the deal has been new.
    expect(panel.getByText(/^since .*20 Sep/iu)).toBeDefined();
  });

  it("offers no way to the Clients desk to those it would refuse (sales), only the contact's own details", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({}, { stage: "qualified" }));
    render(<PipelineDesk onOpenProposal={vi.fn()} />);
    const panel = within(await openDeal());
    expect(panel.getByRole("link", { name: "0141 555 0100" }).getAttribute("href")).toBe("tel:01415550100");
    expect(panel.queryByRole("button", { name: "Open in Clients" })).toBeNull();
  });

  it("is what Write down is about while it is open, and is read again, quietly, once a note is kept", async () => {
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    expect(openRecord()).toEqual({ kind: "deal", id: "opp1" });
    mocks.getOpportunity.mockResolvedValue(detail({
      activities: [{ id: "act2", opportunityId: "opp1", type: "call", direction: "in", body: "Wants 120 chairs.", createdBy: "u1", createdByName: "Catherine Tait", createdAt: "2026-09-30T09:00:00.000Z" }],
    }));
    act(() => {
      noteKept("u1", STAFF.venueId ?? "", {
        id: "act2", kind: "call", direction: "in", words: "Wants 120 chairs.", author: "Catherine Tait", at: "2026-09-30T09:00:00.000Z", links: [],
      }, { kind: "deal", id: "opp1", name: "Henderson wedding", detail: null, occasion: null, day: null, others: 0, links: { deal: "opp1" }, inTouch: null }, "in");
    });
    expect(screen.queryByText("Opening the deal…")).toBeNull();
    expect(await panel.findByText("They rang us, written down by Catherine Tait")).toBeDefined();
    fireEvent.click(panel.getByRole("button", { name: "Close deal" }));
    await waitFor(() => { expect(openRecord()).toBeNull(); });
  });

  it("offers only the moves the deal can make from where it stands", async () => {
    mocks.updateOpportunity.mockResolvedValue(deal({ stage: "qualified" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    expect(panel.getByRole("button", { name: "Mark qualified" })).toBeDefined();
    expect(panel.getByRole("button", { name: "Mark lost…" })).toBeDefined();
    expect(panel.queryByRole("button", { name: "Mark won…" })).toBeNull();

    fireEvent.click(panel.getByRole("button", { name: "Mark qualified" }));
    await waitFor(() => { expect(mocks.updateOpportunity).toHaveBeenCalledWith("opp1", { stage: "qualified", note: null, seen: SEEN_STEP }); });
    // The deal and the ledger are read again, so the timeline and the order follow.
    await waitFor(() => { expect(mocks.getOpportunity).toHaveBeenCalledTimes(2); });
    expect(mocks.getPipeline).toHaveBeenCalledTimes(2);
  });

  it("marks a deal won only with the reason it was, offering the common ones", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({}, { stage: "proposal_sent" }));
    mocks.updateOpportunity.mockResolvedValue(deal({ stage: "won", closedAt: NOW }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Mark won…" }));
    const confirm = within(await screen.findByTestId("deal-confirm-won"));
    expect(confirm.getByText("Mark Henderson wedding won?")).toBeDefined();
    expect(confirm.getByText("It leaves the open pipeline and counts as won. Nothing is sent to the client.")).toBeDefined();
    const mark = confirm.getByRole("button", { name: "Mark won" });
    expect((mark as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(confirm.getByRole("button", { name: "Accepted the proposal" }));
    expect((mark as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(mark);
    await waitFor(() => { expect(mocks.updateOpportunity).toHaveBeenCalledWith("opp1", { stage: "won", note: "Accepted the proposal", seen: SEEN_STEP }); });
    expect(await screen.findByText("Henderson wedding is now won.")).toBeDefined();
  });

  it("marks a deal lost with who won and any figure the client gave, kept as theirs, unverified", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({}, { stage: "proposal_sent" }));
    mocks.updateOpportunity.mockResolvedValue(deal({ stage: "lost", closedAt: NOW }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Mark lost…" }));
    const confirm = within(await screen.findByTestId("deal-confirm-lost"));
    fireEvent.click(confirm.getByRole("button", { name: "Chose another venue" }));
    // Saying who won is optional: Not said is where it starts.
    expect(confirm.getByRole("button", { name: "Not said" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(await confirm.findByRole("button", { name: "voco Grand Central" }));
    expect(confirm.getByText("Kept on this deal as the client's figure, unverified. It is never added to that venue's prices.")).toBeDefined();
    fireEvent.change(confirm.getByLabelText("Their figure in pounds, if the client gave one (optional)"), { target: { value: "11,500" } });
    fireEvent.click(confirm.getByRole("button", { name: "Mark lost" }));
    await waitFor(() => {
      expect(mocks.updateOpportunity).toHaveBeenCalledWith("opp1", {
        stage: "lost", note: "Chose another venue",
        lostTo: { competitorId: "aaaaaaaa-1111-4111-8111-000000000001", otherName: null, clientFigureMinor: 1_150_000, clientFigureBasis: "fixed" },
        seen: SEEN_STEP,
      });
    });
    expect(competitorNames).toHaveBeenCalledWith("v1", expect.any(AbortSignal));
  });

  it("asks for another venue's name, and marks a deal lost without a winner when none was said", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({}, { stage: "proposal_sent" }));
    mocks.updateOpportunity.mockResolvedValue(deal({ stage: "lost", closedAt: NOW }));
    competitorNames.mockRejectedValue(new Error("Unavailable"));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Mark lost…" }));
    const confirm = within(await screen.findByTestId("deal-confirm-lost"));
    expect(await confirm.findByText("The competitor set could not be read. Name the venue instead.")).toBeDefined();
    fireEvent.click(confirm.getByRole("button", { name: "Over budget" }));
    fireEvent.click(confirm.getByRole("button", { name: "Another venue" }));
    const mark = confirm.getByRole("button", { name: "Mark lost" });
    expect((mark as HTMLButtonElement).disabled).toBe(true);
    expect(confirm.getByRole("alert").textContent).toBe("Give the other venue's name, or choose Not said.");
    fireEvent.click(confirm.getByRole("button", { name: "Not said" }));
    expect((mark as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(mark);
    await waitFor(() => { expect(mocks.updateOpportunity).toHaveBeenCalledWith("opp1", { stage: "lost", note: "Over budget", seen: SEEN_STEP }); });
  });

  it("tells who won in the timeline, with the client's figure labelled as theirs", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({
      history: [{
        id: "m1", fromStage: "proposal_sent", toStage: "lost", note: "Chose another venue", changedByName: "Catherine Tait",
        createdAt: "2026-10-01T10:00:00.000Z",
        lostTo: { name: "voco Grand Central", competitorId: null, clientFigureMinor: 1_150_000, clientFigureBasis: "fixed", currency: "GBP" },
      }],
    }, { stage: "lost", closedAt: "2026-10-01T10:00:00.000Z" }));
    render(<PipelineDesk />);
    await openDeal();
    expect(await screen.findByText("Lost to voco Grand Central. Client's figure, unverified: £11,500 in total.")).toBeDefined();
  });

  it("keeps it open when Keep it open is chosen, and says so plainly when the move is refused", async () => {
    mocks.updateOpportunity.mockRejectedValue(new ApiError(422, "Cannot transition", "INVALID_TRANSITION"));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Mark lost…" }));
    fireEvent.click(within(await screen.findByTestId("deal-confirm-lost")).getByRole("button", { name: "Keep it open" }));
    expect(screen.queryByTestId("deal-confirm-lost")).toBeNull();
    expect(mocks.updateOpportunity).not.toHaveBeenCalled();

    fireEvent.click(panel.getByRole("button", { name: "Mark qualified" }));
    expect(await screen.findByText("That move is not open from this stage any more. The deal has been read again.")).toBeDefined();
  });

  it("reads the deal again and says so when a colleague's move landed first", async () => {
    mocks.updateOpportunity.mockRejectedValue(new ApiError(409, "The deal changed after this screen read it", "OPPORTUNITY_STAGE_CHANGED"));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    const reads = mocks.getOpportunity.mock.calls.length;

    fireEvent.click(panel.getByRole("button", { name: "Mark qualified" }));

    expect(await screen.findByText("That move is not open from this stage any more. The deal has been read again.")).toBeDefined();
    await waitFor(() => { expect(mocks.getOpportunity.mock.calls.length).toBeGreaterThan(reads); });
  });

  it("drafts a proposal from a qualified deal and moves it on, and never offers a second draft when only the move failed", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({}, { stage: "qualified" }));
    mocks.createProposal.mockResolvedValue(proposal());
    mocks.updateOpportunity.mockRejectedValueOnce(new Error("Unavailable"));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Draft a proposal" }));
    await waitFor(() => {
      // The deal alone: the server brings its enquiry and that enquiry's layout.
      expect(mocks.createProposal).toHaveBeenCalledWith({ venueId: "v1", opportunityId: "opp1", title: "Henderson wedding proposal" });
    });
    expect(await screen.findByText("The proposal draft is made, but the deal did not move to Proposal drafting.")).toBeDefined();

    // Read again with its draft, the deal offers the move alone.
    mocks.getOpportunity.mockResolvedValue(detail({ proposals: [proposal()] }, { stage: "qualified" }));
    mocks.updateOpportunity.mockResolvedValue(deal({ stage: "proposal_drafting" }));
    fireEvent.click(screen.getByRole("button", { name: "Close deal" }));
    const again = within(await openDeal());
    expect(again.queryByRole("button", { name: "Draft a proposal" })).toBeNull();
    fireEvent.click(again.getByRole("button", { name: "Move to Proposal drafting" }));
    await waitFor(() => { expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", { stage: "proposal_drafting", note: null, seen: SEEN_STEP }); });
    expect(mocks.createProposal).toHaveBeenCalledTimes(1);
  });

  it("names the currency a deal is kept in where its value is typed, so euros are never asked for as pounds", async () => {
    const euros = { currency: "EUR", estimatedValueMinor: 1_200_000 };
    mocks.getOpportunity.mockResolvedValue(detail({ latestQuote: quote() }, euros));
    mocks.updateOpportunity.mockResolvedValue(deal({ ...euros, estimatedValueMinor: 1_300_000 }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    // A quote in pounds is no value for it.
    expect(panel.queryByRole("button", { name: /^Use /u })).toBeNull();
    fireEvent.click(panel.getByRole("button", { name: "Change the value" }));
    expect(panel.queryByLabelText("Estimated value, in pounds")).toBeNull();
    const input = panel.getByLabelText("Estimated value, in EUR");
    fireEvent.change(input, { target: { value: "lots" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    expect(describedBy(input)).toBe("Enter an amount, like 18,400 or 18,400.50.");
    fireEvent.change(input, { target: { value: "13,000" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    await waitFor(() => { expect(mocks.updateOpportunity).toHaveBeenCalledTimes(1); });
    expect(mocks.updateOpportunity.mock.calls[0]?.[1]).toMatchObject({ estimatedValueMinor: 1_300_000 });
  });

  it("saves the value in exact pence, and refuses one it cannot read without coercing it", async () => {
    mocks.updateOpportunity.mockResolvedValue(deal({ estimatedValueMinor: 12_050 }));
    // Read again after the save, the deal is as the server now holds it.
    mocks.getOpportunity.mockResolvedValueOnce(detail()).mockResolvedValue(detail({}, { estimatedValueMinor: 12_050 }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change the value" }));
    const input = panel.getByLabelText("Estimated value, in pounds");
    fireEvent.change(input, { target: { value: "-10" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    expect(panel.getByText("Enter pounds, like 18,400 or 18,400.50.")).toBeDefined();
    expect(mocks.updateOpportunity).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "120.50" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    // It says the figure the person saw, so a colleague's saved since is never replaced unseen.
    await waitFor(() => {
      expect(mocks.updateOpportunity).toHaveBeenCalledWith("opp1", { estimatedValueMinor: 12_050, seen: { estimatedValueMinor: 1_840_000 } });
    });
    expect(await screen.findByText("£120.50")).toBeDefined();
  });

  it("offers the latest quote's total as the value, and says so once the value is the quote's", async () => {
    mocks.updateOpportunity.mockResolvedValue(deal({ estimatedValueMinor: 1_580_000 }));
    mocks.getOpportunity.mockResolvedValueOnce(detail({ latestQuote: quote() }))
      .mockResolvedValue(detail({ latestQuote: quote() }, { estimatedValueMinor: 1_580_000 }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    expect(panel.getByText("£18,400")).toBeDefined();
    expect(panel.getByText("The latest quote comes to £15,800.")).toBeDefined();
    fireEvent.click(panel.getByRole("button", { name: "Use £15,800" }));
    await waitFor(() => {
      expect(mocks.updateOpportunity).toHaveBeenCalledWith("opp1", { estimatedValueMinor: 1_580_000, seen: { estimatedValueMinor: 1_840_000 } });
    });
    expect(await screen.findByText("The latest quote's total.")).toBeDefined();
    expect(panel.getByText("£15,800")).toBeDefined();
    expect(panel.queryByRole("button", { name: /^Use / })).toBeNull();
  });

  it("puts the day a step is due at noon on the venue's own clock", async () => {
    readByTheClockOf("Pacific/Auckland");
    onTestFinished(() => { readByTheClockOf(null); });
    mocks.updateOpportunity.mockResolvedValue(deal());
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change" }));
    fireEvent.change(panel.getAllByLabelText("Due on")[0] as HTMLElement, { target: { value: "2026-10-09" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the next step" }));
    // Noon in London would be one in the morning of the 10th there.
    await waitFor(() => {
      expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", expect.objectContaining({ nextActionDueAt: "2026-10-08T23:00:00.000Z" }));
    });
  });

  it("saves nothing for a day whose year is not written in full, and says so at the day, for the next step and for a follow-up", async () => {
    // What a date field gives for 09/10/26.
    const SHORT = "Write the year in full, as in 2027. Nothing was saved.";
    mocks.updateOpportunity.mockResolvedValue(deal());
    mocks.addFollowUpTask.mockResolvedValue(followUp({ id: "task2", title: "Book the piper" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change" }));
    const [due] = panel.getAllByLabelText<HTMLInputElement>("Due on");
    if (due === undefined) throw new Error("The next step has no day");
    fireEvent.change(due, { target: { value: "0026-10-09" } });
    expect(panel.queryByText(SHORT)).toBeNull();
    fireEvent.click(panel.getByRole("button", { name: "Save the next step" }));
    expect(panel.getByRole("alert").textContent).toBe(SHORT);
    expect(describedBy(due)).toBe(SHORT);
    expect(due.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(due);
    expect(due.value).toBe("0026-10-09");
    expect(mocks.updateOpportunity).not.toHaveBeenCalled();
    fireEvent.change(due, { target: { value: "2026-10-09" } });
    expect(panel.queryByText(SHORT)).toBeNull();
    expect(due.getAttribute("aria-invalid")).not.toBe("true");
    fireEvent.click(panel.getByRole("button", { name: "Save the next step" }));
    await waitFor(() => {
      expect(mocks.updateOpportunity).toHaveBeenCalledWith("opp1", expect.objectContaining({ nextActionDueAt: "2026-10-09T11:00:00.000Z" }));
    });
    await waitFor(() => { expect(panel.queryByRole("button", { name: "Save the next step" })).toBeNull(); });

    const day = panel.getByLabelText<HTMLInputElement>("Due on");
    fireEvent.change(panel.getByLabelText("A follow-up"), { target: { value: "Book the piper" } });
    fireEvent.change(day, { target: { value: "0026-10-05" } });
    fireEvent.click(panel.getByRole("button", { name: "Add" }));
    expect(panel.getByRole("alert").textContent).toBe(SHORT);
    expect(describedBy(day)).toBe(SHORT);
    expect(document.activeElement).toBe(day);
    expect(mocks.addFollowUpTask).not.toHaveBeenCalled();
    fireEvent.change(day, { target: { value: "2026-10-05" } });
    expect(panel.queryByText(SHORT)).toBeNull();
    fireEvent.click(panel.getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(mocks.addFollowUpTask).toHaveBeenCalledWith("opp1", "Book the piper", "2026-10-05T11:00:00.000Z"); });
  });

  it("offers no quote in another currency, and none where there is none", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({ latestQuote: quote({ currency: "EUR" }) }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    expect(panel.getByText("£18,400")).toBeDefined();
    expect(panel.queryByText(/latest quote/u)).toBeNull();
  });

  it("sets what is owed next and the day it is due", async () => {
    mocks.updateOpportunity.mockResolvedValue(deal({ nextAction: "Send the menus", nextActionDueAt: "2026-10-09T12:00:00.000Z" }));
    mocks.getOpportunity.mockResolvedValueOnce(detail())
      .mockResolvedValue(detail({}, { nextAction: "Send the menus", nextActionDueAt: "2026-10-09T12:00:00.000Z" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    expect(panel.getByText("Due today")).toBeDefined();
    fireEvent.click(panel.getByRole("button", { name: "Change" }));
    fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the menus" } });
    fireEvent.change(panel.getAllByLabelText("Due on")[0] as HTMLElement, { target: { value: "2026-10-09" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the next step" }));
    await waitFor(() => {
      expect(mocks.updateOpportunity).toHaveBeenCalledWith("opp1", {
        nextAction: "Send the menus", nextActionDueAt: "2026-10-09T11:00:00.000Z",
        seen: { nextAction: "Confirm the date and numbers", nextActionDueAt: "2026-10-02T12:00:00.000Z" },
      });
    });
    expect(await screen.findByText("Send the menus")).toBeDefined();
    expect(panel.getByText("Due 9 Oct")).toBeDefined();
  });

  it("opens the next step's editor even when Change is pressed before the panel has settled", async () => {
    // A busy device can deliver the press in the same moment the deal first
    // appears, before React has run the panel's effects. Pressed here in the
    // commit that shows the deal, so nothing after it may put the editor away.
    let pressed = false;
    const pressWhenShown = (): void => {
      if (pressed) return;
      const change = [...document.querySelectorAll<HTMLButtonElement>(".pl-next button")].find((button) => button.textContent === "Change");
      if (change === undefined) return;
      pressed = true;
      change.click();
    };
    render(<Profiler id="desk" onRender={pressWhenShown}><PipelineDesk /></Profiler>);
    const panel = within(await openDeal());
    expect(pressed).toBe(true);
    // Written in straight away, it keeps what is typed, whatever React still
    // had to run when the deal appeared.
    fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the menus" } });
    expect(panel.getByDisplayValue("Send the menus")).toBeDefined();
  });

  it("keeps the next step's editor open through a quiet re-read, and puts it away once the deal moves on", async () => {
    mocks.updateOpportunity.mockResolvedValue(deal({ estimatedValueMinor: 1_900_000 }));
    mocks.getOpportunity.mockResolvedValueOnce(detail())
      .mockResolvedValueOnce(detail({}, { estimatedValueMinor: 1_900_000 }))
      .mockResolvedValue(detail({}, { stage: "qualified" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change the value" }));
    fireEvent.change(panel.getByLabelText("Estimated value, in pounds"), { target: { value: "19000" } });
    fireEvent.click(panel.getByRole("button", { name: "Change" }));
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    expect(await screen.findByText("£19,000")).toBeDefined();
    await waitFor(() => { expect(mocks.getOpportunity).toHaveBeenCalledTimes(2); });
    expect(panel.getByLabelText("What is owed next")).toBeDefined();

    mocks.updateOpportunity.mockResolvedValue(deal({ stage: "qualified" }));
    fireEvent.click(panel.getByRole("button", { name: "Mark qualified" }));
    expect(await screen.findByText(/is now qualified/u)).toBeDefined();
    await waitFor(() => { expect(panel.queryByLabelText("What is owed next")).toBeNull(); });
  });

  it("puts a half-made won or lost decision away when a re-read finds the deal has moved on", async () => {
    mocks.getOpportunity.mockResolvedValueOnce(detail({}, { stage: "proposal_sent" }))
      .mockResolvedValue(detail({}, { stage: "negotiation" }));
    mocks.addFollowUpTask.mockResolvedValue(followUp({ id: "task2", title: "Book the piper" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Mark won…" }));
    expect(await screen.findByTestId("deal-confirm-won")).toBeDefined();
    // Saving anything reads the deal again quietly; someone has moved it on since.
    fireEvent.change(panel.getByLabelText("A follow-up"), { target: { value: "Book the piper" } });
    fireEvent.click(panel.getByRole("button", { name: "Add" }));
    // The re-read has landed once the path shows the stage the deal moved to.
    expect(await panel.findByText("Negotiation", { selector: ".pl-path li" })).toBeDefined();
    expect(screen.queryByTestId("deal-confirm-won")).toBeNull();
  });

  it("holds every other change while one saves, so a press is never taken and dropped", async () => {
    // The desk makes one change at a time. Done stayed pressable while a
    // follow-up was being added, and the press did nothing at all.
    let added: (task: unknown) => void = () => undefined;
    mocks.addFollowUpTask.mockReturnValue(new Promise((resolve) => { added = resolve; }));
    mocks.updateFollowUpTaskStatus.mockResolvedValue(followUp({ status: "done" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.change(panel.getByLabelText("Add a note"), { target: { value: "Wants the piper at seven." } });
    fireEvent.change(panel.getByLabelText("A follow-up"), { target: { value: "Book the piper" } });
    fireEvent.click(panel.getByRole("button", { name: "Add" }));
    expect(await panel.findByRole("button", { name: "Adding…" })).toBeDefined();
    const done = panel.getByRole("button", { name: "Mark “Send the menu” done" });
    expect(done).toHaveProperty("disabled", true);
    expect(panel.getByRole("button", { name: "Add the note" })).toHaveProperty("disabled", true);
    // The note's words stay editable meanwhile.
    expect(panel.getByLabelText("Add a note")).toHaveProperty("disabled", false);
    fireEvent.click(done);
    expect(mocks.updateFollowUpTaskStatus).not.toHaveBeenCalled();
    await act(async () => { added(followUp({ id: "task2", title: "Book the piper" })); await Promise.resolve(); });
    await waitFor(() => { expect(panel.getByRole("button", { name: "Mark “Send the menu” done" })).toHaveProperty("disabled", false); });
    expect(panel.getByRole("button", { name: "Add the note" })).toHaveProperty("disabled", false);
    fireEvent.click(panel.getByRole("button", { name: "Mark “Send the menu” done" }));
    await waitFor(() => { expect(mocks.updateFollowUpTaskStatus).toHaveBeenCalledWith("opp1", "task1", "done"); });
  });

  it("adds a follow-up with its day, marks one done, and keeps a note's words when it fails", async () => {
    mocks.addFollowUpTask.mockResolvedValue(followUp({ id: "task2", title: "Book the piper" }));
    mocks.updateFollowUpTaskStatus.mockResolvedValue(followUp({ status: "done" }));
    mocks.addOpportunityActivity.mockRejectedValueOnce(new Error("Unavailable"));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    expect(panel.getByText("Due yesterday")).toBeDefined();

    fireEvent.change(panel.getByLabelText("A follow-up"), { target: { value: "Book the piper" } });
    fireEvent.change(panel.getAllByLabelText("Due on").at(-1) as HTMLElement, { target: { value: "2026-10-05" } });
    fireEvent.click(panel.getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(mocks.addFollowUpTask).toHaveBeenCalledWith("opp1", "Book the piper", "2026-10-05T11:00:00.000Z"); });
    // One change at a time: Done waits while the follow-up is added.
    expect(await panel.findByText("Follow-up added: Book the piper.")).toBeDefined();

    fireEvent.click(panel.getByRole("button", { name: "Mark “Send the menu” done" }));
    await waitFor(() => { expect(mocks.updateFollowUpTaskStatus).toHaveBeenCalledWith("opp1", "task1", "done"); });

    const note = panel.getByLabelText("Add a note");
    fireEvent.change(note, { target: { value: "Wants the piper at seven." } });
    fireEvent.click(panel.getByRole("button", { name: "Add the note" }));
    expect(await screen.findByText("The note did not save. Your words are still here.")).toBeDefined();
    expect((note as HTMLTextAreaElement).value).toBe("Wants the piper at seven.");
  });

  it("says a deal could not be opened, and tries again", async () => {
    mocks.getOpportunity.mockRejectedValueOnce(new Error("Unavailable"));
    render(<PipelineDesk />);
    fireEvent.click(await waitFor(() => row(/^Henderson wedding/u)));
    expect((await screen.findByTestId("opportunity-detail-error")).textContent).toBe("The deal could not be opened.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Henderson wedding" })).toBeDefined();
  });

  it("closes with Escape and returns the reader to the deal's row", async () => {
    const shown = vi.fn();
    render(<PipelineDesk onOpportunityShown={shown} />);
    const heading = (await openDeal()).querySelector("h2");
    if (heading === null) throw new Error("No heading");
    fireEvent.keyDown(heading, { key: "Escape" });
    await waitFor(() => { expect(document.activeElement).toBe(row(/^Henderson wedding/u)); });
    expect(shown).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole("complementary", { name: "Pipeline overview" })).toBeDefined();
  });
});

describe("a new deal", () => {
  it("opens one with exact pence, refuses a value it cannot read, and says when the account has no venue", async () => {
    mocks.createOpportunity.mockResolvedValue({ opportunity: deal({ id: "opp9", title: "Winter dinner" }), task: null });
    mocks.getOpportunity.mockResolvedValue(detail({}, { id: "opp9", title: "Winter dinner" }));
    render(<PipelineDesk />);
    fireEvent.click(await screen.findByRole("button", { name: "New deal" }));
    fireEvent.change(screen.getByTestId("manual-opportunity-title"), { target: { value: "Winter dinner" } });
    fireEvent.change(screen.getByTestId("manual-opportunity-value"), { target: { value: "-10" } });
    fireEvent.click(screen.getByRole("button", { name: "Open the deal" }));
    expect(screen.getByTestId("manual-opportunity-error").textContent).toBe("Enter the value in pounds, like 18,400 or 18,400.50.");
    expect(mocks.createOpportunity).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("manual-opportunity-value"), { target: { value: "120.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Open the deal" }));
    await waitFor(() => {
      expect(mocks.createOpportunity).toHaveBeenCalledWith({
        id: expect.stringMatching(/^[0-9a-f-]{36}$/u) as string,
        venueId: "v1", title: "Winter dinner", estimatedValueMinor: 12_050, guestCount: null, preferredDate: null,
      });
    });
    expect(await screen.findByRole("heading", { level: 2, name: "Winter dinner" })).toBeDefined();
    cleanup();

    useAuthStore.getState().setUser({ ...STAFF, venueId: null });
    render(<PipelineDesk />);
    fireEvent.click(await screen.findByRole("button", { name: "New deal" }));
    fireEvent.change(screen.getByTestId("manual-opportunity-title"), { target: { value: "Winter dinner" } });
    fireEvent.click(screen.getByRole("button", { name: "Open the deal" }));
    expect(screen.getByTestId("manual-opportunity-error").textContent).toBe("Your account is not linked to a venue, so a deal cannot be opened here.");
  });
});

describe("a new deal whose answer never came", () => {
  const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
  const UNHEARD = "No answer came, so the deal may have been opened. Press again: if it was, you are taken to it, and no second one is opened.";
  const opened = deal({ id: "opp9", title: "Winter dinner", estimatedValueMinor: 1_840_000, guestCount: null, preferredDate: null });

  async function typeDeal(value = "18,400"): Promise<void> {
    fireEvent.click(await screen.findByRole("button", { name: "New deal" }));
    fireEvent.change(screen.getByTestId("manual-opportunity-title"), { target: { value: "Winter dinner" } });
    fireEvent.change(screen.getByTestId("manual-opportunity-value"), { target: { value } });
  }
  const press = (): void => { fireEvent.click(screen.getByRole("button", { name: "Open the deal" })); };
  const notices = (): readonly unknown[] => useToastStore.getState().toasts.map((toast) => [toast.message, toast.type, toast.stays, toast.person]);
  beforeEach(() => { useToastStore.setState({ toasts: [] }); });
  afterEach(() => { useToastStore.setState({ toasts: [] }); });
  const sentIds = (): readonly unknown[] => mocks.createOpportunity.mock.calls.map((call) => (call[0] as { readonly id?: string }).id);

  it("asks for the same deal again, is taken to it, and reads the list meanwhile", async () => {
    mocks.createOpportunity.mockRejectedValueOnce(LOST).mockResolvedValueOnce({ opportunity: opened, task: null, alreadyOpened: true });
    mocks.getOpportunity.mockResolvedValue(detail({}, opened));
    render(<PipelineDesk />);
    await typeDeal();
    const reads = mocks.getPipeline.mock.calls.length;
    press();
    expect((await screen.findByTestId("manual-opportunity-error")).textContent).toBe(UNHEARD);
    await waitFor(() => { expect(mocks.getPipeline.mock.calls.length).toBe(reads + 1); });
    press();
    expect(await screen.findByRole("heading", { level: 2, name: "Winter dinner" })).toBeDefined();
    const [first, second] = sentIds();
    expect(first).toMatch(/^[0-9a-f-]{36}$/u);
    expect(second).toBe(first);
    // Nothing they typed is missing from it, so nothing more is said.
    expect(notices()).toEqual([]);
  });

  it("names what was typed since that the deal opened by the first press does not hold", async () => {
    mocks.createOpportunity.mockRejectedValueOnce(LOST).mockResolvedValueOnce({ opportunity: opened, task: null, alreadyOpened: true });
    mocks.getOpportunity.mockResolvedValue(detail({}, opened));
    render(<PipelineDesk />);
    await typeDeal();
    press();
    await screen.findByTestId("manual-opportunity-error");
    fireEvent.change(screen.getByTestId("manual-opportunity-value"), { target: { value: "19,000" } });
    fireEvent.change(screen.getByLabelText("Guests"), { target: { value: "180" } });
    press();
    await waitFor(() => {
      expect(notices()).toEqual([[
        "Winter dinner: an earlier press had opened this deal, and it is shown as it stands. What you typed since is not in it: 180 guests, the value £19,000.00.",
        "info", true, STAFF.id]]);
    });
    expect(await screen.findByRole("heading", { level: 2, name: "Winter dinner" })).toBeDefined();
  });

  it("does not call the deal unmade when only the second press was refused", async () => {
    mocks.createOpportunity.mockRejectedValueOnce(LOST).mockRejectedValueOnce(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    render(<PipelineDesk />);
    await typeDeal();
    press();
    await screen.findByTestId("manual-opportunity-error");
    press();
    await waitFor(() => {
      expect(screen.getByTestId("manual-opportunity-error").textContent)
        .toBe("This press was refused, and no answer came to the one before it, so the deal may be open already. Look for it in the pipeline before you open it again.");
    });
  });

  it("says a refused first press opened nothing, and asks for another deal once its id is found taken", async () => {
    mocks.createOpportunity.mockRejectedValueOnce(new ApiError(429, "Too many requests", "RATE_LIMITED"))
      .mockRejectedValueOnce(new ApiError(409, "Taken", "OPPORTUNITY_ID_TAKEN")).mockResolvedValueOnce({ opportunity: opened, task: null });
    mocks.getOpportunity.mockResolvedValue(detail({}, opened));
    render(<PipelineDesk />);
    await typeDeal();
    for (const presses of [1, 2]) {
      press();
      await waitFor(() => { expect(mocks.createOpportunity).toHaveBeenCalledTimes(presses); });
      expect((await screen.findByTestId("manual-opportunity-error")).textContent).toBe("The deal was not opened. Nothing was saved; try again.");
    }
    press();
    expect(await screen.findByRole("heading", { level: 2, name: "Winter dinner" })).toBeDefined();
    const [first, second, third] = sentIds();
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it("opens a second deal of the same name from a second form", async () => {
    mocks.createOpportunity.mockResolvedValue({ opportunity: opened, task: null });
    mocks.getOpportunity.mockResolvedValue(detail({}, opened));
    for (const forms of [1, 2]) {
      render(<PipelineDesk />);
      await typeDeal();
      press();
      await waitFor(() => { expect(mocks.createOpportunity).toHaveBeenCalledTimes(forms); });
      cleanup();
    }
    const [first, second] = sentIds();
    expect(second).not.toBe(first);
  });

  it("leaves a second form alone when the first one, closed meanwhile, is answered", async () => {
    let answer: (created: unknown) => void = () => undefined;
    mocks.createOpportunity.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    render(<PipelineDesk />);
    await typeDeal();
    press();
    // Escape does not take the form away while its press is out; "New deal" itself does.
    fireEvent.keyDown(screen.getByTestId("manual-opportunity-title"), { key: "Escape" });
    expect(screen.getByRole("button", { name: "Opening…" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "New deal" }));
    expect(screen.queryByTestId("manual-opportunity-title")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New deal" }));
    fireEvent.change(screen.getByTestId("manual-opportunity-title"), { target: { value: "Burns supper" } });
    // The list is read again as it is shown by then, under the stage chosen since.
    fireEvent.click(screen.getByRole("button", { name: /^Qualified, 4/u }));
    await waitFor(() => { expect(mocks.getPipeline.mock.lastCall?.[0]).toMatchObject({ stage: "qualified" }); });
    const reads = mocks.getPipeline.mock.calls.length;
    await act(async () => { answer({ opportunity: opened, task: null }); await Promise.resolve(); });
    await waitFor(() => { expect(notices()).toEqual([["Winter dinner: the deal is open, in the pipeline.", "info", undefined, STAFF.id]]); });
    expect(screen.getByTestId<HTMLInputElement>("manual-opportunity-title").value).toBe("Burns supper");
    expect(screen.queryByRole("heading", { level: 2, name: "Winter dinner" })).toBeNull();
    expect(mocks.getPipeline.mock.calls.length).toBe(reads + 1);
    expect(mocks.getPipeline.mock.lastCall?.[0]).toMatchObject({ stage: "qualified" });
  });

  it("says so, and reads nothing, when the desk was left before the deal was opened", async () => {
    let answer: (created: unknown) => void = () => undefined;
    mocks.createOpportunity.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const desk = render(<PipelineDesk />);
    await typeDeal();
    press();
    const reads = mocks.getPipeline.mock.calls.length;
    desk.unmount();
    await act(async () => { answer({ opportunity: opened, task: null }); await Promise.resolve(); });
    await waitFor(() => { expect(notices()).toEqual([["Winter dinner: the deal is open, in the pipeline.", "info", undefined, STAFF.id]]); });
    expect(mocks.getPipeline.mock.calls.length).toBe(reads);
    expect(mocks.getOpportunity).not.toHaveBeenCalled();
  });

  it("tells somebody who has left the desk, by the deal's name", async () => {
    let fail: (error: Error) => void = () => undefined;
    mocks.createOpportunity.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
    const desk = render(<PipelineDesk />);
    await typeDeal();
    press();
    desk.unmount();
    await act(async () => { fail(LOST); await Promise.resolve(); });
    await waitFor(() => {
      expect(notices()).toEqual([[
        "Winter dinner: No answer came, so the deal may have been opened. Look for it in the pipeline before you open it again.",
        "error", true, STAFF.id]]);
    });
  });

  it.each([
    ["the deal was made", (): Promise<unknown> => Promise.resolve({ opportunity: opened, task: null })],
    ["no answer came", (): Promise<unknown> => Promise.reject(LOST)],
  ])("does not read the list as the next person who signs in when %s only after the first had gone", async (_what, answered) => {
    let settle: (answer: Promise<unknown>) => void = () => undefined;
    mocks.createOpportunity.mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));
    render(<PipelineDesk />);
    await typeDeal();
    press();
    await waitFor(() => { expect(mocks.createOpportunity).toHaveBeenCalledTimes(1); });
    act(() => { useAuthStore.getState().logout(); });
    act(() => { useAuthStore.getState().setUser({ ...STAFF, id: "u2", name: "" }); });
    await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); });
    const reads = mocks.getPipeline.mock.calls.length;
    await act(async () => { settle(answered()); await new Promise((done) => { setTimeout(done, 0); }); });
    expect(mocks.getPipeline.mock.calls.length).toBe(reads);
    expect(mocks.getOpportunity).not.toHaveBeenCalled();
    expect(notices()).toEqual([]);
  });
});

// "18,400" is what people write. "42,50" is neither £42.50 nor £4,250, so it is marked and sent as neither.
describe("an amount with a comma", () => {
  const COMMA = "A comma is for thousands, as in 2,800. The pence come after a point, as in 42.50.";
  /** The words the field itself points at, as a screen reader hears them. */
  const saidOf = (field: HTMLElement): string | null => document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent ?? null;

  it("opens a new deal at 18,400 pounds, and marks 42,50 once the field is left", async () => {
    mocks.createOpportunity.mockResolvedValue({ opportunity: deal({ id: "opp9", title: "Winter dinner" }), task: null });
    mocks.getOpportunity.mockResolvedValue(detail({}, { id: "opp9", title: "Winter dinner" }));
    render(<PipelineDesk />);
    fireEvent.click(await screen.findByRole("button", { name: "New deal" }));
    fireEvent.change(screen.getByTestId("manual-opportunity-title"), { target: { value: "Winter dinner" } });
    const value = screen.getByTestId("manual-opportunity-value");
    fireEvent.change(value, { target: { value: "42,50" } });
    // Not while it is being typed: "42,5" is also the beginning of 42,500.
    expect(value.getAttribute("aria-invalid")).toBe("false");
    fireEvent.blur(value);
    expect(value.getAttribute("aria-invalid")).toBe("true");
    expect(saidOf(value)).toBe(`Enter the value in pounds, like 18,400 or 18,400.50. ${COMMA}`);
    fireEvent.click(screen.getByRole("button", { name: "Open the deal" }));
    expect(mocks.createOpportunity).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(value);

    fireEvent.change(value, { target: { value: "18,400" } });
    expect(value.getAttribute("aria-invalid")).toBe("false");
    expect(screen.queryByTestId("manual-opportunity-error")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open the deal" }));
    await waitFor(() => { expect(mocks.createOpportunity).toHaveBeenCalledTimes(1); });
    expect(mocks.createOpportunity.mock.calls[0]?.[0]).toMatchObject({ estimatedValueMinor: 1_840_000 });
  });

  it("saves a deal's value of 18,400.50, and an emptied box is refused on the press", async () => {
    mocks.updateOpportunity.mockResolvedValue(deal({ estimatedValueMinor: 1_840_050 }));
    mocks.getOpportunity.mockResolvedValueOnce(detail()).mockResolvedValue(detail({}, { estimatedValueMinor: 1_840_050 }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change the value" }));
    const input = panel.getByLabelText("Estimated value, in pounds");
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(input.getAttribute("aria-invalid")).toBe("false");
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    expect(saidOf(input)).toBe("Enter pounds, like 18,400 or 18,400.50.");
    fireEvent.change(input, { target: { value: "42,50" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(saidOf(input)).toBe(`Enter pounds, like 18,400 or 18,400.50. ${COMMA}`);
    expect(mocks.updateOpportunity).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "£18,400.50" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    await waitFor(() => { expect(mocks.updateOpportunity).toHaveBeenCalledTimes(1); });
    expect(mocks.updateOpportunity.mock.calls[0]?.[1]).toMatchObject({ estimatedValueMinor: 1_840_050 });
  });

  it("marks the client's figure for a lost deal, and holds the closing until it can be read", async () => {
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: /Mark lost/u }));
    const confirm = within(await panel.findByTestId("deal-confirm-lost"));
    fireEvent.change(confirm.getByLabelText("Why it was lost"), { target: { value: "Price" } });
    fireEvent.click(await confirm.findByRole("button", { name: "Another venue" }));
    fireEvent.change(confirm.getByLabelText("The venue's name"), { target: { value: "The Old Fruitmarket" } });
    const figure = confirm.getByLabelText("Their figure in pounds, if the client gave one (optional)");
    fireEvent.change(figure, { target: { value: "95,00" } });
    expect(figure.getAttribute("aria-invalid")).toBe("false");
    expect(confirm.queryByRole("alert")).toBeNull();
    expect(confirm.getByRole("button", { name: "Mark lost" }).hasAttribute("disabled")).toBe(true);
    fireEvent.blur(figure);
    expect(figure.getAttribute("aria-invalid")).toBe("true");
    expect(saidOf(figure)).toBe(`Give the client's figure in pounds, such as 9,500, or leave it blank. ${COMMA}`);
    // Nought is no figure, and is not called too much.
    fireEvent.change(figure, { target: { value: "0" } });
    fireEvent.blur(figure);
    expect(saidOf(figure)).toBe("Give the client's figure in pounds, such as 9,500, or leave it blank.");
    fireEvent.change(figure, { target: { value: "9,500" } });
    expect(confirm.queryByRole("alert")).toBeNull();
    expect(confirm.getByRole("button", { name: "Mark lost" }).hasAttribute("disabled")).toBe(false);
  });
});

// A save, a new deal and a page of more deals each answer when they answer, and the person may have pressed another
// stage by then. The ledger is always the pressed stage's: another stage's deals under it ring the wrong client.
describe("the stage that is chosen", () => {
  interface Asked { readonly stage?: string; readonly limit?: number; readonly offset?: number }
  interface Held { readonly promise: Promise<unknown>; readonly answer: (value: unknown) => void; readonly fail: (error: unknown) => void }
  const NEW = "New, 1, £18,400";
  const QUALIFIED = "Qualified, 4, £12,000";
  const NEGOTIATION = "Negotiation, 1, £4,000";
  const note = { id: "act2", opportunityId: "opp1", type: "note", body: "Wants the piper at seven.", createdBy: "u1", createdAt: NOW };

  /** An answer that comes when the test gives it. */
  function held(): Held {
    let answer: (value: unknown) => void = () => undefined;
    let fail: (error: unknown) => void = () => undefined;
    const promise = new Promise<unknown>((resolve, reject) => { answer = resolve; fail = reject; });
    return { promise, answer, fail };
  }

  /** So many deals of one stage, for a ledger with more than a page of them. */
  function many(stage: string, title: string, count: number): Record<string, unknown>[] {
    return Array.from({ length: count }, (_, index) => deal({ id: `${stage}-${String(index)}`, title: `${title} ${String(index)}`, stage }));
  }

  /** The deals the pipeline holds at each stage; none has another's titles. */
  const atStage: Readonly<Record<string, readonly Record<string, unknown>[]>> = {
    all: [deal({ id: "all1", title: "Spring gala" })],
    new: [deal()],
    qualified: [deal({ id: "q1", title: "Lindsay dinner", stage: "qualified" }), deal({ id: "q2", title: "Kerr lunch", stage: "qualified" })],
    negotiation: [deal({ id: "n1", title: "Baird ceilidh", stage: "negotiation" })],
  };

  /** The pipeline as it answers for a stage; `total` says how many deals the stage has in all. */
  function answerFor(asked: Asked, rows = atStage[asked.stage ?? "all"] ?? [], total = rows.length): Record<string, unknown> {
    return pipeline({ opportunities: rows, page: { total, limit: 50, offset: asked.offset ?? 0, taskTotal: 1, taskLimit: 50, taskOffset: 0 } });
  }

  function lastAsked(): Asked | undefined {
    return (mocks.getPipeline.mock.calls.at(-1) as [Asked] | undefined)?.[0];
  }

  function titles(): (string | null)[] {
    return [...document.querySelectorAll("button[data-deal-id] .enq-row__title")].map((title) => title.textContent);
  }

  function pressed(): (string | null)[] {
    return [...document.querySelectorAll('.pl-stages button[aria-pressed="true"]')].map((stage) => stage.getAttribute("aria-label"));
  }

  /** Presses a stage and waits until its first deal shows. */
  async function choose(stage: string, first: RegExp): Promise<void> {
    fireEvent.click(await screen.findByRole("button", { name: stage }));
    await waitFor(() => row(first));
  }

  function addNote(panel: BoundFunctions<typeof queries>): void {
    fireEvent.change(panel.getByLabelText("Add a note"), { target: { value: note.body } });
    fireEvent.click(panel.getByRole("button", { name: "Add the note" }));
  }

  function saveValue(panel: BoundFunctions<typeof queries>): void {
    fireEvent.click(panel.getByRole("button", { name: "Change the value" }));
    fireEvent.change(panel.getByLabelText("Estimated value, in pounds"), { target: { value: "15000" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
  }

  /** The API's refusal of a change to a deal that a colleague changed since. */
  function refusal(field: string, now: Record<string, unknown>): ApiError {
    return new ApiError(409, "This deal was changed elsewhere after it was opened here, so nothing was saved.",
      "OPPORTUNITY_CHANGED_SINCE_SEEN", { fields: [field], opportunity: deal({ updatedAt: "2026-10-02T09:32:00.000Z", ...now }) });
  }

  beforeEach(() => {
    useToastStore.setState({ toasts: [] });
    mocks.getPipeline.mockImplementation((asked: Asked) => Promise.resolve(answerFor(asked)));
  });

  it("keeps to Qualified when a note saved under New lands afterwards", async () => {
    const save = held();
    mocks.addOpportunityActivity.mockReturnValue(save.promise);
    render(<PipelineDesk />);
    await choose(NEW, /^Henderson wedding,/u);
    addNote(within(await openDeal()));
    await choose(QUALIFIED, /^Lindsay dinner,/u);
    const reads = mocks.getPipeline.mock.calls.length;

    await act(async () => { save.answer(note); await Promise.resolve(); });
    expect(await screen.findByText("The note is added.")).toBeDefined();
    await settle();
    expect(mocks.getPipeline).toHaveBeenCalledTimes(reads + 1);
    expect(lastAsked()).toEqual({ order: "due", limit: 50, stage: "qualified" });
    expect(titles()).toEqual(["Lindsay dinner", "Kerr lunch"]);
    expect(pressed()).toEqual([QUALIFIED]);
  });

  const others: readonly {
    readonly what: string; readonly press: (panel: BoundFunctions<typeof queries>) => void; readonly end: (save: Held) => void; readonly said: RegExp;
  }[] = [
    { what: "a value is saved", press: saveValue, end: (save) => { save.answer(deal({ estimatedValueMinor: 1_500_000 })); }, said: /^The value is saved\.$/u },
    { what: "a value is refused because a colleague changed it", press: saveValue,
      end: (save) => { save.fail(refusal("estimatedValueMinor", { estimatedValueMinor: 1_900_000 })); }, said: /changed elsewhere/iu },
    { what: "a move is refused because a colleague changed the next step",
      press: (panel) => { fireEvent.click(panel.getByRole("button", { name: "Mark qualified" })); },
      end: (save) => { save.fail(refusal("nextAction", { nextAction: "Ring about the date" })); }, said: /changed elsewhere/iu },
  ];
  for (const { what, press, end, said } of others) {
    it(`keeps to Qualified when ${what} under New afterwards`, async () => {
      const save = held();
      mocks.updateOpportunity.mockReturnValue(save.promise);
      render(<PipelineDesk />);
      await choose(NEW, /^Henderson wedding,/u);
      press(within(await openDeal()));
      await choose(QUALIFIED, /^Lindsay dinner,/u);
      const reads = mocks.getPipeline.mock.calls.length;

      await act(async () => { end(save); await Promise.resolve(); });
      expect(await screen.findByText(said)).toBeDefined();
      await settle();
      expect(mocks.getPipeline).toHaveBeenCalledTimes(reads + 1);
      expect(lastAsked()).toEqual({ order: "due", limit: 50, stage: "qualified" });
      expect(titles()).toEqual(["Lindsay dinner", "Kerr lunch"]);
      expect(pressed()).toEqual([QUALIFIED]);
    });
  }

  for (const { how, path, stage, shown } of [
    { how: "has changed twice", path: [[QUALIFIED, /^Lindsay dinner,/u], [NEGOTIATION, /^Baird ceilidh,/u]], stage: "negotiation", shown: ["Baird ceilidh"] },
    { how: "has changed and come back", path: [[QUALIFIED, /^Lindsay dinner,/u], [NEW, /^Henderson wedding,/u]], stage: "new", shown: ["Henderson wedding"] },
  ] as const) {
    it(`reads the stage pressed at that moment when it ${how} while a note was saved`, async () => {
      const save = held();
      mocks.addOpportunityActivity.mockReturnValue(save.promise);
      render(<PipelineDesk />);
      await choose(NEW, /^Henderson wedding,/u);
      addNote(within(await openDeal()));
      for (const [name, first] of path) await choose(name, first);
      await act(async () => { save.answer(note); await Promise.resolve(); });
      await settle();
      expect(lastAsked()).toEqual({ order: "due", limit: 50, stage });
      expect(titles()).toEqual(shown);
    });
  }

  it("reads the new stage once more when the save ends before its first read has, and shows the last answer", async () => {
    const save = held();
    const first = held();
    mocks.addOpportunityActivity.mockReturnValue(save.promise);
    render(<PipelineDesk />);
    await choose(NEW, /^Henderson wedding,/u);
    addNote(within(await openDeal()));
    mocks.getPipeline.mockImplementationOnce(() => first.promise);
    fireEvent.click(screen.getByRole("button", { name: QUALIFIED }));
    await act(async () => { save.answer(note); await Promise.resolve(); });
    await waitFor(() => row(/^Lindsay dinner,/u));
    expect(lastAsked()).toEqual({ order: "due", limit: 50, stage: "qualified" });

    // The first read lands last, with the stage as it stood before the save.
    await act(async () => { first.answer(answerFor({ stage: "qualified" }, [deal({ id: "q0", title: "As it stood", stage: "qualified" })])); await Promise.resolve(); });
    await settle();
    expect(titles()).toEqual(["Lindsay dinner", "Kerr lunch"]);
  });

  it("reads the stage on screen after a new deal is opened", async () => {
    const opened = held();
    mocks.createOpportunity.mockReturnValue(opened.promise);
    // A full page of Qualified, so that the read also shows whose rows it counts.
    const qualified = many("qualified", "Qualified dinner", 50);
    mocks.getPipeline.mockImplementation((asked: Asked) => Promise.resolve(answerFor(asked, asked.stage === "qualified" ? qualified : undefined)));
    render(<PipelineDesk />);
    await choose(NEW, /^Henderson wedding,/u);
    fireEvent.click(screen.getByRole("button", { name: "New deal" }));
    fireEvent.change(screen.getByTestId("manual-opportunity-title"), { target: { value: "Winter dinner" } });
    fireEvent.click(screen.getByRole("button", { name: "Open the deal" }));
    await choose(QUALIFIED, /^Qualified dinner 0,/u);

    mocks.getOpportunity.mockResolvedValue(detail({}, { id: "opp9", title: "Winter dinner" }));
    await act(async () => { opened.answer({ opportunity: deal({ id: "opp9", title: "Winter dinner" }), task: null }); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { level: 2, name: "Winter dinner" })).toBeDefined();
    await settle();
    // As many as are shown, and room for the one just opened.
    expect(lastAsked()).toEqual({ order: "due", limit: 51, stage: "qualified" });
    expect(titles()).toHaveLength(50);
    expect(titles()).not.toContain("Henderson wedding");
    expect(pressed()).toEqual([QUALIFIED]);
  });

  it("does not say that Qualified could not be read when more of New could not", async () => {
    const more = held();
    mocks.getPipeline.mockImplementation((asked: Asked) => asked.offset === undefined
      ? Promise.resolve(answerFor(asked, undefined, asked.stage === "new" ? 51 : undefined)) : more.promise);
    render(<PipelineDesk />);
    await choose(NEW, /^Henderson wedding,/u);
    fireEvent.click(screen.getByRole("button", { name: "Show more (50 more)" }));
    expect(lastAsked()).toEqual({ order: "due", limit: 50, offset: 1, stage: "new" });
    await choose(QUALIFIED, /^Lindsay dinner,/u);

    await act(async () => { more.fail(new Error("Unavailable")); await Promise.resolve(); });
    await settle();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(titles()).toEqual(["Lindsay dinner", "Kerr lunch"]);
  });

  it("says that the stage on screen could not be read again when more of it could not", async () => {
    mocks.getPipeline.mockImplementation((asked: Asked) => asked.offset === undefined
      ? Promise.resolve(answerFor(asked, undefined, 51)) : Promise.reject(new Error("Unavailable")));
    render(<PipelineDesk />);
    await choose(NEW, /^Henderson wedding,/u);
    fireEvent.click(screen.getByRole("button", { name: "Show more (50 more)" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The pipeline could not be read again. This is how it last stood.");
    expect(titles()).toEqual(["Henderson wedding"]);
  });

  it("offers more of Qualified while more of New is still being read", async () => {
    const moreOf = { new: held(), qualified: held() };
    // As many of New are shown as of Qualified: it is whose rows they are that counts, not how many.
    const ofNew = [deal(), deal({ id: "new1", title: "Ross lunch" })];
    mocks.getPipeline.mockImplementation((asked: Asked) => asked.offset === undefined
      ? Promise.resolve(answerFor(asked, asked.stage === "new" ? ofNew : undefined, 52)) : moreOf[asked.stage === "new" ? "new" : "qualified"].promise);
    render(<PipelineDesk />);
    await choose(NEW, /^Henderson wedding,/u);
    fireEvent.click(screen.getByRole("button", { name: "Show more (50 more)" }));
    expect(screen.getByRole("button", { name: "Reading more…" })).toHaveProperty("disabled", true);

    await choose(QUALIFIED, /^Lindsay dinner,/u);
    const offered = screen.getByRole("button", { name: "Show more (50 more)" });
    expect(offered).toHaveProperty("disabled", false);
    expect(offered.getAttribute("aria-busy")).toBe("false");
    fireEvent.click(offered);
    expect(lastAsked()).toEqual({ order: "due", limit: 50, offset: 2, stage: "qualified" });

    // New's page answers: it is not added here, and Qualified's is still being read.
    await act(async () => { moreOf.new.answer(answerFor({ stage: "new", offset: 2 }, [deal({ id: "new2", title: "Ross party" })], 52)); await Promise.resolve(); });
    await settle();
    expect(titles()).toEqual(["Lindsay dinner", "Kerr lunch"]);
    const busy = screen.getByRole("button", { name: "Reading more…" });
    expect(busy).toHaveProperty("disabled", true);
    expect(busy.getAttribute("aria-busy")).toBe("true");

    await act(async () => {
      moreOf.qualified.answer(answerFor({ stage: "qualified", offset: 2 }, [deal({ id: "q3", title: "Muir supper", stage: "qualified" })], 52));
      await Promise.resolve();
    });
    await settle();
    expect(titles()).toEqual(["Lindsay dinner", "Kerr lunch", "Muir supper"]);
    expect(screen.getByRole("button", { name: "Show more (49 more)" })).toHaveProperty("disabled", false);
  });

  it("reads as many deals again as are shown", async () => {
    const pages = [deal(), ...many("new", "New dinner", 61)];
    mocks.getPipeline.mockImplementation((asked: Asked) => {
      const from = asked.offset ?? 0;
      return Promise.resolve(answerFor(asked, pages.slice(from, from + (asked.limit ?? 50)), pages.length));
    });
    mocks.addOpportunityActivity.mockResolvedValue(note);
    render(<PipelineDesk />);
    await choose(NEW, /^Henderson wedding,/u);
    fireEvent.click(screen.getByRole("button", { name: "Show more (12 more)" }));
    await waitFor(() => { expect(titles()).toHaveLength(62); });
    addNote(within(await openDeal()));
    expect(await screen.findByText("The note is added.")).toBeDefined();
    await settle();
    expect(lastAsked()).toEqual({ order: "due", limit: 62, stage: "new" });
    expect(titles()).toHaveLength(62);
  });
});

// A deal reopened while a save of its own is still out is read again quietly when that save answers. If that
// read fails, a panel with nothing yet shown must say so and offer Try again, not stay on "Opening the deal…".
describe("a quiet re-read that fails", () => {
  /** The API's refusal of a value saved on a deal a colleague changed since. */
  function refusal(): ApiError {
    return new ApiError(409, "This deal was changed elsewhere after it was opened here, so nothing was saved.",
      "OPPORTUNITY_CHANGED_SINCE_SEEN", {
        fields: ["estimatedValueMinor"], opportunity: deal({ updatedAt: "2026-10-02T09:32:00.000Z", estimatedValueMinor: 1_900_000 }),
      });
  }

  /**
   * Two deals; the first deal's reads answer as `answers` says, one after the other (the last one repeats), and the
   * second deal's at once. Returns how many reads of the first deal have been started.
   */
  function readsOfTheFirstDeal(answers: readonly ("shown" | "never" | "fails" | "gone")[]): { readonly started: () => number } {
    let started = 0;
    mocks.getPipeline.mockResolvedValue(pipeline({ opportunities: [deal(), deal({ id: "opp2", title: "Merchants dinner" })] }));
    mocks.getOpportunity.mockImplementation((id: string) => {
      if (id === "opp2") return Promise.resolve(detail({}, { id: "opp2", title: "Merchants dinner" }));
      const answer = answers[Math.min(started, answers.length - 1)];
      started += 1;
      if (answer === "never") return new Promise(() => undefined);
      if (answer === "gone") return Promise.reject(new ApiError(404, "Opportunity not found", "NOT_FOUND"));
      return answer === "fails" ? Promise.reject(new Error("Unavailable")) : Promise.resolve(detail());
    });
    return { started: () => started };
  }

  /** Presses Save on a typed value, goes to the other deal and comes back: the deal is opened anew, its save still out. */
  async function saveLeaveAndReturn(): Promise<void> {
    const first = within(await openDeal());
    fireEvent.click(first.getByRole("button", { name: "Change the value" }));
    fireEvent.change(first.getByLabelText("Estimated value, in pounds"), { target: { value: "15000" } });
    fireEvent.click(first.getByRole("button", { name: "Save the value" }));
    fireEvent.click(row(/^Merchants dinner,/u));
    await screen.findByRole("heading", { level: 2, name: "Merchants dinner" });
    fireEvent.click(row(/^Henderson wedding,/u));
  }

  it("says a reopened deal could not be opened, and offers Try again, when the quiet read after a refusal fails", async () => {
    useToastStore.setState({ toasts: [] });
    let refuse: (error: unknown) => void = () => undefined;
    // Opened, then reopened with that read still out, then the quiet one fails, then Try again reads it.
    const reads = readsOfTheFirstDeal(["shown", "never", "fails", "shown"]);
    mocks.updateOpportunity.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
    render(<PipelineDesk />);
    await saveLeaveAndReturn();
    await screen.findByText("Opening the deal…");
    expect(reads.started()).toBe(2);
    await act(async () => { refuse(refusal()); await Promise.resolve(); });
    expect((await screen.findByTestId("opportunity-detail-error")).textContent).toBe("The deal could not be opened.");
    expect(screen.queryByText("Opening the deal…")).toBeNull();
    expect(reads.started()).toBe(3);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Henderson wedding" })).toBeDefined();
    expect(screen.queryByTestId("opportunity-detail-error")).toBeNull();
  });

  it("says a reopened deal could not be opened, and offers Try again, when the quiet read after a save that answered fails", async () => {
    let saved: (answer: unknown) => void = () => undefined;
    const reads = readsOfTheFirstDeal(["shown", "never", "fails", "shown"]);
    mocks.updateOpportunity.mockReturnValueOnce(new Promise((resolve) => { saved = resolve; }));
    render(<PipelineDesk />);
    await saveLeaveAndReturn();
    await screen.findByText("Opening the deal…");
    expect(reads.started()).toBe(2);
    await act(async () => { saved(deal({ estimatedValueMinor: 1_500_000 })); await Promise.resolve(); });
    expect((await screen.findByTestId("opportunity-detail-error")).textContent).toBe("The deal could not be opened.");
    expect(screen.queryByText("Opening the deal…")).toBeNull();
    expect(reads.started()).toBe(3);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Henderson wedding" })).toBeDefined();
  });

  it("says a reopened deal is not on the pipeline any more when the quiet read finds it gone", async () => {
    let saved: (answer: unknown) => void = () => undefined;
    const reads = readsOfTheFirstDeal(["shown", "never", "gone"]);
    mocks.updateOpportunity.mockReturnValueOnce(new Promise((resolve) => { saved = resolve; }));
    render(<PipelineDesk />);
    await saveLeaveAndReturn();
    await screen.findByText("Opening the deal…");
    await act(async () => { saved(deal({ estimatedValueMinor: 1_500_000 })); await Promise.resolve(); });
    expect((await screen.findByTestId("opportunity-detail-error")).textContent).toBe("This deal is not on the pipeline any more.");
    expect(screen.queryByText("Opening the deal…")).toBeNull();
    // Reading it again would find the same, so it is not offered.
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(reads.started()).toBe(3);
  });

  it("leaves a reopened deal that could not be opened as it says, with Try again, when the quiet read fails too", async () => {
    let saved: (answer: unknown) => void = () => undefined;
    const reads = readsOfTheFirstDeal(["shown", "fails", "gone", "shown"]);
    mocks.updateOpportunity.mockReturnValueOnce(new Promise((resolve) => { saved = resolve; }));
    render(<PipelineDesk />);
    await saveLeaveAndReturn();
    expect((await screen.findByTestId("opportunity-detail-error")).textContent).toBe("The deal could not be opened.");
    await act(async () => { saved(deal({ estimatedValueMinor: 1_500_000 })); await Promise.resolve(); });
    await waitFor(() => { expect(reads.started()).toBe(3); });
    await settle();
    expect(screen.getByTestId("opportunity-detail-error").textContent).toBe("The deal could not be opened.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Henderson wedding" })).toBeDefined();
  });

  it("keeps showing a reopened deal that is already shown when the quiet read after a refusal fails", async () => {
    useToastStore.setState({ toasts: [] });
    let refuse: (error: unknown) => void = () => undefined;
    // Opened, reopened and shown, then the quiet one fails.
    const reads = readsOfTheFirstDeal(["shown", "shown", "fails"]);
    mocks.updateOpportunity.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
    render(<PipelineDesk />);
    await saveLeaveAndReturn();
    await screen.findByRole("heading", { level: 2, name: "Henderson wedding" });
    await act(async () => { refuse(refusal()); await Promise.resolve(); });
    await waitFor(() => { expect(reads.started()).toBe(3); });
    await settle();
    // The deal stays on the panel as it was last read; nothing says it could not be opened.
    expect(screen.getByRole("heading", { level: 2, name: "Henderson wedding" })).toBeDefined();
    expect(screen.queryByTestId("opportunity-detail-error")).toBeNull();
    expect(screen.queryByText("Opening the deal…")).toBeNull();
  });

  it("keeps showing a deal that is already shown when the quiet read after a change that saved fails", async () => {
    // Opened, then the quiet read after the value is saved fails.
    const reads = readsOfTheFirstDeal(["shown", "fails"]);
    mocks.updateOpportunity.mockResolvedValueOnce(deal({ estimatedValueMinor: 1_500_000 }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change the value" }));
    fireEvent.change(panel.getByLabelText("Estimated value, in pounds"), { target: { value: "15000" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    await waitFor(() => { expect(reads.started()).toBe(2); });
    await settle();
    expect(screen.getByRole("heading", { level: 2, name: "Henderson wedding" })).toBeDefined();
    expect(screen.queryByTestId("opportunity-detail-error")).toBeNull();
    expect(panel.getByText("The value is saved.")).toBeDefined();
  });
});

describe("a colleague's change to the same deal", () => {
  /** The API's refusal of a save on a field a colleague changed since. */
  function changedSince(fields: readonly string[], standing: Record<string, unknown>): ApiError {
    return new ApiError(409, "This deal was changed elsewhere after it was opened here, so nothing was saved.",
      "OPPORTUNITY_CHANGED_SINCE_SEEN", { fields, opportunity: deal({ updatedAt: "2026-10-02T09:32:00.000Z", ...standing }) });
  }

  it("keeps the value typed beside the colleague's, says so, and saves it once it is pressed again", async () => {
    mocks.getOpportunity.mockResolvedValueOnce(detail()).mockResolvedValue(detail({}, { estimatedValueMinor: 1_900_000 }));
    mocks.updateOpportunity
      .mockRejectedValueOnce(changedSince(["estimatedValueMinor"], { estimatedValueMinor: 1_900_000 }))
      .mockResolvedValueOnce(deal({ estimatedValueMinor: 1_500_000 }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change the value" }));
    fireEvent.change(panel.getByLabelText("Estimated value, in pounds"), { target: { value: "15000" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));

    expect(await panel.findByText("This deal was changed elsewhere at 10:32, so nothing was saved. The saved version is shown beside yours.")).toBeDefined();
    expect(panel.getByTestId("deal-value-elsewhere").textContent).toBe("Saved elsewhere: £19,000");
    expect(panel.getByDisplayValue("15000")).toBeDefined();
    expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", { estimatedValueMinor: 1_500_000, seen: { estimatedValueMinor: 1_840_000 } });

    // Pressed again, the change says it saw the colleague's figure, and saves.
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    await waitFor(() => {
      expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", { estimatedValueMinor: 1_500_000, seen: { estimatedValueMinor: 1_900_000 } });
    });
    await waitFor(() => { expect(panel.queryByLabelText("Estimated value, in pounds")).toBeNull(); });
  });

  it("keeps the step typed beside the colleague's, takes the date they set where the person left it alone, and names the date it saw beside the words", async () => {
    const theirs = { nextAction: "Call the client back", nextActionDueAt: "2026-10-05T12:00:00.000Z" };
    mocks.getOpportunity.mockResolvedValueOnce(detail()).mockResolvedValue(detail({}, theirs));
    mocks.updateOpportunity.mockRejectedValueOnce(changedSince(["nextAction", "nextActionDueAt"], theirs)).mockResolvedValueOnce(deal({ ...theirs, nextAction: "Send the menus" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change" }));
    fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the menus" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the next step" }));

    // The date the person left alone is named as they saw it, beside the words.
    expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", {
      nextAction: "Send the menus", nextActionDueAt: "2026-10-02T12:00:00.000Z",
      seen: { nextAction: "Confirm the date and numbers", nextActionDueAt: "2026-10-02T12:00:00.000Z" },
    });
    expect(await panel.findByText("This deal was changed elsewhere at 10:32, so nothing was saved. The saved version is shown beside yours.")).toBeDefined();
    expect(panel.getByTestId("deal-next-elsewhere").textContent).toBe("Saved elsewhere: Call the client back");
    expect(panel.getByDisplayValue("Send the menus")).toBeDefined();
    // The date the person left alone is the colleague's now, with theirs said beside it.
    expect((panel.getAllByLabelText("Due on")[0] as HTMLInputElement).value).toBe("2026-10-05");
    expect(panel.getByTestId("deal-due-elsewhere").textContent).toBe("Saved elsewhere: 5 Oct 2026");

    fireEvent.click(panel.getByRole("button", { name: "Save the next step" }));
    await waitFor(() => {
      expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", {
        nextAction: "Send the menus", nextActionDueAt: "2026-10-05T12:00:00.000Z",
        seen: { nextAction: "Call the client back", nextActionDueAt: "2026-10-05T12:00:00.000Z" },
      });
    });
    await waitFor(() => { expect(panel.queryByLabelText("What is owed next")).toBeNull(); });
  });

  it("says what was seen when the editor opened, even after a quiet read brings the colleague's step while the person types", async () => {
    mocks.updateOpportunity.mockResolvedValueOnce(deal({ estimatedValueMinor: 1_900_000 }));
    mocks.getOpportunity.mockResolvedValueOnce(detail())
      .mockResolvedValue(detail({}, { estimatedValueMinor: 1_900_000, nextAction: "Call the client back" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change" }));
    fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the menus" } });
    // Another save on the deal reads it again quietly: the colleague's step arrives under the editor.
    fireEvent.click(panel.getByRole("button", { name: "Change the value" }));
    fireEvent.change(panel.getByLabelText("Estimated value, in pounds"), { target: { value: "19000" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    await waitFor(() => { expect(mocks.getOpportunity).toHaveBeenCalledTimes(2); });
    expect(panel.getByDisplayValue("Send the menus")).toBeDefined();

    mocks.updateOpportunity.mockRejectedValueOnce(changedSince(["nextAction"], { estimatedValueMinor: 1_900_000, nextAction: "Call the client back" }));
    fireEvent.click(panel.getByRole("button", { name: "Save the next step" }));
    // The person never saw the colleague's step: the save says the one it opened on, with its date.
    expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", {
      nextAction: "Send the menus", nextActionDueAt: "2026-10-02T12:00:00.000Z",
      seen: { nextAction: "Confirm the date and numbers", nextActionDueAt: "2026-10-02T12:00:00.000Z" },
    });
    expect(await panel.findByTestId("deal-next-elsewhere")).toBeDefined();
    expect(panel.getByDisplayValue("Send the menus")).toBeDefined();
  });

  it("keeps the words typed when the colleague's change also closed the deal", async () => {
    const closedElsewhere = { stage: "won", closedAt: "2026-10-02T09:32:00.000Z", nextAction: "Hand over to the events team" };
    mocks.getOpportunity.mockResolvedValueOnce(detail()).mockResolvedValue(detail({}, closedElsewhere));
    mocks.updateOpportunity.mockRejectedValueOnce(changedSince(["nextAction"], closedElsewhere));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change" }));
    fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the menus" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the next step" }));
    expect(await panel.findByText("Saved elsewhere: Hand over to the events team")).toBeDefined();
    await waitFor(() => { expect(mocks.getOpportunity).toHaveBeenCalledTimes(2); });
    expect(panel.getByDisplayValue("Send the menus")).toBeDefined();
    fireEvent.click(panel.getByRole("button", { name: "Cancel" }));
    expect(panel.queryByLabelText("What is owed next")).toBeNull();
  });

  it("says nothing was changed when the quote's total met a colleague's value, and shows theirs", async () => {
    mocks.getOpportunity.mockResolvedValueOnce(detail({ latestQuote: quote() }))
      .mockResolvedValue(detail({ latestQuote: quote() }, { estimatedValueMinor: 1_900_000 }));
    mocks.updateOpportunity.mockRejectedValueOnce(changedSince(["estimatedValueMinor"], { estimatedValueMinor: 1_900_000 }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Use £15,800" }));
    expect(await panel.findByText("This deal was changed elsewhere at 10:32, so nothing was changed. It now stands as shown above.")).toBeDefined();
    expect(panel.getByText("£19,000")).toBeDefined();
  });

  it("takes the sentence away with the editor when the person cancels after a refusal", async () => {
    mocks.getOpportunity.mockResolvedValueOnce(detail()).mockResolvedValue(detail({}, { estimatedValueMinor: 1_900_000 }));
    mocks.updateOpportunity.mockRejectedValueOnce(changedSince(["estimatedValueMinor"], { estimatedValueMinor: 1_900_000 }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change the value" }));
    fireEvent.change(panel.getByLabelText("Estimated value, in pounds"), { target: { value: "15000" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    await panel.findByText(/^This deal was changed elsewhere/u);
    fireEvent.click(panel.getByRole("button", { name: "Cancel" }));
    expect(panel.queryByText(/^This deal was changed elsewhere/u)).toBeNull();
    expect(panel.getByText("£19,000")).toBeDefined();
  });

  it("reads the deal when a refusal carries no details, and shows what was saved beside the words", async () => {
    const theirs = { nextAction: "Call the client back" };
    mocks.getOpportunity.mockResolvedValueOnce(detail()).mockResolvedValue(detail({}, theirs));
    mocks.updateOpportunity.mockRejectedValueOnce(new ApiError(409, "This deal was changed elsewhere after it was opened here, so nothing was saved.",
      "OPPORTUNITY_CHANGED_SINCE_SEEN"));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change" }));
    fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the menus" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the next step" }));
    expect((await panel.findByTestId("deal-next-elsewhere")).textContent).toBe("Saved elsewhere: Call the client back");
    expect(panel.getByDisplayValue("Send the menus")).toBeDefined();
    expect(panel.getByText(/^This deal was changed elsewhere/u)).toBeDefined();
  });

  for (const [answer, notice] of [
    ["refused", "Henderson wedding: the value £15,000 was not saved. It was changed elsewhere; open the deal to see what was saved."],
    ["failed", "Henderson wedding: the value £15,000 did not save. It is as it was."],
  ] as const) {
    it(`says a save ${answer} after the person moved to another deal in a notice naming its deal, and nothing on the deal now open`, async () => {
      useToastStore.setState({ toasts: [] });
      let answerWith: (error: unknown) => void = () => undefined;
      mocks.getPipeline.mockResolvedValue(pipeline({ opportunities: [deal(), deal({ id: "opp2", title: "Merchants dinner" })] }));
      mocks.getOpportunity.mockImplementation((id: string) => Promise.resolve(id === "opp2"
        ? detail({}, { id: "opp2", title: "Merchants dinner" })
        : detail({}, { estimatedValueMinor: 1_900_000 })));
      mocks.updateOpportunity.mockReturnValueOnce(new Promise((_resolve, reject) => { answerWith = reject; }));
      render(<PipelineDesk />);
      const panel = within(await openDeal());
      fireEvent.click(panel.getByRole("button", { name: "Change the value" }));
      fireEvent.change(panel.getByLabelText("Estimated value, in pounds"), { target: { value: "15000" } });
      fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
      fireEvent.click(row(/^Merchants dinner,/u));
      expect(await screen.findByRole("heading", { level: 2, name: "Merchants dinner" })).toBeDefined();
      await act(async () => {
        answerWith(answer === "refused" ? changedSince(["estimatedValueMinor"], { estimatedValueMinor: 1_900_000 }) : new Error("Unavailable"));
        await Promise.resolve();
      });
      // It names what was typed, which went with the panel, and stays until it is dismissed.
      await waitFor(() => { expect(useToastStore.getState().toasts.map((toast) => [toast.message, toast.type, toast.stays])).toEqual([[notice, "error", true]]); });
      expect(screen.queryByText(/changed elsewhere/u)).toBeNull();
      expect(screen.queryByText("The value did not save. It is as it was.")).toBeNull();
    });
  }

  it("says a next step not saved because the person left the desk in a notice that stays, naming the deal and the words", async () => {
    useToastStore.setState({ toasts: [] });
    let answerWith: (error: unknown) => void = () => undefined;
    mocks.getOpportunity.mockResolvedValue(detail());
    mocks.updateOpportunity.mockReturnValueOnce(new Promise((_resolve, reject) => { answerWith = reject; }));
    const desk = render(<PipelineDesk />);
    const toasts = render(<ToastContainer />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change" }));
    fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the menus" } });
    fireEvent.change(panel.getAllByLabelText("Due on")[0] as HTMLElement, { target: { value: "2026-10-09" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the next step" }));
    // The person goes to another desk while it is out: this one leaves the page.
    desk.unmount();
    await act(async () => {
      answerWith(changedSince(["nextAction"], { nextAction: "Call the client back" }));
      await Promise.resolve();
    });
    const notice = await within(toasts.container).findByRole("alert");
    expect(notice.textContent).toContain(
      "Henderson wedding: the next step \"Send the menus\" due 9 Oct 2026 was not saved. It was changed elsewhere; open the deal to see what was saved.",
    );
    fireEvent.click(within(toasts.container).getByRole("button", { name: /^Dismiss notification: /u }));
    expect(within(toasts.container).queryByRole("alert")).toBeNull();
  });

  it("keeps the spinner of a save on the deal now open when a save left behind answers", async () => {
    useToastStore.setState({ toasts: [] });
    let leftBehind: (error: unknown) => void = () => undefined;
    mocks.getPipeline.mockResolvedValue(pipeline({ opportunities: [deal(), deal({ id: "opp2", title: "Merchants dinner" })] }));
    mocks.getOpportunity.mockImplementation((id: string) => Promise.resolve(id === "opp2" ? detail({}, { id: "opp2", title: "Merchants dinner" }) : detail()));
    mocks.updateOpportunity
      .mockReturnValueOnce(new Promise((_resolve, reject) => { leftBehind = reject; }))
      .mockReturnValueOnce(new Promise(() => undefined));
    render(<PipelineDesk />);
    const first = within(await openDeal());
    fireEvent.click(first.getByRole("button", { name: "Change the value" }));
    fireEvent.change(first.getByLabelText("Estimated value, in pounds"), { target: { value: "15000" } });
    fireEvent.click(first.getByRole("button", { name: "Save the value" }));
    fireEvent.click(row(/^Merchants dinner,/u));
    const heading = await screen.findByRole("heading", { level: 2, name: "Merchants dinner" });
    const second = within(heading.closest("section") as HTMLElement);
    fireEvent.click(second.getByRole("button", { name: "Change the value" }));
    fireEvent.change(second.getByLabelText("Estimated value, in pounds"), { target: { value: "21000" } });
    fireEvent.click(second.getByRole("button", { name: "Save the value" }));
    expect(second.getByRole("button", { name: /Saving…/u })).toBeDefined();
    await act(async () => { leftBehind(new Error("Unavailable")); await Promise.resolve(); });
    await waitFor(() => { expect(useToastStore.getState().toasts).toHaveLength(1); });
    expect(second.getByRole("button", { name: /Saving…/u })).toBeDefined();
  });

  it("refuses the words a person rewrote when a colleague set only the date since, shows their date, and saves once pressed again", async () => {
    const theirs = { nextActionDueAt: "2026-10-09T12:00:00.000Z" };
    // The API's rule for the date: one a colleague set that the person did not see is kept.
    mocks.updateOpportunity.mockImplementation((_id: string, body: {
      readonly nextAction?: string; readonly nextActionDueAt?: string | null; readonly seen?: { readonly nextActionDueAt?: string | null };
    }) => {
      const saw = body.seen?.nextActionDueAt;
      return saw !== undefined && saw !== theirs.nextActionDueAt && body.nextActionDueAt !== theirs.nextActionDueAt
        ? Promise.reject(changedSince(["nextActionDueAt"], theirs))
        : Promise.resolve(deal({ ...theirs, nextAction: "Send the contract" }));
    });
    mocks.getOpportunity.mockResolvedValueOnce(detail()).mockResolvedValue(detail({}, theirs));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change" }));
    fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the contract" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the next step" }));

    expect(await panel.findByText("This deal was changed elsewhere at 10:32, so nothing was saved. The saved version is shown beside yours.")).toBeDefined();
    expect(panel.getByTestId("deal-due-elsewhere").textContent).toBe("Saved elsewhere: 9 Oct 2026");
    expect((panel.getAllByLabelText("Due on")[0] as HTMLInputElement).value).toBe("2026-10-09");
    expect(panel.getByDisplayValue("Send the contract")).toBeDefined();
    expect(panel.queryByTestId("deal-next-elsewhere")).toBeNull();

    fireEvent.click(panel.getByRole("button", { name: "Save the next step" }));
    await waitFor(() => {
      expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", {
        nextAction: "Send the contract", nextActionDueAt: theirs.nextActionDueAt,
        seen: { nextAction: "Confirm the date and numbers", nextActionDueAt: theirs.nextActionDueAt },
      });
    });
    await waitFor(() => { expect(panel.queryByLabelText("What is owed next")).toBeNull(); });
  });

  it("names the words it saw when only the date is changed, so a colleague's new words are never put under it unseen", async () => {
    mocks.updateOpportunity.mockResolvedValue(deal({ nextActionDueAt: "2026-10-09T12:00:00.000Z" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change" }));
    fireEvent.change(panel.getAllByLabelText("Due on")[0] as HTMLElement, { target: { value: "2026-10-09" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the next step" }));
    await waitFor(() => {
      expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", {
        nextAction: "Confirm the date and numbers", nextActionDueAt: "2026-10-09T11:00:00.000Z",
        seen: { nextAction: "Confirm the date and numbers", nextActionDueAt: "2026-10-02T12:00:00.000Z" },
      });
    });
  });

  describe("when the person has left the deal and come back", () => {
    const twoDeals = (): void => {
      mocks.getPipeline.mockResolvedValue(pipeline({ opportunities: [deal(), deal({ id: "opp2", title: "Merchants dinner" })] }));
      mocks.getOpportunity.mockImplementation((id: string) => Promise.resolve(id === "opp2" ? detail({}, { id: "opp2", title: "Merchants dinner" }) : detail()));
    };

    /** Presses Save on a typed value, goes to the other deal and returns to this one: its panel. */
    async function saveLeaveAndReturn(): Promise<HTMLElement> {
      const first = within(await openDeal());
      fireEvent.click(first.getByRole("button", { name: "Change the value" }));
      fireEvent.change(first.getByLabelText("Estimated value, in pounds"), { target: { value: "15000" } });
      fireEvent.click(first.getByRole("button", { name: "Save the value" }));
      fireEvent.click(row(/^Merchants dinner,/u));
      await screen.findByRole("heading", { level: 2, name: "Merchants dinner" });
      return openDeal();
    }

    it("says a save refused meanwhile in a notice holding the figure, not beside a panel that no longer has it", async () => {
      useToastStore.setState({ toasts: [] });
      let refuse: (error: unknown) => void = () => undefined;
      twoDeals();
      mocks.updateOpportunity.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
      render(<PipelineDesk />);
      const back = within(await saveLeaveAndReturn());
      await act(async () => {
        refuse(changedSince(["estimatedValueMinor"], { estimatedValueMinor: 1_900_000 }));
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(useToastStore.getState().toasts.map((toast) => [toast.message, toast.stays])).toEqual([
          ["Henderson wedding: the value £15,000 was not saved. It was changed elsewhere; open the deal to see what was saved.", true],
        ]);
      });
      // Nothing on the panel claims a saved version "beside" figures that are gone.
      expect(back.queryByText(/changed elsewhere at/u)).toBeNull();
      expect(back.queryByLabelText("Estimated value, in pounds")).toBeNull();
    });

    it("holds a second Save while the first is still out, and shows the first still saving", async () => {
      let first: (saved: unknown) => void = () => undefined;
      twoDeals();
      mocks.updateOpportunity.mockReturnValueOnce(new Promise((resolve) => { first = resolve; })).mockResolvedValue(deal({ estimatedValueMinor: 2_000_000 }));
      render(<PipelineDesk />);
      const back = within(await saveLeaveAndReturn());
      fireEvent.click(back.getByRole("button", { name: "Change the value" }));
      fireEvent.change(back.getByLabelText("Estimated value, in pounds"), { target: { value: "20000" } });
      const form = back.getByLabelText("Estimated value, in pounds").closest("form");
      if (form === null) throw new Error("No form");
      fireEvent.submit(form);
      expect(mocks.updateOpportunity).toHaveBeenCalledTimes(1);
      expect(back.getByRole("button", { name: /Saving…/u })).toBeDefined();

      await act(async () => { first(deal({ estimatedValueMinor: 1_500_000 })); await Promise.resolve(); });
      await waitFor(() => { expect(back.queryByRole("button", { name: /Saving…/u })).toBeNull(); });
    });
  });

  it("shows the next person who signs in nothing of a save that answered after the first signed out", async () => {
    useToastStore.setState({ toasts: [] });
    let answerWith: (error: unknown) => void = () => undefined;
    mocks.getOpportunity.mockResolvedValue(detail());
    mocks.updateOpportunity.mockReturnValueOnce(new Promise((_resolve, reject) => { answerWith = reject; }));
    const desk = render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change the value" }));
    fireEvent.change(panel.getByLabelText("Estimated value, in pounds"), { target: { value: "15000" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    // The person leaves the desk and signs out with the save still out.
    desk.unmount();
    act(() => { useAuthStore.getState().logout(); });
    await act(async () => {
      answerWith(changedSince(["estimatedValueMinor"], { estimatedValueMinor: 1_900_000 }));
      await Promise.resolve();
    });
    // The next person signs in, without the page being loaded again.
    act(() => { useAuthStore.getState().setUser({ ...STAFF, id: "u2", name: "" }); });
    const toasts = render(<ToastContainer />);
    expect(within(toasts.container).queryByRole("alert")).toBeNull();
    expect(useToastStore.getState().toasts).toEqual([]);
  });

  it("stamps a notice that stays with the person whose save it is", async () => {
    useToastStore.setState({ toasts: [] });
    let answerWith: (error: unknown) => void = () => undefined;
    mocks.getPipeline.mockResolvedValue(pipeline({ opportunities: [deal(), deal({ id: "opp2", title: "Merchants dinner" })] }));
    mocks.getOpportunity.mockImplementation((id: string) => Promise.resolve(id === "opp2" ? detail({}, { id: "opp2", title: "Merchants dinner" }) : detail()));
    mocks.updateOpportunity.mockReturnValueOnce(new Promise((_resolve, reject) => { answerWith = reject; }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change the value" }));
    fireEvent.change(panel.getByLabelText("Estimated value, in pounds"), { target: { value: "15000" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    fireEvent.click(row(/^Merchants dinner,/u));
    await screen.findByRole("heading", { level: 2, name: "Merchants dinner" });
    await act(async () => { answerWith(new Error("Unavailable")); await Promise.resolve(); });
    await waitFor(() => { expect(useToastStore.getState().toasts.map((toast) => toast.person)).toEqual(["u1"]); });
  });

  it("ties each Saved elsewhere hint to the field it speaks of, so the field says it when it is read", async () => {
    const theirValue = { estimatedValueMinor: 1_900_000 };
    const theirStep = { nextAction: "Call the client back", nextActionDueAt: "2026-10-05T12:00:00.000Z" };
    mocks.getOpportunity.mockResolvedValueOnce(detail()).mockResolvedValueOnce(detail({}, theirValue)).mockResolvedValue(detail({}, { ...theirValue, ...theirStep }));
    mocks.updateOpportunity
      .mockRejectedValueOnce(changedSince(["estimatedValueMinor"], theirValue))
      .mockRejectedValueOnce(changedSince(["nextAction", "nextActionDueAt"], { ...theirValue, ...theirStep }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change the value" }));
    fireEvent.change(panel.getByLabelText("Estimated value, in pounds"), { target: { value: "15000" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    await panel.findByTestId("deal-value-elsewhere");
    expect(describedBy(panel.getByLabelText("Estimated value, in pounds"))).toBe("Saved elsewhere: £19,000");
    fireEvent.click(panel.getByRole("button", { name: "Cancel" }));

    fireEvent.click(panel.getByRole("button", { name: "Change" }));
    fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the menus" } });
    fireEvent.change(panel.getAllByLabelText("Due on")[0] as HTMLElement, { target: { value: "2026-10-09" } });
    fireEvent.click(panel.getByRole("button", { name: "Save the next step" }));
    await panel.findByTestId("deal-next-elsewhere");
    expect(describedBy(panel.getByLabelText("What is owed next"))).toBe("Saved elsewhere: Call the client back");
    expect(describedBy(panel.getAllByLabelText("Due on")[0] as HTMLElement)).toBe("Saved elsewhere: 5 Oct 2026");
  });

  it("sends nothing when the editor is saved as it was opened", async () => {
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change" }));
    fireEvent.click(panel.getByRole("button", { name: "Save the next step" }));
    fireEvent.click(panel.getByRole("button", { name: "Change the value" }));
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    expect(mocks.updateOpportunity).not.toHaveBeenCalled();
    expect(panel.queryByLabelText("What is owed next")).toBeNull();
    expect(panel.queryByLabelText("Estimated value, in pounds")).toBeNull();
  });

  // A move replaces the deal's next step with its stage's own and clears the
  // date, so it says what the person saw of both, and a colleague's change to
  // either since refuses it: nothing is moved, the panel shows the deal as it
  // stands, and what the person typed to close it is still there.
  describe("when a move would replace a step or date a colleague changed since", () => {
    const theirs = { nextAction: "Call the client back", nextActionDueAt: "2026-10-05T12:00:00.000Z" };
    const SEEN_THEIRS = { nextAction: "Call the client back", nextActionDueAt: "2026-10-05T12:00:00.000Z" };
    /** The deal once somebody has moved it on: every stage has a step of its own, and a move clears the date. */
    const NEGOTIATING = {
      stage: "negotiation", nextAction: "Resolve quote or package changes before confirming the opportunity.", nextActionDueAt: null,
    };
    const WON_ELSEWHERE = {
      stage: "won", closedAt: "2026-10-02T09:32:00.000Z", nextAction: "Prepare the handoff path after proposal acceptance.", nextActionDueAt: null,
    };
    const LOST_TO = {
      competitorId: "aaaaaaaa-1111-4111-8111-000000000001", otherName: null, clientFigureMinor: 1_150_000, clientFigureBasis: "fixed",
    };
    const FIGURE = "Their figure in pounds, if the client gave one (optional)";

    /** Opens the form that marks a deal lost and gives all it takes: the reason, who won and their figure. */
    async function giveEverythingToClose(section: HTMLElement): Promise<void> {
      fireEvent.click(within(section).getByRole("button", { name: "Mark lost…" }));
      const form = within(await screen.findByTestId("deal-confirm-lost"));
      fireEvent.click(form.getByRole("button", { name: "Chose another venue" }));
      fireEvent.click(await form.findByRole("button", { name: "voco Grand Central" }));
      fireEvent.change(form.getByLabelText(FIGURE), { target: { value: "11,500" } });
    }

    /** Presses Mark lost in that form. */
    function pressMarkLost(): void {
      fireEvent.click(within(screen.getByTestId("deal-confirm-lost")).getByRole("button", { name: "Mark lost" }));
    }

    /** What that form holds, as the person sees it. */
    function closingHolds(): { readonly reason: string; readonly venue: string | null; readonly figure: string } {
      const form = within(screen.getByTestId("deal-confirm-lost"));
      return {
        reason: form.getByLabelText<HTMLTextAreaElement>("Why it was lost").value,
        venue: form.getByRole("button", { name: "voco Grand Central" }).getAttribute("aria-pressed"),
        figure: form.getByLabelText<HTMLInputElement>(FIGURE).value,
      };
    }
    const EVERYTHING = { reason: "Chose another venue", venue: "true", figure: "11,500" };

    /** Adding a follow-up reads the deal again, quietly, with no move made. */
    function addFollowUp(section: HTMLElement): void {
      mocks.addFollowUpTask.mockResolvedValue(followUp({ id: "task2", title: "Book the piper" }));
      fireEvent.change(within(section).getByLabelText("A follow-up"), { target: { value: "Book the piper" } });
      fireEvent.click(within(section).getByRole("button", { name: "Add" }));
    }

    it("refuses a step on, says so, shows the colleague's step and date, and moves it once pressed again", async () => {
      // The deal is read again, slowly: what the panel shows meanwhile is the refusal's own.
      mocks.getOpportunity.mockResolvedValueOnce(detail()).mockReturnValue(new Promise(() => undefined));
      mocks.updateOpportunity
        .mockRejectedValueOnce(changedSince(["nextAction", "nextActionDueAt"], theirs))
        .mockResolvedValueOnce(deal({ stage: "qualified" }));
      render(<PipelineDesk />);
      const panel = within(await openDeal());

      fireEvent.click(panel.getByRole("button", { name: "Mark qualified" }));

      expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", { stage: "qualified", note: null, seen: SEEN_STEP });
      expect(await panel.findByText("This deal was changed elsewhere at 10:32, so nothing was changed. It now stands as shown above.")).toBeDefined();
      // The deal stands as the colleague left it, and has not moved.
      expect(panel.getByText("Call the client back")).toBeDefined();
      expect(panel.getByRole("button", { name: "Mark qualified" })).toBeDefined();
      expect(screen.queryByText("Henderson wedding is now qualified.")).toBeNull();
      expect(mocks.updateOpportunity).toHaveBeenCalledTimes(1);

      // Pressed again, the move says it saw the colleague's step and date, and goes.
      fireEvent.click(panel.getByRole("button", { name: "Mark qualified" }));
      await waitFor(() => {
        expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", { stage: "qualified", note: null, seen: SEEN_THEIRS });
      });
      expect(await screen.findByText("Henderson wedding is now qualified.")).toBeDefined();
    });

    it("keeps the reason and who won that were typed when closing is refused, and closes once pressed again", async () => {
      const standing = { stage: "proposal_sent", ...theirs };
      const lostTo = { competitorId: "aaaaaaaa-1111-4111-8111-000000000001", otherName: null, clientFigureMinor: 1_150_000, clientFigureBasis: "fixed" };
      // The deal is read again, slowly: what the panel shows meanwhile is the refusal's own.
      mocks.getOpportunity.mockResolvedValueOnce(detail({}, { stage: "proposal_sent" })).mockReturnValue(new Promise(() => undefined));
      mocks.updateOpportunity
        .mockRejectedValueOnce(changedSince(["nextAction", "nextActionDueAt"], standing))
        .mockResolvedValueOnce(deal({ stage: "lost", closedAt: NOW }));
      render(<PipelineDesk />);
      const panel = within(await openDeal());
      fireEvent.click(panel.getByRole("button", { name: "Mark lost…" }));
      const confirm = within(await screen.findByTestId("deal-confirm-lost"));
      fireEvent.click(confirm.getByRole("button", { name: "Chose another venue" }));
      fireEvent.click(await confirm.findByRole("button", { name: "voco Grand Central" }));
      fireEvent.change(confirm.getByLabelText("Their figure in pounds, if the client gave one (optional)"), { target: { value: "11,500" } });
      fireEvent.click(confirm.getByRole("button", { name: "Mark lost" }));

      expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", { stage: "lost", note: "Chose another venue", lostTo, seen: SEEN_STEP });
      expect(await panel.findByText("This deal was changed elsewhere at 10:32, so nothing was changed. It now stands as shown above. Your words are still here.")).toBeDefined();
      // Nothing typed is lost, and the colleague's step is shown above it.
      const again = within(screen.getByTestId("deal-confirm-lost"));
      expect(again.getByLabelText<HTMLTextAreaElement>("Why it was lost").value).toBe("Chose another venue");
      expect(again.getByRole("button", { name: "voco Grand Central" }).getAttribute("aria-pressed")).toBe("true");
      expect(again.getByLabelText<HTMLInputElement>("Their figure in pounds, if the client gave one (optional)").value).toBe("11,500");
      expect(panel.getByText("Call the client back")).toBeDefined();

      fireEvent.click(again.getByRole("button", { name: "Mark lost" }));
      await waitFor(() => {
        expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", { stage: "lost", note: "Chose another venue", lostTo, seen: SEEN_THEIRS });
      });
      await waitFor(() => { expect(screen.queryByTestId("deal-confirm-lost")).toBeNull(); });
    });

    for (const [where, stage, standing, person] of [
      ["Negotiation", "Negotiation", NEGOTIATING, STAFF],
      // The API lets a platform administrator make any move, so its refusal
      // can name a stage the desk itself would not offer the closing from.
      ["Won and a platform administrator is closing it", "Won", WON_ELSEWHERE, { ...STAFF, platformRole: "admin" as const }],
    ] as const) {
      it(`keeps the closing form and everything in it when the refused deal now stands at ${where}, and closes it on the next press`, async () => {
        useAuthStore.getState().setUser(person);
        mocks.getOpportunity.mockResolvedValueOnce(detail({}, { stage: "proposal_sent" })).mockResolvedValue(detail({}, standing));
        mocks.updateOpportunity
          .mockRejectedValueOnce(changedSince(["nextAction", "nextActionDueAt"], standing))
          .mockResolvedValueOnce(deal({ stage: "lost", closedAt: NOW }));
        render(<PipelineDesk />);
        const section = await openDeal();
        const panel = within(section);
        await giveEverythingToClose(section);
        pressMarkLost();

        expect(await panel.findByText("This deal was changed elsewhere at 10:32, so nothing was changed. It now stands as shown above. Your words are still here.")).toBeDefined();
        expect(panel.getByText(stage, { selector: ".pl-path li[aria-current]" })).toBeDefined();
        expect(closingHolds()).toEqual(EVERYTHING);
        // Read again, the deal stands at the same stage and the form is still there.
        await waitFor(() => { expect(mocks.getOpportunity).toHaveBeenCalledTimes(2); });
        await settle();
        expect(closingHolds()).toEqual(EVERYTHING);

        pressMarkLost();
        await waitFor(() => {
          expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", {
            stage: "lost", note: "Chose another venue", lostTo: LOST_TO, seen: { nextAction: standing.nextAction, nextActionDueAt: null },
          });
        });
        expect(await screen.findByText("Henderson wedding is now lost.")).toBeDefined();
        await waitFor(() => { expect(screen.queryByTestId("deal-confirm-lost")).toBeNull(); });
      });
    }

    it("keeps the closing form when the deal moves on as the press lands, says so in words that are true, and closes it on the next press", async () => {
      mocks.getOpportunity.mockResolvedValueOnce(detail({}, { stage: "proposal_sent" })).mockResolvedValue(detail({}, NEGOTIATING));
      mocks.updateOpportunity
        .mockRejectedValueOnce(new ApiError(409, "The deal changed after this screen read it", "OPPORTUNITY_STAGE_CHANGED"))
        .mockResolvedValueOnce(deal({ stage: "lost", closedAt: NOW }));
      render(<PipelineDesk />);
      const section = await openDeal();
      const panel = within(section);
      await giveEverythingToClose(section);
      pressMarkLost();

      expect(await panel.findByText("This deal moved on as you pressed, so nothing was changed. Your words are still here.")).toBeDefined();
      expect(await panel.findByText("Negotiation", { selector: ".pl-path li" })).toBeDefined();
      expect(closingHolds()).toEqual(EVERYTHING);
      pressMarkLost();
      await waitFor(() => {
        expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", {
          stage: "lost", note: "Chose another venue", lostTo: LOST_TO, seen: { nextAction: NEGOTIATING.nextAction, nextActionDueAt: null },
        });
      });
    });

    it("waits for the answer of a closing that is out though a re-read already finds the deal lost by it, and then puts the form away", async () => {
      let older: (read: unknown) => void = () => undefined;
      let answer: (saved: unknown) => void = () => undefined;
      const lost = { stage: "lost", closedAt: NOW };
      mocks.getOpportunity
        .mockResolvedValueOnce(detail({}, { stage: "proposal_sent" }))
        .mockReturnValueOnce(new Promise((resolve) => { older = resolve; }))
        .mockResolvedValue(detail({}, lost));
      mocks.updateOpportunity.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
      render(<PipelineDesk />);
      const section = await openDeal();
      const panel = within(section);
      await giveEverythingToClose(section);
      addFollowUp(section);
      await waitFor(() => { expect(mocks.getOpportunity).toHaveBeenCalledTimes(2); });
      await waitFor(() => { expect(panel.getByRole("button", { name: "Mark lost" })).toHaveProperty("disabled", false); });
      pressMarkLost();
      await act(async () => { older(detail({}, lost)); await Promise.resolve(); });

      // The re-read has landed once the path says the deal is lost.
      expect(await panel.findByText("Lost", { selector: ".pl-path li" })).toBeDefined();
      expect(closingHolds()).toEqual(EVERYTHING);
      expect(panel.queryByText(/was not made/u)).toBeNull();

      await act(async () => { answer(deal(lost)); await Promise.resolve(); });
      expect(await screen.findByText("Henderson wedding is now lost.")).toBeDefined();
      await waitFor(() => { expect(screen.queryByTestId("deal-confirm-lost")).toBeNull(); });
      expect(panel.queryByText(/was not made/u)).toBeNull();
    });

    for (const [given, reason, venue] of [
      ["a reason typed", "They went quiet after the tasting.", "false"],
      ["only the venue they chose", "", "true"],
    ] as const) {
      it(`keeps a closing form holding ${given} when a re-read finds the deal at a stage it can still be closed from`, async () => {
        mocks.getOpportunity.mockResolvedValueOnce(detail({}, { stage: "proposal_sent" })).mockResolvedValue(detail({}, NEGOTIATING));
        render(<PipelineDesk />);
        const section = await openDeal();
        fireEvent.click(within(section).getByRole("button", { name: "Mark lost…" }));
        const form = within(await screen.findByTestId("deal-confirm-lost"));
        const theirVenue = await form.findByRole("button", { name: "voco Grand Central" });
        if (reason === "") fireEvent.click(theirVenue);
        else fireEvent.change(form.getByLabelText("Why it was lost"), { target: { value: reason } });
        addFollowUp(section);

        // The re-read has landed once the path shows the stage the deal moved to.
        expect(await within(section).findByText("Negotiation", { selector: ".pl-path li" })).toBeDefined();
        const still = within(screen.getByTestId("deal-confirm-lost"));
        expect(still.getByLabelText<HTMLTextAreaElement>("Why it was lost").value).toBe(reason);
        expect(still.getByRole("button", { name: "voco Grand Central" }).getAttribute("aria-pressed")).toBe(venue);
      });
    }

    for (const [when, refusal] of [
      ["a re-read finds it won", null],
      ["the press finds it won", new ApiError(422, "Cannot transition", "INVALID_TRANSITION")],
      ["a re-read finds it won after a refusal kept the form", changedSince(["nextAction", "nextActionDueAt"], { stage: "proposal_sent", ...theirs })],
    ] as const) {
      it(`says everything that was given to close a deal lost when ${when}, and offers that closing no more`, async () => {
        mocks.getOpportunity.mockResolvedValueOnce(detail({}, { stage: "proposal_sent" })).mockResolvedValue(detail({}, WON_ELSEWHERE));
        if (refusal !== null) mocks.updateOpportunity.mockRejectedValueOnce(refusal);
        render(<PipelineDesk />);
        const section = await openDeal();
        const panel = within(section);
        await giveEverythingToClose(section);
        if (refusal === null) addFollowUp(section);
        else pressMarkLost();

        expect(await panel.findByText(
          "This deal is now Won, so the move to Lost was not made. You had given the reason \"Chose another venue\", the venue \"voco Grand Central\" and the figure \"11,500\" in total.",
        )).toBeDefined();
        expect(screen.queryByTestId("deal-confirm-lost")).toBeNull();
        // Nothing beside it says the words are still in a form, or says less.
        expect(panel.queryByText(/Your words are still here/u)).toBeNull();
        expect(panel.queryByText(/^That move is not open/u)).toBeNull();
      });
    }

    /** The deal closed as lost, with the reason and the winner its newest move holds. */
    function lostWith(note: string, by: string, won: { readonly name: string; readonly competitorId: string | null; readonly figure: number | null } | null): Record<string, unknown> {
      return detail({
        history: [{
          id: "move2", fromStage: "proposal_sent", toStage: "lost", note, changedByName: by, createdAt: "2026-10-02T09:32:00.000Z",
          lostTo: won === null ? null
            : { name: won.name, competitorId: won.competitorId, clientFigureMinor: won.figure, clientFigureBasis: won.figure === null ? null : "fixed", currency: "GBP" },
        }],
      }, { stage: "lost", closedAt: "2026-10-02T09:32:00.000Z" });
    }
    const VOCO = { name: "voco Grand Central", competitorId: "aaaaaaaa-1111-4111-8111-000000000001", figure: 1_150_000 };
    const GAVE_EVERYTHING = "This deal was already marked Lost, so yours was not saved. You had given the reason \"Chose another venue\", the venue \"voco Grand Central\" and the figure \"11,500\" in total. Add it as a note to keep it.";

    it("says a closing was not saved, with everything given in it, when a colleague had closed the deal for a reason of their own", async () => {
      mocks.getOpportunity.mockResolvedValueOnce(detail({}, { stage: "proposal_sent" })).mockResolvedValue(lostWith("Over budget", "Ann Reid", null));
      mocks.updateOpportunity.mockRejectedValueOnce(new ApiError(409, "The deal changed after this screen read it", "OPPORTUNITY_STAGE_CHANGED",
        { opportunity: deal({ stage: "lost" }) }));
      render(<PipelineDesk />);
      const section = await openDeal();
      const panel = within(section);
      await giveEverythingToClose(section);
      pressMarkLost();

      expect(await panel.findByText(GAVE_EVERYTHING)).toBeDefined();
      expect(screen.queryByTestId("deal-confirm-lost")).toBeNull();
      expect(screen.queryByText("Henderson wedding is now lost.")).toBeNull();
      expect(panel.queryByText(/Your words are still here/u)).toBeNull();
    });

    for (const [what, newest, says] of [
      ["holds that closing, says nothing of a move not made", lostWith("Chose another venue", "Catherine Tait", VOCO), null],
      ["holds another reason, says the one given here is not saved", lostWith("Over budget", "Ann Reid", VOCO), GAVE_EVERYTHING],
      ["holds another figure, says what was given here is not saved", lostWith("Chose another venue", "Ann Reid", { ...VOCO, figure: 990_000 }), GAVE_EVERYTHING],
      ["holds another venue, says what was given here is not saved", lostWith("Chose another venue", "Ann Reid", { ...VOCO, name: "TEST ONLY rooms", competitorId: null }), GAVE_EVERYTHING],
      ["holds no winner, says what was given here is not saved", lostWith("Chose another venue", "Ann Reid", null), GAVE_EVERYTHING],
    ] as const) {
      it(`when a closing's answer never came and the deal, read again, ${what}`, async () => {
        mocks.getOpportunity.mockResolvedValueOnce(detail({}, { stage: "proposal_sent" })).mockResolvedValue(newest);
        mocks.updateOpportunity.mockRejectedValueOnce(new Error("Failed to fetch"));
        render(<PipelineDesk />);
        const section = await openDeal();
        const panel = within(section);
        await giveEverythingToClose(section);
        pressMarkLost();
        // No answer came, so the deal is read again: it has landed once the path says the deal is lost.
        expect(await panel.findByText("Lost", { selector: ".pl-path li" })).toBeDefined();
        expect(screen.queryByTestId("deal-confirm-lost")).toBeNull();
        expect(panel.queryByText(/was not made/u)).toBeNull();
        expect(panel.queryByText("That did not save. The deal has not moved.")).toBeNull();
        expect(panel.queryByTestId("deal-words-put-away")?.textContent ?? null).toBe(says);
        // Found on the record, it is said to be made, as an answer would have said it: the form does not go without a word.
        const made = await panel.findAllByRole("status").then((regions) => regions.some((region) => region.textContent === "Henderson wedding is now lost."));
        expect(made).toBe(says === null);
      });
    }

    it("says no words are still there once the form they were in is empty and gone", async () => {
      const standing = { stage: "proposal_sent", ...theirs };
      // The read after the refusal is slow, and finds the deal moved on once more. Nothing else is pressed meanwhile:
      // any other change would take the sentence away by itself.
      let readAfter: (answer: unknown) => void = () => undefined;
      mocks.getOpportunity.mockResolvedValueOnce(detail({}, { stage: "proposal_sent" }))
        .mockReturnValueOnce(new Promise((resolve) => { readAfter = resolve; })).mockResolvedValue(detail({}, NEGOTIATING));
      mocks.updateOpportunity.mockRejectedValueOnce(changedSince(["nextAction", "nextActionDueAt"], standing));
      render(<PipelineDesk />);
      const section = await openDeal();
      const panel = within(section);
      fireEvent.click(panel.getByRole("button", { name: "Mark lost…" }));
      fireEvent.click(within(await screen.findByTestId("deal-confirm-lost")).getByRole("button", { name: "Over budget" }));
      pressMarkLost();
      expect(await panel.findByText(/Your words are still here\.$/u)).toBeDefined();
      await waitFor(() => { expect(mocks.getOpportunity).toHaveBeenCalledTimes(2); });
      await settle();

      fireEvent.change(within(screen.getByTestId("deal-confirm-lost")).getByLabelText("Why it was lost"), { target: { value: "" } });
      await act(async () => { readAfter(detail({}, NEGOTIATING)); await Promise.resolve(); });
      expect(await panel.findByText("Negotiation", { selector: ".pl-path li" })).toBeDefined();
      expect(screen.queryByTestId("deal-confirm-lost")).toBeNull();
      expect(panel.queryByText(/Your words are still here/u)).toBeNull();
    });

    it("names the step the deal has, a colleague's, when a press on the stage they had moved it to puts typed words away", async () => {
      const moved = { stage: "qualified", ...theirs };
      mocks.getOpportunity.mockResolvedValueOnce(detail()).mockResolvedValue(detail({}, moved));
      // The deal has that stage already, so the press writes nothing and the colleague's step stands.
      mocks.updateOpportunity.mockResolvedValueOnce(deal(moved));
      render(<PipelineDesk />);
      const panel = within(await openDeal());
      fireEvent.click(panel.getByRole("button", { name: "Change" }));
      fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the menus" } });
      fireEvent.click(panel.getByRole("button", { name: "Mark qualified" }));

      expect(await panel.findByText(
        "The next step \"Send the menus\" due 2 Oct 2026 was not saved. The deal's next step is now \"Call the client back\" due 5 Oct 2026.",
      )).toBeDefined();
    });

    it("takes the refusal away with the form when Keep it open is chosen, and closes the deal from a form opened afresh", async () => {
      const standing = { stage: "proposal_sent", ...theirs };
      mocks.getOpportunity.mockResolvedValueOnce(detail({}, { stage: "proposal_sent" })).mockResolvedValue(detail({}, standing));
      mocks.updateOpportunity
        .mockRejectedValueOnce(changedSince(["nextAction", "nextActionDueAt"], standing))
        .mockResolvedValueOnce(deal({ stage: "lost", closedAt: NOW }));
      render(<PipelineDesk />);
      const section = await openDeal();
      const panel = within(section);
      await giveEverythingToClose(section);
      pressMarkLost();
      expect(await panel.findByText(/Your words are still here\.$/u)).toBeDefined();

      fireEvent.click(panel.getByRole("button", { name: "Keep it open" }));
      expect(screen.queryByTestId("deal-confirm-lost")).toBeNull();
      expect(panel.queryByText(/^This deal was changed elsewhere/u)).toBeNull();
      expect(panel.getByText("Call the client back")).toBeDefined();

      fireEvent.click(panel.getByRole("button", { name: "Mark lost…" }));
      const afresh = within(await screen.findByTestId("deal-confirm-lost"));
      expect(afresh.getByLabelText<HTMLTextAreaElement>("Why it was lost").value).toBe("");
      fireEvent.click(afresh.getByRole("button", { name: "Over budget" }));
      pressMarkLost();
      await waitFor(() => {
        expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", { stage: "lost", note: "Over budget", seen: SEEN_THEIRS });
      });
    });

    // While the next step's editor is open the panel draws it in place of the
    // deal's own step, so a move says what the editor was opened on, and a
    // refused one shows what a colleague saved beside it, as a refused save does.
    for (const [written, words, day, shown, said] of [
      [
        "words typed", "Send the menus", null, { text: "Send the menus", day: "2026-10-05" },
        "The next step \"Send the menus\" due 5 Oct 2026 was not saved. The deal's next step is now \"Confirm the date and numbers\" due 2 Oct 2026.",
      ],
      ["nothing typed", null, null, { text: "Call the client back", day: "2026-10-05" }, null],
      [
        "only its date changed", null, "2026-10-09", { text: "Call the client back", day: "2026-10-09" },
        "The next step \"Call the client back\" due 9 Oct 2026 was not saved. The deal's next step is now \"Confirm the date and numbers\" due 2 Oct 2026.",
      ],
    ] as const) {
      it(`shows the colleague's step and date beside an open editor with ${written} when a move is refused, and moves the deal once pressed again`, async () => {
        mocks.getOpportunity.mockResolvedValueOnce(detail()).mockResolvedValueOnce(detail({}, theirs)).mockResolvedValue(detail({}, { stage: "qualified" }));
        mocks.updateOpportunity
          .mockRejectedValueOnce(changedSince(["nextAction", "nextActionDueAt"], theirs))
          .mockResolvedValueOnce(deal({ stage: "qualified" }));
        render(<PipelineDesk />);
        const panel = within(await openDeal());
        fireEvent.click(panel.getByRole("button", { name: "Change" }));
        if (words !== null) fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: words } });
        if (day !== null) fireEvent.change(panel.getAllByLabelText("Due on")[0] as HTMLElement, { target: { value: day } });
        fireEvent.click(panel.getByRole("button", { name: "Mark qualified" }));

        expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", { stage: "qualified", note: null, seen: SEEN_STEP });
        expect((await panel.findByTestId("deal-next-elsewhere")).textContent).toBe("Saved elsewhere: Call the client back");
        expect(panel.getByTestId("deal-due-elsewhere").textContent).toBe("Saved elsewhere: 5 Oct 2026");
        expect(panel.getByText("This deal was changed elsewhere at 10:32, so nothing was changed. It now stands as shown above.")).toBeDefined();
        // What the person wrote stays as written; a field they left alone takes the colleague's.
        expect(panel.getByLabelText<HTMLInputElement>("What is owed next").value).toBe(shown.text);
        expect((panel.getAllByLabelText("Due on")[0] as HTMLInputElement).value).toBe(shown.day);

        fireEvent.click(panel.getByRole("button", { name: "Mark qualified" }));
        await waitFor(() => {
          expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", { stage: "qualified", note: null, seen: SEEN_THEIRS });
        });
        expect(await screen.findByText("Henderson wedding is now qualified.")).toBeDefined();
        await waitFor(() => { expect(panel.queryByLabelText("What is owed next")).toBeNull(); });
        if (said === null) expect(panel.queryByText(/was not saved/u)).toBeNull();
        else expect(panel.getByText(said)).toBeDefined();
      });
    }

    it("shows the colleague's step beside the open editor when closing is refused, and keeps the closing form too", async () => {
      const standing = { stage: "proposal_sent", ...theirs };
      mocks.getOpportunity.mockResolvedValueOnce(detail({}, { stage: "proposal_sent" })).mockResolvedValue(detail({}, standing));
      mocks.updateOpportunity
        .mockRejectedValueOnce(changedSince(["nextAction", "nextActionDueAt"], standing))
        .mockReturnValueOnce(new Promise(() => undefined));
      render(<PipelineDesk />);
      const section = await openDeal();
      const panel = within(section);
      fireEvent.click(panel.getByRole("button", { name: "Change" }));
      fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the menus" } });
      await giveEverythingToClose(section);
      pressMarkLost();

      expect((await panel.findByTestId("deal-next-elsewhere")).textContent).toBe("Saved elsewhere: Call the client back");
      expect(panel.getByTestId("deal-due-elsewhere").textContent).toBe("Saved elsewhere: 5 Oct 2026");
      expect(panel.getByDisplayValue("Send the menus")).toBeDefined();
      expect(closingHolds()).toEqual(EVERYTHING);
      pressMarkLost();
      await waitFor(() => {
        expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", { stage: "lost", note: "Chose another venue", lostTo: LOST_TO, seen: SEEN_THEIRS });
      });
    });

    it("keeps words typed in the editor while a move was out, with the colleague's beside them, once it comes back refused", async () => {
      let refuse: (error: unknown) => void = () => undefined;
      mocks.getOpportunity.mockResolvedValueOnce(detail()).mockResolvedValue(detail({}, theirs));
      mocks.updateOpportunity.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
      render(<PipelineDesk />);
      const panel = within(await openDeal());
      fireEvent.click(panel.getByRole("button", { name: "Change" }));
      fireEvent.click(panel.getByRole("button", { name: "Mark qualified" }));
      fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the menus" } });
      await act(async () => { refuse(changedSince(["nextAction", "nextActionDueAt"], theirs)); await Promise.resolve(); });

      expect((await panel.findByTestId("deal-next-elsewhere")).textContent).toBe("Saved elsewhere: Call the client back");
      expect(panel.getByDisplayValue("Send the menus")).toBeDefined();
      expect((panel.getAllByLabelText("Due on")[0] as HTMLInputElement).value).toBe("2026-10-05");
    });

    it("refuses a move first when a quiet re-read brought a colleague's step under the open editor, and shows the step before one goes", async () => {
      const reread = { ...theirs, estimatedValueMinor: 1_900_000 };
      mocks.getOpportunity.mockResolvedValueOnce(detail()).mockResolvedValue(detail({}, reread));
      mocks.addOpportunityActivity.mockResolvedValue({ id: "act2" });
      // The API's rule: a step stored as other than the move says it saw refuses the move.
      mocks.updateOpportunity.mockImplementation((_id: string, body: { readonly seen?: { readonly nextAction?: string } }) =>
        body.seen?.nextAction === theirs.nextAction
          ? Promise.resolve(deal({ stage: "qualified" }))
          : Promise.reject(changedSince(["nextAction", "nextActionDueAt"], reread)));
      render(<PipelineDesk />);
      const panel = within(await openDeal());
      fireEvent.click(panel.getByRole("button", { name: "Change" }));
      fireEvent.change(panel.getByLabelText("Add a note"), { target: { value: "Wants the piper at seven." } });
      fireEvent.click(panel.getByRole("button", { name: "Add the note" }));
      // The re-read has landed once the panel shows the value it brought.
      expect(await panel.findByText("£19,000")).toBeDefined();
      await waitFor(() => { expect(panel.getByRole("button", { name: "Mark qualified" })).toHaveProperty("disabled", false); });

      fireEvent.click(panel.getByRole("button", { name: "Mark qualified" }));
      expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", { stage: "qualified", note: null, seen: SEEN_STEP });
      expect((await panel.findByTestId("deal-next-elsewhere")).textContent).toBe("Saved elsewhere: Call the client back");
      expect(panel.getByTestId("deal-due-elsewhere").textContent).toBe("Saved elsewhere: 5 Oct 2026");
      expect(screen.queryByText("Henderson wedding is now qualified.")).toBeNull();

      fireEvent.click(panel.getByRole("button", { name: "Mark qualified" }));
      expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", { stage: "qualified", note: null, seen: SEEN_THEIRS });
      expect(await screen.findByText("Henderson wedding is now qualified.")).toBeDefined();
    });

    it("says the next step that was typed and not saved when the person's own move puts its editor away", async () => {
      mocks.getOpportunity.mockResolvedValueOnce(detail()).mockResolvedValue(detail({}, { stage: "qualified" }));
      mocks.updateOpportunity.mockResolvedValueOnce(deal({ stage: "qualified" }));
      render(<PipelineDesk />);
      const panel = within(await openDeal());
      fireEvent.click(panel.getByRole("button", { name: "Change" }));
      fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the menus" } });
      fireEvent.change(panel.getAllByLabelText("Due on")[0] as HTMLElement, { target: { value: "2026-10-09" } });
      fireEvent.click(panel.getByRole("button", { name: "Mark qualified" }));

      expect(await panel.findByText(
        "The next step \"Send the menus\" due 9 Oct 2026 was not saved. The deal's next step is now \"Confirm the date and numbers\" due 2 Oct 2026.",
      )).toBeDefined();
      expect(panel.queryByLabelText("What is owed next")).toBeNull();
    });

    it("says the proposal draft is made and the deal was not moved when drafting one meets a colleague's step, and offers the move alone", async () => {
      const standing = { stage: "qualified", ...theirs };
      mocks.getOpportunity.mockResolvedValueOnce(detail({}, { stage: "qualified" })).mockResolvedValue(detail({ proposals: [proposal()] }, standing));
      mocks.createProposal.mockResolvedValue(proposal());
      mocks.updateOpportunity.mockRejectedValueOnce(changedSince(["nextAction", "nextActionDueAt"], standing));
      render(<PipelineDesk />);
      const panel = within(await openDeal());
      // Words typed for the next step are not lost to a move that was refused.
      fireEvent.click(panel.getByRole("button", { name: "Change" }));
      fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the menus" } });

      fireEvent.click(panel.getByRole("button", { name: "Draft a proposal" }));

      await waitFor(() => {
        expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", { stage: "proposal_drafting", note: "Proposal draft created", seen: SEEN_STEP });
      });
      expect(await panel.findByText(
        "This deal was changed elsewhere at 10:32, so it was not moved to Proposal drafting. It now stands as shown above. The proposal draft is made.",
      )).toBeDefined();
      // Their step stands beside the words, so what the sentence says is shown is.
      expect(panel.getByTestId("deal-next-elsewhere").textContent).toBe("Saved elsewhere: Call the client back");
      expect(panel.getByTestId("deal-due-elsewhere").textContent).toBe("Saved elsewhere: 5 Oct 2026");
      // The draft is made once; the deal offers the move alone.
      expect(await panel.findByRole("button", { name: "Move to Proposal drafting" })).toBeDefined();
      expect(panel.queryByRole("button", { name: "Draft a proposal" })).toBeNull();
      expect(mocks.createProposal).toHaveBeenCalledTimes(1);
      expect(panel.getByDisplayValue("Send the menus")).toBeDefined();
    });

    for (const [why, refusal, sentence, seenNext] of [
      [
        "a colleague's step refused the move", changedSince(["nextAction", "nextActionDueAt"], { stage: "qualified", ...theirs }),
        "This deal was changed elsewhere at 10:32, so it was not moved to Proposal drafting. It now stands as shown above. The proposal draft is made.",
        SEEN_THEIRS,
      ],
      ["the move was refused", new ApiError(403, "Not yours", "FORBIDDEN"), "The proposal draft is made, but the deal did not move to Proposal drafting.", SEEN_STEP],
    ] as const) {
      it(`makes one proposal draft however soon the button is pressed again once ${why}, and keeps the words typed for the next step`, async () => {
        // The deal is read again, slowly: what the panel offers meanwhile is by the draft's own answer.
        mocks.getOpportunity.mockResolvedValueOnce(detail({}, { stage: "qualified" })).mockReturnValue(new Promise(() => undefined));
        mocks.createProposal.mockResolvedValue(proposal());
        mocks.updateOpportunity.mockRejectedValueOnce(refusal).mockResolvedValueOnce(deal({ stage: "proposal_drafting" }));
        render(<PipelineDesk />);
        const panel = within(await openDeal());
        fireEvent.click(panel.getByRole("button", { name: "Change" }));
        fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the menus" } });
        fireEvent.click(panel.getByRole("button", { name: "Draft a proposal" }));

        const move = await panel.findByRole("button", { name: "Move to Proposal drafting" });
        expect(panel.queryByRole("button", { name: "Draft a proposal" })).toBeNull();
        expect(await panel.findByText(sentence)).toBeDefined();
        expect(panel.getByDisplayValue("Send the menus")).toBeDefined();
        expect(panel.getByRole("button", { name: /^Henderson wedding proposal/u })).toBeDefined();

        fireEvent.click(move);
        await waitFor(() => {
          expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", { stage: "proposal_drafting", note: null, seen: seenNext });
        });
        expect(mocks.createProposal).toHaveBeenCalledTimes(1);
      });
    }

    it("offers the move alone after a refused draft though a re-read begun before the draft lands while its move is out", async () => {
      let older: (read: unknown) => void = () => undefined;
      let refuse: (error: unknown) => void = () => undefined;
      mocks.getOpportunity
        .mockResolvedValueOnce(detail({}, { stage: "qualified" }))
        .mockReturnValueOnce(new Promise((resolve) => { older = resolve; }))
        .mockReturnValue(new Promise(() => undefined));
      mocks.addOpportunityActivity.mockResolvedValue({ id: "act2" });
      mocks.createProposal.mockResolvedValue(proposal());
      mocks.updateOpportunity.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
      render(<PipelineDesk />);
      const panel = within(await openDeal());
      fireEvent.change(panel.getByLabelText("Add a note"), { target: { value: "Wants the piper at seven." } });
      fireEvent.click(panel.getByRole("button", { name: "Add the note" }));
      await waitFor(() => { expect(mocks.getOpportunity).toHaveBeenCalledTimes(2); });
      await waitFor(() => { expect(panel.getByRole("button", { name: "Draft a proposal" })).toHaveProperty("disabled", false); });
      fireEvent.click(panel.getByRole("button", { name: "Draft a proposal" }));
      await waitFor(() => { expect(mocks.updateOpportunity).toHaveBeenCalledTimes(1); });

      await act(async () => { older(detail({}, { stage: "qualified", estimatedValueMinor: 1_900_000 })); await Promise.resolve(); });
      expect(await panel.findByText("£19,000")).toBeDefined();
      await act(async () => {
        refuse(changedSince(["nextAction", "nextActionDueAt"], { stage: "qualified", ...theirs }));
        await Promise.resolve();
      });
      expect(await panel.findByText(/The proposal draft is made\./u)).toBeDefined();
      expect(panel.queryByRole("button", { name: "Draft a proposal" })).toBeNull();
      expect(panel.getByRole("button", { name: "Move to Proposal drafting" })).toHaveProperty("disabled", false);
    });

    for (const [kind, stage, notice] of [
      ["a step on", "new", "Henderson wedding: the move to Qualified was not made. It was changed elsewhere; open the deal to see what was saved."],
      [
        "closing a deal", "proposal_sent",
        "Henderson wedding: the move to Lost, with the reason \"Chose another venue\", was not made. It was changed elsewhere; open the deal to see what was saved.",
      ],
      [
        "drafting a proposal", "qualified",
        "Henderson wedding: the proposal draft is made, but the move to Proposal drafting was not. The deal was changed elsewhere; open it to see what was saved.",
      ],
    ] as const) {
      it(`says ${kind} refused after the person moved to another deal in a notice that stays for them, naming its deal, and nothing on the deal now open`, async () => {
        useToastStore.setState({ toasts: [] });
        let refuse: (error: unknown) => void = () => undefined;
        mocks.getPipeline.mockResolvedValue(pipeline({ opportunities: [deal({ stage }), deal({ id: "opp2", title: "Merchants dinner" })] }));
        mocks.getOpportunity.mockImplementation((id: string) => Promise.resolve(id === "opp2"
          ? detail({}, { id: "opp2", title: "Merchants dinner" })
          : detail({}, { stage, ...theirs })));
        mocks.updateOpportunity.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
        mocks.createProposal.mockResolvedValue(proposal());
        render(<PipelineDesk />);
        const panel = within(await openDeal());
        if (stage === "new") {
          fireEvent.click(panel.getByRole("button", { name: "Mark qualified" }));
        } else if (stage === "qualified") {
          fireEvent.click(panel.getByRole("button", { name: "Draft a proposal" }));
          // The draft is made, and its move is out.
          await waitFor(() => { expect(mocks.updateOpportunity).toHaveBeenCalledTimes(1); });
        } else {
          fireEvent.click(panel.getByRole("button", { name: "Mark lost…" }));
          const confirm = within(await screen.findByTestId("deal-confirm-lost"));
          fireEvent.click(confirm.getByRole("button", { name: "Chose another venue" }));
          fireEvent.click(confirm.getByRole("button", { name: "Mark lost" }));
        }
        fireEvent.click(row(/^Merchants dinner,/u));
        expect(await screen.findByRole("heading", { level: 2, name: "Merchants dinner" })).toBeDefined();

        await act(async () => {
          refuse(changedSince(["nextAction", "nextActionDueAt"], { stage, ...theirs }));
          await Promise.resolve();
        });

        await waitFor(() => {
          expect(useToastStore.getState().toasts.map((toast) => [toast.message, toast.type, toast.stays, toast.person])).toEqual([[notice, "error", true, "u1"]]);
        });
        expect(screen.queryByText(/changed elsewhere/u)).toBeNull();
        expect(screen.queryByText("That did not save. The deal has not moved.")).toBeNull();
      });
    }

    /** The desk with two deals, a change to the first out, and the second open since. */
    async function leaveWhileOut(stage: string, press: (section: HTMLElement) => Promise<void> | void): Promise<HTMLElement> {
      useToastStore.setState({ toasts: [] });
      mocks.getPipeline.mockResolvedValue(pipeline({ opportunities: [deal({ stage }), deal({ id: "opp2", title: "Merchants dinner" })] }));
      mocks.getOpportunity.mockImplementation((id: string) => Promise.resolve(id === "opp2"
        ? detail({}, { id: "opp2", title: "Merchants dinner" }) : detail({}, { stage })));
      render(<PipelineDesk />);
      await press(await openDeal());
      fireEvent.click(row(/^Merchants dinner,/u));
      const heading = await screen.findByRole("heading", { level: 2, name: "Merchants dinner" });
      return heading.closest("section") as HTMLElement;
    }
    const notices = (): unknown[] => useToastStore.getState().toasts.map((toast) => [toast.message, toast.type, toast.stays ?? false, toast.person]);

    for (const [how, refusal] of [
      ["because the deal was closed already", new ApiError(409, "The deal changed after this screen read it", "OPPORTUNITY_STAGE_CHANGED")],
      ["for a colleague's step", changedSince(["nextAction", "nextActionDueAt"], { stage: "proposal_sent", ...theirs })],
    ] as const) {
      it(`keeps everything given to a closing refused ${how} after the person has gone in a notice that names the deal`, async () => {
        let refuse: (error: unknown) => void = () => undefined;
        mocks.updateOpportunity.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
        await leaveWhileOut("proposal_sent", async (section) => { await giveEverythingToClose(section); pressMarkLost(); });
        await act(async () => { refuse(refusal); await Promise.resolve(); });

        await waitFor(() => {
          expect(notices()).toEqual([[
            "Henderson wedding: the move to Lost, with the reason \"Chose another venue\", the venue \"voco Grand Central\" and the figure \"11,500\" in total, was not made. It was changed elsewhere; open the deal to see what was saved.",
            "error", true, "u1",
          ]]);
        });
      });
    }

    it("says what failed on one deal in a notice that stays and names it, and nothing on the deal opened since", async () => {
      let fail: (error: unknown) => void = () => undefined;
      mocks.addOpportunityActivity.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
      const second = await leaveWhileOut("new", (section) => {
        fireEvent.change(within(section).getByLabelText("Add a note"), { target: { value: "Wants the piper at seven." } });
        fireEvent.click(within(section).getByRole("button", { name: "Add the note" }));
      });
      await act(async () => { fail(new Error("Unavailable")); await Promise.resolve(); });

      await waitFor(() => {
        expect(notices()).toEqual([["Henderson wedding: the note \"Wants the piper at seven.\" did not save. Open the deal to see how it stands.", "error", true, "u1"]]);
      });
      expect(within(second).queryByText(/did not save/u)).toBeNull();
    });

    it("says what went through on one deal in a notice that names it, and neither says nor stamps it on the deal opened since", async () => {
      let answer: (saved: unknown) => void = () => undefined;
      mocks.updateOpportunity.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
      const second = await leaveWhileOut("new", (section) => { fireEvent.click(within(section).getByRole("button", { name: "Mark qualified" })); });
      await act(async () => { answer(deal({ stage: "qualified" })); await Promise.resolve(); });

      await waitFor(() => { expect(notices()).toEqual([["Henderson wedding is now qualified.", "success", false, "u1"]]); });
      expect(within(second).queryByText("Henderson wedding is now qualified.")).toBeNull();
    });

    it("moves the deal when an API from before refuses what a move says it saw, sending the move once more without it", async () => {
      mocks.updateOpportunity
        .mockRejectedValueOnce(new ApiError(400, "Validation failed", "VALIDATION_ERROR", [
          { code: "custom", path: ["seen"], message: "Say what was seen of exactly the fields this changes." },
        ]))
        .mockResolvedValueOnce(deal({ stage: "qualified" }));
      render(<PipelineDesk />);
      const panel = within(await openDeal());

      fireEvent.click(panel.getByRole("button", { name: "Mark qualified" }));

      await waitFor(() => { expect(mocks.updateOpportunity).toHaveBeenCalledTimes(2); });
      expect(mocks.updateOpportunity).toHaveBeenNthCalledWith(1, "opp1", { stage: "qualified", note: null, seen: SEEN_STEP });
      expect(mocks.updateOpportunity).toHaveBeenNthCalledWith(2, "opp1", { stage: "qualified", note: null });
      expect(await screen.findByText("Henderson wedding is now qualified.")).toBeDefined();
    });
  });
});

// A change whose answer never came is neither saved nor not saved until the
// deal itself has been read: only then does the desk say which.
describe("a change whose answer never came", () => {
  const noAnswer = (): Error => new ApiError(0, "Failed to fetch", "NETWORK_ERROR");
  type Panel = BoundFunctions<typeof queries>;
  const STARTED_AT = { stage: "new" };
  const changes: readonly {
    readonly what: string; readonly fails: () => void; readonly press: (panel: Panel) => void;
    readonly now: () => Record<string, unknown>; readonly saved: string; readonly notSaved: string; readonly cannotTell: string;
  }[] = [
    {
      what: "a value", fails: () => { mocks.updateOpportunity.mockRejectedValueOnce(noAnswer()); },
      press: (panel) => {
        fireEvent.click(panel.getByRole("button", { name: "Change the value" }));
        fireEvent.change(panel.getByLabelText("Estimated value, in pounds"), { target: { value: "15000" } });
        fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
      },
      now: () => detail({}, { ...STARTED_AT, estimatedValueMinor: 1_500_000 }),
      saved: "The value is saved.", notSaved: "The value did not save. It is as it was.",
      cannotTell: "No answer came, and the deal could not be read again. The value may or may not have saved.",
    },
    {
      what: "a next step", fails: () => { mocks.updateOpportunity.mockRejectedValueOnce(noAnswer()); },
      press: (panel) => {
        fireEvent.click(panel.getByRole("button", { name: "Change" }));
        fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the menus" } });
        fireEvent.click(panel.getByRole("button", { name: "Save the next step" }));
      },
      now: () => detail({}, { ...STARTED_AT, nextAction: "Send the menus" }),
      saved: "The next step is saved.", notSaved: "The next step did not save. It is as it was.",
      cannotTell: "No answer came, and the deal could not be read again. The next step may or may not have saved.",
    },
    {
      what: "a move", fails: () => { mocks.updateOpportunity.mockRejectedValueOnce(noAnswer()); },
      press: (panel) => { fireEvent.click(panel.getByRole("button", { name: "Mark qualified" })); },
      now: () => detail({}, { stage: "qualified", nextAction: "Draft the proposal", nextActionDueAt: null }),
      saved: "Henderson wedding is now qualified.", notSaved: "That did not save. The deal has not moved.",
      cannotTell: "No answer came, and the deal could not be read again. It may or may not have moved.",
    },
    {
      what: "a follow-up", fails: () => { mocks.addFollowUpTask.mockRejectedValueOnce(noAnswer()); },
      press: (panel) => {
        fireEvent.change(panel.getByLabelText("A follow-up"), { target: { value: "Book the piper" } });
        fireEvent.click(panel.getByRole("button", { name: "Add" }));
      },
      now: () => detail({ tasks: [followUp(), followUp({ id: "task2", title: "Book the piper", dueAt: null })] }, STARTED_AT),
      saved: "Follow-up added: Book the piper.", notSaved: "The follow-up did not save. Nothing was added.",
      cannotTell: "No answer came, and the deal could not be read again. The follow-up may or may not have saved.",
    },
    {
      what: "a follow-up marked done", fails: () => { mocks.updateFollowUpTaskStatus.mockRejectedValueOnce(noAnswer()); },
      press: (panel) => { fireEvent.click(panel.getByRole("button", { name: "Mark “Send the menu” done" })); },
      now: () => detail({ tasks: [followUp({ status: "done", completedAt: NOW })] }, STARTED_AT),
      saved: "Send the menu: done.", notSaved: "The follow-up did not save. It is as it was.",
      cannotTell: "No answer came, and the deal could not be read again. The follow-up may or may not have saved.",
    },
    {
      what: "a note", fails: () => { mocks.addOpportunityActivity.mockRejectedValueOnce(noAnswer()); },
      press: (panel) => {
        fireEvent.change(panel.getByLabelText("Add a note"), { target: { value: "Wants the piper at seven." } });
        fireEvent.click(panel.getByRole("button", { name: "Add the note" }));
      },
      now: () => detail({ activities: [{ id: "act2", opportunityId: "opp1", type: "note", body: "Wants the piper at seven.", createdBy: "u1", createdAt: NOW }] }, STARTED_AT),
      saved: "The note is added.", notSaved: "The note did not save. Your words are still here.",
      cannotTell: "No answer came, and the deal could not be read again. The note may or may not have been added. Your words are still here.",
    },
  ];

  for (const { what, fails, press, now, saved, notSaved, cannotTell } of changes) {
    it(`${what}: is saved when the deal, read again, has it`, async () => {
      render(<PipelineDesk />);
      const panel = within(await openDeal());
      mocks.getOpportunity.mockResolvedValue(now());
      fails();
      press(panel);
      expect(await screen.findByText(saved)).toBeDefined();
      expect(screen.queryByText(notSaved)).toBeNull();
      expect(screen.queryByText(/may or may not/u)).toBeNull();
    });

    it(`${what}: is not saved when the deal, read again, does not have it`, async () => {
      render(<PipelineDesk />);
      const panel = within(await openDeal());
      const reads = mocks.getOpportunity.mock.calls.length;
      fails();
      press(panel);
      expect(await screen.findByText(notSaved)).toBeDefined();
      expect(mocks.getOpportunity.mock.calls.length).toBeGreaterThan(reads);
      expect(screen.queryByText(saved)).toBeNull();
    });

    it(`${what}: is called neither when the deal cannot be read`, async () => {
      render(<PipelineDesk />);
      const panel = within(await openDeal());
      mocks.getOpportunity.mockRejectedValue(noAnswer());
      fails();
      press(panel);
      expect(await screen.findByText(cannotTell)).toBeDefined();
      expect(screen.queryByText(notSaved)).toBeNull();
      expect(screen.queryByText(saved)).toBeNull();
    });
  }

  it("does not take a follow-up just like it that was there before for the one just added", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({ tasks: [followUp({ dueAt: null })] }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    mocks.addFollowUpTask.mockRejectedValueOnce(noAnswer());
    fireEvent.change(panel.getByLabelText("A follow-up"), { target: { value: "Send the menu" } });
    fireEvent.click(panel.getByRole("button", { name: "Add" }));
    expect(await screen.findByText("The follow-up did not save. Nothing was added.")).toBeDefined();
  });

  it("is said of a draft's move too: the proposal is made, and the deal is read to tell whether it moved", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({}, { stage: "qualified" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    mocks.createProposal.mockResolvedValue(proposal());
    mocks.updateOpportunity.mockRejectedValueOnce(noAnswer());
    mocks.getOpportunity.mockResolvedValue(detail({ proposals: [proposal()] }, { stage: "proposal_drafting" }));
    fireEvent.click(panel.getByRole("button", { name: "Draft a proposal" }));
    expect(await screen.findByText("A proposal draft is made. Open it under Proposals to write it.")).toBeDefined();
    expect(screen.queryByText(/did not move/u)).toBeNull();
  });

  it("is said of the draft itself: found on the deal it is made, once, and the words typed for the next step stay", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({}, { stage: "qualified" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Change" }));
    fireEvent.change(panel.getByLabelText("What is owed next"), { target: { value: "Send the menus" } });
    mocks.createProposal.mockRejectedValueOnce(noAnswer());
    mocks.getOpportunity.mockResolvedValue(detail({ proposals: [proposal()] }, { stage: "qualified" }));
    fireEvent.click(panel.getByRole("button", { name: "Draft a proposal" }));
    expect(await screen.findByText("A proposal draft is made. Open it under Proposals to write it.")).toBeDefined();
    expect(await panel.findByRole("button", { name: "Move to Proposal drafting" })).toBeDefined();
    expect(panel.queryByRole("button", { name: "Draft a proposal" })).toBeNull();
    expect(mocks.updateOpportunity).not.toHaveBeenCalled();
    expect(panel.getByDisplayValue("Send the menus")).toBeDefined();
  });

  it("says that nobody can tell whether a draft's move was made when the deal cannot be read", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({}, { stage: "qualified" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    mocks.createProposal.mockResolvedValue(proposal());
    mocks.updateOpportunity.mockRejectedValueOnce(noAnswer());
    mocks.getOpportunity.mockRejectedValue(noAnswer());
    fireEvent.click(panel.getByRole("button", { name: "Draft a proposal" }));
    expect(await screen.findByText("The proposal draft is made. No answer came about the deal's move to Proposal drafting, and the deal could not be read again.")).toBeDefined();
    expect(screen.queryByText(/did not move/u)).toBeNull();
  });

  /** The deal as a colleague left it at 10:32, after it was read here. */
  const theirs = (dealOverrides: Record<string, unknown>, overrides: Record<string, unknown> = {}): Record<string, unknown> =>
    detail(overrides, { ...STARTED_AT, updatedAt: "2026-10-02T09:32:00.000Z", ...dealOverrides });
  const ELSEWHERE_WORDS = "No answer came, and this deal was changed elsewhere at 10:32. The saved version is shown beside yours.";

  it("shows a colleague's newer value beside the one typed, and does not say that the value is as it was", async () => {
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    mocks.getOpportunity.mockResolvedValue(theirs({ estimatedValueMinor: 1_900_000 }));
    changes[0]?.fails();
    changes[0]?.press(panel);
    expect(await panel.findByText(ELSEWHERE_WORDS)).toBeDefined();
    expect(screen.queryByText(/It is as it was/u)).toBeNull();
    expect(panel.getByTestId("deal-value-elsewhere").textContent).toBe("Saved elsewhere: £19,000");
    expect(panel.getByDisplayValue("15000")).toBeDefined();

    // Pressed again, it says that it saw the colleague's figure.
    mocks.updateOpportunity.mockResolvedValueOnce(deal({ estimatedValueMinor: 1_500_000 }));
    fireEvent.click(panel.getByRole("button", { name: "Save the value" }));
    await waitFor(() => {
      expect(mocks.updateOpportunity).toHaveBeenLastCalledWith("opp1", { estimatedValueMinor: 1_500_000, seen: { estimatedValueMinor: 1_900_000 } });
    });
  });

  it("shows a colleague's newer next step beside the words typed", async () => {
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    mocks.getOpportunity.mockResolvedValue(theirs({ nextAction: "Call the client back" }));
    changes[1]?.fails();
    changes[1]?.press(panel);
    expect(await panel.findByText(ELSEWHERE_WORDS)).toBeDefined();
    expect(screen.queryByText(/It is as it was/u)).toBeNull();
    expect(panel.getByTestId("deal-next-elsewhere").textContent).toBe("Saved elsewhere: Call the client back");
    expect(panel.getByDisplayValue("Send the menus")).toBeDefined();
  });

  it("says that a quote's total met a colleague's newer value, which is the one shown", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({ latestQuote: quote() }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    mocks.getOpportunity.mockResolvedValue(theirs({ estimatedValueMinor: 1_900_000 }, { latestQuote: quote() }));
    changes[0]?.fails();
    fireEvent.click(panel.getByRole("button", { name: "Use £15,800" }));
    expect(await panel.findByText("No answer came, and this deal was changed elsewhere at 10:32. It now stands as shown above.")).toBeDefined();
    expect(screen.queryByText(/It is as it was/u)).toBeNull();
  });

  it("says where a deal is that a colleague has moved to another stage, and does not say that it has not moved", async () => {
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    mocks.getOpportunity.mockResolvedValue(theirs({ stage: "proposal_sent" }));
    changes[2]?.fails();
    changes[2]?.press(panel);
    expect(await panel.findByText("No answer came about that move. The deal is now at Proposal sent.")).toBeDefined();
    expect(screen.queryByText(/has not moved/u)).toBeNull();
  });

  it("says the same of a draft's move, with the draft that is made", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({}, { stage: "qualified" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    mocks.createProposal.mockResolvedValue(proposal());
    mocks.updateOpportunity.mockRejectedValueOnce(noAnswer());
    mocks.getOpportunity.mockResolvedValue(theirs({ stage: "negotiation" }, { proposals: [proposal()] }));
    fireEvent.click(panel.getByRole("button", { name: "Draft a proposal" }));
    expect(await screen.findByText("The proposal draft is made. No answer came about the deal's move to Proposal drafting. The deal is now at Negotiation.")).toBeDefined();
    expect(screen.queryByText(/did not move/u)).toBeNull();
  });

  it("keeps the form of a deal being closed, and says where a colleague has moved it", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({}, { stage: "proposal_sent" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    mocks.getOpportunity.mockResolvedValue(theirs({ stage: "negotiation" }));
    mocks.updateOpportunity.mockRejectedValueOnce(noAnswer());
    fireEvent.click(panel.getByRole("button", { name: "Mark lost…" }));
    const form = within(await screen.findByTestId("deal-confirm-lost"));
    fireEvent.click(form.getByRole("button", { name: "Chose another venue" }));
    fireEvent.click(form.getByRole("button", { name: "Mark lost" }));
    expect(await panel.findByText("No answer came about that move. The deal is now at Negotiation. Your words are still here.")).toBeDefined();
    expect(screen.queryByText(/has not moved/u)).toBeNull();
    expect(form.getByDisplayValue("Chose another venue")).toBeDefined();
  });

  for (const [what, of, found, notSaved] of [
    ["a note", 5, { activities: [{ id: "act2", opportunityId: "opp1", type: "note", body: "Wants the piper at seven.", createdBy: "u2", createdAt: NOW }] },
      "The note did not save. Your words are still here."],
    ["a follow-up due another day", 3, { tasks: [followUp(), followUp({ id: "task2", title: "Book the piper", dueAt: "2026-10-09T12:00:00.000Z" })] },
      "The follow-up did not save. Nothing was added."],
    ["a follow-up of their own", 3, { tasks: [followUp(), followUp({ id: "task2", title: "Book the piper", dueAt: null, assignedTo: "u2" })] },
      "The follow-up did not save. Nothing was added."],
  ] as const) {
    it(`does not take a colleague's ${what.replace("a ", "")} in the same words for the one sent`, async () => {
      render(<PipelineDesk />);
      const panel = within(await openDeal());
      mocks.getOpportunity.mockResolvedValue(detail(found, STARTED_AT));
      changes[of]?.fails();
      changes[of]?.press(panel);
      expect(await screen.findByText(notSaved)).toBeDefined();
    });
  }

  it("does not take a colleague's draft for the one sent", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({}, { stage: "qualified" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    mocks.createProposal.mockRejectedValueOnce(noAnswer());
    mocks.getOpportunity.mockResolvedValue(detail({ proposals: [proposal({ id: "prop2", createdBy: "u2" })] }, { stage: "qualified" }));
    fireEvent.click(panel.getByRole("button", { name: "Draft a proposal" }));
    expect(await screen.findByText("That did not save. The deal has not moved.")).toBeDefined();
    expect(screen.queryByText(/A proposal draft is made/u)).toBeNull();
  });

  for (const [what, press, notice] of [
    ["a value", changes[0]?.press, "Henderson wedding: no answer came about the value £15,000. Open the deal to see whether it saved."],
    ["a note", changes[5]?.press, "Henderson wedding: no answer came about the note \"Wants the piper at seven.\". Open the deal to see whether it saved."],
  ] as const) {
    it(`${what}: is called neither in the notice shown once the person has gone to another deal`, async () => {
      useToastStore.setState({ toasts: [] });
      let fail: () => void = () => undefined;
      const out = new Promise((_resolve, reject) => { fail = () => { reject(noAnswer()); }; });
      mocks.updateOpportunity.mockReturnValueOnce(out);
      mocks.addOpportunityActivity.mockReturnValueOnce(out);
      mocks.getPipeline.mockResolvedValue(pipeline({ opportunities: [deal(), deal({ id: "opp2", title: "Merchants dinner" })] }));
      render(<PipelineDesk />);
      const panel = within(await openDeal());
      press?.(panel);
      mocks.getOpportunity.mockImplementation((id: string) => id === "opp2"
        ? Promise.resolve(detail({}, { id: "opp2", title: "Merchants dinner" })) : Promise.reject(noAnswer()));
      fireEvent.click(row(/^Merchants dinner,/u));
      expect(await screen.findByRole("heading", { level: 2, name: "Merchants dinner" })).toBeDefined();
      await act(async () => { fail(); await Promise.resolve(); });
      await waitFor(() => { expect(useToastStore.getState().toasts.map((toast) => [toast.message, toast.type, toast.stays])).toEqual([[notice, "error", true]]); });
      expect(screen.getByRole("heading", { level: 2, name: "Merchants dinner" })).toBeDefined();
    });
  }

  for (const [what, of, now, notice] of [
    ["a value", 0, { estimatedValueMinor: 1_900_000 }, "Henderson wedding: no answer came about the value £15,000. Open the deal to see whether it saved."],
    ["a move", 2, { stage: "proposal_sent" }, "Henderson wedding: no answer came about the move to Qualified. Open the deal to see whether it saved."],
  ] as const) {
    it(`${what}: is called neither in that notice when a colleague has changed the deal since`, async () => {
      useToastStore.setState({ toasts: [] });
      let fail: () => void = () => undefined;
      mocks.updateOpportunity.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = () => { reject(noAnswer()); }; }));
      mocks.getPipeline.mockResolvedValue(pipeline({ opportunities: [deal(), deal({ id: "opp2", title: "Merchants dinner" })] }));
      render(<PipelineDesk />);
      const panel = within(await openDeal());
      changes[of]?.press(panel);
      mocks.getOpportunity.mockImplementation((id: string) => Promise.resolve(id === "opp2" ? detail({}, { id: "opp2", title: "Merchants dinner" }) : theirs(now)));
      fireEvent.click(row(/^Merchants dinner,/u));
      expect(await screen.findByRole("heading", { level: 2, name: "Merchants dinner" })).toBeDefined();
      await act(async () => { fail(); await Promise.resolve(); });
      await waitFor(() => { expect(useToastStore.getState().toasts.map((toast) => [toast.message, toast.type, toast.stays])).toEqual([[notice, "error", true]]); });
    });
  }

  it("is not called unsaved, once the person has gone to another deal, when the deal is found closed as they closed it", async () => {
    useToastStore.setState({ toasts: [] });
    let fail: () => void = () => undefined;
    mocks.updateOpportunity.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = () => { reject(noAnswer()); }; }));
    mocks.getPipeline.mockResolvedValue(pipeline({ opportunities: [deal({ stage: "proposal_sent" }), deal({ id: "opp2", title: "Merchants dinner" })] }));
    mocks.getOpportunity.mockResolvedValue(detail({}, { stage: "proposal_sent" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Mark lost…" }));
    const form = within(await screen.findByTestId("deal-confirm-lost"));
    fireEvent.click(form.getByRole("button", { name: "Chose another venue" }));
    fireEvent.click(form.getByRole("button", { name: "Mark lost" }));
    mocks.getOpportunity.mockImplementation((id: string) => Promise.resolve(id === "opp2"
      ? detail({}, { id: "opp2", title: "Merchants dinner" }) : detail({}, { stage: "lost", closedAt: NOW })));
    fireEvent.click(row(/^Merchants dinner,/u));
    expect(await screen.findByRole("heading", { level: 2, name: "Merchants dinner" })).toBeDefined();
    await act(async () => { fail(); await Promise.resolve(); });
    await waitFor(() => {
      expect(useToastStore.getState().toasts.map((toast) => toast.message))
        .toEqual(["Henderson wedding: no answer came about the move to Lost, with the reason \"Chose another venue\". Open the deal to see whether it saved."]);
    });
  });

  it("is said to be made, once the person has gone to another deal, when the deal's record holds the very closing they gave", async () => {
    useToastStore.setState({ toasts: [] });
    let fail: () => void = () => undefined;
    mocks.updateOpportunity.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = () => { reject(noAnswer()); }; }));
    mocks.getPipeline.mockResolvedValue(pipeline({ opportunities: [deal({ stage: "proposal_sent" }), deal({ id: "opp2", title: "Merchants dinner" })] }));
    mocks.getOpportunity.mockResolvedValue(detail({}, { stage: "proposal_sent" }));
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    fireEvent.click(panel.getByRole("button", { name: "Mark lost…" }));
    const form = within(await screen.findByTestId("deal-confirm-lost"));
    fireEvent.click(form.getByRole("button", { name: "Chose another venue" }));
    fireEvent.click(form.getByRole("button", { name: "Mark lost" }));
    const lost = detail({
      history: [{ id: "move2", fromStage: "proposal_sent", toStage: "lost", note: "Chose another venue", changedByName: "Catherine Tait", createdAt: NOW, lostTo: null }],
    }, { stage: "lost", closedAt: NOW });
    mocks.getOpportunity.mockImplementation((id: string) => Promise.resolve(id === "opp2" ? detail({}, { id: "opp2", title: "Merchants dinner" }) : lost));
    fireEvent.click(row(/^Merchants dinner,/u));
    expect(await screen.findByRole("heading", { level: 2, name: "Merchants dinner" })).toBeDefined();
    await act(async () => { fail(); await Promise.resolve(); });
    await waitFor(() => {
      expect(useToastStore.getState().toasts.map((toast) => [toast.message, toast.type])).toEqual([["Henderson wedding is now lost.", "success"]]);
    });
  });

  it("is refused in as many words, with no second read to tell, when the server says no", async () => {
    render(<PipelineDesk />);
    const panel = within(await openDeal());
    mocks.addOpportunityActivity.mockRejectedValueOnce(new ApiError(403, "Not yours", "FORBIDDEN"));
    const reads = mocks.getOpportunity.mock.calls.length;
    changes[5]?.press(panel);
    expect(await screen.findByText("The note did not save. Your words are still here.")).toBeDefined();
    expect(mocks.getOpportunity.mock.calls.length).toBe(reads);
  });
});

describe("the guest numbers of a deal's event", () => {
  const guests = (): string => screen.getByText("guests", { selector: "dt" }).nextElementSibling?.textContent ?? "";
  beforeEach(() => {
    eventNumbers.get.mockReset().mockResolvedValue(numbersReading(160));
    eventNumbers.set.mockReset().mockResolvedValue(numbersWritten(175));
  });

  it("shows the number just given on the deal, though the deal cannot be read again, and asks for the list anew", async () => {
    mocks.getOpportunity.mockResolvedValueOnce(detail({}, { eventId: "event1" })).mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    render(<PipelineDesk />);
    await openDeal();
    expect(guests()).toBe("160");
    const lists = mocks.getPipeline.mock.calls.length;
    await giveExpected("175");
    await waitFor(() => { expect(guests()).toBe("175"); });
    expect(eventNumbers.set).toHaveBeenCalledWith("event1", { given: { headcountExpected: 175 }, seen: { headcountExpected: 160 } }, expect.any(AbortSignal));
    await waitFor(() => { expect(mocks.getPipeline.mock.calls.length).toBeGreaterThan(lists); });
    expect(mocks.getOpportunity).toHaveBeenCalledTimes(2);
    await settle();
    expect(guests()).toBe("175");
  });

  it("shows it in the deal's row at once, though neither the list nor the deal can be read again", async () => {
    mocks.getOpportunity.mockResolvedValueOnce(detail({}, { eventId: "event1" })).mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    render(<PipelineDesk />);
    await openDeal();
    expect(row(/^Henderson wedding,/u).getAttribute("aria-label")).toContain("160 guests");
    mocks.getPipeline.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    await giveExpected("175");
    await waitFor(() => { expect(row(/^Henderson wedding,/u).getAttribute("aria-label")).toContain("175 guests"); });
    await settle();
    expect(row(/^Henderson wedding,/u).getAttribute("aria-label")).toContain("175 guests");
    expect(guests()).toBe("175");
  });

  it("shows the deal as it was read again, not the number given before that", async () => {
    mocks.getOpportunity.mockResolvedValueOnce(detail({}, { eventId: "event1" })).mockResolvedValue(detail({}, { eventId: "event1", guestCount: 180 }));
    render(<PipelineDesk />);
    await openDeal();
    await giveExpected("175");
    await waitFor(() => { expect(guests()).toBe("180"); });
  });

  it("is not offered on a deal that was lost, nor on one without an event", async () => {
    mocks.getOpportunity.mockResolvedValue(detail({}, { eventId: "event1", stage: "lost" }));
    render(<PipelineDesk />);
    await openDeal();
    expect(screen.queryByRole("button", { name: "Change the guest numbers" })).toBeNull();
    cleanup();
    mocks.getOpportunity.mockResolvedValue(detail());
    render(<PipelineDesk />);
    await openDeal();
    expect(screen.queryByRole("button", { name: "Change the guest numbers" })).toBeNull();
  });
});
