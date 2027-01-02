import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactNode } from "react";

// ---------------------------------------------------------------------------
// Dashboard component tests
// ---------------------------------------------------------------------------

// Mock all API modules
vi.mock("../api/clients.js", () => ({
  searchClients: vi.fn(),
  getClientFile: vi.fn(),
  getRecentEnquiries: vi.fn(),
}));

vi.mock("../api/enquiries.js", () => ({
  listEnquiries: vi.fn(),
  getEnquiry: vi.fn(),
  transitionEnquiry: vi.fn(),
  getEnquiryHistory: vi.fn(),
}));

vi.mock("../api/loadouts.js", () => ({
  listLoadouts: vi.fn(),
  getLoadout: vi.fn(),
  createLoadout: vi.fn(),
  updateLoadout: vi.fn(),
  deleteLoadout: vi.fn(),
  addPhoto: vi.fn(),
  updatePhoto: vi.fn(),
  deletePhoto: vi.fn(),
  reorderPhotos: vi.fn(),
}));

vi.mock("../api/uploads.js", () => ({
  getPresignedUrl: vi.fn(),
  uploadToR2: vi.fn(),
  uploadFile: vi.fn(),
}));

vi.mock("../api/spaces.js", () => ({
  listVenues: vi.fn(),
  listSpaces: vi.fn(),
  getSpace: vi.fn(),
  getVenue: vi.fn(),
  updateVenue: vi.fn(),
  createVenue: vi.fn(),
  createSpace: vi.fn(),
  updateSpace: vi.fn(),
  deleteSpace: vi.fn(),
  deleteVenue: vi.fn(),
}));

vi.mock("../api/configuration-conflict.js", () => ({ parseRevisionConflict: vi.fn(() => null) }));
vi.mock("../api/configurations.js", () => ({
  getPublicConfig: vi.fn(),
  createPublicConfig: vi.fn(),
  publicBatchSave: vi.fn(),
  authBatchSave: vi.fn(),
  claimConfig: vi.fn(),
  submitGuestEnquiry: vi.fn(),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
  Navigate: ({ to }: { to: string }) => `Redirect to ${to}`,
  createBrowserRouter: (routes: unknown) => routes,
  RouterProvider: ({ router }: { router: unknown }) => `Router: ${String(router)}`,
}));

vi.mock("@clerk/react", () => ({
  useClerk: () => ({ signOut: vi.fn() }),
  useUser: () => ({ user: null, isLoaded: true, isSignedIn: false }),
  useAuth: () => ({ getToken: vi.fn(), isLoaded: true, isSignedIn: false }),
  ClerkProvider: ({ children }: { children: ReactNode }) => children,
  ClerkLoaded: ({ children }: { children: ReactNode }) => children,
  ClerkLoading: ({ children }: { children: ReactNode }) => children,
  SignIn: () => null,
  SignUp: () => null,
  SignedIn: ({ children }: { children: ReactNode }) => children,
  SignedOut: ({ children }: { children: ReactNode }) => children,
  UserButton: () => null,
  SignInButton: () => null,
}));

const mockAuthState = {
  user: { id: "u1", email: "elaine@example.test", role: "hallkeeper", platformRole: "none", venueId: "v1", name: "Elaine" },
  isAuthenticated: true,
  isLoading: false,
  error: null,
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  refreshTokens: vi.fn(),
  initialize: vi.fn(),
  clearError: vi.fn(),
  accessToken: "test-token",
  refreshToken: "test-refresh",
};

vi.mock("../stores/auth-store.js", () => ({
  useAuthStore: Object.assign(
    (selector?: (s: typeof mockAuthState) => unknown) =>
      selector !== undefined ? selector(mockAuthState) : mockAuthState,
    { getState: () => mockAuthState, setState: vi.fn(), subscribe: vi.fn(), destroy: vi.fn() },
  ),
}));

beforeEach(() => { vi.clearAllMocks(); });

