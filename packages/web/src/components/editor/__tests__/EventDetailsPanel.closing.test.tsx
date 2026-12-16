import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";

// T-881: closing Event details threw away everything typed since the last
// save. With something unsaved, Close, the cross and Escape now ask first,
// and the answer most people want, saving, comes first. With nothing unsaved
// they close at once, as before.

const { getConfigMock, patchMock } = vi.hoisted(() => ({
  getConfigMock: vi.fn(),
  patchMock: vi.fn((_configId: string, _body: { readonly instructions: EventInstructions }) => Promise.resolve({})),
}));

vi.mock("../../../api/configurations.js", () => ({
  getConfig: getConfigMock,
  patchConfigMetadata: patchMock,
}));

beforeEach(() => {
  vi.clearAllMocks();
  patchMock.mockImplementation(() => Promise.resolve({}));
  getConfigMock.mockResolvedValue({ metadata: { instructions: { ...emptyEventInstructions(), specialInstructions: "Old text" } } });
  useAuthStore.getState().setUser(null);
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});

afterEach(cleanup);

const QUESTION = "Save your changes before closing?";

/** The three ways a person closes the sheet on purpose. */
const WAYS: readonly (readonly [string, () => void])[] = [
  ["the Close button", () => { fireEvent.click(within(screen.getByRole("contentinfo")).getByRole("button", { name: "Close" })); }],
  ["the cross", () => { fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "Close" })); }],
  ["Escape", () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); }],
];

async function openSheet(): Promise<{ readonly onClose: ReturnType<typeof vi.fn>; readonly text: HTMLElement }> {
  const onClose = vi.fn();
  render(<EventDetailsPanel open onClose={onClose} />);
  return { onClose, text: await screen.findByDisplayValue("Old text") };
}

async function openAndType(words = "Piper arrives at 18:40"): Promise<{ readonly onClose: ReturnType<typeof vi.fn>; readonly text: HTMLElement }> {
  const sheet = await openSheet();
  sheet.text.focus();
  fireEvent.change(sheet.text, { target: { value: words } });
  return sheet;
}

const question = (): HTMLElement => screen.getByRole("alertdialog", { name: QUESTION });
const answer = (name: string): void => { fireEvent.click(within(question()).getByRole("button", { name })); };

