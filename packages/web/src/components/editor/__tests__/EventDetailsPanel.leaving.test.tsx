import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { createMemoryRouter, Link, RouterProvider } from "react-router-dom";
import { DIETARY_MEMORY_CONSENT, emptyEventInstructions, type EventInstructions, type RememberedDietaryNote } from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";

// T-886: the browser's Back, a phone's back gesture and a link to another page
// left the planner with Event details open, and took what was typed in it
// without a word. They now ask the sheet's own question first, about leaving,
// and the move waits for the answer.
//
// The real sheet under the application's kind of router; only the network is
// replaced.

const { getConfigMock, patchMock, listMock } = vi.hoisted(() => ({
  getConfigMock: vi.fn(),
  patchMock: vi.fn((_configId: string, _body: { readonly instructions: EventInstructions }, _signal?: AbortSignal) => Promise.resolve({})),
  listMock: vi.fn(),
}));

vi.mock("../../../api/configurations.js", () => ({
  getConfig: getConfigMock,
  patchConfigMetadata: patchMock,
}));
vi.mock("../../../api/dietary-memory.js", () => ({
  listRememberedDietaryNotes: listMock,
  rememberDietaryNote: vi.fn(() => Promise.resolve()),
  removeRememberedDietaryNote: vi.fn(() => Promise.resolve()),
}));

const holding = (specialInstructions: string): object => ({ metadata: { instructions: { ...emptyEventInstructions(), specialInstructions } } });
const TYPED = "Piper arrives at 18:40";

beforeEach(() => {
  vi.clearAllMocks();
  patchMock.mockReset().mockImplementation(() => Promise.resolve({}));
  getConfigMock.mockReset().mockResolvedValue(holding("Old text"));
  listMock.mockReset().mockResolvedValue([]);
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});

afterEach(() => {
  cleanup();
  useLayoutTimelinePreviewStore.getState().clear();
});

/** The planner's page as far as leaving goes: the sheet open over it, and a link to another page. */
function Planner(): ReactElement {
  const [open, setOpen] = useState(true);
  return <>
    <Link to="/dashboard">Dashboard</Link>
    <EventDetailsPanel open={open} onClose={() => { setOpen(false); }} />
  </>;
}

/** The planner at /plan/abc, reached from /before, under a router of the application's kind. */
async function openPlanner(typed: string | null = TYPED, loaded = "Old text"): Promise<{ readonly at: () => string; readonly go: (to: number | string, replace?: boolean) => Promise<void> }> {
  const router = createMemoryRouter([
    { path: "/before", element: <p>The page before</p> },
    { path: "/plan/:code", element: <Planner /> },
    { path: "/dashboard", element: <p>The dashboard</p> },
  ], { initialEntries: ["/before", "/plan/abc"], initialIndex: 1 });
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
  };
}

