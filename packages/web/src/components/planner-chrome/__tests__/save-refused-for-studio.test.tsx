import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { placedObjectToEditor, useEditorStore } from "../../../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { deriveEditorSaveStatus } from "../../../lib/editor-save-status.js";
import { refusedOverHeldNote } from "../../../lib/guest-plan-notes.js";
import { SaveErrorToast } from "../../../pages/EditorPage.js";
import { headerSaveLabel } from "../../editor/cockpit/ReferenceRoomHeader.js";
import { SaveClashNotice } from "../../editor/SaveClashNotice.js";
import { Slate } from "../Slate.js";

// ---------------------------------------------------------------------------
// A save this planner cannot make, because the plan was last saved in Trades
// Hall Studio (409 PLAN_FORMAT_NEWER). Whoever meets it holds work that only
// this planner shows (editor-store loadConfiguration leads everybody else on).
//
// The save did reach Venviewer and every other one meets the same answer, so
// no screen says that it did not arrive or offers it again. They read the
// server's sentence, where their work is, and have the way to the place that
// the sentence names.
// ---------------------------------------------------------------------------

const audience = vi.hoisted(() => ({ value: { event: null, graph: null, staff: false, signedIn: true } }));
vi.mock("../slate-data.js", () => ({ useSlateAudience: () => audience.value, useEventHold: () => null }));
vi.mock("../../../hooks/use-planner-venue-identity.js", () => ({
  usePlannerVenueIdentity: () => ({ name: "Trades Hall", logoUrl: null, loading: false, known: true }),
}));

const SENTENCE = "This plan was last saved in the new planner. Open it there to change it.";
const PLAN = "00000000-0000-4000-8000-00000000c0f1";
const STUDIO = `/studio/index.html?plan=${PLAN}`;

