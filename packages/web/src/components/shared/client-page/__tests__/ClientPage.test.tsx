import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LetInToEventSchema, eventInvitationLetter, type EventClientsForOffice, type EventParticipant, type LetInCandidate, type SentEmail } from "@omnitwin/types";
import { forgetUnsentWords, unsentWordsNamed } from "../../../../lib/unsent-words.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { noticesBelongTo, useToastStore } from "../../../../stores/toast-store.js";
import { WATCH_AGAIN_MS } from "../../../dashboard/enquiries/use-watched-read.js";
import { ClientPage } from "../ClientPage.js";

// ---------------------------------------------------------------------------
// "The client's own page" as the office uses it. The API behind these cases
// keeps one event and its list, and answers by the rules of the real one
// (services/event-participation.ts), so a press that forgot what it showed, or
// read the wrong part of an answer, fails here.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-00000000a001";
const EVENT = "00000000-0000-4000-8000-00000000e001";
const NOW = new Date("2026-12-29T12:00:00.000Z");
const PAGE = `https://plans.example.test/events/${EVENT}`;

const fiona: AuthUser = { id: "00000000-0000-4000-8000-0000000000aa", name: "Fiona Office", email: "fiona@example.test", role: "staff", platformRole: "none", venueId: VENUE };
const signIn = (user: AuthUser | null): void => {
  useAuthStore.setState({ user, isAuthenticated: user !== null, isLoading: false });
  noticesBelongTo(user?.id ?? null);
};

const SENT: SentEmail = { state: "sent", sentAt: "2026-12-29T10:14:00.000Z", why: null, canSendAgain: false };
const GOING: SentEmail = { state: "going", sentAt: null, why: null, canSendAgain: false };
const REFUSED: SentEmail = { state: "not_sent", sentAt: null, why: "address_refused", canSendAgain: true };
const NOBODY_KNOWS: SentEmail = { state: "unknown", sentAt: null, why: null, canSendAgain: true };

const ada: LetInCandidate = { email: "ada@client.example", name: "Ada Client", from: "accepted_proposal" };
const bea: LetInCandidate = { email: "bea@client.example", name: "Bea Partner", from: "enquiry" };

let made = 0;
function person(values: Partial<EventParticipant> = {}): EventParticipant {
  made += 1;
  return {
    id: `00000000-0000-4000-8000-${String(made).padStart(12, "0")}`, email: ada.email, name: ada.name, part: "client", takenUp: false, takenUpAt: null,
    addedAt: "2026-12-29T10:13:00.000Z", addedByName: "Fiona Office", removedAt: null, removedByName: null, letter: SENT, ...values,
  };
}

/** What happens to the next press: written and answered; written and its answer lost; lost on the way; never answered; or refused before anything is done. */
type Next = "answers" | "answer lost" | "never arrives" | "silence" | "signed out" | "forbidden" | "busy" | "not checked";
let stored: EventClientsForOffice;
let readsAs: "office" | "names" | "not theirs";
let nextPress: Next;
let failReads: number;
let letterComes: SentEmail;
let sent: { readonly path: string; readonly body: unknown }[];
let reads: number;
/** The last press, as the browser holds it: called off, it is not made any more. */
let pressed: AbortSignal | null;
let hold: Promise<void> | null;
/** Whom the venue's records name beside `candidates`: offered once they are off the list. */
let onRecord: readonly LetInCandidate[];

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const refuse = (status: number, code: string, error: string): Response => json(status, { error, code });

function letIn(body: unknown): Response {
  const { email, name, shown, insteadOf } = LetInToEventSchema.parse(body);
  if (!stored.goingAhead) return refuse(409, "EVENT_ENDED", "This event is not going ahead, so nobody new is let in.");
  if (shown !== undefined && (shown.eventName !== stored.letter.eventName || shown.day !== stored.letter.day)) {
    return refuse(409, "EVENT_CHANGED", "The event’s name or day has changed since you opened this, so nobody was let in and no letter has gone.");
  }
  const wrong = stored.participants.find((one) => one.id === insteadOf);
  if (wrong?.takenUp === true) return refuse(409, "ALREADY_TAKEN_UP", "Somebody has signed in with that address since you opened this, so nothing was changed.");
  const there = stored.participants.find((one) => one.email === email && one.removedAt === null);
  const row = there ?? person({ email, name, addedAt: NOW.toISOString(), letter: letterComes });
  stored = {
    ...stored,
    candidates: stored.candidates.filter((one) => one.email !== email),
    participants: [
      ...(there === undefined ? [row] : []),
      ...stored.participants.map((one) => (one.id === insteadOf && one.id !== row.id ? { ...one, removedAt: NOW.toISOString(), removedByName: "Fiona Office", letter: null } : one)),
    ],
  };
  return json(there === undefined ? 201 : 200, { data: row });
}

