import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as configurationApi from "../../../../api/configurations.js";

// Mock only the proposal API calls; everything else (stores, model) is real so
// this exercises the genuine layout→draft→chain path.
const mocks = vi.hoisted(() => ({
  createProposal: vi.fn(),
  createProposalVersion: vi.fn(),
  transitionProposal: vi.fn(),
  createProposalShareToken: vi.fn(),
  listPlanViewLinks: vi.fn(),
  getVenue: vi.fn(),
}));
// A visitor's view-only links list the plan's working links; no network here.
vi.mock("../../../../api/plan-view.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/plan-view.js")>(),
  listPlanViewLinks: mocks.listPlanViewLinks,
}));
// The venue read: answered per test (rememberVenueSlug), else this mock.
vi.mock("../../../../api/spaces.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/spaces.js")>(),
  getVenue: mocks.getVenue,
}));
vi.mock("../../../../api/proposals.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../api/proposals.js")>();
  return {
    ...actual,
    createProposal: mocks.createProposal,
    createProposalVersion: mocks.createProposalVersion,
    transitionProposal: mocks.transitionProposal,
    createProposalShareToken: mocks.createProposalShareToken,
  };
});

import { ShareLensPanel } from "../ShareLensPanel.js";
import { usePlacementStore } from "../../../../stores/placement-store.js";
import { useCockpitStore } from "../../../../stores/cockpit-store.js";
import { useShareStore } from "../../../../stores/share-store.js";
import { useEditorStore } from "../../../../stores/editor-store.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { useRoomDimensionsStore } from "../../../../stores/room-dimensions-store.js";
import { CATALOGUE_ITEMS, getCatalogueItemBySlug } from "../../../../lib/catalogue.js";
import { createTableGroup } from "../../../../lib/table-group.js";
import { seatingCountsFromPlacedItems } from "../../../../lib/seating-counts.js";
import type { PlacedItem } from "../../../../lib/placement.js";
import { rememberVenueSlug, resetTradesHallVenueReads } from "../../../../hooks/use-trades-hall-venue.js";
import { roomGeometries } from "../../../../data/room-geometries.js";
import { plannerRoomOf } from "../../../../lib/room-floor.js";
import { drawnPierRuns } from "../../../../lib/__tests__/drawn-pier-runs.js";
import { editorToPlacedItem, flushAutoSave } from "../../EditorBridge.js";
import { letter, registerEscapeLayer, registerKeyBindings } from "../../../../lib/planner-keys.js";

const CONFIG_ID = "11111111-1111-4111-8111-111111111111";

// Venue staff on a plan of their own venue: the API makes the client link
// only for the venue's commercial team at the plan's venue (canManageCommercial).
function signInStaff(): void {
  useAuthStore.getState().setUser({ id: "u1", email: "staff@venue.test", role: "staff", platformRole: "none", venueId: "v1", name: "Staff" });
  useEditorStore.setState({ venueId: "v1" });
}

/** The API makes the proposal, adds its layout and marks it as sent; each case answers the link itself. */
function chainAnswers(proposalId: string): void {
  mocks.createProposal.mockResolvedValue({ id: proposalId, title: "Event plan" });
  mocks.createProposalVersion.mockResolvedValue({});
  mocks.transitionProposal.mockResolvedValue({});
}

beforeEach(() => {
  mocks.createProposal.mockReset();
  mocks.createProposalVersion.mockReset();
  mocks.transitionProposal.mockReset();
  mocks.createProposalShareToken.mockReset();
  mocks.listPlanViewLinks.mockReset();
  mocks.listPlanViewLinks.mockResolvedValue([]);
  mocks.getVenue.mockReset();
  // No API here: a venue no test answered cannot be read.
  mocks.getVenue.mockRejectedValue(new Error("No API in this test"));
  usePlacementStore.setState({ placedItems: [] });
  useCockpitStore.getState().reset();
  useShareStore.getState().reset();
  useEditorStore.getState().reset();
  useAuthStore.getState().logout();
});

afterEach(() => {
  cleanup();
  // The batch-save spies; the proposal mocks are reset before each test.
  vi.restoreAllMocks();
});

