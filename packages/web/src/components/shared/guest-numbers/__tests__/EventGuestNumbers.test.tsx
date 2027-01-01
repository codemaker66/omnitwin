import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEPARTMENT_NOT_NAMED, FORMER_COLLEAGUE, NUMBERS_NOT_ASKED, SayTheyKnowSchema, type EventNumbers, type NumbersSaidOf, type NumbersSeen } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { PRESS_SETTLES_MS } from "../../../../lib/press-settles.js";
import { PRESS_SETTLES_MS as OF_THE_HOUSE } from "../../../../pages/hallkeeper/night/use-presses.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { noticesBelongTo, useToastStore } from "../../../../stores/toast-store.js";
import { giveExpected, numbersReading, numbersWritten } from "../../../../test/event-numbers.js";
import { EventGuestNumbers, type EventGuestNumbersProps } from "../EventGuestNumbers.js";

// ---------------------------------------------------------------------------
// The guest numbers on an event's own day (T-1160): the three as they stand and
// who knows them, in whose word; the presses beside the departments, each in
// its turn; and what the place says when one is refused, meets another number,
// or has no answer. The page is read again by itself: a sentence goes with what
// it was said of, a press in doubt is settled by the next reading, and one made
// after the row has changed under somebody asks what they mean.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: { get: vi.fn(), tell: vi.fn(), back: vi.fn(), numbers: vi.fn(), save: vi.fn() },
}));
vi.mock("../../../../api/numbers-seen.js", () => ({ getNumbersSeen: mocks.get, sayTheyKnow: mocks.tell, takeBackSaid: mocks.back }));
vi.mock("../../../../api/events.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/events.js")>(), getEventNumbers: mocks.numbers, setEventNumbers: mocks.save,
}));

const VENUE = "00000000-0000-4000-8000-000000000100", EVENT = "00000000-0000-4000-8000-000000000200";
const ISLA = "00000000-0000-4000-8000-0000000000a1", BEFORE = "00000000-0000-4000-8000-0000000000b1", NOW_SAID = "00000000-0000-4000-8000-0000000000b2";
const ANOTHER = "00000000-0000-4000-8000-0000000000b3";
const NOW = Date.parse("2026-12-29T09:20:00.000Z");
const of = (expected: number | null, guaranteed: number | null = 120, setFor: number | null = null): EventNumbers =>
  ({ headcountExpected: expected, headcountGuaranteed: guaranteed, headcountSetFor: setFor });
const told = (numbers: EventNumbers, over: Partial<NonNullable<NumbersSeen["departments"][number]["last"]>> = {}) =>
  ({ id: BEFORE, numbers, saidBy: "Isla Grant", at: "2026-12-21T10:20:00.000Z", ...over });
const SEEN: NumbersSeen = {
  numbers: of(130),
  floor: { state: "asked", since: "2026-12-29T09:12:00.000Z" },
  departments: [{ name: "Kitchen", last: told(of(120)) }, { name: "Bar", last: null }],
  over: false, mayName: false,
};
/** As it stands once a department knows the numbers. */
const knows = (name: string, seen: NumbersSeen = SEEN, saidBy = "Isla Grant"): NumbersSeen => ({
  ...seen,
  departments: seen.departments.map((one) => (one.name === name ? { name, last: told(seen.numbers, { id: NOW_SAID, saidBy, at: "2026-12-29T09:20:00.000Z" }) } : one)),
});
const answer = (over: Partial<NumbersSaidOf> = {}): NumbersSaidOf => ({ department: "Kitchen", numbers: SEEN.numbers, first: true, seen: knows("Kitchen"), ...over });

const LOST = new TypeError("Failed to fetch");
const button = (name: string): HTMLElement => screen.getByRole("button", { name });
const row = (name: string): HTMLElement => {
  const found = screen.getAllByRole("listitem").find((item) => item.firstElementChild?.textContent === name);
  if (found === undefined) throw new Error(`there is no row for ${name}`);
  return found;
};
const says = (name: string): string => row(name).children[1]?.textContent ?? "";
const region = (): HTMLElement => screen.getByRole("region", { name: "Guest numbers" });
/** What is said to be done, and what is said of anything else that came of a press. */
const status = (): string => region().querySelector(".event-numbers__done")?.textContent ?? "";
const changed = (): string => region().querySelector(".event-numbers__changed")?.textContent ?? "";
const stopped = (): string => region().querySelector(".event-numbers__stopped")?.textContent ?? "";
/** What the next readings say, each one an answer of its own. */
const reads = (now: NumbersSeen): void => { mocks.get.mockImplementation(() => Promise.resolve(structuredClone(now))); };
/** Until whatever has been answered is on the page. */
const atRest = (): Promise<void> => act(() => new Promise<void>((rested) => { setTimeout(rested, 0); }));
/** The line comes back, and the place reads itself again. Nobody pressed for it. */
const backOnLine = (now: NumbersSeen): void => {
  reads(now);
  act(() => { window.dispatchEvent(new Event("online")); });
};
/** The event with one department and what was last said of it. */
const kitchen = (last: NumbersSeen["departments"][number]["last"], over: Partial<NumbersSeen> = {}): NumbersSeen => ({ ...SEEN, departments: [{ name: "Kitchen", last }], ...over });

/** By how much the clock has run on since the case began. */
let later = 0;
const settles = (): void => { later += PRESS_SETTLES_MS; };
/** What has just come under the finger, or gone from there, is drawn, and half a second has passed since. */
const looksAtIt = async (): Promise<void> => {
  await act(() => new Promise<void>((drawn) => { requestAnimationFrame(() => { drawn(); }); }));
  settles();
};
const clock = performance.now.bind(performance);
const onNumbers = vi.fn();

const place = (props: Partial<EventGuestNumbersProps> = {}, at = "/ops/events/x") => (
  <MemoryRouter initialEntries={[at]}>
    <EventGuestNumbers eventId={EVENT} venueId={VENUE} eventName="Sinclair wedding" timeZone="Europe/London" nowMs={NOW} guests={130} over={false} follows="130" onNumbers={onNumbers} {...props} />
  </MemoryRouter>
);
async function open(seen: NumbersSeen = SEEN, props: Partial<EventGuestNumbersProps> = {}): Promise<ReturnType<typeof render>> {
  reads(seen);
  const page = render(place(props));
  await waitFor(() => { expect(screen.queryByText("Reading who knows the numbers…")).toBeNull(); });
  return page;
}

beforeEach(() => {
  vi.resetAllMocks();
  useAuthStore.setState({ user: { id: ISLA, email: "isla@venue.test", role: "staff", platformRole: "none", venueId: VENUE, name: "Isla Grant" } });
  noticesBelongTo(ISLA);
  later = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock() + later);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  noticesBelongTo(null);
  useAuthStore.setState({ user: null });
  useToastStore.setState({ toasts: [] });
});

