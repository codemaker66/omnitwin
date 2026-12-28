import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emptyDietarySummary, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { letPageGo } from "../../../lib/page-leave.js";
import { forgetUnsentWords, unsentWordsNamed } from "../../../lib/unsent-words.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";

// The sheet, when the sign-in it is open under ends before what was typed is
// saved: it keeps the words for the person who typed them, by the rules every
// other unsent word on the site goes by, and goes on from them as if it had
// stayed open. How the page around it comes and goes: EditorPage.event-details-kept.test.tsx.

const { getConfigMock, patchMock, listMock } = vi.hoisted(() => ({
  getConfigMock: vi.fn(),
  patchMock: vi.fn((_configId: string, _body: { readonly instructions: EventInstructions }, _signal?: AbortSignal, _options?: { readonly instructionsBase?: EventInstructions }) =>
    Promise.resolve<object>({})),
  listMock: vi.fn(),
}));
vi.mock("../../../api/configurations.js", () => ({ getConfig: getConfigMock, patchConfigMetadata: patchMock }));
vi.mock("../../../api/dietary-memory.js", () => ({
  listRememberedDietaryNotes: listMock,
  rememberDietaryNote: vi.fn(() => Promise.resolve({ id: "note-1", venueId: "venue-1", otherAllergies: "One guest: sesame.", sourceLayout: null })),
  removeRememberedDietaryNote: vi.fn(() => Promise.resolve()),
}));

const PLANNER: AuthUser = { id: "staff-1", email: "planner@example.test", role: "staff", platformRole: "none", venueId: "venue-1", name: "Fixture Planner" };
const COLLEAGUE: AuthUser = { ...PLANNER, id: "staff-2", email: "colleague@example.test", name: "Fixture Colleague" };
const CLIENT: AuthUser = { ...PLANNER, id: "client-1", email: "client@example.test", role: "client", venueId: null, name: "Fixture Client" };

const OPENED: EventInstructions = { ...emptyEventInstructions(), specialInstructions: "Old text", accessNotes: "By the lane" };
const holding = (instructions: EventInstructions): object => ({ id: "cfg-evt", venueId: "venue-1", userId: CLIENT.id, metadata: { instructions } });
const SIGNED_OUT = new ApiError(401, "Session expired - please sign in again", "UNAUTHORIZED");
const TYPED = "Piper arrives at 18:40";
const NOT_SAVED_YET = "What you typed here before is back. It is not saved yet.";

beforeEach(() => {
  vi.clearAllMocks();
  patchMock.mockReset().mockImplementation(() => Promise.resolve({}));
  getConfigMock.mockReset().mockResolvedValue(holding(OPENED));
  listMock.mockReset().mockResolvedValue([]);
  forgetUnsentWords();
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
  useAuthStore.getState().setUser(PLANNER);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  letPageGo(false);
  forgetUnsentWords();
  useAuthStore.getState().setUser(null);
});

const footer = (): HTMLElement => screen.getByRole("contentinfo");
const press = (name: string): void => { fireEvent.click(within(footer()).getByRole("button", { name })); };
const settle = (): Promise<void> => act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 0); }); });