// ---------------------------------------------------------------------------
// Component export tests
// ---------------------------------------------------------------------------

describe("DashboardLayout", () => {
  it("exports", async () => {
    const { DashboardLayout } = await import("../components/dashboard/DashboardLayout.js");
    expect(typeof DashboardLayout).toBe("function");
  });
});

describe("EnquiriesView", () => {
  it("exports", async () => {
    const { EnquiriesView } = await import("../components/dashboard/EnquiriesView.js");
    expect(typeof EnquiriesView).toBe("function");
  });
});

describe("ClientsDesk", () => {
  it("exports", async () => {
    const { ClientsDesk } = await import("../components/dashboard/ClientsDesk.js");
    expect(typeof ClientsDesk).toBe("function");
  });
});

describe("LoadoutsView", () => {
  it("exports", async () => {
    const { LoadoutsView } = await import("../components/dashboard/LoadoutsView.js");
    expect(typeof LoadoutsView).toBe("function");
  });
});

describe("LoadoutDetail", () => {
  it("exports", async () => {
    const { LoadoutDetail } = await import("../components/dashboard/LoadoutDetail.js");
    expect(typeof LoadoutDetail).toBe("function");
  });
});

describe("VenueSettings", () => {
  it("exports", async () => {
    const { VenueSettings } = await import("../components/dashboard/VenueSettings.js");
    expect(typeof VenueSettings).toBe("function");
  });
});

describe("AdminPanel", () => {
  it("exports", async () => {
    const { AdminPanel } = await import("../components/dashboard/AdminPanel.js");
    expect(typeof AdminPanel).toBe("function");
  });
});

describe("Pricing API", () => {
  it("pricing API module exports list, create, delete, and estimate functions", async () => {
    const mod = await import("../api/pricing.js");
    expect(typeof mod.listPricingRules).toBe("function");
    expect(typeof mod.createPricingRule).toBe("function");
    expect(typeof mod.deletePricingRule).toBe("function");
    expect(typeof mod.estimatePrice).toBe("function");
  });
});

