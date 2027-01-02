import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { Link, MemoryRouter } from "react-router-dom";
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
/** The venue has let in as many as an hour takes. */
let tooMany: boolean;
let letterComes: SentEmail;
let sent: { readonly path: string; readonly body: unknown }[];
let reads: number;
/** The last press, as the browser holds it: called off, it is not made any more. */
let pressed: AbortSignal | null;
let hold: Promise<void> | null;
/** Whom the venue's records name beside `candidates`: offered once they are off the list. */
let onRecord: readonly LetInCandidate[];

const TOO_MANY = "60 people were let in to events here in the last hour, which is as many as can be at once. Try again in an hour. Nobody was let in now.";
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const refuse = (status: number, code: string, error: string): Response => json(status, { error, code });

function letIn(body: unknown): Response {
  const { email, name = null, shown, insteadOf } = LetInToEventSchema.parse(body);
  const there = stored.participants.find((one) => one.email === email && one.removedAt === null);
  if (there === undefined && !stored.goingAhead) return refuse(409, "EVENT_ENDED", "This event is not going ahead, so nobody new is let in.");
  if (there === undefined && shown !== undefined && (shown.eventName !== stored.letter.eventName || shown.day !== stored.letter.day)) {
    return refuse(409, "EVENT_CHANGED", "The event’s name or day has changed since you opened this, so nobody was let in and no letter has gone.");
  }
  const wrong = stored.participants.find((one) => one.id === insteadOf);
  if (wrong !== undefined && wrong.id !== there?.id && wrong.takenUp) return refuse(409, "ALREADY_TAKEN_UP", "Somebody has signed in with that address since you opened this, so nothing was changed.");
  if (there === undefined && tooMany) return refuse(429, "TOO_MANY_LET_IN", TOO_MANY);
  // The name is put right for as long as nobody has come, and no letter goes for that.
  const another = there !== undefined && name !== there.name && (wrong === undefined ? name !== null : name !== wrong.name);
  const row = there === undefined ? person({ email, name, addedAt: NOW.toISOString(), letter: letterComes })
    : another && !there.takenUp ? { ...there, name }
      : there.id !== insteadOf && !there.takenUp && there.letter?.canSendAgain === true ? { ...there, letter: letterComes } : there;
  stored = {
    ...stored,
    candidates: stored.candidates.filter((one) => one.email !== email),
    participants: [
      ...(there === undefined ? [row] : []),
      ...stored.participants.map((one) => (one.id === row.id ? row : one.id === insteadOf ? { ...one, removedAt: NOW.toISOString(), removedByName: "Fiona Office", letter: null } : one)),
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
  tooMany = false;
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

const show = (hash = "", beside: ReactElement | null = null): ReturnType<typeof render> => render(
  <MemoryRouter initialEntries={[`/ops/events/${EVENT}${hash}`]}>
    {beside}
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
    button("Read it again").focus();
    press("Read it again");
    await says("Nobody on the client’s side can open this event’s page yet.");
    expect(reads).toBe(2);
    // The button went with the failure: the keyboard is not left on nothing.
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "The client’s own page" }));
  });

  it("read again by itself, it takes the keyboard from nobody", async () => {
    failReads = 1;
    show();
    await screen.findByRole("button", { name: "Read it again" });
    fireEvent(window, new Event("online"));
    await says("Nobody on the client’s side can open this event’s page yet.");
    expect(document.activeElement).toBe(document.body);
  });
});