/** The planner puts the sheet on the page. */
function openSheet(): { readonly close: ReturnType<typeof vi.fn> } {
  const close = vi.fn(() => { view.rerender(<EventDetailsPanel open={false} onClose={close} />); });
  const view = render(<EventDetailsPanel open onClose={close} />);
  return { close };
}
async function openAndType(words = TYPED): Promise<ReturnType<typeof openSheet>> {
  const sheet = openSheet();
  const field = await screen.findByDisplayValue("Old text");
  field.focus();
  fireEvent.change(field, { target: { value: words } });
  return sheet;
}
/** Nobody is signed in here any more, and nobody pressed anything. */
async function signInEnds(): Promise<void> {
  getConfigMock.mockRejectedValue(SIGNED_OUT);
  act(() => { useAuthStore.getState().setUser(null); });
  await settle();
}
/** Somebody signs in: the planner is put up afresh, and the sheet with it. */
function signsIn(person: AuthUser, layout: EventInstructions = OPENED): void {
  getConfigMock.mockReset().mockResolvedValue(holding(layout));
  cleanup();
  act(() => { useAuthStore.getState().setUser(person); });
  openSheet();
}
/** The next save, answered only when the test says so. */
function holdTheSave(): { readonly land: (answer?: object) => Promise<void>; readonly refuse: (why: unknown) => Promise<void> } {
  let resolve: (value: object) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  patchMock.mockImplementationOnce(() => new Promise<object>((yes, no) => { resolve = yes; reject = no; }));
  return { land: async (answer = {}) => { resolve(answer); await settle(); }, refuse: async (why) => { reject(why); await settle(); } };
}
const sent = (n: number): { readonly mine: EventInstructions | undefined; readonly base: EventInstructions | undefined } =>
  ({ mine: patchMock.mock.calls[n - 1]?.[1].instructions, base: patchMock.mock.calls[n - 1]?.[3]?.instructionsBase });
const browserAsks = (): boolean => {
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  return leaving.defaultPrevented;
};

describe("Event details, when the sign-in ends before a save", () => {
  it("says what became of the words and how to have them back, shows none of them, and asks for nothing", async () => {
    await openAndType();
    getConfigMock.mockClear();
    await signInEnds();

    expect(screen.getByRole("alert").textContent).toBe("You are signed out. What was typed here is not saved."
      + "It is kept on this page, only while the page stays open. To get it back, sign in with the same account in another tab, then come back to this one."
      + "Signing in on this page, reloading it or closing it loses what was typed."
      + "Sign in (opens a new tab)");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(getConfigMock).not.toHaveBeenCalled();
    // The field that had the keyboard has gone: it is on the way back.
    expect(document.activeElement).toBe(screen.getByRole("link"));
    expect(within(footer()).getAllByRole("button").map((button) => button.textContent)).toEqual(["Close"]);
  });

  it("has the browser ask before a reload meanwhile, but not over a sign-out that has asked already", async () => {
    await openAndType();
    await signInEnds();
    expect(browserAsks()).toBe(true);
    letPageGo(true);
    expect(browserAsks()).toBe(false);
  });

  it("has it ask for as long as the words wait here: with the message closed, and with the planner left", async () => {
    await openAndType();
    await signInEnds();
    press("Close");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(browserAsks()).toBe(true);
    cleanup();
    expect(browserAsks()).toBe(true);

    signsIn(PLANNER);
    await screen.findByDisplayValue(TYPED);
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    await signInEnds();
    expect(browserAsks()).toBe(false);
  });

  it("is as it was for a sheet with nothing typed in it", async () => {
    openSheet();
    await screen.findByDisplayValue("Old text");
    await signInEnds();
    expect((await screen.findByRole("alert")).textContent).toContain("couldn't be loaded");
    expect(browserAsks()).toBe(false);
  });
});

