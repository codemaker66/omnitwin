import { useState, type FormEvent, type ReactNode } from "react";
import { matchPath, useParams } from "react-router-dom";
import { useClerk, useUser } from "@clerk/react";
import { TRADES_HALL_ENQUIRY_VENUE_SLUG, VENUE_ACCESS_ENQUIRY_TYPE } from "@omnitwin/types";
import { useAuthStore } from "../../stores/auth-store.js";
import { submitGuestEnquiry } from "../../api/configurations.js";
import { EARLIER_MAY_HAVE_ARRIVED, ENQUIRY_ANSWER_LIMIT_MS, enquiryWasRefused, enquiryLimitRefusal, enquiryLimitWords, type EnquiryLimitRefusal } from "../../api/enquiry-limit-words.js";
import { authRouteWithReturnTo, getAuthReturnTo } from "../../lib/auth-return.js";
import { letPageGo } from "../../lib/page-leave.js";
import { CLIENT_HOME_ROUTE } from "../../lib/role-routing.js";
import { NO_EVENT_FOR_THIS_ACCOUNT, NOT_THIS_ACCOUNT } from "../../lib/take-up-first.js";
import { isTradesHallVenueSlug } from "../../lib/trades-hall-slugs.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { ArrivalCurtainLift } from "../shared/ArrivalCurtainLift.js";
import { personConfirmedHere } from "./confirmed-here.js";
import { leaveThisDevice, SIGN_OUT_UNFINISHED, signOutHere } from "./leave-device.js";
import { useSignOutLayouts } from "./sign-out-layouts.js";
import "./WorkspaceAccessGate.css";

/** Where a request for access sent from this page is recorded, in the words
 *  the form says it with. The enquiry route stores the request under that
 *  venue; who is then told of it (the venue's own team, or an address the
 *  deployment names when the venue has nobody to tell) is the route's, so the
 *  card promises a record, never a reader or a reply. */
interface AccessDesk {
  /** The venue the request is filed with, by the slug the enquiry route knows. */
  readonly venueSlug: string;
  /** The venue, in words: its name, or the address of its own planner. */
  readonly venue: string;
  /** Said before sending: where it is recorded, and what goes with it. */
  readonly goesTo: string;
}

const HOUSE_VENUE = "Trades Hall Glasgow";

/**
 * Where a request for access goes. A page whose address names a venue (the
 * venue's own planner address, /v/:venueSlug/plan) sends it to that venue and
 * to no other: if that venue takes no requests the person is told so, and
 * their email and note are not sent for a different venue in its place. Any
 * other page cannot tell which venue the person means. This deployment's one
 * venue takes those, and the form names it before anything is sent, so nobody
 * is left thinking their own venue received it.
 */
function accessDeskFor(addressVenueSlug: string | undefined): AccessDesk {
  if (addressVenueSlug !== undefined && !isTradesHallVenueSlug(addressVenueSlug)) {
    const venue = `the venue at /v/${addressVenueSlug}/plan`;
    return {
      venueSlug: addressVenueSlug,
      venue,
      // Said before anything is known of the venue: the enquiry route takes
      // requests only for the venues it publishes, so this promises no delivery.
      goesTo: `A request sent here is recorded for ${venue}, with this email address. `
        + "If that venue takes no requests here, you are told when you send, and nothing is sent for another venue instead.",
    };
  }
  return {
    // The house's venue has two spellings; the enquiry route knows this one.
    venueSlug: TRADES_HALL_ENQUIRY_VENUE_SLUG,
    venue: HOUSE_VENUE,
    goesTo: addressVenueSlug === undefined
      ? `A request sent here is recorded for ${HOUSE_VENUE}, with this email address. For another venue, ask your contact there to invite this email.`
      : `A request sent here is recorded for ${HOUSE_VENUE}, with this email address.`,
  };
}

/** The sign-in pages, where a return address names the page the person is on their way to. */
const SIGN_IN_PATH = /^\/(?:login|register)(?:\/|$)/iu;

/**
 * The venue the page is for: the one its own address names
 * (/v/:venueSlug/plan), or, on the sign-in pages, the one named by the planner
 * address the person returns to once signed in (an event link sends a person
 * who is not signed in to /login?returnTo=/v/<venue>/plan). The return
 * address is read and checked as the sign-in page itself reads it
 * (auth-return.ts). It is read from the window, whose address the app's
 * router keeps.
 */
