import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emptyDietarySummary, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { ApiError } from "../../../api/client.js";
import { AS_FIRST_ADDED, isRecord, readsTheSame, readsTheSameAt, sameValue } from "../../../lib/event-details-saved-values.js";

// T-935: a save that ended with no answer may be on the layout all the same.
// Words the person then took back out, by putting the old ones back, counted as
// nobody's change, so the next save left them on the layout and said nothing.
// The sheet now reads the layout again before that next save.

interface Collision { readonly at: string; readonly stored?: unknown }

const { getConfigMock, patchMock } = vi.hoisted(() => ({
  getConfigMock: vi.fn(),
  patchMock: vi.fn((_configId: string, _body: { readonly instructions: EventInstructions }, _signal?: AbortSignal, _options?: { readonly instructionsBase?: EventInstructions; readonly instructionsToReplace?: readonly Collision[] }) =>
    Promise.resolve<object>({})),
}));

vi.mock("../../../api/configurations.js", () => ({
  getConfig: getConfigMock,
  patchConfigMetadata: patchMock,
}));

const OPENED: EventInstructions = {
  ...emptyEventInstructions(),
  specialInstructions: "Old text",
  dietary: { ...emptyDietarySummary(), otherAllergies: "One guest: shellfish." },
};
const MINE: EventInstructions = { ...OPENED, specialInstructions: "Piper arrives at 18:40" };
const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
/** The route's own answer to a save it received too late to write (PATCH /configurations/:id): nothing was written. */
const TOO_LATE = { error: "The server was too slow to save these event details, so nothing was saved. Save again.", code: "INSTRUCTIONS_SAVE_TOO_LATE" } as const;
const NOT_CHECKED = "Your last save had no answer, and the layout couldn't be read to check it. What you typed is still here and may not be saved: check your connection, then save again.";
const CHECKING = "Checking your last save first…";
const CLOSING = "Closing once this is saved.";
/** Lets the time go by in which a save the sheet heard nothing of could still land. */
const letItPass = async (): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(12_500); }); };

const holding = (instructions: EventInstructions): object => ({ id: "cfg-evt", venueId: "venue-1", userId: null, metadata: { instructions } });

