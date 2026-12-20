import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";

// T-881: closing Event details threw away everything typed since the last
// save. With something unsaved, Close, the cross and Escape now ask first, in
// the sheet's own footer, and the answer most people want, saving, comes
// first. With nothing unsaved they close at once, as before.

const { getConfigMock, patchMock } = vi.hoisted(() => ({
  getConfigMock: vi.fn(),
  patchMock: vi.fn((_configId: string, _body: { readonly instructions: EventInstructions }, _signal?: AbortSignal) => Promise.resolve({})),
}));

vi.mock("../../../api/configurations.js", () => ({
  getConfig: getConfigMock,
  patchConfigMetadata: patchMock,
}));

const holding = (specialInstructions: string): object => ({ metadata: { instructions: { ...emptyEventInstructions(), specialInstructions } } });

beforeEach(() => {
  vi.clearAllMocks();
  patchMock.mockReset().mockImplementation(() => Promise.resolve({}));
  getConfigMock.mockReset().mockResolvedValue(holding("Old text"));
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useLayoutTimelinePreviewStore.getState().clear();
});

/** The three ways a person closes the sheet on purpose. */
const WAYS: readonly (readonly [string, () => void])[] = [
  ["the Close button", () => { fireEvent.click(within(footer()).getByRole("button", { name: "Close" })); }],
  ["the cross", () => { fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "Close" })); }],
  ["Escape", () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); }],
];
const pressClose = (): void => { WAYS[0]?.[1](); };

const footer = (): HTMLElement => screen.getByRole("contentinfo");
const question = (): HTMLElement => within(footer()).getByRole("alertdialog");
const answer = (name: string): void => { fireEvent.click(within(question()).getByRole("button", { name })); };

interface Sheet {
  readonly onClose: ReturnType<typeof vi.fn>;
  readonly text: HTMLElement;
  /** The planner shows or hides the sheet, as it does when the sheet asks to close. */
  readonly show: (open: boolean) => void;
}

async function openSheet(): Promise<Sheet> {
  const onClose = vi.fn();
  const view = render(<EventDetailsPanel open onClose={onClose} />);
  return {
    onClose, text: await screen.findByDisplayValue("Old text"),
    show: (open) => { view.rerender(<EventDetailsPanel open={open} onClose={onClose} />); },
  };
}

async function openAndType(words = "Piper arrives at 18:40"): Promise<Sheet> {
  const sheet = await openSheet();
  sheet.text.focus();
  fireEvent.change(sheet.text, { target: { value: words } });
  return sheet;
}

/** The next save, answered only when the test says so. */
function holdTheSave(): { readonly land: () => Promise<void>; readonly refuse: (why: string) => Promise<void> } {
  let resolve: (value: object) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  patchMock.mockImplementationOnce(() => new Promise<object>((res, rej) => { resolve = res; reject = rej; }));
  return {
    land: async () => { await act(async () => { resolve({}); await Promise.resolve(); }); },
    refuse: async (why) => { await act(async () => { reject(new Error(why)); await Promise.resolve(); }); },
  };
}

/** Whether the browser would ask before the page goes. */
const browserAsks = (): boolean => {
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  return leaving.defaultPrevented;
};

