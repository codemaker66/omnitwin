import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EVENT_NUMBERS_CHANGED_SINCE_SEEN, EVENT_NUMBER_FIELDS, UpdateEventSchema, eventNumbersChangedSinceSeen,
  type EventNumbers, type EventNumbersReading,
} from "@omnitwin/types";
import { forgetUnsentWords, unsentWordsNamed } from "../../../../lib/unsent-words.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { noticesBelongTo, useToastStore } from "../../../../stores/toast-store.js";
import { GuestNumbers } from "../GuestNumbers.js";

// ---------------------------------------------------------------------------
// An event's guest numbers changed on a desk. The API behind these cases keeps
// one event and refuses, writes and answers by the shared rules the real one
// uses (updateEventCore), so a form that forgot to say what it saw, or read the
// wrong part of the answer, fails here.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-00000000a001";
const EVENT = "00000000-0000-4000-8000-00000000e001";
const DEAL = "00000000-0000-4000-8000-0000000000d1";
const DINNER = "00000000-0000-4000-8000-0000000000f1";

const elaine: AuthUser = { id: "00000000-0000-4000-8000-0000000000aa", name: "Elaine", email: "elaine@example.test", role: "staff", platformRole: "none", venueId: VENUE };
const signIn = (user: AuthUser | null): void => {
  useAuthStore.setState({ user, isAuthenticated: user !== null, isLoading: false });
  // As the store does when it has confirmed who is there: a notice about somebody's work is shown to them alone.
  noticesBelongTo(user?.id ?? null);
};

let stored: EventNumbers;
let sent: unknown[];
let reads: number;
/** What happens to the next change: written and answered, written with its answer lost, lost on the way, never answered, refused, met by another write, or refused over a colleague's number that is not told. */
let nextSave: "answers" | "answer lost" | "never arrives" | "silence" | "signed out" | "forbidden" | "met another" | "changed, not told";
let nextRead: "answers" | "fails";
let holdSave: Promise<void> | null;
/** What the deal says while it says another number than its event; undefined while the two are one. */
let dealSays: number | null | undefined;

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function reading(): EventNumbersReading {
  return {
    numbers: stored,
    follows: {
      deal: { id: DEAL, name: "Sinclair wedding", guests: dealSays === undefined ? stored.headcountExpected : dealSays },
      enquiries: [],
      phases: [{ id: DINNER, name: "Dinner", guests: stored.headcountExpected }],
    },
    keeps: { phases: [], proposals: [{ id: DEAL, name: "Sinclair wedding", guests: 120, version: 1 }], layouts: [] },
  };
}

async function api(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = new URL(input instanceof Request ? input.url : input).pathname;
  if (path === `/events/${EVENT}/numbers` && (init?.method ?? "GET") === "GET") {
    reads += 1;
    if (nextRead === "fails") { nextRead = "answers"; throw new TypeError("Failed to fetch"); }
    return json(200, { data: reading() });
  }
  if (path !== `/events/${EVENT}` || init?.method !== "PATCH") throw new Error(`not served here: ${String(init?.method)} ${path}`);
  const body: unknown = JSON.parse(init.body as string);
  sent.push(body);
  const how = nextSave;
  nextSave = "answers";
  if (holdSave !== null) {
    await holdSave;
    // A change called off before it got there is not asked again by the browser.
    if (init.signal?.aborted === true) throw new DOMException("The operation was aborted.", "AbortError");
  }
  if (how === "signed out") return json(401, { error: "Unauthorized", code: "UNAUTHORIZED" });
  if (how === "forbidden") return json(403, { error: "Insufficient permissions", code: "FORBIDDEN" });
  if (how === "met another") return json(409, { error: "Someone else changed this at the same moment. Please try again.", code: "RETRY" });
  if (how === "changed, not told") return json(409, { error: "These numbers have changed", code: EVENT_NUMBERS_CHANGED_SINCE_SEEN });
  if (how === "never arrives") throw new TypeError("Failed to fetch");
  if (how === "silence") return new Promise(() => undefined);
  const { seen = {}, ...given } = UpdateEventSchema.parse(body);
  const fields = eventNumbersChangedSinceSeen(stored, seen, given);
  if (fields.length > 0) {
    return json(409, { error: "These numbers have changed", code: EVENT_NUMBERS_CHANGED_SINCE_SEEN, details: { fields, numbers: stored } });
  }
  const was = stored.headcountExpected;
  stored = Object.fromEntries(EVENT_NUMBER_FIELDS.map((field) => [field, given[field] === undefined ? stored[field] : given[field]])) as EventNumbers;
  const now = stored.headcountExpected;
  // The deal takes the number that was sent, also when it is the one the event had.
  const held = dealSays === undefined ? was : dealSays;
  if (typeof given.headcountExpected === "number") dealSays = undefined;
  if (how === "answer lost") throw new TypeError("Failed to fetch");
  const moved = was === now ? null : { id: DEAL, was, now };
  return json(200, {
    data: { id: EVENT },
    numbers: { ...stored, carried: { deal: typeof given.headcountExpected !== "number" || held === now ? null : { id: DEAL, was: held, now }, enquiries: [], phases: moved === null ? [] : [{ ...moved, id: DINNER, name: "Dinner" }] } },
  });
}

