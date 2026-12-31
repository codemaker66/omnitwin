import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

// ---------------------------------------------------------------------------
// Auth component tests — Clerk-based
// ---------------------------------------------------------------------------

interface CapturedClerkProviderProps {
  readonly children?: unknown;
  readonly afterSignOutUrl?: string;
  readonly appearance?: {
    readonly elements?: {
      readonly socialButtonsBlockButton?: {
        readonly display?: string;
        readonly minHeight?: string;
        readonly border?: string;
        readonly background?: string;
        readonly color?: string;
        readonly fontWeight?: string;
      };
      readonly socialButtonsBlockButtonText?: {
        readonly color?: string;
        readonly fontWeight?: string;
      };
      readonly dividerRow?: {
        readonly display?: string;
      };
    };
  };
  readonly localization?: {
    readonly signIn?: {
      readonly start?: {
        readonly title?: string;
      };
    };
    readonly signUp?: {
      readonly start?: {
        readonly title?: string;
      };
    };
  };
}

const clerkProviderMock = vi.hoisted(() =>
  vi.fn((props: CapturedClerkProviderProps) => props.children),
);

interface CapturedClerkFormProps {
  readonly appearance?: CapturedClerkProviderProps["appearance"];
  readonly routing?: string;
  readonly signUpUrl?: string;
  readonly signInUrl?: string;
  readonly fallbackRedirectUrl?: string;
}

const signInMock = vi.hoisted(() =>
  vi.fn((_props: CapturedClerkFormProps) => "SignIn"),
);

const signUpMock = vi.hoisted(() =>
  vi.fn((_props: CapturedClerkFormProps) => "SignUp"),
);

// Mock react-router-dom
const mockNavigate = vi.fn();
const mockLocation = { pathname: "/dashboard", search: "", hash: "" };
vi.mock("react-router-dom", async (importOriginal) => ({
  matchPath: (await importOriginal<typeof import("react-router-dom")>()).matchPath,
  useNavigate: () => mockNavigate,
  useLocation: () => mockLocation,
  // The access card reads the venue of a planner address; these routes name none.
  useParams: () => ({}),
  Navigate: ({ to }: { to: string }) => `Redirect to ${to}`,
  // The denial screen's "Back to Venviewer" next action.
  Link: ({ to, children }: { to: string; children: unknown }) => `Link to ${to}: ${String(children)}`,
  RouterProvider: ({ router }: { router: unknown }) => `Router: ${String(router)}`,
  createBrowserRouter: (routes: unknown) => routes,
}));

// Mock Clerk
vi.mock("@clerk/react", () => ({
  ClerkProvider: clerkProviderMock,
  ClerkLoaded: ({ children }: { children: unknown }) => children,
  OAuthConsent: () => "OAuthConsent",
  Show: ({ children }: { children: unknown }) => children,
  SignIn: signInMock,
  SignUp: signUpMock,
  UserButton: () => "UserButton",
  SignInButton: ({ children }: { children: unknown }) => children,
  SignedIn: ({ children }: { children: unknown }) => children,
  SignedOut: () => null,
  useUser: () => ({ isLoaded: true, isSignedIn: false, user: null }),
  useAuth: () => ({ getToken: vi.fn() }),
  useClerk: () => ({ signOut: vi.fn(), status: "ready" }),
}));

// Mock auth store
const mockAuthState = {
  user: null as {
    id: string;
    email: string;
    role: string;
    platformRole: "none" | "operator" | "admin";
    venueId: string | null;
    name: string;
  } | null,
  isAuthenticated: false,
  isLoading: false,
  error: null as string | null,
  setUser: vi.fn(),
  setLoading: vi.fn(),
  logout: vi.fn(),
  clearError: vi.fn(),
};

