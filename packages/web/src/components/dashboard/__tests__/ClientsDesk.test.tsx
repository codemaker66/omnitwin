import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import type { LiveClientFile } from "@omnitwin/types";
import type { RecentEnquiry, SearchResults } from "../../../api/clients.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { ClientsDesk } from "../ClientsDesk.js";
import type { ClientRef } from "../clients/clients-desk-format.js";

// ---------------------------------------------------------------------------
// The Clients desk (roadmap X1): one search over people, organisations,
// deals, proposals and layouts; whose events come next before anything is
// typed; a client open in the forest panel beside the list, and the address
// (?q=, ?client=) holding both, as the dashboard page does.
// ---------------------------------------------------------------------------

const AILSA = "00000000-0000-4000-8000-000000008001";
const ACCOUNT = "00000000-0000-4000-8000-000000008002";
const DEAL = "00000000-0000-4000-8000-000000008003";
const PROPOSAL = "00000000-0000-4000-8000-000000008004";
const LEAD = "00000000-0000-4000-8000-000000008005";
const LAYOUT = "00000000-0000-4000-8000-000000008006";
const ENQUIRY = "00000000-0000-4000-8000-000000008007";
/** 11:00 in Glasgow on Friday 19 June 2026. */
const NOW = "2026-06-19T10:00:00.000Z";

const mocks = vi.hoisted(() => ({
  searchClients: vi.fn(),
  getUpcomingClients: vi.fn(),
  getRecentEnquiries: vi.fn(),
  getClientFile: vi.fn(),
}));

// The calls and notes on what is open are proven by themselves (dashboard/notes).
vi.mock("../notes/NotesOn.js", () => ({ NotesOn: () => null }));
vi.mock("../../../api/clients.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/clients.js")>(),
  searchClients: mocks.searchClients,
  getUpcomingClients: mocks.getUpcomingClients,
  getRecentEnquiries: mocks.getRecentEnquiries,
  getClientFile: mocks.getClientFile,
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

function results(overrides: Partial<SearchResults> = {}): SearchResults {
  return { users: [], guestLeads: [], configurations: [], contacts: [], accounts: [], deals: [], proposals: [], ...overrides };
}

const HENDERSON = results({
  contacts: [{ id: AILSA, name: "Ailsa Henderson", email: "ailsa@example.test", phone: null, accountName: "Henderson Family" }],
  accounts: [
    { id: ACCOUNT, name: "Henderson Family", accountType: "individual", primaryContactId: AILSA },
    { id: "00000000-0000-4000-8000-000000008012", name: "Henderson Trust", accountType: "company", primaryContactId: null },
  ],
  deals: [{ id: DEAL, title: "Wedding reception", stage: "proposal_sent", preferredDate: "2026-09-05", guestCount: 160, contactName: "Ailsa Henderson" }],
  proposals: [{ id: PROPOSAL, title: "Henderson wedding proposal", status: "sent", currentVersion: 2, opportunityId: DEAL, sentAt: "2026-06-12T09:00:00.000Z" }],
  configurations: [{ id: LAYOUT, name: "Henderson top table", spaceName: "Grand Hall", userName: null, createdAt: "2026-06-01T09:00:00.000Z" }],
});

/** Ailsa's file as the API answers it; each case gives what it changes. */
function clientFile(person: Partial<LiveClientFile["person"]> = {}, entries?: LiveClientFile["entries"]): LiveClientFile {
  return {
    status: "live", complete: true, enquiriesElsewhere: 0, layouts: [],
    person: {
      name: "Ailsa Henderson", emails: ["ailsa@example.test"], phones: ["0141 555 0100"], records: [{ kind: "contact", id: AILSA }],
      organisation: "Henderson Family", role: "Bride", ...person,
    },
    entries: entries ?? [
      { kind: "enquiry", id: ENQUIRY, at: "2026-03-02T09:00:00.000Z", summary: "", route: `/enquiries/${ENQUIRY}`, facts: { state: "approved", type: "wedding", day: "2026-09-05" } },
      { kind: "deal", id: DEAL, at: "2026-03-04T09:00:00.000Z", summary: "", route: `/opportunities/${DEAL}`, facts: { title: "Wedding reception", state: "won", won: true, amountMinor: 1_250_000, currency: "GBP" } },
      { kind: "proposal", id: PROPOSAL, at: "2026-06-10T09:00:00.000Z", summary: "", route: `/proposals/${PROPOSAL}`, facts: { title: "Henderson wedding proposal", state: "accepted" } },
    ],
  };
}

