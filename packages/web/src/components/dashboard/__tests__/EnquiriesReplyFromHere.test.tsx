import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Booking, CalendarBookingEntry, CalendarPhaseEntry, CalendarResponse, DecisionEmail, EnquiryReplies, EnquiryReply, RepliesSeen, SendEnquiryReplyInput, SentEmail, SentEnquiryReply,
} from "@omnitwin/types";
import type { Enquiry, EnquiryPage, EnquiryStageCounts } from "../../../api/enquiries.js";
import type { VenueDetail } from "../../../api/spaces.js";
import { ApiError } from "../../../api/client.js";
import { clientFailure, jsonAnswer } from "../../../test/client-failure.js";
import { forgetAllDeskWords, unsavedWordsNamed } from "../desk-words.js";
import { forgetEmailWaits } from "../enquiries/email-later.js";
import { EnquiriesView } from "../EnquiriesView.js";

// ---------------------------------------------------------------------------
// The reply sent from the enquiry's own panel (T-1025), from the press on a
// name to what is known of the email: whoever answers finds a letter written,
// reads it beside what was asked and the Diary's answer, and presses Send.
// Nobody gets two letters, and nothing is said that nobody knows.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: {
    addToast: vi.fn(),
    countEnquiryStages: vi.fn(),
    getCalendar: vi.fn(),
    getDecisionEmail: vi.fn(),
    getEnquiry: vi.fn(),
    getEnquiryHistory: vi.fn(),
    getEnquiryReplies: vi.fn(),
    getReplyAlarm: vi.fn(),
    getVenue: vi.fn(),
    listEnquiryBookings: vi.fn(),
    listEnquiryPage: vi.fn(),
    recordFirstResponse: vi.fn(),
    sendDecisionEmailAgain: vi.fn(),
    sendEnquiryReply: vi.fn<(id: string, letter: SendEnquiryReplyInput) => Promise<SentEnquiryReply>>(),
    transitionEnquiry: vi.fn(),
  },
}));

vi.mock("../../../api/enquiries.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/enquiries.js")>(),
  countEnquiryStages: mocks.countEnquiryStages,
  getDecisionEmail: mocks.getDecisionEmail,
  getEnquiry: mocks.getEnquiry,
  getEnquiryHistory: mocks.getEnquiryHistory,
  getEnquiryReplies: mocks.getEnquiryReplies,
  getReplyAlarm: mocks.getReplyAlarm,
  listEnquiryPage: mocks.listEnquiryPage,
  recordFirstResponse: mocks.recordFirstResponse,
  sendDecisionEmailAgain: mocks.sendDecisionEmailAgain,
  sendEnquiryReply: mocks.sendEnquiryReply,
  transitionEnquiry: mocks.transitionEnquiry,
}));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));
vi.mock("../../../api/crm.js", () => ({ createOpportunityFromEnquiry: vi.fn() }));
vi.mock("../../../api/diary.js", () => ({ getCalendar: mocks.getCalendar, listEnquiryBookings: mocks.listEnquiryBookings }));
vi.mock("../notes/NotesOn.js", () => ({ NotesOn: () => null }));
vi.mock("../../../stores/toast-store.js", () => ({
  useToastStore: (selector: (state: { readonly addToast: typeof mocks.addToast }) => unknown): unknown => selector({ addToast: mocks.addToast }),
}));
vi.mock("../../../stores/auth-store.js", () => ({
  useAuthStore: (selector: (state: { readonly user: object }) => unknown): unknown => selector({
    user: { id: "user-elaine", name: "Elaine MacGregor", role: "staff", venueId: "venue-1", platformRole: "none" },
  }),
}));
vi.mock("../../ai/AIDraftPanel.js", () => ({ AIDraftPanel: () => <div>AI draft</div> }));
vi.mock("../../../hooks/use-ai-drafts-available.js", () => ({ useAIDraftsAvailable: () => false }));

// Thursday 24 September 2026, 15:00 in Glasgow (BST).
const NOW = Date.parse("2026-09-24T14:00:00.000Z");
const MINUTE = 60_000;
const HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const FIONA = "00000000-0000-4000-8000-0000000000e1";
const HAMISH = "00000000-0000-4000-8000-0000000000e2";
const ISLAS_LETTER = "00000000-0000-4000-8000-0000000000d9";
const ELAINE = { id: "user-elaine", name: "Elaine MacGregor" };

const LETTER = [
  "Dear Fiona,",
  "Thank you for your enquiry about a wedding at Trades Hall Glasgow on Friday 14 May 2027, for 120 guests in the Grand Hall.",
  "As I write, the Grand Hall is free that day. I have not held it for you: tell me if you would like me to.",
  "Would you like to come and see the Grand Hall? If so, tell me a day that would suit you.",
  "Kind regards,",
  "Elaine MacGregor\nTrades Hall Glasgow",
].join("\n\n");

function enquiry(overrides: Partial<Enquiry> = {}): Enquiry {
  return {
    id: FIONA, venueId: "venue-1", spaceId: HALL, configurationId: null, userId: null, guestEmail: null, guestPhone: "07700 900123", guestName: null,
    state: "submitted", name: "Fiona Baird", email: "fiona@example.test", preferredDate: "2027-05-14", eventType: "wedding", estimatedGuests: 120,
    message: "We would love the big room, with a ceilidh after dinner.", roomChosen: true,
    firstResponseAt: null, firstResponseBy: null, firstResponseChannel: null,
    createdAt: "2026-09-24T08:00:00.000Z", updatedAt: "2026-09-24T08:00:00.000Z", ...overrides,
  };
}
const HAMISHS = enquiry({ id: HAMISH, name: "Hamish Orr", email: "hamish@example.test", message: null });

const page = (rows: readonly Enquiry[]): EnquiryPage => ({ rows, total: rows.length, limit: 20, offset: 0, order: "created_desc" });
const COUNTS: EnquiryStageCounts = {
  all: 2, byState: { submitted: 2, under_review: 0, approved: 0, rejected: 0, withdrawn: 0 }, longestWaiting: null,
};
const VENUE: VenueDetail = {
  id: "venue-1", name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null,
  spaces: [
    { id: HALL, venueId: "venue-1", name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] },
    { id: SALOON, venueId: "venue-1", name: "Saloon", slug: "saloon", widthM: "12", lengthM: "7", heightM: "5.4", floorPlanOutline: [] },
  ],
};

const BOOKED: CalendarBookingEntry = {
  entryType: "booking", id: "00000000-0000-4000-9000-000000000001", spaceId: HALL, kind: "ink", status: "active", state: "ink",
  title: "Law Society dinner", eventType: "dinner", startsAt: "2027-05-14T11:00:00.000Z", endsAt: "2027-05-14T22:00:00.000Z", rank: null, jointFlag: false,
  decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
};
/** A first option on the Saloon that day, and the same as the enquiry's own booking. */
const HELD: CalendarBookingEntry = {
  ...BOOKED, id: "00000000-0000-4000-9000-000000000002", spaceId: SALOON, kind: "hold", state: "hold", title: "Baird wedding", eventType: "wedding", rank: 1,
};
const THEIRS: Booking = {
  id: HELD.id, venueId: "venue-1", spaceId: SALOON, eventId: null, kind: "hold", status: "active", state: "hold", title: HELD.title, eventType: "wedding",
  startsAt: HELD.startsAt, endsAt: HELD.endsAt, rank: 1, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null,
  seriesId: null, notes: null, createdBy: null, enquiryId: FIONA, createdAt: "2026-09-24T13:30:00.000Z", updatedAt: "2026-09-24T13:30:00.000Z",
};
function theDay(entries: CalendarResponse["entries"] = []): CalendarResponse {
  return {
    venueId: "venue-1", range: { from: "2027-05-13T23:00:00.000Z", to: "2027-05-14T23:00:00.000Z" }, entries,
    rooms: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }, { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 }],
    conflicts: { conflicts: [], checks: {
      inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "Checked" },
    } },
  };
}

const SENT: SentEmail = { state: "sent", sentAt: "2026-09-24T14:00:00.000Z", why: null, canSendAgain: false };
const GOING: SentEmail = { state: "going", sentAt: null, why: null, canSendAgain: false };
const NOT_SENT: SentEmail = { state: "not_sent", sentAt: null, why: "service_busy", canSendAgain: true };
const REFUSED: SentEmail = { state: "not_sent", sentAt: null, why: "address_refused", canSendAgain: false };
const UNKNOWN: SentEmail = { state: "unknown", sentAt: null, why: null, canSendAgain: false };
const NO_ANSWER = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");

/** What the API holds of Fiona's enquiry, as its own routes would answer. */
class Held {
  enquiry = enquiry();
  replies: EnquiryReply[] = [];
  sending: EnquiryReplies["sending"] = { refusal: null, to: "fiona@example.test", answersTo: "events@venue.test", testVenue: false };
  private readonly keys = new Map<string, string>();

