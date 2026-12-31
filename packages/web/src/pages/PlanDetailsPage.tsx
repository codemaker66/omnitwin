import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { flushSync } from "react-dom";
import { Link, useNavigate, useParams } from "react-router-dom";
import { isClientSideRole, isPlannerEditable, type ConfigurationReviewStatus } from "@omnitwin/types";
import { ApiError, plainFailureWords } from "../api/client.js";
import { getConfig, type Configuration } from "../api/configurations.js";
import { ProtectedRoute } from "../components/auth/ProtectedRoute.js";
import { EventDetailsPanel, type DetailsPageLayout } from "../components/editor/EventDetailsPanel.js";
import { BACK_TO_THE_PLAN, DetailsPageFrame, FrameHeading, READING_THE_DETAILS, whyOnlyToRead } from "../components/editor/EventDetailsOnItsPage.js";
import { ActivityStatus } from "../components/shared/Activity.js";
import { signInWaitedFor, useDetailsWaiting } from "../lib/event-details-kept.js";
import { getDefaultRoute } from "../lib/role-routing.js";
import { useSignInElsewhere } from "../lib/sign-in-elsewhere.js";
import { useAuthStore, type AuthUser } from "../stores/auth-store.js";
import "./PlanDetailsPage.css";

// ---------------------------------------------------------------------------
// /plan/:configId/details: what the venue has to know about a plan and the room
// does not show. Whom to call on the day, access, deadlines, doors, dietary
// needs. The older planner has the same sheet over its own room
// (EventDetailsPanel); this is that sheet as a page of its own, for a planner
// that is not part of this application, and for a link in a mail.
//
// Somebody signed in only: the API answers the plan's owner and the venue's
// people, and the page says so to anybody else.
// ---------------------------------------------------------------------------

/** What a plan is called that nobody has named (packages/api: the name a new plan is given). */
const UNNAMED = "Untitled Layout";

interface Closed {
  readonly heading: string;
  readonly words: string;
  readonly again: boolean;
  /** The same to somebody who had the plan open, and has words on the page. */
  readonly since: string;
}
interface Read {
  readonly kind: "read";
  readonly plan: Configuration;
  /** Whoever was signed in when it was read. */
  readonly by: string;
  /** Read once, and refused since. */
  readonly closed: Closed | null;
  /** The plan has taken a save since it was read: whatever was in the way of one then is over, until it is read again. */
  readonly tookASave: boolean;
  /** When that save landed, also in the first reading after it: the sheet that says so may have to go. */
  readonly savedAt: Date | null;
}
type Reading = { readonly kind: "reading" } | Read | { readonly kind: "closed"; readonly closed: Closed };

function closedBy(error: unknown): Closed {
  if (error instanceof ApiError && error.status === 403) {
    return { heading: "This plan isn’t open to you", words: "It isn’t in your account.", again: false, since: "This plan isn’t open to you any more." };
  }
  if (error instanceof ApiError && (error.status === 404 || error.status === 400)) {
    return { heading: "There is no plan at this address", words: "It may have been removed. Check that you have the whole link.", again: false, since: "This plan isn’t here any more. It may have been removed." };
  }
  const why = plainFailureWords(error).trim();
  return { heading: "The details couldn’t be opened", words: why === "" ? "Check your connection, then try again." : why, again: true, since: "" };
}

/** After a later look: what has been read once stays over a connection that drops, and not over a refusal. */
function afterAFailure(now: Reading, error: unknown, by: string): Reading {
  const closed = closedBy(error);
  if (now.kind !== "read" || now.by !== by) return { kind: "closed", closed };
  return closed.again ? now : { ...now, closed, tookASave: false };
}

/** The plan as it has just been read. */
function afterAReading(now: Reading, plan: Configuration, by: string): Reading {
  return { kind: "read", plan, by, closed: null, tookASave: false, savedAt: now.kind === "read" && now.by === by && now.tookASave ? now.savedAt : null };
}

/** Why the details can only be read now: the server refuses a change of a plan that is out for review, approved or put away. */
function onlyToRead(plan: Configuration, user: AuthUser | null): string | null {
  const status: ConfigurationReviewStatus | null = plan.reviewStatus ?? null;
  if (user === null || status === null || isPlannerEditable(status)) return null;
  // The venue's own administrator, and ours, can change them all the same.
  if (user.platformRole === "admin" || (user.role === "admin" && user.venueId === plan.venueId)) return null;
  const tell = isClientSideRole(user.role) ? " If something has to change, tell the venue." : "";
  if (status === "approved") return `This plan is approved, so its details can only be read now.${tell}`;
  if (status === "archived") return "This plan is archived, so its details can only be read now.";
  return `This plan is with the venue for review, so its details can only be read until it is answered or withdrawn.${tell}`;
}

