import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { createMemoryRouter, Link, RouterProvider } from "react-router-dom";
import { DIETARY_MEMORY_CONSENT, emptyEventInstructions, type EventInstructions, type RememberedDietaryNote } from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { forgetUnsentWords } from "../../../lib/unsent-words.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { ApiError } from "../../../api/client.js";

// T-886: the browser's Back, a phone's back gesture and a link to another page
// left the planner with Event details open, and took what was typed in it
// without a word. They now ask the sheet's own question first, about leaving,
// and the move waits for the answer.
//
// The real sheet under the application's kind of router; only the network is
// replaced.

const { getConfigMock, patchMock, listMock, rememberMock } = vi.hoisted(() => ({
  getConfigMock: vi.fn(),
  patchMock: vi.fn((_configId: string, _body: { readonly instructions: EventInstructions }, _signal?: AbortSignal) => Promise.resolve({})),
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

const holding = (specialInstructions: string): object => ({ metadata: { instructions: { ...emptyEventInstructions(), specialInstructions } } });
const TYPED = "Piper arrives at 18:40";
const LEAVING_ONCE_SAVED = "Leaving once this is saved.";

beforeEach(() => {
  vi.clearAllMocks();
  patchMock.mockReset().mockImplementation(() => Promise.resolve({}));
  getConfigMock.mockReset().mockResolvedValue(holding("Old text"));
  listMock.mockReset().mockResolvedValue([]);
  rememberMock.mockReset().mockResolvedValue({});
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().setUser(null);
  // The page keeps a sheet that went unanswered (event-details-kept.ts): the next test has a page of its own.
  forgetUnsentWords();
  useLayoutTimelinePreviewStore.getState().clear();
  vi.restoreAllMocks();
});

/** The planner's page as far as leaving goes: the sheet open over it, and a link to another page. */
function Planner(): ReactElement {
  const [open, setOpen] = useState(true);
  return <>
    <Link to="/dashboard">Dashboard</Link>
    <EventDetailsPanel open={open} onClose={() => { setOpen(false); }} />
  </>;
}

interface Opened {
  readonly at: () => string;
  readonly go: (to: number | string, replace?: boolean) => Promise<void>;
  /** How many times the router held a move. */
  readonly held: () => number;
  /** The state of every hold the router has: none is left held once the person has stayed or gone. */
  readonly blockers: () => readonly string[];
}

/** The planner at /plan/abc, reached from /before, under a router of the application's kind. */
async function openPlanner(typed: string | null = TYPED, loaded = "Old text"): Promise<Opened> {
  const router = createMemoryRouter([
    { path: "/before", element: <p>The page before</p> },
    { path: "/plan/:code", element: <Planner /> },
    { path: "/dashboard", element: <p>The dashboard</p> },
  ], { initialEntries: ["/before", "/plan/abc"], initialIndex: 1 });
  let held = 0;
  let last: unknown = null;
  router.subscribe((state) => {
    for (const blocker of state.blockers.values()) {
      if (blocker.state === "blocked" && blocker !== last) held += 1;
      last = blocker;
    }
  });
  render(<RouterProvider router={router} />);
  const text = await screen.findByDisplayValue(loaded);
  if (typed !== null) {
    text.focus();
    fireEvent.change(text, { target: { value: typed } });
  }
  return {
    at: () => `${router.state.location.pathname}${router.state.location.search}`,
    go: async (to, replace = false) => {
      await act(async () => { await (typeof to === "number" ? router.navigate(to) : router.navigate(to, { replace })); });
    },
    held: () => held,
    blockers: () => [...router.state.blockers.values()].map((blocker) => blocker.state),
  };
}

const footer = (): HTMLElement => screen.getByRole("contentinfo");
const question = (): HTMLElement => within(footer()).getByRole("alertdialog");
const asked = (): boolean => screen.queryByRole("alertdialog") !== null;
const answer = async (name: string): Promise<void> => { await act(async () => { fireEvent.click(within(question()).getByRole("button", { name })); await Promise.resolve(); }); };
/** What the footer says of a wait: to a screen reader, and on the screen. */
const waiting = (): readonly [string | null, readonly string[]] => [
  within(footer()).getByRole("status").textContent,
  within(footer()).queryAllByText(/once this is saved\.$/u).filter((node) => node.getAttribute("role") !== "status").map((node) => node.textContent ?? ""),
];
const escape = async (): Promise<void> => { await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); await Promise.resolve(); }); };
/** The next save of the layout, answered only when the test says so. */
function holdTheSave(): { readonly land: () => Promise<void>; readonly refuse: (why: string) => Promise<void> } {
  let resolve: (value: object) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  patchMock.mockImplementationOnce(() => new Promise<object>((res, rej) => { resolve = res; reject = rej; }));
  return {
    land: async () => { await act(async () => { resolve({}); await Promise.resolve(); }); },
    refuse: async (why) => { await act(async () => { reject(new Error(why)); await Promise.resolve(); }); },
  };
}