  seen(): RepliesSeen {
    const { state } = this.enquiry;
    return {
      replyIds: this.replies.map(({ id }) => id), firstResponseAt: this.enquiry.firstResponseAt ?? null, proposalSentAt: null,
      status: state === "approved" || state === "rejected" ? state : "submitted",
    };
  }
  /** A letter is kept once for its key, with what is known of its email. */
  keep(letter: SendEnquiryReplyInput, email: SentEmail): SentEnquiryReply {
    const id = this.keys.get(letter.clientKey) ?? `00000000-0000-4000-8000-0000000001${String(this.keys.size).padStart(2, "0")}`;
    const replay = this.keys.has(letter.clientKey);
    this.keys.set(letter.clientKey, id);
    const reply: EnquiryReply = {
      id, enquiryId: FIONA, sentBy: ELAINE, to: "fiona@example.test", subject: letter.subject, body: letter.body, writtenAt: "2026-09-24T14:00:00.000Z", email,
    };
    this.replies = [...this.replies.filter((one) => one.id !== id), reply];
    if (email.state === "sent") this.answered("user-elaine", "email", email.sentAt ?? "2026-09-24T14:00:00.000Z");
    const { firstResponseAt, firstResponseBy } = this.enquiry;
    return {
      reply, replay, seen: this.seen(),
      firstResponse: firstResponseAt === null || firstResponseAt === undefined ? null
        : { at: firstResponseAt, byUserId: firstResponseBy ?? null, channel: "email", recordedAt: firstResponseAt },
    };
  }
  answered(by: string, channel: Enquiry["firstResponseChannel"], at: string): void {
    if ((this.enquiry.firstResponseAt ?? null) !== null) return;
    this.enquiry = { ...this.enquiry, firstResponseAt: at, firstResponseBy: by, firstResponseChannel: channel };
  }
}

interface Deferred<T> { readonly promise: Promise<T>; readonly answer: (value: T) => Promise<void>; readonly refuse: (error: Error) => Promise<void> }
function deferred<T>(): Deferred<T> {
  let settle: (value: T) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => { settle = resolve; fail = reject; });
  return {
    promise,
    answer: async (value) => { await act(async () => { settle(value); await Promise.resolve(); }); },
    refuse: async (error) => { await act(async () => { fail(error); await Promise.resolve(); }); },
  };
}

let api = new Held();
/** The list as it was read, whatever has happened to the enquiries since. */
let listed: readonly Enquiry[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query === "(min-width: 1180px)", media: query, onchange: null,
    addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  api = new Held();
  listed = [];
  mocks.countEnquiryStages.mockResolvedValue(COUNTS);
  mocks.getEnquiryHistory.mockResolvedValue([]);
  mocks.getReplyAlarm.mockResolvedValue({ thresholdHours: 24, asOf: new Date(NOW).toISOString(), overdue: 0, longest: null, enquiries: [], nextDueAt: null });
  mocks.getVenue.mockResolvedValue(VENUE);
  mocks.getCalendar.mockResolvedValue(theDay());
  mocks.listEnquiryBookings.mockResolvedValue([]);
  mocks.listEnquiryPage.mockImplementation(() => Promise.resolve(page(listed.length > 0 ? listed : [api.enquiry, HAMISHS])));
  mocks.getEnquiry.mockImplementation((id: string) => Promise.resolve(id === FIONA ? api.enquiry : HAMISHS));
  mocks.getEnquiryReplies.mockImplementation((id: string): Promise<EnquiryReplies> => Promise.resolve(id === FIONA
    ? { enquiryId: id, replies: api.replies, seen: api.seen(), sending: api.sending }
    : { enquiryId: id, replies: [], seen: { replyIds: [], firstResponseAt: null, proposalSentAt: null, status: "submitted" }, sending: { ...api.sending, to: "hamish@example.test" } }));
  mocks.getDecisionEmail.mockImplementation((id: string) => Promise.resolve({ enquiryId: id, decision: null, email: null, toldSince: null }));
  mocks.sendEnquiryReply.mockImplementation((_id, letter) => Promise.resolve(api.keep(letter, SENT)));
});
afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  forgetEmailWaits();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const desk = (): ReturnType<typeof render> =>
  render(<MemoryRouter><EnquiriesView replyVenueId="venue-1" diaryVenueId="venue-1" /></MemoryRouter>);
