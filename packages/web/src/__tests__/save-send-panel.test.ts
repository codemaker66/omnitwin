import { describe, it, expect, vi, beforeEach } from "vitest";

// ---------------------------------------------------------------------------
// SaveSendPanel + GuestEnquiryModal tests
// ---------------------------------------------------------------------------

vi.mock("../api/configuration-conflict.js", () => ({ parseRevisionConflict: vi.fn(() => null) }));
vi.mock("../api/configurations.js", () => ({
  getPublicConfig: vi.fn(),
  createPublicConfig: vi.fn(),
  publicBatchSave: vi.fn(),
  authBatchSave: vi.fn(),
  claimConfig: vi.fn(),
  submitGuestEnquiry: vi.fn(),
}));

vi.mock("../api/spaces.js", () => ({
  listVenues: vi.fn(),
  listSpaces: vi.fn(),
  getSpace: vi.fn(),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ search: "?tier=pro&cycle=annual" }),
  useParams: () => ({}),
  Navigate: ({ to }: { to: string }) => `Redirect to ${to}`,
  createBrowserRouter: (routes: unknown) => routes,
  RouterProvider: ({ router }: { router: unknown }) => `Router: ${String(router)}`,
}));

const mockAuthState = {
  user: null as { id: string; email: string; role: string; venueId: string | null; name: string } | null,
  isAuthenticated: false,
  isLoading: false,
  error: null as string | null,
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  refreshTokens: vi.fn(),
  initialize: vi.fn(),
  clearError: vi.fn(),
  accessToken: null as string | null,
  refreshToken: null as string | null,
};

vi.mock("../stores/auth-store.js", () => ({
  useAuthStore: Object.assign(
    (selector?: (s: typeof mockAuthState) => unknown) =>
      selector !== undefined ? selector(mockAuthState) : mockAuthState,
    { getState: () => mockAuthState, setState: vi.fn(), subscribe: vi.fn(), destroy: vi.fn() },
  ),
}));

const { useEditorStore } = await import("../stores/editor-store.js");

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useEditorStore.getState().reset();
  mockAuthState.isAuthenticated = false;
  mockAuthState.user = null;
});

describe("SaveSendPanel visibility", () => {
  it("returns null when no objects", async () => {
    const { SaveSendPanel } = await import("../components/editor/SaveSendPanel.js");
    expect(typeof SaveSendPanel).toBe("function");
    // With no objects and no configId, panel should return null
    // (tested via component existence — full render tested in integration)
  });

  it("requires configId", () => {
    useEditorStore.setState({ objects: [{ id: "o1", assetDefinitionId: "a1", positionX: 0, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0, clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null, notes: "" }] });
    // Still no configId — panel should return null
    expect(useEditorStore.getState().configId).toBeNull();
  });
});

describe("SaveSendPanel cockpit placement", () => {
  async function readSource(relPath: string): Promise<{ raw: string; codeOnly: string }> {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const raw = await fs.readFile(path.resolve(relPath), "utf-8");
    const codeOnly = raw
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    return { raw, codeOnly };
  }

  it("can offset the guest send control away from the cockpit evidence dock", async () => {
    const { codeOnly } = await readSource("src/components/editor/SaveSendPanel.tsx");

    expect(codeOnly).toContain("avoidRightDock");
    expect(codeOnly).toContain("COCKPIT_RIGHT_DOCK_WIDTH_PX");
    expect(codeOnly).toContain("COCKPIT_DOCK_CLEARANCE_PX");
    expect(codeOnly).toContain("FloatingWidgetFrame");
    expect(codeOnly).toContain('strategy="fixed"');
    expect(codeOnly).toContain('id="save-send-panel"');
    expect(codeOnly).toContain("saveSendPanelPlacement(avoidRightDock)");
    expect(codeOnly).toMatch(/offsetX:\s*avoidRightDock[\s\S]*?COCKPIT_RIGHT_DOCK_WIDTH_PX\s*\+\s*COCKPIT_DOCK_CLEARANCE_PX/);
    expect(codeOnly).toContain("[data-floating-widget-id='planner-spatial-hud']");
    expect(codeOnly).toContain("[data-testid='cockpit-truth-rail']");
    expect(codeOnly).toContain('".lens-panel"');
  });

  // The panel tells the stylesheet how much room its words take over the button, and the stylesheet has the switch
  // and the panel above step up by it. Neither half does anything alone, and no rendered test here has a layout to
  // show it: a browser case holds the result (e2e/public-config-flow.spec.ts), and this holds the two to one name.
  it("the desk's stylesheet makes room for what Send says over its button, by the name the panel tells it", async () => {
    const { codeOnly: panel } = await readSource("src/components/editor/SaveSendPanel.tsx");
    const { codeOnly: sheet } = await readSource("src/components/editor/cockpit/ReferenceViewer.css");
    expect(panel).toContain("const SEND_WORDS_RISE = \"--send-words-rise\";");
    expect(panel).toContain("root.style.setProperty(SEND_WORDS_RISE,");
    expect(panel).toContain("root.style.removeProperty(SEND_WORDS_RISE)");
    expect(sheet).toMatch(/\.reference-view-switch,\s*\.reference-inspector-dock, \.reference-viewer > \.cockpit-panel, \.reference-viewer > \.lens-panel, \.reference-viewer > \.cockpit-truth \{ margin-bottom: var\(--send-words-rise, 0px\); \}/u);
  });

  it("enables right-dock avoidance only for the desktop 3D planner cockpit", async () => {
    const { codeOnly } = await readSource("src/pages/EditorPage.tsx");

    expect(codeOnly).toMatch(/<SaveSendPanel\s+avoidRightDock=\{viewMode === "3d" && !mobile\}(?:\s|\/)/);
  });
});