describe("closing Event details with changes not saved (T-881)", () => {
  it.each(WAYS)("asks in the footer when closed with %s, and closes nothing until it is answered", async (_way, close) => {
    const { onClose, text } = await openAndType();

    close();

    expect(question().textContent).toContain("Save before closing?This sheet has changes that are not saved yet.");
    expect(within(question()).getAllByRole("button").map((button) => button.textContent)).toEqual(["Save and close", "Keep editing", "Discard changes"]);
    // In the sheet, not another dialog over it: the words stay in view and in reach.
    expect(question().hasAttribute("aria-modal")).toBe(false);
    expect(text.isConnected).toBe(true);
    expect(text).toHaveProperty("value", "Piper arrives at 18:40");
    expect(onClose).not.toHaveBeenCalled();
    expect(patchMock).not.toHaveBeenCalled();
  });

  it("puts the keyboard on Save and close, which saves what was typed and closes", async () => {
    const { onClose } = await openAndType();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    const save = within(question()).getByRole("button", { name: "Save and close" });
    expect(document.activeElement).toBe(save);
    fireEvent.click(save);

    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });
    expect(patchMock).toHaveBeenCalledTimes(1);
    expect(patchMock.mock.calls[0]?.[0]).toBe("cfg-evt");
    expect(patchMock.mock.calls[0]?.[1].instructions.specialInstructions).toBe("Piper arrives at 18:40");
  });

  it("closes only once that save has landed", async () => {
    const save = holdTheSave();
    const { onClose } = await openAndType();
    pressClose();
    answer("Save and close");
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    expect(onClose).not.toHaveBeenCalled();

    await save.land();

    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });
  });

  it("stays open with the words still there when that save fails, and says why beside the buttons", async () => {
    patchMock.mockImplementationOnce(() => Promise.reject(new Error("Network error — check your connection")));
    const { onClose, text } = await openAndType();
    pressClose();
    answer("Save and close");

    // At the top of a long sheet it would have been out of sight.
    expect((await within(footer()).findByRole("alert")).textContent).toBe("Network error — check your connection");
    expect(onClose).not.toHaveBeenCalled();
    expect(text).toHaveProperty("value", "Piper arrives at 18:40");
    // And the next close asks again.
    pressClose();
    expect(question()).toBeTruthy();
  });

  it("asks about a close pressed the moment that reason is shown, on however slow a machine", async () => {
    patchMock.mockImplementationOnce(() => Promise.reject(new Error("The server could not save the details.")));
    await openAndType();
    pressClose();
    // A machine so slow that React hands the turn back after each piece of its work: this clock
    // leaps whenever it is read. Anything left for after the reason is shown then runs late.
    let now = performance.now();
    const clock = vi.spyOn(performance, "now").mockImplementation(() => { now += 6; return now; });
    try {
      answer("Save and close");
      await waitFor(async () => {
        while (within(footer()).queryByRole("alert") === null) await new Promise<void>((turn) => { setImmediate(turn); });
        pressClose();
      });
    } finally {
      clock.mockRestore();
    }

    expect(question().textContent).toContain("Save before closing?");
  });

  it("closes and sends nothing when the changes are discarded, and the browser then has nothing to ask about", async () => {
    const { onClose, show } = await openAndType();
    pressClose();
    answer("Discard changes");
    expect(onClose).toHaveBeenCalledTimes(1);
    show(false);
    expect(patchMock).not.toHaveBeenCalled();
    expect(browserAsks()).toBe(false);
  });

  it.each<[string, () => void]>([
    ["Keep editing", () => { answer("Keep editing"); }],
    ["Escape", () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); }],
  ])("goes back to the words as they were with %s, the keyboard where it had been", async (_name, back) => {
    const { onClose, text } = await openAndType();
    fireEvent.keyDown(text, { key: "Escape" });
    expect(question()).toBeTruthy();

    back();

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(document.activeElement).toBe(text);
    expect(text).toHaveProperty("value", "Piper arrives at 18:40");
    expect(onClose).not.toHaveBeenCalled();
    expect(patchMock).not.toHaveBeenCalled();
  });

  it("gives the keyboard back to Close when Close was pressed with it", async () => {
    await openAndType();
    within(footer()).getByRole("button", { name: "Close" }).focus();
    pressClose();
    answer("Keep editing");
    expect(document.activeElement).toBe(within(footer()).getByRole("button", { name: "Close" }));
  });

  it("takes going on with the sheet as the answer, and leaves the keyboard where the person has gone on", async () => {
    await openAndType();
    pressClose();
    expect(question()).toBeTruthy();

    // Another field than the one the question took the keyboard from.
    const access = screen.getByPlaceholderText(/Service entrance at south door/u);
    access.focus();
    fireEvent.change(access, { target: { value: "Side door only" } });

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(document.activeElement).toBe(access);
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
  });

  it("puts the keyboard back on the question when closing is asked for again", async () => {
    const { text, onClose } = await openAndType();
    pressClose();
    text.focus();
    fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "Close" }));
    expect(document.activeElement).toBe(within(question()).getByRole("button", { name: "Save and close" }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says what is missing, and offers no save, when the changes cannot be saved yet", async () => {
    const { onClose } = await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "+ Add day-of contact" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Phone" }), { target: { value: "0141 496 0000" } });

    pressClose();

    expect(question().textContent).toContain("Close without saving?The day-of contact needs a name before this can be saved.");
    expect(within(question()).getAllByRole("button").map((button) => button.textContent)).toEqual(["Keep editing", "Discard changes"]);
    expect(document.activeElement).toBe(within(question()).getByRole("button", { name: "Keep editing" }));
    answer("Keep editing");
    expect(onClose).not.toHaveBeenCalled();
    pressClose();
    answer("Discard changes");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes at once over a contact that was added and left empty", async () => {
    const { onClose } = await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "+ Add day-of contact" }));

    pressClose();

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it.each(WAYS)("closes at once with %s when nothing is unsaved", async (_way, close) => {
    const { onClose } = await openSheet();

    close();

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("leaves Escape to the planner while a phase of the event is being previewed over it", async () => {
    const { onClose } = await openAndType();
    act(() => { useLayoutTimelinePreviewStore.getState().showScheduleGap("No room phase is scheduled now."); });

    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(onClose).not.toHaveBeenCalled();
    act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByDisplayValue("Piper arrives at 18:40")).toBeTruthy();
  });

  it.each(WAYS)("waits for a save already on its way when closed with %s, says so, and closes without a question once it lands", async (_way, close) => {
    const save = holdTheSave();
    const { onClose } = await openAndType();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    expect(within(footer()).getByRole("status").textContent).toBe("");

    close();
    // Pressed again, it goes on waiting: closed before the answer, a refusal would never be seen.
    close();

    expect(within(footer()).getByRole("status").textContent).toBe("Closing once this is saved.");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();

    await save.land();

    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });
    expect(patchMock).toHaveBeenCalledTimes(1);
  });

  it("asks about what was typed while that save was on its way, instead of closing over it", async () => {
    const save = holdTheSave();
    const { onClose, text } = await openAndType();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    fireEvent.change(text, { target: { value: "Piper arrives at 18:40 by the side door" } });
    pressClose();

    await save.land();

    expect(await within(footer()).findByRole("alertdialog")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  // Found in review: the question took the keyboard mid-word, and the next space saved half a sentence and closed.
  it("is called off by going on with the words while it waits: the save lands, and neither the sheet nor the keyboard goes", async () => {
    const save = holdTheSave();
    const { onClose, text } = await openAndType();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    pressClose();
    expect(within(footer()).getByRole("status").textContent).toBe("Closing once this is saved.");

    text.focus();
    fireEvent.change(text, { target: { value: "Piper arrives at 18:40 by the side d" } });
    expect(within(footer()).getByRole("status").textContent).toBe("");
    await save.land();

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(document.activeElement).toBe(text);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
  });

  it("stays open and says so when the save it was waiting for fails", async () => {
    const save = holdTheSave();
    const { onClose } = await openAndType();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    pressClose();

    await save.refuse("Request failed (HTTP 503).");

    expect((await within(footer()).findByRole("alert")).textContent).toBe("Request failed (HTTP 503).");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  // The API holds a person's request for a database connection until 20 s after it came, and closes a socket that
  // has said nothing for 30 s: until then it may still store the save and answer. The sheet waits past both.
  it("gives up on a save with no answer only once the API could no longer answer, says so, and can be closed again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    holdTheSave();
    const { onClose } = await openAndType();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    pressClose();
    await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
    expect(within(footer()).getByRole("status").textContent).toBe("Closing once this is saved.");
    expect(within(footer()).queryByRole("alert")).toBeNull();
    const sent = patchMock.mock.calls[0]?.[2];
    expect(sent?.aborted).toBe(false);

    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });

    expect(within(footer()).getByRole("alert").textContent).toBe("The server did not answer in time. This may not be saved: check your connection, then save again.");
    // Called off as well as given up on. A server that has it already may still store it, which is why it may not be saved.
    expect(sent?.aborted).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    pressClose();
    answer("Discard changes");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("leaves a save to land once the page has taken the sheet down, where nobody could be told it was given up on", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const save = holdTheSave();
    await openAndType();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    // Back, a link or another layout: the planner's page takes the sheet down, and the request goes on.
    cleanup();

    await act(async () => { await vi.advanceTimersByTimeAsync(40_000); });

    expect(patchMock.mock.calls[0]?.[2]?.aborted).toBe(false);
    await save.land();
    expect(useActionLogStore.getState().entries.map((entry) => entry.intent)).toEqual(["event.details.update"]);
  });

  it("sends a fresh request when saved again after one was given up on, and records the change once, with what the server held before it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    holdTheSave();
    await openAndType();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(32_500); });
    expect(within(footer()).getByRole("alert")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(screen.getByText(/^Saved at/u)).toBeTruthy(); });

    const [first, second] = patchMock.mock.calls.map((call) => call[2]);
    expect(first?.aborted).toBe(true);
    expect(second).not.toBe(first);
    expect(second?.aborted).toBe(false);
    const entries = useActionLogStore.getState().entries;
    expect(entries.map((entry) => entry.intent)).toEqual(["event.details.update"]);
    expect(entries[0]?.inverse).toMatchObject({ instructions: { specialInstructions: "Old text" } });
  });

  // A switched-off button that has the keyboard drops it to the page. While a save works, Save only says it takes no
  // press; the test page does not drop focus as a browser does, so what tells this from a switched-off Save here is
  // aria-disabled present and disabled absent.
  it("says Save is busy while it works, keeps it a button that has the keyboard, and saves once however often it is pressed", async () => {
    const save = holdTheSave();
    await openAndType();
    const button = screen.getByRole("button", { name: "Save" });
    act(() => { button.focus(); });
    fireEvent.click(button);
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    expect(button.textContent).toBe("Saving…");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    fireEvent.click(button);
    expect(patchMock).toHaveBeenCalledTimes(1);

    await save.refuse("That did not work (error 502). Try again in a moment.");
    expect(within(footer()).getByRole("alert").textContent).toBe("That did not work (error 502). Try again in a moment.");
    expect(button.getAttribute("aria-disabled")).toBeNull();
    expect(button.getAttribute("aria-busy")).toBe("false");
    expect(document.activeElement).toBe(button);
  });

  it("puts a save's late failure on the sheet it began on, not on the sheet opened since", async () => {
    const save = holdTheSave();
    const { show } = await openAndType();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    // Taken down by its host mid-save and shown again: a fresh read fills it.
    show(false);
    show(true);
    await screen.findByDisplayValue("Old text");

    await save.refuse("The server could not save the details.");

    expect(within(footer()).queryByRole("alert")).toBeNull();
  });

  // Found in review: the sheet filled afresh from an older read while a save
  // was still out took that save's landing for an edit, and offered to save
  // the older words over it.
  it("takes an older read for what it is when a save from before it lands, and offers to save nothing over it", async () => {
    const save = holdTheSave();
    const { onClose } = await openAndType();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    // Another layout is opened, and this one again, before the save has its answer: the read still has the old words.
    act(() => { useEditorStore.setState({ configId: "cfg-other" }); });
    await waitFor(() => { expect(getConfigMock).toHaveBeenCalledTimes(2); });
    act(() => { useEditorStore.setState({ configId: "cfg-evt" }); });
    await waitFor(() => { expect(getConfigMock).toHaveBeenCalledTimes(3); });
    await screen.findByDisplayValue("Old text");

    await save.land();

    expect(screen.queryByText("Unsaved changes")).toBeNull();
    // Nor are the older words called saved.
    expect(screen.queryByText(/^Saved at/u)).toBeNull();
    pressClose();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(patchMock).toHaveBeenCalledTimes(1);
  });

  // The planner's page takes the sheet down while another layout loads, so this and the next case hold the sheet's
  // own guards, for any host that keeps it mounted, and are not a journey through the page.
  it("closes nothing over another layout when a save it was waiting for lands", async () => {
    const save = holdTheSave();
    const { onClose } = await openAndType();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    pressClose();
    getConfigMock.mockResolvedValue(holding("The other layout's words"));
    act(() => { useEditorStore.setState({ configId: "cfg-other" }); });
    await screen.findByDisplayValue("The other layout's words");

    await save.land();

    expect(onClose).not.toHaveBeenCalled();
    expect(within(footer()).getByRole("status").textContent).toBe("");
  });

  it("closes at once while the sheet is still loading, an earlier save still out, and never by itself later", async () => {
    const save = holdTheSave();
    const { onClose, show } = await openAndType();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    // Put away by the planner and opened again, the sheet reads the layout afresh, and that read is slow.
    show(false);
    getConfigMock.mockReturnValueOnce(new Promise(() => undefined));
    show(true);
    expect(screen.getByText("Loading…")).toBeTruthy();

    pressClose();

    expect(onClose).toHaveBeenCalledTimes(1);
    show(false);
    await save.land();
    show(true);
    await screen.findByDisplayValue("Old text");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks nothing about another layout than the one it was asked on", async () => {
    await openAndType();
    pressClose();
    expect(question()).toBeTruthy();

    getConfigMock.mockResolvedValue(holding("The other layout's words"));
    act(() => { useEditorStore.setState({ configId: "cfg-other" }); });

    await screen.findByDisplayValue("The other layout's words");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("has the browser ask before the page itself goes, while something typed is not saved, and not once it is", async () => {
    await openAndType();
    expect(browserAsks()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });

    await waitFor(() => { expect(browserAsks()).toBe(false); });
  });
});