describe("Event details, for the person who signs in again", () => {
  it("goes on from the copy the words were typed over, so what a colleague saved since stays", async () => {
    await openAndType();
    await signInEnds();
    signsIn(PLANNER, { ...OPENED, accessNotes: "By the front door" });

    expect(await screen.findByDisplayValue(TYPED)).toBeTruthy();
    expect(within(footer()).getByRole("status").textContent).toBe(NOT_SAVED_YET);
    press("Save");
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    // The API keeps every field in which these two agree as it is stored (T-935).
    expect(sent(1).base).toEqual(OPENED);
    expect(sent(1).mine).toEqual({ ...OPENED, specialInstructions: TYPED });
  });

  it("asks, as ever, when a colleague has saved something else in the same place", async () => {
    await openAndType();
    await signInEnds();
    signsIn(PLANNER, { ...OPENED, specialInstructions: "Their text" });
    await screen.findByDisplayValue(TYPED);
    patchMock.mockRejectedValueOnce(new ApiError(409, "Nothing was saved.", "INSTRUCTIONS_CHANGED",
      { sections: ["specialInstructions"], collisions: [{ at: "specialInstructions", stored: "Their text" }] }));
    press("Save");

    const notice = await within(footer()).findByRole("group", { name: /^These details changed/u });
    expect(notice.textContent).toContain("Their text");
    expect(screen.getByDisplayValue(TYPED)).toBeTruthy();
  });

  it("has them back when the layout would not load at first, and says so meanwhile", async () => {
    await openAndType();
    await signInEnds();
    signsIn(PLANNER);
    cleanup();
    getConfigMock.mockReset().mockRejectedValueOnce(new Error("Failed to fetch")).mockResolvedValue(holding(OPENED));
    openSheet();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("What you typed here before is not saved. It is kept on this page, and comes back once they load.");
    expect(within(footer()).queryByText("No unsaved changes")).toBeNull();
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByDisplayValue(TYPED)).toBeTruthy();
  });

  it("keeps the words through a change of their own role, which reads the layout again", async () => {
    await openAndType();
    act(() => { useAuthStore.getState().setUser({ ...PLANNER, role: "admin" }); });
    expect(await screen.findByDisplayValue(TYPED)).toBeTruthy();
    expect(within(footer()).getByRole("status").textContent).toBe(NOT_SAVED_YET);
  });

  it("keeps a client's changed answer to the box beside the allergy note", async () => {
    act(() => { useAuthStore.getState().setUser(CLIENT); });
    getConfigMock.mockResolvedValue(holding({ ...OPENED, dietary: { ...emptyDietarySummary(), otherAllergies: "One guest: sesame." } }));
    openSheet();
    fireEvent.click(await screen.findByRole("checkbox", { name: /Remember/u }));
    await signInEnds();
    signsIn(CLIENT, { ...OPENED, dietary: { ...emptyDietarySummary(), otherAllergies: "One guest: sesame." } });

    expect(await screen.findByRole("checkbox", { name: /Remember/u })).toHaveProperty("checked", true);
    expect(within(footer()).getByRole("status").textContent).toBe(NOT_SAVED_YET);
  });
});

describe("Event details, for anybody else", () => {
  it("shows a colleague who signs in here the layout as it is saved, and keeps the words for the one who typed them", async () => {
    await openAndType();
    await signInEnds();
    signsIn(COLLEAGUE);
    expect(await screen.findByDisplayValue("Old text")).toBeTruthy();
    expect(document.body.innerHTML).not.toContain("Piper");
    expect(within(footer()).getByText("No unsaved changes")).toBeTruthy();

    await signInEnds();
    signsIn(PLANNER);
    expect(await screen.findByDisplayValue(TYPED)).toBeTruthy();
  });

  it("brings nothing into another layout's sheet", async () => {
    await openAndType();
    await signInEnds();
    useEditorStore.setState({ configId: "cfg-other" });
    signsIn(PLANNER);
    expect(await screen.findByDisplayValue("Old text")).toBeTruthy();
    expect(within(footer()).getByText("No unsaved changes")).toBeTruthy();
  });
});

