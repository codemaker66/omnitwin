import { Component, lazy, Suspense, useEffect, useMemo, useState, type ComponentType, type ReactElement, type ReactNode } from "react";
import { useAuthStore } from "./stores/auth-store.js";
import { createBrowserRouter, Navigate, Outlet, useLocation, useMatches, useParams, type RouteObject } from "react-router-dom";
import { hasBeenToSignIn, hasLikelyClerkSession } from "./lib/clerk-session-hint.js";
import {
  CLIENT_SIDE_ROLES, COMMERCIAL_ROLES, hasRole, opensDashboard, opensDiary, VENUE_DAY_ROLES, VENUE_ROOM_ROLES, WORKSPACE_ROLES,
} from "./lib/role-capabilities.js";
import { CLIENT_HOME_ROUTE } from "./lib/role-routing.js";
import { ProtectedRoute } from "./components/auth/ProtectedRoute.js";
import { InternalEventRoute } from "./components/auth/InternalEventRoute.js";
import { RoleAwareRedirect } from "./components/auth/RoleAwareRedirect.js";
import { RouteArrival } from "./components/shared/RouteArrival.js";
import { PageOpening } from "./components/shared/PageOpening.js";
import { PlannerArrivalShell, PlannerSuspenseUnderlay } from "./components/editor/PlannerArrivalShell.js";
import { gaussianSplatsAvailable } from "./lib/splat-access.js";
import { lazyWithPreload, type AheadLoadable, type Preloadable } from "./lib/lazy-with-preload.js";
import { currentDeviceContext, deviceFormFactor } from "./lib/device-tier.js";
import { pictureAhead } from "./lib/picture-ahead.js";
import { bringCodeNow, hearPresses, installRouteIntent, isRouteCodeHandle, useCodeWhenIdle, type RouteCodeHandle } from "./lib/route-ahead.js";
import { NewPageTitle, NewPageTop } from "./lib/new-page.js";
import { onceDrawn } from "./lib/once-drawn.js";
import { plannerPictureOver } from "./lib/planner-picture.js";
import { installShortGlides } from "./lib/use-hash-target.js";
import { VisitContext, visitOf } from "./lib/visit.js";
import type { PlannerRouteAddress } from "./lib/planner-route-start.js";
import { fontBuildFor, fontStylesheetHrefs, type FontStylesheets } from "./lib/self-hosted-fonts.js";
import { SplatsWorkInProgressPage } from "./pages/SplatsWorkInProgressPage.js";
import { AmissingBookRedirect } from "./pages/AmissingBookRedirect.js";
import { installStaleChunkReload, loadAhead, loadOptional, underRouteErrorBoundary } from "./route-error-boundary.js";
import cockpitFontsHref from "./styles/fonts/cockpit.css?url";
import cockpitFontsFirefoxWindowsHref from "./styles/fonts/cockpit.firefox-windows.css?url";

// ---------------------------------------------------------------------------
// Application routes — punch list #16: every page is lazy-loaded so the
// initial download for non-editor routes (login, register, dashboard,
// hallkeeper) doesn't have to ship the entire Three.js + R3F + drei stack.
// The editor is the only route that needs the 3D bundle; pulling it eagerly
// for everyone was the dominant cause of the 1.5MB main chunk.
//
// The `then(m => ({ default: m.X }))` form lets each page keep its existing
// named export so no other consumer needs to change. ProtectedRoute stays
// static — it's tiny and runs the auth check before the lazy page mounts.
// Pages behind that check use lazyWithPreload so their chunk downloads while
// the check runs (see withClerk); the check alone still decides rendering.
//
// A page people reach by a link names its code on its route too (`opens`), so
// that reaching for the link asks for it, before the press (lib/route-ahead.ts).
// ---------------------------------------------------------------------------

// The cockpit and legacy pages set their type in Inter + Playfair Display;
// the homepage doesn't use either, so that stylesheet must not render-block
// the front door. cockpitImport() attaches it alongside the first chunk that
// actually needs it (font-display: swap keeps the first cockpit paint readable).
// Its link stands at the end of the body. Safari draws nothing new while a
// stylesheet in the head is on its way, and one in the body holds back only what
// stands behind it: pressed for on About, on a line of 9 Mbit/s, the planner's
// curtain came 1.5 seconds late there, for this 1 KB came after 1.2 MB of the
// planner's files (28 Dec 2026).
const COCKPIT_FONTS: FontStylesheets = {
  href: cockpitFontsHref,
  overrides: { "firefox-windows": cockpitFontsFirefoxWindowsHref },
};
const requestedStylesheets = new Set<string>();
function requestStylesheet(href: string): void {
  if (requestedStylesheets.has(href)) return;
  requestedStylesheets.add(href);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  document.body.append(link);
}
/** A family's self-hosted faces, with this browser's build appended last. */
function requestFonts(stylesheets: FontStylesheets): void {
  for (const href of fontStylesheetHrefs(stylesheets, fontBuildFor(navigator.userAgent))) requestStylesheet(href);
}
function cockpitImport<T>(factory: () => Promise<T>): Promise<T> {
  requestFonts(COCKPIT_FONTS);
  return factory();
}

const LoginPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/LoginPage.js").then((m) => ({ default: m.LoginPage }))),
);
const RegisterPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/RegisterPage.js").then((m) => ({ default: m.RegisterPage }))),
);
const OAuthConsentPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/OAuthConsentPage.js").then((m) => ({ default: m.OAuthConsentPage }))),
);
const ClerkRouteProvider = lazyWithPreload(() =>
  cockpitImport(() => import("./components/auth/ClerkRouteProvider.js").then((m) => ({ default: m.ClerkRouteProvider }))),
);
function askForSignInForm(): Promise<void> {
  return import("./components/auth/ClerkRouteProvider.js").then((provider) => { provider.requestSignInForm(); }).catch(() => undefined);
}
/** The sign-in form's own scripts, which come from Clerk's host rather than
 *  with a page of ours (components/auth/clerk-scripts.ts). They come ahead of
 *  the press only to a browser that has been to sign-in before; to any other,
 *  no sooner than the link goes down. The page asks for whatever is missing,
 *  and says so when it cannot be had. */