describe("ShareLensPanel", () => {
  it("renders a client-safe preview built from the live layout", () => {
    signInStaff();
    useCockpitStore.getState().setPlannedGuestCount(120);
    render(<ShareLensPanel />);
    expect(screen.getByTestId("share-lens-panel")).toBeTruthy();
    expect(screen.getByText("Share this plan")).toBeTruthy();
    // Nothing is placed: the guest count is never stated as seating.
    expect(screen.getByTestId("share-layout-summary").textContent).toBe("An open-plan layout, ready to dress.");
    expect(screen.getByTestId("share-effective-title").textContent).toContain("Event plan for 120 guests");
    expect(screen.getByText(/safety, occupancy, or compliance/i)).toBeTruthy();
  });

  it("states what is placed and the seat shortfall, with a way forward", () => {
    // The venue's own share (a visitor sees what is placed, below).
    signInStaff();
    const round = CATALOGUE_ITEMS.find((c) => c.category === "table" && c.tableShape === "round");
    const chair = CATALOGUE_ITEMS.find((c) => c.category === "chair");
    if (round === undefined || chair === undefined) throw new Error("catalogue fixture missing");
    const place = (id: string, n: number, prefix: string): PlacedItem[] => Array.from({ length: n }, (_u, index) => ({
      id: `${prefix}-${String(index)}`, catalogueItemId: id, x: 0, y: 0, z: 0, rotationY: 0,
      clothed: false, clothStyle: null, tableSetting: null, groupId: null,
    }));
    usePlacementStore.setState({ placedItems: [...place(round.id, 8, "round"), ...place(chair.id, 64, "chair")] });
    useCockpitStore.getState().setPlannedGuestCount(220);
    render(<ShareLensPanel />);
    expect(screen.getByTestId("share-layout-summary").textContent).toBe("8 round tables · 64 chairs · 156 seats short of 220 guests");
    expect(screen.getByTestId("share-seating-short").textContent).toBe(
      "Place 156 more chairs or lower the guest count before you share this plan. The events team can advise on the layout.",
    );
    expect(screen.getByTestId("share-lens-panel").textContent).not.toMatch(/seating for 220/i);
  });

  it("tells a visitor only what is placed, never seating taken from the guest count", () => {
    // Integration check, 17 Oct 2026: "Seating for 220 across 8 round tables"
    // headed the visitor's Share lens with 64 chairs placed.
    useCockpitStore.getState().setPlannedGuestCount(220);
    useEditorStore.setState({ space: {
      id: "s1", venueId: "v1", name: "Grand Hall", slug: "grand-hall",
      widthM: "21", lengthM: "10", heightM: "7",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10 }, { x: 0, y: 10 }],
    } });
    render(<ShareLensPanel />);
    const panel = screen.getByTestId("share-lens-panel");
    expect(panel.textContent).not.toMatch(/220|Seating for/u);
    expect(screen.queryByTestId("share-layout-summary")).toBeNull();
    expect(screen.getByText("Placed in the Grand Hall")).toBeTruthy();
  });

  it("gives an anonymous organiser a way to send the plan, never a staff sign-in", () => {
    render(<ShareLensPanel />);
    const panel = screen.getByTestId("share-lens-panel");
    expect(panel.textContent).not.toMatch(/sign in as venue staff/iu);
    expect(screen.queryByTestId("share-precondition")).toBeNull();
    // The proposal chain stays staff-only.
    expect(screen.queryByTestId("share-create")).toBeNull();
    expect(screen.queryByTestId("share-title")).toBeNull();
    expect(screen.queryByTestId("share-message")).toBeNull();
    expect(screen.getByTestId("visitor-share-explainer").textContent)
      .toMatch(/no prices, and says it was drawn by a visitor and not reviewed by the venue/u);
    // Not saved yet: say what happens next instead of offering a dead button.
    expect(screen.getByTestId("visitor-pdf-unavailable").textContent)
      .toBe("Your plan saves as you work. Once it has saved, it can be sent as a PDF.");
    expect(screen.getByTestId("visitor-share-venue").textContent).toMatch(/Send to Events Team/u);
  });

  it("offers a saved guest plan as a PDF, with its consequence stated", () => {
    useEditorStore.setState({ configId: CONFIG_ID, isPublicPreview: true });
    useEditorStore.getState().addObject("test-chair", 0, 0, 0);
    render(<ShareLensPanel />);
    expect(screen.getByTestId("visitor-pdf-prepare").textContent).toBe("Prepare the PDF");
    expect(screen.getByTestId("visitor-pdf-consequence").textContent).toMatch(/Nothing is emailed/u);
    expect(screen.queryByTestId("share-create")).toBeNull();
  });

  it("asks for furniture before a PDF of an empty saved plan", () => {
    useEditorStore.setState({ configId: CONFIG_ID, isPublicPreview: true, objects: [] });
    render(<ShareLensPanel />);
    expect(screen.getByTestId("visitor-pdf-unavailable").textContent).toBe("Place some furniture first; the PDF shows your layout.");
    expect(screen.queryByTestId("visitor-pdf-prepare")).toBeNull();
  });

  it("offers a view-only link beside the PDF, its consequences stated before it is made", async () => {
    useEditorStore.setState({ configId: CONFIG_ID, isPublicPreview: true });
    useEditorStore.getState().addObject("test-chair", 0, 0, 0);
    render(<ShareLensPanel />);
    expect(screen.getByTestId("visitor-link-make").textContent).toBe("Copy a view-only link");
    expect(screen.getByTestId("visitor-link-consequence").textContent).toMatch(/without prices, and cannot change it/u);
    expect(screen.getByTestId("visitor-link-retention").textContent)
      .toBe("It works for 30 days, unless you stop it or save the plan to an account. The plan is kept while it works.");
    await waitFor(() => { expect(mocks.listPlanViewLinks).toHaveBeenCalledWith(CONFIG_ID, expect.any(AbortSignal)); });
  });

  it("answers Escape and holds the planner's keys only while the keyboard is on Stop's question", async () => {
    mocks.listPlanViewLinks.mockResolvedValue([{
      id: "33333333-3333-4333-8333-333333333333", prefix: "AbCdEfGh",
      createdAt: "2026-10-15T09:30:00.000Z", expiresAt: "2026-11-14T09:30:00.000Z",
    }]);
    useEditorStore.setState({ configId: CONFIG_ID, isPublicPreview: true });
    const measure = vi.fn();
    const closePanel = vi.fn();
    const takeAway = [
      registerKeyBindings([{ keys: letter("m"), run: measure }]),
      registerEscapeLayer({ kind: "panel", isOpen: () => true, escape: closePanel }),
    ];
    try {
      render(<ShareLensPanel />);
      fireEvent.click(await screen.findByTestId("visitor-link-stop"));
      const keep = screen.getByRole("button", { name: "Keep it" });

      // On the question: no shortcut runs under it, and Escape keeps the link and goes no further.
      expect(document.activeElement).toBe(keep);
      fireEvent.keyDown(keep, { key: "m", code: "KeyM" });
      expect(measure).not.toHaveBeenCalled();
      fireEvent.keyDown(keep, { key: "Escape", code: "Escape" });
      expect(screen.queryByRole("button", { name: "Keep it" })).toBeNull();
      expect(closePanel).not.toHaveBeenCalled();

      // Asked again, and left standing: in the room the planner's keys are the planner's.
      fireEvent.click(screen.getByTestId("visitor-link-stop"));
      screen.getByRole("button", { name: "Keep it" }).blur();
      fireEvent.keyDown(document.body, { key: "m", code: "KeyM" });
      expect(measure).toHaveBeenCalledTimes(1);
      fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
      expect(closePanel).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button", { name: "Keep it" })).toBeTruthy();
    } finally {
      for (const undo of takeAway) undo();
    }
  });

  it("asks for a saved plan before a link, as it does before a PDF", () => {
    render(<ShareLensPanel />);
    expect(screen.getByTestId("visitor-link-unavailable").textContent)
      .toBe("Once your plan has saved, it can be sent as a view-only link.");
    expect(screen.queryByTestId("visitor-link-make")).toBeNull();
    expect(mocks.listPlanViewLinks).not.toHaveBeenCalled();
  });

  it("keeps the proposal chain for a signed-in account's own (claimed) plan", () => {
    useAuthStore.getState().setUser({ id: "u2", email: "client@example.test", role: "client", platformRole: "none", venueId: null, name: "Client" });
    useEditorStore.setState({ configId: CONFIG_ID, isPublicPreview: false });
    render(<ShareLensPanel />);
    expect(screen.queryByTestId("visitor-pdf")).toBeNull();
    expect(screen.getByTestId("share-precondition")).toBeTruthy();
  });

  it("asks to save the layout when signed in without a saved configuration", () => {
    signInStaff();
    render(<ShareLensPanel />);
    expect(screen.getByTestId("share-precondition").textContent).toMatch(/save this layout/i);
    expect(screen.queryByTestId("share-create")).toBeNull();
  });

  it("creates a sendable client share link via the proven proposal chain", async () => {
    signInStaff();
    useEditorStore.setState({ configId: CONFIG_ID });
    mocks.createProposal.mockResolvedValue({ id: "p1", title: "Event plan" });
    mocks.createProposalVersion.mockResolvedValue({});
    mocks.transitionProposal.mockResolvedValue({});
    mocks.createProposalShareToken.mockResolvedValue({ token: "tok", shareUrl: "/proposal-share/tok", tokenPrefix: "tok", proposal: {} });

    render(<ShareLensPanel />);
    fireEvent.click(screen.getByTestId("share-create"));

    await waitFor(() => { expect(screen.getByTestId("share-url")).toBeTruthy(); });
    expect(screen.getByTestId<HTMLInputElement>("share-url").value).toContain("/proposal-share/tok");
    expect(mocks.createProposal).toHaveBeenCalledWith({ venueId: "v1", title: "Event plan", configurationId: CONFIG_ID });
    expect(mocks.createProposalVersion).toHaveBeenCalledTimes(1);
    expect(mocks.transitionProposal).toHaveBeenCalledWith("p1", "sent");
    expect(mocks.createProposalShareToken).toHaveBeenCalledWith("p1");
    expect(useShareStore.getState().lastShareUrl).toContain("/proposal-share/tok");
    // Opening the client's own link would count as the client opening it;
    // the panel offers the preview instead, which stamps nothing.
    expect(screen.queryByTestId("share-open")).toBeNull();
    const preview = screen.getByTestId("share-preview");
    expect(preview.getAttribute("href")).toBe("/proposal-preview/p1");
    expect(preview.getAttribute("target")).toBe("_blank");
    expect(preview.getAttribute("rel")).toContain("noopener");
    expect(preview.getAttribute("href")).not.toContain("/proposal-share/");
    // Nothing was emailed, so nothing says "sent"; and another link is
    // another proposal, which the panel says before it is pressed.
    expect(screen.getByTestId("share-result").textContent).toContain("Link ready. Not emailed; copy it into your message.");
    expect(screen.getByTestId("share-result").textContent).not.toMatch(/sent/iu);
    expect(screen.getByTestId("share-another-hint").textContent).toBe("Another link starts a new proposal. This one stays in Proposals.");
  });

  function shareRoom(slug: string): void {
    signInStaff();
    useRoomDimensionsStore.setState({ dimensions: { width: 13.1, length: 6.9, height: 5 } });
    useEditorStore.setState({ configId: CONFIG_ID, space: {
      id: "s1", venueId: "v1", name: "Room", slug,
      widthM: "13.10", lengthM: "6.90", heightM: "5.00",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 13.1, y: 0 }, { x: 13.1, y: 6.9 }, { x: 0, y: 6.9 }],
    } });
    mocks.createProposal.mockResolvedValue({ id: "p1", title: "Event plan" });
    mocks.createProposalVersion.mockResolvedValue({});
    mocks.transitionProposal.mockResolvedValue({});
    mocks.createProposalShareToken.mockResolvedValue({ token: "tok", shareUrl: "/proposal-share/tok", tokenPrefix: "tok", proposal: {} });
  }

  async function sentRoomSummary(): Promise<string | null> {
    fireEvent.click(screen.getByTestId("share-create"));
    await waitFor(() => { expect(mocks.createProposalVersion).toHaveBeenCalledTimes(1); });
    const payload = mocks.createProposalVersion.mock.calls[0]?.[1] as { roomSummary?: string | null } | undefined;
    return payload?.roomSummary ?? null;
  }

  // While the venue read is in flight or has failed, the preview withholds the
  // Reception Room's line; the API decides what the version stores.
  it.each([
    ["still being read", () => new Promise<never>(() => undefined)],
    ["unreadable", () => Promise.reject(new Error("offline"))],
  ] as const)("withholds the Reception Room's size while the venue read is %s", async (_state, read) => {
    resetTradesHallVenueReads();
    mocks.getVenue.mockImplementation(read);
    shareRoom("reception-room");
    render(<ShareLensPanel />);
    await act(async () => { await Promise.resolve(); });
    expect(mocks.getVenue).toHaveBeenCalledWith("v1");
    expect(screen.queryByText(/m² *$/u)).toBeNull();
    expect(await sentRoomSummary()).toBeNull();
    resetTradesHallVenueReads();
  });

  // Blake's decision of 5 December 2026: a new proposal gives no size for the Trades Hall Reception Room; another
  // room's version states its size as before. Keyed by the venue's database slug alone, as the API keys it.
  it.each([
    ["the Trades Hall Reception Room", "reception-room", "trades-hall-glasgow", null],
    ["the Trades Hall Saloon", "saloon", "trades-hall-glasgow", "13.1 m × 6.9 m floor · 90 m²"],
    ["another venue's Reception Room", "reception-room", "another-venue", "13.1 m × 6.9 m floor · 90 m²"],
    ["the Reception Room of a venue slugged as the asset namespace", "reception-room", "trades-hall", "13.1 m × 6.9 m floor · 90 m²"],
  ] as const)("sends %s's version with the room size it may state", async (_room, slug, venueSlug, roomSummary) => {
    resetTradesHallVenueReads();
    rememberVenueSlug("v1", venueSlug);
    shareRoom(slug);
    render(<ShareLensPanel />);
    // The venue read settles before the version is built.
    await act(async () => { await Promise.resolve(); });
    if (roomSummary === null) expect(screen.queryByText(/m² *$/u)).toBeNull();
    else expect(screen.getByText(roomSummary)).toBeTruthy();
    expect(await sentRoomSummary()).toBe(roomSummary);
    resetTradesHallVenueReads();
  });

  // A shaped room's line gives the planner's drawn floor's area, not its
  // bounds' (T-773): the record says the other rooms state their drawn floor.
  it.each([
    ["Robert Adam Room", "robert-adam-room", "11.4 m × 12.7 m floor · 110 m²"],
    ["Saloon", "saloon", "13.1 m × 6.9 m floor · 86 m²"],
  ] as const)("states the %s's drawn floor area in its room line", async (name, slug, roomSummary) => {
    resetTradesHallVenueReads();
    rememberVenueSlug("v1", "trades-hall-glasgow");
    shareRoom(slug);
    const geometry = roomGeometries[name];
    if (geometry === undefined) throw new Error(`No drawn walls for ${name}`);
    useRoomDimensionsStore.setState({ dimensions: plannerRoomOf(geometry.wallPolygon, geometry.ceilingHeight, drawnPierRuns(name)) });
    render(<ShareLensPanel />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText(roomSummary)).toBeTruthy();
    expect(await sentRoomSummary()).toBe(roomSummary);
    resetTradesHallVenueReads();
  });

  // web-lib-state-2: the server draws the version's layout from the layout as
  // saved, and its words come from the live layout, so the changes the 3 s
  // autosave is still waiting to send go first, as on every other send path.
  it("saves the layout's waiting changes before the proposal is frozen and sent", async () => {
    signInStaff();
    useEditorStore.setState({ configId: CONFIG_ID, configRevision: 1, isPublicPreview: false, isDirty: true });
    let landSave: ((saved: { objects: []; revision: number }) => void) | undefined;
    const save = vi.spyOn(configurationApi, "authBatchSave").mockImplementation(
      () => new Promise((resolve) => { landSave = resolve; }),
    );
    mocks.createProposal.mockResolvedValue({ id: "p1", title: "Event plan" });
    mocks.createProposalVersion.mockResolvedValue({});
    mocks.transitionProposal.mockResolvedValue({});
    mocks.createProposalShareToken.mockResolvedValue({ token: "tok", shareUrl: "/proposal-share/tok", tokenPrefix: "tok", proposal: {} });

    render(<ShareLensPanel />);
    fireEvent.click(screen.getByTestId("share-create"));

    await waitFor(() => { expect(save).toHaveBeenCalledTimes(1); });
    expect(save).toHaveBeenCalledWith(CONFIG_ID, [], 1);
    expect(mocks.createProposal).not.toHaveBeenCalled();
    await act(async () => { landSave?.({ objects: [], revision: 2 }); await Promise.resolve(); });

    await waitFor(() => { expect(screen.getByTestId("share-url")).toBeTruthy(); });
    expect(mocks.createProposalVersion).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

  it("freezes and sends nothing when the layout's waiting changes cannot be saved", async () => {
    signInStaff();
    useEditorStore.setState({ configId: CONFIG_ID, configRevision: 1, isPublicPreview: false, isDirty: true });
    const save = vi.spyOn(configurationApi, "authBatchSave").mockRejectedValue(new Error("Save refused"));

    render(<ShareLensPanel />);
    fireEvent.click(screen.getByTestId("share-create"));

    await waitFor(() => { expect(screen.getByTestId("share-error").textContent).not.toBe(""); });
    expect(save).toHaveBeenCalledTimes(1);
    expect(mocks.createProposal).not.toHaveBeenCalled();
    expect(mocks.createProposalVersion).not.toHaveBeenCalled();
    expect(mocks.transitionProposal).not.toHaveBeenCalled();
    // The planner shows why the save did not land; the lens names no cause of its own, nor says it did not save: a save
    // whose answer was lost may have.
    expect(screen.getByTestId("share-error").textContent)
      .toBe("No link was made: the layout is not confirmed as saved yet. Once it has saved, try again.");
    expect(screen.queryByTestId("share-url")).toBeNull();
  });

  // What goes to the client is what is on screen (lib/saved-as-drawn), as for the PDF and a visitor's link: a save
  // carries the pieces as they stood when it left, so one that lands is not yet the layout the person sees.
  describe("a layout changed while its save is on its way", () => {
    const chair = CATALOGUE_ITEMS.find((item) => item.category === "chair");
    if (chair === undefined) throw new Error("no chair in the catalogue");
    /** Each save waiting for its answer, oldest first; answering it gives back the pieces it sent, as the API does. */
    let held: (() => void)[] = [];

    /** One more chair on the floor, unsaved, in the plan that is saved and in the scene the lens reads. */
    function placeChair(x: number): void {
      useEditorStore.getState().addObject(chair?.id ?? "", x, 0, 0);
      usePlacementStore.setState({ placedItems: useEditorStore.getState().objects.map(editorToPlacedItem) });
    }
    /** Answers the save that has waited longest, and lets what follows from it run. */
    async function answerSave(): Promise<void> {
      await waitFor(() => { expect(held.length).toBeGreaterThan(0); });
      await act(async () => { held.shift()?.(); await new Promise((done) => { setTimeout(done, 0); }); });
    }

    beforeEach(() => {
      held = [];
      signInStaff();
      useEditorStore.setState({ configId: CONFIG_ID, configRevision: 1, isPublicPreview: false });
      chainAnswers("p1");
      mocks.createProposalShareToken.mockResolvedValue({ token: "tok", shareUrl: "/proposal-share/tok", tokenPrefix: "tok", proposal: {} });
      const text = (value: number): string => value.toFixed(3);
      vi.spyOn(configurationApi, "authBatchSave").mockImplementation((_id, pieces, revision) => new Promise((resolve) => {
        held.push(() => {
          resolve({ revision: revision + 1, objects: pieces.map((piece, index) => ({
            id: piece.id ?? `99999999-0000-4000-8000-${String(index).padStart(12, "0")}`, configurationId: CONFIG_ID,
            assetDefinitionId: piece.assetDefinitionId,
            positionX: text(piece.positionX), positionY: text(piece.positionY), positionZ: text(piece.positionZ),
            rotationX: text(piece.rotationX), rotationY: text(piece.rotationY), rotationZ: text(piece.rotationZ),
            scale: text(piece.scale), sortOrder: piece.sortOrder, metadata: piece.metadata ?? null,
          })) });
        });
      }));
    });

    it("makes nothing until that change has saved too, and tells the client of the layout that did", async () => {
      placeChair(1);
      render(<ShareLensPanel />);
      fireEvent.click(screen.getByTestId("share-create"));
      await waitFor(() => { expect(held).toHaveLength(1); });
      act(() => { placeChair(2); });
      await answerSave();
      // The save that landed holds one chair, and two are on screen: it is saved again first.
      expect(mocks.createProposal).not.toHaveBeenCalled();
      await answerSave();
      await waitFor(() => { expect(screen.getByTestId("share-url")).toBeTruthy(); });
      expect(configurationApi.authBatchSave).toHaveBeenCalledTimes(2);
      expect(mocks.createProposalVersion).toHaveBeenCalledWith("p1", expect.objectContaining({ layoutSummary: "2 chairs" }));
    });

    it("waits for a save another part of the planner asked for first, and never calls that a layout not saved", async () => {
      placeChair(1);
      // The automatic save is on its way, and the aisle check's own save waits behind it, before the press.
      void flushAutoSave();
      await waitFor(() => { expect(held).toHaveLength(1); });
      const other = flushAutoSave();
      render(<ShareLensPanel />);
      fireEvent.click(screen.getByTestId("share-create"));
      act(() => { placeChair(2); });
      await answerSave();
      // The other one took the change, and the press's own save was turned away at once: it waits for that answer.
      await waitFor(() => { expect(configurationApi.authBatchSave).toHaveBeenCalledTimes(2); });
      expect(screen.getByTestId("share-error").textContent).toBe("");
      expect(mocks.createProposal).not.toHaveBeenCalled();
      await answerSave();
      await expect(other).resolves.toBe(true);
      await waitFor(() => { expect(screen.getByTestId("share-url")).toBeTruthy(); });
      expect(configurationApi.authBatchSave).toHaveBeenCalledTimes(2);
      expect(mocks.createProposalVersion).toHaveBeenCalledWith("p1", expect.objectContaining({ layoutSummary: "2 chairs" }));
    });
  });

  it("shows a friendly error and does not break when the API fails", async () => {
    signInStaff();
    useEditorStore.setState({ configId: CONFIG_ID });
    mocks.createProposal.mockRejectedValue(new Error("network"));

    render(<ShareLensPanel />);
    fireEvent.click(screen.getByTestId("share-create"));

    await waitFor(() => { expect(screen.getByTestId("share-error").textContent).not.toBe(""); });
    // It is not known whether the proposal was made: never said as not made.
    expect(screen.getByTestId("share-error").textContent)
      .toBe("No link was made. It is not known whether a proposal was made: check Proposals before making another.");
    expect(screen.queryByTestId("share-url")).toBeNull();
  });

  it("says how many seats the plan is short and offers one tap to add them", () => {
    const round = getCatalogueItemBySlug("round-table-6ft-white");
    if (round === undefined) throw new Error("no 6 ft round");
    useRoomDimensionsStore.setState({ dimensions: { width: 21, length: 10.5, height: 7 } });
    const positions = [-6.435, -2.145, 2.145, 6.435].flatMap((x) => [[x, -2.145], [x, 2.145]] as const);
    usePlacementStore.setState({ placedItems: positions.flatMap(([x, z]) => [...createTableGroup(round.id, x, z, 0, 8)]) });
    useCockpitStore.getState().setPlannedGuestCount(80);
    // The shortfall belongs to the staff lens; a visitor's states only what is placed.
    signInStaff();

    render(<ShareLensPanel />);
    // The Share summary states the shortfall once; the fix itself adds no second statement.
    expect(screen.getByTestId("share-layout-summary").textContent).toContain("16 seats short of 80 guests");
    expect(screen.queryByTestId("share-seat-fix-statement")).toBeNull();
    fireEvent.click(screen.getByTestId("share-seat-fix-action"));
    expect(seatingCountsFromPlacedItems(usePlacementStore.getState().placedItems).chairs).toBe(80);
    expect(screen.getByTestId("share-seat-fix-done").textContent).toBe("Added 16 chairs at 8 tables.");
    expect(screen.queryByTestId("share-seat-fix-statement")).toBeNull();
  });

  it("offers no seat fix when every guest has a seat", () => {
    useCockpitStore.getState().setPlannedGuestCount(120);
    signInStaff();
    render(<ShareLensPanel />);
    expect(screen.queryByTestId("share-seat-fix-action")).toBeNull();
    expect(screen.queryByTestId("share-seat-fix-statement")).toBeNull();
  });
});