async function open(name = "Fiona Baird"): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${name},`, "u") }));
  await screen.findByRole("heading", { name, level: 2 });
}
const reply = (): HTMLElement => screen.getByRole("region", { name: "Reply" });
const field = (name: "Subject" | "Letter"): HTMLInputElement | HTMLTextAreaElement =>
  within(reply()).getByRole<HTMLInputElement | HTMLTextAreaElement>("textbox", { name });
const letter = (): string => field("Letter").value;
const write = (words: string, where: "Subject" | "Letter" = "Letter"): void => { fireEvent.change(field(where), { target: { value: words } }); };
/** What is said beside the button, read out when it comes. */
const beside = (): string => within(reply()).getByRole("alert").textContent ?? "";
/** What the letter was written from, over the button. */
const factsBeside = (): string => reply().querySelector(".enq-letter__facts")?.textContent ?? "";
const statuses = (): readonly string[] => screen.getAllByRole("status").map((one) => one.textContent ?? "");
/** The part of the panel under one of its headings. */
function under(heading: string): HTMLElement {
  const section = screen.getByRole("heading", { name: heading, level: 3 }).closest("section");
  if (section === null) throw new Error(`nothing stands under ${heading}`);
  return section;
}
/** A press as a person makes it: the button has the keyboard, then it is pressed. */
function press(name: string, where: HTMLElement = reply()): void {
  const button = within(where).getByRole("button", { name });
  act(() => { button.focus(); });
  fireEvent.click(button);
}
/** Opens Fiona's enquiry, whose letter is written and ready. */
async function ready(): Promise<void> {
  desk();
  await open();
  await waitFor(() => { expect(letter()).toBe(LETTER); });
}
const notSentNamed = (): readonly string[] => {
  const line = screen.queryByText("You have a reply to finish for:")?.parentElement ?? null;
  return line === null ? [] : within(line).getAllByRole("button").map((button) => button.textContent ?? "");
};
/** From here on the page's own waits pass only as they are let. */
function holdTime(): (ms: number) => Promise<void> {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.now() });
  return async (ms) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
}
const online = (): void => { act(() => { window.dispatchEvent(new Event("online")); }); };
const lettersSent = (): readonly SendEnquiryReplyInput[] => mocks.sendEnquiryReply.mock.calls.map(([, sent]) => sent);

describe("a reply that is already written", () => {
  it("goes in two presses and no typing: the enquiry, then Send", async () => {
    const answer = deferred<SentEnquiryReply>();
    mocks.sendEnquiryReply.mockReturnValue(answer.promise);
    await ready();
    expect(field("Subject").value).toBe("Your enquiry to Trades Hall Glasgow, Friday 14 May 2027");
    expect(within(reply()).getByText("fiona@example.test")).toBeDefined();
    expect(within(reply()).getByText("events@venue.test")).toBeDefined();
    expect(within(reply()).getByText("Emails this letter to fiona@example.test, and records it as the first reply.")).toBeDefined();
    expect(statuses()).toContain("A reply to Fiona Baird is written, ready to read and send.");

    press("Send reply");
    const busy = within(reply()).getByRole("button", { name: "Sending the reply…" });
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(busy);
    expect(statuses()).toContain("Sending the reply…");
    expect(field("Letter").readOnly).toBe(true);
    // Pressed again while it goes, it is the same press.
    fireEvent.click(busy);
    fireEvent.keyDown(field("Letter"), { key: "Enter", ctrlKey: true });
    expect(lettersSent()).toHaveLength(1);
    const [sent] = lettersSent();
    if (sent === undefined) throw new Error("no letter was sent");
    expect(sent).toMatchObject({ subject: "Your enquiry to Trades Hall Glasgow, Friday 14 May 2027", body: LETTER, seen: { replyIds: [], status: "submitted" } });

    await answer.answer(api.keep(sent, SENT));
    // Said once, where they are looking, and the letter stands with the enquiry.
    const said = "Sent to fiona@example.test at 15:00. Their answer will come to events@venue.test.";
    expect(statuses().filter((one) => one === said)).toHaveLength(1);
    expect(document.activeElement).toBe(within(reply()).getByRole("heading", { name: "Reply" }));
    expect(within(reply()).queryByRole("textbox")).toBeNull();
    expect(under("First reply").textContent).toContain("By email");
    const timeline = under("Timeline");
    expect(within(timeline).getByText("Reply sent")).toBeDefined();
    expect(within(timeline).getByText("By you, to fiona@example.test.")).toBeDefined();
    expect(timeline.querySelector("blockquote")?.textContent).toContain("As I write, the Grand Hall is free that day.");
    expect(unsavedWordsNamed("user-elaine")).toEqual([]);
  });

  it("is read beside what was asked: their message over it, the facts and the Diary's answer over the button", async () => {
    await ready();
    const [message, answer, next] = ["Their message", "Reply", "Next step"].map(under);
    if (message === undefined || answer === undefined || next === undefined) throw new Error("a part of the panel is missing");
    expect(message.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeGreaterThan(0);
    expect(answer.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeGreaterThan(0);
    const facts = answer.querySelector(".enq-letter__facts");
    expect(facts?.textContent).toContain("Fri 14 May 2027 · 120 guests · Grand Hall");
    expect(facts?.textContent).toContain("In the Diary: Free");
    // It repeats what stands above, for the eye alone.
    expect(facts?.getAttribute("aria-hidden")).toBe("true");
  });

  // An enquiry sent with a layout can bring a 0 that nobody gave.
  it("names no guests where nobody gave a number, and asks for it in the letter", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry({ estimatedGuests: 0 })]));
    desk();
    await open();
    await waitFor(() => { expect(letter()).toContain("About how many guests do you expect?"); });
    expect(factsBeside()).toContain("Fri 14 May 2027 · Grand Hall");
    expect(screen.getByText("guests", { selector: "dt" }).nextElementSibling?.textContent).toBe("Not given");
    expect(screen.queryByText(/\b0 guests/u)).toBeNull();
  });

  it("goes from the keyboard too, with Ctrl or Command and Enter in the letter", async () => {
    await ready();
    fireEvent.keyDown(field("Letter"), { key: "Enter" });
    expect(mocks.sendEnquiryReply).not.toHaveBeenCalled();
    fireEvent.keyDown(field("Letter"), { key: "Enter", metaKey: true });
    await waitFor(() => { expect(statuses().some((one) => one.startsWith("Sent to fiona@example.test"))).toBe(true); });
    expect(mocks.sendEnquiryReply).toHaveBeenCalledTimes(1);
  });

  it("says at a test venue that the email goes to the venue itself, before it is sent and after", async () => {
    api.sending = { ...api.sending, testVenue: true };
    await ready();
    expect(within(reply()).getByText("This is a test venue, so the email goes to the venue’s own address and not to them.")).toBeDefined();
    press("Send reply");
    expect(await within(reply()).findByText("Sent at 15:00 to the venue’s own address and not to fiona@example.test: this is a test venue.")).toBeDefined();
    expect(within(under("Timeline")).getByText("By you, to fiona@example.test. This is a test venue, so its email goes to the venue’s own address.")).toBeDefined();
  });
});

describe("words somebody has changed", () => {
  const MINE = "Dear Fiona,\n\nCome and see us on Tuesday.";

  it("are kept over Escape and another enquiry, and named where they wait; a letter nobody touched is not", async () => {
    await ready();
    fireEvent.click(screen.getByRole("button", { name: /^Hamish Orr,/u }));
    expect(notSentNamed()).toEqual([]);
    expect(unsavedWordsNamed("user-elaine")).toEqual([]);

    await open();
    await waitFor(() => { expect(letter()).toBe(LETTER); });
    write(MINE);
    expect(unsavedWordsNamed("user-elaine")).toEqual(["a reply to an enquiry"]);
    fireEvent.keyDown(field("Letter"), { key: "Escape" });
    expect(screen.queryByRole("heading", { name: "Fiona Baird", level: 2 })).toBeNull();
    expect(notSentNamed()).toEqual(["Fiona Baird"]);
    fireEvent.click(screen.getByRole("button", { name: "Fiona Baird" }));
    expect(letter()).toBe(MINE);
    expect(notSentNamed()).toEqual([]);
  });

  it("can be put back as they were written, and brought back after that", async () => {
    await ready();
    write(MINE);
    press("Put the letter back as it was written");
    expect(letter()).toBe(LETTER);
    press("Bring my words back");
    expect(letter()).toBe(MINE);
    // Typed back to what the rules wrote, it is nobody's words.
    write(LETTER);
    expect(unsavedWordsNamed("user-elaine")).toEqual([]);
  });

  it("are never written over when the Diary moves on, and the letter nobody touched is", async () => {
    await ready();
    write(MINE);
    mocks.getCalendar.mockResolvedValue(theDay([BOOKED]));
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => { expect(reply().querySelector(".enq-letter__facts")?.textContent).toContain("Law Society dinner"); });
    expect(letter()).toBe(MINE);
    press("Put the letter back as it was written");
    expect(letter()).toContain("As I write, the Grand Hall already has a booking that day. The Saloon is free that day.");
  });

  it("are not sent with nothing in them, and the field to put right has the keyboard", async () => {
    await ready();
    write("  ");
    press("Send reply");
    expect(beside()).toBe("Write the letter first.");
    expect(document.activeElement).toBe(field("Letter"));
    expect(field("Letter").getAttribute("aria-invalid")).toBe("true");
    write(MINE);
    expect(beside()).toBe("");
    write("", "Subject");
    press("Send reply");
    expect(beside()).toBe("Give the letter a subject.");
    expect(document.activeElement).toBe(field("Subject"));
    expect(mocks.sendEnquiryReply).not.toHaveBeenCalled();
  });
});

describe("what became of a press", () => {
  const answering = (email: SentEmail): void => { mocks.sendEnquiryReply.mockImplementationOnce((_id, sent) => Promise.resolve(api.keep(sent, email))); };

  it("says that it did not go and why, and sends the same letter again", async () => {
    answering(NOT_SENT);
    await ready();
    press("Send reply");
    await waitFor(() => { expect(beside()).toBe("The letter did not go. The email service takes no more for now: try again in a little while."); });
    expect(under("Timeline").textContent).toContain("Reply not sent");
    expect(under("First reply").textContent).toContain("No reply recorded yet.");
    expect(unsavedWordsNamed("user-elaine")).toEqual(["a reply to an enquiry"]);
    press("Send it again");
    await within(reply()).findByText(/^Sent to fiona@example\.test/u);
    const [first, second] = lettersSent();
    expect(second?.clientKey).toBe(first?.clientKey);
    expect(within(under("Timeline")).getAllByText(/^Reply/u)).toHaveLength(1);
  });

  it("offers no second press at an address that would not take it, and says how to reach them", async () => {
    answering(REFUSED);
    await ready();
    press("Send reply");
    await waitFor(() => { expect(beside()).toBe("The letter did not go. The address would not take it: check it with them."); });
    expect(within(reply()).getByText("Reach them another way: 07700 900123.")).toBeDefined();
    expect(within(reply()).queryByRole("button", { name: /^Send/u })).toBeNull();
  });

  it("says that it is on its way, then that it has gone, without another press", async () => {
    answering(GOING);
    await ready();
    press("Send reply");
    const way = "The reply is on its way. This page says when it has gone.";
    await waitFor(() => { expect(statuses()).toContain(way); });
    expect(within(reply()).queryByText(/^Sent to/u)).toBeNull();
    expect(within(reply()).queryByRole("textbox")).toBeNull();
    expect(unsavedWordsNamed("user-elaine")).toEqual([]);
    const [sent] = lettersSent();
    if (sent === undefined) throw new Error("no letter was sent");
    api.keep(sent, SENT);
    online();
    await within(reply()).findByText(/^Sent to fiona@example\.test at 15:00/u);
    expect(statuses()).not.toContain(way);
    // The desk takes the first reply it made.
    await waitFor(() => { expect(under("First reply").textContent).toContain("By email"); });
    expect(mocks.sendEnquiryReply).toHaveBeenCalledTimes(1);
  });

  it("leaves the keyboard with whoever has gone on in the panel, when it has gone", async () => {
    const answer = deferred<SentEnquiryReply>();
    mocks.sendEnquiryReply.mockReturnValue(answer.promise);
    await ready();
    press("Send reply");
    const next = within(under("Next step")).getByRole("button", { name: "Start review" });
    act(() => { next.focus(); });
    const [sent] = lettersSent();
    if (sent === undefined) throw new Error("no letter was sent");
    await answer.answer(api.keep(sent, SENT));
    expect(within(reply()).getByText(/^Sent to fiona@example\.test/u)).toBeDefined();
    expect(document.activeElement).toBe(next);
  });

  it("says when nobody can tell, and lets only another letter go", async () => {
    answering(UNKNOWN);
    await ready();
    press("Send reply");
    await waitFor(() => {
      expect(beside()).toBe("Nobody can tell whether the letter went, and sending it again could make two. Ask them whether they have it.");
    });
    expect(within(reply()).queryByRole("button", { name: /^Send/u })).toBeNull();
    expect(within(reply()).getByText("Change the letter to send another.")).toBeDefined();
    write("Dear Fiona,\n\nDid my letter reach you?");
    press("Send reply");
    await waitFor(() => { expect(lettersSent()).toHaveLength(2); });
    const [first, second] = lettersSent();
    expect(second?.clientKey).not.toBe(first?.clientKey);
  });

  it("finds the letter whose answer was lost among the replies, and asks for nothing more", async () => {
    mocks.sendEnquiryReply.mockImplementationOnce((_id, sent) => { api.keep(sent, SENT); return Promise.reject(NO_ANSWER); });
    await ready();
    press("Send reply");
    await within(reply()).findByText(/^Sent to fiona@example\.test/u);
    expect(mocks.sendEnquiryReply).toHaveBeenCalledTimes(1);
    expect(unsavedWordsNamed("user-elaine")).toEqual([]);
  });

  it("keeps a letter that nobody can tell of, and presses again with the same one", async () => {
    mocks.sendEnquiryReply.mockRejectedValueOnce(NO_ANSWER);
    await ready();
    press("Send reply");
    await waitFor(() => { expect(beside()).toMatch(/^No answer came, so nobody can tell yet whether the letter went\./u); });
    expect(letter()).toBe(LETTER);
    press("Send it again");
    await within(reply()).findByText(/^Sent to fiona@example\.test/u);
    const [first, second] = lettersSent();
    expect(second).toEqual(first);
  });

  it("says of a second press that no answer came, though the first was answered, until what they have been sent is read again", async () => {
    answering({ ...UNKNOWN, canSendAgain: true });
    await ready();
    press("Send reply");
    const didNotSay = "Nobody can tell whether the letter went: the email service did not say. Send it again: it is the same letter, and they get it once.";
    await waitFor(() => { expect(beside()).toBe(didNotSay); });
    mocks.sendEnquiryReply.mockRejectedValueOnce(NO_ANSWER);
    let unread = 0;
    mocks.getEnquiryReplies.mockImplementationOnce(() => { unread += 1; return Promise.reject(NO_ANSWER); });
    press("Send it again");
    await waitFor(() => { expect(beside()).toMatch(/^No answer came, so nobody can tell yet whether the letter went\./u); });
    // The read that follows the press finds no line either; only then is the connection back.
    await waitFor(() => { expect(unread).toBe(1); });
    online();
    await waitFor(() => { expect(beside()).toBe(didNotSay); });
    press("Send it again");
    await within(reply()).findByText(/^Sent to fiona@example\.test/u);
    const [first, second, third] = lettersSent();
    expect([second, third]).toEqual([first, first]);
  });

  it("says who answered in the meantime, and when, and then lets it go knowing that", async () => {
    await ready();
    write("Dear Fiona,\n\nCome and see us.");
    api.replies = [{
      id: ISLAS_LETTER, enquiryId: FIONA, sentBy: { id: "user-isla", name: "Isla Munro" }, to: "fiona@example.test", subject: "Your wedding",
      body: "Dear Fiona,", writtenAt: "2026-09-24T13:40:00.000Z", email: { ...SENT, sentAt: "2026-09-24T13:40:00.000Z" },
    }];
    api.answered("user-isla", "email", "2026-09-24T13:40:00.000Z");
    mocks.sendEnquiryReply.mockRejectedValueOnce(await clientFailure(jsonAnswer({
      error: "They have been sent a reply since.", code: "ENQUIRY_ANSWERED_SINCE", seen: api.seen(),
      since: { what: "replied", at: "2026-09-24T13:40:00.000Z", byName: "Isla Munro", channel: "email" }, mayHaveGone: false,
    }, 409)));
    press("Send reply");
    await waitFor(() => { expect(beside()).toBe("Isla Munro sent them a letter at 14:40, so yours has not gone. What was sent is in the timeline."); });
    expect(await within(under("Timeline")).findByText("By Isla Munro, to fiona@example.test.")).toBeDefined();
    await waitFor(() => { expect(under("First reply").textContent).toContain("By email"); });
    expect(letter()).toBe("Dear Fiona,\n\nCome and see us.");
    press("Send it all the same");
    await within(reply()).findByText(/^Sent to fiona@example\.test/u);
    expect(lettersSent().at(-1)?.seen.replyIds).toEqual([ISLAS_LETTER]);
  });

  it.each([
    ["the venue has sent too many", new ApiError(429, "Your venue has sent 200 replies in the last hour, so this one has not gone.", "TOO_MANY_REPLIES"),
      "Your venue has sent 200 replies in the last hour, so this one has not gone."],
    ["too much was asked", new ApiError(429, "Too many requests", "RATE_LIMITED"),
      "Too much was asked of Venviewer in a short time, so the letter has not gone. Wait a minute, then press Send."],
    ["the sign-in has expired", new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"),
      "Your sign-in has expired, so the letter has not gone. Sign in again in another tab, then press Send: the letter stays here."],
    ["they may not", new ApiError(403, "Forbidden", "FORBIDDEN"), "Your account may not write to this venue’s clients, so the letter has not gone."],
    ["the enquiry has gone", new ApiError(404, "Enquiry not found.", "NOT_FOUND"), "Enquiry not found."],
  ])("says why nothing was sent when %s, and the letter stays", async (_case, refusal, says) => {
    mocks.sendEnquiryReply.mockRejectedValueOnce(refusal);
    await ready();
    press("Send reply");
    await waitFor(() => { expect(beside()).toBe(says); });
    expect(letter()).toBe(LETTER);
    expect(within(reply()).getByRole("button", { name: "Send reply" })).toBeDefined();
    expect(unsavedWordsNamed("user-elaine")).toEqual([]);
  });

  it("is told by a notice to whoever has gone on to the next enquiry", async () => {
    const goOn = async (): Promise<Deferred<SentEnquiryReply>> => {
      const answer = deferred<SentEnquiryReply>();
      mocks.sendEnquiryReply.mockReturnValueOnce(answer.promise);
      press(within(reply()).queryByRole("button", { name: "Send it again" }) === null ? "Send reply" : "Send it again");
      await waitFor(() => { expect(lettersSent().length).toBeGreaterThan(0); });
      await open("Hamish Orr");
      expect(notSentNamed()).toEqual([]);
      return answer;
    };
    await ready();
    const first = await goOn();
    const [sent] = lettersSent();
    if (sent === undefined) throw new Error("no letter was sent");
    await first.answer(api.keep(sent, REFUSED));
    expect(mocks.addToast.mock.calls).toEqual([[
      "The reply to Fiona Baird did not go. The address would not take it: check it with them. It is kept with their enquiry.",
      "error", { person: "user-elaine", stay: true },
    ]]);
    expect(notSentNamed()).toEqual(["Fiona Baird"]);

    // Put right with them, and pressed again: this time it goes.
    mocks.addToast.mockClear();
    api.replies = api.replies.map((one) => ({ ...one, email: NOT_SENT }));
    await open();
    await waitFor(() => { expect(within(reply()).getByRole("button", { name: "Send it again" })).toBeDefined(); });
    const second = await goOn();
    await second.answer(api.keep(sent, SENT));
    expect(mocks.addToast.mock.calls).toEqual([["The reply to Fiona Baird has gone.", "success", { person: "user-elaine" }]]);
    expect(notSentNamed()).toEqual([]);
  });

  it("is told by a notice when it was on its way as they went on, and failed after that", async () => {
    answering(GOING);
    await ready();
    const pass = holdTime();
    press("Send reply");
    await pass(100);
    expect(statuses()).toContain("The reply is on its way. This page says when it has gone.");
    fireEvent.click(screen.getByRole("button", { name: /^Hamish Orr,/u }));
    await pass(9_000);
    expect(mocks.addToast).not.toHaveBeenCalled();
    api.replies = api.replies.map((one) => ({ ...one, email: NOT_SENT }));
    await pass(2_000);
    expect(mocks.addToast.mock.calls).toEqual([[
      "The reply to Fiona Baird did not go. The email service takes no more for now: try again in a little while. It is kept with their enquiry.",
      "error", { person: "user-elaine", stay: true },
    ]]);
    // The same letter waits under their name, to be sent again.
    fireEvent.click(screen.getByRole("button", { name: /^Fiona Baird,/u }));
    await pass(1_000);
    expect(within(reply()).getByRole("button", { name: "Send it again" })).toBeDefined();
    await pass(120_000);
    expect(mocks.addToast).toHaveBeenCalledTimes(1);
  });

  it("is said where they are when it fails while its enquiry is open, and by no notice besides", async () => {
    answering(GOING);
    await ready();
    const pass = holdTime();
    press("Send reply");
    await pass(100);
    api.replies = api.replies.map((one) => ({ ...one, email: NOT_SENT }));
    // Read again after ten seconds, asked for once React has taken its turn.
    await pass(10_100);
    await pass(100);
    expect(beside()).toBe("The letter did not go. The email service takes no more for now: try again in a little while.");
    fireEvent.click(screen.getByRole("button", { name: /^Hamish Orr,/u }));
    await pass(120_000);
    expect(mocks.addToast).not.toHaveBeenCalled();
  });
});

describe("the Diary, when it has moved on since the letter was written", () => {
  const LATER = NOW + 3 * MINUTE;

  it("is read once more: the letter nobody touched is written again, and a press meant for the old one does nothing", async () => {
    await ready();
    vi.setSystemTime(LATER);
    const read = deferred<CalendarResponse>();
    mocks.getCalendar.mockReturnValue(read.promise);
    press("Send reply");
    expect(within(reply()).getByRole("button", { name: "Reading the Diary once more…" }).getAttribute("aria-busy")).toBe("true");
    const panels = deferred<CalendarResponse>();
    mocks.getCalendar.mockReturnValue(panels.promise);
    await read.answer(theDay([BOOKED]));
    await waitFor(() => {
      expect(beside()).toBe("The Grand Hall was free when this letter was written and is booked now. The letter is written again, and nothing has been sent.");
    });
    // The panel's own answer is older than that: it is not said beside the letter until it is read again.
    expect(factsBeside()).not.toContain("In the Diary");
    await panels.answer(theDay([BOOKED]));
    await waitFor(() => { expect(factsBeside()).toMatch(/In the Diary: (?!Free)/u); });
    expect(beside()).toContain("nothing has been sent.");
    expect(letter()).toContain("As I write, the Grand Hall already has a booking that day. The Saloon is free that day. I have not held it for you: tell me if you would like me to.\n\n");
    press("Send reply");
    expect(mocks.sendEnquiryReply).not.toHaveBeenCalled();
    vi.setSystemTime(LATER + 2_000);
    press("Send reply");
    await waitFor(() => { expect(mocks.sendEnquiryReply).toHaveBeenCalledTimes(1); });
    expect(lettersSent()[0]?.body).toContain("already has a booking");
  });

  it("is read once more for a letter that names no room, where the one they chose is no longer on the venue's list", async () => {
    api.enquiry = enquiry({ spaceId: "00000000-0000-4000-8000-0000000000ff" });
    desk();
    await open();
    await waitFor(() => { expect(letter()).toContain("As I write, the Grand Hall and the Saloon are free that day. I have not held one for you"); });
    vi.setSystemTime(LATER);
    mocks.getCalendar.mockResolvedValue(theDay([BOOKED]));
    press("Send reply");
    await waitFor(() => {
      expect(beside()).toBe("The Grand Hall was free when this letter was written and is booked now. The letter is written again, and nothing has been sent.");
    });
    expect(letter()).toContain("As I write, the Saloon is free that day. I have not held one for you");
    expect(mocks.sendEnquiryReply).not.toHaveBeenCalled();
  });

  it("says that a room is held for them once one is, to somebody who had asked for none", async () => {
    api.enquiry = enquiry({ roomChosen: false });
    desk();
    await open();
    await waitFor(() => { expect(letter()).toContain("As I write, the Grand Hall and the Saloon are free that day. I have not held one for you"); });
    mocks.getCalendar.mockResolvedValue(theDay([HELD]));
    mocks.listEnquiryBookings.mockResolvedValue([THEIRS]);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => {
      expect(beside()).toBe("The Saloon was free when this letter was written and is held for this enquiry now. The letter is written again.");
    });
    expect(letter()).toContain([
      "As I write, the Saloon is held for you that day.", "Would you like to come and see the Saloon? If so, tell me a day that would suit you.",
    ].join("\n\n"));
    expect(letter()).not.toContain("not held");
    expect(reply().querySelector(".enq-letter__facts")?.textContent).toContain("1st option for this enquiry: Saloon");
  });

  it("stops a person's own words, changes none of them, and lets them go on the next press", async () => {
    await ready();
    write(`${LETTER}\n\nP.S. Bring your piper.`);
    vi.setSystemTime(LATER);
    mocks.getCalendar.mockResolvedValue(theDay([BOOKED]));
    press("Send reply");
    await waitFor(() => {
      expect(beside()).toBe("The Grand Hall was free when this letter was written and is booked now. Your letter has not gone: change it if it needs it, then press Send.");
    });
    expect(letter()).toBe(`${LETTER}\n\nP.S. Bring your piper.`);
    expect(mocks.sendEnquiryReply).not.toHaveBeenCalled();
    press("Send reply");
    await within(reply()).findByText(/^Sent to fiona@example\.test/u);
  });

  it("holds the letter up once when it cannot be read, and says so", async () => {
    await ready();
    vi.setSystemTime(LATER);
    mocks.getCalendar.mockRejectedValue(NO_ANSWER);
    press("Send reply");
    await waitFor(() => { expect(beside()).toMatch(/^The Diary could not be read just now, so nobody has checked/u); });
    expect(mocks.sendEnquiryReply).not.toHaveBeenCalled();
    press("Send reply");
    await within(reply()).findByText(/^Sent to fiona@example\.test/u);
    expect(lettersSent()[0]?.body).toBe(LETTER);
  });

  it.each([
    ["has changed", () => mocks.getCalendar.mockResolvedValue(theDay([BOOKED])),
      /^The Grand Hall was free when this letter was written and is booked now\. Nothing went this time, and nobody can tell yet whether the letter went before:/u],
    ["cannot be read", () => mocks.getCalendar.mockRejectedValue(NO_ANSWER),
      /^The Diary could not be read just now, .* Nothing went this time, and nobody can tell yet whether the letter went before:/u],
  ])("never says that a letter has not gone when an earlier press of it may have, where the Diary %s", async (_case, diary, says) => {
    mocks.sendEnquiryReply.mockRejectedValueOnce(NO_ANSWER);
    await ready();
    press("Send reply");
    await waitFor(() => { expect(beside()).toMatch(/^No answer came/u); });
    vi.setSystemTime(LATER);
    diary();
    press("Send it again");
    await waitFor(() => { expect(beside()).toMatch(says); });
    expect(beside()).not.toContain("has not gone");
    // The same letter, under the same key: if it went, that is what they learn, and nothing more goes.
    press("Send it again");
    await within(reply()).findByText(/^Sent to fiona@example\.test/u);
    const [first, second] = lettersSent();
    expect(second).toEqual(first);
  });
});

describe("a room that events have timed phases in", () => {
  const [BAIRDS, GUILDS] = ["00000000-0000-4000-b000-000000000001", "00000000-0000-4000-b000-000000000002"];
  const hers = (rank: number): CalendarBookingEntry => ({ ...HELD, id: "00000000-0000-4000-9000-000000000011", spaceId: HALL, rank, eventId: BAIRDS });
  const herBooking = (rank: number): Booking => ({ ...THEIRS, id: hers(rank).id, spaceId: HALL, rank, eventId: BAIRDS });
  /** The Guild supper, for the evening of that day. */
  const guild = (rank: number): CalendarBookingEntry => ({
    ...HELD, id: "00000000-0000-4000-9000-000000000012", spaceId: HALL, title: "Guild supper", eventType: "dinner", rank, startsAt: "2027-05-14T17:00:00.000Z", eventId: GUILDS,
  });
  const setUp: CalendarPhaseEntry = {
    entryType: "phase", id: "00000000-0000-4000-a000-000000000001", spaceId: HALL, eventId: GUILDS, eventName: "Guild supper", eventType: "dinner",
    name: "Set-up", startsAt: "2027-05-14T14:00:00.000Z", endsAt: "2027-05-14T17:00:00.000Z", sortOrder: 0,
  };
  const SEE_IT = "Would you like to come and see the Grand Hall? If so, tell me a day that would suit you.";
  const ANOTHER = "Would another of our rooms suit you, or would you rather look at another date?";
  const theirs = ["As I write, the Grand Hall is held for you that day.", SEE_IT];
  const taken = (how: string): readonly string[] =>
    [`As I write, the Grand Hall already has a booking that day${how}. The Saloon is free that day. I have not held it for you: tell me if you would like me to.`, ANOTHER];
  const behind = "1st option for this enquiry, behind In use for Guild supper (Set-up), 15:00–18:00";
  const behindSaid = "That day the Diary has the Grand Hall: In use for Guild supper (Set-up), 15:00–18:00. This enquiry is held behind it (1st option). The email does not mention it.";
  const HELD_1ST = "The Diary holds the Grand Hall for this enquiry: 1st option.";

  it.each([
    ["theirs by a 1st option, beside the plan of a 2nd option behind it", {
      entries: [hers(1), guild(2), { ...setUp, eventBooking: "hold" }], own: [herBooking(1)], says: theirs, fact: "1st option for this enquiry", approve: HELD_1ST }],
    ["theirs by a 1st option, beside the plan of an event that is not booked at all", {
      entries: [hers(1), { ...setUp, eventBooking: null }], own: [herBooking(1)], says: theirs, fact: "1st option for this enquiry", approve: HELD_1ST }],
    ["taken from their 1st option by a confirmed event's phase", {
      entries: [hers(1), { ...setUp, eventBooking: "ink" }], own: [herBooking(1)], says: taken(""), fact: behind, approve: behindSaid }],
    ["taken from it, too, by a phase whose event an older API does not tell of", {
      entries: [hers(1), guild(2), setUp], own: [herBooking(1)], says: taken(""), fact: behind, approve: behindSaid }],
    ["theirs beside a phase of their own event", {
      entries: [hers(1), { ...setUp, eventId: BAIRDS, eventName: "Baird wedding", startsAt: "2027-05-14T08:00:00.000Z", eventBooking: "hold" }], own: [herBooking(1)],
      says: theirs, fact: "1st option for this enquiry", approve: HELD_1ST }],
    ["somebody else's by an option before theirs, whose event has its plan in the room", {
      entries: [guild(1), hers(2), { ...setUp, eventBooking: "hold" }], own: [herBooking(2)], says: taken(", not confirmed yet"),
      fact: "2nd option for this enquiry", approve: "The Diary holds the Grand Hall for this enquiry: 2nd option." }],
  ] as const)("is %s: the letter, the line beside the button and Approve say the same", async (_room, { entries, own, says, fact, approve }) => {
    api.enquiry = enquiry({ state: "under_review" });
    mocks.getCalendar.mockResolvedValue(theDay([...entries]));
    mocks.listEnquiryBookings.mockResolvedValue([...own]);
    desk();
    await open();
    await waitFor(() => { expect(letter()).toContain("As I write,"); });
    expect(letter().split("\n\n").slice(2, -2)).toEqual(says);
    expect(factsBeside()).toBe(`Fri 14 May 2027 · 120 guests · Grand HallIn the Diary: ${fact}`);
    fireEvent.click(screen.getByRole("button", { name: "Approve…" }));
    expect(under("Next step").querySelector(".enq-confirm__diary")?.textContent).toBe(approve);
  });
});

describe("a letter that cannot be written yet, or at all", () => {
  it("says before any press why nothing can be sent from here, and offers the address", async () => {
    api.sending = { ...api.sending, refusal: { code: "NO_SENDER_OF_ITS_OWN", error: "This venue has no address of its own to send from yet." } };
    desk();
    await open();
    expect(await within(reply()).findByText("This venue has no address of its own to send from yet.")).toBeDefined();
    expect(within(reply()).getByRole("link", { name: "fiona@example.test" }).getAttribute("href")).toBe("mailto:fiona@example.test");
    expect(within(reply()).queryByRole("textbox")).toBeNull();
    expect(within(reply()).queryByRole("button")).toBeNull();
  });

  it("keeps the words of somebody who can no longer send them, with the reason where the button was", async () => {
    await ready();
    write("Dear Fiona,\n\nCome and see us.");
    fireEvent.click(screen.getByRole("button", { name: /^Hamish Orr,/u }));
    api.sending = { ...api.sending, to: null, refusal: { code: "NO_ADDRESS", error: "This enquiry has no email address, so a reply cannot be sent from here." } };
    await open();
    expect(await within(reply()).findByText("This enquiry has no email address, so a reply cannot be sent from here.")).toBeDefined();
    expect(letter()).toBe("Dear Fiona,\n\nCome and see us.");
    expect(within(reply()).queryByRole("button", { name: "Send reply" })).toBeNull();
  });

  it("waits for what they have been sent, and reads it again when asked", async () => {
    mocks.getEnquiryReplies.mockRejectedValueOnce(NO_ANSWER);
    desk();
    await open();
    expect(await within(reply()).findByText("What they have been sent could not be read, so nothing can be sent from here yet.")).toBeDefined();
    expect(within(reply()).getByRole("button", { name: "Send reply" }).getAttribute("aria-disabled")).toBe("true");
    press("Send reply");
    expect(mocks.sendEnquiryReply).not.toHaveBeenCalled();
    press("Try again");
    await waitFor(() => { expect(letter()).toBe(LETTER); });
    expect(document.activeElement).toBe(within(reply()).getByRole("heading", { name: "Reply" }));
  });

  it("waits a little for a slow Diary, then no longer than the person likes, and says nothing of the day", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(NOW);
    const pass = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
    mocks.getCalendar.mockReturnValue(new Promise(() => undefined));
    desk();
    await pass(500);
    fireEvent.click(screen.getByRole("button", { name: /^Fiona Baird,/u }));
    await pass(1_000);
    expect(within(reply()).getByText("Reading the Diary for this letter…")).toBeDefined();
    expect(within(reply()).queryByRole("button", { name: "Write it without the Diary" })).toBeNull();
    await pass(4_000);
    press("Write it without the Diary");
    expect(letter()).toContain("for 120 guests in the Grand Hall.");
    expect(letter()).not.toContain("As I write");
  });

  it("is left to the person when the venue's name cannot be read", async () => {
    mocks.getVenue.mockRejectedValue(NO_ANSWER);
    desk();
    await open();
    expect(await within(reply()).findByText("The venue’s name could not be read, so no letter is written here. Write your own.")).toBeDefined();
    expect(letter()).toBe("");
  });

  it("is not offered to somebody answered already, who can be written to again", async () => {
    api.answered("user-isla", "phone", "2026-09-24T10:00:00.000Z");
    desk();
    await open();
    expect(within(reply()).queryByRole("textbox")).toBeNull();
    await waitFor(() => { expect(mocks.getEnquiryReplies).toHaveBeenCalled(); });
    press("Write another reply");
    await waitFor(() => { expect(document.activeElement).toBe(field("Letter")); });
    expect(letter()).toBe("");
    expect(field("Subject").value).toBe("Your enquiry to Trades Hall Glasgow, Friday 14 May 2027");
    expect(within(reply()).getByText("Emails this letter to fiona@example.test.")).toBeDefined();
  });

  it("is not offered from a list that had not heard of the reply they have had, and the desk reads the enquiry again", async () => {
    listed = [enquiry(), HAMISHS];
    api.answered("user-isla", "phone", "2026-09-24T13:00:00.000Z");
    desk();
    await open();
    expect(await within(reply()).findByRole("button", { name: "Write another reply" })).toBeDefined();
    await waitFor(() => { expect(under("First reply").textContent).toContain("By phone"); });
    expect(mocks.getEnquiry).toHaveBeenCalledTimes(1);
  });

  it("is no part of a request, nor of the page of somebody who does not answer for the venue", async () => {
    api.enquiry = enquiry({ eventType: "venue-access", message: "Venue access request from fiona@example.test." });
    desk();
    await open();
    expect(screen.queryByRole("region", { name: "Reply" })).toBeNull();
    cleanup();
    api.enquiry = enquiry();
    render(<MemoryRouter><EnquiriesView diaryVenueId="venue-1" /></MemoryRouter>);
    await open();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 400); }); });
    expect(screen.queryByRole("region", { name: "Reply" })).toBeNull();
    expect(mocks.getEnquiryReplies).not.toHaveBeenCalled();
  });
});

describe("the email that tells them of a decision", () => {
  const decision = (email: SentEmail | null, toldSince: DecisionEmail["toldSince"] = null): DecisionEmail => ({ enquiryId: FIONA, decision: "approved", email, toldSince });
  const rang = (by: { id: string; name: string } = ELAINE): NonNullable<DecisionEmail["toldSince"]> => ({ at: "2026-09-24T13:30:00.000Z", channel: "phone", by });
  const approved = (): Enquiry => enquiry({
    state: "approved", firstResponseAt: "2026-09-24T14:00:00.000Z", firstResponseBy: "user-elaine", firstResponseChannel: "decision",
  });
  /** Approves Fiona's enquiry, in review until now, from its panel. */
  async function approve(): Promise<Deferred<object>> {
    const decided = deferred<object>();
    mocks.transitionEnquiry.mockReturnValue(decided.promise);
    api.enquiry = enquiry({ state: "under_review" });
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Approve…" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Approve Fiona Baird’s enquiry?" })).getByRole("button", { name: "Approve and email" }));
    expect(mocks.transitionEnquiry).toHaveBeenCalledTimes(1);
    return decided;
  }

  it("is said under the decision when it did not go, and goes on one press", async () => {
    const decided = await approve();
    api.enquiry = enquiry({ state: "approved" });
    mocks.getDecisionEmail.mockResolvedValue(decision(NOT_SENT));
    await decided.answer({ ...api.enquiry, decisionEmail: NOT_SENT });
    await waitFor(() => { expect(statuses()).toContain("Approved, but the email telling them did not go."); });
    const next = under("Next step");
    expect(await within(next).findByText("The email telling them did not go. The email service takes no more for now: try again in a little while.")).toBeDefined();
    const again = deferred<object>();
    mocks.sendDecisionEmailAgain.mockReturnValue(again.promise);
    press("Send it again", next);
    fireEvent.click(within(next).getByRole("button", { name: "Sending it again…" }));
    expect(mocks.sendDecisionEmailAgain.mock.calls).toEqual([[FIONA]]);
    api.answered("user-elaine", "decision", "2026-09-24T14:00:00.000Z");
    await again.answer(decision(SENT));
    const went = within(next).getByText("The email telling them went at 15:00.");
    expect(document.activeElement).toBe(went);
    expect(within(next).queryByRole("button", { name: "Send it again" })).toBeNull();
    // It is their first reply now, and the desk says so without being read again.
    expect(await within(under("First reply")).findByText("With the decision email · Thu 24 Sep, 15:00 · by you")).toBeDefined();
  });

  it("says that they are booked where that is what the email says, and what else is sent again", async () => {
    api.enquiry = approved();
    mocks.getCalendar.mockRejectedValue(new Error("offline"));
    mocks.getDecisionEmail.mockResolvedValue({ ...decision(NOT_SENT), booked: true, bookedNow: true });
    mocks.sendDecisionEmailAgain.mockResolvedValue({ ...decision(SENT), booked: true, bookedNow: true });
    desk();
    await open();
    const next = under("Next step");
    expect(await within(next).findByText("The email telling them that they are booked did not go. The email service takes no more for now: try again in a little while.")).toBeDefined();
    // The Diary could not say of what: that they are booked is still said.
    expect(within(next).getByText("Approved, and booked.")).toBeDefined();
    press("Send it again", next);
    expect(await within(next).findByText("The email telling them that they are booked went at 15:00.")).toBeDefined();
  });

  it("says that they heard they are booked, where the approval was not all they were sent and nothing is confirmed now", async () => {
    api.enquiry = approved();
    mocks.getDecisionEmail.mockResolvedValue({ ...decision(SENT), booked: false, bookedNow: false, heardBooked: true });
    desk();
    await open();
    expect(await within(under("Next step")).findByText("The email telling them went at 15:00. They were also emailed that they are booked, and have no confirmed booking to come now.")).toBeDefined();
  });

  it("says nothing of what stands now, where the API cannot tell whose the booking at their event is", async () => {
    api.enquiry = approved();
    mocks.getDecisionEmail.mockResolvedValue({ ...decision(SENT), booked: true, bookedNow: undefined });
    desk();
    await open();
    expect(await within(under("Next step")).findByText("The email telling them that they are booked went at 15:00.")).toBeDefined();
  });

  it("says what has become of the booking since, and offers a letter in place of the email that is no longer so", async () => {
    api.enquiry = approved();
    mocks.getDecisionEmail.mockResolvedValue({ ...decision({ ...NOT_SENT, canSendAgain: false }), booked: true, bookedNow: false });
    desk();
    await open();
    const next = under("Next step");
    expect(await within(next).findByText("The email telling them that they are booked did not go. They have no confirmed booking to come now.")).toBeDefined();
    expect(within(next).queryByRole("button", { name: "Send it again" })).toBeNull();
    expect(within(next).getByRole("button", { name: "Write to them" })).toBeDefined();
    expect(within(next).queryByText(/and booked/u)).toBeNull();
  });

  it("keeps the keyboard's place while one sent again is on its way, and says when it has gone", async () => {
    api.enquiry = approved();
    mocks.getDecisionEmail.mockResolvedValueOnce(decision(NOT_SENT)).mockResolvedValue(decision(SENT));
    mocks.sendDecisionEmailAgain.mockResolvedValue(decision(GOING));
    desk();
    await open();
    const next = under("Next step");
    await within(next).findByRole("button", { name: "Send it again" });
    press("Send it again", next);
    await waitFor(() => { expect(statuses()).toContain("The email telling them is on its way…"); });
    expect(document.activeElement).not.toBe(document.body);
    expect(next.contains(document.activeElement)).toBe(true);
    online();
    await waitFor(() => { expect(statuses()).toContain("The email telling them went at 15:00."); });
    expect(next.contains(document.activeElement)).toBe(true);
  });

  it("opens a letter to them where the address would not take it", async () => {
    api.enquiry = approved();
    mocks.getDecisionEmail.mockResolvedValue(decision(REFUSED));
    desk();
    await open();
    const next = under("Next step");
    expect(await within(next).findByText("The email telling them did not go. The address would not take it: check it with them.")).toBeDefined();
    // The reply that decision was recorded as never reached them, and the desk says so beside it.
    expect(within(under("First reply")).getByText("That email did not go, so it never reached them.")).toBeDefined();
    press("Write to them", next);
    await waitFor(() => { expect(document.activeElement).toBe(field("Letter")); });
    expect(letter()).toBe("");
  });

  it("says when nobody can tell, when none was sent, and when that could not be read", async () => {
    api.enquiry = approved();
    mocks.getDecisionEmail.mockResolvedValue(decision(UNKNOWN));
    desk();
    await open();
    expect(await within(under("Next step")).findByText("Nobody can tell whether the email telling them went. Ask them whether they have it.")).toBeDefined();
    expect(within(under("First reply")).getByText("Nobody can tell whether that email went.")).toBeDefined();
    cleanup();

    api.enquiry = { ...approved(), email: null };
    mocks.getDecisionEmail.mockResolvedValue(decision(null));
    desk();
    await open();
    expect(await within(under("Next step")).findByText("No email was sent: they gave no address. Ring 07700 900123 to tell them.")).toBeDefined();
    expect(within(under("Next step")).queryByRole("button", { name: "Write to them" })).toBeNull();
    cleanup();

    api.enquiry = approved();
    mocks.getDecisionEmail.mockRejectedValueOnce(NO_ANSWER).mockResolvedValue(decision(SENT));
    desk();
    await open();
    expect(await within(under("Next step")).findByText("What became of the email telling them could not be read.")).toBeDefined();
    press("Try again", under("Next step"));
    await waitFor(() => { expect(document.activeElement).toBe(within(under("Next step")).getByText("The email telling them went at 15:00.")); });
  });

  it("is not decided with a note for the team once the enquiry has an address, and the note waits under its new label", async () => {
    api.enquiry = enquiry({ state: "under_review", email: null });
    api.sending = { ...api.sending, to: null, refusal: { code: "NO_ADDRESS", error: "This enquiry has no email address, so a reply cannot be sent from here." } };
    mocks.transitionEnquiry.mockRejectedValueOnce(await clientFailure(jsonAnswer({ error: "The enquiry changed after this screen read it, so nothing was done.", code: "ENQUIRY_STATUS_CHANGED" }, 409)));
    desk();
    await open();
    const next = under("Next step");
    fireEvent.click(within(next).getByRole("button", { name: "Decline…" }));
    fireEvent.change(within(next).getByRole("textbox", { name: "Note for the timeline (optional)" }), { target: { value: "They still owe us." } });
    api.enquiry = enquiry({ state: "under_review" });
    fireEvent.click(within(next).getByRole("button", { name: "Decline" }));
    expect(await within(next).findByText("This enquiry was changed after you opened it, so it was not declined. Read it again before you decide.")).toBeDefined();
    expect(mocks.transitionEnquiry.mock.calls).toEqual([[FIONA, "rejected", "They still owe us.", "under_review", "team"]]);
    fireEvent.click(within(next).getByRole("button", { name: "Decline…" }));
    expect(within(next).getByRole<HTMLTextAreaElement>("textbox", { name: /^Note to the client/u }).value).toBe("They still owe us.");
  });

  it("is told by a notice that stays to whoever has gone on, when it did not go", async () => {
    const decided = await approve();
    await open("Hamish Orr");
    await decided.answer({ ...enquiry({ state: "approved" }), decisionEmail: NOT_SENT });
    expect(mocks.addToast.mock.calls).toEqual([[
      "For Fiona Baird: Approved, but the email telling them did not go. Their enquiry says what to do.", "error", { person: "user-elaine", stay: true },
    ]]);
  });

  it("is told by a notice when it was on its way as they went on, and failed after that", async () => {
    const decided = await approve();
    const pass = holdTime();
    api.enquiry = enquiry({ state: "approved" });
    mocks.getDecisionEmail.mockResolvedValue(decision(GOING));
    await decided.answer({ ...api.enquiry, decisionEmail: GOING });
    await pass(500);
    expect(statuses()).toContain("Approved. The email telling them is on its way.");
    fireEvent.click(screen.getByRole("button", { name: /^Hamish Orr,/u }));
    mocks.getDecisionEmail.mockResolvedValue(decision(NOT_SENT));
    await pass(11_000);
    expect(mocks.addToast.mock.calls).toEqual([[
      "For Fiona Baird: Approved, but the email telling them did not go. Their enquiry says what to do.", "error", { person: "user-elaine", stay: true },
    ]]);
    await pass(120_000);
    expect(mocks.addToast).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["did not go", { known: decision(NOT_SENT), asked: 1, says: ["For Fiona Baird: Approved, but the email telling them did not go. Their enquiry says what to do."] }],
    ["went", { known: decision(SENT), asked: 1, says: [] }],
    ["is still on its way after all that time", { known: decision(GOING), asked: 10,
      says: ["Nobody can tell yet whether the email telling Fiona Baird of the decision went. Open their enquiry to see."] }],
  ] as const)("is asked after where the answer to the press was lost, and whoever has gone on is told once unless it went: it %s", async (_fate, { known, asked, says }) => {
    const decided = await approve();
    await open("Hamish Orr");
    const pass = holdTime();
    api.enquiry = enquiry({ state: "approved" });
    mocks.getDecisionEmail.mockResolvedValue(known);
    const before = mocks.getDecisionEmail.mock.calls.length;
    await decided.refuse(NO_ANSWER);
    await pass(300_000);
    expect(mocks.getDecisionEmail.mock.calls.length - before).toBe(asked);
    expect(mocks.addToast.mock.calls).toEqual(says.map((words) => [words, "error", { person: "user-elaine", stay: true }]));
  });

  it("is said by the panel, and by no notice, where the answer was lost and its enquiry is still open", async () => {
    const decided = await approve();
    const pass = holdTime();
    api.enquiry = enquiry({ state: "approved" });
    mocks.getDecisionEmail.mockResolvedValue(decision(NOT_SENT));
    await decided.refuse(NO_ANSWER);
    await pass(500);
    expect(statuses()).toContain("The answer was lost, but it is approved now.");
    expect(under("Next step").textContent).toContain("The email telling them did not go.");
    fireEvent.click(screen.getByRole("button", { name: /^Hamish Orr,/u }));
    await pass(300_000);
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it.each([
    { since: "somebody has told them another way", known: decision(NOT_SENT, rang({ id: "user-moira", name: "Moira Kerr" })) },
    { since: "it was decided anew", known: { ...decision(NOT_SENT), decision: "rejected" as const } },
  ])("is no news to whoever has gone on, once $since", async ({ known }) => {
    const decided = await approve();
    const pass = holdTime();
    api.enquiry = enquiry({ state: "approved" });
    mocks.getDecisionEmail.mockResolvedValue(decision(GOING));
    await decided.answer({ ...api.enquiry, decisionEmail: GOING });
    await pass(500);
    fireEvent.click(screen.getByRole("button", { name: /^Hamish Orr,/u }));
    mocks.getDecisionEmail.mockResolvedValue(known);
    const reads = mocks.getDecisionEmail.mock.calls.length;
    await pass(11_000);
    expect(mocks.getDecisionEmail.mock.calls.length).toBeGreaterThan(reads);
    await pass(120_000);
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it("can have been told by phone instead, which is recorded in one press and said there", async () => {
    api.enquiry = approved();
    mocks.getDecisionEmail.mockResolvedValue(decision(NOT_SENT));
    const recorded = deferred<object>();
    mocks.recordFirstResponse.mockReturnValue(recorded.promise);
    desk();
    await open();
    const next = under("Next step");
    await within(next).findByRole("button", { name: "I rang them" });
    const alarmsRead = mocks.getReplyAlarm.mock.calls.length;
    press("I rang them", next);
    fireEvent.click(within(next).getByRole("button", { name: "Recording your call…" }));
    expect(mocks.recordFirstResponse.mock.calls).toEqual([[FIONA, { channel: "phone" }]]);
    mocks.getDecisionEmail.mockResolvedValue(decision(NOT_SENT, rang()));
    await recorded.answer({ enquiryId: FIONA, changed: false, firstResponse: { at: "2026-09-24T14:00:00.000Z", byUserId: "user-elaine", channel: "decision", recordedAt: "2026-09-24T14:00:00.000Z" } });
    const why = "The email telling them did not go. The email service takes no more for now: try again in a little while.";
    const said = await within(next).findByText(`${why} You rang them at 14:30.`);
    expect(document.activeElement).toBe(said);
    expect(within(next).queryByRole("button", { name: "I rang them" })).toBeNull();
    // They can still have it in writing; and the alarm is read again.
    expect(within(next).getByRole("button", { name: "Send it again" })).toBeDefined();
    expect(said.closest(".enq-told")?.getAttribute("data-tone")).toBeNull();
    await waitFor(() => { expect(mocks.getReplyAlarm.mock.calls.length).toBeGreaterThan(alarmsRead); });
  });

  it("is untold again once the call is put right to before the decision, and can be told by phone after that", async () => {
    api.enquiry = enquiry({ state: "approved" });
    mocks.getDecisionEmail.mockResolvedValue(decision(NOT_SENT));
    const answered = (at: string, changed = true): object =>
      ({ enquiryId: FIONA, changed, firstResponse: { at, byUserId: "user-elaine", channel: "phone", recordedAt: "2026-09-24T14:00:00.000Z" } });
    mocks.recordFirstResponse.mockResolvedValueOnce(answered("2026-09-24T13:30:00.000Z"));
    desk();
    await open();
    const next = under("Next step");
    const why = "The email telling them did not go. The email service takes no more for now: try again in a little while.";
    await within(next).findByRole("button", { name: "I rang them" });
    mocks.getDecisionEmail.mockResolvedValue(decision(NOT_SENT, rang()));
    press("I rang them", next);
    expect(await within(next).findByText(`${why} You rang them at 14:30.`)).toBeDefined();

    mocks.getDecisionEmail.mockResolvedValue(decision(NOT_SENT));
    mocks.recordFirstResponse.mockResolvedValueOnce(answered("2026-09-23T14:00:00.000Z"));
    const first = under("First reply");
    press("Record an earlier reply", first);
    fireEvent.click(within(first).getByRole("radio", { name: "Phone call" }));
    fireEvent.change(within(first).getByLabelText("Day and time (venue time)"), { target: { value: "2026-09-23T15:00" } });
    press("Record reply", first);
    expect(await within(next).findByText(why)).toBeDefined();
    expect(first.textContent).toContain("Wed 23 Sep, 15:00");
    expect(within(next).getByRole("button", { name: "I rang them" })).toBeDefined();
  });

  it("does not say that a call is recorded, or not, when no answer came", async () => {
    api.enquiry = approved();
    mocks.getDecisionEmail.mockResolvedValue(decision(REFUSED));
    mocks.recordFirstResponse.mockRejectedValueOnce(NO_ANSWER).mockRejectedValueOnce(new ApiError(403, "Insufficient permissions", "FORBIDDEN"));
    desk();
    await open();
    const next = under("Next step");
    await within(next).findByRole("button", { name: "I rang them" });
    press("I rang them", next);
    await waitFor(() => { expect(within(next).getByRole("alert").textContent).toContain("your call may or may not be recorded"); });
    press("I rang them", next);
    await waitFor(() => { expect(within(next).getByRole("alert").textContent).toBe("Your call could not be recorded, and nothing was changed. Try again in a moment."); });
    // It had been recorded after all: what is read next says so.
    mocks.getDecisionEmail.mockResolvedValue(decision(REFUSED, rang({ id: "user-isla", name: "Isla Munro" })));
    online();
    await within(next).findByText(/ Isla Munro rang them at 14:30\.$/u);
    expect(within(next).queryByRole("button", { name: "I rang them" })).toBeNull();
  });

  it("is said to have reached them once a letter from here has gone", async () => {
    api.enquiry = approved();
    mocks.getDecisionEmail.mockResolvedValue(decision(REFUSED));
    desk();
    await open();
    const next = under("Next step");
    await within(next).findByRole("button", { name: "Write to them" });
    press("Write to them", next);
    await waitFor(() => { expect(document.activeElement).toBe(field("Letter")); });
    write("Dear Fiona, the Grand Hall is yours that day.");
    mocks.getDecisionEmail.mockResolvedValue(decision(REFUSED, { at: "2026-09-24T14:00:00.000Z", channel: "email", by: ELAINE }));
    press("Send reply");
    await within(next).findByText(/ You wrote to them at 15:00\.$/u);
  });
});
