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
/** What happens to the next change: written and answered, written with its answer lost, lost on the way, never answered, or refused. */
let nextSave: "answers" | "answer lost" | "never arrives" | "silence" | "forbidden";
let nextRead: "answers" | "fails";
let holdSave: Promise<void> | null;

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function reading(): EventNumbersReading {
  return {
    numbers: stored,
    follows: {
      deal: { id: DEAL, name: "Sinclair wedding", guests: stored.headcountExpected },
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
  if (holdSave !== null) await holdSave;
  if (how === "forbidden") return json(403, { error: "Insufficient permissions", code: "FORBIDDEN" });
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
  if (how === "answer lost") throw new TypeError("Failed to fetch");
  const moved = was === now ? null : { id: DEAL, was, now };
  return json(200, {
    data: { id: EVENT },
    numbers: { ...stored, carried: { deal: now === null ? null : moved, enquiries: [], phases: moved === null ? [] : [{ ...moved, id: DINNER, name: "Dinner" }] } },
  });
}

beforeEach(() => {
  stored = { headcountExpected: 120, headcountGuaranteed: 100, headcountSetFor: null };
  sent = [];
  reads = 0;
  nextSave = "answers";
  nextRead = "answers";
  holdSave = null;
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
    type("Expected", "about 80");
    expect(screen.queryByText("Write whole guests in figures, such as 120.")).toBeNull();
    press("Save the numbers");
    expect(screen.getByText("Write whole guests in figures, such as 120.")).toBeTruthy();
    expect(box("Expected").getAttribute("aria-invalid")).toBe("true");
    expect(box("Expected").value).toBe("about 80");
    expect(document.activeElement).toBe(box("Expected"));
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

describe("when it goes wrong", () => {
  it("says that the numbers could not be read, and reads them on the next press", async () => {
    nextRead = "fails";
    place();
    press("Change the guest numbers");
    expect((await screen.findByRole("alert")).textContent).toBe("The guest numbers could not be read. Nothing has been changed.");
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

  it("claims neither when the numbers cannot be read either", async () => {
    await opened();
    type("Expected", "130");
    nextSave = "answer lost";
    nextRead = "fails";
    press("Save the numbers");
    expect(await screen.findByText("No answer came, so nobody can say whether the numbers were saved. Save them again: unchanged, it goes once.")).toBeTruthy();
    // Put away and opened again, it finds them saved.
    fireEvent.keyDown(box("Expected"), { key: "Escape" });
    press("Go on with the guest numbers");
    expect(await screen.findByText("What you typed is what is saved now.")).toBeTruthy();
    expect(sent).toHaveLength(1);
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

  it("says plainly when the account may not change them", async () => {
    await opened();
    type("Expected", "130");
    nextSave = "forbidden";
    press("Save the numbers");
    expect(await screen.findByText("Your account may not change this event's numbers. Nothing was saved.")).toBeTruthy();
    expect(box("Expected").value).toBe("130");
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