function change(id: string, next: (one: EventParticipant) => EventParticipant): Response {
  const row = stored.participants.find((one) => one.id === id);
  if (row === undefined) return refuse(404, "PARTICIPANT_NOT_FOUND", "This person is not on the event’s list.");
  const now = next(row);
  stored = { ...stored, participants: stored.participants.map((one) => (one.id === id ? now : one)) };
  return json(200, { data: now });
}

async function api(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = new URL(input instanceof Request ? input.url : input).pathname;
  const list = `/events/${EVENT}/participants`;
  if (!path.startsWith(list)) throw new Error(`not served here: ${path}`);
  if ((init?.method ?? "GET") === "GET") {
    reads += 1;
    if (failReads > 0) { failReads -= 1; throw new TypeError("Failed to fetch"); }
    if (readsAs === "not theirs") return refuse(404, "NOT_FOUND", "Event not found");
    return json(200, { data: readsAs === "office" ? stored
      : { mayChange: false, eventId: EVENT, people: stored.participants.filter((one) => one.removedAt === null).map(({ id, name, takenUp }) => ({ id, name, takenUp })) } });
  }
  const body: unknown = init?.body === undefined ? null : JSON.parse(init.body as string);
  sent.push({ path: path.slice(list.length), body });
  pressed = init?.signal ?? null;
  const how = nextPress;
  nextPress = "answers";
  if (hold !== null) await hold;
  if (how === "signed out") return refuse(401, "UNAUTHORIZED", "Unauthorized");
  if (how === "forbidden") return refuse(403, "FORBIDDEN", "Insufficient permissions");
  if (how === "busy") return refuse(429, "TOO_MANY_REQUESTS", "Too many requests");
  if (how === "not checked") return refuse(503, "SIGN_IN_UNAVAILABLE", "Sign-in is unavailable");
  if (how === "never arrives") throw new TypeError("Failed to fetch");
  if (how === "silence") return new Promise(() => undefined);
  const [, id = "", what = ""] = path.slice(list.length).split("/");
  if (what === "removal") stored = { ...stored, candidates: [...stored.candidates, ...onRecord] };
  const answer = id === "" ? letIn(body)
    : what === "removal" ? change(id, (one) => ({ ...one, removedAt: NOW.toISOString(), removedByName: "Fiona Office", letter: null }))
      : change(id, (one) => ({ ...one, letter: letterComes }));
  if (how === "answer lost") throw new TypeError("Failed to fetch");
  return answer;
}