beforeEach(() => {
  vi.clearAllMocks();
  patchMock.mockReset().mockImplementation((_id, body) => Promise.resolve(holding(body.instructions)));
  getConfigMock.mockReset().mockResolvedValue(holding(OPENED));
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const footer = (): HTMLElement => screen.getByRole("contentinfo");
const button = (name: string): HTMLElement => within(footer()).getByRole("button", { name });
const press = (name: string): void => { fireEvent.click(button(name)); };
const instructions = (): HTMLElement => screen.getByPlaceholderText(/^e\.g\. Fire exits/u);
const access = (): HTMLElement => screen.getByPlaceholderText(/^Service entrance/u);
const type = (field: HTMLElement, words: string): void => { fireEvent.change(field, { target: { value: words } }); };
const alertWords = (): string | null => within(footer()).queryByRole("alert")?.textContent ?? null;
const saves = (): number => patchMock.mock.calls.length;
/** What the sheet sent with its nth save, from the first. */
const sent = (n: number): { readonly mine: EventInstructions | undefined; readonly base: EventInstructions | undefined } => {
  const [, body, , options] = patchMock.mock.calls[n - 1] ?? [];
  return { mine: body?.instructions, base: options?.instructionsBase };
};
const logged = (): readonly unknown[] => useActionLogStore.getState().entries.map(({ payload, inverse }) => [inverse, payload].map((side) =>
  (side as { readonly instructions: EventInstructions }).instructions.specialInstructions));

/** The sheet with words typed in Special instructions, and a save of them whose answer never came. `held` is what the layout has by the next read. */
async function unanswered(held: EventInstructions, onClose: () => void = () => undefined): Promise<void> {
  patchMock.mockRejectedValueOnce(LOST);
  render(<EventDetailsPanel open onClose={onClose} />);
  await screen.findByDisplayValue("Old text");
  type(instructions(), MINE.specialInstructions);
  press("Save");
  await within(footer()).findByRole("alert");
  expect(getConfigMock).toHaveBeenCalledTimes(1);
  getConfigMock.mockResolvedValue(holding(held));
}

describe("an Event details save after one that had no answer (T-935)", () => {
  it("takes back out words that were stored after all, when the person has put the old ones back", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await unanswered(MINE);
    type(instructions(), "Old text");
    // Nobody knows yet whether the layout holds them, so nothing here is called saved.
    expect(within(footer()).getByText("Unsaved changes")).toBeTruthy();

    press("Save");
    // Found there, they may still be a colleague's same words with that save on its way: read again once it cannot land.
    await within(footer()).findAllByText(CHECKING);
    expect(saves()).toBe(1);
    await letItPass();

    await within(footer()).findByText(/^Saved at /u);
    expect(getConfigMock).toHaveBeenCalledTimes(3);
    expect(saves()).toBe(2);
    expect(sent(2)).toEqual({ mine: OPENED, base: MINE });
    expect(alertWords()).toBeNull();
  });

  it("does the same before it saves and closes, and closes only once that has landed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onClose = vi.fn();
    await unanswered(MINE, onClose);
    type(instructions(), "Old text");
    type(access(), "Side door only");
    let land: () => void = () => undefined;
    patchMock.mockImplementationOnce((_id, body) => new Promise<object>((resolve) => { land = () => { resolve(holding(body.instructions)); }; }));

    press("Close");
    press("Save and close");
    await letItPass();

    await waitFor(() => { expect(saves()).toBe(2); });
    expect(sent(2)).toEqual({ mine: { ...OPENED, accessNotes: "Side door only" }, base: MINE });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { land(); await Promise.resolve(); });
    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });
  });

  it("asks before it closes, though the sheet reads as it did when it opened", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onClose = vi.fn();
    await unanswered(MINE, onClose);
    type(instructions(), "Old text");

    press("Close");

    expect(within(footer()).getByRole("alertdialog")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    press("Save and close");
    await letItPass();
    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });
    expect(sent(2)).toEqual({ mine: OPENED, base: MINE });
  });

  // Whichever of their two values the sheet shows is sent as a change from the other, so the API refuses it over the colleague's.
  it.each<[string, EventInstructions, EventInstructions]>([
    ["put back the old words", OPENED, MINE],
    ["kept the new ones", MINE, OPENED],
  ])("has a colleague's change made in between to the same field asked about, when the person has %s", async (_what, mine, base) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await unanswered({ ...OPENED, specialInstructions: "Their text" });
    type(instructions(), mine.specialInstructions);
    patchMock.mockRejectedValueOnce(new ApiError(409, "Nothing was saved.", "INSTRUCTIONS_CHANGED", { sections: ["specialInstructions"], collisions: [{ at: "specialInstructions", stored: "Their text" }] }));

    press("Save");
    // That save could still land, and be refused or not: the layout is read again once it cannot.
    await within(footer()).findAllByText(CHECKING);
    expect(saves()).toBe(1);
    await letItPass();

    expect((await within(footer()).findByRole("group", { name: /^These details changed/u })).textContent).toContain("Their text");
    expect(sent(2)).toEqual({ mine, base });
    expect(instructions()).toHaveProperty("value", mine.specialInstructions);
  });

  it("leaves a colleague's change made in between to another field as it is, and shows it once saved", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const both = { ...MINE, accessNotes: "Their access note" };
    await unanswered(both);
    type(instructions(), "Old text");
    patchMock.mockResolvedValueOnce(holding({ ...OPENED, accessNotes: "Their access note" }));

    press("Save");
    await letItPass();

    await within(footer()).findByText(/^Saved at /u);
    expect(sent(2)).toEqual({ mine: OPENED, base: MINE });
    expect(access()).toHaveProperty("value", "Their access note");
  });

  it("calls the words saved without sending them again when the layout holds them, and records that change once", async () => {
    await unanswered({ ...MINE, accessNotes: "Their access note" });
    expect(logged()).toEqual([]);

    press("Save");

    await within(footer()).findByText(/^Saved at /u);
    expect(saves()).toBe(1);
    expect(alertWords()).toBeNull();
    expect(logged()).toEqual([["Old text", "Piper arrives at 18:40"]]);
    expect(access()).toHaveProperty("value", "Their access note");
    // Settled: the next change is saved from there, with no reading first.
    type(instructions(), "Piper arrives at 18:50");
    press("Save");
    await waitFor(() => { expect(saves()).toBe(2); });
    expect(sent(2).base).toEqual({ ...MINE, accessNotes: "Their access note" });
    expect(getConfigMock).toHaveBeenCalledTimes(2);
    await within(footer()).findByText(/^Saved at /u);
  });

  it("sends them from the opening copy at once when the layout does not hold them, since that save landing late would write the same", async () => {
    await unanswered(OPENED);
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    expect(sent(2)).toEqual({ mine: MINE, base: OPENED });
    expect(getConfigMock).toHaveBeenCalledTimes(2);
  });

  it("says nothing is unsaved when they were put back, once that save can no longer land, and not before", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await unanswered(OPENED);
    type(instructions(), "Old text");
    press("Save");
    await within(footer()).findAllByText(CHECKING);
    expect(within(footer()).getByRole("status").textContent).toBe(CHECKING);
    await letItPass();
    // Nothing was sent by this press, so it is not called saved either.
    await within(footer()).findByText("No unsaved changes");
    expect(getConfigMock).toHaveBeenCalledTimes(3);
    expect(saves()).toBe(1);
    expect(logged()).toEqual([]);
  });

  it("sends nothing, calls nothing saved and keeps the typing when the layout cannot be read, and reads it again the next time", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onClose = vi.fn();
    await unanswered(MINE, onClose);
    getConfigMock.mockRejectedValueOnce(LOST).mockResolvedValueOnce({ id: "cfg-evt", metadata: { instructions: { specialInstructions: 5 } } });
    type(instructions(), "Old text");

    press("Close");
    press("Save and close");
    expect((await within(footer()).findByText(NOT_CHECKED)).getAttribute("role")).toBe("alert");
    expect(onClose).not.toHaveBeenCalled();
    // Nor when what comes back does not read as event details.
    press("Save");
    await waitFor(() => { expect(getConfigMock).toHaveBeenCalledTimes(3); });
    await waitFor(() => { expect(button("Save")).toHaveProperty("disabled", false); });
    expect(alertWords()).toBe(NOT_CHECKED);

    expect(saves()).toBe(1);
    expect(instructions()).toHaveProperty("value", "Old text");
    expect(within(footer()).getByText("Unsaved changes")).toBeTruthy();

    press("Save");
    await letItPass();
    await within(footer()).findByText(/^Saved at /u);
    expect(sent(2)).toEqual({ mine: OPENED, base: MINE });
  });

  it("gives up on that reading as it does on a save, after fifteen seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await unanswered(MINE);
      getConfigMock.mockReturnValueOnce(new Promise(() => undefined));
      press("Save");
      await act(async () => { await vi.advanceTimersByTimeAsync(15_500); });
      expect(alertWords()).toBe(NOT_CHECKED);
      expect(saves()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves what is typed while the layout is being read as typed, and still to be saved", async () => {
    await unanswered({ ...MINE, accessNotes: "Their access note" });
    let answer: () => void = () => undefined;
    getConfigMock.mockReturnValueOnce(new Promise((resolve) => { answer = () => { resolve(holding({ ...MINE, accessNotes: "Their access note" })); }; }));
    press("Save");
    type(instructions(), "Piper arrives at 18:40, then speeches");

    await act(async () => { answer(); await Promise.resolve(); });

    await waitFor(() => { expect(button("Save")).toHaveProperty("disabled", false); });
    expect(instructions()).toHaveProperty("value", "Piper arrives at 18:40, then speeches");
    expect(access()).toHaveProperty("value", "");
    expect(within(footer()).getByText("Unsaved changes")).toBeTruthy();
  });

  it("reads nothing again after a save the server refused", async () => {
    // The route's own answer to a layout this account cannot change.
    patchMock.mockRejectedValueOnce(new ApiError(403, "Insufficient permissions", "FORBIDDEN"));
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue("Old text");
    type(instructions(), MINE.specialInstructions);
    press("Save");
    await within(footer()).findByRole("alert");
    type(instructions(), "Old text");
    expect(within(footer()).getByText("No unsaved changes")).toBeTruthy();
    type(instructions(), MINE.specialInstructions);
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    expect(getConfigMock).toHaveBeenCalledTimes(1);
  });

  it("forgets the unanswered save once the sheet has been opened afresh", async () => {
    patchMock.mockRejectedValueOnce(LOST);
    const sheet = render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue("Old text");
    type(instructions(), MINE.specialInstructions);
    press("Save");
    await within(footer()).findByRole("alert");

    sheet.rerender(<EventDetailsPanel open={false} onClose={() => undefined} />);
    getConfigMock.mockResolvedValue(holding(MINE));
    sheet.rerender(<EventDetailsPanel open onClose={() => undefined} />);

    await screen.findByDisplayValue(MINE.specialInstructions);
    expect(within(footer()).getByText("No unsaved changes")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// The same against a stand-in for the layout, which merges each save as the API
// does (packages/api/src/lib/event-instructions-merge.ts, which a web test
// cannot import): a field the save left alone keeps what is stored, a field
// changed on one side only takes that side's value, and a field changed on both
// to different values refuses the save unless the person chose theirs over
// exactly that. Every copy goes through JSON, as a request does.
// ---------------------------------------------------------------------------

type Patch = (id: string, body: { readonly instructions: EventInstructions }, signal?: AbortSignal, options?: { readonly instructionsBase?: EventInstructions; readonly instructionsToReplace?: readonly Collision[] }) => Promise<object>;

let layout: EventInstructions = OPENED;
const json = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const isBlock = (value: unknown): value is Readonly<Record<string, unknown>> | undefined => value === undefined || isRecord(value);

function merged(base: unknown, mine: unknown, current: unknown, path: readonly string[], collisions: Collision[]): unknown {
  if (sameValue(mine, base)) return current;
  if (sameValue(current, base) || sameValue(current, mine)) return mine;
  const was = base === null && isRecord(mine) && isRecord(current) ? AS_FIRST_ADDED[path[0] ?? ""] : base;
  if (isBlock(was) && isBlock(mine) && isBlock(current) && readsTheSame(mine?.["name"], current?.["name"])) {
    const keys = [...new Set([was, mine, current].flatMap((copy) => Object.keys(copy ?? {})))];
    return Object.fromEntries(keys.map((key) => [key, merged(was?.[key], mine?.[key], current?.[key], [...path, key], collisions)]).filter(([, value]) => value !== undefined));
  }
  if (readsTheSameAt(path, current, base) || readsTheSameAt(path, current, mine)) return mine;
  if (readsTheSameAt(path, mine, base)) return current;
  collisions.push({ at: path.join("."), stored: current });
  return mine;
}

/** One save as the route takes it: refused on a collision the person was not told of, else written. */
function write(body: { readonly instructions: EventInstructions }, options?: { readonly instructionsBase?: EventInstructions; readonly instructionsToReplace?: readonly Collision[] }): object {
  const collisions: Collision[] = [];
  const next = merged(json(options?.instructionsBase), json(body.instructions), json(layout), [], collisions);
  const told = collisions.every(({ at, stored }) => (options?.instructionsToReplace ?? []).some((one) => one.at === at && readsTheSame(one.stored, stored)));
  if (!told) throw new ApiError(409, "Nothing was saved.", "INSTRUCTIONS_CHANGED", { sections: [...new Set(collisions.map(({ at }) => at.split(".")[0]))], collisions });
  layout = next as EventInstructions;
  return holding(json(layout));
}

const lands: Patch = async (_id, body, _signal, options) => { await Promise.resolve(); return write(body, options); };
/** Written to the layout; the answer never reaches the sheet. */
const storedButLost: Patch = async (id, body, signal, options) => { await lands(id, body, signal, options); throw LOST; };
/** Never reaches the layout. */
const neverArrives: Patch = async () => { await Promise.resolve(); throw LOST; };

describe("a save after one that had no answer, against a stand-in for the layout (T-935)", () => {
  beforeEach(() => {
    layout = { ...emptyEventInstructions(), specialInstructions: "Old text" };
    getConfigMock.mockReset().mockImplementation(() => Promise.resolve(holding(json(layout))));
    patchMock.mockReset().mockImplementation(lands);
  });

  const notice = (): HTMLElement | null => within(footer()).queryByRole("group", { name: /^These details changed/u });
  const footerSays = (): string => footer().textContent ?? "";
  const question = (): HTMLElement | null => within(footer()).queryByRole("alertdialog");
  const offered = (name: string): HTMLElement | null => within(footer()).queryByRole("button", { name });

  async function openSheet(): Promise<{ readonly onClose: ReturnType<typeof vi.fn>; readonly show: (shown: boolean) => void }> {
    const onClose = vi.fn();
    const view = render(<EventDetailsPanel open onClose={onClose} />);
    await screen.findByDisplayValue(layout.specialInstructions);
    return { onClose, show: (shown) => { view.rerender(<EventDetailsPanel open={shown} onClose={onClose} />); } };
  }
  async function saveWithNoAnswer(how: Patch): Promise<void> {
    patchMock.mockImplementationOnce(how);
    press("Save");
    await within(footer()).findByRole("alert");
  }
  /** Types "Mine" and saves; the request is still on its way when the sheet gives up on it. Returns how it lands. */
  async function givenUpOn(): Promise<() => Promise<void>> {
    let land: () => void = () => undefined;
    patchMock.mockImplementationOnce((_id, body, _signal, options) => new Promise<object>((resolve, reject) => {
      land = () => { try { resolve(write(body, options)); } catch (refused) { reject(refused instanceof Error ? refused : new Error("refused")); } };
    }));
    type(instructions(), "Mine");
    press("Save");
    await act(async () => { await vi.advanceTimersByTimeAsync(15_500); });
    await within(footer()).findByRole("alert");
    return async () => { await act(async () => { land(); await Promise.resolve(); }); };
  }

  it("keeps asking about a colleague's change, whichever of their own words the person types after being asked", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const sheet = await openSheet();
    type(instructions(), "Mine");
    await saveWithNoAnswer(neverArrives);
    layout = { ...layout, specialInstructions: "Theirs" };
    type(instructions(), "Old text");
    press("Save");
    await within(footer()).findAllByText(CHECKING);
    await letItPass();
    await waitFor(() => { expect(notice()?.textContent).toContain("Theirs"); });

    // They want their own words after all, and type them again: still asked, nothing called saved, and Close asks.
    type(instructions(), "Mine");
    expect(notice()).not.toBeNull();
    expect(footerSays()).not.toMatch(/Saved at|No unsaved changes/u);
    press("Close");
    expect(question()).not.toBeNull();
    expect(sheet.onClose).not.toHaveBeenCalled();
    press("Keep editing");

    press("Replace with mine");
    await within(footer()).findByText(/^Saved at /u);
    expect(layout.specialInstructions).toBe("Mine");
  });

  /** Opens on "Old text", saves "Mine" with no answer, a colleague saves "Theirs", the person puts "Old text" back and is asked. */
  async function askedAfterPuttingBack(): Promise<Awaited<ReturnType<typeof openSheet>>> {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const sheet = await openSheet();
    type(instructions(), "Mine");
    await saveWithNoAnswer(neverArrives);
    layout = { ...layout, specialInstructions: "Theirs" };
    type(instructions(), "Old text");
    press("Save");
    await within(footer()).findAllByText(CHECKING);
    await letItPass();
    await waitFor(() => { expect(notice()?.textContent).toContain("Theirs"); });
    return sheet;
  }

  it("puts the old words back over a colleague's when the person, asked, replaces with them", async () => {
    await askedAfterPuttingBack();
    press("Replace with mine");
    await within(footer()).findByText(/^Saved at /u);
    expect(layout.specialInstructions).toBe("Old text");
  });

  it("has nothing left to save once the person, asked, uses what is saved there", async () => {
    const sheet = await askedAfterPuttingBack();
    press("Use what is saved");
    expect(instructions()).toHaveProperty("value", "Theirs");
    expect(within(footer()).getByRole("status").textContent).toBe("Now showing what is saved in Special instructions.");
    press("Close");
    expect(sheet.onClose).toHaveBeenCalledTimes(1);
    expect(saves()).toBe(2);
  });

  it("forgets what was left unsettled once the sheet has been opened afresh", async () => {
    const sheet = await askedAfterPuttingBack();
    sheet.show(false);
    sheet.show(true);
    await screen.findByDisplayValue("Theirs");
    expect(within(footer()).getByText("No unsaved changes")).toBeTruthy();
    expect(notice()).toBeNull();
  });

  it("does not say a count is saved while the layout holds another, after being asked about it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    layout = { ...layout, dietary: { ...emptyDietarySummary(), vegan: 3 } };
    await openSheet();
    const vegan = (): HTMLElement => screen.getByLabelText("Vegan");
    type(access(), "Side door only");
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    type(vegan(), "5");
    await saveWithNoAnswer(neverArrives);
    layout = { ...layout, dietary: { ...emptyDietarySummary(), vegan: 7 } };
    type(vegan(), "3");
    press("Save");
    await within(footer()).findAllByText(CHECKING);
    await letItPass();
    await waitFor(() => { expect(notice()).not.toBeNull(); });

    type(vegan(), "5");

    expect(notice()).not.toBeNull();
    expect(footerSays()).not.toMatch(/Saved at|No unsaved changes/u);
    expect(layout.dietary?.vegan).toBe(7);
  });

  it("waits, before saving words taken back out, until a save given up on can no longer land, and takes them off when it did", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openSheet();
    const land = await givenUpOn();
    type(instructions(), "Old text");
    press("Save");
    await within(footer()).findAllByText(CHECKING);
    expect(saves()).toBe(1);
    expect(button("Saving…")).toBeTruthy();

    // It lands while the sheet waits, within the API's limit.
    await land();
    expect(layout.specialInstructions).toBe("Mine");
    await letItPass();

    await within(footer()).findByText(/^Saved at /u);
    expect(layout.specialInstructions).toBe("Old text");
    expect(getConfigMock).toHaveBeenCalledTimes(3);
  });

  it("saves nothing, and says nothing is unsaved, once a save given up on can no longer land and is not there", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const sheet = await openSheet();
    await givenUpOn();
    type(instructions(), "Old text");
    press("Save");
    await within(footer()).findAllByText(CHECKING);
    // Not while it could still land: Close asks.
    press("Close");
    await letItPass();
    await within(footer()).findByText("No unsaved changes");
    expect(saves()).toBe(1);
    expect(layout.specialInstructions).toBe("Old text");
    expect(sheet.onClose).toHaveBeenCalledTimes(1);
  });

  /** Saves what is typed; the connection drops at once, but the request is on its way all the same. Returns how it lands. */
  async function droppedOnItsWay(): Promise<() => Promise<void>> {
    let land: () => void = () => undefined;
    patchMock.mockImplementationOnce((_id, body, _signal, options) => {
      land = () => { write(body, options); };
      return Promise.reject(LOST);
    });
    press("Save");
    await within(footer()).findByRole("alert");
    return async () => { await act(async () => { land(); await Promise.resolve(); }); };
  }

  it("offers to save words taken out later, when the save that lost them landed after the next one was refused over another field", async () => {
    await openSheet();
    type(instructions(), "Mine");
    const land = await droppedOnItsWay();
    // A colleague changes the access notes; the person changes them too, and saves again with "Mine" still typed.
    layout = { ...layout, accessNotes: "North door." };
    type(access(), "Side door only");
    press("Save");
    await waitFor(() => { expect(notice()?.textContent).toContain("North door."); });
    // The first save lands now, after the second was refused, and the sheet hears nothing of it.
    await land();
    expect(layout.specialInstructions).toBe("Mine");
    press("Use what is saved");

    type(instructions(), "Old text");
    expect(within(footer()).queryByText("No unsaved changes")).toBeNull();
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    expect(layout).toMatchObject({ specialInstructions: "Old text", accessNotes: "North door." });
  });

  it("takes them out as well when the old words are typed back with a line break after them", async () => {
    await openSheet();
    type(instructions(), "Mine");
    const land = await droppedOnItsWay();
    layout = { ...layout, accessNotes: "North door." };
    type(access(), "Side door only");
    press("Save");
    await waitFor(() => { expect(notice()?.textContent).toContain("North door."); });
    await land();
    press("Use what is saved");

    type(instructions(), "Old text\n");
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    expect(layout.specialInstructions.trim()).toBe("Old text");
  });

  it("asks no more once the old words are typed back, a space after them or not, and then shows what is saved", async () => {
    await openSheet();
    for (const typedBack of ["Old text ", "Old text\n"]) {
      layout = { ...layout, specialInstructions: "Theirs" };
      type(instructions(), "Mine");
      press("Save");
      await waitFor(() => { expect(notice()?.textContent).toContain("Theirs"); });
      // Put back: no "Replace with mine" that would write nothing and be called saved.
      type(instructions(), typedBack);
      expect(notice()).toBeNull();
      expect(offered("Replace with mine")).toBeNull();
      press("Save");
      await within(footer()).findByText(/^Saved at /u);
      expect(layout.specialInstructions).toBe("Theirs");
      expect((instructions() as HTMLTextAreaElement).value).toBe("Theirs");
      cleanup();
      layout = { ...layout, specialInstructions: "Old text" };
      await openSheet();
    }
  });

  it("asks about the section, not about a note emptied in it there, once the section is taken off here", async () => {
    layout = { ...layout, dietary: { ...emptyDietarySummary(), vegetarian: 4, otherAllergies: "One guest: nuts." } };
    await openSheet();
    type(screen.getByDisplayValue("One guest: nuts."), "Two guests: nuts.");
    layout = { ...layout, dietary: { ...emptyDietarySummary(), vegetarian: 4, otherAllergies: "" } };
    press("Save");
    await waitFor(() => { expect(notice()?.textContent).toContain("Now empty"); });
    // Off with the whole section: "Now empty" beside nothing is no choice, so the notice goes and Save is the way on.
    fireEvent.click(screen.getByRole("button", { name: "Remove dietary block" }));
    expect(notice()).toBeNull();
    press("Save");
    await waitFor(() => { expect(notice()?.textContent).toContain("Vegetarian"); });
    expect(layout.dietary).toMatchObject({ vegetarian: 4, otherAllergies: "" });
  });

  it("waits all the same when part of that save is found on the layout, since a colleague may have saved the same words", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openSheet();
    type(instructions(), "Mine");
    type(access(), "Side door only");
    const land = await droppedOnItsWay();
    layout = { ...layout, specialInstructions: "Mine" };
    type(access(), "");
    press("Save");
    await within(footer()).findAllByText(CHECKING);
    expect(saves()).toBe(1);

    // The lost save lands while the sheet waits, within the API's limit.
    await land();
    expect(layout.accessNotes).toBe("Side door only");
    await letItPass();

    await within(footer()).findByText(/^Saved at /u);
    expect(layout).toMatchObject({ specialInstructions: "Mine", accessNotes: "" });
  });

  it("waits, before taking words back out that the layout shows, since they may be a colleague's same words with that save still on its way", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openSheet();
    type(instructions(), "Mine");
    const land = await droppedOnItsWay();
    layout = { ...layout, specialInstructions: "Mine" };
    type(instructions(), "Old text");
    press("Save");
    await within(footer()).findAllByText(CHECKING);
    expect(saves()).toBe(1);

    // The lost save lands while the sheet waits: it would otherwise have put "Mine" back after this save took it out.
    await land();
    await letItPass();

    await within(footer()).findByText(/^Saved at /u);
    expect(layout.specialInstructions).toBe("Old text");
  });

  it("reads the layout again when its reading was begun before that save could no longer land, however late it answers", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openSheet();
    type(instructions(), "Mine");
    const land = await droppedOnItsWay();
    type(instructions(), "Old text");
    // The reading holds the layout as it was when it was begun, and answers late.
    let answer: () => void = () => undefined;
    getConfigMock.mockImplementationOnce(() => {
      const then = json(layout);
      return new Promise((resolve) => { answer = () => { resolve(holding(then)); }; });
    });
    press("Save");
    await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
    await land();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    await act(async () => { answer(); await Promise.resolve(); });

    await within(footer()).findByText(/^Saved at /u);
    expect(layout.specialInstructions).toBe("Old text");
    expect(getConfigMock).toHaveBeenCalledTimes(3);
  });

  it("closes on Save and close only once the layout holds what the sheet shows, a save given up on that landed late included", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const sheet = await openSheet();
    const land = await givenUpOn();
    type(instructions(), "Old text");
    type(access(), "Side door only");
    press("Close");
    press("Save and close");
    await within(footer()).findAllByText(CLOSING);
    await land();
    expect(sheet.onClose).not.toHaveBeenCalled();
    await letItPass();

    await waitFor(() => { expect(sheet.onClose).toHaveBeenCalledTimes(1); });
    expect(layout).toMatchObject({ specialInstructions: "Old text", accessNotes: "Side door only" });
  });

  it("gives way, when Replace with mine has no answer, to that failure and to Save, which finds out what was stored", async () => {
    await openSheet();
    type(instructions(), "Mine");
    layout = { ...layout, specialInstructions: "Theirs" };
    press("Save");
    await waitFor(() => { expect(notice()).not.toBeNull(); });
    patchMock.mockImplementationOnce(storedButLost);
    press("Replace with mine");
    await within(footer()).findByRole("alert");
    expect(layout.specialInstructions).toBe("Mine");

    // What it says is saved now may no longer be so: it is not shown, nor offered to be taken.
    expect(notice()).toBeNull();
    expect(offered("Use what is saved")).toBeNull();
    expect(footerSays()).toContain("Unsaved changes");
    expect(footerSays()).not.toContain("Now showing what is saved");
    await waitFor(() => { expect(document.activeElement).toBe(button("Save")); });
    press("Close");
    expect(question()?.textContent).toContain("Your last save had no answer, so it may or may not be on the layout. Saving now checks that first.");
    press("Keep editing");

    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    expect(saves()).toBe(2);
    expect(layout.specialInstructions).toBe("Mine");
  });

  it("asks again, when Replace with mine never arrived, once it can no longer land", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openSheet();
    type(instructions(), "Mine");
    layout = { ...layout, specialInstructions: "Theirs" };
    press("Save");
    await waitFor(() => { expect(notice()).not.toBeNull(); });
    patchMock.mockImplementationOnce(neverArrives);
    press("Replace with mine");
    await within(footer()).findByRole("alert");

    press("Save");
    await within(footer()).findAllByText(CHECKING);
    await letItPass();

    await waitFor(() => { expect(notice()?.textContent).toContain("Theirs"); });
    expect(layout.specialInstructions).toBe("Theirs");
    expect(offered("Use what is saved")).not.toBeNull();
  });

  /** Opens on "Old text"; a colleague saved "Theirs"; the person's "Mine" is refused, they press Replace with mine, and it never arrives. */
  async function replaceLost(): Promise<void> {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openSheet();
    type(instructions(), "Mine");
    layout = { ...layout, specialInstructions: "Theirs" };
    press("Save");
    await waitFor(() => { expect(notice()).not.toBeNull(); });
    patchMock.mockImplementationOnce(neverArrives);
    press("Replace with mine");
    await within(footer()).findByRole("alert");
  }

  it("does not show the refusal from before a lost Replace with mine again while the save after the reading is on its way", async () => {
    await replaceLost();
    // By the time Save is pressed the colleague has changed their words again.
    layout = { ...layout, specialInstructions: "Theirs, and more" };
    let answer: () => void = () => undefined;
    patchMock.mockImplementationOnce((_id, body, _signal, options) => new Promise<object>((resolve, reject) => {
      answer = () => { try { resolve(write(body, options)); } catch (refused) { reject(refused instanceof Error ? refused : new Error("refused")); } };
    }));
    const save = button("Save");
    save.focus();
    fireEvent.click(save);
    await act(async () => { await vi.advanceTimersByTimeAsync(13_000); });
    await waitFor(() => { expect(saves()).toBe(3); });

    // On its way: nothing says "Theirs" is saved, where the layout holds more, and the keyboard is still on Save.
    expect(notice()).toBeNull();
    expect(footerSays()).not.toContain("Saved now");
    expect(document.activeElement).toBe(save);
    await act(async () => { answer(); await Promise.resolve(); });

    // Refused afresh, with what the layout holds now.
    await waitFor(() => { expect(notice()?.textContent).toContain("Theirs, and more"); });
  });

  it("does not show the refusal from before a lost Replace with mine again when the reading finds those words gone and the save then fails", async () => {
    await replaceLost();
    // The colleague puts the opening words back. The save after the reading has nothing to collide with, and is too late to write.
    layout = { ...layout, specialInstructions: "Old text" };
    patchMock.mockImplementationOnce(() => Promise.reject(new ApiError(503, TOO_LATE.error, TOO_LATE.code, undefined, TOO_LATE)));
    press("Save");
    await act(async () => { await vi.advanceTimersByTimeAsync(13_000); });

    await waitFor(() => { expect(alertWords()).toBe(TOO_LATE.error); });
    expect(saves()).toBe(3);
    expect(notice()).toBeNull();
    expect(offered("Use what is saved")).toBeNull();
    expect(footerSays()).not.toContain("Now showing what is saved");
    expect(button("Save")).toBeTruthy();
  });

  it("keeps the keyboard on Save while it checks the last save and saves, saying it is busy rather than switching off", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openSheet();
    const land = await givenUpOn();
    type(instructions(), "Old text");
    const save = button("Save");
    save.focus();
    fireEvent.click(save);
    await within(footer()).findAllByText(CHECKING);

    expect(save).toHaveProperty("disabled", false);
    expect(save.getAttribute("aria-disabled")).toBe("true");
    expect(save.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(save);
    // A second press while it works does nothing more: no second reading, no second save.
    const reads = getConfigMock.mock.calls.length;
    fireEvent.click(save);
    expect(getConfigMock).toHaveBeenCalledTimes(reads);

    await land();
    await letItPass();
    await within(footer()).findByText(/^Saved at /u);
    expect(document.activeElement).toBe(save);
    expect(save.getAttribute("aria-disabled")).toBeNull();
    expect(save.getAttribute("aria-busy")).toBe("false");
    expect(saves()).toBe(2);
  });

  it("asks the browser to keep the page, as Close asks, after a save with no answer whose words were put back", async () => {
    await openSheet();
    type(instructions(), "Mine");
    await saveWithNoAnswer(storedButLost);
    type(instructions(), "Old text");
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);
  });

  it("stays open on a click beside it after a save with no answer whose words were put back", async () => {
    const sheet = await openSheet();
    type(instructions(), "Mine");
    await saveWithNoAnswer(storedButLost);
    type(instructions(), "Old text");
    fireEvent.click(screen.getByRole("dialog", { name: "Event details" }));
    expect(sheet.onClose).not.toHaveBeenCalled();
  });

  it("leaves a sheet opened afresh while the layout was being read alone, and sends nothing from the old one", async () => {
    const sheet = await openSheet();
    type(instructions(), "Mine");
    await saveWithNoAnswer(neverArrives);
    let answer: () => void = () => undefined;
    getConfigMock.mockImplementationOnce(() => new Promise((resolve) => { answer = () => { resolve(holding(json(layout))); }; }));
    press("Save");
    sheet.show(false);
    sheet.show(true);
    await screen.findByDisplayValue("Old text");

    await act(async () => { answer(); await Promise.resolve(); });

    await waitFor(() => { expect(within(footer()).getByText("No unsaved changes")).toBeTruthy(); });
    expect(saves()).toBe(1);
    expect(layout.specialInstructions).toBe("Old text");
  });
});