const SignInForm: AheadLoadable = {
  preload: () => { void askForSignInForm(); },
  preloadAhead: async (pressed = false) => { if (pressed || hasBeenToSignIn()) await loadAhead(askForSignInForm); },
};
/** The planner's code runs once its curtain has been drawn, and what is still to come of it is asked for behind the
 *  picture in it. So are its heavy files, by the page's own head as the app starts (lib/home-route-preload-plugin.ts). */
const EditorPage = lazyWithPreload(() => import("./pages/EditorPage.js").then((m) => ({ default: m.EditorPage })), async () => {
  requestFonts(COCKPIT_FONTS);
  await onceDrawn();
  await plannerPictureOver();
});
const ClientEventPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/ClientEventPage.js").then((m) => ({ default: m.ClientEventPage }))),
);
const RememberedNotesPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/RememberedNotesPage.js").then((m) => ({ default: m.RememberedNotesPage }))),
);
const ClientHomePage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/ClientHomePage.js").then((m) => ({ default: m.ClientHomePage }))),
);
const BlueprintPage = lazy(() =>
  cockpitImport(() => import("./pages/BlueprintPage.js").then((m) => ({ default: m.BlueprintPage }))),
);
const DemoShowcasePage = lazyWithPreload(() => import("./pages/demo/DemoShowcasePage.js").then(m => ({ default: m.DemoShowcasePage })));
const NotFoundPage = lazy(() => import("./pages/NotFoundPage.js").then((m) => ({ default: m.NotFoundPage })));
const DashboardPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/DashboardPage.js").then((m) => ({ default: m.DashboardPage }))),
);
const HallkeeperPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/HallkeeperPage.js").then((m) => ({ default: m.HallkeeperPage }))),
);
const HallkeeperRoomPlansPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/hallkeeper/HallkeeperRoomPlansPage.js").then((m) => ({ default: m.HallkeeperRoomPlansPage }))),
);
const HallkeeperGangwaysPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/hallkeeper/HallkeeperGangwaysPage.js").then((m) => ({ default: m.HallkeeperGangwaysPage }))),
);
// The board with the requests provider around it (DayBoardRoute.tsx).
const DayBoardRoute = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/hallkeeper/DayBoardRoute.js").then((m) => ({ default: m.DayBoardRoute }))),
);
const HallkeeperWalkthroughPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/hallkeeper/HallkeeperWalkthroughPage.js").then((m) => ({ default: m.HallkeeperWalkthroughPage }))),
);
const PrivacyPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/LegalPage.js").then((m) => ({ default: () => m.LegalPage({ type: "privacy" }) }))),
);
const TermsPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/LegalPage.js").then((m) => ({ default: () => m.LegalPage({ type: "terms" }) }))),
);
const AccessibilityPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/LegalPage.js").then((m) => ({ default: () => m.LegalPage({ type: "accessibility" }) }))),
);
const PricingPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/PricingPage.js").then((m) => ({ default: m.PricingPage }))),
);
const PricingRoute = lazyWithPreload(() =>
  import("./pages/SubscriptionsNotPublicPage.js").then((m) => ({ default: m.PricingRoute })),
);
const TradesHallVisualPage = lazy(() =>
  cockpitImport(() => import("./pages/TradesHallVisualPage.js").then((m) => ({ default: m.TradesHallVisualPage }))),
);
const TradesHouseLeafletPage = lazy(() =>
  import("./pages/TradesHouseLeafletPage.js").then((m) => ({ default: m.TradesHouseLeafletPage })),
);
const RoomsHomePage = lazyWithPreload(() =>
  // Fraunces, Newsreader and Geist (site.css): never the cockpit faces.
  import("./pages/RoomsHomePage.js").then((m) => ({ default: m.RoomsHomePage })),
);
const FrontDoorPicture = pictureAhead(() => import("./pages/RoomsHomePage.js").then((m) => m.frontDoorPicture()));
const RoomWalkPage = lazy(() =>
  cockpitImport(() => import("./pages/RoomWalkPage.js").then((m) => ({ default: m.RoomWalkPage }))),
);
const RoomCapturesPage = lazy(() =>
  cockpitImport(() => import("./pages/RoomCapturesPage.js").then((m) => ({ default: m.RoomCapturesPage }))),
);
const TradesHallAssetStatusPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/TradesHallAssetStatusPage.js").then((m) => ({ default: m.TradesHallAssetStatusPage }))),
);
const CaptureIntakePage = lazyWithPreload(() =>
  import("./pages/CaptureIntakePage.js").then((m) => ({ default: m.CaptureIntakePage })),
);
const ProposalPage = lazy(() =>
  cockpitImport(() => import("./pages/ProposalPage.js").then((m) => ({ default: m.ProposalPage }))),
);
const DepositReturnPage = lazy(() =>
  cockpitImport(() => import("./pages/DepositReturnPage.js").then((m) => ({ default: m.DepositReturnPage }))),
);
const ProposalPreviewPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/ProposalPreviewPage.js").then((m) => ({ default: m.ProposalPreviewPage }))),
);
const SupplierPortalPage = lazy(() =>
  cockpitImport(() => import("./pages/SupplierPortalPage.js").then((m) => ({ default: m.SupplierPortalPage }))),
);
const PlanViewPage = lazy(() =>
  cockpitImport(() => import("./pages/PlanViewPage.js").then((m) => ({ default: m.PlanViewPage }))),
);
const SheetCheckPage = lazy(() =>
  cockpitImport(() => import("./pages/SheetCheckPage.js").then((m) => ({ default: m.SheetCheckPage }))),
);
const GuestListPage = lazy(() =>
  cockpitImport(() => import("./pages/GuestListPage.js").then((m) => ({ default: m.GuestListPage }))),
);
const GuestPaperPage = lazy(() =>
  cockpitImport(() => import("./pages/GuestPaperPage.js").then((m) => ({ default: m.GuestPaperPage }))),
);
const OpsHandoffPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/OpsHandoffPage.js").then((m) => ({ default: m.OpsHandoffPage }))),
);
const EventDayOpsPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/EventDayOpsPage.js").then((m) => ({ default: m.EventDayOpsPage }))),
);
const EventArchitectPage = lazyWithPreload(() =>
  import("./pages/EventArchitectPage.js").then((m) => ({ default: m.EventArchitectPage })),
);
const FreshPage = lazyWithPreload(() =>
  // The about-and-enquiry page: never triggers the cockpit font load.
  import("./pages/fresh/FreshPage.js").then((m) => ({ default: m.FreshPage })),
);
const AboutPicture = pictureAhead(() => import("./pages/fresh/FreshPage.js").then((m) => m.aboutPicture()));
const TwinPage = lazyWithPreload(() =>
  cockpitImport(() => import("./pages/TwinPage.js").then((m) => ({ default: m.TwinPage }))),
);
const DiaryBoardPage = lazyWithPreload(() =>
  import("./pages/diary/DiaryBoardPage.js").then((m) => ({ default: m.DiaryBoardPage })),
);
// The staff pages' persistent shell (roadmap N2): one header under every
// staff page, drawn once.
const PersistentStaffShell = lazyWithPreload(() =>
  cockpitImport(() => import("./components/dashboard/DashboardLayout.js").then((m) => ({ default: m.PersistentStaffShell }))),
);