describe("leaving the planner with changes in Event details not saved (T-886)", () => {
  it("asks the sheet's question, about leaving, when the browser goes Back, and goes nowhere until it is answered", async () => {
    const { at, go } = await openPlanner();

    await go(-1);

    expect(at()).toBe("/plan/abc");
    expect(question().textContent).toContain("Save before leaving?This sheet has changes that are not saved yet.");
    expect(within(question()).getAllByRole("button").map((button) => button.textContent)).toEqual(["Save and leave", "Keep editing", "Discard changes"]);
    expect(screen.getByDisplayValue(TYPED).isConnected).toBe(true);
    expect(patchMock).not.toHaveBeenCalled();
    // The keyboard is on the first answer, as when the sheet is closed.
    expect(document.activeElement).toBe(within(question()).getByRole("button", { name: "Save and leave" }));
  });

  it.each([
    ["Keep editing", async () => { await answer("Keep editing"); }],
    ["Escape", escape],
    ["typing on", async () => { await act(async () => { fireEvent.change(screen.getByDisplayValue(TYPED), { target: { value: `${TYPED}, by the side door` } }); await Promise.resolve(); }); }],
  ])("lets go of the move for good on %s, so that closing the sheet on purpose later does not take the person away", async (_how, stay) => {
    const { at, go, blockers, held } = await openPlanner();
    await go(-1);
    expect(held()).toBe(1);

    await stay();

    expect(asked()).toBe(false);
    expect(blockers().every((state) => state === "unblocked")).toBe(true);
    // Closed on purpose: Escape asks about closing, and Discard changes closes the sheet.
    await escape();
    expect(question().textContent).toContain("Save before closing?");
    await answer("Discard changes");
    expect(screen.queryByRole("dialog", { name: "Event details" })).toBeNull();
    expect(at()).toBe("/plan/abc");
    expect(held()).toBe(1);
  });

  // The router asks the guard's function with what was last drawn: a move can be held, and by the time the guard looks
  // nothing is left to lose. It then goes, with no question about nothing.
  it("lets a held move go, and asks nothing, when what was unsaved is put back before the guard looks", async () => {
    const { at, go } = await openPlanner();
    const text = screen.getByDisplayValue(TYPED);
    await act(async () => {
      const moving = go(-1);
      fireEvent.change(text, { target: { value: "Old text" } });
      await moving;
    });

    await waitFor(() => { expect(at()).toBe("/before"); });
    expect(asked()).toBe(false);
  });

  it("stays on Keep editing, with the words, and asks again at the next Back", async () => {
    const { at, go } = await openPlanner();
    await go(-1);

    await answer("Keep editing");

    expect(asked()).toBe(false);
    expect(at()).toBe("/plan/abc");
    expect(screen.getByDisplayValue(TYPED).isConnected).toBe(true);

    await go(-1);
    expect(asked()).toBe(true);
    expect(at()).toBe("/plan/abc");
  });

  it("takes Escape as Keep editing: the person stays, with the words", async () => {
    const { at, go } = await openPlanner();
    await go(-1);

    await escape();

    await waitFor(() => { expect(asked()).toBe(false); });
    expect(at()).toBe("/plan/abc");
    expect(screen.getByDisplayValue(TYPED).isConnected).toBe(true);
    await go(-1);
    expect(asked()).toBe(true);
  });

  it("goes where the person was going on Discard changes, and saves nothing", async () => {
    const { at, go } = await openPlanner();
    await go(-1);

    await answer("Discard changes");

    await waitFor(() => { expect(at()).toBe("/before"); });
    expect(screen.getByText("The page before")).toBeTruthy();
    expect(patchMock).not.toHaveBeenCalled();
  });

  it("saves what was typed on Save and leave, says it is leaving once that is saved, and then goes", async () => {
    const save = holdTheSave();
    const { at, go } = await openPlanner();
    await go(-1);

    await answer("Save and leave");

    expect(at()).toBe("/plan/abc");
    expect(waiting()).toEqual([LEAVING_ONCE_SAVED, [LEAVING_ONCE_SAVED]]);
    await save.land();

    await waitFor(() => { expect(at()).toBe("/before"); });
    expect(patchMock).toHaveBeenCalledTimes(1);
    expect(patchMock.mock.calls[0]?.[1].instructions.specialInstructions).toBe(TYPED);
  });

  it("keeps the person on the page when that save is refused, and says why", async () => {
    const save = holdTheSave();
    const { at, go } = await openPlanner();
    await go(-1);
    await answer("Save and leave");

    await save.refuse("The server would not take it.");

    await waitFor(() => { expect(screen.getByRole("alert").textContent).toContain("The server would not take it."); });
    expect(at()).toBe("/plan/abc");
    expect(screen.getByDisplayValue(TYPED).isConnected).toBe(true);
    // The move was let go, not left hanging: the next Back asks afresh.
    await go(-1);
    expect(asked()).toBe(true);
    expect(at()).toBe("/plan/abc");
  });

  // T-935: a save with no answer may be on the layout all the same, though the sheet reads as it opened. Back asks then,
  // as Close does.
  it("asks when the last save had no answer, though the words were put back as the sheet opened", async () => {
    patchMock.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    const { at, go } = await openPlanner();
    fireEvent.click(within(footer()).getByRole("button", { name: "Save" }));
    await within(footer()).findByRole("alert");
    await act(async () => { fireEvent.change(screen.getByDisplayValue(TYPED), { target: { value: "Old text" } }); await Promise.resolve(); });

    await go(-1);

    expect(at()).toBe("/plan/abc");
    expect(question().textContent).toContain("Save before leaving?Your last save had no answer, so it may or may not be on the layout. Saving now checks that first.");
  });

  it("offers no saving while the person still has to choose between theirs and what is saved now, and says so", async () => {
    patchMock.mockRejectedValueOnce(new ApiError(409, "Nothing was saved.", "INSTRUCTIONS_CHANGED", { sections: ["specialInstructions"], collisions: [{ at: "specialInstructions", stored: "Their text" }] }));
    const { at, go } = await openPlanner();
    fireEvent.click(within(footer()).getByRole("button", { name: "Save" }));
    await within(footer()).findByRole("group", { name: /^These details changed/u });

    await go(-1);

    expect(at()).toBe("/plan/abc");
    expect(question().textContent).toContain("Leave without saving?What you typed is not saved. Keep editing to choose between yours and what is saved now.");
    expect(within(question()).getAllByRole("button").map((button) => button.textContent)).toEqual(["Keep editing", "Discard changes"]);
  });

  it("asks the same when a link is followed", async () => {
    const { at } = await openPlanner();

    await act(async () => { fireEvent.click(screen.getByRole("link", { name: "Dashboard" })); await Promise.resolve(); });

    expect(at()).toBe("/plan/abc");
    expect(question().textContent).toContain("Save before leaving?");
    await answer("Discard changes");
    await waitFor(() => { expect(at()).toBe("/dashboard"); });
  });

  it("calls the leaving off when the person types on, as going back to the words does", async () => {
    const { at, go } = await openPlanner();
    await go(-1);
    expect(asked()).toBe(true);

    fireEvent.change(screen.getByDisplayValue(TYPED), { target: { value: `${TYPED}, by the side door` } });

    await waitFor(() => { expect(asked()).toBe(false); });
    expect(at()).toBe("/plan/abc");
    await go(-1);
    expect(asked()).toBe(true);
  });

  // Going on with the sheet means staying, whatever the edit: also one that leaves nothing unsaved.
  it("stays when the edit that calls the leaving off also puts the sheet back as it was saved", async () => {
    const { at, go } = await openPlanner();
    await go(-1);
    expect(asked()).toBe(true);

    await act(async () => { fireEvent.change(screen.getByDisplayValue(TYPED), { target: { value: "Old text" } }); await Promise.resolve(); });

    expect(asked()).toBe(false);
    expect(at()).toBe("/plan/abc");
    expect(screen.getByDisplayValue("Old text").isConnected).toBe(true);
  });

  it("turns a question about closing into one about leaving when Back is pressed over it", async () => {
    const { at, go } = await openPlanner();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(question().textContent).toContain("Save before closing?");

    await go(-1);

    expect(question().textContent).toContain("Save before leaving?");
    expect(at()).toBe("/plan/abc");
  });

  it("asks once for a Back pressed twice, and one answer takes the person one step back", async () => {
    const { at, go, held } = await openPlanner();

    await go(-1);
    await go(-1);

    expect(held()).toBe(2);
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    expect(at()).toBe("/plan/abc");
    await answer("Discard changes");
    await waitFor(() => { expect(at()).toBe("/before"); });
  });

  it("offers no saving where the sheet cannot be saved, and says what stands in the way", async () => {
    const { at, go } = await openPlanner();
    fireEvent.click(screen.getByRole("button", { name: "+ Add day-of contact" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Phone" }), { target: { value: "0141 496 0000" } });

    await go(-1);

    expect(question().textContent).toContain("Leave without saving?The day-of contact needs a name before this can be saved.");
    expect(within(question()).getAllByRole("button").map((button) => button.textContent)).toEqual(["Keep editing", "Discard changes"]);
    expect(at()).toBe("/plan/abc");
  });

  it("asks nothing with nothing unsaved: Back goes at once, and is never held", async () => {
    const { at, go, held } = await openPlanner(null);

    await go(-1);

    expect(at()).toBe("/before");
    expect(held()).toBe(0);
  });

  describe("a save already on its way", () => {
    it("is waited for, said in the leaving's words, and the person goes once it has landed", async () => {
      const save = holdTheSave();
      const { at, go } = await openPlanner();
      fireEvent.click(within(footer()).getByRole("button", { name: "Save" }));

      await go(-1);

      // No question: the save the person asked for is the answer. The leaving waits for it.
      expect(asked()).toBe(false);
      expect(at()).toBe("/plan/abc");
      expect(waiting()).toEqual([LEAVING_ONCE_SAVED, [LEAVING_ONCE_SAVED]]);

      await save.land();

      await waitFor(() => { expect(at()).toBe("/before"); });
      expect(patchMock).toHaveBeenCalledTimes(1);
    });

    it("lets Escape call the leaving off: the person stays, and the save goes on", async () => {
      const save = holdTheSave();
      const { at, go } = await openPlanner();
      await go(-1);
      await answer("Save and leave");
      expect(waiting()[0]).toBe(LEAVING_ONCE_SAVED);

      await escape();

      expect(waiting()).toEqual(["", []]);
      await save.land();
      await waitFor(() => { expect(within(footer()).getByText(/^Saved at /u)).toBeTruthy(); });
      expect(at()).toBe("/plan/abc");
      expect(screen.getByRole("dialog", { name: "Event details" })).toBeTruthy();
      // Nothing is left to lose now: the next Back goes at once.
      await go(-1);
      expect(at()).toBe("/before");
    });

    it("keeps saying it is leaving when the cross is pressed over the wait, and still leaves", async () => {
      const save = holdTheSave();
      const { at, go } = await openPlanner();
      await go(-1);
      await answer("Save and leave");

      fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "Close" }));

      expect(waiting()).toEqual([LEAVING_ONCE_SAVED, [LEAVING_ONCE_SAVED]]);
      expect(at()).toBe("/plan/abc");
      await save.land();
      await waitFor(() => { expect(at()).toBe("/before"); });
    });
  });

  // A save has two steps for a client who keeps an allergy note: the layout, then the note. Nothing is unsaved once
  // the layout is in, but the note's step can still be refused, and the sheet is where that is said.
  describe("a client whose allergy note is remembered", () => {
    const CLIENT: AuthUser = { id: "client-1", email: "client@example.test", role: "client", platformRole: "none", venueId: null, name: "Morag" };
    const NOTE = "Two guests: sesame, severe.";
    const rememberedNote: RememberedDietaryNote = {
      id: "00000000-0000-4000-8000-0000000000f1", venueId: "venue-1", venueName: "Trades Hall", otherAllergies: NOTE,
      consentWording: `${DIETARY_MEMORY_CONSENT.question} ${DIETARY_MEMORY_CONSENT.detail}`,
      consentedAt: "2026-10-17T10:00:00.000Z", updatedAt: "2026-10-17T10:00:00.000Z",
      sourceLayout: { id: "cfg-last-year", name: "Annual dinner 2026" },
    };
    /** The note's step, answered only when the test says so. */
    function holdTheNote(): { readonly remember: () => Promise<void>; readonly refuse: () => Promise<void> } {
      let resolve: (value: RememberedDietaryNote) => void = () => undefined;
      let reject: (reason: unknown) => void = () => undefined;
      rememberMock.mockReturnValue(new Promise<RememberedDietaryNote>((res, rej) => { resolve = res; reject = rej; }));
      return {
        remember: async () => { await act(async () => { resolve({ ...rememberedNote, sourceLayout: { id: "cfg-evt", name: "This year" } }); await Promise.resolve(); }); },
        refuse: async () => { await act(async () => { reject(new ApiError(503, "The service is busy.", "UNAVAILABLE")); await Promise.resolve(); }); },
      };
    }
    beforeEach(() => {
      useAuthStore.getState().setUser(CLIENT);
      getConfigMock.mockResolvedValue({ id: "cfg-evt", venueId: "venue-1", userId: CLIENT.id, metadata: null });
      listMock.mockResolvedValue([rememberedNote]);
    });

    // The note the sheet filled in by itself is filled in again next time, so nothing of the person's is lost by
    // leaving: it asks nothing, as the browser asks nothing when the page goes.
    it("is not asked about a note the sheet filled in by itself: Back goes at once", async () => {
      const { at, go } = await openPlanner(null, NOTE);

      await go(-1);

      expect(at()).toBe("/before");
    });

    it("is asked once the person has changed something", async () => {
      const { at, go } = await openPlanner(null, NOTE);
      fireEvent.change(screen.getByDisplayValue(NOTE), { target: { value: `${NOTE} One: nuts.` } });

      await go(-1);

      expect(at()).toBe("/plan/abc");
      expect(question().textContent).toContain("Save before leaving?");
    });

    it("stays on Save and leave until the note is remembered too, and stays with the reason when that is refused", async () => {
      const note = holdTheNote();
      const { at, go } = await openPlanner(null, NOTE);
      fireEvent.change(screen.getByDisplayValue(NOTE), { target: { value: `${NOTE} One: nuts.` } });
      await go(-1);

      await answer("Save and leave");
      // The layout is saved by now, and nothing typed is unsaved; the note is still on its way to being remembered.
      await waitFor(() => { expect(rememberMock).toHaveBeenCalledTimes(1); });
      expect(at()).toBe("/plan/abc");
      expect(waiting()[0]).toBe(LEAVING_ONCE_SAVED);

      await note.refuse();

      expect((await screen.findByRole("alert")).textContent).toContain("the note may not have been remembered");
      expect(at()).toBe("/plan/abc");
      expect(screen.getByRole("dialog", { name: "Event details" })).toBeTruthy();
    });

    it("goes on Save and leave once the note is remembered", async () => {
      const note = holdTheNote();
      const { at, go } = await openPlanner(null, NOTE);
      fireEvent.change(screen.getByDisplayValue(NOTE), { target: { value: `${NOTE} One: nuts.` } });
      await go(-1);
      await answer("Save and leave");
      await waitFor(() => { expect(rememberMock).toHaveBeenCalledTimes(1); });
      expect(at()).toBe("/plan/abc");

      await note.remember();

      await waitFor(() => { expect(at()).toBe("/before"); });
    });

    it("holds a Back pressed while the note is still being remembered, and stays with the reason when that is refused", async () => {
      const note = holdTheNote();
      const { at, go, held } = await openPlanner(null, NOTE);
      fireEvent.click(within(footer()).getByRole("button", { name: "Save" }));
      await waitFor(() => { expect(rememberMock).toHaveBeenCalledTimes(1); });

      await go(-1);

      expect(held()).toBe(1);
      expect(at()).toBe("/plan/abc");
      expect(asked()).toBe(false);
      expect(waiting()[0]).toBe(LEAVING_ONCE_SAVED);

      await note.refuse();

      expect((await screen.findByRole("alert")).textContent).toContain("the note may not have been remembered");
      expect(at()).toBe("/plan/abc");
    });
  });

  // A room timeline preview puts the sheet out of sight and keeps its words. Leaving then would take them unseen.
  describe("under a room timeline preview", () => {
    const sheet = (): HTMLElement | null => screen.queryByRole("dialog", { name: "Event details" });
    const startPreview = (): void => { act(() => { useLayoutTimelinePreviewStore.getState().showScheduleGap("No room phase is scheduled now."); }); };

    it("brings the sheet back to ask, and puts it away again when the person stays", async () => {
      const { at, go } = await openPlanner();
      startPreview();
      expect(sheet()).toBeNull();

      await go(-1);

      expect(at()).toBe("/plan/abc");
      // Nothing is saved under a preview: the question offers no saving, and says why.
      expect(question().textContent).toContain("Leave without saving?");
      expect(question().textContent).toContain("A room timeline preview is showing, and nothing can be saved until it ends.");
      expect(within(question()).getAllByRole("button").map((button) => button.textContent)).toEqual(["Keep editing", "Discard changes"]);
      expect(screen.getByDisplayValue(TYPED).isConnected).toBe(true);

      await answer("Keep editing");

      expect(sheet()).toBeNull();
      expect(at()).toBe("/plan/abc");
      act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
      expect(screen.getByDisplayValue(TYPED).isConnected).toBe(true);
    });

    it("stays on Escape over the question under a preview, and puts the sheet away again", async () => {
      const { at, go } = await openPlanner();
      startPreview();
      await go(-1);
      expect(question().textContent).toContain("Leave without saving?");

      await escape();

      expect(sheet()).toBeNull();
      expect(at()).toBe("/plan/abc");
      act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
      expect(screen.getByDisplayValue(TYPED).isConnected).toBe(true);
    });

    it("holds Tab inside the sheet that comes back for the question, not a sheet that is gone", async () => {
      const { go } = await openPlanner();
      startPreview();
      expect(sheet()).toBeNull();

      await go(-1);

      const keep = screen.getByRole("button", { name: "Keep editing" });
      act(() => { keep.focus(); });
      // From the first answer to the second: a trap kept for the sheet that was put away would take the key.
      expect(fireEvent.keyDown(keep, { key: "Tab" })).toBe(true);
      const discard = screen.getByRole("button", { name: "Discard changes" });
      act(() => { discard.focus(); });
      expect(fireEvent.keyDown(discard, { key: "Tab", shiftKey: true })).toBe(true);
    });

    it("does not let a move already asked about go when a preview starts, and the question stops offering a save that cannot be made", async () => {
      const { at, go, blockers } = await openPlanner();
      await go(-1);
      expect(asked()).toBe(true);

      await act(async () => { useLayoutTimelinePreviewStore.getState().showScheduleGap("No room phase is scheduled now."); await new Promise((resolve) => { setTimeout(resolve, 20); }); });

      // Not let go: it is still held, and the person is still on the planner a moment after the preview began.
      expect(at()).toBe("/plan/abc");
      expect(blockers()).toContain("blocked");
      expect(question().textContent).toContain("Leave without saving?");
      await answer("Discard changes");
      await waitFor(() => { expect(at()).toBe("/before"); });
    });
  });

  // The router lets go of a held move when another move finishes (the timeline dock rewrites the address's query in
  // place). The question still stands, and its answer can no longer take the person anywhere: it says so.
  it("asks about closing, not leaving, once the move it held has been let go by another", async () => {
    const { at, go } = await openPlanner();
    await go(-1);
    expect(question().textContent).toContain("Save before leaving?");

    await go("/plan/abc?timelinePhaseId=p1", true);

    expect(question().textContent).toContain("Save before closing?");
    expect(within(question()).getAllByRole("button").map((button) => button.textContent)).toEqual(["Save and close", "Keep editing", "Discard changes"]);
    await answer("Discard changes");
    expect(screen.queryByRole("dialog", { name: "Event details" })).toBeNull();
    expect(at()).toBe("/plan/abc?timelinePhaseId=p1");
  });

  // Moves that are not the person leaving. The timeline dock rewrites the query in place, and a move that keeps the
  // path keeps the page: the sheet stays for both. The planner's own moves to a layout's address replace the entry;
  // each is made at an address that names no layout, before the sheet can be open, and none is held.
  it.each([
    ["a rewrite of the query in place, as the timeline dock makes", "/plan/abc?timelinePhaseId=p1", true],
    ["a move that keeps the path and changes the query", "/plan/abc?timelineScope=day", false],
    ["the planner's own move to a layout's address, which replaces the entry", "/plan/def", true],
  ])("does not hold %s", async (_what, to, replace) => {
    const { at, go, held } = await openPlanner();

    await go(to, replace);

    expect(at()).toBe(to);
    expect(held()).toBe(0);
    expect(asked()).toBe(false);
  });
});
