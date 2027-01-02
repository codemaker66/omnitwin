import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CalendarResponse, EnquirySentenceReading, KnownCallers, LogCallRequest, LoggedCall } from "@omnitwin/types";
import type { Enquiry, EnquiryPage, EnquiryStageCounts } from "../../../api/enquiries.js";
import type { VenueDetail } from "../../../api/spaces.js";
import { ApiError } from "../../../api/client.js";
import { forgetAllDeskWords, keepWords, unsavedWordsNamed } from "../desk-words.js";
import { newCall, withSentence } from "../enquiries/call-draft.js";
import { EnquiriesView } from "../EnquiriesView.js";
import { READ_GIVE_UP_MS } from "../enquiries/use-settled-read.js";

// ---------------------------------------------------------------------------
// "Log a call" on the Enquiries desk: the note read back as fields, whom the
// caller is taken for, the one press that keeps it, and what is said when the
// reading, the lookup, the Diary or the press itself goes wrong.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: {
    addToast: vi.fn(),
    countEnquiryStages: vi.fn(),
    findKnownCallers: vi.fn(),
    getCalendar: vi.fn(),
    getEnquiry: vi.fn(),
    getEnquiryHistory: vi.fn(),
    getReplyAlarm: vi.fn(),
    getVenue: vi.fn(),
    listEnquiryPage: vi.fn(),
    logCall: vi.fn(),
    readCallSentence: vi.fn(),
    transitionEnquiry: vi.fn(),
  },
}));

vi.mock("../../../api/enquiries.js", async () => ({
  ...(await import("../../../test/replies-from-here.js")).noRepliesFromHere,
  COUNTED_ENQUIRY_STATES: ["submitted", "under_review", "approved", "rejected", "withdrawn"],
  countEnquiryStages: mocks.countEnquiryStages,
  getEnquiry: mocks.getEnquiry,
  getEnquiryHistory: mocks.getEnquiryHistory,
  getReplyAlarm: mocks.getReplyAlarm,
  listEnquiryPage: mocks.listEnquiryPage,
  transitionEnquiry: mocks.transitionEnquiry,
}));
vi.mock("../../../api/enquiry-intake.js", () => ({
  readCallSentence: mocks.readCallSentence, findKnownCallers: mocks.findKnownCallers, logCall: mocks.logCall,
}));
vi.mock("../../../api/diary.js", () => ({ getCalendar: mocks.getCalendar, listEnquiryBookings: vi.fn().mockResolvedValue([]) }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));
vi.mock("../../../api/crm.js", () => ({ createOpportunityFromEnquiry: vi.fn() }));
// The calls and notes on what is open are proven by themselves (dashboard/notes): here, only what they are of.
vi.mock("../notes/NotesOn.js", () => ({
  NotesOn: ({ venueId, thing }: { readonly venueId: string; readonly thing: { readonly kind: string; readonly id: string } }) =>
    <p data-testid="notes-on">{`${venueId} ${thing.kind} ${thing.id}`}</p>,
}));
vi.mock("../../../stores/toast-store.js", () => ({
  useToastStore: (selector: (state: { readonly addToast: typeof mocks.addToast }) => unknown): unknown => selector({ addToast: mocks.addToast }),
}));
vi.mock("../../../stores/auth-store.js", () => ({
  useAuthStore: (selector: (state: { readonly user: object }) => unknown): unknown => selector({
    user: { id: "user-elaine", name: "Elaine MacGregor", venueId: "venue-1", role: "sales", platformRole: "none" },
  }),
}));
vi.mock("../../ai/AIDraftPanel.js", () => ({ AIDraftPanel: () => <div>AI draft</div> }));
vi.mock("../../../hooks/use-ai-drafts-available.js", () => ({ useAIDraftsAvailable: () => false }));

const NOW = Date.parse("2026-12-23T10:00:00.000Z");
const NO_ANSWER = new ApiError(0, "Network error", "NETWORK_ERROR");
const HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const UNA = "00000000-0000-4000-8000-0000000000c1";
const RUARIDH = "00000000-0000-4000-8000-0000000000c2";
const MADE = "00000000-0000-4000-8000-0000000000e1";
const NOTE = "Sarah Jones, 07700 900123, wedding for 120 on 14 June 2027 in the Grand Hall, wants a piper";

function enquiry(id: string, name: string, overrides: Partial<Enquiry> = {}): Enquiry {
  return {
    id, venueId: "venue-1", spaceId: HALL, configurationId: null, userId: null, guestEmail: null, guestPhone: null, guestName: null,
    state: "submitted", name, email: `${id}@example.test`, preferredDate: null, eventType: null, estimatedGuests: null, message: null,
    createdAt: new Date(NOW - 3_600_000).toISOString(), updatedAt: "2026-12-20T00:00:00.000Z", ...overrides,
  };
}
const page = (rows: readonly Enquiry[]): EnquiryPage => ({ rows, total: rows.length, limit: 20, offset: 0, order: "created_desc" });
const COUNTS: EnquiryStageCounts = { all: 1, byState: { submitted: 1, under_review: 0, approved: 0, rejected: 0, withdrawn: 0 }, longestWaiting: null };
const space = (id: string, name: string): VenueDetail["spaces"][number] => ({
  id, venueId: "venue-1", name, slug: name.toLowerCase().replace(" ", "-"), widthM: "10", lengthM: "20", heightM: "7", floorPlanOutline: [],
});
const VENUE: VenueDetail = {
  id: "venue-1", name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null,
  spaces: [space(HALL, "Grand Hall"), space(SALOON, "Saloon")],
};
const READING: EnquirySentenceReading = {
  today: "2026-12-23", timeZone: "Europe/London",
  name: { value: "Sarah Jones", from: "Sarah Jones", confidence: "read", why: null },
  phone: { value: "07700900123", from: "07700 900123", confidence: "read", why: null },
  email: null,
  date: { value: "2027-06-14", from: "14 June 2027", confidence: "read", why: null },
  guests: { value: 120, from: "120", confidence: "guessed", why: "A number alone is taken for the guests." },
  occasion: { value: "wedding", from: "wedding", confidence: "read", why: null },
  room: { value: { spaceId: HALL, name: "Grand Hall" }, from: "Grand Hall", confidence: "read", why: null },
  dayNotRead: null,
  notUnderstood: ["wants a piper"],
};
const NOBODY: KnownCallers = { people: [], more: false };
const known = (...people: readonly (readonly [string, string])[]): KnownCallers => ({
  people: people.map(([contactId, name]) => ({ contactId, name, organisationName: null, email: null, phone: "07700 900123", matchedBy: ["phone"] })), more: false,
});
const LOGGED: LoggedCall = { enquiryId: MADE, person: { contactId: UNA, name: "Sarah Jones", isNew: true }, answered: true };
const CALENDAR: CalendarResponse = {
  venueId: "venue-1", range: { from: "2027-06-13T23:00:00.000Z", to: "2027-06-14T23:00:00.000Z" }, rooms: [
    { id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }, { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
  ], entries: [],
  conflicts: { conflicts: [], checks: {
    inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
    turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
  } },
};

interface Held<T> { readonly promise: Promise<T>; readonly answer: (value: T) => Promise<void>; readonly refuse: (error: Error) => Promise<void> }
function held<T>(): Held<T> {
  let settle: (value: T) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => { settle = resolve; fail = reject; });
  return {
    promise,
    answer: async (value) => { await act(async () => { settle(value); await Promise.resolve(); }); },
    refuse: async (error) => { await act(async () => { fail(error); await Promise.resolve(); }); },
  };
}

