import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { LayoutChangeOutcome } from "../../../stores/editor-store.js";
import type { SlateAudience } from "../slate-data.js";

// ---------------------------------------------------------------------------
// The slate's room and layout switches (QoL D-X3). The planner page stays the
// same, so on master the outgoing layout's waiting autosave woke to find the
// next layout loaded and clean, and its last edits never left. The slate now
// gives the open layout's work up to 2 s to save (its line says "Saving"),
// then opens the room or layout; work this device cannot keep holds the
// switch with a way forward. It also says what came back from this device
// (D-01) and what stayed behind on the way here.
// ---------------------------------------------------------------------------

const leave = vi.hoisted(() => ({
  outcome: null as null | ((value: LayoutChangeOutcome) => void),
  calls: 0,
}));

vi.mock("../../../stores/editor-store.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../stores/editor-store.js")>();
  return {
    ...actual,
    saveBeforeLayoutChange: vi.fn(() => {
      leave.calls += 1;
      return new Promise<LayoutChangeOutcome>((resolve) => { leave.outcome = resolve; });
    }),
  };
});

const audience = vi.hoisted(() => ({ value: null as null | SlateAudience }));
vi.mock("../slate-data.js", () => ({
  useSlateAudience: () => audience.value,
  useEventHold: () => null,
}));
vi.mock("../../../hooks/use-planner-venue-identity.js", () => ({
  usePlannerVenueIdentity: () => ({ name: "Trades Hall", logoUrl: null, loading: false, known: true }),
}));

const { Slate } = await import("../Slate.js");
const { useEditorStore } = await import("../../../stores/editor-store.js");
const { holdLeaving, takeLeavingApproval, usePlannerHeldLeaving } = await import("../../../lib/planner-held-leaving.js");

const GRAND_HALL_LAYOUT = "cfg-grand-hall";

function Where(): ReactElement {
  const location = useLocation();
  return <output data-testid="where" data-state={JSON.stringify(location.state ?? null)}>{`${location.pathname}${location.search}`}</output>;
}

function openSlate(): void {
  render(
    <MemoryRouter initialEntries={[`/plan/${GRAND_HALL_LAYOUT}?chrome=v2`]}>
      <Routes><Route path="*" element={<><Slate /><Where /></>} /></Routes>
    </MemoryRouter>,
  );
}

function where(): string {
  return screen.getByTestId("where").textContent ?? "";
}

async function settle(outcome: LayoutChangeOutcome): Promise<void> {
  await act(async () => {
    leave.outcome?.(outcome);
    await Promise.resolve();
  });
}

function chooseSaloon(): void {
  fireEvent.click(screen.getByRole("button", { name: /Grand Hall/u }));
  fireEvent.click(screen.getByRole("button", { name: /^Saloon,/u }));
}

beforeEach(() => {
  leave.outcome = null;
  leave.calls = 0;
  audience.value = { event: null, graph: null, staff: false, signedIn: true, eventId: null };
  useEditorStore.setState({
    configId: GRAND_HALL_LAYOUT,
    configName: "Wedding breakfast",
    venueId: "venue-trades-hall",
    space: { id: "space-grand-hall", venueId: "venue-trades-hall", name: "Grand Hall", slug: "grand-hall" } as never,
    isDirty: true,
    isSaving: false,
    pendingChanges: 2,
    isOnline: true,
    saveError: null,
    saveConflict: null,
    lockReason: null,
    restoredFromDevice: null,
    leftBehind: null,
  });
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().reset();
  useEditorStore.setState({ leftBehind: null });
});

describe("switching room from the slate", () => {
  it("waits for this layout's save before opening the room, then says which layout it left", async () => {
    openSlate();
    chooseSaloon();
    expect(leave.calls).toBe(1);
    expect(where()).toBe(`/plan/${GRAND_HALL_LAYOUT}?chrome=v2`);

    await settle("saved");
    await waitFor(() => { expect(where()).toBe("/plan?space=saloon&chrome=v2"); });
    const state: unknown = JSON.parse(screen.getByTestId("where").dataset["state"] ?? "null");
    expect(state).toMatchObject({ leavingLayout: GRAND_HALL_LAYOUT });
    expect(typeof Reflect.get(state as object, "approval")).toBe("string");
  });

  it("goes on when the work stays on this device", async () => {
    openSlate();
    chooseSaloon();
    await settle("kept");
    await waitFor(() => { expect(where()).toBe("/plan?space=saloon&chrome=v2"); });
  });

  it("holds the switch for work this device cannot keep, and lets the person wait or go", async () => {
    const saveToServer = vi.fn(() => {
      useEditorStore.setState({ isDirty: false });
      return Promise.resolve(true);
    });
    useEditorStore.setState({ saveToServer });
    openSlate();
    chooseSaloon();
    await settle("not-kept");

    const held = await screen.findByRole("alert");
    expect(held.textContent).toContain("Your changes to this layout have not reached Venviewer yet.");
    expect(held.textContent).toContain("This browser cannot keep them on this device, so the Saloon waits until they are saved.");
    expect(where()).toBe(`/plan/${GRAND_HALL_LAYOUT}?chrome=v2`);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(where()).toBe("/plan?space=saloon&chrome=v2"); });
    expect(saveToServer).toHaveBeenCalledTimes(1);
  });

  it("goes without the work only when the person says so", async () => {
    openSlate();
    chooseSaloon();
    await settle("not-kept");
    fireEvent.click(await screen.findByRole("button", { name: "Open the Saloon without them" }));
    await waitFor(() => { expect(where()).toBe("/plan?space=saloon&chrome=v2"); });
    // The room switch closes this layout with no load (its navigation carries
    // its own approval). This used to leave the choice standing for 10 s, and
    // the next load leaving this layout went over its work without asking.
    expect(takeLeavingApproval(GRAND_HALL_LAYOUT)).toBe(false);
  });
});