beforeEach(() => {
  stored = {
    mayChange: true, eventId: EVENT, goingAhead: true, participants: [], candidates: [ada],
    letter: { venueName: "Trades Hall Glasgow", eventName: "The Client Wedding", day: "2027-06-12", signedBy: "Fiona Office" },
    pageUrl: PAGE, sending: { refusal: null, answersTo: "events@venue.example", testVenue: false },
  };
  readsAs = "office";
  nextPress = "answers";
  failReads = 0;
  letterComes = SENT;
  sent = [];
  reads = 0;
  pressed = null;
  hold = null;
  onRecord = [];
  vi.stubGlobal("fetch", vi.fn(api));
  signIn(fiona);
});
afterEach(() => {
  cleanup();
  forgetUnsentWords();
  noticesBelongTo(null);
  useToastStore.setState({ toasts: [] });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = (hash = ""): ReturnType<typeof render> => render(
  <MemoryRouter initialEntries={[`/ops/events/${EVENT}${hash}`]}>
    <ClientPage eventId={EVENT} eventName="The Client Wedding" timeZone="Europe/London" nowMs={NOW.getTime()} />
  </MemoryRouter>,
);
const panel = (): HTMLElement => screen.getByRole("region", { name: "The client’s own page" });
const button = (name: string | RegExp): HTMLElement => screen.getByRole("button", { name });
const press = (name: string | RegExp): void => { fireEvent.click(button(name)); };
const box = (name: string): HTMLInputElement => screen.getByRole("textbox", { name });
const type = (name: string, text: string): void => { fireEvent.change(box(name), { target: { value: text } }); };
const says = (text: string | RegExp): Promise<HTMLElement> => screen.findByText(text);
const toasts = (): readonly string[] => useToastStore.getState().toasts.map((toast) => toast.message);
const row = (name: string): HTMLElement => {
  const item = screen.getByText(name, { selector: ".client-person__name" }).closest("li");
  if (item === null) throw new Error(`${name} is not on the list`);
  return item;
};
const LET_IN = "Let them in and send the letter";

async function opened(): Promise<void> {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Let Ada Client in" }));
  await screen.findByRole("textbox", { name: "Their email address" });
}

describe("who reads it", () => {
  it("says that it is reading, and then who can open the page", async () => {
    show();
    expect(within(panel()).getByRole("status").textContent).toContain("Reading who can open the client’s page…");
    await says("Nobody on the client’s side can open this event’s page yet.");
  });

  it("is read by a colleague who changes nothing: the names, no address, and whose work it is", async () => {
    readsAs = "names";
    stored = { ...stored, participants: [person({ takenUp: true }), person({ name: null, email: "nameless@client.example" })] };
    show();
    await says("The office lets people in and takes them off.");
    expect(row("Ada Client").textContent).toContain("They have signed in for it.");
    expect(row("Somebody without a name written down").textContent).toContain("They have not opened it yet.");
    expect(within(panel()).queryAllByRole("button")).toEqual([]);
    expect(panel().textContent).not.toContain("@");
  });

  it("is not there for somebody who reads nothing of this event, nor while nobody is signed in", async () => {
    readsAs = "not theirs";
    const { container, unmount } = show();
    await waitFor(() => { expect(container.innerHTML).toBe(""); });
    unmount();
    signIn(null);
    expect(show().container.innerHTML).toBe("");
  });

  it("could not be read: says so, and reads it again when asked", async () => {
    failReads = 1;
    show();
    await says("Who can open the client’s page could not be read. Nothing has been changed.");
    press("Read it again");
    await says("Nobody on the client’s side can open this event’s page yet.");
    expect(reads).toBe(2);
  });
});

describe("letting the client in", () => {
  it("is two presses and nothing typed, and the letter is read before it goes", async () => {
    show();
    await says("ada@client.example · From the proposal they accepted.");
    press("Let Ada Client in");
    const form = await screen.findByRole("form", { name: "Let Ada Client in to this event’s page" });
    expect(document.activeElement?.textContent).toBe("Let Ada Client in to this event’s page");
    expect([box("Their name").value, box("Their email address").value]).toEqual(["Ada Client", "ada@client.example"]);
    expect(form.textContent).toContain("the event’s times and rooms, their own floor plans, and a place to ask the venue for something.");
    expect(form.textContent).toContain("the venue’s notes, anybody else’s prices, or any other event.");
    const letter = eventInvitationLetter({ ...stored.letter, name: "Ada Client", email: "ada@client.example" });
    const shown = within(form).getByRole("region", { name: "The letter they get" }).textContent ?? "";
    for (const words of [letter.subject, ...letter.opening.split("\n\n"), letter.button, ...letter.closing.split("\n\n"), "Come to events@venue.example"]) expect(shown).toContain(words);

    press(LET_IN);
    await waitFor(() => { expect(row("Ada Client").textContent).toContain("Can open the event’s page. The letter went at 10:14. They have not opened the page yet."); });
    expect(sent).toEqual([{ path: "", body: { email: "ada@client.example", name: "Ada Client", shown: { eventName: "The Client Wedding", day: "2027-06-12" } } }]);
    expect(within(panel()).getByText("Ada Client was let in.")).toBeTruthy();
    expect(document.activeElement).toBe(row("Ada Client"));
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByRole("button", { name: "Let Ada Client in" })).toBeNull();
  });

  it("a link about the client opens the form at once where it can mean only one person, and nothing goes by it", async () => {
    show("#client-page");
    await screen.findByRole("form", { name: "Let Ada Client in to this event’s page" });
    expect(sent).toEqual([]);
    cleanup();
    stored = { ...stored, candidates: [ada, bea] };
    show("#client-page");
    await screen.findByRole("button", { name: "Let Bea Partner in" });
    expect(screen.queryByRole("form")).toBeNull();
    expect(document.activeElement?.textContent).toBe("The client’s own page");
  });

  it("lets in somebody typed, whom no record names, and judges the address where it stands", async () => {
    stored = { ...stored, candidates: [] };
    show();
    await says("Nobody on the client’s side can open this event’s page yet, and no email address is written down for the client.");
    press("Let somebody in");
    await waitFor(() => { expect(document.activeElement).toBe(box("Their name")); });
    press(LET_IN);
    expect(await says("Write their email address.")).toBeTruthy();
    expect(document.activeElement).toBe(box("Their email address"));
    type("Their email address", "cal@client");
    expect(await says("This is not a whole email address yet.")).toBeTruthy();
    expect(sent).toEqual([]);
    type("Their email address", " Cal@Client.example ");
    press(LET_IN);
    await waitFor(() => { expect(row("cal@client.example")).toBeTruthy(); });
    expect(sent[0]?.body).toMatchObject({ email: "cal@client.example", name: null });
  });

  it("says where an address is from for as long as it is that one", async () => {
    await opened();
    const hint = (): string => document.getElementById(box("Their email address").getAttribute("aria-describedby") ?? "")?.textContent ?? "";
    expect(hint()).toBe("From the proposal they accepted. They sign in with this address.");
    type("Their email address", "ada.home@client.example");
    expect(hint()).toBe("They sign in with this address.");
  });

  it.each([
    ["EMAIL_NOT_SET_UP", "No letter goes: sending email is not set up here."],
    ["NO_SENDER_OF_ITS_OWN", "No letter goes: the venue’s own sending address is not set up here."],
  ] as const)("where no letter can go (%s) it says so beforehand, and gives the page’s address", async (refusal, words) => {
    stored = { ...stored, sending: { ...stored.sending, refusal } };
    letterComes = { state: "not_sent", sentAt: null, why: "not_set_up", canSendAgain: false };
    await opened();
    expect(panel().textContent).toContain(`${words} Let them in, then tell them yourself.`);
    expect(screen.queryByRole("region", { name: "The letter they get" })).toBeNull();
    press("Let them in");
    await waitFor(() => { expect(row("Ada Client").textContent).toContain("No letter went: sending email is not set up here. Tell them yourself."); });
    expect(panel().textContent).toContain(PAGE);
    expect(screen.queryByRole("button", { name: /send the letter/iu })).toBeNull();
  });

  it("says of a test venue that nothing goes to the client", async () => {
    stored = { ...stored, sending: { ...stored.sending, testVenue: true } };
    await opened();
    expect(within(screen.getByRole("region", { name: "The letter they get" })).getByText("The venue’s own address: this is a test venue, so nothing goes to the client.")).toBeTruthy();
    press(LET_IN);
    await says(/went at 10:14 to the venue’s own address and not to ada@client.example/u);
  });

  it("puts the form away with Not now and with Escape, and never what was typed with Escape", async () => {
    await opened();
    press("Not now");
    await waitFor(() => { expect(document.activeElement).toBe(button("Let Ada Client in")); });
    press("Let Ada Client in");
    type("Their name", "Ada C");
    fireEvent.keyDown(box("Their name"), { key: "Escape" });
    expect(box("Their name").value).toBe("Ada C");
    type("Their name", "Ada Client");
    fireEvent.keyDown(box("Their name"), { key: "Escape" });
    expect(screen.queryByRole("form")).toBeNull();
    expect(sent).toEqual([]);
  });
});

describe("when it goes wrong", () => {
  it("the connection drops and the press got through: the list says so, once", async () => {
    await opened();
    nextPress = "answer lost";
    press(LET_IN);
    await waitFor(() => { expect(row("Ada Client").textContent).toContain("The letter went at 10:14."); });
    expect(sent).toHaveLength(1);
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("the connection drops before the press gets there: nobody is on the list, and what was filled in stays", async () => {
    await opened();
    nextPress = "never arrives";
    press(LET_IN);
    await says("No answer came, and they are not on the list. Press again: they are let in once, and get one letter.");
    expect(box("Their email address").value).toBe("ada@client.example");
    press(LET_IN);
    await waitFor(() => { expect(row("Ada Client")).toBeTruthy(); });
  });

  it("nothing can be read afterwards either: nobody can tell, and it claims neither", async () => {
    await opened();
    nextPress = "answer lost";
    failReads = 1;
    press(LET_IN);
    await says(/^No answer came, so nobody can tell yet whether they were let in\./u);
    press(LET_IN);
    await waitFor(() => { expect(row("Ada Client")).toBeTruthy(); });
    expect(stored.participants).toHaveLength(1);
  });

  it("the answer never comes: it is waited for with its name, given up, and the list is read", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await opened();
    nextPress = "silence";
    press(LET_IN);
    expect(button("Letting them in…").getAttribute("aria-disabled")).toBe("true");
    expect(box("Their email address").readOnly).toBe(true);
    await waitFor(() => { expect(pressed?.aborted).toBe(false); });
    await act(async () => { await vi.advanceTimersByTimeAsync(36_000); });
    // Called off before the list is read, so that it does not happen after the page said that it had not.
    expect(pressed?.aborted).toBe(true);
    await says(/^No answer came, and they are not on the list\./u);
  });

  it.each([
    ["signed out", "Your sign-in has expired, so nobody was let in. Sign in again in another tab, then press Let them in and send the letter."],
    ["forbidden", "Your account may not change who opens this event’s page, so nobody was let in."],
    ["busy", "Too much was asked of Venviewer in a short time, so nobody was let in. Wait a minute, then press Let them in and send the letter."],
    ["not checked", "Venviewer could not check your sign-in just now, so nobody was let in. Wait a minute, then press Let them in and send the letter."],
  ] as const)("refused (%s): it says what did not happen, and the form stays", async (how, words) => {
    await opened();
    type("Their name", "Ada C. Client");
    nextPress = how;
    press(LET_IN);
    await says(words);
    expect(box("Their name").value).toBe("Ada C. Client");
    press(LET_IN);
    await waitFor(() => { expect(row("Ada C. Client")).toBeTruthy(); });
  });

  it("pressed twice, it is one press", async () => {
    await opened();
    press(LET_IN);
    fireEvent.click(button("Letting them in…"));
    await waitFor(() => { expect(row("Ada Client")).toBeTruthy(); });
    expect(sent).toHaveLength(1);
  });

  it("they go on halfway: what was typed waits for them, and how a press ended is said where they are", async () => {
    const { unmount } = show();
    fireEvent.click(await screen.findByRole("button", { name: "Let somebody else in" }));
    type("Their email address", "cal@client.example");
    expect(unsentWordsNamed(fiona.id)).toEqual(["who to let in to an event"]);
    unmount();
    const second = show();
    await waitFor(() => { expect(box("Their email address").value).toBe("cal@client.example"); });
    let answer: () => void = () => undefined;
    hold = new Promise((resolve) => { answer = resolve; });
    letterComes = REFUSED;
    press(LET_IN);
    second.unmount();
    answer();
    await waitFor(() => { expect(toasts()).toEqual(["The Client Wedding. cal@client.example can open the event’s page. The letter did not go: their address would not take it. Put it right, or tell them yourself."]); });
    expect(unsentWordsNamed(fiona.id)).toEqual([]);
  });

  it.each([
    ["busy", 0, "Too much was asked of Venviewer in a short time, so nobody was let in. Wait a minute, then press Let them in and send the letter."],
    ["never arrives", 1, "No answer came, so nobody can tell yet whether they were let in. When the connection is back, press again: they are let in once, and get one letter."],
  ] as const)("gone on while it was sent, they are told where they are that it did not end well (%s), and their words wait", async (how, unread, words) => {
    const { unmount } = show();
    fireEvent.click(await screen.findByRole("button", { name: "Let somebody else in" }));
    type("Their email address", "cal@client.example");
    let answer: () => void = () => undefined;
    hold = new Promise((resolve) => { answer = resolve; });
    nextPress = how;
    failReads = unread;
    press(LET_IN);
    unmount();
    answer();
    await waitFor(() => { expect(toasts()).toEqual([`The Client Wedding. ${words}`]); });
    hold = null;
    show();
    await waitFor(() => { expect(box("Their email address").value).toBe("cal@client.example"); });
    await says(words);
  });

  it("a form that was only filled in does not wait for anybody", async () => {
    const { unmount } = show();
    fireEvent.click(await screen.findByRole("button", { name: "Let Ada Client in" }));
    expect(unsentWordsNamed(fiona.id)).toEqual([]);
    unmount();
    show();
    await screen.findByRole("button", { name: "Let Ada Client in" });
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("a colleague let them in meanwhile: it says who, and nothing happens twice", async () => {
    await opened();
    stored = { ...stored, candidates: [], participants: [person({ addedByName: "Isla Office" })] };
    press(LET_IN);
    await says("Isla Office had let Ada Client in already. Nothing was done twice.");
    expect(stored.participants).toHaveLength(1);
  });

  it("the event moved to another day meanwhile: nothing went, and the letter is shown as it would go now", async () => {
    await opened();
    stored = { ...stored, letter: { ...stored.letter, day: "2027-06-19" } };
    press(LET_IN);
    await says(/has changed since you opened this, so nobody was let in and no letter has gone\. The letter here is as it stands now: read it, then press Let them in and send the letter\./u);
    await says(/on Saturday 19 June 2027/u);
    press(LET_IN);
    await waitFor(() => { expect(row("Ada Client")).toBeTruthy(); });
    expect(sent[1]?.body).toMatchObject({ shown: { day: "2027-06-19" } });
  });

  it("the event was called off meanwhile: the form goes, and the panel says why", async () => {
    await opened();
    stored = { ...stored, goingAhead: false };
    press(LET_IN);
    await says("This event is not going ahead, so nobody new is let in.");
    await says("This event is not going ahead, so nobody new is let in and no letter goes.");
    expect(screen.queryByRole("form")).toBeNull();
    expect(unsentWordsNamed(fiona.id)).toEqual([]);
  });

  it("called off while somebody was typing: once the page knows, nothing of the form is left to come back to", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Let somebody else in" }));
    type("Their email address", "cal@client.example");
    stored = { ...stored, goingAhead: false };
    fireEvent(window, new Event("online"));
    await says("This event is not going ahead, so nobody new is let in and no letter goes.");
    expect(screen.queryByRole("form")).toBeNull();
    expect(unsentWordsNamed(fiona.id)).toEqual([]);
  });
});

describe("what is known of the letter", () => {
  const withLetter = async (letter: SentEmail, more: Partial<EventParticipant> = {}): Promise<HTMLElement> => {
    stored = { ...stored, candidates: [], participants: [person({ letter, ...more })] };
    show();
    await screen.findByText("Ada Client");
    return row("Ada Client");
  };

  it("on its way, it is looked at again until it is known", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const item = await withLetter(GOING);
    expect(within(item).getByText("The letter is on its way…")).toBeTruthy();
    expect(within(item).queryByRole("button", { name: "Put the address right" })).toBeNull();
    stored = { ...stored, participants: stored.participants.map((one) => ({ ...one, letter: SENT })) };
    await act(async () => { await vi.advanceTimersByTimeAsync(WATCH_AGAIN_MS + 100); });
    await waitFor(() => { expect(row("Ada Client").textContent).toContain("The letter went at 10:14."); });
  });

  it("once they have come, it says so and of the letter nothing more", async () => {
    const item = await withLetter(REFUSED, { takenUp: true, takenUpAt: "2026-12-28T09:02:00.000Z", letter: { ...REFUSED, canSendAgain: false } });
    expect(item.textContent).toContain("Can open the event’s page. They signed in for it on Mon 28 Dec, 09:02.");
    expect(within(item).getAllByRole("button").map((one) => one.textContent)).toEqual(["Take them off"]);
    expect(panel().textContent).not.toContain(PAGE);
  });

  it.each([
    ["their address would not take it", REFUSED, "The letter did not go: their address would not take it. Put it right, or tell them yourself.", true],
    ["the service is busy", { ...REFUSED, why: "service_busy" }, "The letter did not go: the email service takes no more for now. Send it again in a little while.", true],
    ["it never began", { ...REFUSED, why: null }, "The letter did not go. Send it again, or tell them yourself.", true],
    ["nobody can tell", NOBODY_KNOWS, "Nobody can tell whether the letter went: the email service did not say. Send it again: it is the same letter, and they get it once.", true],
    ["nobody can tell, a day later", { ...NOBODY_KNOWS, canSendAgain: false }, "Nobody can tell whether the letter went, and sending it again could make two. Ask them whether they have it.", false],
  ] as const)("%s: says it, and offers what can be done", async (_what, letter, words, again) => {
    const item = await withLetter(letter);
    expect(item.textContent).toContain(`Can open the event’s page. ${words}`);
    expect(within(item).queryByRole("button", { name: "Send the letter again" }) !== null).toBe(again);
    expect(panel().textContent).toContain(PAGE);
  });

  it("sent again it is one press for that letter, and says how it ended", async () => {
    const item = await withLetter(REFUSED);
    fireEvent.click(within(item).getByRole("button", { name: "Send the letter again" }));
    fireEvent.click(within(item).getByRole("button", { name: "Sending the letter…" }));
    await says("The letter to Ada Client went.");
    expect(sent).toEqual([{ path: `/${stored.participants[0]?.id ?? ""}/letter`, body: null }]);
    expect(row("Ada Client").textContent).toContain("The letter went at 10:14.");
    expect(document.activeElement).toBe(row("Ada Client"));
  });

  it("sent again without an answer, nobody can tell; refused, it has not gone", async () => {
    const item = await withLetter(REFUSED);
    nextPress = "never arrives";
    fireEvent.click(within(item).getByRole("button", { name: "Send the letter again" }));
    await says(/^No answer came, so nobody can tell yet whether the letter went\./u);
    nextPress = "signed out";
    await waitFor(() => { expect(button("Send the letter again").getAttribute("aria-disabled")).toBe("false"); });
    press("Send the letter again");
    await says("Your sign-in has expired, so the letter has not gone. Sign in again in another tab, then press Send the letter again.");
  });

  it("copies the page’s address, and where it cannot, says to copy it by hand", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("not allowed"));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await withLetter(SENT);
    press("Copy the address");
    await says("The address is copied.");
    expect(writeText).toHaveBeenCalledWith(PAGE);
    press("Copy the address");
    await says("It could not be copied here: select it and copy it by hand.");
  });
});

