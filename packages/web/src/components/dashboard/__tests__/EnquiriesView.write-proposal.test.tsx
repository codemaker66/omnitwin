import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AIAssistantStatus } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import type { Enquiry, EnquiryPage } from "../../../api/enquiries.js";
import type { VenueDetail } from "../../../api/spaces.js";
import { forgetAllDeskWords } from "../desk-words.js";
import { EnquiriesView } from "../EnquiriesView.js";
import type { ProposalArrival } from "../proposals/start-from-enquiry.js";

// ---------------------------------------------------------------------------
// "Write the proposal" on an enquiry: who is offered it and where it stands,
// and that its answer opens the proposal over nothing else the person is at.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: {
    addToast: vi.fn(), countEnquiryStages: vi.fn(), createOpportunityFromEnquiry: vi.fn(), writeProposalFromEnquiry: vi.fn(),
    getEnquiry: vi.fn(), getEnquiryHistory: vi.fn(), getVenue: vi.fn(), listEnquiryPage: vi.fn(), transitionEnquiry: vi.fn(),
  },
}));

vi.mock("../../../api/enquiries.js", async () => ({
  ...(await import("../../../test/replies-from-here.js")).noRepliesFromHere,
  COUNTED_ENQUIRY_STATES: ["submitted", "under_review", "approved", "rejected", "withdrawn"],
  countEnquiryStages: mocks.countEnquiryStages, getEnquiry: mocks.getEnquiry, getEnquiryHistory: mocks.getEnquiryHistory,
  listEnquiryPage: mocks.listEnquiryPage, transitionEnquiry: mocks.transitionEnquiry,
}));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));
vi.mock("../../../api/crm.js", () => ({
  createOpportunityFromEnquiry: mocks.createOpportunityFromEnquiry, writeProposalFromEnquiry: mocks.writeProposalFromEnquiry,
}));
vi.mock("../../../api/ai-assistant.js", () => ({
  getAIAssistantStatus: (): Promise<AIAssistantStatus> => Promise.resolve({ configured: false, provider: null, model: null, disabledReason: null }),
  draftEnquirySummary: (): Promise<never> => Promise.reject(new Error("no provider is configured")),
}));
vi.mock("../../ai/AIDraftPanel.js", () => ({ AIDraftPanel: () => <div>AI draft</div> }));
vi.mock("../notes/NotesOn.js", () => ({ NotesOn: () => null }));
vi.mock("../../../stores/toast-store.js", () => ({
  useToastStore: (selector: (state: { readonly addToast: typeof mocks.addToast }) => unknown): unknown => selector({ addToast: mocks.addToast }),
}));
vi.mock("../../../stores/auth-store.js", () => {
  const state = { user: { id: "isla", name: "Isla Reid", venueId: "venue-1", role: "sales", platformRole: "none" } };
  return { useAuthStore: Object.assign((selector: (shown: typeof state) => unknown): unknown => selector(state), { getState: () => state, subscribe: () => () => undefined }) };
});

function enquiry(id: string, name: string, state: string, facts: Partial<Enquiry> = {}): Enquiry {
  return {
    id, venueId: "venue-1", spaceId: "space-1", configurationId: null, userId: null, guestEmail: null, guestPhone: null, guestName: null,
    state, name, email: "client@example.test", preferredDate: null, eventType: null, estimatedGuests: null, message: null,
    createdAt: "2026-09-20T10:00:00.000Z", updatedAt: "2026-09-20T10:00:00.000Z", ...facts,
  };
}
const page = (rows: readonly Enquiry[]): EnquiryPage => ({ rows: [...rows], total: rows.length, limit: 20, offset: 0, order: "created_desc" });
const VENUE: VenueDetail = { id: "venue-1", name: "The Weavers' Rooms", slug: "weavers-rooms", address: "1 Example Street", logoUrl: null, brandColour: null, spaces: [] };
const answered = (created = true, over: object = {}): object =>
  ({ created, opportunity: { id: "deal-1" }, proposal: { id: "proposal-1", status: "draft", currentVersion: 0, createdBy: "isla", ...over } });