function enquiry(overrides: Partial<RecentEnquiry> = {}): RecentEnquiry {
  return {
    id: ENQUIRY, state: "submitted", name: "Kirsty Fraser", email: "kirsty@example.test", guestEmail: "kirsty@example.test",
    guestPhone: null, guestName: "Kirsty Fraser", userId: null, eventType: "wedding", preferredDate: "2026-07-18",
    createdAt: "2026-06-18T09:00:00.000Z", leadId: LEAD, ...overrides,
  };
}

interface Seen {
  readonly queries: string[];
  readonly clients: (ClientRef | null)[];
}

/** The desk with its address, as the dashboard page holds it. */
function Desk({ seen, initialQuery = "", initialClient = null, commercial = true, handlers }: {
  readonly seen: Seen;
  readonly initialQuery?: string;
  readonly initialClient?: ClientRef | null;
  readonly commercial?: boolean;
  readonly handlers: { onOpenDeal: (id: string) => void; onOpenProposal: (id: string) => void; onViewEnquiry: (id: string) => void };
}): ReactElement {
  const [query, setQuery] = useState(initialQuery);
  const [client, setClient] = useState<ClientRef | null>(initialClient);
  return (
    <ClientsDesk
      query={query}
      client={client}
      onQueryChange={(next) => { seen.queries.push(next); setQuery(next.trim()); }}
      onClientChange={(next) => { seen.clients.push(next); setClient(next); }}
      canSeeCommercial={commercial}
      onOpenDeal={handlers.onOpenDeal}
      onOpenProposal={handlers.onOpenProposal}
      onViewEnquiry={handlers.onViewEnquiry}
    />
  );
}

const handlers = { onOpenDeal: vi.fn(), onOpenProposal: vi.fn(), onViewEnquiry: vi.fn() };

function renderDesk(options: { initialQuery?: string; initialClient?: ClientRef | null; commercial?: boolean } = {}): Seen {
  const seen: Seen = { queries: [], clients: [] };
  render(<MemoryRouter><Desk seen={seen} handlers={handlers} {...options} /></MemoryRouter>);
  return seen;
}

function row(name: RegExp): HTMLElement {
  const match = [...document.querySelectorAll<HTMLElement>("[data-row-key]")]
    .find((element) => name.test(element.getAttribute("aria-label") ?? ""));
  if (match === undefined) throw new Error(`No row for ${String(name)}`);
  return match;
}

async function findRow(name: RegExp): Promise<HTMLElement> {
  return waitFor(() => row(name));
}