describe("a save on its way as the sign-in ends", () => {
  it("leaves nothing waiting once it has landed", async () => {
    const save = holdTheSave();
    await openAndType();
    press("Save");
    await signInEnds();
    // Until it is answered nobody can say that it is not saved, nor that it is.
    expect(screen.getByRole("alert").textContent).toContain("The last save of what was typed here had no answer, so it may not be saved.");

    await save.land();
    expect(unsentWordsNamed(PLANNER.id)).toEqual([]);
    signsIn(PLANNER, { ...OPENED, specialInstructions: TYPED });
    expect(await screen.findByDisplayValue(TYPED)).toBeTruthy();
    expect(within(footer()).getByText("No unsaved changes")).toBeTruthy();
  });

  it("is known to be saved once it has landed, and what was typed after it not to be", async () => {
    const save = holdTheSave();
    await openAndType("First words");
    press("Save");
    fireEvent.change(screen.getByDisplayValue("First words"), { target: { value: "First words, and more" } });
    await signInEnds();
    expect(screen.getByRole("alert").textContent).toContain("had no answer, so it may not be saved.");
    // A colleague had saved another field meanwhile: the answer shows the layout with both.
    const landed = { ...OPENED, specialInstructions: "First words", accessNotes: "By the front door" };
    await save.land(holding(landed));
    expect(screen.getByRole("alert").textContent).toContain("What was typed here is not saved.");

    signsIn(PLANNER, landed);
    expect(await screen.findByDisplayValue("First words, and more")).toBeTruthy();
    expect(within(footer()).getByRole("status").textContent).toBe(NOT_SAVED_YET);
    press("Save");
    // Sent at once: there is no save left to look for first. It takes back nothing that either of them has saved.
    await settle();
    expect(patchMock).toHaveBeenCalledTimes(2);
    expect(sent(2).base).toEqual({ ...OPENED, specialInstructions: "First words" });
    expect(sent(2).mine).toEqual({ ...OPENED, specialInstructions: "First words, and more" });
  });

  it("is said not to be saved once it is refused, and the words come back", async () => {
    const save = holdTheSave();
    await openAndType();
    press("Save");
    await signInEnds();
    await save.refuse(SIGNED_OUT);
    expect(screen.getByRole("alert").textContent).toContain("What was typed here is not saved.");
    signsIn(PLANNER);
    expect(await screen.findByDisplayValue(TYPED)).toBeTruthy();
    expect(within(footer()).getByRole("status").textContent).toBe(NOT_SAVED_YET);
  });

  it("is looked for on the layout before anything is saved again, when it never had an answer", async () => {
    const save = holdTheSave();
    await openAndType();
    press("Save");
    await signInEnds();
    await save.refuse(new TypeError("Failed to fetch"));
    expect(screen.getByRole("alert").textContent).toContain("The last save of what was typed here had no answer, so it may not be saved.");
    signsIn(PLANNER);
    cleanup();
    getConfigMock.mockReset().mockRejectedValueOnce(new Error("Failed to fetch")).mockResolvedValue(holding(OPENED));
    openSheet();
    expect((await screen.findByRole("alert")).textContent).toContain("What you typed here before may not be saved.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByDisplayValue(TYPED);
    expect(within(footer()).getByRole("status").textContent).toContain("may or may not be on the layout");

    // It is there after all.
    getConfigMock.mockResolvedValue(holding({ ...OPENED, specialInstructions: TYPED }));
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    expect(patchMock).toHaveBeenCalledTimes(1);
    expect(unsentWordsNamed(PLANNER.id)).toEqual([]);
  });
});

describe("what is kept of Event details", () => {
  it("is named at Sign Out until it is saved, and not after", async () => {
    await openAndType();
    expect(unsentWordsNamed(PLANNER.id)).toEqual(["the event details of a layout"]);
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    expect(unsentWordsNamed(PLANNER.id)).toEqual([]);
  });

  it("is let go when the person discards it", async () => {
    const { close } = await openAndType();
    press("Close");
    press("Discard changes");
    expect(close).toHaveBeenCalled();
    expect(unsentWordsNamed(PLANNER.id)).toEqual([]);
  });

  it("is let go when the person puts everything back as it was", async () => {
    await openAndType();
    fireEvent.change(screen.getByDisplayValue(TYPED), { target: { value: "Old text" } });
    expect(unsentWordsNamed(PLANNER.id)).toEqual([]);
  });

  it("never holds an allergy note that the sheet filled in by itself", async () => {
    act(() => { useAuthStore.getState().setUser(CLIENT); });
    getConfigMock.mockResolvedValue({ id: "cfg-evt", venueId: "venue-1", userId: CLIENT.id, metadata: null });
    listMock.mockResolvedValue([{ id: "note-1", venueId: "venue-1", otherAllergies: "One guest: sesame.", sourceLayout: null }]);
    openSheet();
    expect(await screen.findByDisplayValue("One guest: sesame.")).toBeTruthy();
    expect(unsentWordsNamed(CLIENT.id)).toEqual([]);
  });
});
