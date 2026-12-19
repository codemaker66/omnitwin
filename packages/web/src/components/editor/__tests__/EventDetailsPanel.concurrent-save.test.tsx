import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  DIETARY_MEMORY_CONSENT,
  emptyDietarySummary,
  emptyEventInstructions,
  type EventInstructions,
} from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { ApiError } from "../../../api/client.js";

// T-935: two people who each changed the Event details sheet used to save
// over one another, because a save sent the whole set of instructions it had
// opened with and the API put it back whole. The sheet now sends the copy it
// opened with beside the edited one, so the API can merge only what this
// person changed. When a change collides with one made elsewhere since the
// sheet opened, nothing is saved: the person keeps what they typed, is told
// where, and chooses to save theirs over those fields or to reload.

const { getConfigMock, patchMock, listMock, rememberMock } = vi.hoisted(() => ({
  getConfigMock: vi.fn(),
  patchMock: vi.fn((_configId: string, _body: { readonly instructions: EventInstructions }, _signal?: AbortSignal, _options?: { readonly instructionsBase?: EventInstructions }) =>
    Promise.resolve<object>({})),
  listMock: vi.fn(),
  rememberMock: vi.fn(),
}));

vi.mock("../../../api/configurations.js", () => ({
  getConfig: getConfigMock,
  patchConfigMetadata: patchMock,
}));
vi.mock("../../../api/dietary-memory.js", () => ({
  listRememberedDietaryNotes: listMock,
  rememberDietaryNote: rememberMock,
  removeRememberedDietaryNote: vi.fn(() => Promise.resolve()),
}));

const CLIENT: AuthUser = { id: "client-1", email: "client@example.test", role: "client", platformRole: "none", venueId: null, name: "Morag" };

const OPENED: EventInstructions = {
  ...emptyEventInstructions(),
  specialInstructions: "Old text",
  dietary: { ...emptyDietarySummary(), otherAllergies: "One guest: shellfish." },
};

const holding = (instructions: EventInstructions, userId: string | null = null): object => ({
  id: "cfg-evt", venueId: "venue-1", userId, metadata: { instructions },
});

/** The API's answer to a save that collided with a change made elsewhere. */
function collision(sections: readonly string[], baseToOverwrite: EventInstructions): ApiError {
  return new ApiError(
    409,
    "These event details were changed elsewhere after they were opened, in a part this save changes too. Nothing was saved.",
    "INSTRUCTIONS_CHANGED",
    { sections, baseToOverwrite },
  );
}

const NOTICE = "These event details were changed elsewhere after you opened them, in Special instructions and Dietary. Your changes are not saved yet, and are still here.";

beforeEach(() => {
  vi.clearAllMocks();
  patchMock.mockReset().mockImplementation(() => Promise.resolve({}));
  getConfigMock.mockReset().mockResolvedValue(holding(OPENED));
  listMock.mockReset().mockResolvedValue([]);
  rememberMock.mockReset();
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
});

const footer = (): HTMLElement => screen.getByRole("contentinfo");

async function openAndType(words = "Piper arrives at 18:40", onClose: () => void = () => undefined): Promise<HTMLElement> {
  render(<EventDetailsPanel open onClose={onClose} />);
  const text = await screen.findByDisplayValue("Old text");
  fireEvent.change(text, { target: { value: words } });
  return text;
}