function groupLabels(): string[] {
  return [...document.querySelectorAll(".enq-group")].map((heading) => heading.firstChild?.textContent ?? "");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mocks.getUpcomingClients.mockResolvedValue([]);
  mocks.getRecentEnquiries.mockResolvedValue([]);
  mocks.searchClients.mockResolvedValue(HENDERSON);
  mocks.getClientFile.mockResolvedValue(clientFile());
  useAuthStore.getState().setUser({
    id: "staff-1", email: "staff@example.test", name: "Catherine Tait", role: "staff", platformRole: "none", venueId: "venue-1",
  });
  wideDesk();
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().setUser(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("before anything is typed", () => {
  it("shows whose events come next, then who was last in touch, without repeating anyone", async () => {
    mocks.getUpcomingClients.mockResolvedValue([enquiry()]);
    mocks.getRecentEnquiries.mockResolvedValue([
      enquiry(),
      enquiry({ id: "00000000-0000-4000-8000-000000008020", guestName: "Iain Robertson", name: "Iain Robertson", preferredDate: null, leadId: null, userId: null }),
    ]);
    renderDesk();

    await findRow(/^Iain Robertson, enquiry/u);
    expect(groupLabels()).toEqual(["Coming up", "Recently in touch"]);
    expect(document.querySelectorAll("[data-row-key]")).toHaveLength(2);
    expect(row(/^Kirsty Fraser, enquiry, Saturday 18 July 2026/u)).toBeDefined();
    expect(mocks.searchClients).not.toHaveBeenCalled();
  });

  it("opens a guest from the list on their own file, and an enquiry with no client on the Enquiries desk", async () => {
    mocks.getRecentEnquiries.mockResolvedValue([
      enquiry(),
      enquiry({ id: "00000000-0000-4000-8000-000000008021", guestName: "Iain Robertson", name: "Iain Robertson", leadId: null }),
    ]);
    mocks.getClientFile.mockResolvedValue(clientFile({ name: "Kirsty Fraser" }, []));
    const seen = renderDesk();

    fireEvent.click(await findRow(/^Iain Robertson/u));
    expect(handlers.onViewEnquiry).toHaveBeenCalledWith("00000000-0000-4000-8000-000000008021");

    fireEvent.click(row(/^Kirsty Fraser/u));
    expect(seen.clients).toEqual([{ kind: "lead", id: LEAD }]);
    expect(mocks.getClientFile).toHaveBeenCalledWith({ kind: "lead", id: LEAD });
    expect(await screen.findByRole("heading", { level: 2, name: "Kirsty Fraser" })).toBeDefined();
  });

  it("says so plainly when the venue has no clients yet, and keeps the search when the lists cannot be read", async () => {
    renderDesk();
    expect(await screen.findByRole("heading", { name: "No clients yet" })).toBeDefined();
    cleanup();

    mocks.getUpcomingClients.mockRejectedValue(new Error("Unavailable"));
    renderDesk();
    expect(await screen.findByText("Who was last in touch could not be read. The search still works.")).toBeDefined();
    expect(screen.getByRole("searchbox", { name: "Search clients" })).toBeDefined();
  });

  // Release audit dash-commercial-4: "now" was taken once, as the desk opened.
  it("turns the day at the venue's midnight while open, so today's event is then passed", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    // 23:58:30 in Glasgow on Tuesday 14 July 2026 (BST), 22:58 in UTC.
    vi.setSystemTime("2026-07-14T22:58:30.000Z");
    mocks.getUpcomingClients.mockResolvedValue([enquiry({ preferredDate: "2026-07-14" })]);
    renderDesk();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(row(/^Kirsty Fraser/u).querySelector(".enq-date--past")).toBeNull();
    expect(screen.getByText("Tuesday 14 July")).toBeDefined();

    // Two minutes on: 00:00:30 on Wednesday 15 July in Glasgow.
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(row(/^Kirsty Fraser/u).querySelector(".enq-date--past")).not.toBeNull();
    expect(screen.getByText("Wednesday 15 July")).toBeDefined();
  });

  it("asks whose events come next again when the venue's day turns, and once a day only", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    // 23:58:30 in Glasgow on Tuesday 14 July 2026 (BST), 22:58 in UTC.
    vi.setSystemTime("2026-07-14T22:58:30.000Z");
    mocks.getUpcomingClients.mockResolvedValueOnce([enquiry({ preferredDate: "2026-07-14" })]);
    mocks.getUpcomingClients.mockResolvedValue([
      enquiry({ id: "00000000-0000-4000-8000-000000008022", guestName: "Iain Robertson", name: "Iain Robertson", preferredDate: "2026-07-15" }),
    ]);
    renderDesk();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(row(/^Kirsty Fraser/u)).toBeDefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(mocks.getUpcomingClients).toHaveBeenCalledTimes(1);

    // 00:00:30 on Wednesday: last night's event has gone, and today's stands.
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(row(/^Iain Robertson, enquiry, Wednesday 15 July 2026/u)).toBeDefined();
    expect(() => row(/^Kirsty Fraser/u)).toThrow();
    await act(async () => { await vi.advanceTimersByTimeAsync(300_000); });
    expect(mocks.getUpcomingClients).toHaveBeenCalledTimes(2);
  });

  it("keeps the lists on screen when the new day's could not be read", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime("2026-07-14T22:58:30.000Z");
    mocks.getUpcomingClients.mockResolvedValueOnce([enquiry({ preferredDate: "2026-07-18" })]);
    mocks.getUpcomingClients.mockRejectedValue(new Error("Unavailable"));
    renderDesk();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(mocks.getUpcomingClients).toHaveBeenCalledTimes(2);
    expect(row(/^Kirsty Fraser/u)).toBeDefined();
    expect(screen.queryByText("Who was last in touch could not be read. The search still works.")).toBeNull();
  });

  const TODAY = enquiry({ id: "00000000-0000-4000-8000-000000008022", guestName: "Iain Robertson", name: "Iain Robertson", preferredDate: "2026-07-15" });
  it.each([
    { because: "the read fails", first: (): Promise<unknown> => Promise.reject(new Error("Unavailable")) },
    // The server's clock is a moment behind this device's: to it, last night's event is still to come.
    { because: "the server still lists last night's event", first: (): Promise<unknown> => Promise.resolve([enquiry({ preferredDate: "2026-07-14" }), TODAY]) },
  ])("asks again a minute later when, at the turn of the day, $because", async ({ first }) => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime("2026-07-14T22:58:30.000Z");
    mocks.getUpcomingClients.mockResolvedValueOnce([enquiry({ preferredDate: "2026-07-14" })]);
    mocks.getUpcomingClients.mockImplementationOnce(first);
    mocks.getUpcomingClients.mockResolvedValue([TODAY]);
    renderDesk();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(mocks.getUpcomingClients).toHaveBeenCalledTimes(2);
    expect(row(/^Kirsty Fraser/u)).toBeDefined();
    // 00:01:30: the new day's list has come, and nothing is asked for after it.
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(row(/^Iain Robertson/u)).toBeDefined();
    expect(() => row(/^Kirsty Fraser/u)).toThrow();
    await act(async () => { await vi.advanceTimersByTimeAsync(300_000); });
    expect(mocks.getUpcomingClients).toHaveBeenCalledTimes(3);
  });

  it("yesterday's answer never stands over today's", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime("2026-07-14T22:58:30.000Z");
    let late: (rows: unknown) => void = () => undefined;
    mocks.getUpcomingClients.mockReturnValueOnce(new Promise((resolve) => { late = resolve; }));
    mocks.getUpcomingClients.mockResolvedValue([TODAY]);
    renderDesk();
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(row(/^Iain Robertson/u)).toBeDefined();
    await act(async () => { late([enquiry({ preferredDate: "2026-07-14" })]); await vi.advanceTimersByTimeAsync(0); });
    expect(row(/^Iain Robertson/u)).toBeDefined();
    expect(() => row(/^Kirsty Fraser/u)).toThrow();
  });

  it("yesterday's failure says nothing of today's read", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime("2026-07-14T22:58:30.000Z");
    let fail: (error: Error) => void = () => undefined;
    mocks.getUpcomingClients.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
    mocks.getUpcomingClients.mockReturnValue(new Promise(() => undefined));
    renderDesk();
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(mocks.getUpcomingClients).toHaveBeenCalledTimes(2);
    await act(async () => { fail(new Error("Unavailable")); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.queryByText("Who was last in touch could not be read. The search still works.")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(mocks.getUpcomingClients).toHaveBeenCalledTimes(2);
  });

  it("waits for a slow answer, however many minutes pass, and asks for nothing beside it", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime("2026-07-14T10:00:30.000Z");
    let answer: (rows: unknown) => void = () => undefined;
    mocks.getUpcomingClients.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    renderDesk();
    await act(async () => { await vi.advanceTimersByTimeAsync(180_000); });
    expect(mocks.getUpcomingClients).toHaveBeenCalledTimes(1);
    await act(async () => { answer([TODAY]); await vi.advanceTimersByTimeAsync(0); });
    expect(row(/^Iain Robertson/u)).toBeDefined();
  });
});