function LoadingFallback(): ReactElement {
  return <RouteArrival />;
}

function withSuspense(node: ReactElement): ReactElement {
  return <Suspense fallback={<LoadingFallback />}>{node}</Suspense>;
}

function withSplatAccess(node: ReactElement): ReactElement {
  return gaussianSplatsAvailable() ? withSuspense(node) : <SplatsWorkInProgressPage />;
}

/** Requests route code while rendering, before any lazy provider or guard below resolves. */
function PreloadRouteCode({ code, children }: {
  readonly code: readonly Preloadable[];
  readonly children: ReactElement;
}): ReactElement {
  for (const chunk of code) chunk.preload();
  return children;
}

// A page nested in the provider and a guard used to request its chunk only
// after the provider chunk, Clerk and /auth/me had all resolved. Naming the
// page here requests the provider chunk and then the page chunk as soon as the
// route matches — the same order, so the same stylesheet order, as before. The
// guard inside alone still decides whether the page renders or fetches.
function withClerk(node: ReactElement, ...page: readonly Preloadable[]): ReactElement {
  return withSuspense(
    <PreloadRouteCode code={[ClerkRouteProvider, ...page]}><ClerkRouteProvider>{node}</ClerkRouteProvider></PreloadRouteCode>,
  );
}

/** The code a route opens with, for whoever reaches for a link to it
 *  (lib/route-ahead.ts) and, on the staff pages, for the shell (below). */
function opens(...code: readonly AheadLoadable[]): { readonly handle: RouteCodeHandle } {
  return { handle: { code } };
}

/** Asks for Clerk's code, the shell's and the matched staff page's at once, as
 *  withClerk does for a page of its own, so the page's chunk never waits for
 *  the provider's. The parent route names the first two, its child the page. */
function PreloadStaffRoute({ children }: { readonly children: ReactElement }): ReactElement {
  for (const { handle } of useMatches()) {
    if (isRouteCodeHandle(handle)) for (const code of handle.code) code.preload();
  }
  return children;
}

/**
 * The staff pages' parent route (roadmap N2). A workspace member or platform
 * admin gets the persistent shell. Until someone is signed in, and for anyone
 * else, each page's own guard shows its states or sends them to sign in, and
 * a page it admits wears its own layout, as it always has; none of them waits
 * for the shell's code.
 */
function StaffShellRoute(): ReactElement {
  const member = useAuthStore((state) => state.user !== null
    && (state.user.platformRole === "admin" || hasRole(WORKSPACE_ROLES, state.user.role)));
  if (!member) return withSuspense(<Outlet />);
  return <><StaffPagesAhead /><PersistentStaffShell /></>;
}

/** Asks what a staff page will ask first, as its link goes down
 *  (lib/staff-questions-ahead.ts). Comes with the staff pages' own code. */
const StaffQuestions: AheadLoadable = {
  preload: () => { void StaffQuestions.preloadAhead(); },
  preloadAhead: async () => {
    const questions = await loadAhead(() => import("./lib/staff-questions-ahead.js")).catch(() => null);
    if (questions !== null) hearPresses(questions.askStaffPageAhead);
  },
};

/** The staff pages a person moves between all day, for useCodeWhenIdle: the
 *  ones their role may open, the desks' first. */
function useStaffPagesAhead(): readonly AheadLoadable[] {
  const user = useAuthStore((state) => state.user);
  return useMemo(() => {
    if (user === null) return [];
    const platform = user.platformRole === "admin";
    return [
      StaffQuestions,
      ...(opensDashboard(user) ? [DashboardPage] : []),
      ...(opensDiary(user) ? [DiaryBoardPage] : []),
      ...(platform || hasRole(VENUE_DAY_ROLES, user.role) ? [DayBoardRoute] : []),
      ...(platform || hasRole(VENUE_ROOM_ROLES, user.role) ? [HallkeeperPage] : []),
    ];
  }, [user]);
}

/** Stands on a page whose visitors mostly go on to these places: once the page
 *  has finished, their code comes too, so that the first move to each needs
 *  only its data. A finger gives no sign before it presses, so on a phone this
 *  is the only head start there is. It may stand while pages change, as the staff
 *  shell does and a sheet from which another room's is opened: each address then
 *  has the list anew. By its key and not its path, since the dashboard's desks
 *  differ only behind the question mark. */
function CodeAhead({ code }: { readonly code: readonly AheadLoadable[] }): null {
  const { key } = useLocation();
  useCodeWhenIdle(code, key);
  return null;
}

function StaffPagesAhead(): ReactElement {
  return <CodeAhead code={useStaffPagesAhead()} />;
}

/** Whatever goes wrong in something nobody can see costs only itself. */
class Unseen extends Component<{ readonly children: ReactNode }, { readonly failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { readonly failed: boolean } { return { failed: true }; }
  override render(): ReactNode { return this.state.failed ? null : this.props.children; }
}

/** CodeAhead for a public page that offers "Log in". After the code, a browser
 *  that has been to sign-in before gets Clerk itself ready, which is most of
 *  what its form waits for; to any other, Clerk is not mentioned. */