/** The guests a plan says it is for. A plan is made with 0 until somebody says how many. */
function guestsOf(plan: Configuration): number | null {
  return typeof plan.guestCount === "number" && plan.guestCount > 0 ? plan.guestCount : null;
}

/** What the sheet is opened on: details that can be changed, or else the very ones that can only be read. */
function openedOn(plan: Configuration, isOnlyRead: boolean): string {
  return isOnlyRead ? `to read: ${JSON.stringify(plan.metadata ?? null)}` : "to change";
}

interface Said {
  readonly because: string | null;
  readonly isFirst: boolean;
  /** Which sheet stood on the page, and whether the one before it went as its words were saved. */
  readonly sheet: number;
  readonly isSaved: boolean;
}
/** The sheet on the page: what it was opened on, the how manieth it is, and when the words of the one before it were saved. */
interface Opened { readonly on: string | null; readonly times: number; readonly savedAt: Date | null }

/** The page of one plan. Another plan's is another page: its address is its key. */
function PlanDetails({ configId }: { readonly configId: string }): ReactElement {
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const userId = user?.id ?? null;
  const [reading, setReading] = useState<Reading>({ kind: "reading" });
  const [attempt, setAttempt] = useState(0);
  const isAsking = useRef(false);
  const [open, setOpen] = useState(true);
  const holdsWords = useDetailsWaiting(configId, userId) !== null;
  const address = `/plan/${encodeURIComponent(configId)}`;
  // Signed out over words that are not saved, the page asks for a sign-in in another tab: nothing but a look tells it of one.
  useSignInElsewhere(userId === null ? signInWaitedFor(configId) : null);

  useEffect(() => {
    // Signed out with words on the page that are not saved: they stand (ProtectedDetails), and nobody may read the plan now.
    if (userId === null) return;
    let isOver = false;
    isAsking.current = true;
    const ends = (next: (now: Reading) => Reading): void => {
      if (isOver) return;
      isAsking.current = false;
      setReading(next);
    };
    getConfig(configId).then(
      (plan) => { ends((now) => afterAReading(now, plan, userId)); },
      (error: unknown) => { ends((now) => afterAFailure(now, error, userId)); },
    );
    return () => { isOver = true; };
  }, [configId, userId, attempt]);

  // Looked at again, a plan that could only be read may have been answered or withdrawn meanwhile, and the other way round.
  useEffect(() => {
    const look = (): void => { if (document.visibilityState === "visible") setAttempt((n) => n + 1); };
    // Beside another window the page is never out of sight. A tab that comes back says both: one question is enough.
    const comeBack = (): void => { if (!isAsking.current) look(); };
    document.addEventListener("visibilitychange", look);
    window.addEventListener("focus", comeBack);
    return () => { document.removeEventListener("visibilitychange", look); window.removeEventListener("focus", comeBack); };
  }, []);

  // A plan that has just taken a save can be changed, whatever was read of it before. How it stands is asked at once. On the
  // page by the time the words are called saved: that is told to every page at once, ahead of what still waits to be drawn, and
  // a sheet with nothing unsaved on it would be put away over the old reason.
  const onSaved = useCallback((at: Date): void => {
    flushSync(() => { setReading((now) => (now.kind === "read" ? { ...now, closed: null, tookASave: true, savedAt: at } : now)); });
    setAttempt((n) => n + 1);
  }, []);

  // Once the sheet has closed over a move of the person's own, that move goes on by itself.
  const onClose = useCallback((held: boolean): void => {
    setOpen(false);
    if (!held) void navigate(address, { replace: true });
  }, [navigate, address]);

  // What was read for one person is not shown to the next one to sign in here. Signed out, it stands for whoever's words wait.
  const read = reading.kind === "read" && (userId === null || reading.by === userId) ? reading : null;
  const because = read === null || read.tookASave ? null : read.closed?.since ?? onlyToRead(read.plan, user);

  // The sheet holds the details as they were when it was opened. When the plan goes out for review, what counts is what the
  // venue was told; when it comes back, a client's remembered allergy note has its place again: either way the sheet is opened
  // anew. One with words on it that are not saved stays as it is until they are saved or taken back.
  const isAnswerable = read !== null && userId !== null;
  const standsOn = isAnswerable ? openedOn(read.plan, because !== null) : null;
  const [opened, setOpened] = useState<Opened>({ on: null, times: 0, savedAt: null });
  if (isAnswerable && standsOn !== null && standsOn !== opened.on && (opened.on === null || !holdsWords)) setOpened({ on: standsOn, times: opened.times + 1, savedAt: read.savedAt });

  // Whether they can be changed is read out when it turns, from an element that stood in the page before. So is a save whose own
  // words went with its sheet.
  const [said, setSaid] = useState<Said | null>(null);
  if (isAnswerable && (said === null || said.because !== because || said.sheet !== opened.times)) {
    setSaid({ because, isFirst: said === null || (said.isFirst && said.because === because), sheet: opened.times, isSaved: said !== null && said.sheet !== opened.times && opened.savedAt !== null });
  }
  const saidWords = said === null ? "" : [
    said.isSaved ? "Details saved." : "",
    said.isFirst ? "" : said.because === null ? "These details can be changed again." : whyOnlyToRead(said.because, holdsWords),
  ].filter((words) => words !== "").join(" ");

  const back = <Link className="pd-way" to={address} replace>{BACK_TO_THE_PLAN}</Link>;
  // A refusal closes the page to what was read before it, but never to words that somebody has typed: those are theirs to copy.
  const closed = reading.kind === "closed" ? reading.closed : holdsWords ? null : read?.closed ?? null;
  if (closed !== null) {
    return (
      <DetailsPageFrame
        foot={closed.again
          ? <>{back}<button type="button" className="pd-way pd-way--first" onClick={() => { setReading({ kind: "reading" }); setAttempt((n) => n + 1); }}>Try again</button></>
          : <Link className="pd-way pd-way--first" to={user === null ? "/" : getDefaultRoute(user.role, user.platformRole)}>Go to your home page</Link>}
      >
        <FrameHeading isInAnothersPlace={opened.times > 0}>{closed.heading}</FrameHeading>
        <p role="alert">{closed.words}</p>
      </DetailsPageFrame>
    );
  }
  if (read === null) {
    return <DetailsPageFrame foot={back}><h1>Details for the venue</h1><ActivityStatus>{READING_THE_DETAILS}</ActivityStatus></DetailsPageFrame>;
  }
  const { plan } = read;
  if (plan.isPublicPreview) {
    return (
      <DetailsPageFrame foot={back}>
        <h1>This plan is in no account yet</h1>
        <p>Whoever made it has to save it to an account first. Then they can tell the venue whom to call on the day.</p>
      </DetailsPageFrame>
    );
  }
  const page: DetailsPageLayout = {
    configId, venueId: plan.venueId, guests: guestsOf(plan), onlyToRead: because, isInAnothersPlace: opened.times > 1, savedAt: opened.savedAt, onSaved,
    // Signed out, nobody knows who is at the screen: not whose plan it is, either.
    name: userId === null || plan.name === UNNAMED ? null : plan.name,
  };
  return (
    <>
      {!open && <div className="pd-ground" />}
      <p className="vv-sr-only" role="status">{saidWords}</p>
      <EventDetailsPanel key={opened.times} open={open} onClose={onClose} page={page} />
    </>
  );
}

/**
 * Whoever is not signed in is sent to sign in, and comes back here. But a
 * sign-in that ends while something typed on the page is not saved leaves the
 * page where it is: the sheet says what became of it, and how to have it back
 * (EventDetailsSignedOut). Going to the sign-in would lose it.
 */
export function PlanDetailsPage(): ReactElement {
  const { configId = "" } = useParams();
  const isSignedIn = useAuthStore((state) => state.isAuthenticated);
  const [wasSignedIn, setWasSignedIn] = useState(isSignedIn);
  if (isSignedIn && !wasSignedIn) setWasSignedIn(true);
  const waits = useDetailsWaiting(configId, null) !== null;

  useEffect(() => {
    const before = document.title;
    document.title = "Details for the venue · Venviewer";
    return () => { document.title = before; };
  }, []);

  const details = <PlanDetails key={configId} configId={configId} />;
  return isSignedIn || (wasSignedIn && waits) ? details : <ProtectedRoute>{details}</ProtectedRoute>;
}