describe("closing Event details with changes not saved (T-881)", () => {
  it.each(WAYS)("asks first when closed with %s, and closes nothing until it is answered", async (_way, close) => {
    const { onClose, text } = await openAndType();

    close();

    expect(question()).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(patchMock).not.toHaveBeenCalled();
    expect(text).toHaveProperty("value", "Piper arrives at 18:40");
  });

  it("puts the keyboard on Save and close, so Enter saves what was typed and closes", async () => {
    const { onClose } = await openAndType();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    const save = within(question()).getByRole("button", { name: "Save and close" });
    await waitFor(() => { expect(document.activeElement).toBe(save); });
    fireEvent.click(save);

    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });
    expect(patchMock).toHaveBeenCalledTimes(1);
    expect(patchMock.mock.calls[0]?.[0]).toBe("cfg-evt");
    expect(patchMock.mock.calls[0]?.[1].instructions.specialInstructions).toBe("Piper arrives at 18:40");
  });

  it("closes only once that save has landed", async () => {
    let land: () => void = () => undefined;
    patchMock.mockImplementationOnce(() => new Promise<object>((resolve) => { land = () => { resolve({}); }; }));
    const { onClose } = await openAndType();
    WAYS[0]?.[1]();
    answer("Save and close");
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => { land(); await Promise.resolve(); });

    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });
  });

  it("stays open with the words still there when that save fails, and says why", async () => {
    patchMock.mockRejectedValueOnce(new Error("The server could not be reached."));
    const { onClose, text } = await openAndType();
    WAYS[0]?.[1]();
    answer("Save and close");

    expect((await screen.findByRole("alert")).textContent).toContain("The server could not be reached.");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(text).toHaveProperty("value", "Piper arrives at 18:40");
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
  });

  it("closes and sends nothing when the changes are discarded", async () => {
    const { onClose } = await openAndType();
    WAYS[0]?.[1]();

    answer("Discard changes");

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(patchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["Keep editing", () => { answer("Keep editing"); }],
    ["Escape", () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); }],
  ])("goes back to the words as they were with %s, the keyboard where it had been", async (_how, stay) => {
    const { onClose, text } = await openAndType();
    fireEvent.keyDown(text, { key: "Escape" });
    await waitFor(() => { expect(question().contains(document.activeElement)).toBe(true); });

    stay();

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(text).toHaveProperty("value", "Piper arrives at 18:40");
    expect(document.activeElement).toBe(text);
  });

  it("says what is missing, and offers no save, when the changes cannot be saved yet", async () => {
    const { onClose } = await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "+ Add day-of contact" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Phone" }), { target: { value: "0141 496 0000" } });

    WAYS[0]?.[1]();

    expect(question().textContent).toContain("The day-of contact needs a name before this can be saved.");
    expect(within(question()).queryByRole("button", { name: "Save and close" })).toBeNull();
    answer("Keep editing");
    expect(onClose).not.toHaveBeenCalled();
    WAYS[0]?.[1]();
    answer("Discard changes");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes at once over a contact that was added and left empty", async () => {
    const { onClose } = await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "+ Add day-of contact" }));

    WAYS[0]?.[1]();

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it.each(WAYS)("closes at once with %s when nothing is unsaved", async (_way, close) => {
    const { onClose } = await openSheet();

    close();

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("waits for a save already on its way, then closes without a question", async () => {
    let land: () => void = () => undefined;
    patchMock.mockImplementationOnce(() => new Promise<object>((resolve) => { land = () => { resolve({}); }; }));
    const { onClose } = await openAndType();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });

    WAYS[0]?.[1]();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await act(async () => { land(); await Promise.resolve(); });

    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });
  });

  it.each(WAYS)("says that it is waiting, and a second press of %s closes it without waiting any longer", async (_way, close) => {
    patchMock.mockImplementationOnce(() => new Promise<object>(() => undefined));
    const { onClose } = await openAndType();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    expect(screen.getByRole("status").textContent).toBe("");

    close();
    expect(screen.getByRole("status").textContent).toBe("Closing once this is saved. Press Close again to close now.");
    expect(onClose).not.toHaveBeenCalled();

    close();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(patchMock).toHaveBeenCalledTimes(1);
  });

  it("asks about what was typed while that save was on its way, instead of closing over it", async () => {
    let land: () => void = () => undefined;
    patchMock.mockImplementationOnce(() => new Promise<object>((resolve) => { land = () => { resolve({}); }; }));
    const { onClose, text } = await openAndType("Piper arrives at 18:40");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    fireEvent.change(text, { target: { value: "Piper arrives at 18:40, by the side door" } });
    WAYS[0]?.[1]();

    await act(async () => { land(); await Promise.resolve(); });

    expect(await screen.findByRole("alertdialog", { name: QUESTION })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(text).toHaveProperty("value", "Piper arrives at 18:40, by the side door");
  });

  it("stays open and says so when the save it was waiting for fails", async () => {
    let refuse: (reason: Error) => void = () => undefined;
    patchMock.mockImplementationOnce(() => new Promise<object>((_resolve, reject) => { refuse = reject; }));
    const { onClose, text } = await openAndType();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    WAYS[0]?.[1]();

    await act(async () => { refuse(new Error("The server could not be reached.")); await Promise.resolve(); });

    expect((await screen.findByRole("alert")).textContent).toContain("The server could not be reached.");
    expect(onClose).not.toHaveBeenCalled();
    expect(text).toHaveProperty("value", "Piper arrives at 18:40");
  });

  it("has the browser ask before the page itself goes, while something typed is not saved, and not once it is", async () => {
    const leaving = (): boolean => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
    await openSheet();
    expect(leaving()).toBe(false);

    fireEvent.change(screen.getByDisplayValue("Old text"), { target: { value: "Piper arrives at 18:40" } });
    expect(leaving()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(screen.getByText(/^Saved at /u)).toBeTruthy(); });
    expect(leaving()).toBe(false);
  });
});