describe("Event details saved while it was changed elsewhere (T-935)", () => {
  it("sends the copy the sheet opened with beside the edited copy", async () => {
    await openAndType();
    fireEvent.click(within(footer()).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });

    const [configId, body, , options] = patchMock.mock.calls[0] ?? [];
    expect(configId).toBe("cfg-evt");
    expect(body?.instructions.specialInstructions).toBe("Piper arrives at 18:40");
    expect(options?.instructionsBase).toEqual(OPENED);
    await within(footer()).findByText(/^Saved at /u);
  });

  it("keeps what was typed when the save collides, says where, and calls nothing saved", async () => {
    patchMock.mockRejectedValueOnce(collision(["specialInstructions", "dietary"], { ...OPENED, specialInstructions: "Their text" }));
    const text = await openAndType();
    fireEvent.click(within(footer()).getByRole("button", { name: "Save" }));

    const notice = await within(footer()).findByRole("alert");
    expect(notice.textContent).toContain(NOTICE);
    expect(within(notice).getAllByRole("button").map((button) => button.textContent)).toEqual(["Save mine instead", "Discard mine and reload"]);
    expect(text).toHaveProperty("value", "Piper arrives at 18:40");
    expect(within(footer()).getByText("Unsaved changes")).toBeTruthy();
    // The API's own wording is for an older page; this one says it in the sheet's words.
    expect(screen.queryByText(/Nothing was saved\./u)).toBeNull();
  });

  it("saves the person's values over the collided fields only, from the copy the API sent back", async () => {
    const overwrite: EventInstructions = { ...OPENED, specialInstructions: "Their text" };
    patchMock.mockRejectedValueOnce(collision(["specialInstructions"], overwrite));
    let land: () => void = () => undefined;
    patchMock.mockImplementationOnce(() => new Promise<object>((resolve) => { land = () => { resolve({}); }; }));
    await openAndType();
    fireEvent.click(within(footer()).getByRole("button", { name: "Save" }));
    const notice = await within(footer()).findByRole("alert");

    fireEvent.click(within(notice).getByRole("button", { name: "Save mine instead" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(2); });
    const [, body, , options] = patchMock.mock.calls[1] ?? [];
    expect(body?.instructions.specialInstructions).toBe("Piper arrives at 18:40");
    expect(options?.instructionsBase).toEqual(overwrite);
    // Working where it was asked for, and still there to be read until the answer comes.
    const working = within(footer()).getByRole("alert");
    expect(within(working).getByRole("button", { name: "Saving…" }).getAttribute("aria-busy")).toBe("true");

    await act(async () => { land(); await Promise.resolve(); });
    await waitFor(() => { expect(within(footer()).queryByRole("alert")).toBeNull(); });
    await within(footer()).findByText(/^Saved at /u);
  });

  it("reloads the sheet from the layout when the person discards theirs", async () => {
    patchMock.mockRejectedValueOnce(collision(["specialInstructions"], { ...OPENED, specialInstructions: "Their text" }));
    await openAndType();
    fireEvent.click(within(footer()).getByRole("button", { name: "Save" }));
    const notice = await within(footer()).findByRole("alert");
    getConfigMock.mockResolvedValueOnce(holding({ ...OPENED, specialInstructions: "Their text" }));

    fireEvent.click(within(notice).getByRole("button", { name: "Discard mine and reload" }));

    expect(await screen.findByDisplayValue("Their text")).toBeTruthy();
    expect(within(footer()).queryByRole("alert")).toBeNull();
    expect(patchMock).toHaveBeenCalledTimes(1);
  });

  it("stays open with the choice when a save asked for on closing collides", async () => {
    patchMock.mockRejectedValueOnce(collision(["specialInstructions", "dietary"], { ...OPENED, specialInstructions: "Their text" }));
    const onClose = vi.fn();
    const text = await openAndType("Piper arrives at 18:40", onClose);
    fireEvent.click(within(footer()).getByRole("button", { name: "Close" }));
    fireEvent.click(within(within(footer()).getByRole("alertdialog")).getByRole("button", { name: "Save and close" }));

    const notice = await within(footer()).findByRole("alert");
    expect(notice.textContent).toContain(NOTICE);
    expect(within(footer()).queryByRole("alertdialog")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(text).toHaveProperty("value", "Piper arrives at 18:40");
  });

  it("shows what the layout holds once a save lands, a change made elsewhere to a field it left alone included", async () => {
    // The API keeps a colleague's allergy note this sheet did not touch: the
    // sheet must not go on showing its older copy beside "Saved at".
    patchMock.mockResolvedValueOnce({
      id: "cfg-evt",
      metadata: { instructions: { ...OPENED, specialInstructions: "Piper arrives at 18:40", dietary: { ...emptyDietarySummary(), otherAllergies: "Two guests: sesame, severe." } } },
    });
    const text = await openAndType();
    fireEvent.click(within(footer()).getByRole("button", { name: "Save" }));

    expect(await screen.findByDisplayValue("Two guests: sesame, severe.")).toBeTruthy();
    expect(text).toHaveProperty("value", "Piper arrives at 18:40");
    await within(footer()).findByText(/^Saved at /u);
    expect(within(footer()).queryByText("Unsaved changes")).toBeNull();
  });

  it("keeps what was typed while the save was on its way, and shows the layout's copy only of what was not", async () => {
    let land: () => void = () => undefined;
    patchMock.mockImplementationOnce(() => new Promise<object>((resolve) => {
      land = () => { resolve({ id: "cfg-evt", metadata: { instructions: { ...OPENED, specialInstructions: "Piper arrives at 18:40", accessNotes: "Their access note" } } }); };
    }));
    const text = await openAndType();
    fireEvent.click(within(footer()).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    fireEvent.change(text, { target: { value: "Piper arrives at 18:40, then speeches" } });

    await act(async () => { land(); await Promise.resolve(); });

    await waitFor(() => { expect(within(footer()).getByRole("button", { name: "Save" })).toHaveProperty("disabled", false); });
    expect(text).toHaveProperty("value", "Piper arrives at 18:40, then speeches");
    expect(screen.queryByDisplayValue("Their access note")).toBeNull();
    expect(within(footer()).getByText("Unsaved changes")).toBeTruthy();
  });

  it("closes when a save asked for on closing lands with changes made elsewhere", async () => {
    patchMock.mockResolvedValueOnce({ id: "cfg-evt", metadata: { instructions: { ...OPENED, specialInstructions: "Piper arrives at 18:40", accessNotes: "Their access note" } } });
    const onClose = vi.fn();
    await openAndType("Piper arrives at 18:40", onClose);
    fireEvent.click(within(footer()).getByRole("button", { name: "Close" }));
    fireEvent.click(within(within(footer()).getByRole("alertdialog")).getByRole("button", { name: "Save and close" }));

    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });
  });

  it("does not remember a note the save left as it was stored, when the layout now holds another", async () => {
    // A client ticks "remember" on their own layout's note and changes something
    // else. The API keeps the note as it is stored, and a colleague has changed
    // it since the sheet opened: the client never saw those words.
    useAuthStore.getState().setUser(CLIENT);
    const colleagues = { ...OPENED, dietary: { ...emptyDietarySummary(), otherAllergies: "Two guests: sesame, severe." } };
    getConfigMock.mockReset()
      .mockResolvedValueOnce(holding(OPENED, CLIENT.id))
      .mockResolvedValue(holding(colleagues, CLIENT.id));
    patchMock.mockResolvedValueOnce({ id: "cfg-evt", metadata: { instructions: colleagues } });
    await openAndType();
    fireEvent.click(await screen.findByRole("checkbox", { name: DIETARY_MEMORY_CONSENT.question }));

    fireEvent.click(within(footer()).getByRole("button", { name: "Save" }));

    // Settled one way or the other: remembered, or told why not.
    await waitFor(() => { expect(rememberMock.mock.calls.length > 0 || within(footer()).queryByRole("alert") !== null).toBe(true); });
    expect(rememberMock).not.toHaveBeenCalled();
    expect(within(footer()).getByRole("alert").textContent).toContain("This layout's allergy note has changed since you opened it.");
  });
});