describe("an address put right", () => {
  it("takes the wrong one off as the right one is let in", async () => {
    stored = { ...stored, candidates: [], participants: [person({ email: "ada@cleint.example", letter: REFUSED })] };
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Put the address right" }));
    await screen.findByRole("form", { name: "Put Ada Client’s address right" });
    await waitFor(() => { expect(document.activeElement).toBe(box("Their email address")); });
    expect(panel().textContent).toContain("ada@cleint.example is taken off as the new address is let in.");
    type("Their email address", "ada@client.example");
    const wrong = stored.participants[0]?.id;
    press("Put it right and send the letter");
    await says("1 person who can no longer open the page");
    expect(sent[0]?.body).toMatchObject({ email: "ada@client.example", insteadOf: wrong });
    expect(row("Ada Client").textContent).toContain("ada@client.example");
    expect(panel().querySelectorAll("[data-person]")).toHaveLength(1);
  });

  it("changes nothing where somebody has come by the old address meanwhile", async () => {
    stored = { ...stored, candidates: [], participants: [person({ letter: SENT })] };
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Put the address right" }));
    type("Their email address", "ada.home@client.example");
    stored = { ...stored, participants: stored.participants.map((one) => ({ ...one, takenUp: true, takenUpAt: NOW.toISOString() })) };
    press("Put it right and send the letter");
    await says("Somebody has signed in with that address since you opened this, so nothing was changed.");
    await waitFor(() => { expect(row("Ada Client").textContent).toContain("They signed in for it at 12:00."); });
    expect(screen.queryByRole("form")).toBeNull();
  });
});

