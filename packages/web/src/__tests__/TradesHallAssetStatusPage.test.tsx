import { readFileSync } from "node:fs";
import { Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { RoomAssetStatus } from "@omnitwin/types";

const { getAdminAssetRoomsMock } = vi.hoisted(() => ({
  getAdminAssetRoomsMock: vi.fn(),
}));

vi.mock("../api/asset-status.js", () => ({
  getAdminAssetRooms: getAdminAssetRoomsMock,
}));

import { E2E_SPLAT_REFUSAL_KEY } from "../lib/splat-access.js";
import { TradesHallAssetStatusPage } from "../pages/TradesHallAssetStatusPage.js";

// These pages now wear the app shell (DashboardLayout), which renders a Clerk
// sign-out and fetches the venue name for its topbar. In production every one
// of these routes is withClerk()-wrapped so both are real; here they are
// stubbed so each spec keeps testing its PAGE, not the chrome around it.
vi.mock("@clerk/react", () => ({
  useClerk: () => ({ signOut: vi.fn() }),
}));

vi.mock("../api/spaces.js", () => ({
  getVenue: vi.fn().mockResolvedValue({ id: "venue-1", name: "Trades Hall" }),
}));

vi.mock("../components/dashboard/NotificationCenter.js", () => ({
  NotificationCenter: () => null,
}));
// The shell reads the unread count for the nav chip; this suite does not
// exercise notifications, so the edge is stubbed like the rest of them.
vi.mock("../api/notifications.js", () => ({
  listNotifications: () => Promise.resolve([]),
  getUnreadNotificationCount: () => Promise.resolve(0),
}));


const FORBIDDEN_PUBLIC_CLAIMS = [
  "fire approved",
  "certified safe",
  "legally compliant",
  "survey-grade",
  "approved for occupancy",
  "guaranteed accessible",
  "black label",
  "production ready",
  "photoreal digital twin",
] as const;

beforeEach(() => {
  getAdminAssetRoomsMock.mockResolvedValue([
    roomStatus({
      roomSlug: "lady-convenors-room",
      displayName: "Lady Convenor's Room",
      roomGroup: "support-room",
      defaultStatus: "needs_registration",
      captureStatus: "splat_exists_outside_repo_needs_registration",
      currentState: "splat_done_outside_repo",
      splatStatus: "splat exists outside repo / needs registration",
      safeCopy: "splat exists outside repo / needs registration",
      nextAction: "Register external splat asset and runtime package",
      reviewedTransformSafeCopy: "runtime package required before transform review",
    }),
    roomStatus({
      roomSlug: "grand-hall",
      displayName: "Grand Hall",
      roomGroup: "principal-room",
      defaultStatus: "needs_processing",
      captureStatus: "captured_needs_processing",
      currentState: "captured_needs_processing",
      splatStatus: "captured / needs processing",
      safeCopy: "captured / needs processing",
      nextAction: "Process captured room into a runtime splat",
      runtimePackageExists: true,
      reviewedTransformStatus: "registered",
      reviewedTransformArtifactCount: 1,
      latestTransformArtifactId: "grand-hall-transform-v0",
      reviewedTransformSafeCopy: "reviewed runtime transform artifact registered",
      reviewedQaStatus: "blocked_internal_only",
      latestQaRecordId: "grand-hall-runtime-qa-2026-06-16",
      qaSignedTransformArtifactId: "grand-hall-transform-v0",
      qaSignedTransformLinked: true,
      reviewedQaSafeCopy: "runtime QA recorded; public exposure blocked",
      captureControlStatus: "linked_to_transform",
      captureControlSourceCount: 1,
      latestCaptureControlSourceRecordId: "10000000-0000-4000-8000-000000000021",
      latestCaptureControlSourceId: "grand-hall-control-network-v0",
      latestCaptureControlSourceClass: "manual_landmarks",
      latestCaptureControlPoseAuthorityLevel: "manual_landmark_control",
      latestCaptureControlAlignmentMethods: ["landmark_solve"],
      latestCaptureControlStalenessTriggers: ["landmark_set_changed", "runtime_package_changed"],
      latestCaptureControlActiveStalenessTriggers: [],
      captureControlFreshnessStatus: "current_for_runtime_package",
      latestCaptureControlQaStatus: "requires_human_review",
      captureControlLinkedTransformArtifactId: "grand-hall-transform-v0",
      captureControlTransformLinked: true,
      captureControlAuthoritySafeCopy: "manual landmark control source recorded; reviewer confirmation required",
      captureControlStalenessSafeCopy: "capture-control source has 2 staleness triggers recorded",
      captureControlSafeCopy: "capture-control source linked to latest transform artifact",
    }),
    roomStatus({
      roomSlug: "reception-room",
      displayName: "Reception Room",
      roomGroup: "support-room",
      defaultStatus: "needs_registration",
      captureStatus: "processed_needs_registration",
      currentState: "processed_output_found",
      splatStatus: "registered splat asset",
      safeCopy: "runtime asset loaded, human review required",
      nextAction: "Open the internal runtime view",
      runtimePackageExists: true,
      captureControlStatus: "source_registered",
      captureControlSourceCount: 1,
      latestCaptureControlSourceRecordId: "10000000-0000-4000-8000-000000000022",
      latestCaptureControlSourceId: "reception-room-approximate-view-transform-v0",
      latestCaptureControlSourceClass: "artist_blender_alignment_refs",
      latestCaptureControlPoseAuthorityLevel: "visual_alignment_only",
      latestCaptureControlAlignmentMethods: ["visual_alignment"],
      latestCaptureControlStalenessTriggers: ["runtime_package_changed", "scene_authority_map_changed"],
      latestCaptureControlActiveStalenessTriggers: ["runtime_package_changed"],
      captureControlFreshnessStatus: "stale_for_runtime_package",
      latestCaptureControlQaStatus: "requires_human_review",
      captureControlAuthoritySafeCopy: "visual-only alignment source recorded; not measurement control",
      captureControlStalenessSafeCopy: "capture-control source has 2 staleness triggers recorded",
      captureControlSafeCopy: "capture-control source registered; stale evidence review required",
      runtimeControlEvidenceChainStatus: "blocked_missing_coordinate_pair_intake",
      runtimeControlEvidenceChainRef: "docs/operations/reception-room-runtime-control-evidence-chain-status-2026-06-16.json",
      runtimeControlRequiredCoordinatePairCount: 4,
      runtimeControlReviewedCoordinatePairCount: 0,
      runtimeControlEvidenceChainSafeCopy: "runtime-control chain blocked because reviewed coordinate-pair intake is missing",
      runtimeControlEvidenceChainNextAction: "Collect the four reviewed ARF to CVF landmark measurements",
    }),
  ]);
});

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(E2E_SPLAT_REFUSAL_KEY);
  getAdminAssetRoomsMock.mockReset();
});