describe("letting the client in", () => {
  it("is two presses and nothing typed, and the letter is read before it goes", async () => {
    show();
    await says("ada@client.example · From the accepted proposal.");
    press("Let Ada Client in");
    const form = await screen.findByRole("form", { name: "Let Ada Client in to this event’s page" });
    expect(document.activeElement?.textContent).toBe("Let Ada Client in to this event’s page");
    expect([box("Their name").value, box("Their email address").value]).toEqual(["Ada Client", "ada@client.example"]);
    expect(form.textContent).toContain("the event’s times and rooms, and a place to ask the venue for something.");
    expect(form.textContent).not.toMatch(/floor plan/iu);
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

  it("a form that a link opened and that was put away stays away as the page's address moves on", async () => {
    show("#client-page", <Link to="#main-content">Skip to workspace</Link>);
    await screen.findByRole("form", { name: "Let Ada Client in to this event’s page" });
    press("Not now");
    await waitFor(() => { expect(document.activeElement).toBe(button("Let Ada Client in")); });
    fireEvent.click(screen.getByRole("link", { name: "Skip to workspace" }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole("form")).toBeNull();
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
    expect(hint()).toBe("From the accepted proposal. They sign in with this address.");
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

  const NOBODY_CAN_TELL = "No answer came, so nobody can tell yet whether they were let in. When the connection is back, press again: they are let in once, and get one letter.";
  const EXPIRED_AGAIN = "Your sign-in has expired, so this press did nothing. Sign in again in another tab, then press Let them in and send the letter. Nobody can tell yet whether the press before let them in.";
  const pressIn = (how: Next, unread: number): void => {
    nextPress = how;
    failReads = unread;
    press(LET_IN);
  };

  it("nothing heard and nothing read, a refusal the next time says why, and that nobody can tell about the first", async () => {
    await opened();
    pressIn("answer lost", 1);
    await says(NOBODY_CAN_TELL);
    pressIn("signed out", 1);
    await says(EXPIRED_AGAIN);
    // Refused once more, nobody can tell about the first even now.
    pressIn("busy", 1);
    await says("Too much was asked of Venviewer in a short time, so this press did nothing. Wait a minute, then press Let them in and send the letter. Nobody can tell yet whether the press before let them in.");
    // The connection is back: the list says that the first one did it, and nothing is left to press again.
    fireEvent(window, new Event("online"));
    await says("Ada Client was let in.");
    expect(screen.queryByRole("form")).toBeNull();
    expect(panel().textContent).not.toContain("obody can tell");
    expect(document.activeElement).toBe(row("Ada Client"));
    expect(unsentWordsNamed(fiona.id)).toEqual([]);
  });

  it("refused after one that nobody heard, it says what the list says of the first where the list can be read", async () => {
    await opened();
    pressIn("answer lost", 1);
    await says(NOBODY_CAN_TELL);
    pressIn("signed out", 0);
    await says("Ada Client was let in.");
    expect(row("Ada Client")).toBeTruthy();
    cleanup();
    stored = { ...stored, participants: [], candidates: [ada] };
    await opened();
    pressIn("never arrives", 1);
    await says(NOBODY_CAN_TELL);
    pressIn("signed out", 0);
    await says("Your sign-in has expired, so nobody was let in. Sign in again in another tab, then press Let them in and send the letter.");
  });

  it("the list read again by itself says that the press nobody heard did not get there", async () => {
    await opened();
    pressIn("never arrives", 1);
    await says(NOBODY_CAN_TELL);
    fireEvent(window, new Event("online"));
    await says("No answer came, and they are not on the list. Press again: they are let in once, and get one letter.");
    expect(box("Their email address").value).toBe("ada@client.example");
  });

  it("somebody else is written into the form after a press nobody heard: the list says what became of the first, and the words stay", async () => {
    await opened();
    pressIn("answer lost", 1);
    await says(NOBODY_CAN_TELL);
    type("Their email address", "bea@client.example");
    fireEvent(window, new Event("online"));
    await says("Ada Client was let in.");
    expect(box("Their email address").value).toBe("bea@client.example");
    expect(within(screen.getByRole("form")).getByRole("alert").textContent).toBe("");
  });

  it("the venue has let in as many as an hour takes: it says so and what to do, and the form stays", async () => {
    await opened();
    tooMany = true;
    type("Their name", "Ada C. Client");
    press(LET_IN);
    await says(TOO_MANY);
    expect(box("Their name").value).toBe("Ada C. Client");
    expect(stored.participants).toEqual([]);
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
    ["busy", 0, "Too much was asked of Venviewer in a short time, so nobody was let in. Wait a minute, then press Let them in and send the letter.", null],
    // Read since they came back, the list says more than anybody could tell then.
    ["never arrives", 1, "No answer came, so nobody can tell yet whether they were let in. When the connection is back, press again: they are let in once, and get one letter.",
      "No answer came, and they are not on the list. Press again: they are let in once, and get one letter."],
  ] as const)("gone on while it was sent, they are told where they are that it did not end well (%s), and their words wait", async (how, unread, words, since) => {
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
    await says(since ?? words);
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

  const AGAIN = "Send the letter again";
  const pressAgain = async (how: Next, unread = 0): Promise<void> => {
    await waitFor(() => { expect(button(AGAIN).getAttribute("aria-disabled")).toBe("false"); });
    nextPress = how;
    failReads = unread;
    press(AGAIN);
  };

  it("sent again without an answer, the list is read before anything is said: it has not gone, and a refusal then says so too", async () => {
    await withLetter(REFUSED);
    await pressAgain("never arrives");
    await says("No answer came, and the letter has not gone. Press Send the letter again: they get it once.");
    await pressAgain("signed out");
    await says("Your sign-in has expired, so the letter has not gone. Sign in again in another tab, then press Send the letter again.");
  });

  it("sent again, and only the answer lost: the letter went, it says that alone, and the keyboard is with the person", async () => {
    const item = await withLetter(REFUSED);
    within(item).getByRole("button", { name: AGAIN }).focus();
    await pressAgain("answer lost");
    await says("The letter to Ada Client went.");
    expect(row("Ada Client").textContent).toContain("The letter went at 10:14.");
    expect(panel().textContent).not.toContain("nobody can tell");
    expect(document.activeElement).toBe(row("Ada Client"));
  });

  it("nothing heard and nothing read, a refusal the next time says why, and that nobody can tell about the first", async () => {
    await withLetter(REFUSED);
    await pressAgain("answer lost", 1);
    await says("No answer came, so nobody can tell yet whether the letter went. When the connection is back, press Send the letter again: they get it once.");
    await pressAgain("signed out", 1);
    await says("Your sign-in has expired, so this press did nothing. Sign in again in another tab, then press Send the letter again. Nobody can tell yet whether the press before sent the letter.");
    // Once the list has been read, the row says it, and nothing beside it says otherwise.
    fireEvent(window, new Event("online"));
    await waitFor(() => { expect(row("Ada Client").textContent).toContain("The letter went at 10:14."); });
    expect(panel().textContent).not.toContain("obody can tell");
  });

  it("where nobody knows of an earlier try, a refusal says of this press alone that nothing was sent", async () => {
    await withLetter(NOBODY_KNOWS);
    await pressAgain("busy");
    await says("Too much was asked of Venviewer in a short time, so nothing was sent now. Wait a minute, then press Send the letter again.");
  });

  it("for an address that would not take it, the first thing to do is to put it right", async () => {
    const presses = (item: HTMLElement): readonly (readonly [string | null, boolean])[] =>
      within(item).getAllByRole("button").map((one) => [one.textContent, one.classList.contains("client-page__cta")]);
    expect(presses(await withLetter(REFUSED))).toEqual([["Put the address right", true], [AGAIN, false], ["Take them off", false]]);
    cleanup();
    expect(presses(await withLetter({ ...REFUSED, why: "service_busy" }))).toEqual([[AGAIN, true], ["Put the address right", false], ["Take them off", false]]);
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

  const putRight = async (values: Partial<EventParticipant> = {}): Promise<void> => {
    stored = { ...stored, candidates: [], participants: [person({ name: "Ada Cleint", ...values })] };
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Put the address right" }));
    await screen.findByRole("form", { name: "Put Ada Cleint’s address right" });
  };
  const letterShown = (): boolean => screen.queryByRole("region", { name: "The letter they get" }) !== null;

  it("puts a name right for whoever has not come yet: the press promises no letter, and none goes", async () => {
    await putRight();
    // Nothing is changed yet, so no letter would go.
    expect(button("Put it right")).toBeTruthy();
    expect(screen.getByText("No letter goes while the address stays as it is.")).toBeTruthy();
    type("Their name", "Ada Client");
    expect(letterShown()).toBe(false);
    expect(screen.getByText("The name is put right on the list. No letter goes for that.")).toBeTruthy();
    expect(panel().textContent).not.toContain("is taken off");
    letterComes = { ...SENT, sentAt: "2026-12-29T11:59:00.000Z" };
    press("Put the name right");
    await says("The name was put right.");
    expect(row("Ada Client").textContent).toContain("The letter went at 10:14.");
    expect(document.activeElement).toBe(row("Ada Client"));
    expect(sent.map(({ body }) => body)).toEqual([expect.objectContaining({ email: ada.email, name: "Ada Client", insteadOf: stored.participants[0]?.id })]);
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("a letter that did not go is no reason to promise one: not for a name, nor while the address stays as it is", async () => {
    await putRight({ letter: { ...REFUSED, why: "service_busy" } });
    expect(letterShown()).toBe(false);
    expect(button("Put it right")).toBeTruthy();
    press("Not now");
    press("Let somebody else in");
    type("Their email address", ada.email);
    expect(letterShown()).toBe(true);
    type("Their name", "Ada Client");
    expect(letterShown()).toBe(false);
    press("Put the name right");
    await says("The name was put right.");
    expect(row("Ada Client").textContent).toContain("The letter did not go");
  });

  it("offers the letter again as soon as the address is another one", async () => {
    await putRight();
    type("Their email address", "ada.home@client.example");
    expect(letterShown()).toBe(true);
    expect(button("Put it right and send the letter")).toBeTruthy();
  });

  it("a name put right without an answer: the list says whether it was", async () => {
    await putRight();
    type("Their name", "Ada Client");
    nextPress = "never arrives";
    press("Put the name right");
    await says("No answer came, and nothing was changed. Press again: it does no harm.");
    nextPress = "never arrives";
    failReads = 1;
    press("Put the name right");
    await says("No answer came, so nobody can tell yet whether it was put right. When the connection is back, press again: it does no harm.");
    nextPress = "answer lost";
    press("Put the name right");
    await says("The name was put right.");
  });

  it("whoever has come keeps their name, and it says so: known beforehand, or since the page was read", async () => {
    stored = { ...stored, candidates: [], participants: [person({ takenUp: true, takenUpAt: "2026-12-28T09:02:00.000Z" })] };
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Let somebody else in" }));
    type("Their name", "Ada C. Client");
    type("Their email address", ada.email);
    await says("They can open it already, so no letter goes. They have signed in for it, so the name stays as it is.");
    press("Let them in");
    await says("They could open it already. The name stays as it is: they have signed in for it. Nothing was changed.");
    expect(row("Ada Client")).toBeTruthy();
    cleanup();

    await putRight();
    type("Their name", "Ada Client");
    stored = { ...stored, participants: stored.participants.map((one) => ({ ...one, takenUp: true, takenUpAt: NOW.toISOString() })) };
    press("Put the name right");
    await says("They could open it already. The name stays as it is: they have signed in for it. Nothing was changed.");
    expect(row("Ada Cleint")).toBeTruthy();
  });

  it("an address that is on the list already lets nobody in again, and it says what was done", async () => {
    stored = { ...stored, candidates: [], participants: [person({ addedByName: "Isla Office" })] };
    show();
    const again = async (name: string): Promise<void> => {
      fireEvent.click(await screen.findByRole("button", { name: "Let somebody else in" }));
      type("Their name", name);
      type("Their email address", ada.email);
    };
    await again("");
    expect(letterShown()).toBe(false);
    expect(screen.getByText("They can open it already, so no letter goes.")).toBeTruthy();
    press("Let them in");
    await says("They could open it already. Nothing was changed.");
    await again("Ada Client-Partner");
    press("Put the name right");
    await says("The name was put right.");
    expect(row("Ada Client-Partner")).toBeTruthy();
    expect(stored.participants).toHaveLength(1);
  });

  it("an address that is on the list, and whose letter has not gone: it goes with the press, which says so before and after", async () => {
    stored = { ...stored, candidates: [], participants: [person({ letter: { ...REFUSED, why: "service_busy" } })] };
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Let somebody else in" }));
    type("Their email address", ada.email);
    expect(within(screen.getByRole("region", { name: "The letter they get" })).getByText(/^Dear Ada/u)).toBeTruthy();
    press(LET_IN);
    await says("They could open it already. The letter to Ada Client went.");
  });

  it("put right to an address that is on the list already, the wrong one is taken off, and nobody is said to be let in", async () => {
    await putRight({ email: "ada@cleint.example", letter: REFUSED });
    stored = { ...stored, participants: [...stored.participants, person()] };
    fireEvent(window, new Event("online"));
    await waitFor(() => { expect(row("Ada Client")).toBeTruthy(); });
    type("Their email address", ada.email);
    expect(letterShown()).toBe(false);
    expect(within(screen.getByRole("form")).getByText("ada@cleint.example is taken off.")).toBeTruthy();
    press("Put it right");
    await says("They could open it already. ada@cleint.example was taken off.");
    expect(panel().querySelectorAll("[data-person]")).toHaveLength(1);
  });

  it("not now, the keyboard is on the press that opened the form, and not on somebody else's", async () => {
    stored = { ...stored, candidates: [bea], participants: [person()] };
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Put the address right" }));
    press("Not now");
    await waitFor(() => { expect(document.activeElement).toBe(button("Put the address right")); });
    press("Let somebody else in");
    press("Not now");
    await waitFor(() => { expect(document.activeElement).toBe(button("Let somebody else in")); });
  });

  it("the words typed for one person wait while another's form is open, and are named at Sign Out", async () => {
    stored = { ...stored, candidates: [bea], participants: [person(), person({ name: "Cal Client", email: "cal@client.example" })] };
    show();
    const right = (name: string): void => { fireEvent.click(within(row(name)).getByRole("button", { name: "Put the address right" })); };
    fireEvent.click(await screen.findByRole("button", { name: "Let somebody else in" }));
    type("Their name", "Dan Friend");
    type("Their email address", "dan@client.example");
    right("Ada Client");
    expect([box("Their name").value, box("Their email address").value]).toEqual(["Ada Client", ada.email]);
    expect(unsentWordsNamed(fiona.id)).toEqual(["who to let in to an event"]);
    type("Their email address", "ada.home@client.example");
    right("Cal Client");
    expect(box("Their email address").value).toBe("cal@client.example");
    expect(within(row("Ada Client")).getByText("What you typed waits here.")).toBeTruthy();
    expect(within(row("Cal Client")).queryByText("What you typed waits here.")).toBeNull();
    right("Ada Client");
    expect(box("Their email address").value).toBe("ada.home@client.example");
    press("Not now");
    expect(screen.getAllByText("What you typed waits here.")).toHaveLength(1);
    press("Let Bea Partner in");
    type("Their name", "Bea P");
    right("Cal Client");
    press("Not now");
    press("Let somebody else in");
    expect([box("Their name").value, box("Their email address").value]).toEqual(["Dan Friend", "dan@client.example"]);
    press("Not now");
    press("Let Bea Partner in");
    expect(box("Their name").value).toBe("Bea P");
    press("Not now");
    // What they put away themselves is put away.
    expect(screen.queryByText("What you typed waits here.")).toBeNull();
    expect(unsentWordsNamed(fiona.id)).toEqual([]);
  });

  it("words put aside for somebody who has come meanwhile are for nobody any more, and nothing asks for them", async () => {
    await putRight();
    type("Their email address", "ada.home@client.example");
    stored = { ...stored, candidates: [bea] };
    fireEvent(window, new Event("online"));
    await waitFor(() => { expect(reads).toBe(2); });
    press("Not now");
    press("Put the address right");
    type("Their email address", "ada.home@client.example");
    stored = { ...stored, participants: [...stored.participants, person({ name: "Cal Client", email: "cal@client.example" })] };
    fireEvent(window, new Event("online"));
    await waitFor(() => { expect(row("Cal Client")).toBeTruthy(); });
    fireEvent.click(within(row("Cal Client")).getByRole("button", { name: "Put the address right" }));
    expect(unsentWordsNamed(fiona.id)).toEqual(["who to let in to an event"]);
    stored = { ...stored, participants: stored.participants.map((one) => (one.name === "Ada Cleint" ? { ...one, takenUp: true, takenUpAt: NOW.toISOString() } : one)) };
    fireEvent(window, new Event("online"));
    await waitFor(() => { expect(unsentWordsNamed(fiona.id)).toEqual([]); });
    expect(screen.getByRole("form", { name: "Put Cal Client’s address right" })).toBeTruthy();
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

describe("what else a colleague can count on", () => {
  /** The next press is answered when the case says so. */
  const held = (): (() => void) => {
    let answer: () => void = () => undefined;
    hold = new Promise((resolve) => { answer = resolve; });
    return () => { answer(); };
  };

  it("tells somebody who went on while it was being sent that the letter did not go, and not as good news", async () => {
    const { unmount } = show();
    fireEvent.click(await screen.findByRole("button", { name: "Let somebody else in" }));
    type("Their email address", "cal@example.test");
    const answer = held();
    letterComes = REFUSED;
    press(LET_IN);
    unmount();
    answer();
    await waitFor(() => { expect(toasts()).toHaveLength(1); }, { timeout: 10_000 });
    expect(useToastStore.getState().toasts.map((toast) => toast.type)).toEqual(["error"]);
  });

  it("where the browser copies nothing at all, it says to copy the address by hand", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    stored = { ...stored, participants: [person({ letter: SENT })] };
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Copy the address" }));
    await says("It could not be copied here: select it and copy it by hand.");
    expect(screen.queryByText("The address is copied.")).toBeNull();
  });

  it("an address put right without an answer, and the right one let in by a colleague meanwhile: with the wrong one still on the list it is not said to be done", async () => {
    stored = { ...stored, candidates: [], participants: [person({ email: "aad@example.test", letter: REFUSED })] };
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Put the address right" }));
    await screen.findByRole("form", { name: "Put Ada Client’s address right" });
    type("Their email address", "ada@client.example");
    stored = { ...stored, participants: [person({ email: "ada@client.example" }), ...stored.participants] };
    nextPress = "never arrives";
    press("Put it right and send the letter");
    await waitFor(() => { expect(panel().querySelectorAll("[data-person]")).toHaveLength(2); });
    await says(/^No answer came/);
    expect(screen.getByRole("form")).toBeTruthy();
  });

  it("the next colleague at the same screen reads nothing of what the one before was told", async () => {
    await opened();
    press(LET_IN);
    await says("Ada Client was let in.");
    act(() => { signIn({ ...fiona, id: "00000000-0000-4000-8000-0000000000ab", name: "Gordon Office", email: "gordon@example.test" }); });
    await waitFor(() => { expect(row("Ada Client")).toBeTruthy(); });
    expect(screen.queryByText("Ada Client was let in.")).toBeNull();
  });

  it("while it is being sent, Not now puts nothing away", async () => {
    await opened();
    const answer = held();
    press(LET_IN);
    await screen.findByRole("button", { name: "Letting them in…" });
    press("Not now");
    expect(screen.getByRole("form")).toBeTruthy();
    answer();
    await says("Ada Client was let in.");
  });

  it("whoever has gone on to something else keeps the keyboard when the answer comes", async () => {
    show("", <input aria-label="Elsewhere" />);
    fireEvent.click(await screen.findByRole("button", { name: "Let Ada Client in" }));
    await screen.findByRole("form");
    const answer = held();
    press(LET_IN);
    const elsewhere = screen.getByRole("textbox", { name: "Elsewhere" });
    act(() => { elsewhere.focus(); });
    answer();
    await says("Ada Client was let in.");
    expect(document.activeElement).toBe(elsewhere);
  });

  it("a link about the client opens no form where somebody is in already", async () => {
    stored = { ...stored, candidates: [bea], participants: [person()] };
    show("#client-page");
    await screen.findByRole("button", { name: "Let Bea Partner in" });
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("an address is judged once it has been left, and not while it is being typed", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Let somebody else in" }));
    type("Their email address", "cal@");
    expect(screen.queryByText("This is not a whole email address yet.")).toBeNull();
    fireEvent.blur(box("Their email address"));
    expect(screen.getByText("This is not a whole email address yet.")).toBeTruthy();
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

  it("nothing heard and nothing read, a refusal the next time says why, and that nobody can tell about the first", async () => {
    const question = await asked();
    const off = async (how: Next): Promise<void> => {
      await waitFor(() => { expect(within(question).getByRole("button", { name: "Take them off" }).getAttribute("aria-disabled")).toBe("false"); });
      nextPress = how;
      failReads = 1;
      fireEvent.click(within(question).getByRole("button", { name: "Take them off" }));
    };
    await off("never arrives");
    await says(/^No answer came, so nobody can tell yet whether they were taken off\./u);
    await off("signed out");
    await says("Your sign-in has expired, so this press did nothing. Sign in again in another tab, then press Take them off. Nobody can tell yet whether the press before took them off.");
    // Read since, the list knows: they are still there.
    fireEvent(window, new Event("online"));
    await says("No answer came, and they can still open the page. Press again: it does no harm.");
    await off("signed out");
    await says("Your sign-in has expired, so nobody was taken off. Sign in again in another tab, then press Take them off.");
  });

  it("an event that was called off lets nobody in, and whoever is there can still be taken off", async () => {
    stored = { ...stored, goingAhead: false, participants: [person({ letter: { ...REFUSED, canSendAgain: false } })] };
    show();
    await says("This event is not going ahead, so nobody new is let in and no letter goes. Whoever is here can open the page until you take them off.");
    expect(within(panel()).getAllByRole("button").map((one) => one.textContent)).toEqual(["Take them off"]);
    expect(panel().textContent).not.toContain(PAGE);
  });
});
