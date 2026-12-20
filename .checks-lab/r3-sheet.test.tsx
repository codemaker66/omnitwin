import { appendFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EventInstructionsSchema, emptyDietarySummary, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { ApiError } from "../../../api/client.js";
import { instructionsChangedBody, mergeInstructions, settledInstructions } from "../../../../../api/src/lib/event-instructions-merge.js";

// Checks lab, measuring only. The real Event details sheet against a stand-in for the API that keeps one layout and
// merges each save with the API's own module, through JSON, as the route does. Each case states what a person needs;
// a case that fails shows where the sheet does not give it. What was seen is written beside the results.

const OUT = process.env["LAB_OUT"] ?? process.env["PROBE_OUT"] ?? "";
const saw = (label: string, value: unknown): void => {
  if (OUT !== "") appendFileSync(`${OUT}/r3-sheet-observed.txt`, `${label} ${JSON.stringify(value)}\n`, "utf8");
};

const { getConfigMock, patchMock } = vi.hoisted(() => ({ getConfigMock: vi.fn(), patchMock: vi.fn() }));
vi.mock("../../../api/configurations.js", () => ({ getConfig: getConfigMock, patchConfigMetadata: patchMock }));

interface Collision { readonly at: string; readonly stored?: unknown }
interface Options { readonly instructionsBase: EventInstructions; readonly instructionsToReplace?: readonly Collision[] }
type Patch = (id: string, body: { readonly instructions: EventInstructions }, signal: AbortSignal | undefined, options: Options) => Promise<object>;

/** The layout as the stand-in holds it. */
let stored: EventInstructions = emptyEventInstructions();
const json = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const layout = (): object => ({ id: "cfg-evt", venueId: "venue-1", userId: null, metadata: { instructions: json(stored) } });

/** One save of instructions, as the route takes it: refused with the API's own body on a collision, else written. */
function write(body: { readonly instructions: EventInstructions }, options: Options): object {
  const base = EventInstructionsSchema.parse(json(options.instructionsBase));
  const mine = EventInstructionsSchema.parse(json(body.instructions));
  const merge = mergeInstructions(base, mine, settledInstructions(json(stored)), json(options.instructionsToReplace ?? []));
  if (merge.kind === "conflict") {
    const refusal = json(instructionsChangedBody(merge));
    throw new ApiError(409, refusal.error, refusal.code, refusal.details, refusal);
  }
  stored = EventInstructionsSchema.parse(json(merge.instructions));
  return layout();
}
const lands: Patch = async (_id, body, _signal, options) => { await Promise.resolve(); return write(body, options); };
const noAnswer = (): ApiError => new ApiError(0, "Network error: check your connection", "NETWORK_ERROR");
/** Written to the layout; the answer never reaches the sheet. */
const storedButUnanswered: Patch = async (id, body, signal, options) => { await lands(id, body, signal, options); throw noAnswer(); };
/** Never reaches the layout. */
const neverArrives: Patch = async () => { await Promise.resolve(); throw noAnswer(); };

beforeEach(() => {
  vi.clearAllMocks();
  stored = { ...emptyEventInstructions(), specialInstructions: "Old text" };
  getConfigMock.mockReset().mockImplementation(() => Promise.resolve(layout()));
  patchMock.mockReset().mockImplementation(lands);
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
const footerWords = (): string => footer().textContent ?? "";
const offered = (name: string): HTMLElement | null => within(footer()).queryByRole("button", { name });
const press = (name: string): void => { fireEvent.click(within(footer()).getByRole("button", { name })); };
const special = (): HTMLTextAreaElement => screen.getByPlaceholderText(/^e\.g\. Fire exits/u);
const access = (): HTMLTextAreaElement => screen.getByPlaceholderText(/^Service entrance/u);
const type = (field: HTMLElement, words: string): void => { fireEvent.change(field, { target: { value: words } }); };
const notice = (): HTMLElement | null => within(footer()).queryByRole("group", { name: /^These details changed/u });
const question = (): HTMLElement | null => within(footer()).queryByRole("alertdialog");
const quiet = async (): Promise<void> => {
  await waitFor(() => { expect(within(footer()).queryAllByRole("button", { name: /Saving/u })).toEqual([]); });
};
const saves = (): number => patchMock.mock.calls.length;

async function open(first = "Old text"): Promise<{ readonly closed: () => number; readonly show: (open: boolean) => void }> {
  const onClose = vi.fn();
  const view = render(<EventDetailsPanel open onClose={onClose} />);
  await screen.findByDisplayValue(first);
  return { closed: () => onClose.mock.calls.length, show: (shown) => { view.rerender(<EventDetailsPanel open={shown} onClose={onClose} />); } };
}

/** Presses Save for what is in the sheet; the save goes as `how` says and the sheet hears nothing back. */
async function saveUnanswered(how: Patch): Promise<void> {
  patchMock.mockImplementationOnce(how);
  press("Save");
  await within(footer()).findByRole("alert");
}

describe("r3: asked about a colleague's change after a save with no answer", () => {
  it("A1 words typed after being asked are saved, still asked about or called unsaved: never left as settled while the layout holds other words", async () => {
    const sheet = await open();
    type(special(), "Mine");
    await saveUnanswered(neverArrives);
    stored = { ...stored, specialInstructions: "Theirs" };
    // The person takes their words back out and saves. The layout is read; the save is refused over the colleague's.
    type(special(), "Old text");
    press("Save");
    await waitFor(() => { expect(notice()).not.toBeNull(); });
    expect(notice()?.textContent).toContain("Theirs");
    // They want their own words after all, and type them in the field.
    type(special(), "Mine");
    const afterTyping = { footer: footerWords(), noticeStands: notice() !== null, saveOffered: offered("Save") !== null };
    const before = saves();
    if (offered("Save") !== null) { press("Save"); await quiet(); }
    const sent = saves() - before;
    press("Close");
    const asked = question() !== null;
    saw("A1", { afterTyping, sent, asked, closed: sheet.closed(), layout: stored.specialInstructions, shown: sheet.closed() > 0 ? "Mine" : special().value });
    expect(sheet.closed() > 0 && !asked && stored.specialInstructions !== "Mine").toBe(false);
  });

  it("A2 the same with a count, after an earlier save that landed: 'Saved at' is not said beside a count the layout does not hold", async () => {
    stored = { ...stored, dietary: { ...emptyDietarySummary(), vegan: 3 } };
    const sheet = await open();
    const vegan = (): HTMLInputElement => screen.getByLabelText("Vegan");
    type(access(), "Side door only");
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    type(vegan(), "5");
    await saveUnanswered(neverArrives);
    stored = { ...stored, dietary: { ...emptyDietarySummary(), vegan: 7 } };
    type(vegan(), "3");
    press("Save");
    await waitFor(() => { expect(notice()).not.toBeNull(); });
    const told = notice()?.textContent ?? "";
    type(vegan(), "5");
    const says = footerWords();
    const shown = vegan().value;
    press("Close");
    const asked = question() !== null;
    saw("A2", { told, footerAfterTyping: says, noticeStands: notice() !== null, shown, layoutVegan: stored.dietary?.vegan, asked, closed: sheet.closed() });
    expect(/Saved at|No unsaved changes/u.test(says) && String(stored.dietary?.vegan) !== shown).toBe(false);
  });
});

describe("r3: a save the sheet gave up on after fifteen seconds, still on its way", () => {
  /** Opens, types "Mine" and saves; the request hangs past the sheet's limit. Returns how to let it reach the layout. */
  async function givenUpOn(): Promise<{ readonly sheet: Awaited<ReturnType<typeof open>>; readonly land: () => void }> {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const sheet = await open();
    let land: () => void = () => undefined;
    patchMock.mockImplementationOnce(((_id, body, _signal, options) => new Promise<object>((resolve, reject) => {
      land = () => { try { resolve(write(body, options)); } catch (refused) { reject(refused instanceof Error ? refused : new Error("refused")); } };
    })) as Patch);
    type(special(), "Mine");
    press("Save");
    await act(async () => { await vi.advanceTimersByTimeAsync(15_500); });
    await within(footer()).findByRole("alert");
    return { sheet, land: () => { land(); } };
  }

  it("D0 (control) landed before the next save reads the layout, the words taken back out come off it", async () => {
    const { land } = await givenUpOn();
    await act(async () => { land(); await Promise.resolve(); });
    expect(stored.specialInstructions).toBe("Mine");
    type(special(), "Old text");
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    saw("D0", { layout: stored.specialInstructions, reads: getConfigMock.mock.calls.length });
    expect(stored.specialInstructions).toBe("Old text");
  });

  it("D1 landing after the next save has read the layout, it does not leave the words taken back out on the layout with the sheet settled", async () => {
    const { sheet, land } = await givenUpOn();
    type(special(), "Old text");
    press("Save");
    await quiet();
    await waitFor(() => { expect(getConfigMock).toHaveBeenCalledTimes(2); });
    const says = footerWords();
    const sent = saves();
    await act(async () => { land(); await Promise.resolve(); });
    press("Close");
    const asked = question() !== null;
    saw("D1", { footerAfterTheRead: says, savesSent: sent, asked, closed: sheet.closed(), layout: stored.specialInstructions });
    expect(sheet.closed() > 0 && !asked && stored.specialInstructions === "Mine").toBe(false);
  });

  it("D2 the same through Save and close, with another field changed: the sheet does not close as saved and leave them there", async () => {
    const { sheet, land } = await givenUpOn();
    type(special(), "Old text");
    type(access(), "Side door only");
    press("Close");
    press("Save and close");
    await waitFor(() => { expect(sheet.closed()).toBe(1); });
    const beforeLanding = json(stored);
    await act(async () => { land(); await Promise.resolve(); });
    saw("D2", { savesSent: saves(), layoutWhenItClosed: beforeLanding, layoutAfterTheFirstSaveLanded: json(stored) });
    expect(stored.specialInstructions === "Mine").toBe(false);
  });
});

describe("r3: using what is saved after 'Replace with mine' had no answer", () => {
  async function replacedWithoutAnAnswer(): Promise<Awaited<ReturnType<typeof open>>> {
    const sheet = await open();
    type(special(), "Mine");
    stored = { ...stored, specialInstructions: "Theirs" };
    press("Save");
    await waitFor(() => { expect(notice()).not.toBeNull(); });
    patchMock.mockImplementationOnce(storedButUnanswered);
    press("Replace with mine");
    await within(footer()).findByRole("alert");
    expect(stored.specialInstructions).toBe("Mine");
    return sheet;
  }

  it("F1 the sheet does not say it shows what is saved while the layout holds the person's own words, nor close on 'Discard changes' with them there", async () => {
    const sheet = await replacedWithoutAnAnswer();
    const failure = within(footer()).getByRole("alert").textContent;
    press("Use what is saved");
    const says = footerWords();
    const failureAfter = within(footer()).queryByRole("alert")?.textContent ?? null;
    const shown = special().value;
    press("Close");
    const asks = question()?.textContent ?? null;
    if (asks !== null) fireEvent.click(within(footer()).getByRole("button", { name: "Discard changes" }));
    saw("F1", { failure, footerAfterUsingWhatIsSaved: says, failureAfter, shown, closingQuestion: asks, closed: sheet.closed(), layout: stored.specialInstructions });
    expect(says.includes("Now showing what is saved") && stored.specialInstructions !== shown).toBe(false);
  });

  it("F2 (control) saving after that puts the colleague's words back on the layout", async () => {
    await replacedWithoutAnAnswer();
    press("Use what is saved");
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    saw("F2", { layout: stored.specialInstructions, shown: special().value, reads: getConfigMock.mock.calls.length, saves: saves() });
    expect(stored.specialInstructions).toBe("Theirs");
  });
});

describe("r3: closing after a save with no answer", () => {
  it("H1 before 'Discard changes' the person is told the layout may hold the words they took back out", async () => {
    const sheet = await open();
    type(special(), "Mine");
    await saveUnanswered(storedButUnanswered);
    type(special(), "Old text");
    const says = footerWords();
    press("Close");
    const asks = question()?.textContent ?? "";
    fireEvent.click(within(footer()).getByRole("button", { name: "Discard changes" }));
    saw("H1", { footer: says, closingQuestion: asks, closed: sheet.closed(), layout: stored.specialInstructions });
    expect(asks).toMatch(/no answer|may (still )?(be|hold)|might/iu);
  });

  it("H2 the browser asks before the page goes, as Close does", async () => {
    await open();
    type(special(), "Mine");
    await saveUnanswered(storedButUnanswered);
    type(special(), "Old text");
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    saw("H2", { footer: footerWords(), browserAsks: leaving.defaultPrevented, layout: stored.specialInstructions });
    expect(leaving.defaultPrevented).toBe(true);
  });

  it("H3 (holds) Save pressed twice in a row reads the layout once and sends one save", async () => {
    await open();
    type(special(), "Mine");
    await saveUnanswered(neverArrives);
    const save = within(footer()).getByRole("button", { name: "Save" });
    fireEvent.click(save);
    fireEvent.click(save);
    await within(footer()).findByText(/^Saved at /u);
    saw("H3", { reads: getConfigMock.mock.calls.length, saves: saves(), layout: stored.specialInstructions });
    expect(getConfigMock).toHaveBeenCalledTimes(2);
    expect(saves()).toBe(2);
    expect(stored.specialInstructions).toBe("Mine");
  });
});

describe("r3: an answer that comes while the sheet is being opened afresh", () => {
  it("E1 a save's failure does not stand on the fresh sheet", async () => {
    const sheet = await open();
    let fail: () => void = () => undefined;
    patchMock.mockImplementationOnce((() => new Promise<object>((_resolve, reject) => { fail = () => { reject(noAnswer()); }; })) as Patch);
    type(special(), "Mine");
    press("Save");
    let loaded: () => void = () => undefined;
    getConfigMock.mockImplementationOnce(() => new Promise((resolve) => { loaded = () => { resolve(layout()); }; }));
    sheet.show(false);
    sheet.show(true);
    await act(async () => { fail(); await Promise.resolve(); });
    await act(async () => { loaded(); await Promise.resolve(); });
    await screen.findByDisplayValue("Old text");
    await quiet();
    saw("E1", { footer: footerWords() });
    expect(footerWords()).toContain("No unsaved changes");
  });

  it("E2 a refusal does not come back as a notice on the fresh sheet, with a value the layout no longer holds", async () => {
    const sheet = await open();
    let refuse: () => void = () => undefined;
    patchMock.mockImplementationOnce((() => new Promise<object>((_resolve, reject) => {
      refuse = () => { reject(new ApiError(409, "Nothing was saved.", "INSTRUCTIONS_CHANGED", { sections: ["specialInstructions"], collisions: [{ at: "specialInstructions", stored: "Theirs" }] })); };
    })) as Patch);
    type(special(), "Mine");
    press("Save");
    let loaded: () => void = () => undefined;
    getConfigMock.mockImplementationOnce(() => new Promise((resolve) => { loaded = () => { resolve(layout()); }; }));
    sheet.show(false);
    sheet.show(true);
    await act(async () => { refuse(); await Promise.resolve(); });
    stored = { ...stored, specialInstructions: "Newer" };
    await act(async () => { loaded(); await Promise.resolve(); });
    await screen.findByDisplayValue("Newer");
    await quiet();
    type(special(), "Newer, and the piper at 18:40");
    saw("E2", { notice: notice()?.textContent ?? null, saveOffered: offered("Save") !== null, layout: stored.specialInstructions });
    expect(notice()).toBeNull();
  });
});

describe("r3: what the sheet says it shows once the saved values are in", () => {
  it("G1 'Now showing what is saved in Dietary' is said only when the Dietary section shows what the layout holds", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "+ Add dietary counts" }));
    type(screen.getByLabelText("Other allergies / notes"), "Mine: one guest, sesame.");
    stored = { ...stored, dietary: { ...emptyDietarySummary(), vegetarian: 12, otherAllergies: "Theirs: one guest, peanuts, carries adrenaline." } };
    press("Save");
    await waitFor(() => { expect(notice()).not.toBeNull(); });
    const told = notice()?.textContent ?? "";
    press("Use what is saved");
    const says = footerWords();
    const shownVegetarian = (screen.getByLabelText("Vegetarian") as HTMLInputElement).value;
    const shownNote = (screen.getByLabelText("Other allergies / notes") as HTMLTextAreaElement).value;
    const before = saves();
    if (offered("Save") !== null) { press("Save"); await quiet(); }
    saw("G1", { told, footer: says, shownVegetarian, layoutVegetarian: stored.dietary?.vegetarian, shownNote, savesAfter: saves() - before, footerAfterSave: footerWords() });
    expect(says.includes("Now showing what is saved in Dietary") && shownVegetarian !== String(stored.dietary?.vegetarian)).toBe(false);
  });
});