let wide = true;
beforeEach(() => {
  vi.clearAllMocks();
  wide = true;
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: wide && query === "(min-width: 1180px)", media: query, onchange: null,
    addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mocks.getEnquiryHistory.mockResolvedValue([]);
  mocks.getReplyAlarm.mockResolvedValue(null);
  mocks.countEnquiryStages.mockResolvedValue(COUNTS);
  mocks.getVenue.mockResolvedValue(VENUE);
  mocks.getCalendar.mockResolvedValue(CALENDAR);
  mocks.listEnquiryPage.mockResolvedValue(page([enquiry("enquiry-1", "Client One")]));
  mocks.readCallSentence.mockResolvedValue(READING);
  mocks.findKnownCallers.mockResolvedValue(NOBODY);
  mocks.logCall.mockResolvedValue(LOGGED);
  mocks.getEnquiry.mockResolvedValue(enquiry(MADE, "Sarah Jones", { email: null, guestPhone: "07700 900123" }));
});
afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const desk = (): ReturnType<typeof render> => render(<EnquiriesView replyVenueId="venue-1" diaryVenueId="venue-1" />);
const box = (): HTMLElement => screen.getByRole("region", { name: "Log a call" });
const note = (): HTMLTextAreaElement => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "What they said" });
const field = (name: string): HTMLInputElement => within(box()).getByLabelText<HTMLInputElement>(name);
const press = (name: string | RegExp): void => { fireEvent.click(screen.getByRole("button", { name })); };
const write = (words: string): void => { fireEvent.change(note(), { target: { value: words } }); };
async function start(): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: "Log a call" }));
}
/** The note typed, read, and the caller looked up. */
async function taken(words = NOTE): Promise<void> {
  await start();
  write(words);
  await waitFor(() => { expect(field("Name").value).toBe("Sarah Jones"); });
  await waitFor(() => { expect(mocks.findKnownCallers).toHaveBeenCalled(); });
  await screen.findByText("All 2 rooms free on Monday 14 June 2027.");
}
const sent = (nth = 0): { readonly call: LogCallRequest; readonly key: string } => {
  const [, call, key] = mocks.logCall.mock.calls[nth] as [string, LogCallRequest, string];
  return { call, key };
};
const listed = (intro: RegExp): readonly string[] => {
  const line = screen.queryByText(intro)?.parentElement ?? null;
  return line === null ? [] : within(line).getAllByRole("button").map((button) => button.textContent ?? "");
};
const notLogged = (): readonly string[] => listed(/^You have (a call|calls) not logged yet:$/u);
/** Kept too, and perhaps in the list already. */
const notFinished = (): readonly string[] => listed(/^You have not finished with (a call|these calls):$/u);
const REUSED = new ApiError(409, "already", "IDEMPOTENCY_KEY_REUSED", undefined, { error: "already", code: "IDEMPOTENCY_KEY_REUSED", enquiryId: MADE });
const SIGNED_OUT = new ApiError(401, "no", "UNAUTHORIZED");
const alert = (): string => within(box()).getAllByRole("alert").map((one) => one.textContent ?? "").join("");