function addressVenueSlug(routeVenueSlug: string | undefined): string | undefined {
  if (routeVenueSlug !== undefined) return routeVenueSlug;
  if (typeof window === "undefined" || !SIGN_IN_PATH.test(window.location.pathname)) return undefined;
  const returnTo = getAuthReturnTo(window.location.search);
  if (returnTo === null) return undefined;
  const returnPath = returnTo.split(/[?#]/u, 1)[0] ?? "/";
  return matchPath("/v/:venueSlug/plan", returnPath)?.params.venueSlug;
}

/** An event's own page or "Your events", which a venue lets a client in to by their address. */
interface EventsPlace {
  /** The page as it is headed. */
  readonly title: "Your event" | "Your events";
  /** Its whole address, to come back to under another account. */
  readonly address: string;
  /** Said while this account opens nothing there. */
  readonly notThisAccount: string;
}

/** Which of the two the card stands in front of, or, on the sign-in pages, which the person returns to once signed
 *  in; null for any other page. Read from the window, as the venue above is. */
function eventsPlace(): EventsPlace | null {
  if (typeof window === "undefined") return null;
  const { pathname, search, hash } = window.location;
  const address = SIGN_IN_PATH.test(pathname) ? getAuthReturnTo(search) : `${pathname}${search}${hash}`;
  const path = address?.split(/[?#]/u, 1)[0];
  if (address === null || path === undefined) return null;
  if (matchPath(CLIENT_HOME_ROUTE, path) !== null) return { title: "Your events", address, notThisAccount: NO_EVENT_FOR_THIS_ACCOUNT };
  return matchPath(`${CLIENT_HOME_ROUTE}/:eventId`, path) === null ? null : { title: "Your event", address, notThisAccount: NOT_THIS_ACCOUNT };
}

type RequestState = "idle" | "sending" | "sent" | "error" | "unconfirmed" | "unreachable";

/** What a failed request means for the person:
 *  - the enquiry route's own "not found" (its code, not only the status): the
 *    venue takes no requests here, for the house's venue as for any other, and
 *    trying again cannot help;
 *  - any other refusal: nothing was recorded, and trying again may work;
 *  - no answer, a server failure, or an answer that could not be read: the
 *    request may have been recorded, so it is sent again as it is, and goes once. */
function failedRequestState(error: unknown): RequestState {
  if (!enquiryWasRefused(error)) return "unconfirmed";
  return error.status === 404 && error.code === "NOT_FOUND" ? "unreachable" : "error";
}

/** One venue's request form, as one sign-in left it. */
interface RequestMemory {
  readonly open: boolean;
  readonly note: string;
  readonly state: RequestState;
  /** The limit the request was refused for, and when; null for any other end. */
  readonly limited: { readonly refusal: EnquiryLimitRefusal; readonly at: number } | null;
  /** Whether a request sent from it had no answer: it may have arrived, whatever became of a later one. */
  readonly unanswered: boolean;
}

const FRESH_REQUEST: RequestMemory = { open: false, note: "", state: "idle", limited: null, unanswered: false };

/** The request forms of the sign-in at the card, one for each venue. */
interface RequestsOfSignIn {
  readonly signIn: string;
  readonly byVenue: Readonly<Partial<Record<string, RequestMemory>>>;
}

type RememberRequest = (signIn: string, venueSlug: string, change: Partial<RequestMemory>) => void;

/** The sign-in a request form belongs to: the identity and the email the card shows. */
function signInAt(state: { readonly accessIdentity: string | null; readonly accessEmail: string | null }): string {
  return `${state.accessIdentity ?? ""} ${state.accessEmail ?? ""}`;
}

/**
 * The public dead end, closed.
 *
 * An uninvited but signed-in identity used to be told to "ask your Venviewer
 * contact" with no way to ask. This posts that ask to the same public enquiry
 * route the site's own enquiry form uses, tagged as a venue-access request so
 * the inbox can tell it from a booking. The email is the one already being
 * refused, so the venue answers the identity it is actually looking at.
 *
 * The form's note, a request on its way and the receipt are kept by the card
 * for each sign-in and venue (RequestsOfSignIn), not by this form: the
 * planner's addresses share one page, so browser Back or Forward can move the
 * same card to another venue's address. A note typed for one venue is never
 * offered for another, and an answer that comes after such a move is kept with
 * the venue it was sent for.
 */
function RequestAccessForm({ desk, email, signIn, memory, remember }: {
  readonly desk: AccessDesk;
  readonly email: string;
  readonly signIn: string;
  readonly memory: RequestMemory;
  readonly remember: RememberRequest;
}): React.ReactElement {
  const { open, note, state, limited, unanswered } = memory;
  /** When this form was drawn: a refusal the card kept from before is said as it stands now, not as it stood then. */
  const [openedAt] = useState(() => Date.now());
  const limitWords = limited === null ? null : openedAt > limited.at
    ? enquiryLimitWords(limited.refusal, "before", openedAt)
    : enquiryLimitWords(limited.refusal, "now", limited.at);
  const venueSlug = desk.venueSlug;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    remember(signIn, venueSlug, { state: "sending", limited: null });
    let answered: RequestState;
    let answeredLimited: RequestMemory["limited"] = null;
    try {
      await submitGuestEnquiry({
        venueSlug,
        // Sent from the website, not the walkthrough.
        source: "website",
        email,
        eventType: VENUE_ACCESS_ENQUIRY_TYPE,
        message: note.trim().length > 0
          ? `Venue access request from ${email}. ${note.trim()}`
          : `Venue access request from ${email}.`,
      }, { stopAfterMs: ENQUIRY_ANSWER_LIMIT_MS });
      answered = "sent";
    } catch (error) {
      // Nothing is sent for another venue in its place, whatever the failure.
      answered = failedRequestState(error);
      const at = Date.now();
      const refusal = enquiryLimitRefusal(error, at);
      if (refusal !== null) answeredLimited = { refusal, at };
    }
    // An answer that comes once another sign-in has the card belongs to nobody here now.
    if (signInAt(useAuthStore.getState()) !== signIn) return;
    remember(signIn, venueSlug, { state: answered, limited: answeredLimited, unanswered: unanswered || answered === "unconfirmed" });
  };

  if (state === "sent") {
    return (
      <p role="status" className="workspace-access__request-sent">
        Request recorded for {desk.venue}, with {email}.
      </p>
    );
  }

  if (!open) {
    return (
      <p>
        <button type="button" className="workspace-access__request-open" onClick={() => { remember(signIn, venueSlug, { open: true }); }}>
          Request access
        </button>
      </p>
    );
  }

  const sending = state === "sending";
  return (
    <form className="workspace-access__request" onSubmit={(event) => { void handleSubmit(event); }}>
      <p id="workspace-access-desk" className="workspace-access__request-desk">{desk.goesTo}</p>
      <label htmlFor="workspace-access-note">A note with your request (optional)</label>
      <textarea id="workspace-access-note" name="note" rows={3} maxLength={500} value={note}
        aria-describedby="workspace-access-desk"
        disabled={sending} onChange={(event) => { remember(signIn, venueSlug, { note: event.target.value }); }} />
      {/* Once the venue is known to take no requests, sending again cannot help. The note stays, to copy. */}
      {state !== "unreachable" && (
        <button type="submit" disabled={sending} aria-busy={sending}>
          {sending && <ActivityIndicator size={18} />}
          {sending ? "Sending…" : "Send request"}
        </button>
      )}
      {state === "error" && (
        <p role="alert">That request did not send. {limitWords ?? "Please try again."}{unanswered && ` ${EARLIER_MAY_HAVE_ARRIVED}`}</p>
      )}
      {state === "unconfirmed" && (
        <p role="alert">We could not confirm that this request arrived. Send it again: unchanged, it goes once.</p>
      )}
      {state === "unreachable" && (
        <p role="alert">
          To reach {desk.venue}, ask your contact there to invite {email}. It takes no requests here.
        </p>
      )}
    </form>
  );
}

/**
 * The card's "Use another account": the same way out as the staff header's
 * Sign Out (leave-device.ts). A person confirmed in this tab with this same
 * sign-in is put in front of the card when a check made behind a later page
 * is refused or cannot be made (the store lets them go: auth-store.ts,
 * failAccessCheck). Layout changes kept on this device under their name are
 * asked about first and removed, then this device's alerts are forgotten, and
 * only then does the account sign out. After a reload nobody has been
 * confirmed in this tab, so nothing is asked: what such a person kept stays
 * until it expires or they return. The button stays in sight, so staying needs
 * no other focus.
 */
function UseAnotherAccount({ identity, leads, signingOut, onLeaving, onOvertaken, signOut }: {
  readonly identity: string | null;
  /** Whether it is the one thing on the card that helps. */
  readonly leads: boolean;
  readonly signingOut: boolean;
  readonly onLeaving: () => void;
  readonly onOvertaken: () => void;
  readonly signOut: () => void;
}): React.ReactElement {
  const keptWork = useSignOutLayouts(personConfirmedHere(identity), () => undefined);
  return (
    <>
      <button type="button" className={leads ? undefined : "workspace-access__secondary"} aria-disabled={signingOut} aria-busy={signingOut}
        onClick={() => { if (!signingOut) leaveThisDevice({ askFirst: keptWork.askFirst, onLeaving, onOvertaken, signOut }); }}>
        {signingOut && <ActivityIndicator size={18} />}
        {signingOut ? "Signing out…" : "Use another account"}
      </button>
      {keptWork.question}
    </>
  );
}

/** Keep a signed-in account out of operational pages until access is resolved. */
export function WorkspaceAccessGate({ children }: { readonly children: ReactNode }): React.ReactElement {
  const { accessStatus, accessEmail, accessIdentity, error, retryAccess } = useAuthStore();
  const clerk = useClerk();
  const { isLoaded, isSignedIn, user } = useUser();
  // Whose sign-out is on its way from this card, or did not finish.
  const [wayOut, setWayOut] = useState<{ readonly signIn: string | null; readonly state: "going" | "unfinished" } | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [requests, setRequests] = useState<RequestsOfSignIn>({ signIn: "", byVenue: {} });
  const desk = accessDeskFor(addressVenueSlug(useParams<{ venueSlug?: string }>().venueSlug));

  // An access check that was under way at the press can be granted while the sign-out goes, or before it is
  // known to have failed. The card stands until the person has seen how it ended: nobody who asked to leave is
  // shown the workspace instead, and one that did not finish is said here and nowhere else.
  const letIn = accessStatus === "ready";
  const leaving = wayOut !== null && wayOut.signIn === accessIdentity ? wayOut.state : null;
  const signingOut = leaving === "going";
  if (accessStatus === "signed_out" || (letIn && leaving === null)) {
    return <>{children}</>;
  }

  const checking = accessStatus === "checking";
  const pending = accessStatus === "pending";
  const events = eventsPlace();
  const primaryEmail = user?.primaryEmailAddress;
  const needsVerification = !letIn && isLoaded && isSignedIn && primaryEmail !== undefined && primaryEmail !== null
    && primaryEmail.verification.status !== "verified";
  // A client's own page asks for no access to the venue: what helps there is the address that the venue wrote to.
  const wrongAccount = pending && !needsVerification && events !== null;
  const handleOpenProfile = (): void => {
    setProfileError(null);
    try {
      clerk.openUserProfile();
    } catch {
      setProfileError("Account settings did not open. Please try again.");
    }
  };
  const finishSignOut = async (): Promise<void> => {
    // The card stands in front of the page until the next one is there, so there is nobody to forget on it.
    // An event's address goes with them: whoever signs in next, or makes an account, comes back to it.
    const out = await signOutHere({ provider: clerk, next: events === null ? "/login" : authRouteWithReturnTo("/login", events.address) });
    if (!out) setWayOut({ signIn: accessIdentity, state: "unfinished" });
    // Gone, or somebody else has signed in meanwhile: this sign-out has nothing left to say.
    else if (useAuthStore.getState().accessIdentity !== accessIdentity) setWayOut(null);
  };
  const signIn = signInAt({ accessIdentity, accessEmail });
  const remember: RememberRequest = (forSignIn, venueSlug, change) => {
    setRequests((all) => {
      const byVenue: RequestsOfSignIn["byVenue"] = all.signIn === forSignIn ? all.byVenue : {};
      return { signIn: forSignIn, byVenue: { ...byVenue, [venueSlug]: { ...(byVenue[venueSlug] ?? FRESH_REQUEST), ...change } } };
    });
  };
  const handleLeaving = (): void => {
    setWayOut({ signIn: accessIdentity, state: "going" });
    // The account is signed out, then the page is left: nothing on it should hold that.
    letPageGo(true);
  };
  // Another sign-in took the tab before this one was gone: the page holds again, and the way out is offered again.
  const handleOvertaken = (): void => {
    letPageGo(false);
    setWayOut(null);
  };
  // Staying after all: what was said of the sign-out goes with it.
  const handleCheck = (): void => {
    setWayOut(null);
    retryAccess();
  };

  return (
    <main className="workspace-access" aria-label="Your Venviewer account">
      {/* On a planner path the arrival curtain would hide this card for good: lift it once the card asks
          something of the visitor. While access is still being checked the curtain stays, so a first check
          that is granted hands the same arrival on to the planner without a flash. After the card has
          lifted it, the planner covers again: EditorPage begins a new arrival while the layout loads, and
          the room begins one when it mounts onto a layout already open (registerSceneMount). */}
      {!checking && <ArrivalCurtainLift />}
      <section className="workspace-access__card">
        <a className="workspace-access__brand" href="/">Venviewer</a>
        <h1>{checking || letIn ? events?.title ?? "Venue access" : needsVerification ? "Verify your email" : pending ? events?.title ?? "Venue access pending" : "Connection unavailable"}</h1>
        {accessEmail !== null && accessEmail !== "" && <p className="workspace-access__email"><strong>{accessEmail}</strong></p>}
        {checking && <ActivityStatus variant="panel">Checking access…</ActivityStatus>}
        {!checking && !letIn && (
          <>
            {needsVerification ? <p role="status">In account settings, open your email menu under Email addresses and choose Complete verification. Then return here and choose Check my access.</p> : <>
              <p role={pending ? "status" : "alert"}>{!pending ? error
                : events?.notThisAccount ?? "Ask your Venviewer contact to grant this email venue access."}</p>
              {pending && <p>{events === null ? "Invited? Sign in with your invitation email." : "If it has not, ask your contact there to invite this address."}</p>}
            </>}
          </>
        )}
        {/* The request form belongs to the sign-in being refused and to the venue it is for. The card keeps
            it while access is checked again or cannot be confirmed, so a note typed and the receipt of a request
            sent are still there when the answer comes back. Another sign-in, or another venue, gets a form of
            its own. */}
        {pending && !needsVerification && !wrongAccount && accessEmail !== null && accessEmail !== "" && (
          <RequestAccessForm key={`${signIn} ${desk.venueSlug}`} desk={desk} email={accessEmail} signIn={signIn}
            memory={(requests.signIn === signIn ? requests.byVenue[desk.venueSlug] : undefined) ?? FRESH_REQUEST}
            remember={remember} />
        )}
        <div className="workspace-access__actions">
          {!checking && needsVerification && <button type="button" onClick={handleOpenProfile} disabled={signingOut}>Open account settings</button>}
          {!checking && !wrongAccount && <button type="button" onClick={handleCheck} disabled={signingOut}>Check my access</button>}
          {/* Keyed by the sign-in: a question about one person's kept layouts goes when another sign-in takes
              the card, so nobody else can discard them. */}
          <UseAnotherAccount key={accessIdentity ?? ""} identity={accessIdentity} leads={wrongAccount} signingOut={signingOut}
            onLeaving={handleLeaving} onOvertaken={handleOvertaken} signOut={() => { void finishSignOut(); }} />
          {wrongAccount && <button type="button" className="workspace-access__secondary" onClick={handleCheck} disabled={signingOut}>Check my access</button>}
          <a className="workspace-access__secondary" href="/">Back to Venviewer</a>
        </div>
        {profileError !== null && profileError !== "" && <p role="alert">{profileError}</p>}
        {leaving === "unfinished" && <p role="alert">{SIGN_OUT_UNFINISHED}</p>}
      </section>
    </main>
  );
}
