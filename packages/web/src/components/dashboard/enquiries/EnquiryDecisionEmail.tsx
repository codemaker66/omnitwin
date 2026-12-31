import { useEffect, useRef, useState, type ReactElement } from "react";
import type { DecisionEmail, RecordFirstResponseResult, SentEmail } from "@omnitwin/types";
import { recordFirstResponse, sendDecisionEmailAgain, type Enquiry } from "../../../api/enquiries.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { enquiryAddress } from "./enquiry-desk-format.js";
import { enquiryName } from "./EnquiryLedger.js";
import { notSentAgainSaid, rangNotRecordedSaid, reachedSaid, saidWhen, whyNot } from "./letters-said.js";
import type { WatchedRead } from "./use-watched-read.js";
import "./EnquiryReplyComposer.css";

// ---------------------------------------------------------------------------
// What became of the email that tells a client of a decision (T-1025), said
// under the decision itself: it went, or it did not, why, and the one next
// step. "Send it again" sends that same email, once; it decides nothing. "I
// rang them" records that they were told by phone, which is what takes them
// off the alarm; the email can still be sent after it.
// ---------------------------------------------------------------------------

/** What the email tells them, as every line here begins: the decision above it, or that they are booked. */
const telling = (booked: boolean): string => `email telling them${booked ? " that they are booked" : ""}`;

/** What is known of the email, in one sentence; null while it is on its way. */
function toldSaid(email: SentEmail, { booked, bookedNow, heardBooked }: { readonly booked: boolean; readonly bookedNow: boolean; readonly heardBooked: boolean }, nowMs: number): string | null {
  // Told, or to be told, that they are booked, and no longer so.
  const since = bookedNow ? "" : booked ? " They have no confirmed booking to come now."
    : heardBooked ? ` They were ${email.state === "sent" ? "also " : ""}emailed that they are booked, and have no confirmed booking to come now.` : "";
  switch (email.state) {
    case "sent":
      return `The ${telling(booked)} went${email.sentAt === null ? "" : saidWhen(email.sentAt, nowMs)}.${since}`;
    case "not_sent":
      return `The ${telling(booked)} did not go.${since === "" ? whyNot(email) : since}`;
    case "unknown":
      return `Nobody can tell whether the ${telling(booked)} went.${since}${email.canSendAgain
        // What is confirmed may have changed since it was written.
        ? ` Sent again, ${booked ? "" : "it is the same email, and "}they get it once.` : " Ask them whether they have it."}`;
    case "going":
      return null;
  }
}