describe("a call taken", () => {
  it("is one note, read back as fields, and one press; the enquiry it made opens", async () => {
    desk();
    await taken();
    expect(document.activeElement).toBe(note());
    expect([field("Phone").value, field("Date of the event").value, field("Guests").value, field("Occasion").value, field("Room").value])
      .toEqual(["07700 900123", "2027-06-14", "120", "wedding", HALL]);
    expect(within(box()).getByText("A number alone is taken for the guests.", { exact: false })).toBeTruthy();
    expect(within(box()).getByText("Not in a field: “wants a piper”. The whole note is kept with the enquiry.")).toBeTruthy();
    press("Log it");
    await screen.findByRole("region", { name: "Sarah Jones" });
    expect(sent().call).toEqual({
      sentence: NOTE, name: "Sarah Jones", phone: "07700 900123", email: null, date: "2027-06-14", guests: 120, occasion: "wedding", spaceId: HALL,
      spoke: true, contactId: null,
    });
    expect(sent().key).toMatch(/^[0-9a-f-]{36}$/u);
    expect(mocks.addToast).toHaveBeenCalledWith("Logged. Sarah Jones has a record now.", "success", { person: "user-elaine" });
    expect(screen.getAllByRole("button", { name: /^Sarah Jones,/u })).toHaveLength(1);
    expect(unsavedWordsNamed("user-elaine")).toEqual([]);
  });

  it("is offered only to the venue's own commercial team", async () => {
    render(<EnquiriesView diaryVenueId="venue-1" logCallAsked />);
    await screen.findByRole("button", { name: /^Client One,/u });
    expect(screen.queryByRole("button", { name: "Log a call" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Log a call" })).toBeNull();
  });

  it("keeps what the person put right when the note is read again, and offers the note's word for it", async () => {
    desk();
    await taken();
    fireEvent.change(field("Guests"), { target: { value: "140" } });
    write(`${NOTE}, vegetarian`);
    await waitFor(() => { expect(mocks.readCallSentence).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(screen.queryByText("Reading the note…")).toBeNull(); });
    expect(field("Guests").value).toBe("140");
    press("Use what the note says for guests: 120");
    expect(field("Guests").value).toBe("120");
    expect(document.activeElement).toBe(field("Guests"));
  });

  it("asks once for a note typed in one go, and drops the answer to an earlier one", async () => {
    const first = held<EnquirySentenceReading>();
    mocks.readCallSentence.mockReturnValueOnce(first.promise);
    desk();
    await start();
    for (const words of ["S", "Sa", "Sar"]) write(words);
    await waitFor(() => { expect(mocks.readCallSentence).toHaveBeenCalledTimes(1); });
    expect(mocks.readCallSentence.mock.calls[0]?.[1]).toBe("Sar");
    write(NOTE);
    await first.answer({ ...READING, name: { value: "Sar", from: "Sar", confidence: "read", why: null } });
    await waitFor(() => { expect(field("Name").value).toBe("Sarah Jones"); });
  });

  it("left as a message is sent as one nobody has answered", async () => {
    desk();
    await taken();
    fireEvent.click(within(box()).getByRole("radio", { name: /^No, they left a message/u }));
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalled(); });
    expect(sent().call.spoke).toBe(false);
  });
});

describe("who the caller is", () => {
  it("is the person whose name fits, shown chosen and sent as shown", async () => {
    mocks.findKnownCallers.mockResolvedValue(known([UNA, "Sarah Jones"], [RUARIDH, "Ruaridh Shaw"]));
    desk();
    await taken();
    const group = await within(box()).findByRole("group", { name: "Is the caller one of these?" });
    expect(within(group).getByRole<HTMLInputElement>("radio", { name: /^Sarah Jones/u }).checked).toBe(true);
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalled(); });
    expect(sent().call.contactId).toBe(UNA);
  });

  it("is somebody else at a shared number, unless the person says otherwise", async () => {
    mocks.findKnownCallers.mockResolvedValue(known([RUARIDH, "Reception"]));
    desk();
    await taken();
    const group = await within(box()).findByRole("group", { name: "Is this the caller?" });
    expect(within(group).getByRole<HTMLInputElement>("radio", { name: /^Somebody else/u }).checked).toBe(true);
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalledTimes(1); });
    expect(sent().call).toMatchObject({ contactId: null, newPerson: true });
  });

  it("is nobody when two could be the caller, and the box says what that means", async () => {
    mocks.findKnownCallers.mockResolvedValue(known([UNA, "Sarah Jones"], [RUARIDH, "S Jones"]));
    desk();
    await taken();
    await within(box()).findByText("Choose one if you can. If you choose nobody, the call is kept and joins no record.");
    expect(within(box()).getAllByRole<HTMLInputElement>("radio", { name: /Jones|Somebody/u }).some((radio) => radio.checked)).toBe(false);
  });

  it("can be logged all the same while the lookup has failed, and nobody is named for them", async () => {
    mocks.findKnownCallers.mockRejectedValue(NO_ANSWER);
    desk();
    await taken();
    await within(box()).findByText(/^Whether the venue knows them could not be looked up\./u);
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalledTimes(1); });
    expect(sent().call.contactId).toBeNull();
    expect("newPerson" in sent().call).toBe(false);
  });

  it("is asked again when the lookup fails", async () => {
    mocks.findKnownCallers.mockRejectedValueOnce(NO_ANSWER);
    desk();
    await taken();
    await within(box()).findByText(/^Whether the venue knows them could not be looked up\./u);
    press("Look again");
    await waitFor(() => { expect(mocks.findKnownCallers).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(within(box()).queryByText(/could not be looked up/u)).toBeNull(); });
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalled(); });
  });

  it("is not forgotten when the answer about an earlier number comes last", async () => {
    const earlier = held<KnownCallers>();
    mocks.findKnownCallers.mockReturnValueOnce(earlier.promise).mockResolvedValue(known([UNA, "Sarah Jones"]));
    desk();
    await taken();
    fireEvent.change(field("Phone"), { target: { value: "0141 496 0100" } });
    await within(box()).findByRole("group", { name: "Is this the caller?" });
    await earlier.answer(NOBODY);
    expect(within(box()).getByRole("group", { name: "Is this the caller?" })).toBeTruthy();
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalledTimes(1); });
    expect(sent().call.contactId).toBe(UNA);
  });

  it("whose record went a moment ago: nothing is logged, and they are looked up again", async () => {
    mocks.findKnownCallers.mockResolvedValueOnce(known([UNA, "Sarah Jones"])).mockResolvedValue(NOBODY);
    mocks.logCall.mockRejectedValueOnce(new ApiError(409, "merged", "PERSON_CHANGED"));
    desk();
    await taken();
    fireEvent.click(await within(box()).findByRole("radio", { name: /^Sarah Jones/u }));
    press("Log it");
    await waitFor(() => { expect(alert()).toContain("merged or removed a moment ago, so nothing was logged"); });
    await waitFor(() => { expect(screen.queryByRole("group", { name: "Is this the caller?" })).toBeNull(); });
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalledTimes(2); });
    expect(sent(1).call.contactId).toBeNull();
    expect(sent(1).key).toBe(sent(0).key);
  });

  it("whose record went a moment ago is let go, also when nobody can be looked up again", async () => {
    mocks.findKnownCallers.mockResolvedValueOnce(known([UNA, "Sarah Jones"], [RUARIDH, "Ruaridh Shaw"])).mockRejectedValue(NO_ANSWER);
    mocks.logCall.mockRejectedValueOnce(new ApiError(409, "merged", "PERSON_CHANGED"));
    desk();
    await taken();
    fireEvent.click(await within(box()).findByRole("radio", { name: /^Ruaridh Shaw/u }));
    press("Log it");
    await within(box()).findByText(/^Whether the venue knows them could not be looked up\./u);
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalledTimes(2); });
    expect([sent(0).call.contactId, sent(1).call.contactId]).toEqual([RUARIDH, null]);
  });

  it("says what becomes of the choice while the lookup has no answer, and lets it go with the number it was made for", async () => {
    mocks.findKnownCallers.mockResolvedValueOnce(known([UNA, "Sarah Jones"], [RUARIDH, "Ruaridh Shaw"])).mockRejectedValue(NO_ANSWER);
    desk();
    await taken();
    fireEvent.click(await within(box()).findByRole("radio", { name: /^Ruaridh Shaw/u }));
    press("Close, and keep what you wrote");
    press("Sarah Jones");
    await within(box()).findByText(/The call can still be logged: what you said of the caller stands\./u);
    expect(within(box()).getByText("It joins Ruaridh Shaw’s record. Nothing is sent to the caller.")).toBeTruthy();
    fireEvent.change(field("Phone"), { target: { value: "0141 496 0100" } });
    await within(box()).findByText(/The call can still be logged: Venviewer looks once more as it is kept, and then says whose record it joined\./u);
    expect(within(box()).getByText("Nothing is sent to the caller. Your team sees it in Venviewer.")).toBeTruthy();
  });
});

