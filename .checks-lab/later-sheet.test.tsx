import { appendFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EventInstructionsSchema, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { ApiError } from "../../../api/client.js";
import { instructionsChangedBody, mergeInstructions, settledInstructions } from "../../../../../api/src/lib/event-instructions-merge.js";

// Checks lab, measuring only. The Event details sheet against a stand-in for the API that merges with the API's own
// module, through JSON, as the route does. Each case states what a person needs; a case that fails shows where the
// sheet does not give it. What was seen is written beside the results.

const OUT = process.env["LAB_OUT"] ?? process.env["PROBE_OUT"] ?? "";
const saw = (label: string, value: unknown): void => {
  if (OUT !== "") appendFileSync(`${OUT}/r3-sheet-observed.txt`, `${label} ${JSON.stringify(value)}\n`, "utf8");
};

const { getConfigMock, patchMock } = vi.hoisted(() => ({ getConfigMock: vi.fn(), patchMock: vi.fn() }));
vi.mock("../../../api/configurations.js", () => ({ getConfig: getConfigMock, patchConfigMetadata: patchMock }));

interface Collision { readonly at: string; readonly stored?: unknown }
interface Options { readonly instructionsBase: EventInstructions; readonly instructionsToReplace?: readonly Collision[] }
type Patch = (id: string, body: { readonly instructions: EventInstructions }, signal: AbortSignal | undefined, options: Options) => Promise<object>;

/** The layout as stored on the stand-in. */
let stored: EventInstructions = emptyEventInstructions();
const json = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const layout = (): object => ({ id: "cfg-evt", venueId: "venue-1", userId: null, metadata: { instructions: json(stored) } });

/** The route's own steps for one save of instructions. */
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
const server: Patch = async (_id, body, _signal, options) => { await Promise.resolve(); return write(body, options); };
const lost = (): ApiError => new ApiError(0, "Network error: check your connection", "NETWORK_ERROR");
/** Stored by the server; its answer never reaches the sheet. */
const storedButLost: Patch = async (id, body, signal, options) => { await server(id, body, signal, options); throw lost(); };
/** Never reaches the server. */
const neverStored: Patch = async () => { await Promise.resolve(); throw lost(); };

beforeEach(() => {
  vi.clearAllMocks();
  stored = { ...emptyEventInstructions(), specialInstructions: "Old text" };
  getConfigMock.mockReset().mockImplementation(() => Promise.resolve(layout()));
  patchMock.mockReset().mockImplementation(server);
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
const press = (name: string): void => { fireEvent.click(within(footer()).getByRole("button", { name })); };
const special = (): HTMLElement => screen.getByPlaceholderText(/^e\.g\. Fire exits/u);
const type = (field: HTMLElement, words: string): void => { fireEvent.change(field, { target: { value: words } }); };
const notice = (): HTMLElement | null => within(footer()).queryByRole("group", { name: /^These details changed/u });
const settled = async (): Promise<void> => {
  await waitFor(() => { expect(within(footer()).queryAllByRole("button", { name: /Saving/u })).toEqual([]); });
};
/** Whether the browser would ask before the page goes. */
const browserAsks = (): boolean => {
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  return leaving.defaultPrevented;
};

async function openSheet(): Promise<{ readonly onClose: ReturnType<typeof vi.fn>; readonly show: (open: boolean) => void }> {
  const onClose = vi.fn();
  const view = render(<EventDetailsPanel open onClose={onClose} />);
  await screen.findByDisplayValue("Old text");
  return { onClose, show: (open) => { view.rerender(<EventDetailsPanel open={open} onClose={onClose} />); } };
}

/** Types the words in Special instructions and saves them; the save goes as `how` says, and the sheet hears nothing back. */
async function saveWithNoAnswer(words: string, how: Patch): Promise<void> {
  patchMock.mockImplementationOnce(how);
  type(special(), words);
  press("Save");
  await within(footer()).findByRole("alert");
}

describe("a save after one that had no answer, read again (T-935)", () => {
  it("A: words the person types again after the refusal that followed are saved or still asked about, never called saved while the layout lacks them", async () => {
    const { onClose } = await openSheet();
    await saveWithNoAnswer("Mine", neverStored);
    stored = { ...stored, specialInstructions: "Theirs" };
    // They take their words back out and save: the layout is read, and the save is refused over the colleague's.
    type(special(), "Old text");
    press("Save");
    await waitFor(() => { expect(notice()).not.toBeNull(); });
    expect(notice()?.textContent).toContain("Theirs");
    // Their own words after all.
    type(special(), "Mine");
    const afterTyping = { footer: footer().textContent, notice: notice() !== null };
    const sent = patchMock.mock.calls.length;
    const save = within(footer()).queryByRole("button", { name: "Save" });
    if (save !== null && !save.hasAttribute("disabled")) { fireEvent.click(save); await settled(); }
    const savedNow = patchMock.mock.calls.length - sent;
    press("Close");
    const asked = within(footer()).queryByRole("alertdialog") !== null;
    saw("A", { afterTyping, savedNow, asked, closed: onClose.mock.calls.length, layout: stored.specialInstructions, shown: (special() as HTMLTextAreaElement).value });
    expect(afterTyping.footer).not.toMatch(/No unsaved changes|Saved at/u);
    expect(onClose.mock.calls.length > 0 && stored.specialInstructions !== "Mine").toBe(false);
  });

  it("B: after a save with no answer whose words were then put back, leaving the page asks first, as Close does", async () => {
    await openSheet();
    await saveWithNoAnswer("Mine", storedButLost);
    expect(stored.specialInstructions).toBe("Mine");
    type(special(), "Old text");
    const footerWords = footer().textContent;
    const asks = browserAsks();
    saw("B", { footerWords, browserAsks: asks, layout: stored.specialInstructions });
    expect(footerWords).toContain("Unsaved changes");
    expect(asks).toBe(true);
  });

  it("D: a save given up on after fifteen seconds that lands after the next save has read the layout does not leave the words taken back out on the layout while the sheet closes as settled", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { onClose } = await openSheet();
    let land: () => void = () => undefined;
    patchMock.mockImplementationOnce(((_id, body, _signal, options) => new Promise<object>((resolve, reject) => {
      land = () => { try { resolve(write(body, options)); } catch (refused) { reject(refused); } };
    })) as Patch);
    type(special(), "Mine");
    press("Save");
    await act(async () => { await vi.advanceTimersByTimeAsync(15_500); });
    await within(footer()).findByRole("alert");
    // They take the words back out and save: the layout is read, and holds nothing of theirs yet.
    type(special(), "Old text");
    press("Save");
    await settled();
    await waitFor(() => { expect(getConfigMock).toHaveBeenCalledTimes(2); });
    const before = footer().textContent;
    // The request the sheet gave up on reaches the database now.
    await act(async () => { land(); await Promise.resolve(); });
    press("Close");
    saw("D", { footerBeforeLanding: before, layout: stored.specialInstructions, closed: onClose.mock.calls.length, shown: (special() as HTMLTextAreaElement).value });
    expect(onClose.mock.calls.length > 0 && stored.specialInstructions === "Mine").toBe(false);
  });

  it("E1: a save's lost answer that arrives while the sheet is being opened afresh does not stand on the fresh sheet", async () => {
    const { show } = await openSheet();
    let fail: () => void = () => undefined;
    patchMock.mockImplementationOnce((() => new Promise<object>((_resolve, reject) => { fail = () => { reject(lost()); }; })) as Patch);
    type(special(), "Mine");
    press("Save");
    let loaded: () => void = () => undefined;
    getConfigMock.mockImplementationOnce(() => new Promise((resolve) => { loaded = () => { resolve(layout()); }; }));
    show(false);
    show(true);
    await act(async () => { fail(); await Promise.resolve(); });
    await act(async () => { loaded(); await Promise.resolve(); });
    await screen.findByDisplayValue("Old text");
    await settled();
    saw("E1", { footer: footer().textContent });
    expect(footer().textContent).toContain("No unsaved changes");
  });

  it("E2: a refusal that arrives while the sheet is being opened afresh does not come back as a notice when the person types", async () => {
    const { show } = await openSheet();
    let refuse: () => void = () => undefined;
    patchMock.mockImplementationOnce((() => new Promise<object>((_resolve, reject) => {
      refuse = () => {
        reject(new ApiError(409, "Nothing was saved.", "INSTRUCTIONS_CHANGED", { sections: ["specialInstructions"], collisions: [{ at: "specialInstructions", stored: "Theirs" }] }));
      };
    })) as Patch);
    type(special(), "Mine");
    press("Save");
    let loaded: () => void = () => undefined;
    getConfigMock.mockImplementationOnce(() => new Promise((resolve) => { loaded = () => { resolve(layout()); }; }));
    show(false);
    show(true);
    await act(async () => { refuse(); await Promise.resolve(); });
    stored = { ...stored, specialInstructions: "Newer" };
    await act(async () => { loaded(); await Promise.resolve(); });
    await screen.findByDisplayValue("Newer");
    await settled();
    type(special(), "Newer, and the piper at 18:40");
    saw("E2", { notice: notice()?.textContent ?? null, saveOffered: within(footer()).queryByRole("button", { name: "Save" }) !== null });
    expect(notice()).toBeNull();
  });
});

describe("using what is saved, after a lost answer (T-935)", () => {
  it("F: after 'Replace with mine' was stored but its answer lost, using what is saved does not say the sheet now shows what is saved", async () => {
    const { onClose } = await openSheet();
    type(special(), "Mine");
    stored = { ...stored, specialInstructions: "Theirs" };
    press("Save");
    await waitFor(() => { expect(notice()).not.toBeNull(); });
    patchMock.mockImplementationOnce(storedButLost);
    press("Replace with mine");
    await within(footer()).findByRole("alert");
    expect(stored.specialInstructions).toBe("Mine");
    press("Use what is saved");
    const words = footer().textContent ?? "";
    const shown = (special() as HTMLTextAreaElement).value;
    press("Close");
    const question = within(footer()).queryByRole("alertdialog")?.textContent ?? null;
    if (question !== null) fireEvent.click(within(footer()).getByRole("button", { name: "Discard changes" }));
    saw("F", { footer: words, shown, question, closed: onClose.mock.calls.length, layout: stored.specialInstructions });
    expect(words).not.toContain("Now showing what is saved");
  });
});