function PublicPagesAhead({ code }: { readonly code: readonly AheadLoadable[] }): ReactElement | null {
  const [SignInAhead, setSignInAhead] = useState<ComponentType | null>(null);
  const all = useMemo((): readonly AheadLoadable[] => {
    const signIn = async (): Promise<void> => {
      if (!hasBeenToSignIn()) return;
      const provider = await loadAhead(() => import("./components/auth/ClerkRouteProvider.js")).catch(() => null);
      if (provider !== null) setSignInAhead(() => provider.SignInAhead);
    };
    return [...code, { preload: () => { void signIn(); }, preloadAhead: signIn }];
  }, [code]);
  useCodeWhenIdle(all);
  return SignInAhead === null ? null : <Unseen><SignInAhead /></Unseen>;
}

/** Whether the browser has given this document back as it was left, as on the way back from the planner. */
let givenBack = false;
window.addEventListener("pageshow", (event) => { givenBack ||= event.persisted; });
/** About's photograph by itself, on a phone. The planner comes by itself there too, once the page is quiet, and a press
 *  on About then waited behind one of its files of 0.4 MB for this 0.1. Elsewhere it comes as someone reaches for the link.
 *  Not on the way back from the planner: its files have been asked for by then, and a second press on Plan waited behind
 *  this instead, half a second on a weak line. */
const AboutPictureOnAPhone: AheadLoadable = {
  ...AboutPicture,
  preloadAhead: async () => { if (!givenBack && deviceFormFactor(currentDeviceContext()) === "phone") await AboutPicture.preloadAhead(); },
};
/** The code of the about page and of signing in, 45 KB. The front door asks for its pictures of the rooms, 0.4 MB on a phone, once
 *  this is here: pressed while those were coming, "Log in" waited 1.1 to 1.9 seconds on a weak line. */
const BEFORE_THE_ROOMS: readonly AheadLoadable[] = [FreshPage, ClerkRouteProvider, LoginPage];
const bringCodeBeforeTheRooms = (): Promise<void> => bringCodeNow(BEFORE_THE_ROOMS);
/** For whoever goes down the front door: with that code, what the links at its foot open, 25 KB. The pictures on the way there, 0.6 MB
 *  on a phone, are asked for once all of it is here: on a weak line a press on "Privacy" waited 2.4 seconds behind them. */
const bringCodeOfTheFoot = (): Promise<void> => bringCodeNow([...BEFORE_THE_ROOMS, PrivacyPage]);
/** From the front door: these, and once it has finished the privacy policy with the two pages that share its code, and About's
 *  photograph behind all code (the planner has a way of its own, lib/planner-intent.ts). */
const FROM_THE_FRONT_DOOR: readonly AheadLoadable[] = [...BEFORE_THE_ROOMS, PrivacyPage, AboutPictureOnAPhone];
/** From the about page, for someone who came straight to it: the rooms and
 *  signing in, as its header offers. */
const FROM_THE_ABOUT_PAGE: readonly AheadLoadable[] = [RoomsHomePage, ClerkRouteProvider, LoginPage];
/** They go before that page's photographs of the rooms, as on the front door. */
const bringCodeFromTheAboutPage = (): Promise<void> => bringCodeNow(FROM_THE_ABOUT_PAGE);
/** From an event's sheet, which stands outside the staff shell: back to the day. */
const FROM_A_SHEET: readonly AheadLoadable[] = [StaffQuestions, PersistentStaffShell, DayBoardRoute];

/** A staff page under the persistent shell: its guard and page open beneath
 *  the header, which stays as the pages change. */
function staffPage(path: string, page: AheadLoadable, node: ReactElement): RouteObject {
  return { path, ...opens(page), element: node };
}

// Planner routes stay Clerk-free for guests (no script cost) but mount the
// provider for returning signed-in users, whose staff surfaces (the
// layout-timeline dock, phase-snapshot freeze, review submit) call
// authenticated endpoints. Detection is cookie-only — see
// lib/clerk-session-hint.ts for the full rationale.
export function PlannerAuthBoundary({ children, page }: {
  readonly children: ReactElement;
  /** The lazy planner page; requested now rather than after the provider. */
  readonly page?: Preloadable;
}): ReactElement {
  const hasHydratedSession = useAuthStore((state) => state.isAuthenticated || state.user !== null || state.accessStatus !== "signed_out");
  // Looked at again when somebody signed out here comes back from signing in in another tab (lib/sign-in-elsewhere.ts).
  useAuthStore((state) => state.accessRetry);
  const needsClerk = hasHydratedSession || hasLikelyClerkSession();
  if (page !== undefined) {
    // Provider first, as the nested imports used to order it for signed-in
    // planners; a guest renders the page at once, so this changes nothing.
    if (needsClerk) ClerkRouteProvider.preload();
    page.preload();
  }

  useEffect(() => {
    if (needsClerk) return;
    // No Clerk bridge mounts for guests, so this boundary must settle their
    // initial loading state. Recheck before writing: never clear a session
    // that hydrated after render, and leave membership decisions to Clerk.
    const current = useAuthStore.getState();
    if (!hasLikelyClerkSession() && !current.isAuthenticated && current.user === null && current.accessStatus === "signed_out" && current.isLoading) {
      current.setLoading(false);
    }
  }, [needsClerk]);

  if (!needsClerk) return children;
  return <ClerkRouteProvider>{children}</ClerkRouteProvider>;
}

/** Starts the planner's first reads from its address (T-685). The module is a
 *  small chunk of its own, so the front door's entry does not carry it. Here
 *  it is optional code (loadOptional): a chunk that will not load costs no
 *  reload. The planner's page needs the same chunk for a saved plan's room
 *  (startHallOf) and answers for it like any other of its own. */
function requestPlannerStart(address: PlannerRouteAddress, page: AheadLoadable): void {
  void loadOptional(() => import("./lib/planner-route-start.js"))
    .then((start) => { start.startPlannerRoute(address, () => page.preloadAhead()); })
    .catch(() => undefined);
}

/**
 * A planner route. As it matches, the bootstrap's public reads start beside
 * the page's code (PlannerAuthBoundary) instead of after that code has
 * arrived and run. Called in render, as page.preload() is: the page suspends
 * the first render, so an effect would wait for the very code this overlaps.
 */
export function PlannerRoute({ page, children }: {
  readonly page: AheadLoadable;
  readonly children: ReactElement;
}): ReactElement {
  const { code, venueSlug } = useParams();
  const { search } = useLocation();
  requestPlannerStart({ code, venueSlug, search }, page);
  return <PlannerAuthBoundary page={page}>{children}</PlannerAuthBoundary>;
}