describe("the guest numbers on an event's day", () => {
  it("say who knows them in the word of whoever said so, and what a department was told before", async () => {
    await open(knows("Bar"));
    expect([...screen.getByRole("region", { name: "Guest numbers" }).querySelectorAll("dl > div")].map((one) => one.textContent))
      .toEqual(["Expected130", "Guaranteed120", "Room set forNot given"]);
    expect(says("Floor")).toBe("Asked to acknowledge these numbers. Nobody has yet. Today, 09:12");
    expect(says("Kitchen")).toBe("No word yet that they know these numbers.Isla Grant last said they knew 120 expected and 120 guaranteed (Mon 21 Dec, 10:20).");
    expect(says("Bar")).toBe("Isla Grant says they know these numbers. Today, 09:20");
    expect(screen.getAllByRole("button").map((one) => one.getAttribute("aria-label") ?? one.textContent))
      .toEqual(["They know: Kitchen", "Take it back: Bar", "Change the guest numbers"]);
    // Whoever may not name the departments is not sent to where they are named.
    expect(screen.queryByRole("link")).toBeNull();
  });

  it.each<[what: string, seen: Partial<NumbersSeen>, floor: string, kitchen: string]>([
    ["one number is one number", { numbers: of(130, null) }, "Asked to acknowledge this number. Nobody has yet. Today, 09:12", "No word yet that they know this number."],
    ["the floor has it", { floor: { state: "acknowledged", by: "Ailsa Reid", at: "2026-12-29T09:15:00.000Z" } }, "Acknowledged by Ailsa Reid. Today, 09:15", "No word yet that they know these numbers."],
    ["the floor was never asked", { floor: { state: "not_asked" } }, "Nothing about these numbers waits for the floor.", "No word yet that they know these numbers."],
    ["the event is over", { over: true }, "Asked to acknowledge these numbers. Nobody did. Today, 09:12", "Nobody said that they knew these numbers."],
  ])("are said as they are: %s", async (_what, over, floor, kitchen) => {
    await open({ ...SEEN, departments: [{ name: "Kitchen", last: null }], ...over });
    expect([says("Floor"), says("Kitchen")]).toEqual([floor, kitchen]);
    expect(screen.queryByRole("button", { name: "They know: Kitchen" }) === null).toBe(over.over === true);
    expect(screen.queryByText("This event is over or is not going ahead, so no department is asked about its numbers any more.") !== null).toBe(over.over === true);
  });

  it("name a colleague who has left as one, and what was said while the event was ahead as past", async () => {
    await open(knows("Kitchen", SEEN, FORMER_COLLEAGUE));
    expect(says("Kitchen")).toBe("A former colleague says they know these numbers. Today, 09:20");
    cleanup();
    await open({ ...knows("Kitchen"), over: true });
    expect(says("Kitchen")).toBe("Isla Grant said they knew these numbers. Today, 09:20");
  });

  it("ask nobody before there is a number, and say of the floor what it was asked", async () => {
    const none: Partial<NumbersSeen> = { numbers: of(null, null), departments: [{ name: "Kitchen", last: null }] };
    await open({ ...SEEN, ...none, floor: { state: "not_asked" } });
    expect(screen.getByText("No number is given yet.")).toBeDefined();
    expect(screen.queryAllByRole("listitem")).toEqual([]);
    cleanup();
    await open({ ...SEEN, ...none });
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(says("Floor")).toBe("Asked to acknowledge the change. Nobody has yet. Today, 09:12");
  });

  const NONE: NumbersSeen = { ...SEEN, numbers: of(null, null) };
  it.each<[what: string, seen: NumbersSeen, words: string, kitchen: string, pressed: string | null]>([
    ["they have yet to hear it", NONE, "No number is given any more. Whoever was told one has to hear that.",
      "No word yet that they know there is no number any more.Isla Grant last said they knew 120 expected and 120 guaranteed (Mon 21 Dec, 10:20).", "They know: Kitchen"],
    ["they have heard it", knows("Kitchen", NONE), "No number is given any more.", "Isla Grant says they know there is no number any more. Today, 09:20", "Take it back: Kitchen"],
    ["nobody told them before the event was over", { ...NONE, over: true }, "No number is given any more.",
      "Nobody said that they knew there was no number any more.Isla Grant last said they knew 120 expected and 120 guaranteed (Mon 21 Dec, 10:20).", null],
  ])("go on naming whoever was told a number once the last one is taken away, and nobody else: %s", async (_what, seen, words, kitchenSays, pressed) => {
    await open(seen);
    expect(screen.getByText(words)).toBeDefined();
    expect(screen.getAllByRole("listitem").map((item) => item.firstElementChild?.textContent)).toEqual(["Floor", "Kitchen"]);
    expect(says("Kitchen")).toBe(kitchenSays);
    expect(within(row("Kitchen")).queryByRole("button")?.getAttribute("aria-label") ?? null).toBe(pressed);
  });

  it("write down that a department was told that there is no number any more", async () => {
    mocks.tell.mockResolvedValue(answer({ numbers: NONE.numbers, seen: knows("Kitchen", NONE) }));
    await open(NONE);
    fireEvent.click(button("They know: Kitchen"));
    await waitFor(() => { expect(status()).toBe("Written down: Kitchen knows there is no number any more."); });
    // The word that stood on the page goes with the press: it is newer than that one.
    expect(mocks.tell.mock.calls[0]?.[1]).toEqual({ department: "Kitchen", numbers: NONE.numbers, over: BEFORE });
  });

  it("offer the list in one quiet line to whoever may write it, while the venue has named nobody", async () => {
    await open({ ...SEEN, departments: [], mayName: true });
    expect(screen.getByRole("link", { name: "Name them in Venue settings" }).getAttribute("href")).toBe("/dashboard?view=settings#numbers-told");
    cleanup();
    await open({ ...SEEN, mayName: true });
    expect(screen.queryByRole("link")).toBeNull();
    cleanup();
    await open({ ...SEEN, departments: [], mayName: false });
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("write a press down for the numbers on the page, once, and bring the keyboard to the row", async () => {
    let arrive: (said: NumbersSaidOf) => void = () => undefined;
    mocks.tell.mockReturnValue(new Promise<NumbersSaidOf>((done) => { arrive = done; }));
    await open();
    button("They know: Kitchen").focus();
    fireEvent.click(button("They know: Kitchen"));
    const busy = button("Writing it down… Kitchen");
    expect([busy.textContent, busy.getAttribute("aria-busy"), busy.getAttribute("aria-disabled")]).toEqual(["Writing it down…", "true", "true"]);
    fireEvent.click(busy);
    await act(async () => { arrive(answer()); await Promise.resolve(); });
    expect(mocks.tell).toHaveBeenCalledTimes(1);
    expect(mocks.tell.mock.calls[0]?.slice(0, 2)).toEqual([EVENT, { department: "Kitchen", numbers: SEEN.numbers, over: BEFORE }]);
    expect(says("Kitchen")).toBe("Isla Grant says they know these numbers. Today, 09:20");
    expect(status()).toBe("Written down: Kitchen knows 130 expected and 120 guaranteed.");
    expect(document.activeElement).toBe(row("Kitchen"));
  });

  it.each<[pressed: string, comes: string, start: NumbersSeen]>([
    ["They know", "Take it back", SEEN],
    ["Take it back", "They know", knows("Kitchen")],
  ])("take no second press of a double one on what has come in its place, however a phone counts it: %s", async (pressed, comes, start) => {
    mocks.tell.mockResolvedValueOnce(answer()).mockReturnValue(new Promise(() => undefined));
    mocks.back.mockResolvedValueOnce(SEEN).mockReturnValue(new Promise(() => undefined));
    await open(start);
    const [first, second] = pressed === "They know" ? [mocks.tell, mocks.back] : [mocks.back, mocks.tell];
    fireEvent.click(button(`${pressed}: Kitchen`), { detail: 1 });
    const next = await screen.findByRole("button", { name: `${comes}: Kitchen` });
    fireEvent.click(next, { detail: 1 });
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 0]);
    settles();
    fireEvent.click(button(`${comes}: Kitchen`), { detail: 1 });
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 1]);
    expect(PRESS_SETTLES_MS).toBe(OF_THE_HOUSE);
  });

  it("count a tap from when it was made: a slow phone hands it over later", async () => {
    mocks.tell.mockResolvedValue(answer());
    mocks.back.mockReturnValue(new Promise(() => undefined));
    await open();
    fireEvent.click(button("They know: Kitchen"));
    const next = await screen.findByRole("button", { name: "Take it back: Kitchen" }), madeAt = performance.now() + 200;
    settles();
    const tap = new MouseEvent("click", { bubbles: true, cancelable: true });
    Object.defineProperty(tap, "timeStamp", { value: madeAt });
    act(() => { next.dispatchEvent(tap); });
    expect(mocks.back).not.toHaveBeenCalled();
    fireEvent.click(next);
    expect(mocks.back).toHaveBeenCalledTimes(1);
  });

  it("take a press at once for a number that was just given here", async () => {
    mocks.numbers.mockResolvedValue({ ...numbersReading(130), numbers: SEEN.numbers });
    mocks.save.mockResolvedValue({ ...numbersWritten(140), headcountGuaranteed: 120 });
    mocks.tell.mockReturnValue(new Promise(() => undefined));
    await open();
    // Before the next reading has come: the page has only what the Save answered.
    mocks.get.mockReturnValue(new Promise(() => undefined));
    await giveExpected("140");
    await screen.findByText(/^Saved: 140 expected/u);
    fireEvent.click(button("They know: Kitchen"));
    const sent: unknown = mocks.tell.mock.calls[0]?.[1];
    expect(sent).toEqual({ department: "Kitchen", numbers: of(140), over: BEFORE });
    // As strictly as the API reads it.
    expect(SayTheyKnowSchema.safeParse(sent).success).toBe(true);
  });

  it("take a press on another department at once, whose button stood there all along", async () => {
    mocks.tell.mockResolvedValueOnce(answer()).mockReturnValue(new Promise(() => undefined));
    await open();
    fireEvent.click(button("They know: Kitchen"));
    await screen.findByRole("button", { name: "Take it back: Kitchen" });
    fireEvent.click(button("They know: Bar"));
    expect(mocks.tell.mock.calls.map((asked: readonly unknown[]) => asked[1])).toEqual([{ department: "Kitchen", numbers: SEEN.numbers, over: BEFORE }, { department: "Bar", numbers: SEEN.numbers, over: null }]);
  });

  it("take one press of two that come before the page has drawn the first", async () => {
    mocks.tell.mockResolvedValue(answer());
    await open();
    const pressed = button("They know: Kitchen");
    act(() => { pressed.click(); pressed.click(); });
    await waitFor(() => { expect(status()).toBe("Written down: Kitchen knows 130 expected and 120 guaranteed."); });
    await atRest();
    expect(mocks.tell).toHaveBeenCalledTimes(1);
  });

  it.each<[what: string, now: NumbersSeen, name: string]>([
    ["a colleague's word to take back", knows("Kitchen", SEEN, "Struan Kerr"), "Take it back: Kitchen"],
    ["another number to say they know", { ...SEEN, numbers: of(140) }, "They know: Kitchen"],
  ])("take no press for that long either on what a reading has just put under the finger: %s", async (_what, now, name) => {
    await open();
    backOnLine(now);
    await waitFor(() => { expect(screen.getByText(now.numbers.headcountExpected === 140 ? "140" : /^Struan Kerr says they know/u)).toBeDefined(); });
    fireEvent.click(button(name));
    expect(screen.queryByRole("dialog")).toBeNull();
    settles();
    fireEvent.click(button(name));
    expect(screen.getByRole("dialog")).toBeDefined();
    expect([mocks.tell, mocks.back].map((one) => one.mock.calls.length)).toEqual([0, 0]);
  });

  describe("pressed one after another on a slow line", () => {
    /** The presses that were sent, in their order, each waiting for its answer. */
    let sent: { readonly name: string; readonly numbers: EventNumbers; readonly done: (answer: NumbersSaidOf) => void; readonly fail: (failure: unknown) => void }[];
    const arrives = (come: () => void): Promise<void> => act(async () => { come(); await atRestOf(); });
    const atRestOf = (): Promise<void> => new Promise((rested) => { setTimeout(rested, 0); });
    /** Whether the browser asks before the page is closed or loaded again. */
    const asksBeforeClosing = (): boolean => {
      const closing = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(closing);
      return closing.defaultPrevented;
    };
    const THREE: NumbersSeen = { ...SEEN, departments: [...SEEN.departments, { name: "Cleaning", last: null }] };
    beforeEach(() => {
      sent = [];
      mocks.tell.mockImplementation((_event: string, { department, numbers }: { readonly department: string; readonly numbers: EventNumbers }) =>
        new Promise<NumbersSaidOf>((done, fail) => { sent.push({ name: department, numbers, done, fail }); }));
    });

    it("are each made in their turn, once, and the browser asks before the page is closed over them", async () => {
      await open(THREE);
      expect(asksBeforeClosing()).toBe(false);
      const names = THREE.departments.map(({ name }) => name);
      for (const name of names) fireEvent.click(button(`They know: ${name}`));
      expect(sent.map(({ name }) => name)).toEqual(["Kitchen"]);
      for (const name of names) {
        expect(button(`Writing it down… ${name}`).getAttribute("aria-busy")).toBe("true");
        fireEvent.click(button(`Writing it down… ${name}`));
      }
      expect(asksBeforeClosing()).toBe(true);
      let now = THREE;
      for (const [at, name] of names.entries()) {
        expect(sent.map((one) => one.name)).toEqual(names.slice(0, at + 1));
        now = knows(name, now);
        await arrives(() => { sent[at]?.done(answer({ department: name, seen: now })); });
        expect(says(name)).toBe("Isla Grant says they know these numbers. Today, 09:20");
        expect(status()).toBe(`Written down: ${name} knows 130 expected and 120 guaranteed.`);
      }
      expect(sent.map(({ numbers }) => numbers)).toEqual(names.map(() => SEEN.numbers));
      expect(asksBeforeClosing()).toBe(false);
    });

    it("are still there when the page is opened again before the answers, which come to that page", async () => {
      const page = await open();
      for (const name of ["Kitchen", "Bar"]) fireEvent.click(button(`They know: ${name}`));
      page.unmount();
      await open();
      for (const name of ["Kitchen", "Bar"]) expect(button(`Writing it down… ${name}`).getAttribute("aria-busy")).toBe("true");
      await arrives(() => { sent[0]?.done(answer()); });
      expect(status()).toBe("Written down: Kitchen knows 130 expected and 120 guaranteed.");
      await arrives(() => { sent[1]?.done(answer({ department: "Bar", seen: knows("Bar", knows("Kitchen")) })); });
      expect([says("Bar"), useToastStore.getState().toasts, sent.length]).toEqual(["Isla Grant says they know these numbers. Today, 09:20", [], 2]);
    });

    it("are for the numbers that stood as they were made, though the answer to the one before brings others", async () => {
      await open();
      fireEvent.click(button("They know: Kitchen"));
      fireEvent.click(button("They know: Bar"));
      await arrives(() => { sent[0]?.done(answer({ seen: { ...knows("Kitchen"), numbers: of(140) } })); });
      expect(sent.map(({ name, numbers }) => [name, numbers.headcountExpected])).toEqual([["Kitchen", 130], ["Bar", 130]]);
      await arrives(() => { sent[1]?.done(answer({ department: "Bar", seen: { ...knows("Bar", knows("Kitchen")), numbers: of(140) } })); });
      expect(status()).toBe("Written down: Bar knows 130 expected and 120 guaranteed. It is 140 expected and 120 guaranteed now, and they have yet to hear that.");
    });

    it("go on after one of them that was refused or had no answer, and each says what came of it", async () => {
      await open(THREE);
      for (const { name } of THREE.departments) fireEvent.click(button(`They know: ${name}`));
      await arrives(() => { sent[0]?.fail(new ApiError(429, "Too many requests", "RATE_LIMITED")); });
      mocks.get.mockRejectedValue(LOST);
      await arrives(() => { sent[1]?.fail(LOST); });
      await arrives(() => { sent[2]?.done(answer({ department: "Cleaning", seen: knows("Cleaning", THREE) })); });
      expect(sent.map(({ name }) => name)).toEqual(["Kitchen", "Bar", "Cleaning"]);
      expect(status()).toBe("Written down: Cleaning knows 130 expected and 120 guaranteed.");
      // The answer to the last one is a reading, and settles the one before it.
      expect(stopped()).toBe("Kitchen. Too much was asked of Venviewer in a short time, so nothing was written down. Wait a minute, then press again."
        + "Bar. No answer came, and nothing is written down. Press again: it is written once.");
    });

    it("are all made once the person has gone on to another page, and say aloud what came of them", async () => {
      const page = await open();
      fireEvent.click(button("They know: Kitchen"));
      fireEvent.click(button("They know: Bar"));
      page.unmount();
      expect(asksBeforeClosing()).toBe(true);
      await arrives(() => { sent[0]?.done(answer()); });
      expect(sent.map(({ name }) => name)).toEqual(["Kitchen", "Bar"]);
      await arrives(() => { sent[1]?.done(answer({ department: "Bar", seen: knows("Bar", knows("Kitchen")) })); });
      expect(useToastStore.getState().toasts.map((toast) => toast.message))
        .toEqual(["Kitchen", "Bar"].map((name) => `Sinclair wedding. Written down: ${name} knows 130 expected and 120 guaranteed.`));
      expect(asksBeforeClosing()).toBe(false);
    });
  });

  describe("once the page has changed under somebody", () => {
    const AT_140 = "140 expected and 120 guaranteed", AT_130 = "130 expected and 120 guaranteed";
    const MOVED: NumbersSeen = { ...SEEN, numbers: of(140) };
    const NOW_140 = `Now: ${AT_140}.\nBefore: ${AT_130}.`;
    const asked = (): HTMLElement => screen.getByRole("dialog");
    const answers = (): readonly string[] => within(asked()).getAllByRole("button").map((one) => one.textContent ?? "");
    const choose = (name: string): void => { fireEvent.click(within(asked()).getByRole("button", { name })); };
    const comes = async (now: NumbersSeen): Promise<void> => { backOnLine(now); await atRest(); settles(); };
    beforeEach(() => {
      mocks.tell.mockReturnValue(new Promise(() => undefined));
      mocks.back.mockReturnValue(new Promise(() => undefined));
    });

    it.each<[what: string, start: NumbersSeen, now: NumbersSeen, press: string, question: { readonly title: string; readonly words: string; readonly answers: readonly string[] }]>([
      ["another number, and nobody knows which one the bar was told", SEEN, MOVED, "They know: Bar",
        { title: "What was Bar told?", words: `The numbers changed while this page was open.\n${NOW_140}`, answers: [AT_140, AT_130] }],
      ["another number, and that the kitchen knew the one before is on record", knows("Kitchen"), { ...knows("Kitchen"), numbers: of(140) }, "They know: Kitchen",
        { title: "What was Kitchen told?", words: `The numbers changed while this page was open.\n${NOW_140}`, answers: [AT_140] }],
      ["no number any more", knows("Kitchen"), { ...knows("Kitchen"), numbers: of(null, null) }, "They know: Kitchen",
        { title: "What was Kitchen told?", words: `The numbers changed while this page was open.\nNow: no number given.\nBefore: ${AT_130}.`, answers: ["There is no number any more"] }],
      ["a colleague has said it, and the button takes it back now", SEEN, knows("Kitchen", SEEN, "Struan Kerr"), "Take it back: Kitchen",
        { title: "Take it back for Kitchen?", words: `Struan Kerr has said meanwhile that they know ${AT_130}.`, answers: ["Take it back"] }],
      ["a colleague has taken it back, and the button says it again now", knows("Kitchen"), kitchen(null), "They know: Kitchen",
        { title: "What was Kitchen told?", words: "That they knew the numbers has been taken back meanwhile.", answers: ["130 expected and 120 guaranteed"] }],
      ["the number is again the one they were told before", SEEN, { ...SEEN, numbers: of(120) }, "Take it back: Kitchen",
        { title: "Take it back for Kitchen?", words: `Isla Grant said that they know 120 expected and 120 guaranteed.\nNow: 120 expected and 120 guaranteed.\nBefore: ${AT_130}.`, answers: ["Take it back", `They were told ${AT_130}`] }],
    ])("a press asks what is meant, and nothing is written before the answer: %s", async (_what, start, now, press, question) => {
      await open(start);
      await comes(now);
      fireEvent.click(button(press));
      expect(asked().getAttribute("aria-labelledby")).not.toBeNull();
      expect(within(asked()).getByRole("heading").textContent).toBe(question.title);
      expect(asked().textContent).toContain(question.words);
      expect([...answers()].sort()).toEqual([...question.answers, "Leave it"].sort());
      expect([mocks.tell, mocks.back].map((one) => one.mock.calls.length)).toEqual([0, 0]);
    });

    it.each([[AT_140, of(140)], [AT_130, of(130)]])("the answer is what is written: %s", async (says, numbers) => {
      await open();
      await comes(MOVED);
      fireEvent.click(button("They know: Bar"));
      // Whatever is read while it is asked, an answer stays what it says.
      backOnLine({ ...SEEN, numbers: of(150) });
      await atRest();
      await looksAtIt();
      choose(says);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(mocks.tell.mock.calls.map((made: readonly unknown[]) => made[1])).toEqual([{ department: "Bar", numbers, over: null }]);
      // Whoever has told one department an old number has not read the new one of the next.
      await looksAtIt();
      fireEvent.click(button("They know: Kitchen"));
      expect(asked().textContent).toContain("What was Kitchen told?");
    });

    it("whoever has told one department the older number is asked about the next, with nothing read in between", async () => {
      await open();
      await comes(MOVED);
      fireEvent.click(button("They know: Bar"));
      await looksAtIt();
      choose(AT_130);
      expect(mocks.tell.mock.calls.map((made: readonly unknown[]) => made[1])).toEqual([{ department: "Bar", numbers: of(130), over: null }]);
      await looksAtIt();
      fireEvent.click(button("They know: Kitchen"));
      expect(within(asked()).getByRole("heading").textContent).toBe("What was Kitchen told?");
      expect(asked().textContent).toContain(NOW_140);
    });

    it("they can say what they told them, though it came and went while they were on the telephone, whatever number stands", async () => {
      await open();
      for (const expected of [140, 150, 160]) await comes({ ...SEEN, numbers: of(expected) });
      fireEvent.click(button("They know: Bar"));
      expect(asked().textContent).toContain("Now: 160 expected and 120 guaranteed.\nBefore: 150 expected and 120 guaranteed.\nBefore that: 140 expected and 120 guaranteed.\nBefore that: 130 expected and 120 guaranteed.");
      expect([...answers()].sort()).toEqual([...[130, 140, 150, 160].map((expected) => `${String(expected)} expected and 120 guaranteed`), "Leave it"].sort());
      await looksAtIt();
      choose(AT_140);
      expect(mocks.tell.mock.calls[0]?.[1]).toEqual({ department: "Bar", numbers: of(140), over: null });
    });

    it("what they told them between two that are the same is written over the old word, which fits again", async () => {
      await open();
      await comes({ ...SEEN, numbers: of(120) });
      expect(changed()).toBe("The numbers changed while this page was open. Now: 120 expected and 120 guaranteed. Before: 130 expected and 120 guaranteed.");
      fireEvent.click(button("Take it back: Kitchen"));
      await looksAtIt();
      choose(`They were told ${AT_130}`);
      expect(mocks.back).not.toHaveBeenCalled();
      expect(mocks.tell.mock.calls[0]?.[1]).toEqual({ department: "Kitchen", numbers: of(130), over: BEFORE });
    });

    it("is not said of a department that a colleague has told the number that stands, nor offered over that word", async () => {
      const only = kitchen(told(of(120)));
      await open(only);
      await comes({ ...only, numbers: of(140) });
      expect(changed()).toContain(NOW_140.split("\n")[0]);
      const theirs = kitchen(told(of(140), { id: NOW_SAID, saidBy: "Struan Kerr", at: "2026-12-29T09:20:00.000Z" }), { numbers: of(140) });
      await comes(theirs);
      expect(changed()).toBe("");
      fireEvent.click(button("Take it back: Kitchen"));
      expect([...answers()].sort()).toEqual(["Leave it", "Take it back"]);
      expect(asked().textContent).toContain("Struan Kerr has said meanwhile that they know 140 expected and 120 guaranteed.");
    });

    it("is not said where the last number went and nobody was ever told one", async () => {
      const bar: NumbersSeen = { ...SEEN, departments: [{ name: "Bar", last: null }] };
      await open(bar);
      await comes({ ...bar, numbers: of(null, null) });
      expect(screen.getByText("No number is given yet.")).toBeDefined();
      expect(changed()).toBe("");
    });

    it("the word that is taken back is the one that was asked about", async () => {
      await open();
      await comes(knows("Kitchen", SEEN, "Struan Kerr"));
      fireEvent.click(button("Take it back: Kitchen"));
      await looksAtIt();
      choose("Take it back");
      expect(mocks.back.mock.calls[0]?.slice(0, 2)).toEqual([EVENT, NOW_SAID]);
    });

    it("the second tap of a double one answers nothing, nor does it put the question away", async () => {
      await open();
      await comes(MOVED);
      fireEvent.click(button("They know: Bar"));
      for (const name of [AT_140, AT_130, "Leave it"]) choose(name);
      expect(asked()).toBeDefined();
      expect(mocks.tell).not.toHaveBeenCalled();
      await looksAtIt();
      choose("Leave it");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(mocks.tell).not.toHaveBeenCalled();
      // They have read it now of this department, and not of the other: the next press here is made at once.
      await looksAtIt();
      fireEvent.click(button("They know: Kitchen"));
      expect(within(asked()).getByRole("heading").textContent).toBe("What was Kitchen told?");
      await looksAtIt();
      choose("Leave it");
      await looksAtIt();
      fireEvent.click(button("They know: Bar"));
      expect(mocks.tell.mock.calls.map((made: readonly unknown[]) => made[1])).toEqual([{ department: "Bar", numbers: of(140), over: null }]);
    });

    it.each([[AT_140, 1], ["Leave it", 0]])("the second tap on an answer presses nothing beneath the question that has gone, and Enter held down goes through neither: %s", async (name, written) => {
      await open();
      await comes(MOVED);
      const bar = button("They know: Bar");
      fireEvent.keyDown(bar, { key: "Enter", repeat: true });
      fireEvent.click(bar);
      expect(screen.queryByRole("dialog")).toBeNull();
      fireEvent.keyUp(bar, { key: "Enter" });
      fireEvent.click(bar);
      const pressed = within(asked()).getByRole("button", { name });
      fireEvent.keyDown(pressed, { key: "Enter", repeat: true });
      fireEvent.click(pressed);
      expect(asked()).toBeDefined();
      fireEvent.keyUp(pressed, { key: "Enter" });
      await looksAtIt();
      choose(name);
      expect(screen.queryByRole("dialog")).toBeNull();
      // The finger is over the next department by then.
      fireEvent.click(button("They know: Kitchen"));
      await atRest();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(mocks.tell).toHaveBeenCalledTimes(written);
    });

    it("is said below the list, seen and heard, until somebody has said what they told whom", async () => {
      await open();
      expect(region().querySelector(".event-numbers__changed")?.getAttribute("role")).toBe("status");
      expect(changed()).toBe("");
      await comes(MOVED);
      expect(changed()).toBe(`The numbers changed while this page was open. Now: ${AT_140}. Before: ${AT_130}.`);
      fireEvent.click(button("They know: Bar"));
      await looksAtIt();
      choose(AT_140);
      expect(changed()).toBe("");
      await looksAtIt();
      // Whoever says that one department knows them has read them: the next is not asked about.
      fireEvent.click(button("They know: Kitchen"));
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("is not said where nobody has yet to be told", async () => {
      await open({ ...SEEN, departments: [] });
      await comes({ ...MOVED, departments: [] });
      expect(changed()).toBe("");
      cleanup();
      await open();
      await comes({ ...MOVED, over: true });
      expect(changed()).toBe("");
    });

    it("a press that was refused has not had them read the number that came with the refusal", async () => {
      mocks.tell.mockRejectedValue(new ApiError(429, "Too many requests", "RATE_LIMITED"));
      await open();
      reads(MOVED);
      fireEvent.click(button("They know: Bar"));
      await waitFor(() => { expect(stopped()).toMatch(/^Bar\. Too much was asked/u); });
      settles();
      fireEvent.click(button("They know: Bar"));
      expect(asked().textContent).toContain(NOW_140);
    });

    it("nothing is asked of a number that they gave here themselves, nor of what came after it had been read afresh", async () => {
      mocks.numbers.mockResolvedValue({ ...numbersReading(130), numbers: SEEN.numbers });
      mocks.save.mockResolvedValue({ ...numbersWritten(140), headcountGuaranteed: 120 });
      await open();
      reads(MOVED);
      await giveExpected("140");
      await screen.findByText(/^Saved: 140 expected/u);
      await atRest();
      expect(changed()).toBe("");
      // The list goes, and comes back with a number of a colleague's: that is the first they see of it.
      mocks.get.mockRejectedValue(new ApiError(403, "Insufficient permissions", "FORBIDDEN"));
      act(() => { window.dispatchEvent(new Event("online")); });
      await waitFor(() => { expect(screen.queryByRole("heading")).toBeNull(); });
      await comes({ ...SEEN, numbers: of(150) });
      expect(changed()).toBe("");
      fireEvent.click(button("They know: Bar"));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(mocks.tell.mock.calls[0]?.[1]).toEqual({ department: "Bar", numbers: of(150), over: null });
    });
  });

  it("say that nothing had to be written down where a colleague has told them the newer number", async () => {
    mocks.tell.mockResolvedValue(answer({ first: false, seen: knows("Kitchen", { ...SEEN, numbers: of(140) }, "Struan Kerr") }));
    await open();
    fireEvent.click(button("They know: Kitchen"));
    await waitFor(() => { expect(status()).toBe("Nothing had to be written down: Struan Kerr has said since that Kitchen knows 140 expected and 120 guaranteed, as it is now."); });
  });

  it("take back a word on asking, and leave the one before it", async () => {
    mocks.back.mockResolvedValue(SEEN);
    await open(knows("Kitchen"));
    fireEvent.click(button("Take it back: Kitchen"));
    await waitFor(() => { expect(says("Kitchen")).toMatch(/^No word yet that they know these numbers\.Isla Grant last said they knew 120 expected/u); });
    expect(mocks.back.mock.calls[0]?.slice(0, 2)).toEqual([EVENT, NOW_SAID]);
    expect(status()).toBe("Taken back for Kitchen. It stays on record that it was said and taken back.");
  });

  it("take back a word that a colleague has given anew by then, and name theirs", async () => {
    mocks.back.mockResolvedValue(kitchen(told(of(130), { id: ANOTHER, saidBy: "Struan Kerr", at: "2026-12-29T09:21:00.000Z" })));
    await open(knows("Kitchen"));
    fireEvent.click(button("Take it back: Kitchen"));
    await waitFor(() => { expect(says("Kitchen")).toBe("Struan Kerr says they know these numbers. Today, 09:21"); });
    expect(status()).toBe("Taken back for Kitchen. Struan Kerr has said since that Kitchen knows 130 expected and 120 guaranteed.");
  });

  it("read a colleague's press as theirs, and say that it was written down already", async () => {
    mocks.tell.mockResolvedValue(answer({ first: false, seen: knows("Kitchen", SEEN, "Struan Kerr") }));
    await open();
    fireEvent.click(button("They know: Kitchen"));
    await waitFor(() => { expect(says("Kitchen")).toBe("Struan Kerr says they know these numbers. Today, 09:20"); });
    expect(status()).toBe("That was written down already: Kitchen knows 130 expected and 120 guaranteed.");
  });

  it("say so when the number became another one while somebody pressed, and ask again", async () => {
    const other: NumbersSeen = { ...SEEN, numbers: of(140), departments: [{ name: "Kitchen", last: told(of(130), { id: NOW_SAID, at: "2026-12-29T09:20:00.000Z" }) }] };
    mocks.tell.mockResolvedValue(answer({ seen: other }));
    await open();
    fireEvent.click(button("They know: Kitchen"));
    await waitFor(() => { expect(status()).toBe("Written down: Kitchen knows 130 expected and 120 guaranteed. It is 140 expected and 120 guaranteed now, and they have yet to hear that."); });
    expect(says("Kitchen")).toBe("No word yet that they know these numbers.Isla Grant last said they knew 130 expected and 120 guaranteed (Today, 09:20).");
    expect(button("They know: Kitchen")).toBeDefined();
  });

  interface Lost { readonly pressed: "They know" | "Take it back"; readonly start: NumbersSeen; readonly now: NumbersSeen; readonly status: string; readonly stopped: string }
  const KNOWN = knows("Kitchen");
  const LOST_ANSWERS: readonly (readonly [what: string, lost: Lost])[] = [
    ["it was written", { pressed: "They know", start: SEEN, now: KNOWN, status: "Written down: Kitchen knows 130 expected and 120 guaranteed.", stopped: "" }],
    ["it was not", { pressed: "They know", start: SEEN, now: SEEN, status: "", stopped: "Kitchen. No answer came, and nothing is written down. Press again: it is written once." }],
    ["it was not, and the number is another one now", { pressed: "They know", start: SEEN, now: { ...SEEN, numbers: of(140) }, status: "",
      stopped: "Kitchen. No answer came, and nothing is written down. It is 140 expected and 120 guaranteed now, and they have yet to hear that." }],
    ["it was not, and there is no number any more", { pressed: "They know", start: SEEN, now: { ...SEEN, numbers: of(null, null) }, status: "",
      stopped: "Kitchen. No answer came, and nothing is written down. No number is given any more, and they have yet to hear that." }],
    ["it was not, and the event is over by now", { pressed: "They know", start: SEEN, now: { ...SEEN, over: true }, status: "", stopped: "Kitchen. No answer came, and nothing is written down." }],
    ["the department is off the list", { pressed: "They know", start: SEEN, now: { ...SEEN, departments: [{ name: "Bar", last: null }] }, status: "",
      stopped: "No answer came. Kitchen is no longer on the venue’s list, so nobody can tell from here whether it was written down." }],
    ["a colleague has told them another number since", { pressed: "They know", start: SEEN, now: knows("Kitchen", { ...SEEN, numbers: of(140) }, "Struan Kerr"), status: "",
      stopped: "No answer came. Struan Kerr has since said that Kitchen knows 140 expected and 120 guaranteed, so nobody can tell from here whether yours was written down before that." }],
    ["what was said before is taken back", { pressed: "They know", start: kitchen(told(of(120))), now: kitchen(null), status: "",
      stopped: "No answer came. What was last said of Kitchen has been taken back since, so nobody can tell from here whether yours was written down before that." }],
    ["it was taken back", { pressed: "Take it back", start: KNOWN, now: kitchen(null), status: "Taken back for Kitchen. It stays on record that it was said and taken back.", stopped: "" }],
    ["it was taken back, and the word before it stands", { pressed: "Take it back", start: KNOWN, now: SEEN, status: "Taken back for Kitchen. It stays on record that it was said and taken back.", stopped: "" }],
    ["it was not taken back", { pressed: "Take it back", start: KNOWN, now: KNOWN, status: "", stopped: "Kitchen. No answer came, and it is not taken back. Press again: it is taken back once." }],
    ["not taken back, and the number is another one now", { pressed: "Take it back", start: KNOWN, now: { ...KNOWN, numbers: of(140) }, status: "",
      stopped: "Kitchen. No answer came, and it is not taken back. It is 140 expected and 120 guaranteed now, and they have yet to hear that." }],
    ["taking back, and the department is off the list", { pressed: "Take it back", start: KNOWN, now: { ...SEEN, departments: [{ name: "Bar", last: null }] }, status: "",
      stopped: "No answer came. Kitchen is no longer on the venue’s list, so nobody can tell from here whether it was taken back." }],
    ["taking back, and a colleague has told them another number since", { pressed: "Take it back", start: KNOWN, status: "",
      now: kitchen(told(of(140), { id: ANOTHER, saidBy: "Struan Kerr", at: "2026-12-29T09:21:00.000Z" }), { numbers: of(140) }),
      stopped: "No answer came. Struan Kerr has since said that Kitchen knows 140 expected and 120 guaranteed, so nobody can tell from here whether the word before it was taken back." }],
  ];
  const loses = (): void => { mocks.tell.mockRejectedValue(LOST); mocks.back.mockRejectedValue(LOST); };

  it.each(LOST_ANSWERS)("read everything again after a press with no answer, and say what the record says: %s", async (_what, lost) => {
    loses();
    await open(lost.start);
    reads(lost.now);
    fireEvent.click(button(`${lost.pressed}: Kitchen`));
    await waitFor(() => { expect(status() + stopped()).not.toBe(""); });
    expect({ status: status(), stopped: stopped() }).toEqual({ status: lost.status, stopped: lost.stopped });
  });

  it.each(LOST_ANSWERS)("say that nobody can tell while nothing can be read, and settle it once the line is back, with the keyboard where it was: %s", async (_what, lost) => {
    loses();
    await open(lost.start);
    mocks.get.mockRejectedValue(LOST);
    fireEvent.click(button(`${lost.pressed}: Kitchen`));
    await waitFor(() => {
      expect(stopped()).toBe(`Kitchen. No answer came, so nobody can tell yet whether it was ${lost.pressed === "They know" ? "written down" : "taken back"}. Once the connection is back, its line says how it stands.`);
    });
    // The very button may do the opposite by then: nobody is told to press it again before it is known.
    expect(region().textContent).not.toMatch(/press again/iu);
    const form = button("Change the guest numbers");
    form.focus();
    backOnLine(lost.now);
    await waitFor(() => { expect({ status: status(), stopped: stopped() }).toEqual({ status: lost.status, stopped: lost.stopped }); });
    expect(document.activeElement).toBe(form);
  });

  it("settle two presses in doubt with one reading, each by itself", async () => {
    loses();
    await open();
    mocks.get.mockRejectedValue(LOST);
    fireEvent.click(button("They know: Kitchen"));
    await waitFor(() => { expect(stopped()).toMatch(/^Kitchen\. No answer came, so nobody can tell yet/u); });
    fireEvent.click(button("They know: Bar"));
    // The same words are said once, of both.
    await waitFor(() => { expect(stopped()).toMatch(/^Kitchen and Bar\. No answer came, so nobody can tell yet whether it was written down\. Once the connection is back, its line says how it stands\.$/u); });
    backOnLine(knows("Bar"));
    await waitFor(() => { expect(status()).toBe("Written down: Bar knows 130 expected and 120 guaranteed."); });
    expect(stopped()).toBe("Kitchen. No answer came, and nothing is written down. Press again: it is written once.");
  });

  it("leave the keyboard on the button when a reading settles the press, though it is another one by then", async () => {
    loses();
    await open();
    mocks.get.mockRejectedValue(LOST);
    button("They know: Kitchen").focus();
    fireEvent.click(button("They know: Kitchen"));
    await waitFor(() => { expect(stopped()).toMatch(/nobody can tell yet/u); });
    backOnLine(knows("Kitchen"));
    await waitFor(() => { expect(status()).toBe("Written down: Kitchen knows 130 expected and 120 guaranteed."); });
    expect(document.activeElement).toBe(button("Take it back: Kitchen"));
  });

  it("do not settle a press in doubt by numbers that were changed on this page: the next reading does", async () => {
    mocks.numbers.mockResolvedValue({ ...numbersReading(130), numbers: SEEN.numbers });
    mocks.save.mockResolvedValue({ ...numbersWritten(140), headcountGuaranteed: 120 });
    loses();
    await open();
    mocks.get.mockRejectedValue(LOST);
    fireEvent.click(button("They know: Kitchen"));
    await waitFor(() => { expect(stopped()).toMatch(/nobody can tell yet/u); });
    await giveExpected("140");
    await screen.findByText(/^Saved: 140 expected/u);
    // It was said of 130.
    expect(status() + stopped()).toBe("");
    backOnLine({ ...knows("Kitchen"), numbers: of(140) });
    await waitFor(() => { expect(status()).toBe("Written down: Kitchen knows 130 expected and 120 guaranteed. It is 140 expected and 120 guaranteed now, and they have yet to hear that."); });
  });

  it.each<[what: string, now: NumbersSeen, stays: boolean]>([
    ["nothing has moved", knows("Kitchen"), true],
    ["somebody has told another department", knows("Bar", knows("Kitchen"), "Struan Kerr"), true],
    ["the number is another one", { ...knows("Kitchen"), numbers: of(140) }, false],
    ["a colleague has taken it back", SEEN, false],
    ["the department is off the list", { ...SEEN, departments: [{ name: "Bar", last: null }] }, false],
  ])("say what was written down only while it stands: %s", async (_what, now, stays) => {
    mocks.tell.mockResolvedValue(answer());
    await open();
    fireEvent.click(button("They know: Kitchen"));
    await waitFor(() => { expect(status()).toBe("Written down: Kitchen knows 130 expected and 120 guaranteed."); });
    backOnLine(now);
    await waitFor(() => { expect(mocks.get).toHaveBeenCalledTimes(2); });
    await atRest();
    expect(status()).toBe(stays ? "Written down: Kitchen knows 130 expected and 120 guaranteed." : "");
    // Gone, it is not said a second time when everything is as it was.
    backOnLine(knows("Kitchen"));
    await waitFor(() => { expect(mocks.get).toHaveBeenCalledTimes(3); });
    await atRest();
    expect(status()).toBe(stays ? "Written down: Kitchen knows 130 expected and 120 guaranteed." : "");
  });

  it("say what stopped a press only until something newer is said of that department", async () => {
    mocks.tell.mockRejectedValue(new ApiError(401, "Unauthorized", "UNAUTHORIZED"));
    await open();
    fireEvent.click(button("They know: Kitchen"));
    await waitFor(() => { expect(stopped()).toBe("Kitchen. Your sign-in has expired, so nothing was written down. Sign in again in another tab, then press again."); });
    backOnLine(knows("Kitchen", SEEN, "Struan Kerr"));
    await waitFor(() => { expect(says("Kitchen")).toMatch(/^Struan Kerr says they know/u); });
    expect(status() + stopped()).toBe("");
  });

  it("say why a second press was refused, and that nobody can tell about the first", async () => {
    mocks.tell.mockRejectedValueOnce(LOST).mockRejectedValue(new ApiError(401, "Unauthorized", "UNAUTHORIZED"));
    await open();
    mocks.get.mockRejectedValue(LOST);
    fireEvent.click(button("They know: Kitchen"));
    await screen.findByText(/No answer came, so nobody can tell yet/u);
    fireEvent.click(button("They know: Kitchen"));
    expect(await screen.findByText("Kitchen. Your sign-in has expired, so nothing was written down. Sign in again in another tab, then press again. Nobody can tell yet whether your press before it went through.")).toBeDefined();
    // The next reading comes by itself, and the first had been written after all.
    backOnLine(knows("Kitchen"));
    await waitFor(() => { expect(status()).toBe("Written down: Kitchen knows 130 expected and 120 guaranteed."); });
    expect(stopped()).toBe("");
  });

  it.each<[what: string, now: NumbersSeen, words: { readonly status: string; readonly stopped: string }]>([
    ["it was written", knows("Kitchen"), { status: "Written down: Kitchen knows 130 expected and 120 guaranteed.", stopped: "" }],
    ["it was not", SEEN, { status: "", stopped: "Kitchen. Too much was asked of Venviewer in a short time, so nothing was written down. Wait a minute, then press again." }],
    ["nobody can tell", knows("Kitchen", { ...SEEN, numbers: of(140) }, "Struan Kerr"),
      { status: "", stopped: "Kitchen. Too much was asked of Venviewer in a short time, so nothing was written down. Nobody can tell from here whether your press before it went through." }],
  ])("look for a first press in doubt after the second one is refused: %s", async (_what, now, words) => {
    mocks.tell.mockRejectedValueOnce(LOST).mockRejectedValue(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    await open();
    mocks.get.mockRejectedValue(LOST);
    fireEvent.click(button("They know: Kitchen"));
    await waitFor(() => { expect(stopped()).toMatch(/nobody can tell yet/u); });
    reads(now);
    fireEvent.click(button("They know: Kitchen"));
    await waitFor(() => { expect({ status: status(), stopped: stopped() }).toEqual(words); });
  });

  it.each<[what: string, failure: ApiError, now: NumbersSeen, words: string]>([
    ["the department was taken off the list", new ApiError(409, "Kitchen is no longer on the venue’s list, so nothing was written down.", DEPARTMENT_NOT_NAMED),
      { ...SEEN, departments: [{ name: "Bar", last: null }] }, "Kitchen is no longer on the venue’s list, so nothing was written down."],
    ["the event was closed", new ApiError(409, "Closed", NUMBERS_NOT_ASKED), { ...SEEN, over: true }, "Kitchen. This event is over or is not going ahead, so nothing was written down."],
    ["the account may not", new ApiError(403, "Insufficient permissions", "FORBIDDEN"), SEEN, "Kitchen. Your account may not say who knows the numbers, so nothing was written down."],
    ["the sign-in is over", new ApiError(401, "Unauthorized", "UNAUTHORIZED"), SEEN, "Kitchen. Your sign-in has expired, so nothing was written down. Sign in again in another tab, then press again."],
    // The button has become "Take it back": nobody is told to press that.
    ["a colleague has said it meanwhile", new ApiError(429, "Too many requests", "RATE_LIMITED"), knows("Kitchen", SEEN, "Struan Kerr"),
      "Kitchen. Too much was asked of Venviewer in a short time, so nothing was written down."],
  ])("say why a press wrote nothing, stand as it does now, and keep the keyboard on what is left of the row: %s", async (_what, failure, now, words) => {
    mocks.tell.mockRejectedValue(failure);
    await open();
    reads(now);
    const pressed = button("They know: Kitchen");
    pressed.focus();
    fireEvent.click(pressed);
    expect(await screen.findByText(words)).toBeDefined();
    expect(screen.getAllByRole("alert").filter((one) => one.textContent === words)).toHaveLength(1);
    expect(status()).toBe("");
    const listed = now.departments.some(({ name }) => name === "Kitchen");
    expect(document.activeElement).toBe(now === SEEN ? button("They know: Kitchen") : listed ? row("Kitchen") : screen.getByRole("heading", { name: "Guest numbers" }));
  });

  it("move the keyboard for nobody's reading, unless its button is gone: its row has it then", async () => {
    await open();
    button("They know: Bar").focus();
    backOnLine(knows("Bar", SEEN, "Struan Kerr"));
    await waitFor(() => { expect(says("Bar")).toMatch(/^Struan Kerr says they know/u); });
    expect(document.activeElement).toBe(button("Take it back: Bar"));
    backOnLine({ ...knows("Bar", SEEN, "Struan Kerr"), over: true });
    await waitFor(() => { expect(says("Bar")).toMatch(/^Struan Kerr said they knew/u); });
    expect(document.activeElement).toBe(row("Bar"));
  });

  interface OnItsWay { readonly done: (answer: NumbersSaidOf) => void; readonly fail: (failure: unknown) => void }
  it.each<[what: string, come: (press: OnItsWay) => void, words: string]>([
    ["written", ({ done }) => { done(answer({ department: "Bar", seen: knows("Bar") })); }, "Sinclair wedding. Written down: Bar knows 130 expected and 120 guaranteed."],
    ["never answered", ({ fail }) => { fail(LOST); }, "Sinclair wedding, Bar. No answer came, so nobody can tell yet whether it was written down. Once the connection is back, its line says how it stands."],
  ])("say aloud what came of a press once the person has gone on: %s", async (_what, come, words) => {
    let press: OnItsWay = { done: () => undefined, fail: () => undefined };
    mocks.tell.mockReturnValue(new Promise<NumbersSaidOf>((done, fail) => { press = { done, fail }; }));
    const page = await open();
    fireEvent.click(button("They know: Bar"));
    page.unmount();
    mocks.get.mockRejectedValue(LOST);
    come(press);
    await waitFor(() => { expect(useToastStore.getState().toasts.map((toast) => toast.message)).toEqual([words]); });
  });

  it("take a new number at once, ask everybody about it again, and say no more of the floor than is known", async () => {
    mocks.numbers.mockResolvedValue({ ...numbersReading(130), departments: [{ name: "Kitchen", last: of(130, null) }, { name: "Bar", last: null }] });
    mocks.save.mockResolvedValue(numbersWritten(140));
    const start: NumbersSeen = { ...SEEN, numbers: of(130, null), floor: { state: "acknowledged", by: "Ailsa Reid", at: "2026-12-29T09:15:00.000Z" } };
    await open(knows("Kitchen", start));
    let arrive: (seen: NumbersSeen) => void = () => undefined;
    mocks.get.mockReturnValue(new Promise<NumbersSeen>((done) => { arrive = done; }));
    fireEvent.click(button("Change the guest numbers"));
    const form = await screen.findByRole("form", { name: "Change the guest numbers" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Expected" }), { target: { value: "140" } });
    expect(within(form).getByText("The floor will be asked to acknowledge it. You tell Kitchen and Bar yourself: nothing is sent to them.")).toBeDefined();
    fireEvent.click(within(form).getByRole("button", { name: "Save the numbers" }));
    expect(await screen.findByText("Saved: 140 expected. The floor is asked to acknowledge it. You tell Kitchen and Bar yourself: once they know, say so on the event’s page.")).toBeDefined();
    // They are on that page.
    expect(screen.queryByRole("link")).toBeNull();
    expect(says("Floor")).toBe("Asked to acknowledge this number.");
    expect(says("Kitchen")).toMatch(/^No word yet that they know this number\.Isla Grant last said they knew 130 expected/u);
    expect(onNumbers).toHaveBeenCalledWith(of(140, null));
    await act(async () => { arrive({ ...start, numbers: of(140, null), floor: { state: "asked", since: "2026-12-29T09:20:00.000Z" } }); await Promise.resolve(); });
    expect(says("Floor")).toBe("Asked to acknowledge this number. Nobody has yet. Today, 09:20");
  });

  it("are read again at once when the page hears of another number or of an acknowledgement, and not for anything else", async () => {
    const page = await open(SEEN, { follows: null });
    page.rerender(place({ follows: "130 change-1" }));
    page.rerender(place({ follows: "130 change-1", nowMs: NOW + 60_000 }));
    expect(mocks.get).toHaveBeenCalledTimes(1);
    reads({ ...SEEN, floor: { state: "acknowledged", by: "Ailsa Reid", at: "2026-12-29T09:20:00.000Z" } });
    page.rerender(place({ follows: "130" }));
    await waitFor(() => { expect(says("Floor")).toBe("Acknowledged by Ailsa Reid. Today, 09:20"); });
    expect(mocks.get).toHaveBeenCalledTimes(2);
  });

  describe("on a page that is left open", () => {
    /** So long passes, and whatever that set off has come. */
    const passes = async (ms: number): Promise<void> => {
      act(() => { vi.advanceTimersByTime(ms); });
      await atRest();
    };
    beforeEach(() => { vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }); });

    it("are read again once a minute, and show what a colleague pressed", async () => {
      await open();
      await atRest();
      await passes(59_000);
      expect(mocks.get).toHaveBeenCalledTimes(1);
      reads(knows("Kitchen", SEEN, "Struan Kerr"));
      await passes(1_000);
      await waitFor(() => { expect(says("Kitchen")).toBe("Struan Kerr says they know these numbers. Today, 09:20"); });
      expect(mocks.get).toHaveBeenCalledTimes(2);
      await atRest();
      await passes(60_000);
      expect(mocks.get).toHaveBeenCalledTimes(3);
    });

    it("are not while nobody looks at it, nor beside a press on its way", async () => {
      let arrive: (said: NumbersSaidOf) => void = () => undefined;
      mocks.tell.mockReturnValue(new Promise<NumbersSaidOf>((done) => { arrive = done; }));
      await open();
      const seen = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      await passes(120_000);
      expect(mocks.get).toHaveBeenCalledTimes(1);
      seen.mockReturnValue("visible");
      fireEvent.click(button("They know: Kitchen"));
      await passes(60_000);
      expect(mocks.get).toHaveBeenCalledTimes(1);
      arrive(answer());
      await waitFor(() => { expect(status()).not.toBe(""); });
      await atRest();
      await passes(60_000);
      expect(mocks.get).toHaveBeenCalledTimes(2);
    });

    it("are not for an account that may not read them", async () => {
      mocks.get.mockRejectedValue(new ApiError(403, "Insufficient permissions", "FORBIDDEN"));
      render(place());
      await waitFor(() => { expect(screen.queryByRole("heading")).toBeNull(); });
      await passes(60_000);
      expect(mocks.get).toHaveBeenCalledTimes(1);
    });
  });

  it("say what came of a press below the list, and keep each row as high as it was, until the numbers are others", async () => {
    mocks.tell.mockResolvedValue(answer());
    await open();
    const high = vi.spyOn(row("Kitchen"), "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 141.5));
    fireEvent.click(button("They know: Kitchen"));
    await waitFor(() => { expect(status()).not.toBe(""); });
    const list = screen.getByRole("list", { name: "Who knows the numbers" }), words = region().querySelector(".event-numbers__came");
    expect(words === null ? 0 : list.compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(list).queryByRole("alert")).toBeNull();
    expect(high).toHaveBeenCalled();
    expect(row("Kitchen").style.minHeight).toBe("141.5px");
    backOnLine({ ...knows("Kitchen"), numbers: of(140) });
    await waitFor(() => { expect(says("Kitchen")).toMatch(/^No word yet/u); });
    expect(row("Kitchen").style.minHeight).toBe("");
  });

  it("have room for another line of words in a row, buttons of one width, and the house's ring on whatever has the keyboard", () => {
    const css = readFileSync(resolve("src/components/shared/guest-numbers/event-guest-numbers.css"), "utf8").replaceAll(/\/\*[\s\S]*?\*\//gu, "");
    const rule = (selector: string): string => css.split(`\n${selector} {`)[1]?.split("}")[0] ?? "";
    expect(rule(".event-numbers__says")).toMatch(/min-height: 45px/u);
    expect(rule(".event-numbers__row > :is(.event-numbers__cta, .event-numbers__quiet)")).toMatch(/min-width: 184px; padding-inline: 14px/u);
    expect(rule('.event-numbers :is(.event-numbers__cta, .event-numbers__quiet, a, [tabindex="-1"]):focus-visible')).toMatch(/outline: 3px solid/u);
    expect(css).not.toMatch(/outline: none/u);
    // On a phone no name shares its line with the button: "Housekeeping" broke in the middle of the word.
    const phone = css.split("@media (max-width: 440px) {")[1]?.split("\n}")[0] ?? "";
    expect(phone).toMatch(/\.event-numbers__name \{ grid-column: 1 \/ -1; \}/u);
    expect(phone).toMatch(/__quiet\) \{ grid-area: 3 \/ 1 \/ auto \/ -1; justify-self: start; \}/u);
  });

  it("bring somebody who followed a link to their heading", async () => {
    reads(SEEN);
    render(place({}, "/ops/events/x#guest-numbers"));
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Guest numbers" })); });
  });

  it.each([403, 404])("leave the form as it was where who knows them is not to be read (%i)", async (code) => {
    mocks.get.mockRejectedValue(new ApiError(code, "Not here", "NOT_FOUND"));
    mocks.numbers.mockResolvedValue(numbersReading(130));
    mocks.save.mockResolvedValue(numbersWritten(140));
    render(place());
    await waitFor(() => { expect(screen.queryByRole("heading")).toBeNull(); });
    expect(screen.queryAllByRole("listitem")).toEqual([]);
    await giveExpected("140");
    expect(await screen.findByText("Saved: 140 expected. The floor is asked to acknowledge it.")).toBeDefined();
  });

  it("say when they could not be read, and read them on asking, with the form beside them all the while", async () => {
    mocks.get.mockRejectedValue(LOST);
    render(place());
    expect(await screen.findByText("Who knows the numbers could not be read. Nothing has been changed.")).toBeDefined();
    expect(button("Change the guest numbers")).toBeDefined();
    reads(SEEN);
    const again = button("Read it again");
    again.focus();
    fireEvent.click(again);
    await waitFor(() => { expect(says("Bar")).toBe("No word yet that they know these numbers."); });
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Guest numbers" }));
  });

  it("are shown to the floor's own people, who press but change no number", async () => {
    useAuthStore.setState({ user: { id: ISLA, email: "ailsa@venue.test", role: "hallkeeper", platformRole: "none", venueId: VENUE, name: "Ailsa Reid" } });
    await open();
    expect(screen.getAllByRole("button").map((one) => one.getAttribute("aria-label"))).toEqual(["They know: Kitchen", "They know: Bar"]);
  });

  it("ask about nothing once the event is over, and leave its numbers to be put right until it is closed", async () => {
    await open({ ...SEEN, over: true });
    expect(screen.getAllByRole("button").map((one) => one.textContent)).toEqual(["Change the guest numbers"]);
    cleanup();
    await open({ ...SEEN, over: true }, { over: true });
    expect(screen.queryAllByRole("button")).toEqual([]);
  });
});
