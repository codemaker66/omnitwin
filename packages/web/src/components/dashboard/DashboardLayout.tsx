import { type ReactNode, Suspense, useCallback, useMemo, useState, useEffect, useId, useLayoutEffect, useRef } from "react";
import { useClerk } from "@clerk/react";
import { Link, NavigationType, Outlet, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { Bell, ChevronDown, PencilLine, Search } from "lucide-react";
import { useAuthStore } from "../../stores/auth-store.js";
import { useToastStore } from "../../stores/toast-store.js";
import { ToastContainer } from "../shared/ToastContainer.js";
import * as spacesApi from "../../api/spaces.js";
import { NotificationCenter } from "./NotificationCenter.js";
import { getUnreadNotificationCount } from "../../api/notifications.js";
import { listensForFloorRequests, subscribeRequestsLive } from "../../lib/requests-live.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { InventoryExitBoundary, useInventoryExit } from "./inventory/InventoryNavigationGuard.js";
import { useSignOutWords } from "./proposals/sign-out-words.js";
import { sentByStaffPage, useKeptWorkAtSignIn } from "../auth/kept-work-at-sign-in.js";
import { useSignOutKeptWork } from "../auth/sign-out-kept-work.js";
import { useSignOutLayouts } from "../auth/sign-out-layouts.js";
import { SignOutAskContext, StaffShellContext, useInStaffShell, useShellFrame, type AskBeforeSignOut, type ShellFrame, type StaffShell } from "./staff-shell.js";
import { FindPalette } from "./find/FindPalette.js";
import type { FindPlace, FindSource, FindTarget } from "./find/find-model.js";
import { useNightsWaiting } from "./nights/nights-waiting.js";
import { useHasUnsavedWords } from "./desk-words.js";
import { NoteBox } from "./notes/NoteBox.js";
import { openRecord, useBoxOpener } from "./notes/note-records.js";
import type { NoteThing } from "../../api/notes.js";
import { isE2EAuthBypassEnabled } from "../../lib/e2e-auth-bypass.js";
import { leaveThisDevice, SIGN_OUT_UNFINISHED, signOutHere } from "../auth/leave-device.js";
import { getDefaultRoute } from "../../lib/role-routing.js";
import { usePlannerIntent } from "../../lib/planner-intent.js";
import {
  ANALYTICS_ROLES, awaitsVenue, CLIENT_SEARCH_ROLES, COMMERCIAL_ROLES, CRM_PIPELINE_ROLES,
  diaryVenueOf, EVENT_SCOPED_ROLES, hasRole, INVENTORY_WRITE_ROLES, LOADOUT_ROLES, NIGHTS_ROLES, noteVenueOf, opensDiary, PLANNER_ROLES,
  PRICING_READ_ROLES, replyVenueOf, REVIEW_QUEUE_ROLES, ROTA_TAB_ROLES, TEAM_TAB_ROLES, VENUE_DAY_ROLES, WORKSPACE_ROLES,
} from "../../lib/role-capabilities.js";
import "./DashboardLayout.css";

// ---------------------------------------------------------------------------
// DashboardLayout — shared venue navigation and a single workspace landmark
// ---------------------------------------------------------------------------

type DashboardView = "enquiries" | "pipeline" | "reviews" | "nights" | "analytics" | "proposals" | "pricing" | "search" | "loadouts" | "settings" | "team" | "inventory" | "rota" | "onboarding" | "admin" | "stuckWork";

interface DashboardLayoutProps {
  /** Present only on /dashboard, which owns the view switch itself. Every
   *  other surface wears the shell WITHOUT these — the nav then routes to
   *  /dashboard?view=… instead of calling back. Optional rather than a
   *  second component so the ten dashboard views, their ?view= URLs and
   *  every existing selector stay exactly as they are. */
  readonly activeView?: DashboardView;
  readonly onViewChange?: (view: DashboardView) => void;
  /** The accessible name for this page's <main> landmark. The shell owns the
   *  only <main> on the page, so a wrapped surface hands its name up rather
   *  than keeping a second landmark of its own. */
  readonly mainLabel?: string;
  /** A view that paints its own full-bleed workspace asks for it here: a
   *  desk (Enquiries, Pending reviews, Clients) on the sage ground, or the
   *  Rota and the Team, which draw their own sheet on it; everything else
   *  keeps the padded forest ground. */
  readonly surface?: "desk" | "rota";
  /** What the page adds to Find while it shows (the Diary's board). It must
   *  keep its identity across the page's renders. */
  readonly findSource?: FindSource;
  /** "none" draws the page alone: no header, nav or account menu (the wall
   *  display, goal 19 S8, which a passer-by in a corridor can touch). */
  readonly chrome?: "full" | "none";
  readonly children: ReactNode;
}

// Every entry names the capability behind it, and each capability is the web
// mirror of a named API gate (lib/role-capabilities.ts). The rule: no entry
// ships that the API then refuses. A missing tab is a better R1 than a tab
// that answers 403.
type NavCapability =
  | "workspace" | "commercial" | "crmPipeline" | "analytics" | "clientSearch"
  | "reviewQueue" | "nights" | "venueAdmin" | "rota" | "pricing" | "team" | "loadouts" | "platformAdmin";

const NAV_ITEMS: readonly { view: DashboardView; label: string; capability: NavCapability }[] = [
  { view: "enquiries", label: "Enquiries", capability: "workspace" },
  // Pipeline is PipelineDesk, reading api/crm.js — mirrors
  // routes/crm.ts and routes/opportunities.ts, which gate on
  // canManageCommercial: admin, manager, staff and sales.
  { view: "pipeline", label: "Pipeline", capability: "crmPipeline" },
  { view: "reviews", label: "Pending reviews", capability: "reviewQueue" },
  // Nights is NightsDesk, reading api/night-close.js: routes/night-close.ts
  // answers its list and takes a look through on canAdministerVenue. The
  // floor's own side of a night is on the Day Board.
  { view: "nights", label: "Nights", capability: "nights" },
  { view: "analytics", label: "Executive analytics", capability: "analytics" },
  // Proposals is ProposalsDesk, which reads api/proposals.js — already on
  // canManageCommercial, so the whole commercial set can open it.
  { view: "proposals", label: "Proposals", capability: "commercial" },
  // Pricing is PricingDesk, reading api/pricing-desk.js — routes/pricing-desk.ts
  // answers the commercial team; its edit controls and suggestions are for
  // PRICING_WRITE_ROLES alone, and the desk says who to ask otherwise.
  { view: "pricing", label: "Pricing", capability: "pricing" },
  // Clients is the Clients desk, reading api/clients.js — its search and
  // lists gate on canManageVenue, so sales and planner are refused.
  { view: "search", label: "Clients", capability: "clientSearch" },
  { view: "loadouts", label: "Reference loadouts", capability: "loadouts" },
  { view: "settings", label: "Venue settings", capability: "workspace" },
  // The Team is TeamView, reading api/venue-team.js — routes/venue-team.ts
  // gates on canManageVenueTeam: the venue's administrators, and platform
  // admins as at every venue gate.
  { view: "team", label: "Team", capability: "team" },
  { view: "inventory", label: "Inventory", capability: "venueAdmin" },
  // The Rota is RotaView, reading api/rota.js — routes/rota.ts answers the
  // venue's whole team: the week for the floor, their own shifts for sales.
  { view: "rota", label: "Rota", capability: "rota" },
  { view: "onboarding", label: "Clients & access", capability: "platformAdmin" },
  { view: "admin", label: "Admin", capability: "platformAdmin" },
  // Stuck work is StuckWork, reading api/jobs.js — routes/admin-jobs.ts
  // answers platform administrators alone.
  { view: "stuckWork", label: "Stuck work", capability: "platformAdmin" },
];

/** Where a view lives. The buttons below open it without being links, so they
 *  name it in `data-opens`, as a link names its address: reaching for one asks
 *  for the page's code (lib/route-ahead.ts). */
function addressOf(view: DashboardView): string {
  return `/dashboard?view=${view}`;
}

/** Venue names already read, by venue. Every page wears its own copy of the
 *  shell, so without this each move between Enquiries, the Diary and the
 *  Hallkeeper read the name again and the header showed
 *  "Opening venue…" each time. Read once, then shown at once; each page
 *  still re-reads it quietly in case it was renamed. */
const knownVenueNames = new Map<string, string>();
/** When a venue's name that could not be read is asked for again; sooner once the connection is back. */
const VENUE_NAME_AGAIN_MS = 30_000;

/** Test seam: forget the names read so far. */
export function forgetKnownVenueNames(): void {
  knownVenueNames.clear();
}

/** The count is exact; past this the chip reads "99+" so it keeps its size. */
const UNREAD_CHIP_DISPLAY_LIMIT = 99;

// What the account menu calls the signed-in person. A role with no entry is a
// workspace member, which is also what an unknown future role reads as.
const ROLE_LABELS: Readonly<Record<string, string>> = {
  admin: "Venue admin",
  manager: "Venue manager",
  staff: "Venue team",
  sales: "Sales",
  hallkeeper: "Hallkeeper",
  planner: "Planner",
  caterer: "Caterer",
};

/** Exported so role-capabilities.test.ts can prove every offer is reachable. */
export function canShowNavItem(
  item: (typeof NAV_ITEMS)[number],
  role: string | null | undefined,
  platformRole: "none" | "operator" | "admin",
): boolean {
  if (role === null || role === undefined) return false;
  // Caterers are event-scoped and reach the venue through a share, never the
  // venue dashboard.
  if (hasRole(EVENT_SCOPED_ROLES, role)) return false;
  if (item.capability === "platformAdmin") return platformRole === "admin";
  // Venue stock before the platform-admin shortcut: a platform admin is not a
  // member of this venue and holds no stock authority over it.
  if (item.capability === "venueAdmin") return hasRole(INVENTORY_WRITE_ROLES, role);
  if (platformRole === "admin") return true;
  if (item.capability === "commercial") return hasRole(COMMERCIAL_ROLES, role);
  if (item.capability === "crmPipeline") return hasRole(CRM_PIPELINE_ROLES, role);
  if (item.capability === "analytics") return hasRole(ANALYTICS_ROLES, role);
  if (item.capability === "clientSearch") return hasRole(CLIENT_SEARCH_ROLES, role);
  if (item.capability === "reviewQueue") return hasRole(REVIEW_QUEUE_ROLES, role);
  if (item.capability === "nights") return hasRole(NIGHTS_ROLES, role);
  if (item.capability === "rota") return hasRole(ROTA_TAB_ROLES, role);
  if (item.capability === "pricing") return hasRole(PRICING_READ_ROLES, role);
  if (item.capability === "team") return hasRole(TEAM_TAB_ROLES, role);
  if (item.capability === "loadouts") return hasRole(LOADOUT_ROLES, role);
  return hasRole(WORKSPACE_ROLES, role);
}

export { NAV_ITEMS };

interface SignOutButtonProps {
  readonly onLocalSignOut: () => void;
  readonly askFirst: AskBeforeSignOut;
}

function ClerkSignOutButton(props: SignOutButtonProps): React.ReactElement {
  const clerk = useClerk();
  const [leaving, setLeaving] = useState(false);
  const finish = async (): Promise<void> => {
    const person = useAuthStore.getState().user?.id ?? null;
    const out = await signOutHere({ provider: clerk, next: "/", onThisPage: props.onLocalSignOut });
    // Said over the page: the menu this button is in may have been closed since.
    if (!out) useToastStore.getState().addToast(SIGN_OUT_UNFINISHED, "error", { stay: true, person });
    setLeaving(false);
  };
  const handleSignOut = (): void => {
    if (leaving) return;
    // Asked first; then this device's alerts are forgotten, while the token
    // still works; the sign-out itself never waits on that for long. Every
    // other way out takes the same path (leave-device.ts). Once the person is
    // going, the button takes no second press.
    leaveThisDevice({
      askFirst: props.askFirst,
      onLeaving: () => { setLeaving(true); },
      onOvertaken: () => { setLeaving(false); },
      signOut: () => { void finish(); },
    });
  };

  return (
    <button type="button" onClick={handleSignOut} className="dashboard-layout-signout" aria-disabled={leaving} aria-busy={leaving}>
      {leaving && <ActivityIndicator size={16} />}
      {leaving ? "Signing out…" : "Sign Out"}
    </button>
  );
}

function LocalSignOutButton(props: SignOutButtonProps): React.ReactElement {
  return (
    <button type="button" onClick={() => { props.askFirst(props.onLocalSignOut); }} className="dashboard-layout-signout">
      Sign Out
    </button>
  );
}

/** "⌘K" on a Mac, iPhone or iPad (whose browser also says "Macintosh");
 *  "Ctrl K" elsewhere. Both keys work everywhere; this only names one. */
function findShortcut(): string {
  const agent = typeof navigator === "undefined" ? "" : navigator.userAgent;
  return /Macintosh|Mac OS X|iPhone|iPad/u.test(agent) ? "⌘K" : "Ctrl K";
}

/** Whether a modal dialog or a confirmation that asks first (the Diary's
 *  ink-move alert) is open: Find never opens over one. A dialog on its way
 *  out, hidden from assistive technology while it fades (the planner's chair
 *  question after a cancel), is not open. */
function modalDialogOpen(): boolean {
  return document.querySelector('[aria-modal="true"]:not([aria-hidden="true"]), [role="alertdialog"]:not([aria-hidden="true"])') !== null;
}

function DashboardLayoutShell({ activeView, onViewChange, mainLabel, surface, findSource, chrome, children }: DashboardLayoutProps): React.ReactElement {
  const user = useAuthStore((s) => s.user);
  const logoutLocal = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const location = useLocation();
  const [openMenu, setOpenMenu] = useState<"more" | "account" | null>(null);
  const menuId = useId();
  const moreRef = useRef<HTMLDivElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const accountButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { setOpenMenu(null); }, [location.key, user?.id, user?.venueId]);
  // Another view closes the menu as another address does. The page that was
  // still on its way is no other view: a menu opened meanwhile stays open.
  const viewBefore = useRef(activeView);
  useEffect(() => {
    const before = viewBefore.current;
    viewBefore.current = activeView;
    if (before !== undefined && before !== activeView) setOpenMenu(null);
  }, [activeView]);

  // Find (T-635): Ctrl/⌘K from anywhere under the shell, a field included, as
  // in the mail and calendar tools a booker already uses. Pressed again it
  // closes; it never opens over another dialog. Moving elsewhere (Back, a
  // link, another person signing in) puts it away; a page keeping its own
  // address up to date (a replace, such as the record it shows) does not.
  const [findOpen, setFindOpen] = useState(false);
  // "Write down" (T-1103) stands beside Find on every page with this header
  // and is put away as Find is; what is written in it stays. It is open on the
  // record that was open on the page when it was pressed.
  const [writing, setWriting] = useState<{ readonly on: NoteThing | null } | null>(null);
  const noteVenueId = noteVenueOf(user);
  const noteWaits = useHasUnsavedWords("note", noteVenueId ?? "");
  const writeOn = useCallback((on: NoteThing | null): void => {
    setOpenMenu(null);
    setWriting({ on });
  }, []);
  useBoxOpener(noteVenueId === null || chrome === "none" ? null : writeOn);
  const [shortcut] = useState(findShortcut);
  const navigationType = useNavigationType();
  // Put away in the render that moves elsewhere, not by an effect after it (T-748): the place effect, below, must
  // never find Find still drawn over a page it has left, or Back with Find open would leave focus behind (on the Find
  // button, or nowhere) where it should reach the new page. State adjusted to a changed address while rendering, as
  // DealPanel adjusts to a changed deal.
  const [seenAddress, setSeenAddress] = useState(location.key);
  if (seenAddress !== location.key) {
    setSeenAddress(location.key);
    if (findOpen && navigationType !== NavigationType.Replace) setFindOpen(false);
    if (writing !== null && navigationType !== NavigationType.Replace) setWriting(null);
  }
  useEffect(() => { setFindOpen(false); setWriting(null); }, [user?.id, user?.venueId]);
  // Find gives the keyboard back to what had it (use-focus-trap.ts). When that
  // has gone meanwhile (an enquiry asked for before Find opened has taken the
  // list's place), the page itself takes it, so that it is never nowhere.
  const putFindAway = useRef(false);
  useEffect(() => {
    if (findOpen || !putFindAway.current) return;
    putFindAway.current = false;
    if (document.activeElement === null || document.activeElement === document.body) mainRef.current?.focus({ preventScroll: true });
  }, [findOpen]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.repeat || event.isComposing) return;
      // The K key by its letter; by its position only where the layout has no
      // Latin letters (Cyrillic, Greek), so Dvorak's Ctrl+T stays Ctrl+T.
      const isK = event.key.toLowerCase() === "k" || (!/^[a-z]$/iu.test(event.key) && event.code === "KeyK");
      if (!isK) return;
      if (findOpen) {
        event.preventDefault();
        putFindAway.current = true;
        setFindOpen(false);
        return;
      }
      if (event.defaultPrevented || modalDialogOpen()) return;
      event.preventDefault();
      setOpenMenu(null);
      setFindOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); };
  }, [findOpen]);
  // A finding opens where it lives: the page's own (the board's booking is
  // brought into view and focused), a layout in the planner in a new tab, and
  // anything else by its address, through the same guard as the header's links.
  const openFound = useCallback((target: FindTarget): void => {
    setFindOpen(false);
    if (target.kind === "local") {
      findSource?.pick(target.id);
      return;
    }
    if (target.newTab) {
      window.open(target.href, "_blank", "noopener,noreferrer");
      return;
    }
    // A date found on the Diary keeps the Diary's zoom (day, week, fortnight),
    // as its own Go to date does.
    const diaryView = location.pathname === "/diary" ? new URLSearchParams(location.search).get("view") : null;
    if (diaryView !== null && target.href.startsWith("/diary?")) {
      const next = new URLSearchParams(target.href.slice("/diary?".length));
      next.set("view", diaryView);
      void navigate(`/diary?${next.toString()}`);
      return;
    }
    // The page already showing is not a new place: Back should not need two
    // presses to leave it, as with the header's own links.
    void navigate(target.href, { replace: target.href === `${location.pathname}${location.search}` });
  }, [findSource, location.pathname, location.search, navigate]);
  const plannerIntent = usePlannerIntent();
  const closeFind = useCallback(() => {
    putFindAway.current = true;
    setFindOpen(false);
  }, []);
  useEffect(() => {
    if (openMenu === null) return;
    const currentRef = openMenu === "more" ? moreRef : accountRef;
    const dismissOutside = (event: Event): void => {
      if (event.target instanceof Node && currentRef.current?.contains(event.target) !== true) setOpenMenu(null);
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpenMenu(null);
      (openMenu === "more" ? moreButtonRef : accountButtonRef).current?.focus();
    };
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("focusin", dismissOutside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("focusin", dismissOutside);
      document.removeEventListener("keydown", escape);
    };
  }, [openMenu]);

  // Worn by a page that is not /dashboard: the view buttons cannot call back,
  // so they route instead. Same element, same label, same selector.
  const selectView = (view: DashboardView): void => {
    setOpenMenu(null);
    if (onViewChange !== undefined) {
      onViewChange(view);
      return;
    }
    void navigate(addressOf(view));
  };

  /** A cross-route nav link is "current" when its route is the one showing.
   *  These four links have never had an active state — so on the Diary,
   *  nothing in the rail told you where you were. */
  const isRouteActive = (to: string): boolean =>
    location.pathname === to || location.pathname.startsWith(`${to}/`);

  const routeLinkClass = (to: string): string =>
    `dashboard-layout-nav-item dashboard-layout-nav-link${
      isRouteActive(to) ? " dashboard-layout-nav-item--active" : ""
    }`;

  // Fetch venue name dynamically so the header reflects the actual venue,
  // not the hardcoded placeholder (F28). With no venue it says why: a
  // platform admin's is the platform's, and a venue's own account not
  // connected to one yet is told so on every page.
  const cachedVenueName = user?.venueId === undefined || user.venueId === null
    ? undefined
    : knownVenueNames.get(user.venueId);
  const noVenueTitle = user?.platformRole === "admin" ? "Venviewer Platform"
    : awaitsVenue(user ?? null) ? "No venue yet" : "Dashboard";
  const [venueName, setVenueName] = useState(cachedVenueName ?? noVenueTitle);
  // The name is known (read by this page or an earlier one), so the header
  // can say it; until then it says what it is waiting for.
  const [venueKnown, setVenueKnown] = useState(cachedVenueName !== undefined);
  const [venueLoading, setVenueLoading] = useState(false);
  useEffect(() => {
    if (user?.venueId === undefined || user.venueId === null) {
      setVenueName(noVenueTitle);
      setVenueKnown(false);
      setVenueLoading(false);
      return;
    }
    const venueId = user.venueId;
    const request = { current: true };
    let asking = false;
    let again: number | undefined;
    const known = knownVenueNames.get(venueId);
    if (known === undefined) {
      setVenueName("Your venue");
      setVenueKnown(false);
      setVenueLoading(true);
    } else {
      setVenueName(known);
      setVenueKnown(true);
      setVenueLoading(false);
    }
    const stopAsking = (): void => {
      window.clearInterval(again);
      again = undefined;
      window.removeEventListener("online", askInView);
      document.removeEventListener("visibilitychange", askInView);
    };
    const read = (): void => {
      if (asking) return;
      asking = true;
      void spacesApi.getVenue(venueId)
        .then((v) => {
          knownVenueNames.set(venueId, v.name);
          if (!request.current) return;
          stopAsking();
          setVenueName(v.name);
          setVenueKnown(true);
        })
        .catch(() => {
          // A name already shown stays; one never read is said to be missing,
          // rather than a placeholder that reads like a name, and is asked for
          // again by itself, as what stands below this header is.
          if (!request.current || known !== undefined || again !== undefined) return;
          setVenueName("Venue name unavailable");
          again = window.setInterval(askInView, VENUE_NAME_AGAIN_MS);
          window.addEventListener("online", askInView);
          document.addEventListener("visibilitychange", askInView);
        })
        .finally(() => {
          asking = false;
          if (request.current) setVenueLoading(false);
        });
    };
    function askInView(): void { if (document.visibilityState !== "hidden") read(); }
    read();
    return () => {
      request.current = false;
      stopAsking();
    };
  }, [noVenueTitle, user?.platformRole, user?.venueId]);

  // Signing out first says what waits on this device under this person's name,
  // which it does not take away; then it asks about an unfinished stock
  // correction, and about proposal words not yet saved; the workspace's own
  // ways to sign out (a refusal's "Use another account") ask the same.
  // Staying, focus goes back to the control signed out from, or to the
  // account button when that is in its closed menu.
  const requestExit = useInventoryExit();
  const signOutWords = useSignOutWords(user?.id ?? null, () => { accountButtonRef.current?.focus(); });
  const askWords = signOutWords.askFirst;
  // Then about layout changes kept on this device, which signing out removes.
  const signOutLayouts = useSignOutLayouts(user?.id ?? null, () => { accountButtonRef.current?.focus(); });
  const askLayouts = signOutLayouts.askFirst;
  const signOutKeptWork = useSignOutKeptWork(user?.id ?? null, () => { accountButtonRef.current?.focus(); }, (address) => { void navigate(address); });
  const askKeptWork = signOutKeptWork.askFirst;
  const askBeforeSignOut = useCallback<AskBeforeSignOut>((signOut) => {
    askKeptWork(() => { requestExit(() => { askWords(() => { askLayouts(signOut); }); }); });
  }, [askKeptWork, requestExit, askWords, askLayouts]);
  const handleLocalSignOut = (): void => {
    setOpenMenu(null);
    // Whoever signs in next on this browser reads their own venue afresh.
    forgetKnownVenueNames();
    logoutLocal();
  };

  // What this page is called: its own name when it gives one, else the
  // dashboard view's label, so <main> and the tab both say where you are.
  const viewLabel = activeView === undefined ? undefined : NAV_ITEMS.find((item) => item.view === activeView)?.label;
  const workspaceName = mainLabel ?? viewLabel ?? "Dashboard workspace";
  useEffect(() => {
    document.title = venueKnown
      ? `${workspaceName} · ${venueName} — Venviewer`
      : `${workspaceName} — Venviewer`;
    // A page without a title of its own that comes next, as the planner, stands under the app's name: the title from
    // before this frame was another page's ("Sign in"), and a screen reader would say it (lib/new-page.tsx).
    return () => { document.title = "Venviewer"; };
  }, [venueKnown, venueName, workspaceName]);

  // Choosing another view, or another page under the persistent shell, moves
  // focus to the workspace, which is named after it, so a keyboard or
  // screen-reader user starts in the new place ("Proposals, main") rather
  // than on a menu that has closed or a link in the header. Not the view's
  // first heading: several views open with a card's ("New proposal"). Not
  // over a page that placed focus itself, and not on first arrival, which
  // keeps the browser's own start. Never out of an open dialog (T-748): the
  // header is drawn before a page's code arrives, so Find can be open, its
  // field taking keys, when the page hands its view up, and moving focus
  // then would leave the sheet open while what is typed goes nowhere.
  const mainRef = useRef<HTMLElement>(null);
  const place = `${location.pathname}|${activeView ?? ""}`;
  const previousPlace = useRef(place);
  useEffect(() => {
    if (previousPlace.current === place) return;
    // The page that was still on its way is no new place: a menu opened meanwhile keeps the keyboard, and stays open.
    const arrived = previousPlace.current === `${location.pathname}|`;
    previousPlace.current = place;
    if (arrived && openMenu !== null) return;
    const main = mainRef.current;
    if (main === null || main.contains(document.activeElement) || modalDialogOpen()) return;
    main.focus({ preventScroll: true });
  }, [place, location.pathname, openMenu]);

  // -------------------------------------------------------------------------
  // Unread notifications on the VISIBLE nav row
  //
  // The NotificationCenter lives inside the More popover, so anything it shows
  // is only readable once the popover is open — which means "unread count on
  // the nav" was not actually met: a hallkeeper never learns a change landed
  // until they go looking. The count is therefore lifted onto the
  // always-visible row as a chip.
  //
  // ONE number from ONE source: GET /notifications/unread-count, which counts
  // rather than measuring a capped page, so a busy day reads "23". The chip
  // shows it and the popover's NotificationCenter says the same number in
  // words; neither asks for its own. Unknown (a failed read) is null: no chip,
  // and no count stated anywhere.
  //
  // The count is re-read when the More popover closes and when a notification
  // is read inside it, and on a live inbox frame for the people the requests
  // channel can reach (lib/requests-live.ts).
  // -------------------------------------------------------------------------
  const [unreadNotifications, setUnreadNotifications] = useState<number | null>(null);
  // The bell opens More with the list already showing; More opens on its
  // links. Either way the list folds away when the popover closes.
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const morePopoverRef = useRef<HTMLDivElement>(null);
  const notificationsRef = useRef<HTMLDivElement>(null);
  const notificationsShown = openMenu === "more" && notificationsOpen;
  // The list sits below More's links. When it opens, bring it to the top of
  // the menu, before paint, so the bell shows notifications on a phone without
  // a scroll. The menu scrolls only as far as it is long, and what is unread
  // often comes after the press: the list is brought up again as it grows.
  // That ends once the menu is used: with the first press, key or wheel in it,
  // or a scroll that is not this one, which is all a screen reader gives.
  useLayoutEffect(() => {
    if (!notificationsShown) return;
    const popover = morePopoverRef.current;
    const block = notificationsRef.current;
    if (popover === null || block === null) return;
    const place = (): number => Math.max(0, block.offsetTop - parseFloat(getComputedStyle(popover).paddingTop));
    let broughtTo = 0;
    const bringUp = (): void => {
      popover.scrollTop = place();
      broughtTo = popover.scrollTop;
    };
    bringUp();
    if (typeof ResizeObserver === "undefined") return;
    const growth = new ResizeObserver(bringUp);
    growth.observe(block);
    const letBe = (): void => { growth.disconnect(); };
    // The browser scrolls by itself too, and that is nobody's use: it holds the
    // list where it was as something above it grows, and pulls the menu back to
    // its end as the list gets shorter.
    const scrolled = (): void => {
      const end = popover.scrollHeight - popover.clientHeight;
      if (popover.scrollTop < Math.min(broughtTo, end) - 1 || popover.scrollTop > place() + 1) letBe();
    };
    const uses = ["pointerdown", "wheel", "keydown", "focusin"] as const;
    for (const use of uses) popover.addEventListener(use, letBe, { passive: true });
    popover.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      letBe();
      for (const use of uses) popover.removeEventListener(use, letBe);
      popover.removeEventListener("scroll", scrolled);
    };
  }, [notificationsShown]);
  const [unreadReadAt, setUnreadReadAt] = useState(0);
  const rereadUnread = useCallback(() => { setUnreadReadAt((tick) => tick + 1); }, []);
  useEffect(() => {
    if (openMenu !== "more") return;
    return rereadUnread;
  }, [openMenu, rereadUnread]);
  const identityId = user?.id ?? null;
  useEffect(() => {
    if (identityId === null) {
      setUnreadNotifications(null);
      return;
    }
    const request = { current: true };
    void getUnreadNotificationCount()
      .then((unread) => { if (request.current) setUnreadNotifications(unread); })
      .catch(() => { if (request.current) setUnreadNotifications(null); });
    return () => { request.current = false; };
  }, [identityId, unreadReadAt]);
  const listensForInbox = listensForFloorRequests(user);
  useEffect(() => {
    if (!listensForInbox) return;
    return subscribeRequestsLive((event) => {
      if (event.kind === "notification" || event.kind === "reconnected") rereadUnread();
    });
  }, [listensForInbox, rereadUnread]);
  const unreadShown = unreadNotifications ?? 0;
  const unreadLabel = `Notifications: ${String(unreadShown)} unread`;

  const platformRole = user?.platformRole ?? "none";
  // One flag per ROUTE, not one flag per neighbourhood: /diary and
  // /hallkeeper have different gates, and a single canSchedule offered the
  // Hallkeeper link to sales, which /hallkeeper/today then refused.
  const canPlan = platformRole === "admin" || hasRole(PLANNER_ROLES, user?.role);
  const canOpenDiary = opensDiary(user);
  const canOpenHallkeeperDay = platformRole === "admin" || hasRole(VENUE_DAY_ROLES, user?.role);
  // Venue stock is written by venue administration only, and the platform
  // admin's own tools never grant it (pinned by DashboardLayout.test.tsx).
  const canManageStock = hasRole(INVENTORY_WRITE_ROLES, user?.role);
  // The venue's own commercial team, as the call's own route has it.
  const canLogCalls = replyVenueOf(user) !== null;
  const rotaItem = NAV_ITEMS.find((item) => item.view === "rota");
  const canOpenRota = rotaItem !== undefined && canShowNavItem(rotaItem, user?.role, platformRole);
  // Inventory and the Rota sit on the visible row; the rest wait behind More.
  const role = user?.role;
  const moreItems = useMemo(
    () => NAV_ITEMS.filter((item) => item.view !== "inventory" && item.view !== "rota" && canShowNavItem(item, role, platformRole)),
    [platformRole, role],
  );
  // How many nights are still to look through, beside Nights, for those it is
  // offered to. Asked for as the menu opens; unknown, nothing is said.
  const nightsWaiting = useNightsWaiting(moreItems.some((item) => item.view === "nights") ? user?.venueId ?? null : null, openMenu === "more");
  // Find offers exactly the places this header offers, in its order, so it
  // never opens a page the person would be refused.
  const findPlaces = useMemo<readonly FindPlace[]>(() => {
    const places: FindPlace[] = [];
    if (canPlan) places.push({ id: "plan", label: "Plan", href: "/plan" });
    if (canOpenDiary) places.push({ id: "diary", label: "Diary", href: "/diary" });
    if (canOpenHallkeeperDay) places.push({ id: "hallkeeper", label: "Hallkeeper", href: "/hallkeeper" });
    if (canOpenRota) places.push({ id: "rota", label: "Rota", href: addressOf("rota") });
    if (canManageStock) places.push({ id: "inventory", label: "Inventory", href: addressOf("inventory") });
    for (const item of moreItems) {
      places.push({ id: item.view, label: item.label, href: addressOf(item.view) });
      if (item.view === "enquiries" && canLogCalls) places.push({ id: "log-call", label: "Log a call", href: "/dashboard?view=enquiries&call=new" });
    }
    if (platformRole === "admin") places.push({ id: "capture", label: "Capture Factory", href: "/dev/capture-intake" });
    return places;
  }, [canLogCalls, canManageStock, canOpenDiary, canOpenHallkeeperDay, canOpenRota, canPlan, moreItems, platformRole]);
  // The client search answers the floor of the venue an account belongs to;
  // one not connected to its venue yet would only ever be refused.
  const canSearchClients = findPlaces.some((place) => place.id === "search") && !awaitsVenue(user);
  // /event-architect still marks the menu active for anyone who reaches it by
  // URL, even though R1 offers no link to it.
  const moreActive = moreItems.some((item) => item.view === activeView) ||
    isRouteActive("/event-architect") || isRouteActive("/dev/capture-intake");
  const nameInitials = user?.name.trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0)).join("") ?? "";
  const initials = (nameInitials.length > 0 ? nameInitials : "V").toLocaleUpperCase("en-GB");
  const roleLabel = platformRole === "admin" ? "Platform admin" : ROLE_LABELS[user?.role ?? ""] ?? "Workspace member";

  // The header stays at the top of the window while the page scrolls under
  // it, so a control the keyboard moves to could stop beneath it. The page's
  // scroll padding is the header's own height, kept as it wraps on a phone:
  // whatever the browser scrolls into view stops below the header.
  const headerRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const header = headerRef.current;
    if (header === null) return;
    const page = document.documentElement;
    const keepClear = (): void => {
      page.style.scrollPaddingTop = `${String(Math.ceil(header.getBoundingClientRect().height))}px`;
    };
    keepClear();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(keepClear);
    watch?.observe(header);
    return () => {
      watch?.disconnect();
      page.style.removeProperty("scroll-padding-top");
    };
  }, [chrome]);

  // A page is named by its first-level heading. Where the view in the
  // workspace draws none of its own, the workspace's name is that heading,
  // for a screen reader alone: nothing is drawn. It gives way as soon as the
  // view's own arrives, and to a view's heading of any level that already
  // says the workspace's name, so the name is never said twice.
  const [viewHasHeading, setViewHasHeading] = useState(true);
  useLayoutEffect(() => {
    const main = mainRef.current;
    if (main === null) return;
    const pageName = workspaceName.replace(/\s+/gu, " ").trim().toLocaleLowerCase("en-GB");
    const saysPageName = (heading: Element): boolean =>
      (heading.textContent ?? "").replace(/\s+/gu, " ").trim().toLocaleLowerCase("en-GB") === pageName;
    const look = (): void => {
      setViewHasHeading(main.querySelector("h1:not([data-workspace-heading])") !== null
        || Array.from(main.querySelectorAll("h2, h3, h4, h5, h6, [role='heading']:not([data-workspace-heading])")).some(saysPageName));
    };
    look();
    const watch = new MutationObserver(look);
    watch.observe(main, { childList: true, subtree: true, characterData: true });
    return () => { watch.disconnect(); };
  }, [chrome, workspaceName]);

  if (chrome === "none") {
    return (
      <main className="dashboard-layout-content dashboard-layout-content--bare" id="dashboard-main" tabIndex={-1} aria-label={workspaceName}>
        <SignOutAskContext.Provider value={askBeforeSignOut}>{children}</SignOutAskContext.Provider>
      </main>
    );
  }

  return (
    <>
      <a className="dashboard-layout-skip" href="#dashboard-main">Skip to workspace</a>
      <header className="dashboard-layout-header" data-register="ivory" ref={headerRef}>
        <div className="dashboard-layout-identity">
          {/* Home is the role's own first page: a hallkeeper's day, a platform
              admin's clients, everyone else's dashboard. */}
          <Link className="dashboard-layout-brand-name" to={user === null ? "/dashboard" : getDefaultRoute(user.role, user.platformRole)}>Venviewer</Link>
          <div className="dashboard-layout-venue">
            {/* In the name's own line: a second one took the page below it down, on a phone, and up again as the name came. */}
            {venueLoading
              ? <ActivityStatus>Opening venue…</ActivityStatus>
              : <p className="dashboard-layout-title" title={venueName}>{venueName}</p>}
          </div>
        </div>
        <nav className="dashboard-layout-navigation" aria-label="Staff dashboard">
          {canPlan && <Link {...plannerIntent} className={routeLinkClass("/plan")} to="/plan"
            aria-current={isRouteActive("/plan") ? "page" : undefined}>Plan</Link>}
          {canOpenDiary && <Link className={routeLinkClass("/diary")} to="/diary"
            aria-current={isRouteActive("/diary") ? "page" : undefined}>Diary</Link>}
          {/* Straight to the Day Board. From one of the hallkeeper's own pages it goes by the address that forwards
              there, which opens the board afresh, on today. */}
          {canOpenHallkeeperDay && <Link className={routeLinkClass("/hallkeeper")} to={isRouteActive("/hallkeeper") ? "/hallkeeper" : "/hallkeeper/today"}
            aria-current={isRouteActive("/hallkeeper") ? "page" : undefined}>Hallkeeper</Link>}
          {canOpenRota && <button type="button"
            className={`dashboard-layout-nav-item${activeView === "rota" ? " dashboard-layout-nav-item--active" : ""}`}
            aria-current={activeView === "rota" ? "page" : undefined} data-opens={addressOf("rota")}
            onClick={() => { selectView("rota"); }}>Rota</button>}
          {canManageStock && <button type="button"
            className={`dashboard-layout-nav-item${activeView === "inventory" ? " dashboard-layout-nav-item--active" : ""}`}
            aria-current={activeView === "inventory" ? "page" : undefined} data-opens={addressOf("inventory")}
            onClick={() => { selectView("inventory"); }}>Inventory</button>}
          <div className="dashboard-layout-disclosure dashboard-layout-more" ref={moreRef}>
            {unreadShown > 0 && <button type="button"
              className="dashboard-layout-nav-item dashboard-layout-unread"
              data-testid="nav-unread-notifications"
              aria-label={unreadLabel} aria-expanded={openMenu === "more"} aria-controls={`${menuId}-more`}
              onClick={() => {
                if (openMenu === "more") { setOpenMenu(null); return; }
                setNotificationsOpen(true);
                setOpenMenu("more");
              }}>
              <Bell aria-hidden="true" size={16} />
              <span aria-hidden="true" className="dashboard-layout-unread-count">
                {unreadShown > UNREAD_CHIP_DISPLAY_LIMIT ? `${String(UNREAD_CHIP_DISPLAY_LIMIT)}+` : unreadShown}
              </span>
            </button>}
            <button type="button" ref={moreButtonRef} className={`dashboard-layout-nav-item${moreActive ? " dashboard-layout-nav-item--active" : ""}`}
              aria-expanded={openMenu === "more"} aria-controls={`${menuId}-more`}
              onClick={() => {
                if (openMenu === "more") { setOpenMenu(null); return; }
                setNotificationsOpen(false);
                setOpenMenu("more");
              }}>
              More <ChevronDown aria-hidden="true" size={16} />
            </button>
            <div className="dashboard-layout-popover" id={`${menuId}-more`} hidden={openMenu !== "more"} ref={morePopoverRef}>
              <div className="dashboard-layout-more-links">
                {moreItems.map((item) => <button key={item.view} type="button"
                  className={`dashboard-layout-menu-link${activeView === item.view ? " dashboard-layout-menu-link--active" : ""}`}
                  aria-current={activeView === item.view ? "page" : undefined} data-opens={addressOf(item.view)}
                  onClick={() => { selectView(item.view); }}>
                  {item.label}
                  {item.view === "nights" && nightsWaiting !== null && nightsWaiting > 0 && <>
                    {" "}<span className="dashboard-layout-menu-waits">{String(nightsWaiting)} to look through</span>
                  </>}
                </button>)}
                {/* Event Architect is hidden for R1 (goal 18 §6 decision 8).
                    The route and the page stay; only the way in is closed, so
                    restoring it is this one link back. */}
                {platformRole === "admin" && <Link className="dashboard-layout-menu-link" to="/dev/capture-intake"
                  aria-current={isRouteActive("/dev/capture-intake") ? "page" : undefined}>Capture Factory</Link>}
              </div>
              <div className="dashboard-layout-notifications" ref={notificationsRef}>
                <h2 className="dashboard-layout-menu-label">Notifications</h2>
                <NotificationCenter unreadCount={unreadNotifications} onUnreadChanged={rereadUnread}
                  expanded={notificationsShown} onExpandedChange={setNotificationsOpen} />
              </div>
            </div>
          </div>
        </nav>
        <div className="dashboard-layout-tools">
          {/* Named by its own word, which a narrow window keeps for the screen
              reader alone, so "click Find" works at every width. */}
          <button type="button" className="dashboard-layout-find"
            aria-keyshortcuts="Control+K Meta+K" aria-haspopup="dialog" aria-expanded={findOpen}
            onClick={() => { setOpenMenu(null); setFindOpen(true); }}>
            <Search aria-hidden="true" size={18} />
            <span className="dashboard-layout-find-label">Find</span>
            <kbd className="dashboard-layout-find-key" aria-hidden="true">{shortcut}</kbd>
          </button>
          {noteVenueId !== null && <button type="button" className="dashboard-layout-write" data-waits={noteWaits ? true : undefined}
            aria-label={noteWaits ? "Write down, a note is waiting to be kept" : "Write down"} title="Write down a call or a note"
            aria-haspopup="dialog" aria-expanded={writing !== null}
            onClick={() => { writeOn(openRecord()); }}>
            <PencilLine aria-hidden="true" size={18} />
            <span className="dashboard-layout-write-label" aria-hidden="true">Write down</span>
          </button>}
          <div className="dashboard-layout-disclosure dashboard-layout-account" ref={accountRef}>
            {/* Named by what it shows, in its order (initials, name, role), so a
                person who says what they see is understood; a narrow window keeps
                the name and role for the screen reader alone. */}
            <button className="dashboard-layout-account-button" type="button" ref={accountButtonRef}
              aria-expanded={openMenu === "account"} aria-controls={`${menuId}-account`}
              onClick={() => { setOpenMenu((current) => current === "account" ? null : "account"); }}>
              <span className="dashboard-layout-avatar">{initials}</span>{" "}
              <span className="dashboard-layout-account-name"><strong>{user?.name ?? "Signed in"}</strong>{" "}<span>{roleLabel}</span></span>
              <span className="vv-sr-only">, account</span>
              <ChevronDown aria-hidden="true" size={18} />
            </button>
            <div className="dashboard-layout-popover dashboard-layout-account-panel" id={`${menuId}-account`} hidden={openMenu !== "account"}>
              <p className="dashboard-layout-account-email">{user?.email ?? ""}</p>
              {isE2EAuthBypassEnabled()
                ? <LocalSignOutButton onLocalSignOut={handleLocalSignOut} askFirst={askBeforeSignOut} />
                : <ClerkSignOutButton onLocalSignOut={handleLocalSignOut} askFirst={askBeforeSignOut} />}
            </div>
          </div>
        </div>
      </header>
      {findOpen && <FindPalette places={findPlaces} canSearchClients={canSearchClients}
        diaryVenueId={diaryVenueOf(user)}
        source={findSource ?? null} onOpen={openFound} onClose={closeFind} />}
      {writing !== null && noteVenueId !== null && <NoteBox key={noteVenueId} venueId={noteVenueId} open={writing.on}
        logsCalls={canLogCalls} onClose={() => { setWriting(null); }}
        onNewEnquiry={(record) => { setWriting(null); void navigate(`/dashboard?view=enquiries&call=${record}`); }} />}
      <div className={`dashboard-layout-main${activeView === "inventory" ? " dashboard-layout-main--inventory" : ""}${isRouteActive("/diary") ? " dashboard-layout-main--diary" : ""}${surface === "desk" ? " dashboard-layout-main--desk" : ""}${surface === "rota" ? " dashboard-layout-main--rota" : ""}`}>
        <main ref={mainRef} className="dashboard-layout-content" id="dashboard-main" tabIndex={-1} aria-label={workspaceName}>
          {viewHasHeading ? null : <h1 className="vv-sr-only" data-workspace-heading>{workspaceName}</h1>}
          <SignOutAskContext.Provider value={askBeforeSignOut}>{children}</SignOutAskContext.Provider>
        </main>
      </div>

      <ToastContainer />
      {signOutKeptWork.question}
      {signOutWords.question}
      {signOutLayouts.question}
    </>
  );
}