describe("a press before it can be kept", () => {
  it("names what is missing at the field, and sends nothing", async () => {
    mocks.readCallSentence.mockResolvedValue({ ...READING, phone: null });
    desk();
    await start();
    write(NOTE);
    await waitFor(() => { expect(field("Name").value).toBe("Sarah Jones"); });
    press("Log it");
    expect(document.activeElement).toBe(field("Phone"));
    expect(field("Phone").getAttribute("aria-invalid")).toBe("true");
    const said = field("Phone").getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(said)?.textContent).toContain("A phone number or an email is needed, so that somebody can answer them.");
    expect(mocks.logCall).not.toHaveBeenCalled();
  });

  it("waits for a note still being read, says so, and does not log by itself", async () => {
    const reading = held<EnquirySentenceReading>();
    mocks.readCallSentence.mockReturnValue(reading.promise);
    desk();
    await start();
    write(NOTE);
    press("Log it");
    expect(within(box()).getByText("One moment: your note is still being read. Check the fields, then press Log it.")).toBeTruthy();
    await waitFor(() => { expect(mocks.readCallSentence).toHaveBeenCalled(); });
    await reading.answer(READING);
    await waitFor(() => { expect(field("Name").value).toBe("Sarah Jones"); });
    await waitFor(() => { expect(within(box()).queryByText(/^One moment/u)).toBeNull(); });
    expect(mocks.logCall).not.toHaveBeenCalled();
  });

  it("goes by itself once they are looked up, when the venue knows nobody there", async () => {
    const lookup = held<KnownCallers>();
    mocks.findKnownCallers.mockReturnValue(lookup.promise);
    desk();
    await taken();
    press("Log it");
    const button = within(box()).getByRole("button", { name: "Looking them up…" });
    fireEvent.click(button);
    expect(mocks.logCall).not.toHaveBeenCalled();
    await lookup.answer(NOBODY);
    await screen.findByRole("region", { name: "Sarah Jones" });
    expect(mocks.logCall).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["somebody else", /^Somebody else/u, { contactId: null, newPerson: true }],
    ["the person chosen", /^Ruaridh Shaw/u, { contactId: RUARIDH }],
  ] as const)("goes for %s, as was said before, when the lookup has no answer this time", async (_, choice, sends) => {
    mocks.findKnownCallers.mockResolvedValueOnce(known([UNA, "Sarah Jones"], [RUARIDH, "Ruaridh Shaw"])).mockRejectedValue(NO_ANSWER);
    desk();
    await taken();
    fireEvent.click(await within(box()).findByRole("radio", { name: choice }));
    press("Close, and keep what you wrote");
    press("Sarah Jones");
    await within(box()).findByText(/^Whether the venue knows them could not be looked up\./u);
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalledTimes(1); });
    expect(sent().call).toMatchObject(sends);
  });

  it("goes by itself when the lookup fails", async () => {
    const lookup = held<KnownCallers>();
    mocks.findKnownCallers.mockReturnValue(lookup.promise);
    desk();
    await taken();
    press("Log it");
    await lookup.refuse(NO_ANSWER);
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalledTimes(1); });
  });

  it("stops for whoever the lookup finds, whom the person has not seen yet", async () => {
    const lookup = held<KnownCallers>();
    mocks.findKnownCallers.mockReturnValue(lookup.promise);
    desk();
    await taken();
    press("Log it");
    await lookup.answer(known([UNA, "Sarah Jones"]));
    await waitFor(() => { expect(alert()).toBe("The venue already knows somebody who can be reached there. Check who rang, then press Log it."); });
    await waitFor(() => { expect(document.activeElement).toBe(within(box()).getByRole("radio", { name: /^Sarah Jones/u })); });
    expect(mocks.logCall).not.toHaveBeenCalled();
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalledTimes(1); });
    expect(sent().call.contactId).toBe(UNA);
  });

  it("goes for the person chosen before, when a kept call is opened and logged at once", async () => {
    mocks.findKnownCallers.mockResolvedValue(known([UNA, "Sarah Jones"], [RUARIDH, "Ruaridh Shaw"]));
    desk();
    await taken();
    fireEvent.click(await within(box()).findByRole("radio", { name: /^Ruaridh Shaw/u }));
    press("Close, and keep what you wrote");
    press("Sarah Jones");
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalledTimes(1); });
    expect(sent().call.contactId).toBe(RUARIDH);
  });

  it("stops when somebody else was said of another number, for whoever holds the one written now", async () => {
    const lookup = held<KnownCallers>();
    mocks.findKnownCallers.mockResolvedValueOnce(known([UNA, "Sarah Jones"])).mockReturnValueOnce(lookup.promise);
    desk();
    await taken();
    fireEvent.click(await within(box()).findByRole("radio", { name: /^Somebody else/u }));
    fireEvent.change(field("Phone"), { target: { value: "0141 496 0100" } });
    press("Log it");
    await lookup.answer(known([RUARIDH, "Ruaridh Shaw"]));
    await waitFor(() => { expect(alert()).toBe("The venue already knows somebody who can be reached there. Check who rang, then press Log it."); });
    expect(within(box()).getByRole("radio", { name: /^Ruaridh Shaw/u })).toBeTruthy();
    expect(mocks.logCall).not.toHaveBeenCalled();
  });

  it("stops once for whoever holds the number written now, though they were already shown when it was pressed", async () => {
    mocks.findKnownCallers.mockResolvedValueOnce(known([UNA, "Sarah Jones"])).mockResolvedValueOnce(known([RUARIDH, "Ruaridh Shaw"]));
    desk();
    await taken();
    fireEvent.click(await within(box()).findByRole("radio", { name: /^Somebody else/u }));
    fireEvent.change(field("Phone"), { target: { value: "0141 496 0100" } });
    await within(box()).findByRole("radio", { name: /^Ruaridh Shaw/u });
    press("Log it");
    expect(alert()).toBe("The venue already knows somebody who can be reached there. Check who rang, then press Log it.");
    expect(document.activeElement).toBe(within(box()).getAllByRole("radio").find((choice) => choice instanceof HTMLInputElement && choice.checked));
    expect(mocks.logCall).not.toHaveBeenCalled();
    fireEvent.click(within(box()).getByRole("radio", { name: /^Ruaridh Shaw/u }));
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalledTimes(1); });
    expect(sent().call.contactId).toBe(RUARIDH);
  });

  it("is taken back by whatever is changed after it", async () => {
    const lookup = held<KnownCallers>();
    mocks.findKnownCallers.mockReturnValue(lookup.promise);
    desk();
    await taken();
    press("Log it");
    fireEvent.change(field("Guests"), { target: { value: "140" } });
    await lookup.answer(NOBODY);
    expect(within(box()).getByRole("button", { name: "Log it" })).toBeTruthy();
    expect(mocks.logCall).not.toHaveBeenCalled();
  });

  it("is taken once however often it is pressed", async () => {
    const answer = held<LoggedCall>();
    mocks.logCall.mockReturnValue(answer.promise);
    desk();
    await taken();
    press("Log it");
    const button = within(box()).getByRole("button", { name: "Logging the call…" });
    fireEvent.click(button);
    fireEvent.submit(button.closest("form") ?? button);
    expect(mocks.logCall).toHaveBeenCalledTimes(1);
    await answer.answer(LOGGED);
    await screen.findByRole("region", { name: "Sarah Jones" });
  });
});