// Audit editor-cockpit-2-1 and web-lib-state-6: the link, the event title and
// the message to the client belong to the layout they were made in. Another
// layout opened in the same tab (the Slate's room switch, Open in planner,
// back and forward) must not offer one client's link, or carry one client's
// title and message into the next client's proposal.
describe("share state belongs to the layout it was made in", () => {
  const OTHER_ID = "22222222-2222-4222-8222-222222222222";

  it("leaves nothing of one layout's link, title or message on the next layout opened in the tab", () => {
    signInStaff();
    useEditorStore.setState({ configId: CONFIG_ID });
    render(<ShareLensPanel />);
    act(() => {
      useShareStore.getState().setEventTitle("Duncan wedding");
      useShareStore.getState().setClientMessage("Dear Mrs Duncan, here is your plan.");
      useShareStore.getState().setLastShareUrl("https://venue.test/proposal-share/a", "p-a");
    });
    expect(screen.getByTestId<HTMLInputElement>("share-url").value).toBe("https://venue.test/proposal-share/a");

    act(() => { useEditorStore.setState({ configId: OTHER_ID }); });
    expect(screen.queryByTestId("share-url")).toBeNull();
    expect(screen.queryByTestId("share-preview")).toBeNull();
    expect(screen.getByTestId<HTMLInputElement>("share-title").value).toBe("");
    expect(screen.getByTestId<HTMLTextAreaElement>("share-message").value).toBe("");
    expect(screen.getByTestId("share-create").textContent).toBe("Create client share link");
  });

  it("keeps the link, title and message while the same layout stays open and its other state changes", () => {
    signInStaff();
    useEditorStore.setState({ configId: CONFIG_ID, configRevision: 1, isPublicPreview: false });
    render(<ShareLensPanel />);
    act(() => {
      useShareStore.getState().setEventTitle("Duncan wedding");
      useShareStore.getState().setClientMessage("Dear Mrs Duncan, here is your plan.");
      useShareStore.getState().setLastShareUrl("https://venue.test/proposal-share/a", "p-a");
    });

    // An edit, an autosave landing and a save under way: the layout is the same one.
    const changes: readonly (readonly [string, () => void])[] = [
      ["unsaved", () => { useEditorStore.setState({ isDirty: true }); }],
      ["a new revision", () => { useEditorStore.setState({ configRevision: 2 }); }],
      ["a piece placed", () => { useEditorStore.getState().addObject("test-chair", 0, 0, 0); }],
      ["saving", () => { useEditorStore.setState({ isSaving: true }); }],
    ];
    for (const [change, apply] of changes) {
      act(apply);
      expect(screen.getByTestId<HTMLInputElement>("share-title").value, change).toBe("Duncan wedding");
      expect(screen.getByTestId<HTMLTextAreaElement>("share-message").value, change).toBe("Dear Mrs Duncan, here is your plan.");
      expect(screen.queryByTestId<HTMLInputElement>("share-url")?.value, change).toBe("https://venue.test/proposal-share/a");
    }
    expect(useEditorStore.getState()).toMatchObject({ configId: CONFIG_ID, configRevision: 2, isDirty: true, isSaving: true });
    expect(useEditorStore.getState().objects).toHaveLength(1);
  });

  it("never shows a link that lands after another layout has opened", async () => {
    signInStaff();
    useEditorStore.setState({ configId: CONFIG_ID });
    chainAnswers("p-a");
    let landToken: ((token: unknown) => void) | undefined;
    mocks.createProposalShareToken.mockImplementation(() => new Promise((resolve) => { landToken = resolve; }));

    render(<ShareLensPanel />);
    fireEvent.click(screen.getByTestId("share-create"));
    await waitFor(() => { expect(mocks.createProposalShareToken).toHaveBeenCalledWith("p-a"); });
    expect(screen.getByTestId("share-create").textContent).toContain("Creating link");

    act(() => { useEditorStore.setState({ configId: OTHER_ID }); });
    // The other layout's lens is its own: nothing of the first one's request is under way there.
    expect(screen.getByTestId("share-create").textContent).toBe("Create client share link");

    await act(async () => {
      landToken?.({ token: "tok-a", shareUrl: "/proposal-share/tok-a", tokenPrefix: "tok", proposal: {} });
      await Promise.resolve();
    });
    expect(screen.queryByTestId("share-url")).toBeNull();
    expect(useShareStore.getState().lastShareUrl).toBeNull();
    expect(useShareStore.getState().lastShareProposalId).toBeNull();
  });

  it("offers a link that lands once the layout it was made in is open again", async () => {
    signInStaff();
    useEditorStore.setState({ configId: CONFIG_ID });
    chainAnswers("p-a");
    let landToken: ((token: unknown) => void) | undefined;
    mocks.createProposalShareToken.mockImplementation(() => new Promise((resolve) => { landToken = resolve; }));

    render(<ShareLensPanel />);
    fireEvent.click(screen.getByTestId("share-create"));
    await waitFor(() => { expect(mocks.createProposalShareToken).toHaveBeenCalledWith("p-a"); });
    act(() => { useEditorStore.setState({ configId: OTHER_ID }); });
    act(() => { useEditorStore.setState({ configId: CONFIG_ID }); });

    await act(async () => {
      landToken?.({ token: "tok-a", shareUrl: "/proposal-share/tok-a", tokenPrefix: "tok", proposal: {} });
      await Promise.resolve();
    });
    // It is this layout's own proposal, offered where it was made.
    expect(screen.getByTestId<HTMLInputElement>("share-url").value).toContain("/proposal-share/tok-a");
    expect(useShareStore.getState().lastShareProposalId).toBe("p-a");
  });

  it("shows the next layout no error from the last one's request", async () => {
    signInStaff();
    useEditorStore.setState({ configId: CONFIG_ID });
    chainAnswers("p-a");
    let refuseToken: ((reason: Error) => void) | undefined;
    mocks.createProposalShareToken.mockImplementation(() => new Promise((_resolve, reject) => { refuseToken = reject; }));

    render(<ShareLensPanel />);
    fireEvent.click(screen.getByTestId("share-create"));
    await waitFor(() => { expect(mocks.createProposalShareToken).toHaveBeenCalledWith("p-a"); });
    act(() => { useEditorStore.setState({ configId: OTHER_ID }); });

    await act(async () => {
      refuseToken?.(new Error("network"));
      await Promise.resolve();
    });
    // The lens's region for news is there, and says nothing.
    expect(screen.getByTestId("share-error").textContent).toBe("");
  });
});
