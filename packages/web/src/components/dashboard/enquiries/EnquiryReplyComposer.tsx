import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { changedOnTheDay, type EnquiryReplies, type EnquiryReply, type SentEmail, type SentEnquiryReply } from "@omnitwin/types";
import type { Enquiry } from "../../../api/enquiries.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { keepWords, recallWords, useDeskWords } from "../desk-words.js";
import { enquiryAddress, eventDateParts, guestsPhrase } from "./enquiry-desk-format.js";
import { enquiryName } from "./EnquiryLedger.js";
import type { LetterDayState } from "./letter-day.js";
import { earlierSaid, heldUpAwaySaid, heldUpSaid, letterProblem, mayHaveGone, saidWhen, sinceSaid, wentSaid, whyNot, type LetterProblem } from "./letters-said.js";
import { letterFor, type DayReading } from "./reply-letter.js";
import { reworded, type ReplyWords } from "./reply-words.js";
import { pressSend, type PressEnd } from "./send-letter.js";
import type { WatchedRead } from "./use-watched-read.js";
import "./EnquiryReplyComposer.css";

// ---------------------------------------------------------------------------
// The reply, in the enquiry's panel (T-1025): whom it goes to, where the
// answer will land, a letter already written, and one button.
//
// The letter is written by rules (enquiry-letter.ts) from what the venue holds,
// and written again whenever that changes, until somebody changes a word of
// it: from then on it is theirs. It stands on the ivory sheet as a letter; the
// button stays in reach under it, and over the button stand the facts that the
// letter was written from, so that they are read beside it on any screen.
//
// What became of a press is said here and no more than is known: it went, it
// did not go and why, it is on its way, or nobody can tell. Whoever has gone on
// to another enquiry by then is told by a notice.
// ---------------------------------------------------------------------------

/** What the desk gives the reply of an enquiry at the venue where this person answers. */
export interface ReplyDesk {
  /** Undefined while the venue is read, null when it could not be. */
  readonly venueName: string | null | undefined;
  /** The name a letter is signed with. */
  readonly senderName: string | null;
  readonly viewerId: string | null;
  readonly day: LetterDayState;
  /** Reads the day once more, for a letter about to go. */
  readonly readDay: (iso: string) => Promise<DayReading>;
  /** That reading differs from the panel's: the panel reads its day again. */
  readonly onDayMoved: () => void;
  /** The API has kept a letter: the desk's lists take the first reply it made, if it made one. */
  readonly onSent: (sent: SentEnquiryReply) => void;
  /** The enquiry was answered somewhere else, or later than the page knew: it is read again. */
  readonly onAnswered: () => void;
}

interface EnquiryReplyComposerProps {
  readonly enquiry: Enquiry;
  /** The name of the room they chose; undefined while the rooms are read, null when they chose none or it is not known. */
  readonly roomName: string | null | undefined;
  readonly nowMs: number;
  readonly desk: ReplyDesk;
  readonly replies: WatchedRead<EnquiryReplies>;
  /** The Diary's answer as the panel says it; null until there is one, undefined where the panel says nothing of the Diary. */
  readonly diarySays: string | null | undefined;
  /** Counts the times somebody asked, elsewhere in the panel, to write to them from here. */
  readonly asked: number;
}

/** A read this slow is no reason to keep somebody from answering. */
const DIARY_SLOW_MS = 4_000;
/** A press this soon after the letter was written again was meant for the one before. */
const JUST_CHANGED_MS = 1_000;

interface Said {
  /** look: something to read first; failed: it has not gone, or nobody can tell. */
  readonly tone: "look" | "failed";
  readonly says: string;
}

/** What the letter waits for before it can be written; null when it waits for nothing. */
type WaitsFor = "replies" | "venue" | "diary" | null;

const WAITS: Readonly<Record<Exclude<WaitsFor, null>, string>> = {
  replies: "Reading what they have been sent…",
  venue: "Reading the venue’s rooms…",
  diary: "Reading the Diary for this letter…",
};

/** "Fri 14 May 2027 · 120 guests · Grand Hall": what they asked for, on one line. */
function askedFor(enquiry: Enquiry, roomName: string | null | undefined): string {
  return [
    eventDateParts(enquiry.preferredDate)?.full ?? "No date yet",
    enquiry.estimatedGuests === null ? null : guestsPhrase(enquiry.estimatedGuests),
    enquiry.roomChosen === false ? "No room chosen" : roomName ?? null,
  ].filter((part) => part !== null).join(" · ");
}