describe("a save refused because the plan is Studio's", () => {
  const went: string[] = [];

  beforeEach(() => {
    went.length = 0;
    vi.spyOn(window.location, "assign").mockImplementation((address) => { went.push(String(address)); });
    useLayoutTimelinePreviewStore.getState().clear();
    useEditorStore.getState().reset();
    const table = placedObjectToEditor({
      id: "00000000-0000-4000-8000-000000000001", configurationId: PLAN, assetDefinitionId: "9a6c1f3e-0000-4000-8000-0000000000aa",
      positionX: "1", positionY: "0", positionZ: "1", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: {},
    });
    useEditorStore.setState({
      configId: PLAN, configRevision: 2, isPublicPreview: true, objects: [table], baseObjects: [], isDirty: true,
      saveError: SENTENCE, saveErrorCode: "PLAN_FORMAT_NEWER", saveConflict: null,
    });
    // The store works this out anew at each change of the work: said last, it stands.
    useEditorStore.setState({ keptOnDevice: true });
  });
  afterEach(() => {
    cleanup();
    useEditorStore.getState().reset();
    vi.restoreAllMocks();
  });

  it("the page's notice says the server's sentence and where the work is, and leads there", () => {
    render(<SaveErrorToast message={SENTENCE} isAuthenticated />);
    const notice = screen.getByRole("status");
    expect(notice.textContent).toContain(`${SENTENCE} Your changes are kept on this device.`);
    expect(notice.textContent).not.toMatch(/Couldn't save|Retry|try again/u);
    fireEvent.click(within(notice).getByRole("button", { name: "Open it there" }));
    expect(went).toEqual([STUDIO]);
  });

  it("the page's notice says when only this tab has the work", () => {
    useEditorStore.setState({ keptOnDevice: false });
    render(<SaveErrorToast message={SENTENCE} isAuthenticated />);
    expect(screen.getByRole("status").textContent).toContain("Your changes are kept in this tab until it closes.");
  });

  it("put away, the notice goes, and the refusal still stands for every other line", () => {
    const { container } = render(<SaveErrorToast message={SENTENCE} isAuthenticated />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(container.textContent).toBe("");
    expect(useEditorStore.getState()).toMatchObject({ saveError: SENTENCE, saveErrorCode: "PLAN_FORMAT_NEWER", isDirty: true });
  });

  it.each([true, false])("the slate says it and leads there (a visitor: %s)", (visitor) => {
    audience.value = { ...audience.value, signedIn: !visitor };
    useEditorStore.setState({ isPublicPreview: visitor });
    useEditorStore.setState({ keptOnDevice: true });
    render(<MemoryRouter initialEntries={[`/plan/${PLAN}`]}><Slate /></MemoryRouter>);
    const notice = screen.getByRole("alert");
    expect(notice.textContent).toContain(SENTENCE);
    expect(notice.textContent).toContain("Your changes are kept on this device.");
    expect(notice.textContent).not.toContain("did not reach");
    expect(within(notice).queryByRole("button", { name: "Try again" })).toBeNull();
    fireEvent.click(within(notice).getByRole("button", { name: "Open it there" }));
    expect(went).toEqual([STUDIO]);
  });

  // Their work was kept here, and Studio has saved the plan since: it opens with both versions to choose from.
  describe.each([
    ["the planner's notice", (): HTMLElement => { render(<SaveClashNotice />); return screen.getByRole("region"); }],
    ["the slate", (): HTMLElement => { render(<MemoryRouter initialEntries={[`/plan/${PLAN}`]}><Slate /></MemoryRouter>); return screen.getByRole("alert"); }],
  ] as const)("a choice between their version and one that Studio saved, in %s", (_where, draw) => {
    beforeEach(() => {
      audience.value = { ...audience.value, signedIn: true };
      useEditorStore.setState({
        isPublicPreview: false, saveError: null, saveErrorCode: null,
        saveConflict: {
          expectedRevision: 1, currentRevision: 2, message: "Layout changed on the server.", changedBy: null, changedAt: null, byYou: false,
          theirChange: { moved: [{ noun: "table", label: "Table 3" }], added: [], removed: [], restyled: [] }, savedInStudio: true,
        },
      });
      useEditorStore.setState({ keptOnDevice: true });
    });

    it("does not offer to keep theirs, which every save would be refused, and says where the plan can be changed", () => {
      const notice = draw();
      expect(notice.textContent).toContain("This plan was last saved in the new planner.");
      expect(notice.textContent).toContain("The newer version moved Table 3. The plan can only be changed there now. Your changes are kept on this device. You can see them only here.");
      expect(notice.textContent).not.toMatch(/[Kk]eep(ing)? (mine|yours)|replaces/u);
      expect(within(notice).queryByRole("button", { name: "Keep mine" })).toBeNull();
      expect(within(notice).getByRole("button", { name: "Show the newer version" })).toBeTruthy();
      fireEvent.click(within(notice).getByRole("button", { name: "Open it there" }));
      expect(went).toEqual([STUDIO]);
    });

    it("says when only this tab has their version", () => {
      useEditorStore.setState({ keptOnDevice: false });
      expect(draw().textContent).toContain("Your changes are kept in this tab until it closes.");
    });
  });

  it("the slate tells a visitor too, who settles any other clash elsewhere", () => {
    audience.value = { ...audience.value, signedIn: false };
    const clash = { expectedRevision: 1, currentRevision: 2, message: "Layout changed on the server.", changedBy: null, changedAt: null, byYou: false, theirChange: null } as const;
    useEditorStore.setState({ saveError: null, saveErrorCode: null, saveConflict: clash });
    const { unmount } = render(<MemoryRouter initialEntries={[`/plan/${PLAN}`]}><Slate /></MemoryRouter>);
    expect(screen.queryByRole("alert")).toBeNull();
    unmount();

    useEditorStore.setState({ saveConflict: { ...clash, savedInStudio: true } });
    useEditorStore.setState({ keptOnDevice: true });
    render(<MemoryRouter initialEntries={[`/plan/${PLAN}`]}><Slate /></MemoryRouter>);
    const notice = screen.getByRole("alert");
    expect(notice.textContent).toContain("This plan was last saved in the new planner.");
    expect(notice.textContent).toContain("Your changes are kept on this device.");
    fireEvent.click(within(notice).getByRole("button", { name: "Open it there" }));
    expect(went).toEqual([STUDIO]);
  });

  it("no save line calls it a save to make again", () => {
    const refused = { configId: PLAN, saving: false, dirty: true, saveError: SENTENCE, conflicted: false, online: true, refusedForHeldNote: refusedOverHeldNote("PLAN_FORMAT_NEWER") };
    expect(headerSaveLabel(refused)).toBe(SENTENCE);
    expect(deriveEditorSaveStatus({ ...useEditorStore.getState(), refusedForHeldNote: refused.refusedForHeldNote })).toBe("unsaved");
  });

  it("a refusal over a note leads nowhere: that plan is this planner's", () => {
    useEditorStore.setState({ saveErrorCode: "NOTE_HELD", saveError: "A note is held." });
    render(<SaveErrorToast message="A note is held." isAuthenticated />);
    expect(screen.queryByRole("button", { name: "Open it there" })).toBeNull();
  });
});