beforeEach(() => {
  stored = { headcountExpected: 120, headcountGuaranteed: 100, headcountSetFor: null };
  sent = [];
  reads = 0;
  nextSave = "answers";
  nextRead = "answers";
  holdSave = null;
  dealSays = undefined;
  vi.stubGlobal("fetch", vi.fn(api));
  signIn(elaine);
});
afterEach(() => {
  cleanup();
  forgetUnsentWords();
  noticesBelongTo(null);
  useToastStore.setState({ toasts: [] });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const box = (name: string): HTMLInputElement => screen.getByRole("textbox", { name });
const type = (name: string, text: string): void => { fireEvent.change(box(name), { target: { value: text } }); };
const press = (name: string): void => { fireEvent.click(screen.getByRole("button", { name })); };
type OnNumbers = Parameters<typeof GuestNumbers>[0]["onNumbers"];
const place = (onNumbers: OnNumbers = () => undefined) =>
  render(<GuestNumbers eventId={EVENT} venueId={VENUE} eventName="Sinclair wedding" guests={120} onNumbers={onNumbers} />);

async function opened(onNumbers?: OnNumbers): Promise<ReturnType<typeof render>> {
  const shown = place(onNumbers);
  press("Change the guest numbers");
  await screen.findByRole("textbox", { name: "Expected" });
  return shown;
}

describe("who is offered it", () => {
  it.each([
    ["a hallkeeper", { ...elaine, role: "hallkeeper" }],
    ["the sales team", { ...elaine, role: "sales" }],
    ["another venue's staff", { ...elaine, venueId: "00000000-0000-4000-8000-00000000a002" }],
    ["nobody signed in", null],
  ])("is not offered to %s", (_who, user) => {
    signIn(user);
    const { container } = place();
    expect(container.innerHTML).toBe("");
    expect(reads).toBe(0);
  });

  it.each([
    ["the venue's administrator", { ...elaine, role: "admin" }],
    ["a Venviewer administrator, who belongs to no venue", { ...elaine, role: "planner", platformRole: "admin" as const, venueId: null }],
  ])("is offered to %s", (_who, user) => {
    signIn(user);
    place();
    expect(screen.getByRole("button", { name: "Change the guest numbers" })).toBeTruthy();
  });

  it("is not offered on a record without an event", () => {
    const { container } = render(<GuestNumbers eventId={null} venueId={VENUE} eventName="A call" guests={null} onNumbers={() => undefined} />);
    expect(container.innerHTML).toBe("");
  });

  it("reads nothing until it is asked for", () => {
    place();
    expect(screen.getByRole("button", { name: "Change the guest numbers" })).toBeTruthy();
    expect(reads).toBe(0);
  });
});

describe("changing the numbers", () => {
  it("shows the three, says what follows and what keeps its own, and gives them once", async () => {
    const onNumbers = vi.fn<OnNumbers>();
    await opened(onNumbers);
    await waitFor(() => { expect(document.activeElement).toBe(box("Expected")); });
    // The page shows the event's own number: there is nothing to tell it.
    expect(onNumbers).not.toHaveBeenCalled();
    expect([box("Expected").value, box("Guaranteed").value, box("Room set for").value]).toEqual(["120", "100", ""]);
    expect(screen.queryByText("Changes with it")).toBeNull();

    type("Expected", "130");
    const follow = screen.getByText("Changes with it").parentElement ?? document.body;
    expect(within(follow).getByText("The deal").parentElement?.textContent).toBe("The deal120 to 130");
    expect(within(follow).getByText("Dinner").parentElement?.textContent).toBe("Dinner120 to 130");
    expect(screen.getByText("The proposal “Sinclair wedding” was sent with 120. The client goes on seeing that until you send another version.")).toBeTruthy();
    expect(screen.getByText("The floor will be asked to acknowledge it.")).toBeTruthy();

    press("Save the numbers");
    expect(await screen.findByText("Saved: 130 expected and 100 guaranteed. The deal and Dinner now say 130. The floor is asked to acknowledge it.")).toBeTruthy();
    expect(sent).toEqual([{ headcountExpected: 130, seen: { headcountExpected: 120 } }]);
    expect(onNumbers).toHaveBeenCalledTimes(1);
    expect(onNumbers.mock.calls[0]?.[0]).toMatchObject({ headcountExpected: 130 });
    expect(onNumbers.mock.calls[0]?.[1]).toBe(130);
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change the guest numbers" })); });
  });

  it("says before a Save of the number guaranteed that a proposal already sent keeps its own", async () => {
    await opened();
    type("Guaranteed", "110");
    expect(screen.getByText("Stays as it is").parentElement?.textContent)
      .toBe("Stays as it isThe proposal “Sinclair wedding” was sent with 120. The client goes on seeing that until you send another version.");
    expect(screen.queryByText("Changes with it")).toBeNull();
    type("Guaranteed", "120");
    expect(screen.queryByText("Stays as it is")).toBeNull();
  });

  it("does not say that the deal took a number that it keeps to itself", async () => {
    const onNumbers = vi.fn<OnNumbers>();
    await opened(onNumbers);
    type("Room set for", "125");
    press("Save the numbers");
    await screen.findByText("Saved: 120 expected, 100 guaranteed and room set for 125. The floor is asked to acknowledge it.");
    expect(onNumbers.mock.calls).toEqual([[expect.objectContaining({ headcountSetFor: 125 }), null]]);
  });

  it("tells a page that shows an older number, as soon as the numbers have been read", async () => {
    stored = { ...stored, headcountExpected: 140 };
    const onNumbers = vi.fn<OnNumbers>();
    await opened(onNumbers);
    expect(box("Expected").value).toBe("140");
    expect(onNumbers.mock.calls).toEqual([[stored, null]]);
  });

  it("sends one change for two quick presses", async () => {
    let letGo = (): void => undefined;
    holdSave = new Promise((resolve) => { letGo = resolve; });
    await opened();
    type("Expected", "130");
    press("Save the numbers");
    const saving = await screen.findByRole("button", { name: "Saving the numbers…" });
    fireEvent.click(saving);
    press("Discard the change");
    type("Expected", "999");
    expect(box("Expected").value).toBe("130");
    letGo();
    await screen.findByText(/^Saved: 130 expected/u);
    expect(sent).toHaveLength(1);
  });

  it("keeps a wrong figure in its box, says what is wrong with it and sends nothing", async () => {
    await opened();
    // The form opened with the keyboard in the first box: the wrong one is another.
    await waitFor(() => { expect(document.activeElement).toBe(box("Expected")); });
    type("Guaranteed", "about 80");
    expect(screen.queryByText("Write whole guests in figures, such as 120.")).toBeNull();
    press("Save the numbers");
    expect(screen.getByText("Write whole guests in figures, such as 120.")).toBeTruthy();
    expect(box("Guaranteed").getAttribute("aria-invalid")).toBe("true");
    expect(box("Expected").getAttribute("aria-invalid")).toBe("false");
    expect(box("Guaranteed").value).toBe("about 80");
    expect(document.activeElement).toBe(box("Guaranteed"));
    expect(sent).toEqual([]);
  });

  it("puts the form away with Escape and keeps what was typed, and the panel around it stays open", async () => {
    const around = vi.fn();
    render(<div onKeyDown={around}><GuestNumbers eventId={EVENT} venueId={VENUE} eventName="Sinclair wedding" guests={120} onNumbers={() => undefined} /></div>);
    press("Change the guest numbers");
    await screen.findByRole("textbox", { name: "Expected" });
    type("Expected", "130");
    fireEvent.keyDown(box("Expected"), { key: "Escape" });
    expect(around).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("What you typed is kept here. It is not saved yet.")).toBeTruthy();
    press("Go on with the guest numbers");
    expect((await screen.findByRole<HTMLInputElement>("textbox", { name: "Expected" })).value).toBe("130");
    expect(sent).toEqual([]);
  });

  it("lets go of what was typed only when asked to", async () => {
    await opened();
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
    type("Expected", "130");
    press("Discard the change");
    expect(screen.getByRole("button", { name: "Change the guest numbers" })).toBeTruthy();
    expect(unsentWordsNamed(elaine.id)).toEqual([]);
  });
});

describe("where the keyboard goes when the form folds away", () => {
  it("keeps the button in sight while the page still moves, until the person moves it themselves", async () => {
    const shown: Element[] = [];
    const show = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) { shown.push(this); });
    let glides = true;
    const glide = (): void => { if (glides) { fireEvent.scroll(document); requestAnimationFrame(glide); } };
    try {
      await opened();
      type("Expected", "130");
      press("Save the numbers");
      glide();
      await screen.findByText(/^Saved: 130 expected/u);
      const button = screen.getByRole("button", { name: "Change the guest numbers" });
      // At once, and at each move after.
      await waitFor(() => { expect(shown.filter((one) => one === button).length).toBeGreaterThan(2); });
      expect(document.activeElement).toBe(button);
      fireEvent.wheel(document.body);
      shown.length = 0;
      fireEvent.scroll(document);
      expect(shown).toEqual([]);
    } finally {
      glides = false;
      show.mockRestore();
    }
  });
});