function roomStatus(overrides: Partial<RoomAssetStatus>): RoomAssetStatus {
  return {
    venueSlug: "trades-hall",
    roomSlug: "north-gallery",
    displayName: "North Gallery",
    roomGroup: "gallery",
    defaultStatus: "needs_registration",
    captureStatus: "splat_exists_outside_repo_needs_registration",
    registryRuntimeStatus: "not_registered",
    publicShowcaseEnabled: false,
    internalVisualEnabled: true,
    primaryCaptureSource: "xgrids",
    currentState: "splat_done_outside_repo",
    splatStatus: "splat exists outside repo / needs registration",
    splatExists: false,
    runtimePackageStatus: "no runtime package registered",
    runtimePackageExists: false,
    reviewedTransformStatus: "missing",
    reviewedTransformArtifactCount: 0,
    latestTransformArtifactId: null,
    reviewedTransformSafeCopy: "no reviewed runtime transform registered",
    reviewedQaStatus: "missing",
    latestQaRecordId: null,
    qaSignedTransformArtifactId: null,
    qaSignedTransformLinked: false,
    reviewedQaSafeCopy: "no runtime QA record registered",
    captureControlStatus: "missing",
    captureControlSourceCount: 0,
    latestCaptureControlSourceRecordId: null,
    latestCaptureControlSourceId: null,
    latestCaptureControlSourceClass: null,
    latestCaptureControlPoseAuthorityLevel: null,
    latestCaptureControlAlignmentMethods: [],
    latestCaptureControlStalenessTriggers: [],
    latestCaptureControlActiveStalenessTriggers: [],
    captureControlFreshnessStatus: "missing",
    latestCaptureControlQaStatus: null,
    captureControlLinkedTransformArtifactId: null,
    captureControlTransformLinked: false,
    captureControlAuthoritySafeCopy: "no capture-control authority recorded",
    captureControlStalenessSafeCopy: "no capture-control staleness policy recorded",
    captureControlSafeCopy: "no capture-control source registered",
    runtimeControlEvidenceChainStatus: "not_recorded",
    runtimeControlEvidenceChainRef: null,
    runtimeControlRequiredCoordinatePairCount: null,
    runtimeControlReviewedCoordinatePairCount: null,
    runtimeControlEvidenceChainSafeCopy: "runtime-control evidence chain not recorded for this room",
    runtimeControlEvidenceChainNextAction: "Create runtime-control source evidence before signed-transform review",
    evidenceStatus: null,
    runtimeStatus: null,
    nextAction: "Register external splat asset and runtime package",
    safeCopy: "splat exists outside repo / needs registration",
    ...overrides,
  };
}

