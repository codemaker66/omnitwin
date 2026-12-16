import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { TRADES_HALL_ROOMS, type RuntimePackage } from "@omnitwin/types";
import type { Space } from "../../api/spaces.js";

vi.mock("../../api/runtime-packages.js", () => ({ getLatestRuntimePackage: vi.fn() }));
// The modelled Grand Hall's venue read, answered here: Trades Hall unless a case says otherwise.
const venue = vi.hoisted(() => ({ tradesHall: true as boolean | null }));
vi.mock("../use-trades-hall-venue.js", () => ({ useTradesHallVenue: (venueId: string | null) => (venueId === null ? null : venue.tradesHall) }));

const runtimeApi = vi.mocked(await import("../../api/runtime-packages.js"));
const { plannerCaptureRoom, usePlannerCaptureRoom, useRoomRuntimeSplat } = await import("../use-room-runtime-splat.js");
const { useEditorStore } = await import("../../stores/editor-store.js");
const { useCockpitStore } = await import("../../stores/cockpit-store.js");
const { useAuthStore } = await import("../../stores/auth-store.js");

/** A space with this slug. The Grand Hall's is the recorded hall, as production stores it: its capture is the recorded hall's alone (T-773 R3). */
function spaceWith(slug: string): Space {
  if (slug === "grand-hall") {
    return {
      id: "s1", venueId: "v1", name: "Grand Hall", slug,
      widthM: "21.14", lengthM: "10.59", heightM: "6.70",
      floorPlanOutline: [...TRADES_HALL_ROOMS[0].floorPlanOutline],
    };
  }
  return {
    id: "s1", venueId: "v1", name: "Room", slug,
    widthM: "10", lengthM: "10", heightM: "5",
    floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
  };
}

const RECEPTION_ASSET_VERSION_ID = "10000000-0000-4000-8000-000000000002";
const RECEPTION_SPLAT_URL = "https://assets.example/reception-room/lcc2-result-spz/data/3dgs/0_0.spz";

function receptionRoomPackage(): RuntimePackage {
  return {
    id: "rp-reception",
    venueSlug: "trades-hall",
    roomSlug: "reception-room",
    primaryVisualAssetVersionId: RECEPTION_ASSET_VERSION_ID,
    semanticMeshAssetVersionId: null,
    collisionAssetVersionId: null,
    pointCloudAssetVersionId: null,
    manifestJson: {
      schemaVersion: "venviewer.runtime-package.v1",
      venueSlug: "trades-hall",
      roomSlug: "reception-room",
      packageType: "room-runtime",
      assets: {
        primaryVisualAssetVersionId: RECEPTION_ASSET_VERSION_ID,
        semanticMeshAssetVersionId: null,
        collisionAssetVersionId: null,
        pointCloudAssetVersionId: null,
      },
    },
    evidenceStatus: "unverified",
    runtimeStatus: "internal_ready",
    createdAt: "2026-06-06T10:00:00.000Z",
    updatedAt: "2026-06-06T10:00:00.000Z",
    primaryVisualAssetUrl: RECEPTION_SPLAT_URL,
    visualAssetUrls: [RECEPTION_SPLAT_URL],
    primaryVisualAssetVersion: {
      id: RECEPTION_ASSET_VERSION_ID,
      venueSlug: "trades-hall",
      roomSlug: "reception-room",
      captureSessionId: null,
      assetKind: "splat",
      sourceType: "xgrids",
      r2Key: "venues/trades-hall/rooms/reception-room/xgrids/0_0.spz",
      fileName: "0_0.spz",
      fileExt: ".spz",
      externalUrl: null,
      mimeType: "application/octet-stream",
      sha256: "a".repeat(64),
      sizeBytes: 2048,
      evidenceStatus: "unverified",
      runtimeStatus: "usable",
      notes: null,
      createdAt: "2026-06-06T10:00:00.000Z",
      updatedAt: "2026-06-06T10:00:00.000Z",
    },
  };
}