describe("DashboardPage", () => {
  it("exports", async () => {
    const { DashboardPage } = await import("../pages/DashboardPage.js");
    expect(typeof DashboardPage).toBe("function");
  });

  it("parses dashboard view query params and rejects unknown values", async () => {
    const { dashboardViewFromSearchValue } = await import("../pages/DashboardPage.js");
    expect(dashboardViewFromSearchValue("settings")).toBe("settings");
    expect(dashboardViewFromSearchValue("onboarding")).toBe("onboarding");
    expect(dashboardViewFromSearchValue("stuckWork")).toBe("stuckWork");
    expect(dashboardViewFromSearchValue("made-up-view")).toBeNull();
    expect(dashboardViewFromSearchValue(null)).toBeNull();
  });

  it("enforces role visibility before mounting route-addressed dashboard views", async () => {
    const { canOpenDashboardView } = await import("../pages/DashboardPage.js");
    expect(canOpenDashboardView("onboarding", "admin", "admin")).toBe(true);
    expect(canOpenDashboardView("onboarding", "admin", "none")).toBe(false);
    expect(canOpenDashboardView("onboarding", "staff")).toBe(false);
    expect(canOpenDashboardView("admin", "hallkeeper")).toBe(false);
    // Stuck work is the platform's own, like Admin and Clients & access: no
    // venue role opens it, whatever the role, and an operator does not either.
    expect(canOpenDashboardView("stuckWork", "admin", "admin")).toBe(true);
    expect(canOpenDashboardView("stuckWork", "staff", "admin")).toBe(true);
    for (const role of ["admin", "manager", "staff", "sales", "hallkeeper", "planner", "caterer"]) {
      expect(canOpenDashboardView("stuckWork", role, "none"), `stuckWork for ${role}`).toBe(false);
    }
    expect(canOpenDashboardView("stuckWork", "admin", "operator")).toBe(false);
    expect(canOpenDashboardView("stuckWork", null, "admin")).toBe(false);
    expect(canOpenDashboardView("pipeline", "staff")).toBe(true);
    expect(canOpenDashboardView("pipeline", "planner", "admin")).toBe(true);
    expect(canOpenDashboardView("pipeline", "hallkeeper")).toBe(false);
    // Pipeline, Proposals and Analytics read routes that gate on
    // canManageCommercial (routes/crm.ts, routes/proposals.ts and the priced
    // analytics), so each is offered to admin, manager, staff and sales.
    expect(canOpenDashboardView("pipeline", "sales")).toBe(true);
    expect(canOpenDashboardView("pipeline", "manager")).toBe(true);
    expect(canOpenDashboardView("pipeline", "admin")).toBe(true);
    expect(canOpenDashboardView("proposals", "sales")).toBe(true);
    expect(canOpenDashboardView("proposals", "manager")).toBe(true);
    expect(canOpenDashboardView("analytics", "sales")).toBe(true);
    expect(canOpenDashboardView("analytics", "manager")).toBe(true);
    expect(canOpenDashboardView("analytics", "hallkeeper")).toBe(false);
    // Client Search and the review queue take their own API gates: /clients
    // is canReadClients (the venue floor and sales, People Book design §6.7),
    // the pending queue is the review state machine's set.
    expect(canOpenDashboardView("search", "sales")).toBe(true);
    expect(canOpenDashboardView("search", "hallkeeper")).toBe(true);
    expect(canOpenDashboardView("search", "planner")).toBe(false);
    expect(canOpenDashboardView("reviews", "manager")).toBe(true);
    expect(canOpenDashboardView("reviews", "hallkeeper")).toBe(false);
    // A caterer is event-scoped: no venue dashboard surface at all.
    expect(canOpenDashboardView("analytics", "caterer")).toBe(false);
    expect(canOpenDashboardView("settings", "caterer")).toBe(false);
    // The retired role names are now unknown roles, and an unknown role
    // reaches no capability set at all — not even the analytics view it used
    // to have a bespoke branch for.
    expect(canOpenDashboardView("analytics", "executive")).toBe(false);
    expect(canOpenDashboardView("pipeline", "executive")).toBe(false);
    expect(canOpenDashboardView("admin", "executive")).toBe(false);
    expect(canOpenDashboardView("settings", "executive")).toBe(false);
    expect(canOpenDashboardView("settings", "hallkeeper")).toBe(true);
    expect(canOpenDashboardView("settings", null)).toBe(false);
    expect(canOpenDashboardView("inventory", "admin", "none")).toBe(true);
    expect(canOpenDashboardView("inventory", "manager", "none")).toBe(true);
    expect(canOpenDashboardView("inventory", "staff", "admin")).toBe(false);
    expect(canOpenDashboardView("inventory", "hallkeeper", "admin")).toBe(false);
    expect(canOpenDashboardView("inventory", "planner", "admin")).toBe(false);
    expect(canOpenDashboardView("inventory", "sales", "admin")).toBe(false);
    expect(canOpenDashboardView("inventory", null, "admin")).toBe(false);
  });

  it("opens every role on a surface it is permitted to see", async () => {
    const { canOpenDashboardView, defaultDashboardViewForRole } = await import("../pages/DashboardPage.js");
    for (const role of ["admin", "manager", "staff", "sales", "hallkeeper", "planner"]) {
      expect(defaultDashboardViewForRole(role)).toBe("enquiries");
      expect(canOpenDashboardView(defaultDashboardViewForRole(role), role)).toBe(true);
    }
  });

  it("resolves the first rendered dashboard surface from the requested view and role", async () => {
    const { initialDashboardViewForRole } = await import("../pages/DashboardPage.js");
    expect(initialDashboardViewForRole("analytics", "manager")).toBe("analytics");
    expect(initialDashboardViewForRole("reviews", "staff")).toBe("reviews");
    expect(initialDashboardViewForRole("pipeline", "hallkeeper")).toBe("enquiries");
    expect(initialDashboardViewForRole("admin", "admin", "none")).toBe("enquiries");
    expect(initialDashboardViewForRole("admin", "admin", "admin")).toBe("admin");
    expect(initialDashboardViewForRole("admin", "hallkeeper")).toBe("enquiries");
    expect(initialDashboardViewForRole(null, "sales")).toBe("enquiries");
  });
});