describe("the day they ask for", () => {
  const taking = (spaceId: string): CalendarResponse => ({ ...CALENDAR, entries: [{
    entryType: "booking", id: "00000000-0000-4000-8000-0000000000f1", spaceId, kind: "ink", status: "active", state: "ink", title: "Fraser wedding",
    eventType: "wedding", startsAt: "2027-06-14T12:00:00.000Z", endsAt: "2027-06-14T22:00:00.000Z", rank: null, jointFlag: false, decisionAt: null,
    ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
  }] });
  const saidOfTheDate = (): string => document.getElementById(field("Date of the event").getAttribute("aria-describedby") ?? "")?.textContent ?? "";

  it("is answered at the date, and nothing more is shown of an empty day", async () => {
    desk();
    await taken();
    expect(saidOfTheDate()).toBe("All 2 rooms free on Monday 14 June 2027.");
    expect(screen.queryByRole("region", { name: "That day in the Diary" })).toBeNull();
  });

  it.each([
    [HALL, "Grand Hall is taken. 1 of 2 rooms free on Monday 14 June 2027."],
    [SALOON, "Grand Hall is free. 1 of 2 rooms free on Monday 14 June 2027."],
  ])("says of the room they want first whether it is free (%s taken)", async (spaceId, says) => {
    mocks.getCalendar.mockResolvedValue(taking(spaceId));
    desk();
    await start();
    write(NOTE);
    await screen.findByText(says);
    expect(within(screen.getByRole("region", { name: "That day in the Diary" })).getByText(/^Confirmed, Fraser wedding/u)).toBeTruthy();
  });

  it("is said to have passed when it has", async () => {
    desk();
    await taken();
    fireEvent.change(field("Date of the event"), { target: { value: "2026-12-22" } });
    expect(saidOfTheDate()).toContain("Tuesday 22 December 2026. That day has passed.");
  });
});