function mount(): void {
  render(
    <MemoryRouter>
      <TradesHallAssetStatusPage />
    </MemoryRouter>,
  );
}

/** One room's own part of the page, found by the room's name. */
async function roomNamed(name: string): Promise<HTMLElement> {
  const room = (await screen.findByRole("heading", { level: 2, name })).closest("article");
  if (room === null) throw new Error(`${name} has no article of its own`);
  return room;
}

/** An answer that comes when the test says so. */
interface HeldAnswer {
  readonly arrive: (rooms: readonly RoomAssetStatus[]) => Promise<void>;
  readonly fail: () => Promise<void>;
}

/** Holds the next answer open, as a slow connection does. */
function holdNextAnswer(): HeldAnswer {
  let resolve: (rooms: readonly RoomAssetStatus[]) => void = () => undefined;
  let reject: (reason: Error) => void = () => undefined;
  getAdminAssetRoomsMock.mockReturnValueOnce(new Promise<readonly RoomAssetStatus[]>((onAnswer, onFailure) => {
    resolve = onAnswer;
    reject = onFailure;
  }));
  return {
    arrive: (rooms) => act(async () => { resolve(rooms); await Promise.resolve(); }),
    fail: () => act(async () => { reject(new Error("registry still unavailable")); await Promise.resolve(); }),
  };
}

/** Presses "Retry asset registry" with the keyboard on it, as the Enter key does. */
async function retryFromTheKeyboard(): Promise<void> {
  const button = await screen.findByRole("button", { name: "Retry asset registry" });
  button.focus();
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
}

/** The page, with "Retry asset registry" pressed as soon as it is drawn: the effects of that drawing are still to come. */
function mountAndPressRetryAsDrawn(): void {
  let pressed = false;
  render(
    <MemoryRouter>
      <Profiler id="page" onRender={() => {
        const button = pressed ? null : screen.queryByRole("button", { name: "Retry asset registry" });
        if (button === null) return;
        pressed = true;
        button.focus();
        button.click();
      }}>
        <TradesHallAssetStatusPage />
      </Profiler>
    </MemoryRouter>,
  );
}

/** The keyboard is on this element, which a browser lets take it only with a tabindex: the test environment gives it to anything. */
function expectKeyboardOn(element: HTMLElement): void {
  expect(document.activeElement).toBe(element);
  expect(element.getAttribute("tabindex")).toBe("-1");
}

const pageHeading = (): HTMLElement => screen.getByRole("heading", { level: 1, name: "Trades Hall runtime rooms" });
const roomList = (): HTMLElement => screen.getByRole("region", { name: "Trades Hall room asset statuses" });
const noRecords = (): HTMLElement => screen.getByText("No room status records returned for Trades Hall.");

/** Dresses the page in its own stylesheet and the house's, and gives back the way to take them off. */
function wearStyles(): () => void {
  const sheets = ["src/styles/house-tokens.css", "src/pages/TradesHallAssetStatusPage.css"].map((path) => {
    const sheet = document.createElement("style");
    sheet.textContent = readFileSync(path, "utf8");
    document.head.append(sheet);
    return sheet;
  });
  return () => { for (const sheet of sheets) sheet.remove(); };
}

function ringRound(element: HTMLElement): Readonly<Record<string, string>> {
  const { outlineColor, outlineOffset, outlineStyle, outlineWidth } = getComputedStyle(element);
  return { outlineColor, outlineOffset, outlineStyle, outlineWidth };
}