describe("taking somebody off", () => {
  const asked = async (): Promise<HTMLElement> => {
    stored = { ...stored, candidates: [], participants: [person(), person({ name: "Bea Partner", email: bea.email })] };
    show();
    await screen.findByText("Ada Client");
    fireEvent.click(within(row("Ada Client")).getByRole("button", { name: "Take them off" }));
    return screen.findByRole("group", { name: "Take Ada Client off this event’s page?" });
  };

  it("asks once, with their name, what ends and what stays; and then does it", async () => {
    const question = await asked();
    expect(question.textContent).toContain("From then on they cannot open the event, its times and rooms, or ask for anything there. Their own floor plans stay theirs, and what they asked stays with the event. Nobody writes to them about it.");
    expect(sent).toEqual([]);
    fireEvent.click(within(question).getByRole("button", { name: "Take them off" }));
    await says("Ada Client can no longer open this event’s page.");
    expect(sent).toEqual([{ path: `/${stored.participants[0]?.id ?? ""}/removal`, body: null }]);
    expect(panel().querySelectorAll("[data-person]")).toHaveLength(1);
    expect(screen.getByText("Ada Client", { selector: "strong" }).closest("li")?.textContent).toBe("Ada Client, ada@client.example. Taken off by Fiona Office at 12:00.");
    expect(document.activeElement?.textContent).toBe("The client’s own page");
  });

  it.each([["read again", 0], ["not read again, for the connection is gone", 1]])("the client of the proposal can be let in again at once, and no address is said to be missing: %s", async (_what, lost) => {
    stored = { ...stored, candidates: [], participants: [person()] };
    onRecord = [ada];
    show();
    await screen.findByText("Ada Client");
    fireEvent.click(within(row("Ada Client")).getByRole("button", { name: "Take them off" }));
    failReads = lost;
    const before = reads;
    fireEvent.click(within(await screen.findByRole("group", { name: "Take Ada Client off this event’s page?" })).getByRole("button", { name: "Take them off" }));
    await says("Nobody on the client’s side can open this event’s page now.");
    await waitFor(() => { expect(reads).toBe(before + 1); });
    if (lost === 0) await screen.findByRole("button", { name: "Let Ada Client in" });
    expect(panel().textContent).not.toContain("no email address is written down");
  });

  it("left in, nothing is done and the keyboard is where it was", async () => {
    const question = await asked();
    fireEvent.keyDown(question, { key: "Escape" });
    await waitFor(() => { expect(document.activeElement).toBe(within(row("Ada Client")).getByRole("button", { name: "Take them off" })); });
    expect(sent).toEqual([]);
  });

  it("without an answer it says what the list says, or that nobody can tell", async () => {
    const question = await asked();
    nextPress = "never arrives";
    fireEvent.click(within(question).getByRole("button", { name: "Take them off" }));
    await says("No answer came, and they can still open the page. Press again: it does no harm.");
    nextPress = "never arrives";
    failReads = 1;
    await waitFor(() => { expect(within(question).getByRole("button", { name: "Take them off" }).getAttribute("aria-disabled")).toBe("false"); });
    fireEvent.click(within(question).getByRole("button", { name: "Take them off" }));
    await says(/^No answer came, so nobody can tell yet whether they were taken off\./u);
    nextPress = "answer lost";
    await waitFor(() => { expect(within(question).getByRole("button", { name: "Take them off" }).getAttribute("aria-disabled")).toBe("false"); });
    fireEvent.click(within(question).getByRole("button", { name: "Take them off" }));
    await says("Ada Client can no longer open this event’s page.");
  });

  it("an event that was called off lets nobody in, and whoever is there can still be taken off", async () => {
    stored = { ...stored, goingAhead: false, participants: [person({ letter: { ...REFUSED, canSendAgain: false } })] };
    show();
    await says("This event is not going ahead, so nobody new is let in and no letter goes. Whoever is here can open the page until you take them off.");
    expect(within(panel()).getAllByRole("button").map((one) => one.textContent)).toEqual(["Take them off"]);
    expect(panel().textContent).not.toContain(PAGE);
  });
});