describe("when something goes wrong", () => {
  it("lets the person fill in the fields when the note cannot be read", async () => {
    mocks.readCallSentence.mockRejectedValueOnce(NO_ANSWER);
    desk();
    await start();
    write("Sarah about June");
    await within(box()).findByText(/^The note could not be read just now\./u);
    fireEvent.change(field("Phone"), { target: { value: "0141 496 0100" } });
    await waitFor(() => { expect(mocks.findKnownCallers).toHaveBeenCalled(); });
    await waitFor(() => { press("Log it"); expect(mocks.logCall).toHaveBeenCalledTimes(1); });
    expect(sent().call).toMatchObject({ sentence: "Sarah about June", phone: "0141 496 0100", name: null });
  });

  it("gives up on a reading that never answers", async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    mocks.readCallSentence.mockReturnValue(new Promise(() => undefined));
    desk();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    press("Log a call");
    write(NOTE);
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(within(box()).getByText("Reading the note…")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_GIVE_UP_MS); });
    expect(within(box()).getByText(/^The note could not be read just now\./u)).toBeTruthy();
  });

  it("says nobody can tell when no answer came, and the next press is the same call", async () => {
    mocks.logCall.mockRejectedValueOnce(NO_ANSWER);
    desk();
    await taken();
    press("Log it");
    await waitFor(() => { expect(alert()).toContain("nobody can tell yet whether the call was logged"); });
    expect(field("Name").value).toBe("Sarah Jones");
    press("Log it");
    await screen.findByRole("region", { name: "Sarah Jones" });
    expect(sent(1)).toEqual(sent(0));
  });

  it("opens the enquiry an earlier press made, when the call was changed since", async () => {
    mocks.logCall.mockRejectedValueOnce(NO_ANSWER).mockRejectedValueOnce(REUSED);
    desk();
    await taken();
    press("Log it");
    await waitFor(() => { expect(alert()).toContain("nobody can tell yet"); });
    fireEvent.change(field("Guests"), { target: { value: "140" } });
    press("Log it");
    await waitFor(() => { expect(alert()).toBe("This call is already in the list. What stands there differs from what is written here."); });
    press("Open that enquiry");
    await screen.findByRole("region", { name: "Sarah Jones" });
    expect(mocks.getEnquiry.mock.calls.at(-1)?.[0]).toBe(MADE);
  });

  it("keeps what was changed since as a call of its own, under a new key", async () => {
    mocks.logCall.mockRejectedValueOnce(REUSED);
    desk();
    await taken();
    press("Log it");
    await screen.findByRole("button", { name: "Keep this as another call" });
    press("Keep this as another call");
    expect(note().value).toBe(NOTE);
    expect(notLogged()).toEqual([]);
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalledTimes(2); });
    expect(sent(1).key).not.toBe(sent(0).key);
    expect(sent(1).call).toEqual(sent(0).call);
  });

  it.each([
    [401, "UNAUTHORIZED", "Your sign-in has expired, so nothing was logged."],
    [403, "FORBIDDEN", "Your account may not log calls for this venue, so nothing was logged."],
    [409, "VENUE_HAS_NO_ROOM", "the venue has no room in use yet"],
    [400, "SPACE_VENUE_MISMATCH", "That room is no longer in use, so nothing was logged."],
    [400, "VALIDATION_ERROR", "Venviewer could not take the call as it is, so nothing was logged."],
  ])("says what a refusal means (%i %s), and keeps every word", async (status, code, says) => {
    mocks.logCall.mockRejectedValueOnce(new ApiError(status, "no", code));
    desk();
    await taken();
    press("Log it");
    await waitFor(() => { expect(alert()).toContain(says); });
    expect(note().value).toBe(NOTE);
    expect(within(box()).getByRole("button", { name: "Log it" })).toBeTruthy();
  });

  it("remembers that no answer came: closed and opened again, it says so, and is still the same call", async () => {
    mocks.logCall.mockRejectedValueOnce(NO_ANSWER);
    desk();
    await taken();
    press("Log it");
    await waitFor(() => { expect(alert()).toContain("nobody can tell yet"); });
    fireEvent.keyDown(note(), { key: "Escape" });
    expect([notFinished(), notLogged()]).toEqual([["Sarah Jones"], []]);
    press("Sarah Jones");
    expect(alert()).toContain("No answer came, so nobody can tell yet whether the call was logged.");
    await screen.findByText("All 2 rooms free on Monday 14 June 2027.");
    press("Log it");
    await screen.findByRole("region", { name: "Sarah Jones" });
    expect(sent(1)).toEqual(sent(0));
  });

  it("never says that nothing was logged while an earlier press may have been", async () => {
    mocks.logCall.mockRejectedValueOnce(NO_ANSWER).mockRejectedValueOnce(SIGNED_OUT)
      .mockRejectedValueOnce(new ApiError(400, "no", "SPACE_VENUE_MISMATCH"));
    desk();
    await taken();
    press("Log it");
    await waitFor(() => { expect(alert()).toContain("No answer came"); });
    press("Log it");
    await waitFor(() => { expect(alert()).toContain("Your sign-in has expired, so nobody can tell yet whether the call was logged."); });
    expect(alert()).not.toContain("nothing was logged");
    // Venviewer looks for the earlier press before it looks at the room: there was none.
    press("Log it");
    await waitFor(() => { expect(alert()).toContain("That room is no longer in use, so nothing was logged."); });
    fireEvent.keyDown(note(), { key: "Escape" });
    expect([notFinished(), notLogged()]).toEqual([[], ["Sarah Jones"]]);
  });

  it.each([
    ["is kept", (press: Held<LoggedCall>) => press.answer(LOGGED)],
    ["gets no answer", (press: Held<LoggedCall>) => press.refuse(NO_ANSWER)],
  ] as const)("reads the list again when a call sent before the desk was left %s after it is come back to", async (_what, settle) => {
    const slow = held<LoggedCall>();
    mocks.logCall.mockReturnValueOnce(slow.promise);
    const first = desk();
    await taken();
    press("Log it");
    first.unmount();
    desk();
    await screen.findByText("Client One");
    const [lists, counts] = [mocks.listEnquiryPage.mock.calls.length, mocks.countEnquiryStages.mock.calls.length];
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(MADE, "Sarah Jones"), enquiry("enquiry-1", "Client One")]));
    await settle(slow);
    expect(await screen.findByText("Client One")).toBeTruthy();
    await waitFor(() => { expect(screen.getAllByText("Sarah Jones").length).toBeGreaterThan(0); });
    await waitFor(() => {
      expect([mocks.listEnquiryPage.mock.calls.length, mocks.countEnquiryStages.mock.calls.length]).toEqual([lists + 1, counts + 1]);
    });
  });

  it("still says that the call is in the list when it is come back to", async () => {
    mocks.logCall.mockRejectedValueOnce(REUSED);
    desk();
    await taken();
    press("Log it");
    await screen.findByRole("button", { name: "Open that enquiry" });
    fireEvent.keyDown(note(), { key: "Escape" });
    expect([notFinished(), notLogged()]).toEqual([["Sarah Jones"], []]);
    press("Sarah Jones");
    expect(alert()).toBe("This call is already in the list. What stands there differs from what is written here.");
    press("Open that enquiry");
    await screen.findByRole("region", { name: "Sarah Jones" });
    expect(mocks.getEnquiry.mock.calls.at(-1)?.[0]).toBe(MADE);
  });

  it("discarded after no answer came: says that it may be in the list, and what is written next is another call", async () => {
    mocks.logCall.mockRejectedValueOnce(NO_ANSWER);
    desk();
    await taken();
    press("Log it");
    await waitFor(() => { expect(alert()).toContain("nobody can tell yet"); });
    press("Discard");
    expect(within(box()).getByText("What you discarded may be in the list already: no answer came when it was logged.")).toBeTruthy();
    expect(within(box()).queryByText(/^No answer came/u)).toBeNull();
    write(NOTE);
    expect(within(box()).queryByText(/^What you discarded/u)).toBeNull();
    await waitFor(() => { expect(field("Name").value).toBe("Sarah Jones"); });
    await screen.findByText("All 2 rooms free on Monday 14 June 2027.");
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalledTimes(2); });
    expect(sent(1).key).not.toBe(sent(0).key);
  });

  it("says when the Diary could not be read for the day, and reads it again", async () => {
    mocks.getCalendar.mockRejectedValueOnce(NO_ANSWER);
    desk();
    await start();
    write(NOTE);
    await within(box()).findByText(/^The Diary could not be read for that day\./u);
    press("Read it again");
    await screen.findByText("All 2 rooms free on Monday 14 June 2027.");
  });
});

describe("leaving halfway", () => {
  it("keeps the call, names it above the list and at sign-out, and opens it as it was", async () => {
    desk();
    await taken();
    fireEvent.change(field("Guests"), { target: { value: "140" } });
    fireEvent.keyDown(note(), { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Log a call" })).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Log a call" })); });
    expect(notLogged()).toEqual(["Sarah Jones"]);
    expect(unsavedWordsNamed("user-elaine")).toEqual(["a phone call"]);
    press("Sarah Jones");
    expect([note().value, field("Guests").value]).toEqual([NOTE, "140"]);
    expect(notLogged()).toEqual([]);
    expect(mocks.readCallSentence).toHaveBeenCalledTimes(1);
  });

  it("forgets a box nothing was written in", async () => {
    desk();
    await start();
    press("Close");
    expect(notLogged()).toEqual([]);
    expect(unsavedWordsNamed("user-elaine")).toEqual([]);
  });

  it("for another call that comes in: both are kept, each its own", async () => {
    desk();
    await taken();
    press("Log a call");
    expect(note().value).toBe("");
    expect(notLogged()).toEqual(["Sarah Jones"]);
    press("Log a call");
    expect(notLogged()).toEqual(["Sarah Jones"]);
  });

  it("for an enquiry while the call is on its way: it is not brought back, and a notice says what became of it", async () => {
    const answer = held<LoggedCall>();
    mocks.logCall.mockReturnValue(answer.promise);
    desk();
    await taken();
    press("Log it");
    press(/^Client One,/u);
    await screen.findByRole("region", { name: "Client One" });
    await answer.answer(LOGGED);
    await waitFor(() => {
      expect(mocks.addToast).toHaveBeenCalledWith("The call from Sarah Jones is logged. Sarah Jones has a record now.", "success", { person: "user-elaine" });
    });
    expect(screen.getByRole("region", { name: "Client One" })).toBeTruthy();
    await screen.findByRole("button", { name: /^Sarah Jones,/u });
  });

  it("while the call is on its way and no answer comes: it waits above the list, and a notice says so", async () => {
    const answer = held<LoggedCall>();
    mocks.logCall.mockReturnValue(answer.promise);
    desk();
    await taken();
    press("Log it");
    press(/^Client One,/u);
    await answer.refuse(NO_ANSWER);
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledTimes(1); });
    expect(mocks.addToast.mock.calls[0]?.[0]).toContain("nobody can tell yet whether it was logged");
    expect(notFinished()).toEqual(["Sarah Jones"]);
  });

  it.each([
    ["it was refused", new ApiError(403, "no", "FORBIDDEN"), "The call from Sarah Jones was not logged. It is kept on the Enquiries desk."],
    ["it is in the list already", REUSED,
      "The call from Sarah Jones is already in the list. What stands there differs from what you wrote, which is kept on the Enquiries desk."],
  ])("while the call is on its way, and %s: a notice says which", async (_what, refusal, says) => {
    const answer = held<LoggedCall>();
    mocks.logCall.mockReturnValue(answer.promise);
    desk();
    await taken();
    press("Log it");
    press(/^Client One,/u);
    await answer.refuse(refusal);
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith(says, "error", { person: "user-elaine", stay: true }); });
  });

  it("throws words away only when asked, and can bring them back", async () => {
    desk();
    await taken();
    press("Discard");
    expect(note().value).toBe("");
    press("Undo discard");
    expect(note().value).toBe(NOTE);
    expect(field("Name").value).toBe("Sarah Jones");
  });
});