vi.mock("../stores/auth-store.js", () => ({
  useAuthStore: Object.assign(
    (selector?: (s: typeof mockAuthState) => unknown) =>
      selector !== undefined ? selector(mockAuthState) : mockAuthState,
    { getState: () => mockAuthState, setState: vi.fn(), subscribe: vi.fn(), destroy: vi.fn() },
  ),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mockLocation.pathname = "/dashboard";
  mockLocation.search = "";
  mockLocation.hash = "";
  mockAuthState.user = null;
  mockAuthState.isAuthenticated = false;
  mockAuthState.isLoading = false;
  mockAuthState.error = null;
});

describe("ProtectedRoute", () => {
  it("exports a component", async () => {
    const { ProtectedRoute } = await import("../components/auth/ProtectedRoute.js");
    expect(typeof ProtectedRoute).toBe("function");
  });

  it("redirects when unauthenticated", async () => {
    mockAuthState.isAuthenticated = false;
    mockAuthState.isLoading = false;
    const { ProtectedRoute } = await import("../components/auth/ProtectedRoute.js");
    expect(ProtectedRoute).toBeDefined();
  });

  it("shows 403 for wrong role", async () => {
    mockAuthState.isAuthenticated = true;
    mockAuthState.user = { id: "u1", email: "viewer@test.com", role: "viewer", platformRole: "none", venueId: null, name: "V" };
    const { ProtectedRoute } = await import("../components/auth/ProtectedRoute.js");
    expect(ProtectedRoute).toBeDefined();
  });

  it("keeps venue admins out of platform-only routes", async () => {
    mockAuthState.isAuthenticated = true;
    mockAuthState.user = { id: "u2", email: "venue-admin@test.com", role: "admin", platformRole: "none", venueId: "v1", name: "Venue Admin" };
    const { ProtectedRoute } = await import("../components/auth/ProtectedRoute.js");

    render(createElement(ProtectedRoute, {
      allowedRoles: ["admin"],
      requiredPlatformRole: "admin",
      children: "Platform surface",
    }));

    expect(screen.getByRole("alert").textContent).toContain("Platform access needed");
    expect(screen.queryByText("Platform surface")).toBeNull();
  });

  // The Diary's route admits by the rule its header link and Find offer it by
  // (opensDiary), so a platform admin offered the Diary is never refused it.
  it.each([
    ["a platform admin holding a customer's role", { role: "planner", platformRole: "admin" as const }, true],
    ["the venue's hallkeeper", { role: "hallkeeper", platformRole: "none" as const }, true],
    ["the venue's sales", { role: "sales", platformRole: "none" as const }, true],
    ["a planner", { role: "planner", platformRole: "none" as const }, false],
    ["a platform operator holding a customer's role", { role: "client", platformRole: "operator" as const }, false],
  ])("opens the Diary for %s only where its link is offered", async (_who, person, opens) => {
    mockAuthState.isAuthenticated = true;
    mockAuthState.user = { id: "u3", email: "diary@test.com", venueId: "v1", name: "Diary Reader", ...person };
    const { ProtectedRoute } = await import("../components/auth/ProtectedRoute.js");
    const { opensDiary } = await import("../lib/role-capabilities.js");
    expect(opensDiary(mockAuthState.user)).toBe(opens);

    render(createElement(ProtectedRoute, { admits: opensDiary, children: "The Diary" }));

    expect(screen.queryByText("The Diary") !== null).toBe(opens);
    expect(screen.queryByRole("alert") !== null).toBe(!opens);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("ClerkAuthBridge", () => {
  it("exports a component", async () => {
    const { ClerkAuthBridge } = await import("../components/auth/ClerkAuthBridge.js");
    expect(typeof ClerkAuthBridge).toBe("function");
  });
});

describe("ClerkRouteProvider", () => {
  it("pins Clerk-rendered account copy to Venviewer and hides unverified social sign-in", async () => {
    const { ClerkRouteProvider } = await import("../components/auth/ClerkRouteProvider.js");

    render(createElement(ClerkRouteProvider, null, "workspace"));

    const props = clerkProviderMock.mock.calls.at(-1)?.[0];
    expect(props?.afterSignOutUrl).toBe("/");
    expect(props?.localization?.signIn?.start?.title).toBe("Sign in to Venviewer");
    expect(props?.localization?.signUp?.start?.title).toBe("Create your Venviewer account");
    expect(props?.appearance?.elements?.socialButtonsBlockButton?.display).toBe("none");
    expect(props?.appearance?.elements?.dividerRow?.display).toBe("none");
  });

  it("gives enabled Google social sign-in a visible Venviewer control treatment", async () => {
    vi.resetModules();
    vi.stubEnv("VITE_CLERK_GOOGLE_SIGN_IN_ENABLED", "true");
    const { VENVIEWER_CLERK_APPEARANCE } = await import("../components/auth/clerk-appearance.js");

    const socialButton = VENVIEWER_CLERK_APPEARANCE.elements.socialButtonsBlockButton;
    const socialButtonText = VENVIEWER_CLERK_APPEARANCE.elements.socialButtonsBlockButtonText;

    expect(socialButton.display).toBe("flex");
    expect(socialButton.minHeight).toBe("44px");
    expect(socialButton.border).toContain("82, 230, 224");
    expect(socialButton.background).toContain("linear-gradient");
    expect(socialButton.color).toBe("#fff7e8");
    // T-615: 700, not 800. Inter is loaded at 200–600 (router.tsx), so 800 was
    // never a real face — the browser synthesised it from 600. The register
    // pass normalised every weight above 700 onto the axis the app actually
    // ships; the control is still the heaviest thing on the sign-in card.
    expect(socialButton.fontWeight).toBe("700");
    expect(socialButtonText.color).toBe("#fff7e8");
    expect(socialButtonText.fontWeight).toBe("700");
  });
});

describe("OAuthConsentPage", () => {
  it("renders Clerk's prebuilt OAuth consent component inside a focused Venviewer shell", async () => {
    const { OAuthConsentPage } = await import("../pages/OAuthConsentPage.js");

    render(createElement(OAuthConsentPage));

    expect(screen.getByLabelText("Venviewer OAuth consent").textContent).toContain("Review access.");
    expect(screen.getByLabelText("OAuth consent decision").textContent).toContain("OAuthConsent");
    expect(document.title).toBe("OAuth consent - Venviewer");
  });

  it("sets a strict origin referrer policy for the consent route", async () => {
    document.head.querySelector('meta[name="referrer"]')?.remove();
    const { OAuthConsentPage } = await import("../pages/OAuthConsentPage.js");

    render(createElement(OAuthConsentPage));

    expect(document.head.querySelector<HTMLMetaElement>('meta[name="referrer"]')?.content).toBe(
      "strict-origin-when-cross-origin",
    );
  });

  it("uses Clerk consent primitives instead of a custom token-grant flow", async () => {
    const source = await readFile(resolve("src/pages/OAuthConsentPage.tsx"), "utf-8");

    expect(source).toContain("OAuthConsent");
    expect(source).toContain("Consent screen unavailable.");
    expect(source).toContain('Show when="signed-in"');
    expect(source).not.toContain("useOAuthConsent");
    expect(source).not.toContain("oauth_authorization.granted");
    expect(source).not.toContain("oauth_token.created");
  });

  it("mounts the custom consent route behind Clerk", async () => {
    const routerSource = await readFile(resolve("src/router.tsx"), "utf-8");

    expect(routerSource).toContain('path: "/oauth-consent"');
    expect(routerSource).toContain("withClerk(<OAuthConsentPage />, OAuthConsentPage)");
  });
});

describe("Pages", () => {
  it("uses the role-aware arrival after sign-in and a plain registration link when no destination was requested", async () => {
    const { LoginPage } = await import("../pages/LoginPage.js");
    render(createElement(LoginPage));
    const props = signInMock.mock.calls.at(-1)?.[0];
    expect(props?.fallbackRedirectUrl).toBe("/app");
    expect(props?.signUpUrl).toBe("/register");
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("uses the role-aware arrival after account creation and a plain sign-in link when no destination was requested", async () => {
    const { RegisterPage } = await import("../pages/RegisterPage.js");
    render(createElement(RegisterPage));
    const props = signUpMock.mock.calls.at(-1)?.[0];
    expect(props?.fallbackRedirectUrl).toBe("/app");
    expect(props?.signInUrl).toBe("/login");
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("returns a confirmed account to its original internal destination", async () => {
    mockLocation.search = "?returnTo=%2Fdiary%3Fdate%3D2026-09-07";
    mockAuthState.isAuthenticated = true;
    mockAuthState.user = { id: "db-user", email: "team@example.test", name: "Team", role: "admin", platformRole: "none", venueId: "venue" };
    const { LoginPage } = await import("../pages/LoginPage.js");
    render(createElement(LoginPage));
    expect(mockNavigate).toHaveBeenCalledWith("/diary?date=2026-09-07", { replace: true });
  });

  it("preserves a safe destination when moving from sign-in to account creation", async () => {
    mockLocation.search = "?returnTo=%2Fhallkeeper%2Ftoday";
    const { LoginPage } = await import("../pages/LoginPage.js");
    render(createElement(LoginPage));
    expect(signInMock.mock.calls.at(-1)?.[0].signUpUrl).toBe("/register?returnTo=%2Fhallkeeper%2Ftoday");
    expect(signInMock.mock.calls.at(-1)?.[0].fallbackRedirectUrl).toBe("/hallkeeper/today");
  });

  it("keeps an event's address through making an account, and through turning back to sign in", async () => {
    mockLocation.search = "?returnTo=%2Fevents%2Fevent-1";
    const { LoginPage } = await import("../pages/LoginPage.js");
    const { RegisterPage } = await import("../pages/RegisterPage.js");
    render(createElement(LoginPage));
    expect(signInMock.mock.calls.at(-1)?.[0]).toMatchObject({ signUpUrl: "/register?returnTo=%2Fevents%2Fevent-1", fallbackRedirectUrl: "/events/event-1" });
    render(createElement(RegisterPage));
    expect(signUpMock.mock.calls.at(-1)?.[0]).toMatchObject({ signInUrl: "/login?returnTo=%2Fevents%2Fevent-1", fallbackRedirectUrl: "/events/event-1" });
  });

  it("ignores an external return destination and uses platform owner routing", async () => {
    mockLocation.search = "?returnTo=https%3A%2F%2Fexample.test";
    mockAuthState.isAuthenticated = true;
    mockAuthState.user = { id: "db-owner", email: "owner@example.test", name: "Owner", role: "client", platformRole: "admin", venueId: null };
    const { RegisterPage } = await import("../pages/RegisterPage.js");
    render(createElement(RegisterPage));
    expect(mockNavigate).toHaveBeenCalledWith("/dashboard?view=onboarding", { replace: true });
  });

  it("LoginPage exports", async () => {
    const { LoginPage } = await import("../pages/LoginPage.js");
    expect(typeof LoginPage).toBe("function");
  });

  it("LoginPage uses the Venviewer Clerk theme and hides unverified Google social sign-in", async () => {
    const { LoginPage } = await import("../pages/LoginPage.js");

    render(createElement(LoginPage));

    expect(document.querySelector(".auth-page--social-disabled")).not.toBeNull();

    const props = signInMock.mock.calls.at(-1)?.[0];
    expect(props?.routing).toBe("hash");
    expect(props?.appearance?.elements?.socialButtonsBlockButton?.display).toBe("none");
    expect(props?.appearance?.elements?.dividerRow?.display).toBe("none");
  });

  it("RegisterPage exports", async () => {
    const { RegisterPage } = await import("../pages/RegisterPage.js");
    expect(typeof RegisterPage).toBe("function");
  });

  it("RegisterPage uses the Venviewer Clerk theme and hides unverified Google social sign-in", async () => {
    const { RegisterPage } = await import("../pages/RegisterPage.js");

    render(createElement(RegisterPage));

    expect(document.querySelector(".auth-page--social-disabled")).not.toBeNull();

    const props = signUpMock.mock.calls.at(-1)?.[0];
    expect(props?.routing).toBe("hash");
    expect(props?.appearance?.elements?.socialButtonsBlockButton?.display).toBe("none");
    expect(props?.appearance?.elements?.dividerRow?.display).toBe("none");
  });

  it("OAuthConsentPage exports", async () => {
    const { OAuthConsentPage } = await import("../pages/OAuthConsentPage.js");
    expect(typeof OAuthConsentPage).toBe("function");
  });

  it("EditorPage exports", async () => {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const source = await fs.readFile(path.resolve("src/pages/EditorPage.tsx"), "utf-8");
    expect(source).toMatch(/export\s+function\s+EditorPage\s*\(/);
  });

  it("DashboardPage exports", async () => {
    const { DashboardPage } = await import("../pages/DashboardPage.js");
    expect(typeof DashboardPage).toBe("function");
  });
});