describe("the search", () => {
  it("settles what is typed into the address, then groups what it finds, people first", async () => {
    const seen = renderDesk();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search clients" }), { target: { value: "henderson " } });
    expect(mocks.searchClients).not.toHaveBeenCalled();

    await waitFor(() => { expect(mocks.searchClients).toHaveBeenCalledWith("henderson"); });
    expect(seen.queries).toEqual(["henderson "]);
    expect(await screen.findByText("6 found for “henderson”.")).toBeDefined();
    expect(groupLabels()).toEqual(["People", "Organisations", "Deals", "Proposals", "Layouts"]);
    expect(row(/^Ailsa Henderson, contact, Henderson Family · ailsa@example\.test$/u)).toBeDefined();
    expect(row(/^Wedding reception, deal, Saturday 5 September 2026, Proposal sent · Ailsa Henderson · 160 guests$/u)).toBeDefined();
    expect(row(/^Henderson wedding proposal, proposal, With the client · sent/u)).toBeDefined();
    expect(row(/^Henderson top table, layout, opens in a new tab/u).getAttribute("href")).toBe(`/plan/${LAYOUT}`);
    // An organisation with nobody recorded is shown, but opens nothing.
    const still = screen.getByRole("group", { name: /^Henderson Trust, organisation, No contact recorded yet$/u });
    expect(still.tagName).toBe("DIV");
  });

  it("shows a layout the planner would refuse this person, and who can open it, with no way in", async () => {
    mocks.searchClients.mockResolvedValue(results({ configurations: [
      { id: LAYOUT, name: "Henderson top table", spaceName: "Grand Hall", userName: "Ailsa Henderson", createdAt: "2026-06-01T09:00:00.000Z", opens: false },
    ] }));
    renderDesk({ initialQuery: "henderson" });
    const still = await screen.findByRole("group", { name: "Henderson top table, layout, Grand Hall · Ailsa Henderson · a manager or hallkeeper can open it" });
    expect(still.tagName).toBe("DIV");
    expect(still.textContent).toContain("a manager or hallkeeper can open it");
    expect(document.querySelector(`a[href="/plan/${LAYOUT}"]`)).toBeNull();
    // Nothing to land on: the arrow keys pass it by.
    expect(document.querySelectorAll("[data-row-key]")).toHaveLength(0);
  });

  it("does not search a single letter", async () => {
    const seen = renderDesk();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search clients" }), { target: { value: "h" } });
    await waitFor(() => { expect(seen.queries).toEqual(["h"]); });
    expect(mocks.searchClients).not.toHaveBeenCalled();
  });

  it("says nothing was found in words that suggest what to try", async () => {
    mocks.searchClients.mockResolvedValue(results());
    renderDesk({ initialQuery: "zzyzx" });
    expect(await screen.findByText("Nothing found for “zzyzx”. Check the spelling, or try an email address.")).toBeDefined();
  });

  it("offers the search again when it fails", async () => {
    mocks.searchClients.mockRejectedValueOnce(new Error("Unavailable"));
    renderDesk({ initialQuery: "henderson" });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The search could not be run.");
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await findRow(/^Ailsa Henderson/u)).toBeDefined();
    expect(mocks.searchClients).toHaveBeenCalledTimes(2);
  });

  it("never lets an earlier, slower search replace a later one", async () => {
    let answerFirst: (value: SearchResults) => void = () => undefined;
    mocks.searchClients
      .mockImplementationOnce(() => new Promise<SearchResults>((resolve) => { answerFirst = resolve; }))
      .mockResolvedValueOnce(results({ contacts: [{ id: AILSA, name: "Fiona MacDonald", email: "fiona@example.test", phone: null, accountName: null }] }));
    renderDesk({ initialQuery: "henderson" });
    const input = screen.getByRole("searchbox", { name: "Search clients" });
    fireEvent.change(input, { target: { value: "mcdonald" } });

    await findRow(/^Fiona MacDonald/u);
    await act(async () => { answerFirst(HENDERSON); await Promise.resolve(); });
    expect(() => row(/^Ailsa Henderson/u)).toThrow();
    expect(screen.getByText("1 found for “mcdonald”.")).toBeDefined();
  });

  it("promises the commercial record only to the roles that work it", () => {
    renderDesk({ commercial: false });
    expect(screen.getByText("Names, emails and layouts. A near spelling finds them too.")).toBeDefined();
    cleanup();
    renderDesk();
    expect(screen.getByText("Names, emails, organisations, deals and proposals. A near spelling finds them too.")).toBeDefined();
  });

  it("says over the list when some of its people may be one person, and only then", async () => {
    const people = [{ ref: { kind: "contact" as const, id: AILSA }, name: "Ailsa Henderson", email: "ailsa@example.test", phone: null, records: [{ kind: "contact" as const, id: AILSA }], rank: 1 }];
    mocks.searchClients.mockResolvedValue(results({ people, peopleComplete: false }));
    renderDesk({ initialQuery: "ailsa" });
    await findRow(/^Ailsa Henderson, client/u);
    expect(screen.getByText("Some of these people may be one person: not every linked record was followed.")).toBeDefined();
    cleanup();

    mocks.searchClients.mockResolvedValue(results({ people, peopleComplete: true }));
    renderDesk({ initialQuery: "ailsa" });
    await findRow(/^Ailsa Henderson, client/u);
    expect(screen.queryByText(/may be one person/u)).toBeNull();
  });
});

