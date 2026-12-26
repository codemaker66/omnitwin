import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import type { RecordFirstResponseResult, ReportedResponseChannel } from "@omnitwin/types";
import { recordFirstResponse, type Enquiry } from "../../../api/enquiries.js";
import { ApiError, reachedButUnread } from "../../../api/client.js";
import { ActivityIndicator } from "../../shared/Activity.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { msToWallInput, wallInputToMs } from "../../../pages/diary/lib/board-time.js";
import { REPLY_CHANNEL_CHOICES, replyRecordLine, waitedFor } from "./reply-format.js";
import { enquiryName } from "./EnquiryLedger.js";

// ---------------------------------------------------------------------------
// First reply: when and how the venue first answered, and, for the venue's
// commercial team, a way to record a reply made outside Venviewer (a call,
// an email from the venue's own mailbox, a meeting). Approving, declining and
// sending a proposal record their own reply; this is for everything else.
//
// The enquiry keeps the earliest reply it knows of, so recording one later
// than the reply it holds changes nothing, and the panel says so plainly.
// Nothing is sent to the client.
// ---------------------------------------------------------------------------

/** The server's own words for a refusal the person can act on. */
const SAID_AS_IS = new Set([
  "FIRST_RESPONSE_IN_FUTURE", "FIRST_RESPONSE_TOO_OLD", "FIRST_RESPONSE_BEFORE_ENQUIRY", "ENQUIRY_NOT_SENT", "ENQUIRY_CHANGED",
]);

interface EnquiryReplyProps {
  readonly enquiry: Enquiry;
  /** Whether this person records replies for this enquiry's venue. */
  readonly canRecord: boolean;
  /** When the enquiry arrived, if the reply-time alarm flags it. */
  readonly overdueSinceMs: number | null;
  readonly thresholdHours: number | null;
  readonly viewerId: string | null;
  readonly nowMs: number;
  /** What is known now of the reply this line speaks of, when it never got there; null when it did, or nobody says. */
  readonly correction: string | null;
  readonly onRecorded: (result: RecordFirstResponseResult) => void;
}

export function EnquiryReply({ enquiry, canRecord, overdueSinceMs, thresholdHours, viewerId, nowMs, correction, onRecorded }: EnquiryReplyProps): ReactElement {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const [recording, setRecording] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // Where focus goes once the form has closed: back to the button that opened
  // it, or to the section, whose line now says what was recorded.
  const focusAfterRef = useRef<"opener" | "heading" | null>(null);
  useEffect(() => {
    if (recording || focusAfterRef.current === null) return;
    (focusAfterRef.current === "opener" ? openerRef.current : headingRef.current)?.focus();
    focusAfterRef.current = null;
  }, [recording]);
  const repliedAt = enquiry.firstResponseAt ?? null;
  const replied = repliedAt !== null;
  const line = repliedAt === null ? null
    : replyRecordLine({ at: repliedAt, channel: enquiry.firstResponseChannel, byUserId: enquiry.firstResponseBy, viewerId });
  const overdue = !replied && overdueSinceMs !== null;

  const finish = (result: RecordFirstResponseResult | null): void => {
    focusAfterRef.current = result === null ? "opener" : "heading";
    setRecording(false);
    if (result === null) return;
    setNote(result.changed ? "Reply recorded." : "An earlier reply is already recorded, so it stands.");
    onRecorded(result);
  };

  return (
    <section className="enq-section enq-reply" aria-labelledby={headingId} data-tone={overdue ? "alarm" : undefined}>
      <h3 id={headingId} ref={headingRef} tabIndex={-1}>First reply</h3>
      {line !== null ? (
        <p className="enq-reply__line">{line}</p>
      ) : overdue ? (
        <p className="enq-reply__line enq-reply__line--alarm">
          <span className="enq-reply__mark" aria-hidden="true" />
          No reply recorded after {waitedFor(overdueSinceMs, nowMs)}
          {thresholdHours === null ? "." : <>, past the <span className="enq-reply__nowrap">{String(thresholdHours)}-hour</span> mark.</>}
        </p>
      ) : (
        <p className="enq-reply__line enq-reply__line--quiet">No reply recorded yet.</p>
      )}
      {line !== null && correction !== null && <p className="enq-reply__correction">{correction}</p>}
      <p className="vv-sr-only" role="status">{note}</p>
      {canRecord && !recording && (
        <div className="enq-actions">
          <button ref={openerRef} type="button" className="enq-quiet" data-testid="record-reply"
            onClick={() => { setNote(null); setRecording(true); }}>
            {replied ? "Record an earlier reply" : "Record a reply"}
          </button>
        </div>
      )}
      {canRecord && !recording && !replied && (
        <p className="enq-next__hint">For a reply made outside Venviewer: a call, an email from your own mailbox, a meeting.</p>
      )}
      {recording && <ReplyForm enquiry={enquiry} recordedAt={repliedAt} viewerId={viewerId} onDone={finish} />}
    </section>
  );
}

