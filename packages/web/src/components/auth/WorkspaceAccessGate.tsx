import { useState, type FormEvent, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { useClerk, useUser } from "@clerk/react";
import { TRADES_HALL_ENQUIRY_VENUE_SLUG, VENUE_ACCESS_ENQUIRY_TYPE } from "@omnitwin/types";
import { useAuthStore } from "../../stores/auth-store.js";
import { ApiError } from "../../api/client.js";
import { submitGuestEnquiry } from "../../api/configurations.js";
import { letPageGo } from "../../lib/page-leave.js";
import { isTradesHallVenueSlug } from "../../lib/trades-hall-slugs.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { ArrivalCurtainLift } from "../shared/ArrivalCurtainLift.js";
import { personConfirmedHere } from "./confirmed-here.js";
import { leaveThisDevice } from "./leave-device.js";
import { useSignOutLayouts } from "./sign-out-layouts.js";
import "./WorkspaceAccessGate.css";

/** Who reads a request for access sent from this page, in the words the form
 *  says it with. */
interface AccessDesk {
  /** The venue the request is filed with, by the slug the enquiry route knows. */
  readonly venueSlug: string;
  /** Said before sending: who will read it, and what goes with it. */
  readonly goesTo: string;
  /** The note's label. */
  readonly noteLabel: string;
  /** Said once it is sent; the email it will be answered at follows. */
  readonly sentTo: string;
  /** The page's own address named this venue, and it is not the house's. */
  readonly byAddress: boolean;
}

const HOUSE_TEAM = "the Trades Hall Glasgow team";

/**
 * Where a request for access goes. A page whose address names a venue (the
 * venue's own planner address, /v/:venueSlug/plan) sends it to that venue and
 * to no other: if that venue takes no requests the person is told so, and
 * their email and note are not handed to a different venue in its place. Any
 * other page cannot tell which venue the person means. This deployment's one
 * venue reads those, and the form names it before anything is sent, so nobody
 * is left thinking their own venue received it.
 */
function accessDeskFor(addressVenueSlug: string | undefined): AccessDesk {
  if (addressVenueSlug !== undefined && !isTradesHallVenueSlug(addressVenueSlug)) {
    return {
      venueSlug: addressVenueSlug,
      // Said before anything is known of the venue: the enquiry route takes
      // requests only for the venues it publishes, so this promises no delivery.
      goesTo: "This request is for this venue's team alone, with this email address. "
        + "If the venue does not take requests here, you will be told when you send, and it goes to nobody else.",
      noteLabel: "A note for the venue's team (optional)",
      sentTo: "Request sent to the venue this page is for. Its team will reply to",
      byAddress: true,
    };
  }
  return {
    // The house's venue has two spellings; the enquiry route knows this one.
    venueSlug: TRADES_HALL_ENQUIRY_VENUE_SLUG,
    goesTo: addressVenueSlug === undefined
      ? `Your request goes to ${HOUSE_TEAM}, with this email address. For another venue, ask your contact there to invite this email.`
      : `Your request goes to ${HOUSE_TEAM}, with this email address.`,
    noteLabel: `A note for ${HOUSE_TEAM} (optional)`,
    sentTo: `Request sent to ${HOUSE_TEAM}. They will reply to`,
    byAddress: false,
  };
}

/**
 * The public dead end, closed.
 *
 * An uninvited but signed-in identity used to be told to "ask your Venviewer
 * contact" with no way to ask. This posts that ask to the same public enquiry
 * route the site's own enquiry form uses, tagged as a venue-access request so
 * the inbox can tell it from a booking. The email is the one already being
 * refused, so the venue answers the identity it is actually looking at.
 */
function RequestAccessForm({ email }: { readonly email: string }): React.ReactElement {
  const desk = accessDeskFor(useParams<{ venueSlug?: string }>().venueSlug);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error" | "unreachable">("idle");
  // The receipt names who the request went to, not who this address would
  // send to now: the planner's addresses share one page, so the card and its
  // receipt stay through a move to another venue's address.
  const [sentTo, setSentTo] = useState("");

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setState("sending");
    try {
      await submitGuestEnquiry({
        venueSlug: desk.venueSlug,
        // Sent from the website, not the walkthrough.
        source: "website",
        email,
        eventType: VENUE_ACCESS_ENQUIRY_TYPE,
        message: note.trim().length > 0
          ? `Venue access request from ${email}. ${note.trim()}`
          : `Venue access request from ${email}.`,
      });
      setSentTo(desk.sentTo);
      setState("sent");
    } catch (error) {
      // The venue of the address takes no requests (the route answers "not
      // found" for it): trying again cannot help, and nothing goes elsewhere.
      setState(desk.byAddress && error instanceof ApiError && error.status === 404 ? "unreachable" : "error");
    }
  };

  if (state === "sent") {
    return (
      <p role="status" className="workspace-access__request-sent">
        {sentTo} {email}.
      </p>
    );
  }

  if (!open) {
    return (
      <p>
        <button type="button" className="workspace-access__request-open" onClick={() => { setOpen(true); }}>
          Request access
        </button>
      </p>
    );
  }

  const sending = state === "sending";
  return (
    <form className="workspace-access__request" onSubmit={(event) => { void handleSubmit(event); }}>
      <p id="workspace-access-desk" className="workspace-access__request-desk">{desk.goesTo}</p>
      <label htmlFor="workspace-access-note">{desk.noteLabel}</label>
      <textarea id="workspace-access-note" name="note" rows={3} maxLength={500} value={note}
        aria-describedby="workspace-access-desk"
        disabled={sending} onChange={(event) => { setNote(event.target.value); }} />
      {/* Once the venue is known to take no requests, sending again cannot help, and each try would spend one of
          the few requests an hour the public route allows this connection. The note stays, to copy. */}
      {state !== "unreachable" && (
        <button type="submit" disabled={sending} aria-busy={sending}>
          {sending && <ActivityIndicator size={18} />}
          {sending ? "Sending…" : "Send request"}
        </button>
      )}
      {state === "error" && <p role="alert">That request did not send. Please try again.</p>}
      {state === "unreachable" && (
        <p role="alert">
          Ask your contact at the venue to invite {email}. A request from this page cannot reach the venue it is for.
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
function UseAnotherAccount({ identity, signingOut, onLeaving, onOvertaken, signOut }: {
  readonly identity: string | null;
  readonly signingOut: boolean;
  readonly onLeaving: () => void;
  readonly onOvertaken: () => void;
  readonly signOut: () => void;
}): React.ReactElement {
  const keptWork = useSignOutLayouts(personConfirmedHere(identity), () => undefined);
  return (
    <>
      <button type="button" className="workspace-access__secondary" disabled={signingOut}
        aria-busy={signingOut} onClick={() => { leaveThisDevice({ askFirst: keptWork.askFirst, onLeaving, onOvertaken, signOut }); }}>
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
  const { signOut, openUserProfile } = useClerk();
  const { isLoaded, isSignedIn, user } = useUser();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  if (accessStatus !== "checking" && accessStatus !== "pending" && accessStatus !== "error") {
    return <>{children}</>;
  }

  const checking = accessStatus === "checking";
  const pending = accessStatus === "pending";
  const primaryEmail = user?.primaryEmailAddress;
  const needsVerification = isLoaded && isSignedIn && primaryEmail !== undefined && primaryEmail !== null
    && primaryEmail.verification.status !== "verified";
  const handleOpenProfile = (): void => {
    setProfileError(null);
    try {
      openUserProfile();
    } catch {
      setProfileError("Account settings did not open. Please try again.");
    }
  };
  const finishSignOut = async (): Promise<void> => {
    try {
      await signOut({ redirectUrl: "/login" });
    } catch {
      letPageGo(false);
      setSignOutError("Sign out did not finish. Please try again.");
    } finally {
      setSigningOut(false);
    }
  };
  const handleLeaving = (): void => {
    setSigningOut(true);
    setSignOutError(null);
    // The sign-in provider signs out, then leaves the page: nothing on it should hold that.
    letPageGo(true);
  };
  // Another sign-in took the tab before this one was gone: the page holds again, and the way out is offered again.
  const handleOvertaken = (): void => {
    letPageGo(false);
    setSigningOut(false);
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
        <a className="workspace-access__brand" href="/plan">Venviewer</a>
        <h1>{checking ? "Venue access" : needsVerification ? "Verify your email" : pending ? "Venue access pending" : "Connection unavailable"}</h1>
        {accessEmail !== null && accessEmail !== "" && <p className="workspace-access__email"><strong>{accessEmail}</strong></p>}
        {checking ? <ActivityStatus variant="panel">Checking access…</ActivityStatus> : (
          <>
            {needsVerification ? <p role="status">In account settings, open your email menu under Email addresses and choose Complete verification. Then return here and choose Check my access.</p> : <>
              <p role={pending ? "status" : "alert"}>{pending
                ? "Ask your Venviewer contact to grant this email venue access."
                : error}</p>
              {pending && <p>Invited? Sign in with your invitation email.</p>}
            </>}
          </>
        )}
        {/* The request form belongs to the sign-in being refused. It stays in the page, out of sight, while
            access is checked again or cannot be confirmed, so a note typed and the receipt of a request sent
            are still there when the answer comes back. Another sign-in gets a form of its own. */}
        {accessEmail !== null && accessEmail !== "" && (
          <div hidden={!(pending && !needsVerification)}>
            <RequestAccessForm key={`${accessIdentity ?? ""} ${accessEmail}`} email={accessEmail} />
          </div>
        )}
        <div className="workspace-access__actions">
          {!checking && needsVerification && <button type="button" onClick={handleOpenProfile} disabled={signingOut}>Open account settings</button>}
          {!checking && <button type="button" onClick={retryAccess} disabled={signingOut}>Check my access</button>}
          {/* Keyed by the sign-in: a question about one person's kept layouts goes when another sign-in takes
              the card, so nobody else can discard them. */}
          <UseAnotherAccount key={accessIdentity ?? ""} identity={accessIdentity} signingOut={signingOut}
            onLeaving={handleLeaving} onOvertaken={handleOvertaken} signOut={() => { void finishSignOut(); }} />
          <a className="workspace-access__secondary" href="/">Back to Venviewer</a>
        </div>
        {profileError !== null && profileError !== "" && <p role="alert">{profileError}</p>}
        {signOutError !== null && signOutError !== "" && <p role="alert">{signOutError}</p>}
      </section>
    </main>
  );
}