export function EnquiryDecisionEmail({ enquiry, read, nowMs, onWrite, onGoing, recorder }: {
  readonly enquiry: Enquiry;
  readonly read: WatchedRead<DecisionEmail>;
  readonly nowMs: number;
  /** Opens a letter to them in this panel; null for somebody who sends none from here. */
  readonly onWrite: (() => void) | null;
  /** Sent again, it is on its way: somebody who goes on is told what became of it. */
  readonly onGoing: () => void;
  /** For somebody who records the venue's replies: who they are, and what follows once a call is recorded. */
  readonly recorder: { readonly viewerId: string | null; readonly onRecorded: (result: RecordFirstResponseResult) => void } | null;
}): ReactElement | null {
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  /** A call was recorded here, and what was read does not say so yet. */
  const [rang, setRang] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const addToast = useToastStore((state) => state.addToast);
  const person = useAuthStore((state) => state.user?.id ?? null);
  const boxRef = useRef<HTMLDivElement>(null);
  const saidRef = useRef<HTMLParagraphElement>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);

  // Read again on asking, the button goes with the failure: focus goes to what is said.
  const retried = useRef(false);
  const known = read.value !== null;
  useEffect(() => {
    if (!known || !retried.current) return;
    retried.current = false;
    if (document.activeElement === document.body) saidRef.current?.focus();
  }, [known]);

  // Once what is read says so, it alone is gone by: a call put right to before the decision told them nothing of it.
  const saysHow = (read.value?.toldSince ?? null) !== null;
  useEffect(() => { if (saysHow) setRang(false); }, [saysHow]);

  if (read.status === "off" || read.status === "waiting") return null;
  const address = enquiryAddress(enquiry);
  const phone = enquiry.guestPhone?.trim() ?? "";

  const sendAgain = async (): Promise<void> => {
    if (sending) return;
    setSending(true);
    setFailure(null);
    const name = enquiryName(enquiry);
    try {
      const told = await sendDecisionEmailAgain(enquiry.id);
      read.take(() => told);
      const state = told.email?.state;
      if (state === "going") onGoing();
      if (here.current) {
        // The button has gone with what it was for: focus goes to what is said instead, or to where it will be.
        if (told.email?.canSendAgain !== true) (state === "going" ? boxRef : saidRef).current?.focus();
      } else if (state === "not_sent" || state === "unknown") {
        const what = `email telling ${name} ${told.booked === true ? "that they are booked" : "of the decision"}`;
        addToast(state === "unknown" ? `Nobody can tell whether the ${what} went.` : `The ${what} did not go.`,
          "error", { person, stay: true });
      }
    } catch (error) {
      const says = notSentAgainSaid(error);
      if (here.current) setFailure(says);
      else addToast(`For ${name}: ${says}`, "error", { person, stay: true });
    } finally {
      setSending(false);
    }
  };

  const recordCall = async ({ onRecorded }: NonNullable<typeof recorder>): Promise<void> => {
    if (recording) return;
    setRecording(true);
    setFailure(null);
    try {
      const result = await recordFirstResponse(enquiry.id, { channel: "phone" });
      onRecorded(result);
      if (here.current) {
        // The button goes with what it was for: whoever pressed it reads what is said now, and nobody else is moved.
        if (boxRef.current?.contains(document.activeElement) === true) saidRef.current?.focus();
        setRang(true);
      }
    } catch (error) {
      const says = rangNotRecordedSaid(error);
      if (here.current) setFailure(says);
      else addToast(`For ${enquiryName(enquiry)}: ${says}`, "error", { person, stay: true });
    } finally {
      setRecording(false);
      // Recorded, or perhaps recorded: what is read says which.
      read.again();
    }
  };

  const { value } = read;
  if (value === null) {
    return (
      <div className="enq-told">
        {read.status === "failed" ? (
          <>
            <p>What became of the email telling them could not be read.</p>
            <button type="button" className="enq-quiet" aria-disabled={read.reading} onClick={() => {
              if (read.reading) return;
              retried.current = true;
              read.again();
            }}>
              {read.reading && <ActivityIndicator size={16} />}
              Try again
            </button>
          </>
        ) : <ActivityStatus>Reading whether the email telling them went…</ActivityStatus>}
      </div>
    );
  }
  if (value.decision === null) return null;
  const { email, toldSince } = value;
  const booked = value.booked === true;
  const again = email !== null && email.canSendAgain;
  // An older API says nothing of what stands now, nor does this one where nobody can tell.
  const said = email !== null ? toldSaid(email, { booked, bookedNow: value.bookedNow !== false, heardBooked: value.heardBooked === true }, nowMs)
    : address !== null ? "Nobody was emailed about this decision."
      : `No email was sent: they gave no address.${phone === "" || toldSince !== null || rang ? "" : ` Ring ${phone} to tell them.`}`;
  const untold = email === null || email.state === "not_sent" || email.state === "unknown";
  const reached = !untold ? null : toldSince !== null ? reachedSaid(toldSince, nowMs, person) : rang ? "Your call to them is recorded." : null;
  return (
    <div ref={boxRef} tabIndex={-1} className="enq-told" data-tone={email !== null && untold && reached === null ? "alarm" : undefined}>
      {said === null && <ActivityStatus>{`The ${telling(booked)} is on its way…`}</ActivityStatus>}
      <div role="status">{said !== null && <p ref={saidRef} tabIndex={-1}>{said}{reached !== null && ` ${reached}`}</p>}</div>
      {(again || (untold && address !== null) || (untold && reached === null && recorder !== null)) && (
        <div className="enq-told__moves">
          {again ? (
            <button type="button" className="enq-quiet" aria-disabled={sending} aria-busy={sending} onClick={() => { void sendAgain(); }}>
              {sending && <ActivityIndicator size={16} />}
              {sending ? "Sending it again…" : "Send it again"}
            </button>
          ) : untold && address !== null && (onWrite !== null
            ? <button type="button" className="enq-quiet" onClick={onWrite}>Write to them</button>
            : <a className="enq-quiet" href={`mailto:${address}`}>Write to them</a>)}
          {untold && reached === null && recorder !== null && (
            <button type="button" className="enq-quiet" aria-disabled={recording} aria-busy={recording} onClick={() => { void recordCall(recorder); }}>
              {recording && <ActivityIndicator size={16} />}
              {recording ? "Recording your call…" : "I rang them"}
            </button>
          )}
        </div>
      )}
      <div role="alert">{failure !== null && <p className="enq-confirm__error">{failure}</p>}</div>
    </div>
  );
}