// Another layout asked for by its address while this one's work could be
// neither saved nor kept: the store held the load and the page put this
// layout's address back (EditorPage.address-hold.test.tsx). The slate gives
// the same choice in the same words, and either way on goes where the person
// was going, in the same history entry.
describe("another layout held for this one's work", () => {
  const going = { pathname: "/plan/cfg-drinks", search: "?chrome=v2", hash: "" };

  it("says so in the slate's words, and opens it without the work only when the person says so", async () => {
    holdLeaving({ leaving: GRAND_HALL_LAYOUT, opening: "cfg-drinks", destination: "Drinks reception", going });
    openSlate();
    const held = await screen.findByRole("alert");
    expect(held.textContent).toContain("Your changes to this layout have not reached Venviewer yet.");
    expect(held.textContent).toContain("This browser cannot keep them on this device, so Drinks reception waits until they are saved.");
    expect(where()).toBe(`/plan/${GRAND_HALL_LAYOUT}?chrome=v2`);

    fireEvent.click(screen.getByRole("button", { name: "Open Drinks reception without them" }));
    await waitFor(() => { expect(where()).toBe("/plan/cfg-drinks?chrome=v2"); });
    expect(usePlannerHeldLeaving.getState().held).toBeNull();
    // The load that follows may go on over the work: the person chose so.
    expect(takeLeavingApproval(GRAND_HALL_LAYOUT)).toBe(true);
  });

  it("goes where the person was going once Try again has saved the work", async () => {
    const saveToServer = vi.fn(() => {
      useEditorStore.setState({ isDirty: false });
      return Promise.resolve(true);
    });
    useEditorStore.setState({ saveToServer });
    takeLeavingApproval(GRAND_HALL_LAYOUT);
    holdLeaving({ leaving: GRAND_HALL_LAYOUT, opening: "cfg-drinks", destination: "Drinks reception", going });
    openSlate();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(where()).toBe("/plan/cfg-drinks?chrome=v2"); });
    expect(saveToServer).toHaveBeenCalledTimes(1);
    expect(takeLeavingApproval(GRAND_HALL_LAYOUT)).toBe(false);
  });
});

describe("opening another of the event's layouts from the slate", () => {
  function chooseDrinks(): void {
    audience.value = {
      event: { id: "event-1", name: "Duncan wedding", startsAt: null, guestCount: 120, timeZone: "Europe/London",
        layouts: [{ id: "cfg-drinks", name: "Drinks reception", spaceName: "Saloon" }] },
      graph: null, staff: false, signedIn: true, eventId: "event-1",
    };
    openSlate();
    fireEvent.click(screen.getByRole("button", { name: /Duncan wedding/u }));
    fireEvent.click(screen.getByRole("link", { name: /Drinks reception/u }));
  }

  it("waits for this layout's save first", async () => {
    chooseDrinks();
    expect(leave.calls).toBe(1);
    expect(where()).toBe(`/plan/${GRAND_HALL_LAYOUT}?chrome=v2`);
    await settle("saved");
    await waitFor(() => { expect(where()).toBe("/plan/cfg-drinks?chrome=v2"); });
  });

  it("goes without the work only when the person says so, and the load that opens the layout goes on over it", async () => {
    chooseDrinks();
    await settle("not-kept");
    expect(where()).toBe(`/plan/${GRAND_HALL_LAYOUT}?chrome=v2`);
    fireEvent.click(await screen.findByRole("button", { name: "Open Drinks reception without them" }));
    await waitFor(() => { expect(where()).toBe("/plan/cfg-drinks?chrome=v2"); });
    // That load is the person's choice: it is not held again.
    expect(takeLeavingApproval(GRAND_HALL_LAYOUT)).toBe(true);
  });
});