/** Whether two answers say the same of one email: an address put right lets one go that could not. */
function sameEmail(a: SentEmail, b: SentEmail): boolean {
  return a.state === b.state && a.why === b.why && a.canSendAgain === b.canSendAgain;
}

/** Whether a letter the API has kept is the one whose answer was lost: these words, from this person, and new to the page. */
function isThisLetter(reply: EnquiryReply, words: ReplyWords, person: string): boolean {
  return reply.sentBy?.id === person && !words.seen.replyIds.includes(reply.id)
    && reply.subject === words.subject.trim() && reply.body === words.body.replace(/\r\n?/gu, "\n").trim();
}

export function EnquiryReplyComposer({
  enquiry, roomName, nowMs, desk, replies, diarySays, asked,
}: EnquiryReplyComposerProps): ReactElement {
  const ids = { heading: useId(), subject: useId(), body: useId(), problem: useId(), does: useId(), look: useId() };
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const addToast = useToastStore((state) => state.addToast);
  const person = desk.viewerId ?? "";
  const name = enquiryName(enquiry);
  const [kept, keep] = useDeskWords("reply", enquiry.id);

  /** Whether this very section still stands: an answer can come once the person has gone on. */
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);

  const [said, setSaid] = useState<Said | null>(null);
  const [problem, setProblem] = useState<LetterProblem | null>(null);
  const [gone, setGone] = useState<EnquiryReply | null>(null);
  /** Words let go of by a press here, until something else is written. */
  const [aside, setAside] = useState<ReplyWords | null>(null);
  /** An empty letter was asked for. */
  const [opened, setOpened] = useState(false);
  const [clientKey, setClientKey] = useState(() => crypto.randomUUID());

  // --- The letter as the rules write it ------------------------------------

  const { value: known, again: readReplies } = replies;
  const address = known?.sending.to ?? enquiryAddress(enquiry);
  const testVenue = known?.sending.testVenue === true;
  const answered = (enquiry.firstResponseAt ?? null) !== null
    || (known !== null && (known.seen.firstResponseAt !== null || known.replies.some(({ email }) => email.state !== "not_sent")));

  const [withoutDiary, setWithoutDiary] = useState(false);
  const [readHere, setReadHere] = useState<DayReading | null>(null);
  const [checkedAtMs, setCheckedAtMs] = useState<number | null>(null);
  const pageDay = readHere !== null && (desk.day.reading === null || readHere.readAtMs > desk.day.reading.readAtMs) ? readHere : desk.day.reading;
  /** The panel still says what it read before the letter's own reading: not said beside a letter that says otherwise. */
  const panelIsBehind = readHere !== null && pageDay === readHere;
  const waitsFor: WaitsFor = known === null ? "replies"
    : desk.venueName === undefined ? "venue"
      : !answered && !withoutDiary && desk.day.status === "reading" ? "diary" : null;
  const day = withoutDiary ? null : pageDay;

  /** The room they chose, as the letter names it. One that is no longer on the venue's list is none, for its words and for what has changed. */
  const askedRoom = useMemo(() => (
    enquiry.roomChosen === false || typeof roomName !== "string" ? null : { id: enquiry.spaceId, name: roomName }
  ), [enquiry.roomChosen, enquiry.spaceId, roomName]);
  const askedRoomId = askedRoom?.id ?? null;

  const fresh = useMemo((): ReplyWords | null => {
    if (known === null || waitsFor !== null) return null;
    const letter = letterFor({
      enquiry, answered, nowMs, room: askedRoom,
      venueName: desk.venueName ?? "", senderName: desk.senderName, day: day?.day ?? null,
    });
    // A letter that cannot name the venue is not written: it is theirs to write.
    const written = desk.venueName !== null && letter.kind !== "none" ? letter : null;
    return {
      enquiryId: enquiry.id, title: name, subject: written?.subject ?? "Your enquiry", body: written?.body ?? "", touched: false,
      said: written?.kind === "written" && written.said !== null ? day : null, checkedAtMs, seen: known.seen, clientKey, step: null, earlier: null, since: null,
    };
  }, [known, waitsFor, enquiry, answered, nowMs, askedRoom, desk.venueName, desk.senderName, day, name, checkedAtMs, clientKey]);

  const letter = kept ?? fresh;
  const step = kept?.step ?? null;
  const busy = step !== null;
  /** Kept by the API, its email not gone yet: what becomes of it is in what is read. */
  const pressed = kept !== null && !busy && kept.earlier !== null && typeof kept.earlier === "object" ? kept.earlier : null;
  const going = pressed?.email.state === "going";
  const awaited = !answered && (enquiry.state === "submitted" || enquiry.state === "under_review");
  const open = !going && (kept !== null || awaited || opened);

  // The Diary is waited for a little, and then no longer than the person likes.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (waitsFor !== "diary") return;
    const timer = window.setTimeout(() => { setSlow(true); }, DIARY_SLOW_MS);
    return () => { window.clearTimeout(timer); };
  }, [waitsFor]);

  // A letter on the screen that is written again says so, and why.
  const shown = useRef<{ readonly text: string; readonly day: DayReading | null } | null>(null);
  const changedAtMs = useRef(0);
  /** The day a press here has told of itself: the letter written again from it needs no second word. Which of the two is
   *  drawn first is not ours to say, so it is known by what it says and not by its turn. */
  const toldOf = useRef<DayReading | null>(null);
  useEffect(() => {
    if (kept !== null || fresh === null || fresh.body === "") return;
    const text = `${fresh.subject}\n${fresh.body}`;
    const before = shown.current;
    shown.current = { text, day: fresh.said };
    if (before === null || before.text === text) return;
    changedAtMs.current = Date.now();
    const told = toldOf.current;
    toldOf.current = null;
    if (told !== null && fresh.said !== null && changedOnTheDay(told.day, fresh.said.day, askedRoomId) === null) return;
    const changed = before.day === null || fresh.said === null ? null : changedOnTheDay(before.day.day, fresh.said.day, askedRoomId);
    setSaid({ tone: "look", says: `${changed ?? "What this letter was written from has changed."} The letter is written again.` });
  }, [kept, fresh, askedRoomId]);

  // --- What became of a letter ---------------------------------------------

  const { onAnswered } = desk;
  /** The letter has gone, or is on its way: the section folds to one line that says so, once. */
  const fold = useCallback((reply: EnquiryReply | null, byPress: boolean): void => {
    // Nobody who is writing somewhere else in the panel is taken from it, and the page moves only for a press.
    const { activeElement } = document;
    const inside = sectionRef.current?.contains(activeElement) === true;
    const nowhere = activeElement === null || activeElement === document.body;
    setGone(reply);
    setSaid(null);
    setProblem(null);
    setAside(null);
    setOpened(false);
    setClientKey(crypto.randomUUID());
    shown.current = null;
    if (inside || nowhere) headingRef.current?.focus({ preventScroll: !byPress });
  }, []);

  // What was known at the last press: it says nothing of that press, whatever it says of the ones before.
  const [knownAtPress, setKnownAtPress] = useState<typeof known>(null);

  // One that was on its way, or that nobody could tell of, as it is read again. A letter whose answer was lost has no
  // name here yet: it is known by its words, its sender and being new.
  const news = kept === null || busy ? undefined
    : pressed !== null ? known?.replies.find(({ id, email }) => id === pressed.replyId && !sameEmail(email, pressed.email))
      : kept.earlier === "unanswered" && known !== knownAtPress ? known?.replies.find((reply) => isThisLetter(reply, kept, person)) : undefined;
  useEffect(() => {
    if (kept === null || news === undefined) return;
    if (news.email.state === "sent") {
      keep(null);
      fold(news, false);
      onAnswered();
    } else keep({ ...kept, earlier: { replyId: news.id, email: news.email } });
  }, [kept, news, keep, fold, onAnswered]);

  // Opened from a list that did not know yet of the reply they have had: the desk reads the enquiry again, once.
  const behind = known !== null && known.seen.firstResponseAt !== null && (enquiry.firstResponseAt ?? null) === null;
  const answeredRef = useRef(onAnswered);
  useEffect(() => { answeredRef.current = onAnswered; });
  useEffect(() => { if (behind) answeredRef.current(); }, [behind]);

  // A press made here before the person went on, and answered since they came back.
  const wasBusy = useRef(false);
  const mine = useRef(false);
  useEffect(() => {
    if (busy) { wasBusy.current = true; return; }
    if (wasBusy.current && !mine.current) readReplies();
    wasBusy.current = false;
    mine.current = false;
  }, [busy, readReplies]);

  // Read again on asking, the button goes with the failure: focus goes to the section, and never from somewhere else.
  const retried = useRef(false);
  useEffect(() => {
    if (known === null || !retried.current) return;
    retried.current = false;
    if (document.activeElement === document.body) headingRef.current?.focus();
  }, [known]);

  // Asked for elsewhere in the panel: the letter opens where it is written.
  const focusBody = useRef(false);
  const write = useCallback((): void => {
    setOpened(true);
    setGone(null);
    focusBody.current = true;
    // Here until the letter is there to be written.
    headingRef.current?.focus();
  }, []);
  useEffect(() => { if (asked > 0) write(); }, [asked, write]);
  useEffect(() => {
    if (!focusBody.current || !open || bodyRef.current === null) return;
    focusBody.current = false;
    // Whoever has gone somewhere else meanwhile stays there.
    const { activeElement } = document;
    if (activeElement === document.body || sectionRef.current?.contains(activeElement) === true) bodyRef.current.focus();
  });

  /** What a press came to, beside the letter. `pressedAs`: the words as they were pressed, with what was known of them. */
  const saidHere = (end: PressEnd, pressedAs: ReplyWords): void => {
    switch (end.kind) {
      case "kept": {
        const { reply } = end.sent;
        if (end.email.state === "sent") fold(reply, true);
        else if (end.email.state === "going") fold(null, true);
        return;
      }
      case "day_changed":
        setReadHere(end.latest);
        toldOf.current = end.latest;
        desk.onDayMoved();
        changedAtMs.current = Date.now();
        setSaid({ tone: "failed", says: heldUpSaid(end.changed, pressedAs.earlier, recallWords(person, "reply", enquiry.id) === null) });
        return;
      case "day_unread":
        setCheckedAtMs(Date.now());
        setSaid({ tone: "failed", says: heldUpSaid(null, pressedAs.earlier, false) });
        return;
      case "since":
        readReplies();
        onAnswered();
        return;
      case "unanswered":
      case "refused":
        // It may be there all the same, or why nothing can be sent.
        readReplies();
        if (end.kind === "unanswered") return;
        setSaid({ tone: "failed", says: end.says });
    }
  };

  /** The same, for somebody who has gone on to something else. */
  const saidAway = (end: PressEnd, pressedAs: ReplyWords): void => {
    const stays = { person: desk.viewerId, stay: true } as const;
    switch (end.kind) {
      case "kept":
        if (end.email.state === "sent") addToast(`The reply to ${name} has gone${testVenue ? " to the venue’s own address" : ""}.`, "success", { person: desk.viewerId });
        else if (end.email.state === "going") addToast(`The reply to ${name} is on its way. Their enquiry says when it has gone.`, "info", { person: desk.viewerId });
        else if (end.email.state === "not_sent") addToast(`The reply to ${name} did not go.${whyNot(end.email)} It is kept with their enquiry.`, "error", stays);
        else addToast(`Nobody can tell whether the reply to ${name} went. It is kept with their enquiry.`, "error", stays);
        return;
      case "day_changed":
        addToast(heldUpAwaySaid(name, end.changed, pressedAs.earlier), "error", stays);
        return;
      case "day_unread":
        addToast(heldUpAwaySaid(name, null, pressedAs.earlier), "error", stays);
        return;
      case "since":
        onAnswered();
        addToast(`For ${name}: ${sinceSaid(end.since, Date.now(), desk.senderName, end.unsure)}`, "error", stays);
        return;
      case "unanswered":
        addToast(`No answer came for the reply to ${name}, so nobody can tell yet whether it went. It is kept with their enquiry.`, "error", stays);
        return;
      case "refused":
        addToast(`For ${name}: ${end.says}`, "error", stays);
    }
  };

  const send = async (words: ReplyWords): Promise<void> => {
    mine.current = true;
    setKnownAtPress(known);
    const end = await pressSend({ person, letter: words, pageDay, askedRoomId, readDay: desk.readDay });
    if (end.kind === "kept") {
      desk.onSent(end.sent);
      const { reply, seen } = end.sent;
      replies.take((before) => ({
        ...before, seen, replies: [...before.replies.filter(({ id }) => id !== reply.id), reply],
      }));
    }
    (here.current ? saidHere : saidAway)(end, words);
  };

  const press = (): void => {
    // Pressed twice, it is on its way already, whatever this render still shows.
    if (letter === null || (recallWords(person, "reply", enquiry.id)?.step ?? null) !== null) return;
    if (kept === null && Date.now() - changedAtMs.current < JUST_CHANGED_MS) return;
    const wrong = letterProblem(letter);
    setSaid(null);
    setProblem(wrong);
    if (wrong !== null) {
      (wrong.at === "subject" ? subjectRef : bodyRef).current?.focus();
      return;
    }
    setAside(null);
    // One that certainly did not go, and cannot go again under its own name, goes as a new letter.
    const again = pressed !== null && pressed.email.state === "not_sent" && !pressed.email.canSendAgain;
    void send(again ? { ...letter, clientKey: crypto.randomUUID(), earlier: null } : letter);
  };

  const change = (next: { readonly subject?: string; readonly body?: string }): void => {
    if (letter === null || busy) return;
    const words = reworded(letter, next, crypto.randomUUID());
    if (words === letter) return;
    setSaid(null);
    setProblem(null);
    setAside(null);
    // Put back as the rules wrote it, it is nobody's words, and is written again when what it says changes.
    const asWritten = fresh !== null && words.earlier === null && words.since === null && words.subject === fresh.subject && words.body === fresh.body;
    keep(asWritten ? null : words);
  };

  const letGo = (): void => {
    if (kept === null || busy) return;
    setAside(kept);
    keep(null);
    setClientKey(crypto.randomUUID());
    setSaid(null);
    setProblem(null);
    setOpened(false);
    shown.current = null;
    if (!awaited) headingRef.current?.focus();
    else bodyRef.current?.focus();
  };

  const bringBack = (): void => {
    if (aside === null) return;
    keepWords(person, "reply", enquiry.id, aside);
    setAside(null);
    focusBody.current = true;
  };

  const onLetterKey = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    press();
  };

  // --- What stands on the page ---------------------------------------------

  const refusal = known?.sending.refusal?.error
    ?? (address === null ? "This enquiry has no email address, so a reply cannot be sent from here." : null);
  const phone = enquiry.guestPhone?.trim() ?? "";
  const last = known?.replies.at(-1);
  const undone = pressed !== null || last === undefined ? null
    : last.email.state === "not_sent" ? `The letter written${saidWhen(last.writtenAt, nowMs)} did not go.${whyNot(last.email)}`
      : last.email.state === "unknown" ? `Nobody can tell whether the letter written${saidWhen(last.writtenAt, nowMs)} went. Ask them whether they have it before you write another.`
        : null;
  const goneSaid = gone === null ? "" : wentSaid(gone.to, gone.email.sentAt ?? gone.writtenAt, nowMs, known?.sending ?? null);
  const standing = kept === null ? null : kept.since !== null ? sinceSaid(kept.since, nowMs, desk.senderName, mayHaveGone(kept.earlier)) : earlierSaid(kept.earlier);
  const look: Said | null = busy ? null : said ?? (standing === null ? null : { tone: "failed", says: standing });
  // Nothing goes from here, or the same letter would not get there, or could be two: the words stay, with nothing to press.
  const noSense = busy ? null : refusal ?? (pressed === null || pressed.email.canSendAgain ? null
    : pressed.email.state === "unknown" ? "Change the letter to send another."
      : pressed.email.why === "address_refused" ? `Reach them another way${phone === "" ? "" : `: ${phone}`}.` : null);
  const label = step === "diary" ? "Reading the Diary once more…"
    : step === "email" ? "Sending the reply…"
      : (kept?.since ?? null) !== null ? "Send it all the same"
        : kept !== null && kept.earlier !== null && kept.earlier !== "changed" ? "Send it again" : "Send reply";
  const does = busy ? "You can go on to the next enquiry: if it does not go, a notice says so."
    : testVenue ? "This is a test venue, so the email goes to the venue’s own address and not to them."
      : `Emails this letter to ${address ?? "them"}${awaited ? ", and records it as the first reply" : ""}.`;
  const written = kept === null && fresh !== null && fresh.body !== "";
  const letsGo = kept !== null && !busy && (kept.earlier === null || typeof kept.earlier === "object") && (kept.touched || kept.earlier !== null || kept.since !== null);
  const rulesWrite = fresh !== null && fresh.body !== "";

  return (
    <section ref={sectionRef} className="enq-section enq-letter" aria-labelledby={ids.heading}>
      <h3 id={ids.heading} ref={headingRef} tabIndex={-1}>Reply</h3>
      <p className="enq-letter__gone" role="status">{goneSaid}</p>
      <p className="vv-sr-only" role="status">{busy ? label : written && open ? `A reply to ${name} is written, ready to read and send.` : ""}</p>
      {going && <ActivityStatus className="enq-letter__going">The reply is on its way. This page says when it has gone.</ActivityStatus>}

      {!going && kept === null && refusal !== null ? (
        <div className="enq-letter__closed">
          <p>{refusal}</p>
          {address !== null && <a href={`mailto:${address}`}>{address}</a>}
        </div>
      ) : open ? (
        <>
          {undone !== null && <p className="enq-letter__undone">{undone}</p>}
          <div className="enq-letter__sheet" data-register="ivory" data-held={awaited && replies.status !== "failed"}>
            <dl className="enq-letter__head">
              <div><dt>To</dt><dd>{address ?? "No address"}</dd></div>
              <div><dt>Answers to</dt><dd>{known?.sending.answersTo ?? ""}</dd></div>
            </dl>
            {letter === null ? (
              <div className="enq-letter__wait">
                {replies.status === "failed" ? (
                  <>
                    <p>What they have been sent could not be read, so nothing can be sent from here yet.</p>
                    <button type="button" className="enq-button" aria-disabled={replies.reading} onClick={() => {
                      if (replies.reading) return;
                      retried.current = true;
                      readReplies();
                    }}>
                      {replies.reading && <ActivityIndicator size={16} />}
                      Try again
                    </button>
                  </>
                ) : waitsFor !== null && replies.status !== "waiting" && (
                  <>
                    <ActivityStatus>{WAITS[waitsFor]}</ActivityStatus>
                    {slow && <button type="button" className="enq-button" onClick={() => { setWithoutDiary(true); }}>Write it without the Diary</button>}
                  </>
                )}
              </div>
            ) : (
              <>
                <div>
                  <label className="enq-letter__label" htmlFor={ids.subject}>Subject</label>
                  <input ref={subjectRef} id={ids.subject} type="text" value={letter.subject} readOnly={busy} autoComplete="off"
                    aria-invalid={problem?.at === "subject"} aria-describedby={problem?.at === "subject" ? ids.problem : undefined}
                    onChange={(event) => { change({ subject: event.target.value }); }} />
                </div>
                <label className="enq-letter__label" htmlFor={ids.body}>Letter</label>
                {/* The box is as tall as the letter: its words stand behind it, unseen, and hold it open. */}
                <div className="enq-letter__words" data-words={letter.body}>
                  <textarea ref={bodyRef} id={ids.body} value={letter.body} readOnly={busy} rows={1} spellCheck
                    aria-invalid={problem?.at === "body"} aria-describedby={problem?.at === "body" ? ids.problem : undefined}
                    onChange={(event) => { change({ body: event.target.value }); }} onKeyDown={onLetterKey} />
                </div>
                {desk.venueName === null && kept === null && <p className="enq-letter__note">The venue’s name could not be read, so no letter is written here. Write your own.</p>}
                {(letsGo || aside !== null) && (
                  <p className="enq-letter__note">
                    {letsGo && <button type="button" className="enq-link" onClick={letGo}>{rulesWrite ? "Put the letter back as it was written" : "Let this letter go"}</button>}
                    {aside !== null && <button type="button" className="enq-link" onClick={bringBack}>Bring my words back</button>}
                  </p>
                )}
              </>
            )}
          </div>

          <div className="enq-letter__foot">
            <div role="alert" id={ids.look}>
              {problem !== null ? <p id={ids.problem} className="enq-letter__look" data-tone="failed">{problem.says}</p>
                : look !== null && <p className="enq-letter__look" data-tone={look.tone}>{look.says}</p>}
            </div>
            {/* What the letter was written from, a second time for the eye alone: it is read out where it stands above. */}
            <div className="enq-letter__facts" aria-hidden="true">
              <p>{askedFor(enquiry, roomName)}</p>
              {diarySays !== undefined && <p>{panelIsBehind ? null : diarySays}</p>}
            </div>
            {noSense === null && (
              <button type="button" className="enq-cta enq-letter__send" aria-disabled={busy || letter === null} aria-busy={busy}
                aria-describedby={look === null ? ids.does : `${ids.look} ${ids.does}`} onClick={press}>
                {busy && <ActivityIndicator size={18} />}
                {label}
              </button>
            )}
            <p id={ids.does} className="enq-next__hint">{noSense ?? does}</p>
          </div>
        </>
      ) : !going && (
        <div className="enq-letter__closed">
          {undone !== null && <p>{undone}</p>}
          <div className="enq-actions">
            <button type="button" className="enq-quiet" onClick={write}>{answered ? "Write another reply" : "Write to them"}</button>
            {aside !== null && <button type="button" className="enq-quiet" onClick={bringBack}>Bring my words back</button>}
          </div>
        </div>
      )}
    </section>
  );
}