describe("the box once more", () => {
  it("keeps that they left a message when that is said before anything is written", async () => {
    desk();
    await start();
    fireEvent.click(within(box()).getByRole("radio", { name: /^No, they left a message/u }));
    write(NOTE);
    await waitFor(() => { expect(field("Name").value).toBe("Sarah Jones"); });
    await screen.findByText("All 2 rooms free on Monday 14 June 2027.");
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalledTimes(1); });
    expect(sent().call.spoke).toBe(false);
  });

  it("names a date left half typed, and sends nothing", async () => {
    desk();
    await taken();
    const date = field("Date of the event");
    fireEvent.change(date, { target: { value: "" } });
    // A half typed day is an empty box to the page, and only the browser can tell the two apart.
    Object.defineProperty(date, "validity", { configurable: true, value: { badInput: true } });
    fireEvent.blur(date);
    press("Log it");
    expect(within(box()).getByText("That date is not finished.")).toBeTruthy();
    expect(mocks.logCall).not.toHaveBeenCalled();
  });

  it("still says that the call is in the list when a later press gets no answer", async () => {
    mocks.logCall.mockRejectedValueOnce(REUSED).mockRejectedValueOnce(NO_ANSWER);
    desk();
    await taken();
    press("Log it");
    await screen.findByRole("button", { name: "Open that enquiry" });
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalledTimes(2); });
    await within(box()).findByRole("button", { name: "Log it" });
    expect(alert()).toBe("This call is already in the list. What stands there differs from what is written here.");
    expect(within(box()).getByRole("button", { name: "Open that enquiry" })).toBeTruthy();
  });

  it("says to wait when too much was asked, and that nothing was logged", async () => {
    mocks.logCall.mockRejectedValueOnce(new ApiError(429, "no", "RATE_LIMITED"));
    desk();
    await taken();
    press("Log it");
    await waitFor(() => {
      expect(alert()).toBe("Too much was asked of Venviewer in a short time, so nothing was logged. Wait a minute, then press Log it.");
    });
  });

  it("takes back what a press came to as soon as the call is changed", async () => {
    mocks.logCall.mockRejectedValueOnce(new ApiError(403, "no", "FORBIDDEN"));
    desk();
    await taken();
    press("Log it");
    await waitFor(() => { expect(alert()).toContain("Your account may not log calls for this venue"); });
    fireEvent.change(field("Guests"), { target: { value: "140" } });
    expect(alert()).toBe("");
  });

  it("asks no Diary but the one this person reads", async () => {
    render(<EnquiriesView replyVenueId="venue-1" diaryVenueId="venue-2" />);
    await start();
    write(NOTE);
    await within(box()).findByText("Monday 14 June 2027.");
    press("Log it");
    await screen.findByRole("region", { name: "Sarah Jones" });
    expect(mocks.getCalendar).not.toHaveBeenCalled();
  });

  it("says nothing of today having passed", async () => {
    desk();
    await start();
    fireEvent.change(field("Date of the event"), { target: { value: "2026-12-23" } });
    expect(await within(box()).findByText("All 2 rooms free on Wednesday 23 December 2026.")).toBeTruthy();
  });

  it("shows the room the note names though the venue's rooms could not be read, and says so", async () => {
    mocks.getVenue.mockRejectedValue(NO_ANSWER);
    desk();
    await taken();
    const room = within(box()).getByLabelText<HTMLSelectElement>("Room");
    await waitFor(() => { expect(room.selectedOptions[0]?.textContent).toBe("Grand Hall"); });
    expect(await within(box()).findByText("The venue’s rooms could not be read, so only one named in the note can be chosen.")).toBeTruthy();
  });

  it("says by what each of them is known, and that more hold it than are listed", async () => {
    mocks.findKnownCallers.mockResolvedValue({ more: true, people: [
      { contactId: UNA, name: "Sarah Jones", organisationName: "Baird Ltd", email: "sarah@example.test", phone: null, matchedBy: ["email"] },
      { contactId: RUARIDH, name: "Ruaridh Shaw", organisationName: null, email: "sarah@example.test", phone: "07700 900123", matchedBy: ["phone", "email"] },
    ] });
    desk();
    await taken();
    expect(await within(box()).findByRole("radio", { name: /^Sarah Jones\s*, Baird Ltd\s*Holds this email$/u })).toBeTruthy();
    expect(within(box()).getByRole("radio", { name: /^Ruaridh Shaw\s*Holds this number and this email$/u })).toBeTruthy();
    expect(within(box()).getByText("More people hold it than are listed here.")).toBeTruthy();
  });

  it("cannot be changed while it is on its way, and is not listed as one not logged", async () => {
    const answer = held<LoggedCall>();
    mocks.logCall.mockReturnValue(answer.promise);
    desk();
    await taken();
    press("Log it");
    expect(within(box()).getByRole<HTMLFieldSetElement>("group", { name: "The call" }).disabled).toBe(true);
    press(/^Client One,/u);
    await screen.findByRole("region", { name: "Client One" });
    expect([notLogged(), notFinished()]).toEqual([[], []]);
    await answer.answer(LOGGED);
  });

  it("stops only once: pressed again, it goes for whoever is shown chosen", async () => {
    mocks.findKnownCallers.mockResolvedValueOnce(known([UNA, "Sarah Jones"])).mockResolvedValueOnce(known([RUARIDH, "Ruaridh Shaw"]));
    desk();
    await taken();
    fireEvent.click(await within(box()).findByRole("radio", { name: /^Somebody else/u }));
    fireEvent.change(field("Phone"), { target: { value: "0141 496 0100" } });
    await within(box()).findByRole("radio", { name: /^Ruaridh Shaw/u });
    press("Log it");
    expect(mocks.logCall).not.toHaveBeenCalled();
    press("Log it");
    await waitFor(() => { expect(mocks.logCall).toHaveBeenCalledTimes(1); });
    expect(sent().call).toMatchObject({ contactId: null, newPerson: true });
  });

  it("is not offered at another venue's desk, and waits at its own", async () => {
    const own = desk();
    await taken();
    fireEvent.keyDown(note(), { key: "Escape" });
    own.unmount();
    const other = render(<EnquiriesView replyVenueId="venue-2" diaryVenueId="venue-2" />);
    await screen.findByRole("button", { name: /^Client One,/u });
    expect(notLogged()).toEqual([]);
    other.unmount();
    desk();
    await screen.findByRole("button", { name: /^Client One,/u });
    expect(notLogged()).toEqual(["Sarah Jones"]);
  });

  it("still brings back what was discarded when Log a call is pressed in the emptied box", async () => {
    desk();
    await taken();
    press("Discard");
    press("Log a call");
    press("Undo discard");
    expect(note().value).toBe(NOTE);
  });

  it("is not put into a list it does not belong in, and the stages are counted again", async () => {
    desk();
    await screen.findByRole("button", { name: /^Client One,/u });
    fireEvent.click(screen.getByRole("button", { name: /^Approved/u }));
    await screen.findByRole("button", { name: /^Client One,/u });
    const counted = mocks.countEnquiryStages.mock.calls.length;
    const made = held<Enquiry>();
    mocks.getEnquiry.mockReturnValue(made.promise);
    await taken();
    press("Log it");
    await waitFor(() => { expect(mocks.getEnquiry).toHaveBeenCalledTimes(1); });
    await made.answer(enquiry(MADE, "Sarah Jones"));
    await screen.findByRole("region", { name: "Sarah Jones" });
    expect(screen.queryByRole("button", { name: /^Sarah Jones,/u })).toBeNull();
    expect(mocks.countEnquiryStages.mock.calls.length).toBe(counted + 1);
  });

  it("is counted above the list, and stands in it once when an earlier press had made it", async () => {
    const counted = (): string => screen.getByTestId("enquiry-list-count").textContent ?? "";
    const first = desk();
    await taken();
    expect(counted()).toContain("Showing 1 enquiry");
    press("Log it");
    await screen.findByRole("region", { name: "Sarah Jones" });
    expect(counted()).toContain("Showing all 2 enquiries");
    first.unmount();
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(MADE, "Sarah Jones"), enquiry("enquiry-1", "Client One")]));
    desk();
    await taken();
    press("Log it");
    await screen.findByRole("region", { name: "Sarah Jones" });
    expect(screen.getAllByRole("button", { name: /^Sarah Jones,/u })).toHaveLength(1);
  });

  it("kept as another call, leaves nothing behind of the one in the list", async () => {
    mocks.logCall.mockRejectedValueOnce(REUSED);
    desk();
    await taken();
    press("Log it");
    await screen.findByRole("button", { name: "Keep this as another call" });
    press("Keep this as another call");
    expect([notLogged(), notFinished()]).toEqual([[], []]);
  });

  it("takes the place of the enquiry that was open, which does not come back behind it", async () => {
    desk();
    fireEvent.click(await screen.findByRole("button", { name: /^Client One,/u }));
    await screen.findByRole("region", { name: "Client One" });
    press("Log a call");
    press("Close");
    expect(screen.queryByRole("region", { name: "Client One" })).toBeNull();
  });
});