describe("what the slate says about work that outlived its page", () => {
  it("gives the restore receipt while the restored work saves", () => {
    useEditorStore.setState({
      isSaving: true,
      savingChanges: 2,
      restoredFromDevice: { changes: 2, editedAt: new Date() },
    });
    openSlate();
    const receipt = screen.getAllByRole("status").find((region) => region.classList.contains("pc-notice"));
    expect(receipt?.textContent).toMatch(/^Restored 2 changes you made at \d\d:\d\d on this deviceSaving$/u);
    expect(screen.getByTestId("slate-line").textContent).toContain("Saving · 2 changes");
  });

  // The slate reads the refusal from the store's own facts (delta review of
  // #388, D8): without that reading it says the save "did not reach Venviewer"
  // and offers Try again, for a save the API did receive and will refuse again.
  it.each([
    ["NOTE_HELD", "A note on this plan cannot be changed from here, and this save tried to change it. Clear the note you wrote on that piece."],
    ["HELD_PIECE_OMITTED", "Nothing was saved: this save would remove a piece with a note that cannot be shown here. Reload the page to put it back."],
  ])("says a save the API refused over a held note in its own words, with nothing to try again (%s)", (code, refusal) => {
    useEditorStore.setState({ saveError: refusal, saveErrorCode: code, keptOnDevice: true });
    openSlate();
    const notice = screen.getByRole("alert");
    expect(notice.textContent).toContain(refusal);
    expect(notice.textContent).not.toContain("did not reach");
    expect(within(notice).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says what stayed behind in the layout it came from", () => {
    useEditorStore.setState({
      isDirty: false,
      pendingChanges: 0,
      leftBehind: { configId: "cfg-other", roomName: "Grand Hall", kept: true, savesOnReturn: true },
    });
    openSlate();
    expect(document.body.textContent).toContain("Your changes to the Grand Hall layout are kept on this device and save when you open it again.");
  });

  // Review of #388 at d917b3d0, XB2: lost work is the slate's alert, read from
  // SlateAside.alert, and never a polite notice that might go unsaid.
  it("says lost work in the layout it came from as an alert, not a status", () => {
    useEditorStore.setState({
      isDirty: false,
      pendingChanges: 0,
      leftBehind: { configId: "cfg-other", roomName: "Grand Hall", kept: false, savesOnReturn: false },
    });
    openSlate();
    const lost = "Your changes to the Grand Hall layout did not reach Venviewer, and this browser could not keep them.";
    const note = screen.getAllByRole("alert").find((region) => region.classList.contains("pc-notice"));
    expect(note?.textContent).toContain(lost);
    expect(screen.queryAllByRole("status").filter((region) => region.classList.contains("pc-notice"))).toEqual([]);
  });

  // Delta review of #388 at 33a8e0ad, S1: a switch over a refused clear goes
  // on, and the clear's sentence goes with it into the next layout's note,
  // which stands until the person dismisses it (ruling R1(b)).
  // Carried into another layout, it names the layout it is about (delta review X3, approved by the owner).
  const NOT_REMOVED = "In the Grand Hall layout, Table 7's note was not removed: it was changed somewhere else, and that note cannot be shown here.";

  it("goes on when every change saved but a clear of a note was refused", async () => {
    useEditorStore.setState({ isDirty: false, pendingChanges: 0 });
    openSlate();
    chooseSaloon();
    await settle("clear-refused");
    await waitFor(() => { expect(where()).toBe("/plan?space=saloon&chrome=v2"); });
  });

  it("says, in the next layout, the clear the last one refused, with nothing else, until the person dismisses it", async () => {
    useEditorStore.setState({
      isDirty: false,
      pendingChanges: 0,
      leftBehind: { configId: "cfg-other", roomName: "Grand Hall", kept: null, savesOnReturn: false, notRemoved: NOT_REMOVED },
    });
    openSlate();
    // Said as an alert: the note is created already holding the sentence, and it is
    // the refusal's one lasting voice, so a polite region might never be heard (delta review X2).
    const note = screen.getAllByRole("alert").find((region) => region.classList.contains("pc-notice"));
    expect(note?.textContent).toContain(NOT_REMOVED);
    expect(note?.textContent).not.toContain("Your changes");
    fireEvent.click(within(note ?? document.body).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => { expect(document.body.textContent).not.toContain(NOT_REMOVED); });
    expect(useEditorStore.getState().leftBehind).toBeNull();
  });
});

// The question still stands after the person's answer met a failure. The
// slate said the failure in the place of the question's own heading, and took
// any failure beside the question for one, a server's own message included.
describe("the question, after an answer to it failed", () => {
  const asked = {
    expectedRevision: 2, currentRevision: 3, message: "Layout changed on the server. Reload before saving again.",
    changedBy: null, changedAt: null, byYou: false, theirChange: null,
  };

  it("keeps its own heading, and says first what the answer met in the planner's words", async () => {
    const unread = "The newer version could not be read, so nothing was saved. Try again.";
    useEditorStore.setState({ saveConflict: asked, saveError: unread, saveErrorCode: null });
    openSlate();
    const question = await screen.findByRole("alert");
    expect(question.textContent).toContain("This layout was changed elsewhere.");
    expect(question.textContent).toContain(unread);
  });

  it("never says a server's own message in the question's place", async () => {
    useEditorStore.setState({ saveConflict: asked, saveError: "Server error", saveErrorCode: "INTERNAL" });
    openSlate();
    const question = await screen.findByRole("alert");
    expect(question.textContent).toContain("This layout was changed elsewhere.");
    expect(question.textContent).not.toContain("Server error");
  });
});