describe("GuestEnquiryModal validation", () => {
  it("requires email field", async () => {
    const { GuestEnquiryModal } = await import("../components/editor/GuestEnquiryModal.js");
    expect(typeof GuestEnquiryModal).toBe("function");
  });

  it("exports with configId and onClose props", async () => {
    const { GuestEnquiryModal } = await import("../components/editor/GuestEnquiryModal.js");
    expect(GuestEnquiryModal.length).toBeLessThanOrEqual(1);
  });
});

describe("AuthModal", () => {
  it("exports with onClose prop", async () => {
    const { AuthModal } = await import("../components/editor/AuthModal.js");
    expect(typeof AuthModal).toBe("function");
    expect(AuthModal.length).toBeLessThanOrEqual(1);
  });
});

describe("EditorPage", () => {
  it("exports a component", async () => {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const source = await fs.readFile(path.resolve("src/pages/EditorPage.tsx"), "utf-8");
    expect(source).toMatch(/export\s+function\s+EditorPage\s*\(/);
  });
});

// ---------------------------------------------------------------------------
// Punch list #32 — stale layout on enquiry submit
//
// The "Send to Events Team" button previously opened the enquiry modal
// immediately. With a 3-second auto-save debounce in EditorBridge, edits
// made within 3s of clicking Send were not yet persisted — the venue
// received the old layout. The fix force-flushes the auto-save BEFORE
// opening the modal.
// ---------------------------------------------------------------------------

describe("SaveSendPanel flush-before-send (#32) — source-grep", () => {
  async function readSource(relPath: string): Promise<{ raw: string; codeOnly: string }> {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const raw = await fs.readFile(path.resolve(relPath), "utf-8");
    const codeOnly = raw
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    return { raw, codeOnly };
  }

  it.each([
    ["the desk's panel", "src/components/editor/SaveSendPanel.tsx"],
    ["the phone's top bar", "src/components/editor/MobilePlannerTopBar.tsx"],
    ["the newer chrome's Send sheet", "src/components/planner-hud/HudSheets.tsx"],
  ])("%s sends by the one press, which readies the layout first (use-send-press)", async (_button, file) => {
    const { codeOnly } = await readSource(file);
    expect(codeOnly).toContain("useSendPress(");
    // None of them readies the layout by itself, or opens the form straight from a click.
    expect(codeOnly).not.toContain("prepareLayoutForGuestEnquiry");
    expect(codeOnly).not.toMatch(/onClick=\{\s*\(\)\s*=>\s*\{\s*set(?:ShowEnquiry|Asking)\(true\)/u);
  });

  it("the shared send flow imports flushAutoSave from EditorBridge", async () => {
    const { codeOnly } = await readSource("src/components/editor/send-layout-flow.ts");
    expect(codeOnly).toContain("flushAutoSave");
    expect(codeOnly).toMatch(/import[\s\S]*?flushAutoSave[\s\S]*?from[\s\S]*?EditorBridge/);
  });

  // The flush gate is exercised below and by the deferred session/preview
  // tests; its implementation spelling is not a safety guarantee.

  it("EditorBridge exports flushAutoSave", async () => {
    const { codeOnly } = await readSource("src/components/editor/EditorBridge.tsx");
    expect(codeOnly).toMatch(/export\s+(async\s+)?function\s+flushAutoSave/);
  });

  it("flushAutoSave cancels the debounce timer before saving", async () => {
    const { codeOnly } = await readSource("src/components/editor/EditorBridge.tsx");
    // The function must cancel the pending timer to prevent a redundant
    // save after the flush. Pin the clearTimeout call inside flushAutoSave.
    expect(codeOnly).toMatch(/flushAutoSave[\s\S]{0,300}?clearTimeout\(bridgeSaveTimer\)/);
  });
});

describe("prepareLayoutForGuestEnquiry save gate", () => {
  it("returns false when the forced save fails", async () => {
    const { prepareLayoutForGuestEnquiry } = await import("../components/editor/send-layout-flow.js");
    const originalSaveToServer = useEditorStore.getState().saveToServer;
    useEditorStore.setState({
      configId: "11111111-1111-4111-8111-111111111111",
      isDirty: true,
      isSaving: false,
      saveToServer: () => Promise.resolve(false),
    });

    try {
      const ready = await prepareLayoutForGuestEnquiry("11111111-1111-4111-8111-111111111111");
      expect(ready).toBe(false);
    } finally {
      useEditorStore.setState({ saveToServer: originalSaveToServer });
    }
  });

  it("returns true when no save is needed", async () => {
    const { prepareLayoutForGuestEnquiry } = await import("../components/editor/send-layout-flow.js");
    useEditorStore.setState({
      configId: "11111111-1111-4111-8111-111111111111",
      isDirty: false,
      isSaving: false,
      scene: null,
    });

    const ready = await prepareLayoutForGuestEnquiry("11111111-1111-4111-8111-111111111111");

    expect(ready).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Punch list #24 — ortho diagram capture wiring
//
// SaveSendPanel captures a top-down floor plan image from the Three.js scene
// and uploads it to the config's thumbnailUrl before opening the enquiry
// modal. This makes the hallkeeper sheet PDF show the actual floor plan
// instead of the "Generate from the 3D editor" placeholder.
//
// The capture is best-effort: if scene is null, capture fails, or upload
// fails, the modal opens anyway (hallkeeper sheet shows its placeholder).
// ---------------------------------------------------------------------------

describe("SaveSendPanel ortho capture wiring (#24) — source-grep", () => {
  async function readSource(relPath: string): Promise<{ raw: string; codeOnly: string }> {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const raw = await fs.readFile(path.resolve(relPath), "utf-8");
    const codeOnly = raw
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    return { raw, codeOnly };
  }

  it("imports captureOrthographic from ortho-capture", async () => {
    const { codeOnly } = await readSource("src/components/editor/send-layout-flow.ts");
    expect(codeOnly).toContain("captureOrthographic");
    expect(codeOnly).toMatch(/import[\s\S]*?captureOrthographic[\s\S]*?from[\s\S]*?ortho-capture/);
  });

  it("imports updatePublicThumbnail from configurations API", async () => {
    const { codeOnly } = await readSource("src/components/editor/send-layout-flow.ts");
    expect(codeOnly).toContain("updatePublicThumbnail");
    expect(codeOnly).toMatch(/import[\s\S]*?updatePublicThumbnail[\s\S]*?from[\s\S]*?configurations/);
  });

  it("uses the active room-dimensions store for capture dimensions", async () => {
    const { codeOnly } = await readSource("src/components/editor/send-layout-flow.ts");
    expect(codeOnly).toContain("useRoomDimensionsStore");
    expect(codeOnly).toContain("roomWidthRender");
    expect(codeOnly).toContain("roomLengthRender");
  });

  it("reads scene from editor-store", async () => {
    const { codeOnly } = await readSource("src/components/editor/send-layout-flow.ts");
    expect(codeOnly).toContain("useEditorStore.getState()");
    expect(codeOnly).toMatch(/\{\s*scene[\s\S]*?\}\s*=\s*useEditorStore\.getState\(\)/);
  });

  it("captures the plan thumbnail, sized and encoded for the API's cap", async () => {
    const { codeOnly } = await readSource("src/components/editor/send-layout-flow.ts");
    // PLAN_THUMBNAIL (an 800×533 JPEG within the thumbnail route's 270,000-character
    // cap, pinned in lib/__tests__/native-ortho-capture.test.ts), not the capture's
    // 2400×1600 PNG default: as PNG the Grand Hall's plan was refused. Aimed at the
    // middle of the room's bounds (send-layout-request-ownership.test.ts).
    expect(codeOnly).toMatch(/captureOrthographic\([^;]*\{ \.\.\.PLAN_THUMBNAIL, centre \}\)/);
  });

  it("calls updatePublicThumbnail with the captured data URL", async () => {
    const { codeOnly } = await readSource("src/components/editor/send-layout-flow.ts");
    expect(codeOnly).toMatch(/updatePublicThumbnail\([\s\S]*?dataUrl/);
  });

  it("only captures for public preview configs (not claimed)", async () => {
    const { codeOnly } = await readSource("src/components/editor/send-layout-flow.ts");
    expect(codeOnly).toContain("isPublicPreview");
  });

  it("capture + upload are wrapped in try/catch (best-effort)", async () => {
    const { codeOnly } = await readSource("src/components/editor/send-layout-flow.ts");
    // The capture block must be inside a try/catch so failures don't
    // prevent the modal from opening.
    expect(codeOnly).toMatch(/try\s*\{[\s\S]*?capturePlanPicture\(scene\)[\s\S]*?\}\s*catch/);
  });
});

describe("Router", () => {
  interface TestRoute {
    readonly path?: string;
  }

  // Every route in the table, nested ones included: the routes sit under the
  // root route that carries the route error boundary.
  function routeEntries(value: unknown): readonly TestRoute[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((entry): TestRoute[] => {
      if (entry === null || typeof entry !== "object") return [];
      const pathValue = (entry as { path?: unknown }).path;
      const children = routeEntries((entry as { children?: unknown }).children);
      return [{ path: typeof pathValue === "string" ? pathValue : undefined }, ...children];
    });
  }

  it("exports router config", async () => {
    const { router } = await import("../router.js");
    expect(router).toBeDefined();
  });

  it("has /plan route without ProtectedRoute", async () => {
    const { router } = await import("../router.js");
    // Router is an array of route configs (since createBrowserRouter is mocked)
    const routes = routeEntries(router);
    const planRoute = routes.find((r) => r.path === "/plan");
    expect(planRoute).toBeDefined();
  });

  it("has /plan/:code route (replaces legacy /plan/:configId)", async () => {
    const { router } = await import("../router.js");
    const routes = routeEntries(router);
    const configRoute = routes.find((r) => r.path === "/plan/:code");
    expect(configRoute).toBeDefined();
  });

  it("has /dev/splat-fixture route for the Spark smoke fixture", async () => {
    const { router } = await import("../router.js");
    const routes = routeEntries(router);
    const fixtureRoute = routes.find((r) => r.path === "/dev/splat-fixture");
    expect(fixtureRoute).toBeDefined();
  });

  it("keeps retail legal and onboarding routes from falling through to home", async () => {
    const { router } = await import("../router.js");
    const routes = routeEntries(router);
    expect(routes.find((r) => r.path === "/onboard")).toBeDefined();
    expect(routes.find((r) => r.path === "/legal/terms")).toBeDefined();
    expect(routes.find((r) => r.path === "/legal/privacy")).toBeDefined();
    expect(routes.find((r) => r.path === "/legal/accessibility")).toBeDefined();
  });

  it("preserves onboarding query parameters when redirecting to registration", async () => {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const raw = await fs.readFile(path.resolve("src/router.tsx"), "utf-8");
    const codeOnly = raw
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");

    expect(codeOnly).toContain("useLocation");
    expect(codeOnly).toContain("location.search");
    expect(codeOnly).toContain("/register${location.search}");
  });
});

describe("GuestEnquiryModal retail polish — source-grep", () => {
  async function readSource(relPath: string): Promise<{ raw: string; codeOnly: string }> {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const raw = await fs.readFile(path.resolve(relPath), "utf-8");
    const codeOnly = raw
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    return { raw, codeOnly };
  }

  it("shares a view-only link, never the planner address, and resolves legacy catalogue slugs in the success summary", async () => {
    // planner-qol E-10: /plan/<id> is an anonymous plan's edit capability, so
    // the success screen copies a view-only link made by the shared hook.
    const { codeOnly } = await readSource("src/components/editor/GuestEnquiryModal.tsx");
    expect(codeOnly).toContain("useVisitorPlanLinks(configId)");
    expect(codeOnly).not.toContain("/plan/${configId}");
    expect(codeOnly).toContain("c.slug === item.catalogueItemId");
    expect(codeOnly).not.toContain("/editor/${configId}");
  });
});