function withPlannerAuth(node: ReactElement, page: AheadLoadable, fallback?: ReactElement): ReactElement {
  const boundary = <PlannerRoute page={page}>{node}</PlannerRoute>;
  return fallback !== undefined
    ? <Suspense fallback={fallback}>{boundary}</Suspense>
    : withSuspense(boundary);
}

// ---------------------------------------------------------------------------
// Dev-only fixture routes.
//
// These two render internal engineering fixtures with no client-facing value:
// /dev/splat-fixture is the native Three r186 Gaussian smoke probe (it writes a
// `window.__splatFixture` bridge for headless checks), and /dev/evidence-chips
// is the CARD A4 storybook of every chip state. Both were reachable in
// production — `venviewer.com/dev/splat-fixture` returned 200 — because they
// were registered with a plain withSuspense() and no guard.
//
// They are declared inside this function, not at module scope, so the gate is
// a *build-time* one rather than a runtime redirect: Vite replaces
// `import.meta.env.DEV` with the literal `false` in every production build,
// Rollup folds `false ? devFixtureRoutes() : []` to `[]`, and the now-unused
// function — with the two dynamic import()s inside it — is tree-shaken before
// chunking. The production bundle therefore emits no SplatFixturePage or
// EvidenceChipFixturePage chunk at all, and the paths fall through to the `*`
// route at the bottom of the table. Keeping the lazy() calls at module scope
// would defeat this: Rollup cannot prove a top-level lazy(...) call is
// side-effect free, so it would retain the declarations and still emit both
// chunks.
//
// Called once, at module evaluation — never during render — so each lazy
// component keeps a stable identity for the life of the app.
// ---------------------------------------------------------------------------
function devFixtureRoutes(): readonly RouteObject[] {
  const SplatFixturePage = lazy(() =>
    cockpitImport(() => import("./pages/SplatFixturePage.js").then((m) => ({ default: m.SplatFixturePage }))),
  );
  const EvidenceChipFixturePage = lazy(() =>
    import("./pages/EvidenceChipFixturePage.js").then((m) => ({ default: m.EvidenceChipFixturePage })),
  );
  const TimeMachineFixturePage = lazy(() =>
    import("./pages/TimeMachineFixturePage.js").then((m) => ({ default: m.TimeMachineFixturePage })),
  );
  const GrandHallLabPage = lazy(() =>
    cockpitImport(() => import("./pages/GrandHallLabPage.js").then((m) => ({ default: m.GrandHallLabPage }))),
  );
  const SurveyedRoomLabPage = lazy(() =>
    cockpitImport(() => import("./pages/SurveyedRoomLabPage.js").then((m) => ({ default: m.SurveyedRoomLabPage }))),
  );
  const FurnitureLabPage = lazy(() =>
    cockpitImport(() => import("./pages/FurnitureLabPage.js").then((m) => ({ default: m.FurnitureLabPage }))),
  );
  const PlannerLabPage = lazy(() =>
    cockpitImport(() => import("./pages/PlannerLabPage.js").then((m) => ({ default: m.PlannerLabPage }))),
  );
  // Through cockpitImport, as the planner itself loads: its Inter comes with it.
  const PlannerChromeFixturePage = lazy(() =>
    cockpitImport(() => import("./pages/PlannerChromeFixturePage.js").then((m) => ({ default: m.PlannerChromeFixturePage }))),
  );

  return [
    {
      // T-671 slice 4: every shared primitive of the planner's new chrome over
      // a room (`?bg=` a same-origin frame), for review and the contrast audit.
      path: "/dev/planner-chrome",
      element: withSuspense(<PlannerChromeFixturePage />),
    },
    {
      // Dev smoke route for T-087: proves the production renderer stack imports
      // the first-party Three.js r186 Gaussian addon and its native renderer.
      path: "/dev/splat-fixture",
      element: withSuspense(<SplatFixturePage />),
    },
    {
      // CARD A4 fixture: every evidence-chip state and provenance badge on one
      // page, for visual regression and manual review of the chip grammar.
      path: "/dev/evidence-chips",
      element: withSuspense(<EvidenceChipFixturePage />),
    },
    {
      // G4 fixture: the Time Machine in real lens chrome on a seeded trail,
      // anchored vs unanchored. The populated state is unreachable from a
      // guest draft, so this is where it gets reviewed.
      path: "/dev/time-machine",
      element: withSuspense(<TimeMachineFixturePage />),
    },
    {
      // The Grand Hall's real-time room in every mood and view, posed by a
      // window bridge for headless visual review.
      path: "/dev/grand-hall",
      element: withSuspense(<GrandHallLabPage />),
    },
    {
      // One surveyed room drawn by the room-driven path from a public folder
      // (`?base=<folder>&r=<revision>`), posed by a window bridge for review.
      path: "/dev/surveyed-room",
      element: withSuspense(<SurveyedRoomLabPage />),
    },
    {
      // The crafted furniture beside the supplied models it replaces, in the
      // hall's light, posed by a window bridge for headless visual review.
      path: "/dev/furniture",
      element: withSuspense(<FurnitureLabPage />),
    },
    {
      // The planner's own scene in the Grand Hall with a furnished layout and
      // no backend, for looking at the room and measuring its frames.
      path: "/dev/planner-lab",
      element: withSuspense(<PlannerLabPage />),
    },
  ];
}

function OnboardRedirect(): ReactElement {
  const location = useLocation();
  return <Navigate to={`/register${location.search}`} replace />;
}

// A stale chunk's preload failing after a deploy reloads the page once, after
// the app's own server has answered (route-error-boundary.tsx). The import
// itself rejects, and the route boundary below takes the rest.
if (typeof window !== "undefined") installStaleChunkReload(window);

/** What stands around every page. While it does, reaching for a link to any
 *  page in the table below asks for that page's code (lib/route-ahead.ts). */
function AppFrame(): ReactElement {
  const visit = visitOf(useLocation());
  useEffect(() => installRouteIntent(router.routes), []);
  useEffect(() => installShortGlides(), []);
  return (
    <VisitContext.Provider value={visit}>
      <NewPageTop router={router} />
      <PlannerArrivalShell />
      <NewPageTitle />
      <PageOpening router={router} />
    </VisitContext.Provider>
  );
}