const NO_ANSWER = new ApiError(0, "Network error", "NETWORK_ERROR");
const LOST = "No clear answer came, so the proposal may have been made. Press again: it opens the one there is, or makes it.";

interface Waited { readonly answer: (value: unknown) => Promise<void>; readonly refuse: (error: Error) => Promise<void> }
function waits(mock: typeof mocks.writeProposalFromEnquiry): Waited {
  let settle: (value: unknown) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  mock.mockReturnValueOnce(new Promise((resolve, reject) => { settle = resolve; fail = reject; }));
  return {
    answer: async (value) => { await act(async () => { settle(value); await Promise.resolve(); }); },
    refuse: async (error) => { await act(async () => { fail(error); await Promise.resolve(); }); },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.writeProposalFromEnquiry.mockReset();
  mocks.countEnquiryStages.mockResolvedValue({ all: 2, byState: { submitted: 2, under_review: 0, approved: 0, rejected: 0, withdrawn: 0 }, longestWaiting: null });
  mocks.getEnquiryHistory.mockResolvedValue([]);
  mocks.getVenue.mockResolvedValue(VENUE);
  // A desk's width: the list stands beside the open enquiry.
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query === "(min-width: 1180px)", media: query, onchange: null,
    addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
});
afterEach(() => { cleanup(); forgetAllDeskWords(); vi.restoreAllMocks(); });