/** The house ring, whatever house-tokens.css declares it to be, is drawn round this element. */
function expectHouseRing(element: HTMLElement): void {
  expect(document.activeElement).toBe(element);
  const rule = document.createElement("style");
  rule.textContent = ".house-ring-sample { outline: var(--vv-focus-ring); outline-offset: var(--vv-focus-ring-offset); }";
  const sample = document.createElement("div");
  sample.className = "house-ring-sample";
  document.head.append(rule);
  document.body.append(sample);
  const house = ringRound(sample);
  sample.remove();
  rule.remove();
  expect(house["outlineStyle"]).toBe("solid");
  expect(ringRound(element)).toEqual(house);
}

/** The browser counts a heading under the staff header as seen, and brings it out only for this margin. */
function expectClearOfTheHeader(element: HTMLElement): void {
  expect(Number.parseFloat(getComputedStyle(element).getPropertyValue("scroll-margin-top"))).toBeGreaterThan(166);
}

describe("TradesHallAssetStatusPage", () => {
  it("renders room registry status from the admin asset API", async () => {
    mount();

    expect(screen.getByText(/Loading room runtime status/i)).toBeTruthy();
    await waitFor(() => {
      expect(getAdminAssetRoomsMock).toHaveBeenCalledWith("trades-hall");
      expect(screen.getByText("Lady Convenor's Room")).toBeTruthy();
    });

    expect(screen.getByText("Grand Hall")).toBeTruthy();
    expect(screen.getAllByText("splat exists outside repo / needs registration").length).toBeGreaterThan(0);
    expect(screen.getAllByText("captured / needs processing").length).toBeGreaterThan(0);
    expect(screen.getByText("runtime package required before transform review")).toBeTruthy();
    expect(screen.getByText("reviewed runtime transform artifact registered")).toBeTruthy();
    expect(screen.getByText("grand-hall-transform-v0")).toBeTruthy();
    expect(screen.getByText("blocked internal only")).toBeTruthy();
    expect(screen.getByText("runtime QA recorded; public exposure blocked")).toBeTruthy();
    expect(screen.getByText("QA grand-hall-runtime-qa-2026-06-16")).toBeTruthy();
    expect(screen.getAllByText("transform link current: grand-hall-transform-v0")).toHaveLength(2);
    expect(screen.getByText("linked to transform")).toBeTruthy();
    expect(screen.getByText("capture-control source linked to latest transform artifact")).toBeTruthy();
    expect(screen.getByText("manual landmark control source recorded; reviewer confirmation required")).toBeTruthy();
    expect(screen.getByText("current for runtime package")).toBeTruthy();
    expect(screen.getAllByText("capture-control source has 2 staleness triggers recorded").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Record 10000000-0000-4000-8000-000000000021")).toBeTruthy();
    expect(screen.getByText("Source grand-hall-control-network-v0")).toBeTruthy();
    expect(screen.getByText("Class manual landmarks")).toBeTruthy();
    expect(screen.getByText("Authority manual landmark control")).toBeTruthy();
    expect(screen.getByText("Methods landmark solve")).toBeTruthy();
    expect(screen.getByText("Stale when landmark set changed, runtime package changed")).toBeTruthy();
    expect(screen.getAllByText("QA requires human review").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Reception Room")).toBeTruthy();
    expect(screen.getByText("visual-only alignment source recorded; not measurement control")).toBeTruthy();
    expect(screen.getByText("stale for runtime package")).toBeTruthy();
    expect(screen.getByText("capture-control source registered; stale evidence review required")).toBeTruthy();
    expect(screen.getByText("Record 10000000-0000-4000-8000-000000000022")).toBeTruthy();
    expect(screen.getByText("Source reception-room-approximate-view-transform-v0")).toBeTruthy();
    expect(screen.getByText("Class artist blender alignment refs")).toBeTruthy();
    expect(screen.getByText("Authority visual alignment only")).toBeTruthy();
    expect(screen.getByText("Methods visual alignment")).toBeTruthy();
    expect(screen.getByText("Stale when runtime package changed, scene authority map changed")).toBeTruthy();
    expect(screen.getByText("Active stale trigger runtime package changed")).toBeTruthy();
    expect(screen.getByText("blocked missing coordinate pair intake")).toBeTruthy();
    expect(screen.getByText("runtime-control chain blocked because reviewed coordinate-pair intake is missing")).toBeTruthy();
    expect(screen.getByText("Coordinate pairs 0 / 4")).toBeTruthy();
    expect(screen.getByText("Evidence docs/operations/reception-room-runtime-control-evidence-chain-status-2026-06-16.json")).toBeTruthy();
    expect(screen.getByText("Collect the four reviewed ARF to CVF landmark measurements")).toBeTruthy();
    expect(screen.getByText(/Human review required before operational reliance/i)).toBeTruthy();

    const firstRoomLink = screen.getAllByRole("link", { name: /Open room view/i })[0];
    expect(firstRoomLink?.getAttribute("href")).toBe(
      "/dev/trades-hall-visual?venue=trades-hall&room=lady-convenors-room",
    );
  });

  // The catalogue's first word about a room, "needs registration" here, never
  // changes. What has been recorded since stands before it.
  it.each([
    { recorded: "a package that can load", says: "internal ready", room: { splatExists: true, runtimePackageExists: true, runtimeStatus: "internal_ready" } },
    { recorded: "a package put away since", says: "archived", room: { splatExists: true, runtimePackageExists: true, runtimeStatus: "archived" } },
    { recorded: "a package whose scan is no longer registered", says: "draft", room: { splatExists: false, runtimePackageExists: true, runtimeStatus: "draft" } },
    { recorded: "a registered scan and no package", says: "registered splat asset", room: { splatExists: true, splatStatus: "registered splat asset" } },
    { recorded: "neither", says: "needs registration", room: {} },
  ] as const)("says on a room's badge what is recorded: $recorded", async ({ says, room }) => {
    getAdminAssetRoomsMock.mockResolvedValue([
      roomStatus({ roomSlug: "saloon", displayName: "Saloon", defaultStatus: "needs_processing" }),
      roomStatus({ defaultStatus: "needs_registration", ...room }),
    ]);
    mount();

    const badge = (await roomNamed("North Gallery")).querySelector(".asset-status-pill");
    expect(badge?.textContent).toBe(says);
  });

  it("gives the link to a room view no sign of leaving the app, which it does not", async () => {
    mount();

    const link = await screen.findByRole("link", { name: "Open room view for Grand Hall" });
    expect(link.textContent?.trim()).toBe("Open room view");
    expect(link.getAttribute("href")).toBe("/dev/trades-hall-visual?venue=trades-hall&room=grand-hall");
    expect(link.hasAttribute("target")).toBe(false);
    expect(link.querySelector(".lucide-external-link")).toBeNull();
    expect(link.querySelector(".lucide-arrow-right")?.getAttribute("aria-hidden")).toBe("true");
  });

  // The router draws the room view only where splats may be shown, and the
  // public "Work in progress" page everywhere else.
  it("offers no way into a page that is held shut", async () => {
    window.localStorage.setItem(E2E_SPLAT_REFUSAL_KEY, "off");
    mount();

    expect(within(await roomNamed("Grand Hall")).getByText("Room view not open on this site")).toBeTruthy();
    expect(screen.getAllByText("Room view not open on this site")).toHaveLength(3);
    // The visual is there: it is the page that is shut.
    expect(screen.queryByText("Internal visual disabled")).toBeNull();
    expect(screen.queryByRole("link", { name: /Open room view/i })).toBeNull();
  });

  it("offers the way into that page where it is open, and only for a room with an internal visual", async () => {
    getAdminAssetRoomsMock.mockResolvedValue([
      roomStatus({ roomSlug: "saloon", displayName: "Saloon", internalVisualEnabled: true }),
      roomStatus({ internalVisualEnabled: false }),
    ]);
    mount();

    const open = within(await roomNamed("Saloon"));
    expect(open.getByRole("link", { name: "Open room view for Saloon" }).getAttribute("href"))
      .toBe("/dev/trades-hall-visual?venue=trades-hall&room=saloon");
    expect(open.queryByText("Internal visual disabled")).toBeNull();
    const without = within(await roomNamed("North Gallery"));
    expect(without.getByText("Internal visual disabled")).toBeTruthy();
    expect(without.queryByRole("link")).toBeNull();
  });

  it("keeps asset status copy within safe planning language", async () => {
    mount();

    await screen.findByText("Lady Convenor's Room");
    const bodyText = document.body.textContent?.toLowerCase() ?? "";
    for (const claim of FORBIDDEN_PUBLIC_CLAIMS) {
      expect(bodyText).not.toContain(claim);
    }
  });

  it("shows an operator-readable error state", async () => {
    getAdminAssetRoomsMock.mockRejectedValueOnce(new Error("registry unavailable"));
    mount();

    expect((await screen.findByRole("alert")).textContent).toContain("Asset status unavailable.");
    expect(screen.getByText("registry unavailable")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry asset registry" })).toBeTruthy();
  });

  it("retries the asset registry after a transient failure", async () => {
    getAdminAssetRoomsMock.mockRejectedValueOnce(new Error("registry unavailable"));
    mount();

    fireEvent.click(await screen.findByRole("button", { name: "Retry asset registry" }));

    await waitFor(() => {
      expect(getAdminAssetRoomsMock).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Lady Convenor's Room")).toBeTruthy();
    });
  });

  it.each([
    { answer: "the rooms", rooms: [roomStatus({})], arrived: roomList },
    { answer: "no records", rooms: [], arrived: noRecords },
  ])("keeps the keyboard on the page's heading while the registry is read again, then gives it to $answer", async ({ rooms, arrived }) => {
    getAdminAssetRoomsMock.mockRejectedValueOnce(new Error("registry unavailable"));
    const second = holdNextAnswer();
    mount();

    await retryFromTheKeyboard();
    expect(screen.getByText(/Loading room runtime status/i)).toBeTruthy();
    expectKeyboardOn(pageHeading());

    const takesFocus = vi.spyOn(HTMLElement.prototype, "focus");
    try {
      await second.arrive(rooms);
      expectKeyboardOn(arrived());
      // What arrived starts under the heading and may be taller than a screen: the page does not jump to its middle.
      expect(takesFocus.mock.calls).toEqual([[{ preventScroll: true }]]);
    } finally {
      takesFocus.mockRestore();
    }
  });

  it("leaves the keyboard on the page's heading when the second reading fails too, and moves it once one succeeds", async () => {
    getAdminAssetRoomsMock.mockRejectedValueOnce(new Error("registry unavailable"));
    const second = holdNextAnswer();
    const third = holdNextAnswer();
    mount();

    await retryFromTheKeyboard();
    await second.fail();
    expect(screen.getByRole("alert").textContent).toContain("registry still unavailable");
    expectKeyboardOn(pageHeading());

    await retryFromTheKeyboard();
    await third.arrive([roomStatus({})]);
    expectKeyboardOn(roomList());
  });

  it("gives the keyboard to what arrives though the press came in the moment the button was drawn", async () => {
    getAdminAssetRoomsMock.mockRejectedValueOnce(new Error("registry unavailable"));
    const second = holdNextAnswer();
    mountAndPressRetryAsDrawn();

    await waitFor(() => { expect(getAdminAssetRoomsMock).toHaveBeenCalledTimes(2); });
    expectKeyboardOn(pageHeading());
    await second.arrive([roomStatus({})]);
    expectKeyboardOn(roomList());
  });

  it.each([
    { answer: "the rooms", rooms: [roomStatus({})], arrived: roomList },
    { answer: "no records", rooms: [], arrived: noRecords },
  ])("draws the house ring round the page's heading and round $answer", async ({ rooms, arrived }) => {
    getAdminAssetRoomsMock.mockRejectedValueOnce(new Error("registry unavailable"));
    const second = holdNextAnswer();
    const undress = wearStyles();
    try {
      mount();
      await retryFromTheKeyboard();
      expectHouseRing(pageHeading());
      expectClearOfTheHeader(pageHeading());
      await second.arrive(rooms);
      expectHouseRing(arrived());
    } finally {
      undress();
    }
  });

  it("leaves someone who has moved on where they are when the answer comes", async () => {
    getAdminAssetRoomsMock.mockRejectedValueOnce(new Error("registry unavailable"));
    const second = holdNextAnswer();
    mount();

    await retryFromTheKeyboard();
    const link = screen.getByRole("link", { name: "Skip to workspace" });
    link.focus();
    await second.arrive([roomStatus({})]);
    expect(roomList()).toBeTruthy();
    expect(document.activeElement).toBe(link);
  });

  it.each([
    { place: "on nothing in particular", focused: () => document.body },
    { place: "on a link", focused: () => screen.getByRole("link", { name: "Skip to workspace" }) },
    { place: "on the page's own heading", focused: pageHeading },
  ])("moves no focus when the page is first opened and the focus is $place", async ({ focused }) => {
    const first = holdNextAnswer();
    mount();

    const before = focused();
    before.focus();
    expect(document.activeElement).toBe(before);
    await first.arrive([roomStatus({})]);
    expect(roomList()).toBeTruthy();
    expect(document.activeElement).toBe(before);
  });
});