/** Inside the persistent shell a page hands its frame up to the header and
 *  draws only its workspace. */
function FramedWorkspace({ children, ...frame }: DashboardLayoutProps): React.ReactElement {
  useShellFrame(frame);
  return <>{children}</>;
}

export function DashboardLayout(props: DashboardLayoutProps): React.ReactElement {
  const inShell = useInStaffShell();
  if (inShell) return <FramedWorkspace {...props} />;
  return <InventoryExitBoundary><DashboardLayoutShell {...props} /></InventoryExitBoundary>;
}

/**
 * The persistent staff shell (roadmap N2), the parent of every staff page for
 * the venue's workspace members and platform admins. The header is drawn once
 * and stays while the pages beneath it change, so its unread count, its menus
 * and any toast survive a move from the Enquiries desk to the Diary.
 */
export function PersistentStaffShell(): React.ReactElement {
  useKeptWorkAtSignIn(sentByStaffPage(useLocation().pathname));
  const [held, setHeld] = useState<{ readonly owner: symbol; readonly frame: ShellFrame } | null>(null);
  const shell = useMemo<StaffShell>(() => ({
    hold: (owner, frame) => { setHeld({ owner, frame }); },
    release: (owner) => { setHeld((current) => (current?.owner === owner ? null : current)); },
  }), []);
  return (
    <InventoryExitBoundary>
      <StaffShellContext.Provider value={shell}>
        <DashboardLayoutShell {...held?.frame}>
          {/* A page whose code is still on its way opens here, under the header. */}
          <Suspense fallback={<ActivityStatus variant="panel">Opening…</ActivityStatus>}>
            <Outlet />
          </Suspense>
        </DashboardLayoutShell>
      </StaffShellContext.Provider>
    </InventoryExitBoundary>
  );
}


export type { DashboardView };