describe("on a deal that says another number than its event", () => {
  const APART = "The event says 120, the deal 110. Save the numbers to bring them together.";
  const place110 = async (onNumbers: OnNumbers = () => undefined): Promise<void> => {
    dealSays = 110;
    render(<GuestNumbers eventId={EVENT} venueId={VENUE} eventName="Sinclair wedding" guests={110} onNumbers={onNumbers} />);
    press("Change the guest numbers");
    await screen.findByRole("textbox", { name: "Expected" });
  };

  it("says both, and brings the deal along with one Save, which asks nobody on the floor", async () => {
    const onNumbers = vi.fn<OnNumbers>();
    await place110(onNumbers);
    expect(screen.getByText(APART)).toBeTruthy();
    expect(screen.getByText("The deal").nextElementSibling?.textContent).toBe("110 to 120");
    expect(screen.queryByText("Dinner")).toBeNull();
    expect(screen.queryByText("The floor will be asked to acknowledge it.")).toBeNull();
    press("Save the numbers");
    expect(await screen.findByText("Saved: 120 expected and 100 guaranteed. The deal now says 120.")).toBeTruthy();
    expect(sent).toEqual([{ headcountExpected: 120, seen: { headcountExpected: 120 } }]);
    expect(onNumbers).toHaveBeenLastCalledWith(expect.objectContaining({ headcountExpected: 120 }), 120);
  });

  it("leaves it as it is when the form is closed, and keeps nothing for later", async () => {
    await place110();
    press("Close");
    expect(await screen.findByRole("button", { name: "Change the guest numbers" })).toBeTruthy();
    expect(sent).toEqual([]);
    expect(unsentWordsNamed(elaine.id)).toEqual([]);
  });

  it("brings it along with another of the three, and then asks the floor", async () => {
    await place110();
    type("Guaranteed", "105");
    expect(screen.getByText("The floor will be asked to acknowledge it.")).toBeTruthy();
    press("Save the numbers");
    expect(await screen.findByText("Saved: 120 expected and 105 guaranteed. The deal now says 120. The floor is asked to acknowledge it.")).toBeTruthy();
    expect(sent).toEqual([{ headcountGuaranteed: 105, headcountExpected: 120, seen: { headcountGuaranteed: 100, headcountExpected: 120 } }]);
  });

  it("says nothing of it over a new number, which the list of what changes with it covers", async () => {
    await place110();
    type("Expected", "130");
    expect(screen.queryByText(APART)).toBeNull();
    expect(screen.getByText("The deal").nextElementSibling?.textContent).toBe("110 to 130");
  });

  it("does not say that the deal was brought along when the Save never arrived, and does when it did", async () => {
    await place110();
    nextSave = "never arrives";
    press("Save the numbers");
    expect(await screen.findByText(/^No answer came, and the numbers stand as they were\./u)).toBeTruthy();
    expect(screen.getByText(APART)).toBeTruthy();
    nextSave = "answer lost";
    press("Save the numbers");
    expect(await screen.findByText("Saved: 120 expected and 100 guaranteed.")).toBeTruthy();
    expect(dealSays).toBeUndefined();
  });

  it("says that the event has no number yet, and what the deal says", async () => {
    stored = { ...stored, headcountExpected: null };
    await place110();
    expect(screen.getByText("The event has no number of its own yet. The deal says 110.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });
});

describe("when it goes wrong", () => {
  it("says that the numbers could not be read, and reads them on the next press", async () => {
    nextRead = "fails";
    place();
    press("Change the guest numbers");
    expect((await screen.findByRole("alert")).textContent).toBe("The guest numbers could not be read. Nothing has been changed.");
    // The button that was pressed is gone: the keyboard goes to the one that tries again.
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Try again" })); });
    press("Try again");
    expect(await screen.findByRole("textbox", { name: "Expected" })).toBeTruthy();
  });

  it("shows a colleague's number beside the one typed, and waits until the person has said which", async () => {
    const onNumbers = vi.fn<OnNumbers>();
    await opened(onNumbers);
    type("Expected", "130");
    type("Guaranteed", "110");
    stored = { ...stored, headcountExpected: 140 };
    press("Save the numbers");
    const question = await screen.findByTestId("saved-or-yours");
    expect(within(question).getByText("These numbers were changed after you opened them, so nothing was saved.")).toBeTruthy();
    expect(within(question).getByText("Saved now").nextElementSibling?.textContent).toBe("140");
    expect(within(question).getByText("Yours").nextElementSibling?.textContent).toBe("130");
    expect(onNumbers.mock.calls).toEqual([[stored, null]]);
    // Nothing goes over words nobody has settled.
    press("Save the numbers");
    expect(sent).toHaveLength(1);

    press("Keep mine: Expected");
    await waitFor(() => { expect(document.activeElement).toBe(box("Expected")); });
    expect(box("Guaranteed").value).toBe("110");
    press("Save the numbers");
    await screen.findByText(/^Saved: 130 expected and 110 guaranteed/u);
    expect(sent[1]).toEqual({ headcountExpected: 130, headcountGuaranteed: 110, seen: { headcountExpected: 140, headcountGuaranteed: 100 } });
  });

  it("takes the saved number when the person says so", async () => {
    await opened();
    type("Expected", "130");
    stored = { ...stored, headcountExpected: 140 };
    press("Save the numbers");
    fireEvent.click(await screen.findByRole("button", { name: "Use what is saved: Expected" }));
    expect(box("Expected").value).toBe("140");
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });

  it("finds out by reading that a change whose answer was lost was saved, and does not send it again", async () => {
    const onNumbers = vi.fn<OnNumbers>();
    await opened(onNumbers);
    type("Expected", "130");
    nextSave = "answer lost";
    press("Save the numbers");
    expect(await screen.findByText("Saved: 130 expected and 100 guaranteed. The floor is asked to acknowledge it.")).toBeTruthy();
    expect(sent).toHaveLength(1);
    expect(onNumbers.mock.calls).toEqual([[stored, 130]]);
  });

  it("says that nothing has moved when a change never arrived, and the next press saves it", async () => {
    await opened();
    type("Expected", "130");
    nextSave = "never arrives";
    press("Save the numbers");
    expect(await screen.findByText("No answer came, and the numbers stand as they were. Save them again: unchanged, it goes once.")).toBeTruthy();
    expect(box("Expected").value).toBe("130");
    press("Save the numbers");
    await screen.findByText(/^Saved: 130 expected/u);
  });

  /** A Save with no answer, and the numbers that would tell what became of it unread. */
  async function inDoubt(how: "answer lost" | "never arrives", onNumbers?: OnNumbers): Promise<void> {
    await opened(onNumbers);
    type("Expected", "130");
    nextSave = how;
    nextRead = "fails";
    press("Save the numbers");
    await screen.findByText("No answer came, so nobody can say whether the numbers were saved. Save them again: unchanged, it goes once.");
  }
  const pressEscape = (): void => { fireEvent.keyDown(box("Expected"), { key: "Escape" }); };

  it("claims neither when the numbers cannot be read either", async () => {
    await inDoubt("answer lost");
    // Put away and opened again, it finds them saved.
    pressEscape();
    expect(screen.getByText("What you typed is kept here. Nobody can say yet whether your earlier Save went through.")).toBeTruthy();
    press("Go on with the guest numbers");
    expect(await screen.findByText("What you typed is what is saved now.")).toBeTruthy();
    expect(sent).toHaveLength(1);
  });

  it("hands the number of a Save in doubt to the page once it is found saved", async () => {
    const onNumbers = vi.fn<OnNumbers>();
    await inDoubt("answer lost", onNumbers);
    pressEscape();
    press("Go on with the guest numbers");
    await screen.findByText("What you typed is what is saved now.");
    expect(onNumbers.mock.calls).toEqual([[stored, 130]]);
  });

  it("asks which it is to be when the old number is put back after a Save that was saved unheard", async () => {
    await inDoubt("answer lost");
    type("Expected", "120");
    press("Save the numbers");
    expect(await screen.findByText("No answer came, and these numbers have changed since. What is saved now stands beside yours.")).toBeTruthy();
    expect(screen.getByText("Saved now").nextElementSibling?.textContent).toBe("130");
    press("Keep mine: Expected");
    press("Save the numbers");
    await screen.findByText(/^Saved: 120 expected/u);
    expect(sent[1]).toEqual({ headcountExpected: 120, seen: { headcountExpected: 130 } });
  });

  it("asks it too when another number goes with the old one", async () => {
    await inDoubt("answer lost");
    type("Expected", "120");
    type("Guaranteed", "110");
    press("Save the numbers");
    expect(await screen.findByRole("button", { name: "Keep mine: Expected" })).toBeTruthy();
    expect(box("Guaranteed").value).toBe("110");
    expect(sent).toHaveLength(1);
  });

  it("says how the numbers stand when the old one is put back after a Save that never arrived", async () => {
    await inDoubt("never arrives");
    type("Expected", "120");
    press("Save the numbers");
    expect(await screen.findByText("No answer came to your earlier Save. These are the numbers as they stand now.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
    expect(sent).toHaveLength(1);
  });

  it("keeps a Save in doubt for them when it is put away with the old number in the box", async () => {
    await inDoubt("answer lost");
    type("Expected", "120");
    pressEscape();
    expect(screen.getByText("What you typed is kept here. Nobody can say yet whether your earlier Save went through.")).toBeTruthy();
    expect(unsentWordsNamed(elaine.id)).toEqual(["an event's guest numbers"]);
    expect(screen.getByRole("button", { name: "Go on with the guest numbers" })).toBeTruthy();
  });

  it("lets go of what was typed after a Save in doubt, and says that the Save is still in doubt", async () => {
    await inDoubt("answer lost");
    press("Discard the change");
    expect(screen.getByText("Nobody can say yet whether your earlier Save went through. Open the guest numbers again to see how they stand.")).toBeTruthy();
    press("Change the guest numbers");
    expect((await screen.findByRole<HTMLInputElement>("textbox", { name: "Expected" })).value).toBe("130");
  });

  it("does not say that nothing has changed when it is opened again and still cannot read them", async () => {
    await inDoubt("answer lost");
    pressEscape();
    nextRead = "fails";
    press("Go on with the guest numbers");
    expect(await screen.findByText("The guest numbers could not be read, so nobody can say yet whether what you typed was saved.")).toBeTruthy();
    press("Try again");
    expect(await screen.findByText("What you typed is what is saved now.")).toBeTruthy();
  });

  it.each([
    ["signed out", "Session expired — please sign in again. Nobody can say yet whether your earlier Save went through."],
    ["forbidden", "Your account may not change this event's numbers. Nobody can say yet whether your earlier Save went through."],
    ["met another", "Someone else changed this at the same moment. Please try again. Nobody can say yet whether your earlier Save went through."],
  ] as const)("claims neither when the second press is refused (%s) and the numbers still cannot be read", async (how, words) => {
    await inDoubt("answer lost");
    nextSave = how;
    nextRead = "fails";
    press("Save the numbers");
    expect(await screen.findByText(words)).toBeTruthy();
    expect(stored.headcountExpected).toBe(130);
    pressEscape();
    expect(screen.getByText("What you typed is kept here. Nobody can say yet whether your earlier Save went through.")).toBeTruthy();
  });

  it("finds the first press saved when the second is refused and the numbers can be read", async () => {
    const onNumbers = vi.fn<OnNumbers>();
    await inDoubt("answer lost", onNumbers);
    nextSave = "signed out";
    press("Save the numbers");
    expect(await screen.findByText("Saved: 130 expected and 100 guaranteed. The floor is asked to acknowledge it.")).toBeTruthy();
    expect(onNumbers.mock.calls).toEqual([[stored, 130]]);
  });

  it("says that nothing was saved once the numbers have been read and stand as they were", async () => {
    await inDoubt("never arrives");
    nextSave = "met another";
    press("Save the numbers");
    expect(await screen.findByText("Nothing was saved. Someone else changed this at the same moment. Please try again.")).toBeTruthy();
    pressEscape();
    expect(screen.getByText("What you typed is kept here. It is not saved yet.")).toBeTruthy();
  });

  it("shows what is saved beside what is typed when the second press is refused and the numbers have moved", async () => {
    await inDoubt("never arrives");
    stored = { ...stored, headcountExpected: 140 };
    nextSave = "met another";
    press("Save the numbers");
    expect(await screen.findByText(
      "Someone else changed this at the same moment. Please try again. These numbers have changed since you typed yours. Both are shown.",
    )).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep mine: Expected" })).toBeTruthy();
  });

  // The first press was saved after all, and more was typed since: some of it is saved and some is not.
  it.each([
    ["opened again", "No answer came, and these numbers have changed since. What is not saved yet is still as you typed it."],
    ["refused", "Someone else changed this at the same moment. Please try again. These numbers have changed since you typed yours. What is not saved yet is still as you typed it."],
  ] as const)("does not say that nothing was saved, nor that nothing moved, when part of it was (%s)", async (next, words) => {
    await inDoubt("answer lost");
    type("Room set for", "150");
    if (next === "refused") {
      nextSave = "met another";
      press("Save the numbers");
    } else {
      pressEscape();
      press("Go on with the guest numbers");
    }
    expect(await screen.findByText(words)).toBeTruthy();
    expect([box("Expected").value, box("Room set for").value]).toEqual(["130", "150"]);
  });

  it("does not say that nothing was saved when another number is typed over a Save in doubt that was", async () => {
    await inDoubt("answer lost");
    type("Expected", "135");
    press("Save the numbers");
    expect(await screen.findByText("These numbers have changed since you typed yours. Both are shown.")).toBeTruthy();
    expect(screen.getByText("Saved now").nextElementSibling?.textContent).toBe("130");
  });

  it("says what it finds when a Save in doubt is opened again and never arrived", async () => {
    await inDoubt("never arrives");
    pressEscape();
    press("Go on with the guest numbers");
    expect(await screen.findByText("No answer came, and the numbers stand as they were. Save them again: unchanged, it goes once.")).toBeTruthy();
    pressEscape();
    expect(screen.getByText("What you typed is kept here. It is not saved yet.")).toBeTruthy();
  });

  it("waits no longer than its limit for an answer that never comes", async () => {
    await opened();
    // Only the waiting is faked: an answer is read in the browser's own time.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    type("Expected", "130");
    nextSave = "silence";
    press("Save the numbers");
    await act(async () => { await vi.advanceTimersByTimeAsync(34_000); });
    expect(screen.getByRole("button", { name: "Saving the numbers…" })).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    vi.useRealTimers();
    await waitFor(() => {
      expect(screen.getByText("No answer came, and the numbers stand as they were. Save them again: unchanged, it goes once.")).toBeTruthy();
    });
  });

  it("calls off a change that it no longer waits for, so that what it says of the numbers stays so", async () => {
    let letGo = (): void => undefined;
    holdSave = new Promise((resolve) => { letGo = resolve; });
    await opened();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    type("Expected", "130");
    press("Save the numbers");
    await act(async () => { await vi.advanceTimersByTimeAsync(36_000); });
    vi.useRealTimers();
    await screen.findByText("No answer came, and the numbers stand as they were. Save them again: unchanged, it goes once.");
    // The line comes back, and the browser would ask again what was still open.
    letGo();
    await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); });
    expect(sent).toHaveLength(1);
    expect(stored.headcountExpected).toBe(120);
  });

  it("does not say that no answer came when a colleague's number was in the way and cannot be read", async () => {
    await opened();
    type("Expected", "130");
    nextSave = "changed, not told";
    nextRead = "fails";
    press("Save the numbers");
    expect(await screen.findByText(
      "These numbers were changed after you opened them, so nothing was saved. They could not be read again: save them again in a moment.",
    )).toBeTruthy();
    pressEscape();
    expect(screen.getByText("What you typed is kept here. It is not saved yet.")).toBeTruthy();
  });

  it("says plainly when the account may not change them", async () => {
    await opened();
    type("Expected", "130");
    nextSave = "forbidden";
    press("Save the numbers");
    expect(await screen.findByText("Your account may not change this event's numbers. Nothing was saved.")).toBeTruthy();
    expect(box("Expected").value).toBe("130");
  });

  it("keeps what was typed when it met another write at the same moment, and the next press saves it", async () => {
    await opened();
    type("Expected", "130");
    nextSave = "met another";
    press("Save the numbers");
    expect(await screen.findByText("Nothing was saved. Someone else changed this at the same moment. Please try again.")).toBeTruthy();
    expect(box("Expected").value).toBe("130");
    // It was answered, so it is not said to be unheard of, and nothing is read again.
    expect(reads).toBe(1);
    press("Save the numbers");
    expect(await screen.findByText(/^Saved: 130 expected/u)).toBeTruthy();
    expect(sent).toHaveLength(2);
  });
});

describe("what is typed and what is saved, seen from the person at the form", () => {
  it("keeps a figure that cannot be read in a box that was empty, and names it at Sign Out", async () => {
    await opened();
    type("Room set for", "about 80");
    fireEvent.keyDown(box("Room set for"), { key: "Escape" });
    expect(screen.getByText("What you typed is kept here. It is not saved yet.")).toBeTruthy();
    expect(unsentWordsNamed(elaine.id)).toEqual(["an event's guest numbers"]);
    press("Go on with the guest numbers");
    expect((await screen.findByRole<HTMLInputElement>("textbox", { name: "Room set for" })).value).toBe("about 80");
    expect(sent).toEqual([]);
  });

  it("says that the event is gone, and keeps what was typed", async () => {
    await opened();
    type("Expected", "130");
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => init?.method === "PATCH" ? json(404, { error: "Event not found", code: "NOT_FOUND" }) : api(input, init)));
    press("Save the numbers");
    expect(await screen.findByText("This event is no longer there, so nothing was saved.")).toBeTruthy();
    expect(box("Expected").value).toBe("130");
  });

  it("shows a Save still on its way as such to somebody who comes back, also when the numbers can be read", async () => {
    let letGo = (): void => undefined;
    holdSave = new Promise((resolve) => { letGo = resolve; });
    const { unmount } = await opened();
    type("Expected", "130");
    press("Save the numbers");
    await screen.findByRole("button", { name: "Saving the numbers…" });
    unmount();
    place();
    press("Go on with the guest numbers");
    expect(await screen.findByRole("textbox", { name: "Expected" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving the numbers…" })).toBeTruthy();
    expect(box("Expected").readOnly).toBe(true);
    letGo();
    expect(await screen.findByRole("button", { name: "Change the guest numbers" })).toBeTruthy();
    expect(sent).toHaveLength(1);
  });

  it("gives the keyboard back to the button when the form is put away", async () => {
    await opened();
    await waitFor(() => { expect(document.activeElement).toBe(box("Expected")); });
    type("Expected", "130");
    fireEvent.keyDown(box("Expected"), { key: "Escape" });
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Go on with the guest numbers" })); });
  });

  it("leaves the keyboard with somebody who has gone on to another box by the time it is saved", async () => {
    let letGo = (): void => undefined;
    holdSave = new Promise((resolve) => { letGo = resolve; });
    await opened();
    type("Expected", "130");
    press("Save the numbers");
    await screen.findByRole("button", { name: "Saving the numbers…" });
    const elsewhere = document.createElement("input");
    document.body.append(elsewhere);
    try {
      elsewhere.focus();
      letGo();
      await screen.findByRole("button", { name: "Change the guest numbers" });
      await new Promise((resolve) => { setTimeout(resolve, 50); });
      expect(document.activeElement).toBe(elsewhere);
    } finally {
      elsewhere.remove();
    }
  });

  it("is not put away by Escape in the middle of a Save, so that what became of it is said", async () => {
    let letGo = (): void => undefined;
    holdSave = new Promise((resolve) => { letGo = resolve; });
    nextSave = "forbidden";
    await opened();
    type("Expected", "130");
    press("Save the numbers");
    await screen.findByRole("button", { name: "Saving the numbers…" });
    fireEvent.keyDown(box("Expected"), { key: "Escape" });
    expect(screen.getByRole("button", { name: "Saving the numbers…" })).toBeTruthy();
    letGo();
    expect(await screen.findByText("Your account may not change this event's numbers. Nothing was saved.")).toBeTruthy();
    expect(box("Expected").value).toBe("130");
  });

  it("says what is wrong with a number at its box, for somebody who hears the page", async () => {
    await opened();
    type("Expected", "about 80");
    fireEvent.blur(box("Expected"));
    const wrong = screen.getByText("Write whole guests in figures, such as 120.");
    expect(box("Expected").getAttribute("aria-invalid")).toBe("true");
    expect((box("Expected").getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id))).toContain(wrong);
  });

  it("tells them of a Save that was refused after they had walked away, and keeps what they typed", async () => {
    let letGo = (): void => undefined;
    holdSave = new Promise((resolve) => { letGo = resolve; });
    nextSave = "forbidden";
    const shown = await opened();
    type("Expected", "130");
    press("Save the numbers");
    await waitFor(() => { expect(sent).toHaveLength(1); });
    shown.unmount();
    letGo();
    await waitFor(() => {
      expect(useToastStore.getState().toasts.map((toast) => toast.message)).toEqual(["Sinclair wedding. Your account may not change this event's numbers. Nothing was saved."]);
    });
    expect(unsentWordsNamed(elaine.id)).toEqual(["an event's guest numbers"]);
  });
});

describe("while the person is elsewhere", () => {
  it("keeps what was typed for them alone, names it at Sign Out, and shows it again", async () => {
    const shown = await opened();
    type("Expected", "130");
    shown.unmount();
    expect(unsentWordsNamed(elaine.id)).toEqual(["an event's guest numbers"]);
    signIn({ ...elaine, id: "00000000-0000-4000-8000-0000000000bb" });
    const other = place();
    expect(screen.getByRole("button", { name: "Change the guest numbers" })).toBeTruthy();
    other.unmount();
    signIn(elaine);
    place();
    press("Go on with the guest numbers");
    expect((await screen.findByRole<HTMLInputElement>("textbox", { name: "Expected" })).value).toBe("130");
  });

  it("does not say that nothing has been changed over a Save still on its way, and takes the words back once it is answered", async () => {
    let letGo = (): void => undefined;
    holdSave = new Promise((resolve) => { letGo = resolve; });
    const { unmount } = await opened();
    type("Expected", "130");
    press("Save the numbers");
    await screen.findByRole("button", { name: "Saving the numbers…" });
    unmount();
    place();
    nextRead = "fails";
    press("Go on with the guest numbers");
    expect((await screen.findByRole("alert")).textContent).toBe("The guest numbers could not be read, so nobody can say yet whether what you typed was saved.");
    letGo();
    expect(await screen.findByRole("button", { name: "Change the guest numbers" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(useToastStore.getState().toasts.map((toast) => toast.message)).toEqual([expect.stringMatching(/^Sinclair wedding\. Saved: 130 expected/u) as string]);
  });

  it("asks about a number a colleague saved before they came back", async () => {
    const shown = await opened();
    type("Expected", "130");
    shown.unmount();
    stored = { ...stored, headcountExpected: 140, headcountSetFor: 150 };
    place();
    press("Go on with the guest numbers");
    expect(await screen.findByText("These numbers have changed since you typed yours. Both are shown.")).toBeTruthy();
    // The box they never touched has the colleague's number, unasked.
    expect(box("Room set for").value).toBe("150");
    expect(screen.queryByRole("button", { name: "Keep mine: Room set for" })).toBeNull();
  });

  it("tells them what became of a Save they walked away from", async () => {
    let letGo = (): void => undefined;
    holdSave = new Promise((resolve) => { letGo = resolve; });
    const shown = await opened();
    type("Expected", "130");
    press("Save the numbers");
    await waitFor(() => { expect(sent).toHaveLength(1); });
    shown.unmount();
    letGo();
    await waitFor(() => {
      expect(useToastStore.getState().toasts.map((toast) => toast.message))
        .toEqual(["Sinclair wedding. Saved: 130 expected and 100 guaranteed. The deal and Dinner now say 130. The floor is asked to acknowledge it."]);
    });
    expect(unsentWordsNamed(elaine.id)).toEqual([]);
  });
});