// Every route under one root whose error boundary shows the recovery screen
// and reports to Sentry, instead of React Router's raw error page.
export const router = createBrowserRouter(underRouteErrorBoundary([
  {
    path: "/work-in-progress",
    element: <SplatsWorkInProgressPage />,
  },
  {
    path: "/splats/*",
    element: <SplatsWorkInProgressPage />,
  },
  {
    // T-616, Blake's decision of 26 September 2026: the older home page
    // designs leave public addresses. The owner decided on 28 December 2026
    // that their code goes too (T-1137). The Rite (/landing), Spotlight
    // (/welcome) and the Living Hall (/living-hall) redirect to the one front
    // door at `/`, so a stale bookmark still lands on a real page.
    path: "/landing",
    element: <Navigate to="/" replace />,
  },
  {
    // An internal sales deck that was public and crawlable: Venviewer's own
    // administrators only now. A venue's administrator is a customer.
    path: "/demo",
    element: withClerk(
      <ProtectedRoute requiredPlatformRole="admin">
        <DemoShowcasePage />
      </ProtectedRoute>,
      DemoShowcasePage,
    ),
  },
  {
    path: "/welcome",
    element: <Navigate to="/" replace />,
  },
  {
    // /fresh survives as the about-and-enquiry page the front door links to;
    // it renders the same composer as `/` (pages/fresh/FreshEnquiry.tsx).
    path: "/fresh",
    ...opens(FreshPage, AboutPicture),
    element: withSuspense(<><FreshPage onHeroSettled={bringCodeFromTheAboutPage} /><PublicPagesAhead code={FROM_THE_ABOUT_PAGE} /></>),
  },
  {
    path: "/living-hall",
    element: <Navigate to="/" replace />,
  },
  {
    path: "/login",
    ...opens(ClerkRouteProvider, LoginPage, SignInForm),
    element: withClerk(<LoginPage />, LoginPage, SignInForm),
  },
  {
    path: "/register",
    ...opens(ClerkRouteProvider, RegisterPage, SignInForm),
    element: withClerk(<RegisterPage />, RegisterPage, SignInForm),
  },
  {
    // Clerk OAuth application consent screen. Keep this route minimal:
    // no app nav, no account menu, and no custom consent logic that can
    // hide scopes, redirect warnings, or the deny action.
    path: "/oauth-consent",
    element: withClerk(<OAuthConsentPage />, OAuthConsentPage),
  },
  {
    // Temporary acquisition path until a dedicated billing/onboarding flow lands.
    // Pricing CTAs must not fall through to the homepage.
    path: "/onboard",
    element: <OnboardRedirect />,
  },
  {
    // `/editor` is the URL Trades Hall already shares publicly (on flyers,
    // on their own website, in email signatures), so it must land somewhere
    // real: the front door, rather than a second copy of it (T-616). The
    // planner itself moved to `/plan` (below).
    path: "/editor",
    element: <Navigate to="/" replace />,
  },
  {
    // `/plan` is the new home of the planner app. `/editor` used to live
    // here; it now redirects to the front door. Takes optional configId for
    // deep-link.
    path: "/plan",
    element: withPlannerAuth(<EditorPage />, EditorPage, <PlannerSuspenseUnderlay />),
  },
  {
    // The `:code` param matches either a legacy UUID or a guest shortcode.
    // No loader here — EditorPage reads `params.code` directly and treats
    // it as the configId. UUID→canonical redirect is not applied at load
    // time (user stays on whatever URL they visited); the resolver still
    // runs server-side for /api/layouts/resolve calls if anything else
    // needs canonical lookups. Dropping the loader keeps E2E tests fast
    // (they don't mock /api/layouts/resolve) and removes a single point
    // of failure when the API is unreachable.
    path: "/plan/:code",
    element: withPlannerAuth(<EditorPage />, EditorPage, <PlannerSuspenseUnderlay />),
  },
  {
    // 2D top-down blueprint editor. Mounted alongside the 3D planner — both
    // views share the same underlying scene data; the blueprint is the
    // planner's flat-paper draft, the 3D view is the spatial walkthrough.
    // Takes optional configId for deep-link.
    path: "/blueprint",
    element: withSuspense(<BlueprintPage />),
  },
  {
    path: "/blueprint/:configId",
    element: withSuspense(<BlueprintPage />),
  },
  {
    // Venue-scoped planner entry (B2). Opt-in multi-venue routing — when a
    // known slug is present, EditorPage opens that venue's spaces instead of
    // defaulting to the first venue. Unknown or unauthorized slugs show an
    // explicit safe state. When a SaaS onboarding flow lands, this becomes
    // the primary URL; `/plan` stays as the single-tenant shortcut for the
    // flagship customer.
    path: "/v/:venueSlug/plan",
    element: withPlannerAuth(<EditorPage />, EditorPage, <PlannerSuspenseUnderlay />),
  },
  {
    // The staff pages share one shell (roadmap N2): the header is drawn once
    // and stays while the pages beneath it change. Each page keeps its own
    // guard, which alone decides whether it renders or fetches.
    ...opens(ClerkRouteProvider, PersistentStaffShell),
    element: withSuspense(
      <PreloadStaffRoute>
        <ClerkRouteProvider><StaffShellRoute /></ClerkRouteProvider>
      </PreloadStaffRoute>,
    ),
    children: [
      // The header's Hallkeeper link: forwarded under the shell, so the
      // header stays on the way to the Day Board.
      { path: "/hallkeeper", ...opens(DayBoardRoute), element: <Navigate to="/hallkeeper/today" replace /> },
      // The workflow walkthrough is a FICTIONAL demonstration (Hillside House),
      // so it moved under /dev, admin-only (Lane 6's hand-off, PR #21; Blake's
      // decision of 26 September 2026). The old address forwards there, so a
      // link Blake presented from still opens it for an admin, and nobody lands
      // on a hallkeeper sheet for a configuration called "walkthrough".
      { path: "/hallkeeper/walkthrough", element: <Navigate to="/dev/hallkeeper-walkthrough" replace /> },
      // The Day Board (Day Board S1): the hallkeeper's live view of today —
      // a projection of GET /calendar with the countdown/LIVE/exception state
      // machine. v7 route ranking prefers this static segment to
      // /hallkeeper/:configId.
      staffPage("/hallkeeper/today", DayBoardRoute,
        <ProtectedRoute allowedRoles={VENUE_DAY_ROLES}><DayBoardRoute /></ProtectedRoute>),
      staffPage("/hallkeeper/rooms", HallkeeperRoomPlansPage,
        <ProtectedRoute allowedRoles={VENUE_ROOM_ROLES}><HallkeeperRoomPlansPage /></ProtectedRoute>),
      // The tight gangways of a layout that waits, for whoever sets its room.
      // /hallkeeper/:configId is the setup sheet, which is of an approved one.
      staffPage("/hallkeeper/gangways/:configId", HallkeeperGangwaysPage,
        <ProtectedRoute allowedRoles={VENUE_DAY_ROLES}><HallkeeperGangwaysPage /></ProtectedRoute>),
      staffPage("/dev/hallkeeper-walkthrough", HallkeeperWalkthroughPage,
        <ProtectedRoute requiredPlatformRole="admin"><HallkeeperWalkthroughPage /></ProtectedRoute>),
      // The Diary Board (T-493): staff/admin move bookings; hallkeeper reads.
      // The API enforces the same write split server-side.
      staffPage("/diary", DiaryBoardPage,
        <ProtectedRoute admits={opensDiary}><DiaryBoardPage /></ProtectedRoute>),
      staffPage("/dashboard", DashboardPage,
        <ProtectedRoute admits={opensDashboard}><DashboardPage /></ProtectedRoute>),
      staffPage("/ops/handoff/:handoffPackId", OpsHandoffPage,
        <ProtectedRoute allowedRoles={VENUE_ROOM_ROLES}><OpsHandoffPage /></ProtectedRoute>),
      staffPage("/ops/events/:eventId", EventDayOpsPage,
        <InternalEventRoute><EventDayOpsPage /></InternalEventRoute>),
      staffPage("/event-architect", EventArchitectPage,
        <InternalEventRoute><EventArchitectPage /></InternalEventRoute>),
      staffPage("/event-architect/runs/:runId", EventArchitectPage,
        <InternalEventRoute><EventArchitectPage /></InternalEventRoute>),
      staffPage("/dev/capture-intake", CaptureIntakePage,
        <ProtectedRoute allowedRoles={["admin"]} requiredPlatformRole="admin"><CaptureIntakePage /></ProtectedRoute>),
      // The older, room-level register of scans. Kept to look things up.
      staffPage("/dev/assets/rooms", TradesHallAssetStatusPage,
        <ProtectedRoute allowedRoles={["admin"]} requiredPlatformRole="admin"><TradesHallAssetStatusPage /></ProtectedRoute>),
    ],
  },
  {
    // Hallkeeper sheets expose PII (enquiry contact details, event info) and
    // the API enforces auth on both /data and /sheet endpoints. The frontend
    // route guard matches that policy — unauthenticated users redirect to
    // /login rather than hitting the page and getting a 401 from the fetch.
    path: "/hallkeeper/:configId",
    ...opens(ClerkRouteProvider, HallkeeperPage),
    element: withClerk(
      <ProtectedRoute allowedRoles={VENUE_ROOM_ROLES}>
        <HallkeeperPage />
        <CodeAhead code={FROM_A_SHEET} />
      </ProtectedRoute>,
      HallkeeperPage,
    ),
  },
  {
    // The client's own home (fix-first 12): where a client or planner lands
    // after sign-in — their events, their plans, or what will appear there.
    path: CLIENT_HOME_ROUTE,
    ...opens(ClerkRouteProvider, ClientHomePage),
    element: withClerk(
      <ProtectedRoute allowedRoles={CLIENT_SIDE_ROLES}>
        <ClientHomePage />
      </ProtectedRoute>,
      ClientHomePage,
    ),
  },
  {
    path: "/events/:eventId",
    ...opens(ClerkRouteProvider, ClientEventPage),
    element: withClerk(
      <ProtectedRoute>
        <ClientEventPage />
      </ProtectedRoute>,
      ClientEventPage,
    ),
  },
  {
    // A client's remembered allergy notes ("ask once, then remember"): see
    // and remove them at any time. The API answers for the signed-in account
    // only, so any signed-in role may open it; staff simply have none.
    path: "/account/allergy-notes",
    ...opens(ClerkRouteProvider, RememberedNotesPage),
    element: withClerk(
      <ProtectedRoute>
        <RememberedNotesPage />
      </ProtectedRoute>,
      RememberedNotesPage,
    ),
  },
  {
    // The Venviewer subscription page. Admin-only until billing exists
    // (Blake, 26 September 2026): it sells a tier nothing can yet bill, so it
    // is off the sitemap and the crawl (robots.txt). Everyone else reads a
    // plain page saying subscriptions are not yet public, with a person to
    // write to, instead of a sign-in wall (fix-first item 19). Like the
    // planner, a visitor with no sign-in cookie never loads Clerk here.
    path: "/pricing",
    ...opens(PricingRoute),
    element: withSuspense(
      <PlannerAuthBoundary>
        <PricingRoute admin={<PricingPage />} />
      </PlannerAuthBoundary>,
    ),
  },
  {
    // T-483 campaign preview. This is venue collateral and deliberately
    // remains separate from the T-091 captured-runtime evidence routes.
    path: "/trades-house",
    element: <Navigate to="/trades-house/leaflet" replace />,
  },
  {
    path: "/trades-hall-leaflet",
    element: <Navigate to="/trades-house/leaflet" replace />,
  },
  // /dev/splat-fixture and /dev/evidence-chips — dev builds only. In a
  // production build this spread is a literal empty array and both paths fall
  // through to the `*` route below. See devFixtureRoutes() for why the lazy()
  // calls live inside that function.
  ...(import.meta.env.DEV ? devFixtureRoutes() : []),
  {
    // Founder hold: local development only, including the internal viewer.
    path: "/dev/trades-hall-visual",
    element: withSplatAccess(<TradesHallVisualPage />),
  },
  {
    path: "/trades-house/leaflet",
    element: withSuspense(<TradesHouseLeafletPage />),
  },
  {
    path: "/trades-house/discover-your-craft",
    element: <AmissingBookRedirect />,
  },
  {
    // Keep existing shared/printed quiz links opening the standalone game.
    path: "/quiz",
    element: <AmissingBookRedirect />,
  },
  {
    // Room captures — the internal review console for every staged XGRIDS
    // capture, all rooms, whatever their alignment. Anyone with the address
    // can open it, with no sign-in and no role, where withSplatAccess lets
    // captures be shown at all. That says nothing about a room's alignment:
    // /room/:roomSlug below opens a room only when data/room-walk-exposure.ts
    // says its walk box can hold it.
    // Placed above /venues/:venueSlug/rooms/:roomSlug so it can never fall
    // through to the retired showcase address.
    path: "/venues/:venueSlug/captures/:roomSlug?",
    element: withSplatAccess(<RoomCapturesPage />),
  },
  {
    // Short internal door to the same room, for typing and sharing in ops.
    path: "/captures/:roomSlug?",
    element: withSplatAccess(<RoomCapturesPage />),
  },
  {
    // Public room walkthrough — where a poster on the front door leads.
    // Streams one room; the front door never streams eight at once. Rooms
    // closed in data/room-walk-exposure.ts render a closed door, not a scene.
    path: "/room/:roomSlug",
    element: withSplatAccess(<RoomWalkPage />),
  },
  {
    // Public walkable twin (Twin Phase 1). Placed above the room showcase
    // route so /venues/:venueSlug/twin can never fall through to the
    // :roomSlug matcher. The R3F viewer is its own lazy chunk behind this
    // page shell; marketing routes never pay for Three.js.
    path: "/venues/:venueSlug/twin",
    ...opens(TwinPage),
    element: withSuspense(<TwinPage />),
  },
  {
    // Memorable public entry to the flagship walkthrough — printable,
    // sayable on the phone, and the address bar KEEPS this short URL
    // (TwinPage defaults to the flagship venue when no :venueSlug).
    // /twin is NOT usable here: that path proxies the tile bucket.
    path: "/tour",
    ...opens(TwinPage),
    element: withSuspense(<TwinPage />),
  },
  {
    // The old public room showcase, retired with the older home pages (T-616):
    // it was linked from nowhere and only ever rendered the API's fallback
    // copy. The rooms live on `/` (the rail, the capacity table and the
    // composer) and at /room/:roomSlug. The owner decided on 28 December 2026
    // that the page's code goes too (T-1137).
    path: "/venues/:venueSlug/rooms/:roomSlug",
    element: <Navigate to="/" replace />,
  },
  {
    // Client-facing proposal share link (T-427 phase 3). Public — the share
    // code is the capability; the page renders only the client-safe shape.
    path: "/proposal/:shareCode",
    element: withSuspense(<ProposalPage />),
  },
  {
    // Commercial-spine share token route. Public — the token is resolved by
    // the API through a stored hash and returns only client-safe proposal data.
    path: "/proposal-share/:token",
    element: withSuspense(<ProposalPage />),
  },
  {
    // Back from Stripe's payment page (Plan 19 L5). Public, and carries no
    // share token: the tab that left kept it and returns to the proposal.
    path: "/deposit-return",
    element: withSuspense(<DepositReturnPage />),
  },
  {
    // Preview as the client (roadmap X1): the venue's commercial team reads a
    // proposal's latest version as its client would, without the staff
    // header, and the API never counts it as the link being opened.
    path: "/proposal-preview/:proposalId",
    element: withClerk(
      <ProtectedRoute allowedRoles={COMMERCIAL_ROLES}>
        <ProposalPreviewPage />
      </ProtectedRoute>,
      ProposalPreviewPage,
    ),
  },
  {
    // Supplier coordination share token route. Public — the token is resolved
    // by the API through a stored hash and returns only supplier-scoped data.
    path: "/supplier-share/:token",
    element: withSuspense(<SupplierPortalPage />),
  },
  {
    // A visitor's plan through a view-only link (fix-first item 11). Public —
    // the token is resolved by the API through a stored hash, reads only, and
    // never reveals the plan's id or planner address.
    path: "/plan-view/:token",
    element: withSuspense(<PlanViewPage />),
  },
  {
    // The planner's guest list (the planner's kit). Private to the device and
    // behind ?kit=on: the page is the not-found page until that is given.
    path: "/plan/:code/guests",
    element: withSuspense(<GuestListPage />),
  },
  {
    path: "/plan/:code/guests/paper",
    element: withSuspense(<GuestPaperPage />),
  },
  {
    // The page a printed hallkeeper sheet's QR code opens. Public — it answers
    // only whether that copy is current, never with anything from the sheet.
    path: "/sheet-check",
    element: withSuspense(<SheetCheckPage />),
  },
  {
    path: "/privacy",
    ...opens(PrivacyPage),
    element: withSuspense(<PrivacyPage />),
  },
  {
    path: "/legal/privacy",
    ...opens(PrivacyPage),
    element: withSuspense(<PrivacyPage />),
  },
  {
    path: "/terms",
    ...opens(TermsPage),
    element: withSuspense(<TermsPage />),
  },
  {
    path: "/legal/terms",
    ...opens(TermsPage),
    element: withSuspense(<TermsPage />),
  },
  {
    path: "/accessibility",
    ...opens(AccessibilityPage),
    element: withSuspense(<AccessibilityPage />),
  },
  {
    path: "/legal/accessibility",
    ...opens(AccessibilityPage),
    element: withSuspense(<AccessibilityPage />),
  },
  {
    // The one public front door (T-616): the Grand Hall and the captured
    // rooms, then capacities by layout, the wedding rates and the enquiry
    // composer. /fresh is its about-and-enquiry sibling; the older designs
    // redirect here.
    path: "/",
    ...opens(RoomsHomePage, FrontDoorPicture),
    element: withSuspense(<><RoomsHomePage onHeroSettled={bringCodeBeforeTheRooms} onGoingDown={bringCodeOfTheFoot} /><PublicPagesAhead code={FROM_THE_FRONT_DOOR} /></>),
  },
  {
    // Role-aware post-sign-in destination. Used by the in-app Venviewer
    // logo click: signed-in staff land on their dashboard, admins on admin,
    // clients and planners on their own events. Kept off `/` so the public landing isn't
    // bypassed for unauthenticated visitors.
    path: "/app",
    element: withClerk(<RoleAwareRedirect />),
  },
  {
    // A wrong or expired link meets a designed page that says so, with the
    // ways on, instead of silently becoming the homepage (T-616).
    path: "*",
    element: withSuspense(<NotFoundPage />),
  },
], <AppFrame />));