describe("opening what the search found", () => {
  it("draws a version on a proposal's tile only once one has been saved", async () => {
    mocks.searchClients.mockResolvedValue(results({
      proposals: [
        ...HENDERSON.proposals,
        { id: "00000000-0000-4000-8000-000000008014", title: "Henderson anniversary", status: "draft", currentVersion: 0, opportunityId: null, sentAt: null },
      ],
    }));
    renderDesk({ initialQuery: "henderson" });
    expect((await findRow(/^Henderson wedding proposal/u)).querySelector(".cl-tile")?.textContent).toBe("v2");
    expect(row(/^Henderson anniversary/u).querySelector(".cl-tile")?.textContent).toBe("");
  });

  it("opens a deal in the pipeline, a proposal in Proposals, and an organisation on its main contact", async () => {
    const seen = renderDesk({ initialQuery: "henderson" });
    fireEvent.click(await findRow(/^Wedding reception, deal/u));
    expect(handlers.onOpenDeal).toHaveBeenCalledWith(DEAL);
    fireEvent.click(row(/^Henderson wedding proposal, proposal/u));
    expect(handlers.onOpenProposal).toHaveBeenCalledWith(PROPOSAL);
    fireEvent.click(row(/^Henderson Family, organisation/u));
    expect(seen.clients).toEqual([{ kind: "contact", id: AILSA }]);
  });

  it("opens a contact beside the list with how to reach them, their lifetime and their record", async () => {
    const seen = renderDesk({ initialQuery: "henderson" });
    fireEvent.click(await findRow(/^Ailsa Henderson, contact/u));
    expect(seen.clients).toEqual([{ kind: "contact", id: AILSA }]);

    const heading = await screen.findByRole("heading", { level: 2, name: "Ailsa Henderson" });
    await waitFor(() => { expect(document.activeElement).toBe(heading); });
    const panel = heading.closest("section");
    if (panel === null) throw new Error("No panel");
    const inPanel = within(panel);
    expect(inPanel.getByText("Client · Bride")).toBeDefined();
    expect(inPanel.getByText("Henderson Family")).toBeDefined();
    expect(inPanel.getByRole("link", { name: "ailsa@example.test" }).getAttribute("href")).toBe("mailto:ailsa@example.test");
    expect(inPanel.getByRole("link", { name: "0141 555 0100" }).getAttribute("href")).toBe("tel:01415550100");
    const facts = [...panel.querySelectorAll(".cl-facts > div")].map((fact) => fact.textContent);
    expect(facts).toEqual(["with the venue since2 Mar 2026", "deal1", "won£12,500.00"]);
    expect(row(/^Ailsa Henderson, contact/u).getAttribute("aria-current")).toBe("true");
    // Her organisation opens her too, but only the row she was opened from is marked.
    expect(row(/^Henderson Family, organisation/u).getAttribute("aria-current")).toBeNull();

    fireEvent.click(inPanel.getByRole("button", { name: /^Deal, Wedding reception/u }));
    expect(handlers.onOpenDeal).toHaveBeenCalledWith(DEAL);
    fireEvent.click(inPanel.getByRole("button", { name: /^Proposal, Henderson wedding proposal/u }));
    expect(handlers.onOpenProposal).toHaveBeenCalledWith(PROPOSAL);
    fireEvent.click(inPanel.getByRole("button", { name: /^Enquiry, Wedding/u }));
    expect(handlers.onViewEnquiry).toHaveBeenCalledWith(ENQUIRY);
  });

  // One human found by any of their records is one row, and its file is one file.
  it("lists someone who stands as three records once, opens one file, and marks that row whichever record is open", async () => {
    const records = [{ kind: "contact" as const, id: AILSA }, { kind: "user" as const, id: LAYOUT }, { kind: "lead" as const, id: LEAD }];
    mocks.searchClients.mockResolvedValue(results({
      contacts: HENDERSON.contacts,
      users: [{ id: LAYOUT, displayName: null, organizationName: null, email: "ailsa@example.test", phone: null, configurationCount: 1, enquiryCount: 1 }],
      guestLeads: [{ id: LEAD, name: "Ailsa H", email: "ailsa@example.test", phone: null, enquiryCount: 1, convertedToUserId: LAYOUT }],
      people: [{ ref: { kind: "contact", id: AILSA }, name: "Ailsa Henderson", email: "ailsa@example.test", phone: null, records, rank: 1 }],
      peopleComplete: true,
    }));
    const seen = renderDesk({ initialQuery: "ailsa" });
    fireEvent.click(await findRow(/^Ailsa Henderson, client/u));
    expect(document.querySelectorAll("[data-row-key]")).toHaveLength(1);
    expect(seen.clients).toEqual([{ kind: "contact", id: AILSA }]);
    expect(await screen.findByRole("heading", { level: 2, name: "Ailsa Henderson" })).toBeDefined();
    cleanup();

    // Opened from an address that names their guest record: the same row is the open one.
    renderDesk({ initialQuery: "ailsa", initialClient: { kind: "lead", id: LEAD } });
    expect((await findRow(/^Ailsa Henderson, client/u)).getAttribute("aria-current")).toBe("true");
    expect(mocks.getClientFile).toHaveBeenLastCalledWith({ kind: "lead", id: LEAD });
  });

  it("stays on the open file, unread again, when the row it stands on is pressed from another of their records", async () => {
    mocks.searchClients.mockResolvedValue(results({
      people: [{
        ref: { kind: "contact", id: AILSA }, name: "Ailsa Henderson", email: "ailsa@example.test", phone: null,
        records: [{ kind: "contact", id: AILSA }, { kind: "lead", id: LEAD }], rank: 1,
      }],
      peopleComplete: true,
    }));
    const seen = renderDesk({ initialQuery: "ailsa", initialClient: { kind: "lead", id: LEAD } });
    const heading = await screen.findByRole("heading", { level: 2, name: "Ailsa Henderson" });
    fireEvent.click(await findRow(/^Ailsa Henderson, client/u));
    await waitFor(() => { expect(document.activeElement).toBe(heading); });
    expect(seen.clients).toEqual([]);
    expect(mocks.getClientFile).toHaveBeenCalledTimes(1);
  });

  it("opens a client as the reader's own role, so the page says what that role is not shown", async () => {
    mocks.getClientFile.mockResolvedValue(clientFile({}, []));
    renderDesk({ initialClient: { kind: "contact", id: AILSA }, commercial: false });
    await screen.findByRole("heading", { level: 2, name: "Ailsa Henderson" });
    expect(screen.getByText(/^Your role is not shown deals, proposals, agreements and deposits/u)).toBeDefined();
    cleanup();

    renderDesk({ initialClient: { kind: "contact", id: AILSA } });
    await screen.findByRole("heading", { level: 2, name: "Ailsa Henderson" });
    expect(screen.queryByText(/^Your role is not shown/u)).toBeNull();
  });

  it("closes the client with Escape and puts the reader back on the row they opened", async () => {
    const seen = renderDesk({ initialQuery: "henderson" });
    const opened = await findRow(/^Ailsa Henderson, contact/u);
    fireEvent.click(opened);
    const heading = await screen.findByRole("heading", { level: 2, name: "Ailsa Henderson" });

    fireEvent.keyDown(heading, { key: "Escape" });
    expect(seen.clients).toEqual([{ kind: "contact", id: AILSA }, null]);
    await waitFor(() => { expect(document.activeElement).toBe(row(/^Ailsa Henderson, contact/u)); });
    expect(screen.getByRole("heading", { level: 2, name: "Find anyone in a few letters" })).toBeDefined();
  });
});