beforeEach(() => { vi.stubEnv("DEV", true); venue.tradesHall = true; useEditorStore.setState({ space: null }); useCockpitStore.getState().reset();
  useAuthStore.getState().setUser({ id: "platform-admin", name: "Platform admin", email: "admin@example.test", role: "admin", platformRole: "admin", venueId: null }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllEnvs(); useAuthStore.getState().logout(); });

describe("useRoomRuntimeSplat", () => {
  it.each(["guest", "venue-admin", "platform-admin"])("keeps production captures unavailable for %s", (account) => {
    vi.stubEnv("DEV", false);
    if (account === "guest") useAuthStore.getState().logout();
    if (account === "venue-admin") {
      useAuthStore.getState().setUser({ id: "venue-admin", name: "Venue admin", email: "venue@example.test", role: "admin", platformRole: "none", venueId: "v1" });
    }
    runtimeApi.getLatestRuntimePackage.mockResolvedValue(receptionRoomPackage());
    useEditorStore.setState({ space: spaceWith("reception-room") });
    useCockpitStore.setState({ layerMode: "splat", walkMode: true, runtimeAssetStatus: "Runtime asset loaded, human reviewed." });

    const { result } = renderHook(() => useRoomRuntimeSplat());

    expect(result.current).toMatchObject({ source: "none", status: "none", hasAsset: false, splatUrls: [], environmentUrls: [], roomSlug: "reception-room" });
    expect(runtimeApi.getLatestRuntimePackage).not.toHaveBeenCalled();
    expect(useCockpitStore.getState().runtimeAssetStatus).toBe("Gaussian splats · Work in progress");
  });

  it("withdraws a retained registry package immediately when splats become unavailable", async () => {
    runtimeApi.getLatestRuntimePackage.mockResolvedValue(receptionRoomPackage());
    useEditorStore.setState({ space: spaceWith("reception-room") });
    const { result, rerender } = renderHook(() => useRoomRuntimeSplat());
    await waitFor(() => { expect(result.current.source).toBe("package"); });

    vi.stubEnv("DEV", false);
    rerender();

    expect(result.current).toMatchObject({ source: "none", status: "none", hasAsset: false, splatUrls: [], environmentUrls: [] });
    expect(runtimeApi.getLatestRuntimePackage).toHaveBeenCalledTimes(1);
    expect(useCockpitStore.getState().runtimeAssetStatus).toBe("Gaussian splats · Work in progress");
  });

  it.each(["client", "planner", "staff", "hallkeeper", "admin"])("keeps staged capture without privileged discovery for venue role %s", (role) => {
    useAuthStore.getState().setUser({ id: "venue-account", role, platformRole: "none", name: "Venue account", email: "venue@example.test", venueId: "v1" });
    useEditorStore.setState({ space: spaceWith("grand-hall") });
    const { result } = renderHook(() => useRoomRuntimeSplat());
    expect(result.current.source).toBe("staged");
    expect(result.current.hasAsset).toBe(true);
    expect(result.current.status).toBe("none");
    expect(result.current.environmentUrls).toEqual(["/splats/trades-hall/grand-hall/env.sog"]);
    expect(result.current.splatUrls).toContain(result.current.environmentUrls[0]);
    expect(runtimeApi.getLatestRuntimePackage).not.toHaveBeenCalled();
  });
  it("removes staged environment roles when a registered env.sog package resolves", async () => {
    const url = "https://assets.example/reception-room/env.sog";
    const base = receptionRoomPackage();
    if (base.primaryVisualAssetVersion === null) throw new Error("Missing fixture asset version");
    runtimeApi.getLatestRuntimePackage.mockResolvedValue({
      ...base,
      primaryVisualAssetUrl: url,
      visualAssetUrls: [url],
      primaryVisualAssetVersion: { ...base.primaryVisualAssetVersion, fileName: "env.sog", fileExt: ".sog" },
    });
    useEditorStore.setState({ space: spaceWith("reception-room") });
    const { result } = renderHook(() => useRoomRuntimeSplat());
    expect(result.current.source).toBe("staged");
    expect(result.current.environmentUrls.length).toBeGreaterThan(0);
    await waitFor(() => { expect(result.current.status).toBe("loaded"); });
    expect(result.current.source).toBe("package");
    expect(result.current.splatUrls).toEqual([url]);
    expect(result.current.environmentUrls).toEqual([]);
  });

  it("stays 'none' with no space and never fetches", () => {
    const { result } = renderHook(() => useRoomRuntimeSplat());
    expect(result.current.status).toBe("none");
    expect(result.current.hasAsset).toBe(false);
    expect(result.current.environmentUrls).toEqual([]);
    expect(runtimeApi.getLatestRuntimePackage).not.toHaveBeenCalled();
  });

  it("mounts the room's staged capture when no package is registered", async () => {
    // The Stage programme's S1 contract: with no registry row, the planner
    // plans inside the staged capture rather than on clay — under its honest
    // label, never presented as reviewed.
    runtimeApi.getLatestRuntimePackage.mockResolvedValue(null);
    useEditorStore.setState({ space: spaceWith("grand-hall") });
    const { result } = renderHook(() => useRoomRuntimeSplat());
    await waitFor(() => { expect(result.current.status).toBe("none"); });
    expect(runtimeApi.getLatestRuntimePackage).toHaveBeenCalledWith({ venue: "trades-hall", room: "grand-hall" });
    expect(result.current.hasAsset).toBe(true);
    expect(result.current.splatUrls.length).toBeGreaterThan(0);
    expect(result.current.splatUrls[0]).toContain("/splats/trades-hall/grand-hall/");
    expect(result.current.environmentUrls).toEqual(["/splats/trades-hall/grand-hall/env.sog"]);
    expect(result.current.splatUrls).toContain(result.current.environmentUrls[0]);
    // The staged transform is the derived room-local one, never a fudge.
    expect(result.current.transform.scale).toBe(1);
    expect(result.current.transform.rotation[0]).toBeCloseTo(-Math.PI / 2);
  });

  it("keeps the same transform object across re-renders of the same room and source", async () => {
    // The planner re-renders on every chunk arrival; the splat layer and the
    // stage floor both receive this transform and must not see a new one each
    // time (T-639).
    runtimeApi.getLatestRuntimePackage.mockResolvedValue(null);
    useEditorStore.setState({ space: spaceWith("grand-hall") });
    const { result, rerender } = renderHook(() => useRoomRuntimeSplat());
    await waitFor(() => { expect(result.current.status).toBe("none"); });
    const first = result.current.transform;
    rerender();
    expect(result.current.transform).toBe(first);
  });

  it("still mounts the staged capture when the registry request fails", async () => {
    // A registry outage must not blank the room: the staged tiles are static
    // and keep working while the API is down.
    runtimeApi.getLatestRuntimePackage.mockRejectedValue(new Error("boom"));
    useEditorStore.setState({ space: spaceWith("reception-room") });
    const { result } = renderHook(() => useRoomRuntimeSplat());
    await waitFor(() => { expect(result.current.status).toBe("none"); });
    expect(result.current.hasAsset).toBe(true);
    expect(result.current.splatUrls[0]).toContain("/splats/trades-hall/reception-room/");
  });

  it("ignores spaces that are not known Trades Hall runtime rooms", () => {
    useEditorStore.setState({ space: spaceWith("some-other-room") });
    const { result } = renderHook(() => useRoomRuntimeSplat());
    expect(result.current.status).toBe("none");
    expect(runtimeApi.getLatestRuntimePackage).not.toHaveBeenCalled();
  });

  it("publishes the staged label — never a reviewed claim — when staged tiles mount", async () => {
    runtimeApi.getLatestRuntimePackage.mockResolvedValue(null);
    // Seed a stale loaded label so the assertion proves the hook overwrote it.
    useCockpitStore.getState().setRuntimeAssetStatus("Runtime asset loaded, human reviewed.");
    useEditorStore.setState({ space: spaceWith("reception-room") });
    const { result } = renderHook(() => useRoomRuntimeSplat());
    await waitFor(() => { expect(result.current.status).toBe("none"); });
    const label = useCockpitStore.getState().runtimeAssetStatus;
    expect(label).toBe(
      "Captured layer staged from source — not yet registered or alignment-reviewed",
    );
    expect(label).not.toMatch(/reviewed geometry|human reviewed|photoreal|survey/iu);
  });

  it("keeps the atelier fallback for a space with no capture at all", () => {
    useEditorStore.setState({ space: spaceWith("some-other-room") });
    renderHook(() => useRoomRuntimeSplat());
    expect(useCockpitStore.getState().runtimeAssetStatus).toBe(
      "Captured visual layer not yet available — planning on reviewed geometry",
    );
  });

  it("publishes the package evidence label and splat URLs when a package resolves", async () => {
    runtimeApi.getLatestRuntimePackage.mockResolvedValue(receptionRoomPackage());
    useEditorStore.setState({ space: spaceWith("reception-room") });
    const { result } = renderHook(() => useRoomRuntimeSplat());
    await waitFor(() => { expect(result.current.status).toBe("loaded"); });
    expect(result.current.hasAsset).toBe(true);
    expect(result.current.splatUrls).toEqual([RECEPTION_SPLAT_URL]);
    expect(useCockpitStore.getState().runtimeAssetStatus).toBe(
      "Runtime asset loaded, not yet verified/signed.",
    );
  });

  it("removes a privileged registry result immediately when the account loses platform access", async () => {
    runtimeApi.getLatestRuntimePackage.mockResolvedValue(receptionRoomPackage());
    useEditorStore.setState({ space: spaceWith("reception-room") });
    const { result } = renderHook(() => useRoomRuntimeSplat());
    await waitFor(() => { expect(result.current.source).toBe("package"); });
    act(() => { useAuthStore.getState().setUser({ id: "platform-admin", role: "planner", platformRole: "none", name: "Customer", email: "customer@example.test", venueId: null }); });
    expect(result.current.source).toBe("staged");
    expect(result.current.splatUrls).not.toContain(RECEPTION_SPLAT_URL);
    expect(result.current.status).toBe("none");
    expect(result.current.environmentUrls.length).toBeGreaterThan(0);
    for (const environmentUrl of result.current.environmentUrls) {
      expect(result.current.splatUrls).toContain(environmentUrl);
    }
    expect(runtimeApi.getLatestRuntimePackage).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// The release lead's ruling A on #544 (T-773 R3): the Grand Hall's capture, its
// floor skin and its arrival are aligned to the recorded hall, so they are a
// space's only while it is the recorded hall (isRecordedGrandHall, through
// useModelledGrandHall). Any other row with the hall's slug, or named "Grand
// Hall", gets no capture, as it gets no model: it is drawn and judged as stored.
// ---------------------------------------------------------------------------

describe("the Grand Hall's capture is the recorded hall's alone", () => {
  const recorded = spaceWith("grand-hall");
  const OTHER_ROWS: readonly (readonly [string, Space, boolean | null])[] = [
    ["an edited row, one corner moved 1 cm", { ...recorded, floorPlanOutline: recorded.floorPlanOutline.map((point, i) => (i === 0 ? { x: point.x + 0.01, y: point.y } : point)) }, true],
    ["another venue's hall from the corner, while its venue read is still out", {
      ...recorded, id: "s-elsewhere", venueId: "v-elsewhere", widthM: "21.00", lengthM: "10.50",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }],
    }, null],
    ["the recorded row once the venue read says another venue", recorded, false],
    ["a room with the hall's slug and another name", { ...recorded, name: "Great Hall" }, true],
  ];

  it("takes a room's capture by its slug, and the Grand Hall's only for the recorded hall", () => {
    expect(plannerCaptureRoom("grand-hall", true)).toBe("grand-hall");
    expect(plannerCaptureRoom("grand-hall", false)).toBeNull();
    expect(plannerCaptureRoom("reception-room", false)).toBe("reception-room");
    expect(plannerCaptureRoom("some-other-room", true)).toBeNull();
    expect(plannerCaptureRoom(null, true)).toBeNull();
  });

  it.each([true, null])("mounts the hall's staged capture for the recorded row while the venue read is %s", async (read) => {
    venue.tradesHall = read;
    runtimeApi.getLatestRuntimePackage.mockResolvedValue(null);
    useEditorStore.setState({ space: recorded });
    expect(renderHook(() => usePlannerCaptureRoom()).result.current).toBe("grand-hall");
    const { result } = renderHook(() => useRoomRuntimeSplat());
    await waitFor(() => { expect(result.current.status).toBe("none"); });
    expect(result.current).toMatchObject({ roomSlug: "grand-hall", source: "staged", hasAsset: true });
  });

  it.each(OTHER_ROWS)("mounts no capture for %s, and asks the registry for none", (_what, space, read) => {
    venue.tradesHall = read;
    useEditorStore.setState({ space });
    expect(renderHook(() => usePlannerCaptureRoom()).result.current).toBeNull();
    const { result } = renderHook(() => useRoomRuntimeSplat());
    expect(result.current).toMatchObject({ roomSlug: null, source: "none", hasAsset: false, splatUrls: [], status: "none" });
    expect(runtimeApi.getLatestRuntimePackage).not.toHaveBeenCalled();
  });
});