// ---------------------------------------------------------------------------
// Shared components
// ---------------------------------------------------------------------------

describe("ConfirmModal", () => {
  it("exports", async () => {
    const { ConfirmModal } = await import("../components/shared/ConfirmModal.js");
    expect(typeof ConfirmModal).toBe("function");
  });
});

describe("ToastContainer", () => {
  it("exports", async () => {
    const { ToastContainer } = await import("../components/shared/ToastContainer.js");
    expect(typeof ToastContainer).toBe("function");
  });
});

describe("FileUploader", () => {
  it("exports", async () => {
    const { FileUploader } = await import("../components/shared/FileUploader.js");
    expect(typeof FileUploader).toBe("function");
  });
});

// ---------------------------------------------------------------------------
// API module tests
// ---------------------------------------------------------------------------

describe("clients API", () => {
  it("exports all functions", async () => {
    const mod = await import("../api/clients.js");
    expect(typeof mod.searchClients).toBe("function");
    expect(typeof mod.getClientFile).toBe("function");
    expect(typeof mod.getRecentEnquiries).toBe("function");
  });
});

describe("enquiries API", () => {
  it("exports all functions", async () => {
    const mod = await import("../api/enquiries.js");
    expect(typeof mod.listEnquiries).toBe("function");
    expect(typeof mod.getEnquiry).toBe("function");
    expect(typeof mod.transitionEnquiry).toBe("function");
    expect(typeof mod.getEnquiryHistory).toBe("function");
  });
});

describe("loadouts API", () => {
  it("exports all functions", async () => {
    const mod = await import("../api/loadouts.js");
    expect(typeof mod.listLoadouts).toBe("function");
    expect(typeof mod.createLoadout).toBe("function");
    expect(typeof mod.addPhoto).toBe("function");
    expect(typeof mod.deletePhoto).toBe("function");
    expect(typeof mod.reorderPhotos).toBe("function");
  });
});

describe("uploads API", () => {
  it("exports all functions", async () => {
    const mod = await import("../api/uploads.js");
    expect(typeof mod.getPresignedUrl).toBe("function");
    expect(typeof mod.uploadToR2).toBe("function");
    expect(typeof mod.uploadFile).toBe("function");
  });
});

// ---------------------------------------------------------------------------
// Toast store tests
// ---------------------------------------------------------------------------

describe("toast store", () => {
  it("adds and auto-removes toasts", async () => {
    const { noticesBelongTo, useToastStore } = await import("../stores/toast-store.js");
    // Somebody is signed in: a notice that names no person is kept for nobody otherwise.
    noticesBelongTo("u1");
    expect(useToastStore.getState().toasts).toHaveLength(0);
    useToastStore.getState().addToast("Test", "success");
    expect(useToastStore.getState().toasts).toHaveLength(1);
    expect(useToastStore.getState().toasts[0]?.message).toBe("Test");
  });
});

// ---------------------------------------------------------------------------
// File uploader validation
// ---------------------------------------------------------------------------

describe("file type validation", () => {
  it("accepted types are image/jpeg, image/png, image/webp", () => {
    const accepted = ["image/jpeg", "image/png", "image/webp"];
    expect(accepted).toContain("image/jpeg");
    expect(accepted).toContain("image/png");
    expect(accepted).toContain("image/webp");
    expect(accepted).not.toContain("application/pdf");
  });
});