describe("the keyboard", () => {
  it("puts the cursor in the search with /, except while typing elsewhere", () => {
    renderDesk();
    const input = screen.getByRole("searchbox", { name: "Search clients" });
    fireEvent.keyDown(document.body, { key: "/" });
    expect(document.activeElement).toBe(input);

    const other = document.createElement("textarea");
    document.body.append(other);
    other.focus();
    fireEvent.keyDown(other, { key: "/" });
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  it("moves from the search into the results and through them with the arrows, j and k", async () => {
    renderDesk({ initialQuery: "henderson" });
    await findRow(/^Ailsa Henderson/u);
    const input = screen.getByRole("searchbox", { name: "Search clients" });
    input.focus();

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(document.activeElement).toBe(row(/^Ailsa Henderson/u));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "j" });
    expect(document.activeElement).toBe(row(/^Henderson Family, organisation/u));
    // The organisation with nobody recorded is not a stop.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowDown" });
    expect(document.activeElement).toBe(row(/^Wedding reception, deal/u));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "k" });
    expect(document.activeElement).toBe(row(/^Henderson Family, organisation/u));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "End" });
    expect(document.activeElement).toBe(row(/^Henderson top table, layout/u));
  });

  it("clears what was typed with its own button, and puts the cursor back in the search", async () => {
    const seen = renderDesk({ initialQuery: "henderson" });
    await findRow(/^Ailsa Henderson/u);
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    const input = screen.getByRole<HTMLInputElement>("searchbox", { name: "Search clients" });
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
    expect(seen.queries).toEqual([""]);
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
  });

  it("clears what was typed with Escape", () => {
    const seen = renderDesk({ initialQuery: "henderson" });
    const input = screen.getByRole<HTMLInputElement>("searchbox", { name: "Search clients" });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("");
    expect(seen.queries).toEqual([""]);
  });
});