describe("on a phone", () => {
  it("takes the list's place, and gives it back", async () => {
    wide = false;
    desk();
    await start();
    expect(screen.queryByRole("heading", { level: 1, name: "Enquiries" })).toBeNull();
    press("Back to enquiries");
    expect(await screen.findByRole("heading", { level: 1, name: "Enquiries" })).toBeTruthy();
  });
});

describe("handed over from Write down", () => {
  it("opens with the words already in it, and an address come back to later starts afresh", async () => {
    keepWords("user-elaine", "call", "handed-over", withSentence(newCall("venue-1"), NOTE));
    const shown = vi.fn();
    const asked = render(<EnquiriesView replyVenueId="venue-1" diaryVenueId="venue-1" logCallAsked="handed-over" onLogCallShown={shown} />);
    await waitFor(() => { expect(note().value).toBe(NOTE); });
    await waitFor(() => { expect(field("Name").value).toBe("Sarah Jones"); });
    expect(shown).toHaveBeenCalledTimes(1);
    press("Log it");
    await screen.findByRole("region", { name: "Sarah Jones" });
    expect(sent().call.sentence).toBe(NOTE);
    asked.unmount();

    render(<EnquiriesView replyVenueId="venue-1" diaryVenueId="venue-1" logCallAsked="handed-over" onLogCallShown={shown} />);
    await waitFor(() => { expect(document.activeElement).toBe(note()); });
    expect(note().value).toBe("");
  });

  it("shows the calls and notes on the enquiry that is open", async () => {
    desk();
    await taken();
    press("Log it");
    const opened = await screen.findByRole("region", { name: "Sarah Jones" });
    expect(within(opened).getByTestId("notes-on").textContent).toBe(`venue-1 enquiry ${MADE}`);
  });
});

describe("asked for from Find", () => {
  it("opens once, and lets the address forget it", async () => {
    const shown = vi.fn();
    const asked = render(<EnquiriesView replyVenueId="venue-1" diaryVenueId="venue-1" logCallAsked onLogCallShown={shown} />);
    await waitFor(() => { expect(document.activeElement).toBe(note()); });
    expect(shown).toHaveBeenCalledTimes(1);
    asked.rerender(<EnquiriesView replyVenueId="venue-1" diaryVenueId="venue-1" onLogCallShown={shown} />);
    write(NOTE);
    asked.rerender(<EnquiriesView replyVenueId="venue-1" diaryVenueId="venue-1" logCallAsked onLogCallShown={shown} />);
    await waitFor(() => { expect(note().value).toBe(""); });
    expect(notLogged()).toEqual([NOTE.length > 40 ? `“${NOTE.slice(0, 40).trimEnd()}…”` : NOTE]);
  });
});