const question = (): HTMLElement => within(screen.getByRole("contentinfo")).getByRole("alertdialog");
const asked = (): boolean => screen.queryByRole("alertdialog") !== null;
const answer = async (name: string): Promise<void> => { await act(async () => { fireEvent.click(within(question()).getByRole("button", { name })); await Promise.resolve(); }); };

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

  it("goes where the person was going on Discard changes, and saves nothing", async () => {
    const { at, go } = await openPlanner();
    await go(-1);

    await answer("Discard changes");

    await waitFor(() => { expect(at()).toBe("/before"); });
    expect(screen.getByText("The page before")).toBeTruthy();
    expect(patchMock).not.toHaveBeenCalled();
  });

  it("saves what was typed on Save and leave, says it is leaving once that is saved, and then goes", async () => {
    let land: (value: object) => void = () => undefined;
    patchMock.mockImplementationOnce(() => new Promise<object>((resolve) => { land = resolve; }));
    const { at, go } = await openPlanner();
    await go(-1);

    await answer("Save and leave");

    expect(at()).toBe("/plan/abc");
    expect(within(screen.getByRole("contentinfo")).getByRole("status").textContent).toBe("Leaving once this is saved.");
    await act(async () => { land({}); await Promise.resolve(); });

    await waitFor(() => { expect(at()).toBe("/before"); });
    expect(patchMock).toHaveBeenCalledTimes(1);
    expect(patchMock.mock.calls[0]?.[1].instructions.specialInstructions).toBe(TYPED);
  });

  it("keeps the person on the page when that save is refused, and says why", async () => {
    patchMock.mockImplementationOnce(() => Promise.reject(new Error("The server would not take it.")));
    const { at, go } = await openPlanner();
    await go(-1);

    await answer("Save and leave");

    await waitFor(() => { expect(screen.getByRole("alert").textContent).toContain("The server would not take it."); });
    expect(at()).toBe("/plan/abc");
    expect(screen.getByDisplayValue(TYPED).isConnected).toBe(true);
    // The move was let go, not left hanging: the next Back asks afresh.
    await go(-1);
    expect(asked()).toBe(true);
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

  it("turns a question about closing into one about leaving when Back is pressed over it", async () => {
    const { at, go } = await openPlanner();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(question().textContent).toContain("Save before closing?");

    await go(-1);

    expect(question().textContent).toContain("Save before leaving?");
    expect(at()).toBe("/plan/abc");
  });

  it("takes Escape as Keep editing: the person stays, with the words", async () => {
    const { at, go } = await openPlanner();
    await go(-1);

    await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); await Promise.resolve(); });

    await waitFor(() => { expect(asked()).toBe(false); });
    expect(at()).toBe("/plan/abc");
    expect(screen.getByDisplayValue(TYPED).isConnected).toBe(true);
  });

  it("waits for a save already on its way, says so in the leaving's words, and goes once it has landed", async () => {
    let land: (value: object) => void = () => undefined;
    patchMock.mockImplementationOnce(() => new Promise<object>((resolve) => { land = resolve; }));
    const { at, go } = await openPlanner();
    fireEvent.click(within(screen.getByRole("contentinfo")).getByRole("button", { name: /^Save/u }));

    await go(-1);

    // No question: the save the person asked for is the answer. The leaving waits for it.
    expect(asked()).toBe(false);
    expect(at()).toBe("/plan/abc");
    expect(within(screen.getByRole("contentinfo")).getByRole("status").textContent).toBe("Leaving once this is saved.");

    await act(async () => { land({}); await Promise.resolve(); });

    await waitFor(() => { expect(at()).toBe("/before"); });
    expect(patchMock).toHaveBeenCalledTimes(1);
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

  it("asks nothing with nothing unsaved: Back goes at once", async () => {
    const { at, go } = await openPlanner(null);

    await go(-1);

    expect(at()).toBe("/before");
  });

  // A client's remembered allergy note is filled in when the sheet opens. Nothing of the person's is lost by leaving
  // (it is filled in again next time), so leaving asks nothing, as the browser asks nothing when the page goes.
  describe("a note the sheet filled in by itself", () => {
    const CLIENT: AuthUser = { id: "client-1", email: "client@example.test", role: "client", platformRole: "none", venueId: null, name: "Morag" };
    const NOTE = "Two guests: sesame, severe.";
    const rememberedNote: RememberedDietaryNote = {
      id: "00000000-0000-4000-8000-0000000000f1", venueId: "venue-1", venueName: "Trades Hall", otherAllergies: NOTE,
      consentWording: `${DIETARY_MEMORY_CONSENT.question} ${DIETARY_MEMORY_CONSENT.detail}`,
      consentedAt: "2026-10-17T10:00:00.000Z", updatedAt: "2026-10-17T10:00:00.000Z",
      sourceLayout: { id: "cfg-last-year", name: "Annual dinner 2026" },
    };
    beforeEach(() => {
      useAuthStore.getState().setUser(CLIENT);
      getConfigMock.mockResolvedValue({ id: "cfg-evt", venueId: "venue-1", userId: CLIENT.id, metadata: null });
      listMock.mockResolvedValue([rememberedNote]);
    });

    it("is not asked about: Back goes at once", async () => {
      const { at, go } = await openPlanner(null, NOTE);

      await go(-1);

      expect(at()).toBe("/before");
    });

    it("is asked about once the person has changed something", async () => {
      const { at, go } = await openPlanner(null, NOTE);
      fireEvent.change(screen.getByDisplayValue(NOTE), { target: { value: `${NOTE} One: nuts.` } });

      await go(-1);

      expect(at()).toBe("/plan/abc");
      expect(question().textContent).toContain("Save before leaving?");
    });
  });

  // The planner moves a layout to its own address by replacing the entry (a new draft gets its id, a claimed layout a
  // new one), and a change of view changes only the query. Neither is the person leaving, and neither takes the sheet.
  it.each([
    ["the planner's own move to a layout's address, which replaces the entry", "/plan/def", true, "/plan/def"],
    ["a change of view, which changes only the query", "/plan/abc?view=2d", false, "/plan/abc?view=2d"],
  ])("does not hold %s", async (_what, to, replace, lands) => {
    const { at, go } = await openPlanner();

    await go(to, replace);

    expect(at()).toBe(lands);
    expect(asked()).toBe(false);
    expect(screen.getByDisplayValue(TYPED).isConnected).toBe(true);
  });
});