const open = async (name: string): Promise<void> => {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${name},`, "u") }));
  await screen.findByRole("heading", { level: 2, name });
};
async function desk(state: string, over: { readonly may?: boolean; readonly facts?: Partial<Enquiry> } = {}): Promise<{ readonly opened: ReturnType<typeof vi.fn<(arrival: ProposalArrival) => void>>; readonly unmount: () => void }> {
  mocks.listEnquiryPage.mockResolvedValue(page([enquiry("enquiry-a", "Fiona Baird", state, over.facts), enquiry("enquiry-b", "Euan Kerr", "submitted")]));
  const opened = vi.fn<(arrival: ProposalArrival) => void>();
  const { unmount } = render(<EnquiriesView canCreateOpportunity={over.may ?? true} onOpenProposal={opened} onOpenOpportunity={vi.fn()} />);
  await open("Fiona Baird");
  return { opened, unmount };
}
const button = (): HTMLElement => screen.getByTestId("write-proposal");
const write = (): void => { fireEvent.click(button()); };
const why = async (): Promise<string | null> => (await screen.findByTestId("write-proposal-failure")).textContent;
const step = (): HTMLElement => {
  const heading = screen.getByRole("heading", { name: "Next step" });
  const section = heading.closest("section");
  if (section === null) throw new Error("No next step");
  return section;
};

describe("who is offered it, and where it stands", () => {
  it("leads the next step of an approved enquiry, with Create opportunity the quiet one beside it", async () => {
    await desk("approved");
    expect(within(step()).getAllByRole("button").map((one) => [one.textContent, one.className])).toEqual([
      ["Write the proposal", "enq-cta"], ["Create opportunity", "enq-quiet"],
    ]);
    expect(screen.getAllByTestId("write-proposal")).toHaveLength(1);
    expect(within(step()).getByText("Approved. Write its proposal now, or make the opportunity alone and write it later.")).toBeDefined();
  });

  it.each<[string, string]>([["submitted", "Start review"], ["under_review", "Approve…"]])("stands quietly under the name of a %s one, whose own main button stays %s", async (state, main) => {
    await desk(state);
    expect(screen.getAllByTestId("write-proposal")).toHaveLength(1);
    expect(button().className).toBe("enq-quiet");
    expect(step().contains(button())).toBe(false);
    expect([...step().querySelectorAll(".enq-cta")].map((one) => one.textContent)).toEqual([main]);
    // In sight with the name: before the facts, the letter and the next step.
    const facts = document.querySelector(".enq-facts");
    expect(facts).not.toBeNull();
    expect(button().compareDocumentPosition(facts as Element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Create opportunity stays where it was.
    expect(within(screen.getByRole("heading", { name: "Tools" }).closest("section") as HTMLElement).getByTestId("create-opportunity-from-enquiry")).toBeDefined();
  });

  it.each(["draft", "rejected", "withdrawn", "archived"])("is not offered on a %s one", async (state) => {
    await desk(state);
    expect(screen.queryByTestId("write-proposal")).toBeNull();
  });

  it.each(["venue-access", "venue-enquiry"])("is not offered on a request that is no booking (%s)", async (eventType) => {
    await desk("submitted", { facts: { eventType } });
    expect(screen.queryByTestId("write-proposal")).toBeNull();
  });

  it.each(["submitted", "under_review", "approved"])("is not offered on a %s one to somebody the API refuses", async (state) => {
    await desk(state, { may: false });
    expect(screen.queryByTestId("write-proposal")).toBeNull();
  });
});

describe("what its answer opens", () => {
  it.each(["submitted", "under_review", "approved"])("opens the proposal it made for a %s enquiry, as one that may start itself", async (state) => {
    mocks.writeProposalFromEnquiry.mockResolvedValueOnce(answered());
    const { opened } = await desk(state);
    write();
    await waitFor(() => { expect(opened).toHaveBeenCalledExactlyOnceWith({ proposalId: "proposal-1", made: true }); });
    expect(mocks.writeProposalFromEnquiry).toHaveBeenCalledExactlyOnceWith("enquiry-a");
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it("opens the one there was as it is", async () => {
    mocks.writeProposalFromEnquiry.mockResolvedValueOnce(answered(false, { createdBy: "euan" }));
    const { opened } = await desk("approved");
    write();
    await waitFor(() => { expect(opened).toHaveBeenCalledExactlyOnceWith({ proposalId: "proposal-1", made: false }); });
  });

  it("says that it is at work, keeps the keyboard, and takes one press for two", async () => {
    const first = waits(mocks.writeProposalFromEnquiry);
    const { opened } = await desk("approved");
    button().focus();
    write();
    write();
    expect(button().textContent).toBe("Making the proposal…");
    expect(button().getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(button());
    expect(screen.getAllByRole("status").some((one) => one.textContent === "Making the proposal…")).toBe(true);
    // Both presses make the enquiry's deal, so the other waits for this one.
    expect(screen.getByTestId("create-opportunity-from-enquiry").hasAttribute("disabled")).toBe(true);
    await first.answer(answered());
    expect(opened).toHaveBeenCalledOnce();
    expect(mocks.writeProposalFromEnquiry).toHaveBeenCalledOnce();
  });

  it("waits while Create opportunity is on its way", async () => {
    const deal = waits(mocks.createOpportunityFromEnquiry);
    await desk("approved");
    expect(button().getAttribute("aria-disabled")).toBe("false");
    fireEvent.click(screen.getByTestId("create-opportunity-from-enquiry"));
    // Told to whoever cannot see it greyed as well.
    expect(button().getAttribute("aria-disabled")).toBe("true");
    write();
    expect(mocks.writeProposalFromEnquiry).not.toHaveBeenCalled();
    await deal.answer({ created: true, opportunity: { id: "deal-1" } });
  });

  it("does not take them out of another enquiry: it is said there, with the way to it", async () => {
    const first = waits(mocks.writeProposalFromEnquiry);
    const { opened } = await desk("approved");
    write();
    await open("Euan Kerr");
    // The other enquiry's own button is not at work.
    expect(button().textContent).toBe("Write the proposal");
    await first.answer(answered());
    expect(opened).not.toHaveBeenCalled();
    const said = screen.getByText("The proposal for Fiona Baird is made.");
    expect(said.closest("[role='status']")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open the proposal" }));
    expect(opened).toHaveBeenCalledExactlyOnceWith({ proposalId: "proposal-1", made: true });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss: the proposal for Fiona Baird" }));
    expect(screen.queryByText("The proposal for Fiona Baird is made.")).toBeNull();
  });

  it("does not take them out of a decision that they opened meanwhile", async () => {
    const first = waits(mocks.writeProposalFromEnquiry);
    const { opened } = await desk("under_review");
    write();
    fireEvent.click(screen.getByRole("button", { name: "Decline…" }));
    await first.answer(answered());
    expect(opened).not.toHaveBeenCalled();
    expect(screen.getByText("The proposal for Fiona Baird is made.")).toBeDefined();
  });

  it("never brings back somebody who has left the desk", async () => {
    const first = waits(mocks.writeProposalFromEnquiry);
    const { opened, unmount } = await desk("approved");
    write();
    unmount();
    await first.answer(answered());
    expect(opened).not.toHaveBeenCalled();
    expect(mocks.addToast).toHaveBeenCalledExactlyOnceWith("The proposal for Fiona Baird is made. It is on the Proposals desk.", "success", { person: "isla" });
  });
});

describe("when it does not go through", () => {
  it("says that nobody can tell when no answer came, and the next press starts what the first one made", async () => {
    mocks.writeProposalFromEnquiry.mockRejectedValueOnce(NO_ANSWER).mockResolvedValueOnce(answered(false));
    const { opened } = await desk("approved");
    write();
    expect(await why()).toBe(LOST);
    expect(screen.getByRole("alert").textContent).toBe(LOST);
    write();
    expect(screen.queryByTestId("write-proposal-failure")).toBeNull();
    await waitFor(() => { expect(opened).toHaveBeenCalledExactlyOnceWith({ proposalId: "proposal-1", made: true }); });
  });

  it("sends them to Create opportunity beside an API from before it", async () => {
    mocks.writeProposalFromEnquiry.mockRejectedValueOnce(new ApiError(404, "Route not found", "NOT_FOUND"));
    const { opened } = await desk("submitted");
    write();
    expect(await why()).toBe("This needs a moment: the new version is still going out. Until then, Create opportunity takes you there.");
    expect(screen.getByTestId("create-opportunity-from-enquiry").hasAttribute("disabled")).toBe(false);
    expect(opened).not.toHaveBeenCalled();
    expect(mocks.createOpportunityFromEnquiry).not.toHaveBeenCalled();
  });

  it("passes on what the server says of the event's other open deal", async () => {
    mocks.writeProposalFromEnquiry.mockRejectedValueOnce(new ApiError(409, "An open deal already stands for this enquiry's event.", "EVENT_HAS_OPEN_DEAL"));
    await desk("approved");
    write();
    expect(await why()).toBe("An open deal already stands for this enquiry's event.");
    expect(mocks.getEnquiry).not.toHaveBeenCalled();
  });

  it("shows an enquiry withdrawn meanwhile as it now is, with why, and the keyboard is not lost", async () => {
    const words = "This enquiry was withdrawn, so no proposal was made for it.";
    mocks.writeProposalFromEnquiry.mockRejectedValueOnce(new ApiError(422, words, "ENQUIRY_CLOSED"));
    mocks.getEnquiry.mockResolvedValue(enquiry("enquiry-a", "Fiona Baird", "withdrawn", { updatedAt: "2026-09-24T10:00:00.000Z" }));
    await desk("submitted");
    button().focus();
    write();
    await waitFor(() => { expect(screen.queryByTestId("write-proposal")).toBeNull(); });
    expect(await why()).toBe(words);
    expect(document.querySelector(".enq-panel .enq-chip")?.textContent).toBe("Withdrawn");
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(screen.getByTestId("write-proposal-failure"))).toBe(true);
  });

  it("tells somebody who has gone on to another enquiry, by the client's name", async () => {
    const first = waits(mocks.writeProposalFromEnquiry);
    await desk("approved");
    write();
    await open("Euan Kerr");
    await first.refuse(new ApiError(403, "No", "FORBIDDEN"));
    expect(screen.queryByTestId("write-proposal-failure")).toBeNull();
    expect(mocks.addToast).toHaveBeenCalledExactlyOnceWith(
      "The proposal for Fiona Baird was not made. Your account may not write a proposal for this enquiry, so none was made.", "error", { person: "isla", stay: true });
  });
});