const MINUTE_MS = 60_000;

const NO_CHANNEL = "Choose how you replied.";
const NO_TIME = "Enter the day and time of the reply.";
const FUTURE_TIME = "A reply cannot be later than now.";
const NOT_EARLIER = "Choose a time earlier than the reply already recorded.";
/** The refusals that are about the time box, which is then marked invalid. */
const TIME_FAILURES: ReadonlySet<string> = new Set([NO_TIME, FUTURE_TIME, NOT_EARLIER]);

function ReplyForm({ enquiry, recordedAt, viewerId, onDone }: {
  readonly enquiry: Enquiry;
  /** The person recording the reply: a notice that it could not be recorded, said once
   *  they have moved on, is shown to them alone. */
  readonly viewerId: string | null;
  /** The reply already recorded, if any: only an earlier one can replace it,
   *  so "Just now" is not offered and the time is asked for, never assumed. */
  readonly recordedAt: string | null;
  readonly onDone: (result: RecordFirstResponseResult | null) => void;
}): ReactElement {
  const legendId = useId();
  const whenId = useId();
  const errorId = useId();
  const firstChoiceRef = useRef<HTMLInputElement>(null);
  const addToast = useToastStore((state) => state.addToast);
  const recordedMs = recordedAt === null ? null : Date.parse(recordedAt);
  // The box holds whole minutes and the recorded reply is shown to the minute,
  // so only a minute before the one shown is earlier. A decision or a proposal
  // stamps its reply with seconds: the minute it shows is not earlier, and
  // letting it through would swap that reply's channel and person for this
  // one's. Venue offsets are whole hours, so the minute is the venue's too.
  const recordedMinuteMs = recordedMs === null ? null : Math.floor(recordedMs / MINUTE_MS) * MINUTE_MS;
  const [channel, setChannel] = useState<ReportedResponseChannel | null>(null);
  const [when, setWhen] = useState<"now" | "earlier">(recordedMs === null ? "now" : "earlier");
  // Replacing a recorded reply needs a time the person gives; with none yet
  // recorded, "Earlier" starts from now and is adjusted back.
  const [earlier, setEarlier] = useState(() => recordedMs === null ? msToWallInput(Date.now()) : "");
  const latestMs = recordedMinuteMs === null ? Date.now() : Math.min(Date.now(), recordedMinuteMs - MINUTE_MS);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // A save still on its way when the person moves on still says how it ended.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => { firstChoiceRef.current?.focus(); }, []);

  const save = async (): Promise<void> => {
    if (saving) return;
    if (channel === null) {
      setFailure(NO_CHANNEL);
      return;
    }
    let respondedAt: string | undefined;
    if (when === "earlier") {
      const ms = wallInputToMs(earlier);
      if (ms === null) {
        setFailure(NO_TIME);
        return;
      }
      if (ms > Date.now()) {
        setFailure(FUTURE_TIME);
        return;
      }
      if (recordedMinuteMs !== null && ms >= recordedMinuteMs) {
        setFailure(NOT_EARLIER);
        return;
      }
      respondedAt = new Date(ms).toISOString();
    }
    // Taken now: they may have signed out, or another person signed in, when it answers.
    const person = viewerId;
    setSaving(true);
    setFailure(null);
    try {
      const result = await recordFirstResponse(enquiry.id, respondedAt === undefined ? { channel } : { channel, respondedAt });
      onDone(result);
    } catch (error) {
      // Answered 2xx, so the reply was recorded, though its answer could not
      // be read: never told as failed, nor that nothing was changed. The
      // client's own words say to reload before recording it again. With no
      // answer at all it may be recorded too, and recording it again is safe:
      // the enquiry keeps the earliest reply it is given.
      const unread = reachedButUnread(error);
      const unheard = !unread && saveMayHaveLanded(error);
      if (!mounted.current) {
        if (!unread) {
          addToast(unheard ? `No clear answer came to say whether the reply to ${enquiryName(enquiry)} was recorded`
            : `The reply to ${enquiryName(enquiry)} could not be recorded`, "error", { person, stay: true });
        }
        return;
      }
      setSaving(false);
      setFailure(unread || (error instanceof ApiError && SAID_AS_IS.has(error.code)) ? error.message
        : unheard ? "No clear answer came, so this reply may or may not be recorded. You can record it again: only the earliest is kept."
          : "The reply could not be recorded. Nothing was changed; try again.");
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // Escape closes this form, not the enquiry it sits in.
    if (event.key !== "Escape" || saving) return;
    event.preventDefault();
    onDone(null);
  };

  return (
    <div className="enq-confirm enq-reply__form" role="group" aria-labelledby={legendId} onKeyDown={onKeyDown}>
      <p className="enq-confirm__question" id={legendId}>{recordedMs === null ? "Record a reply" : "Record an earlier reply"}</p>
      <p className="enq-confirm__consequence">Only your team sees this. Nothing is sent to the client.</p>
      <fieldset className="enq-reply__choices" disabled={saving}
        aria-describedby={failure === NO_CHANNEL ? errorId : undefined}>
        <legend>How did you reply?</legend>
        {REPLY_CHANNEL_CHOICES.map((choice, index) => (
          <label key={choice.channel} className="enq-reply__choice">
            <input ref={index === 0 ? firstChoiceRef : undefined} type="radio" name={`${legendId}-channel`} value={choice.channel}
              checked={channel === choice.channel} onChange={() => { setChannel(choice.channel); setFailure(null); }} />
            <span>{choice.label}</span>
          </label>
        ))}
      </fieldset>
      <fieldset className="enq-reply__choices" disabled={saving}>
        <legend>When?</legend>
        {recordedMs === null && (
          <>
            <label className="enq-reply__choice">
              <input type="radio" name={`${legendId}-when`} checked={when === "now"} onChange={() => { setWhen("now"); setFailure(null); }} />
              <span>Just now</span>
            </label>
            <label className="enq-reply__choice">
              <input type="radio" name={`${legendId}-when`} checked={when === "earlier"} onChange={() => { setWhen("earlier"); setFailure(null); }} />
              <span>Earlier</span>
            </label>
          </>
        )}
        {when === "earlier" && (
          <label className="enq-reply__time" htmlFor={whenId}>
            <span>Day and time (venue time)</span>
            <input id={whenId} type="datetime-local" value={earlier} max={msToWallInput(latestMs)} required
              aria-invalid={failure !== null && TIME_FAILURES.has(failure) ? true : undefined}
              aria-describedby={failure === null ? undefined : errorId}
              onChange={(event) => { setEarlier(event.target.value); setFailure(null); }} />
          </label>
        )}
      </fieldset>
      {/* The choices above are switched off while a reply is recorded: the keyboard cannot be in them then, as
          only Record reply starts it. Record reply and Cancel are never switched off: a switched-off button that
          has the keyboard drops it to the page. Each says when it takes no press, and takes none then. */}
      <div className="enq-actions">
        <button type="button" className="enq-cta" onClick={() => { void save(); }} aria-disabled={saving || undefined} aria-busy={saving}>
          {saving && <ActivityIndicator size={18} />}
          {saving ? "Recording…" : "Record reply"}
        </button>
        <button type="button" className="enq-quiet" onClick={() => { if (!saving) onDone(null); }} aria-disabled={saving || undefined}>Cancel</button>
      </div>
      {failure !== null && <p className="enq-confirm__error" id={errorId} role="alert">{failure}</p>}
    </div>
  );
}
