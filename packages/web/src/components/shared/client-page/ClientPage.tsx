import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { useLocation } from "react-router-dom";
import type { EventClientsForOffice, EventClientsToRead, EventParticipant, EventParticipants, LetInCandidate } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { getEventClients, letInToEvent, sendInvitationAgain, takeOffEvent } from "../../../api/event-clients.js";
import { answeredWithin } from "../../../lib/device-answer.js";
import { leavesUnknown, saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { focusInSight } from "../../../lib/stay-in-sight.js";
import { useUnsentWords } from "../../../lib/unsent-words.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { useWatchedRead } from "../../dashboard/enquiries/use-watched-read.js";
import { ActivityIndicator, ActivityStatus } from "../Activity.js";
import {
  NOBODY_NOW, NOBODY_YET, NOT_GOING_AHEAD, NO_ADDRESS_KNOWN, OFFICE_LETS_IN, OF_TAKING_OFF, UNREAD, UNTIL_TAKEN_OFF, called, fromSaid, landedSaid,
  letInAwaySaid, letInPress, letInSaid, letterWentSaid, noLongerSaid, ofTheForm, ofTheLetter, refusedAfterUnheard, refusedSaid, showsOld, standingOf, takenOffSaid,
  WORDS_WAIT, type SaidAt,
} from "./client-page-words.js";
import { CLIENT_PAGE_HASH, CLIENT_PAGE_PLACE } from "./client-page-link.js";
import { LetInForm } from "./LetInForm.js";
import {
  ANYBODY, addressTyped, aimOf, changing, doneBy, draftOf, formFor, letInDrafts, nameTyped, opening, stillFor, waits, type LetInDraft, type Pressed,
} from "./let-in-draft.js";
import "./client-page.css";

// ---------------------------------------------------------------------------
// "The client's own page" on an event's own day (T-1156): who on the client's
// side can open the event in their own account, what is known of the letter
// that told them, and the two presses that let somebody in: one opens the form
// filled in from the proposal or the enquiry, one lets them in and sends it.
//
// Whoever works at the venue and lets nobody in reads the names alone. What is
// said of a letter is never more than is known of it, and a press that got no
// answer says that nobody can tell, until the list has been read again: also
// where the same press is refused the next time.
// ---------------------------------------------------------------------------

/** An event this account reads nothing of, or a list it may not see: the page around it says what there is to say. */
const NOT_THEIRS = "not theirs";
/** `reading` counts the readings as they set out, so that a list is known to be younger than a press or not. */
type Read = { readonly list: EventParticipants; readonly reading: number } | typeof NOT_THEIRS;
let readings = 0;

async function readClients(eventId: string, signal?: AbortSignal): Promise<Read> {
  readings += 1;
  const reading = readings;
  try {
    return { list: await getEventClients(eventId, signal), reading };
  } catch (failure) {
    if (failure instanceof ApiError && (failure.status === 403 || failure.status === 404)) return NOT_THEIRS;
    throw failure;
  }
}

const ofOffice = (read: Read | null): EventClientsForOffice | null => (read === null || read === NOT_THEIRS || !read.list.mayChange ? null : read.list);
/** One function for the life of the page, as the watched read asks. */
const aLetterIsOnItsWay = (read: Read): boolean => ofOffice(read)?.participants.some((who) => who.removedAt === null && !who.takenUp && who.letter?.state === "going") === true;

/** How long a press is waited for, which the API may hold until a colleague's is through, and a reading of the list. */
const PRESS_LIMIT_MS = 35_000;
const READ_LIMIT_MS = 15_000;

/** The answer to a press; past its time the press is called off, so that it is not made after the list was read. */
async function inTime<T>(press: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const givenUp = new AbortController();
  const answer = await answeredWithin(press(givenUp.signal), PRESS_LIMIT_MS);
  if (answer.answered) return answer.value;
  givenUp.abort();
  throw new Error("No answer came in time.");
}

/** What is on its way for one person on the list. */
type Work = { readonly id: string; readonly what: "letter" | "off" } | null;

/** What stopped a press: of somebody on the list, or of the panel. `since` is what is so once the list has been read again
 *  after that reading: null, and the person's own row says it. */
interface Stopped {
  readonly id: string | null;
  readonly says: string;
  readonly since?: { readonly reading: number; readonly says: string | null };
}

/** Brings the keyboard to `target` where what held it here is gone. Somebody who has gone on to something else keeps their place. */
function comeTo(target: HTMLElement, from: HTMLElement | null): void {
  const now = document.activeElement;
  if (now === null || now === document.body || from?.contains(now) === true) focusInSight(target);
}

export interface ClientPageProps {
  readonly eventId: string;
  /** What the event is called, for words said after the person has gone on. */
  readonly eventName: string;
  readonly timeZone: string;
  readonly nowMs: number;
}

export function ClientPage(props: ClientPageProps): ReactElement | null {
  const person = useAuthStore((state) => state.user?.id ?? null);
  // Another event, or another person at the same screen, is another list.
  return person === null ? null : <PageOf key={`${props.eventId} ${person}`} person={person} {...props} />;
}

function PageOf({ person, eventId, eventName, timeZone, nowMs }: ClientPageProps & { readonly person: string }): ReactElement | null {
  const read = useWatchedRead<Read>(eventId, (signal) => readClients(eventId, signal), aLetterIsOnItsWay);
  const headingId = useId();
  const placeRef = useRef<HTMLElement>(null), headingRef = useRef<HTMLHeadingElement>(null);
  const came = useLocation().hash === CLIENT_PAGE_HASH;
  // Sent here by a link, the person finds this panel and not the top of the page.
  useEffect(() => { if (came && headingRef.current !== null) focusInSight(headingRef.current); }, [came]);
  // Read again because they asked, the button they pressed goes with the failure it stood by.
  const asked = useRef(false);
  useLayoutEffect(() => {
    if (!asked.current || read.value === null) return;
    asked.current = false;
    if (headingRef.current !== null) comeTo(headingRef.current, null);
  }, [read.value]);

  if (read.value === NOT_THEIRS) return null;
  return (
    <section ref={placeRef} id={CLIENT_PAGE_PLACE} className="client-page" aria-labelledby={headingId}>
      <h2 ref={headingRef} id={headingId} className="client-page__title" tabIndex={-1}>The client’s own page</h2>
      {read.value === null ? (
        read.status === "failed" ? <Unread reading={read.reading} onAgain={() => { asked.current = true; read.again(); }} />
          : <ActivityStatus>Reading who can open the client’s page…</ActivityStatus>
      ) : read.value.list.mayChange
        ? <Office person={person} eventId={eventId} eventName={eventName} at={{ nowMs, timeZone }} came={came} clients={read.value.list} reading={read.value.reading}
            onAgain={read.again} placeRef={placeRef} headingRef={headingRef} onRead={(fresh) => { read.take(() => fresh); }}
            onTake={(change) => { read.take((known) => (known === NOT_THEIRS || !known.list.mayChange ? known : { ...known, list: change(known.list) })); }} />
        : <Names clients={read.value.list} />}
    </section>
  );
}

function Unread({ reading, onAgain }: { readonly reading: boolean; readonly onAgain: () => void }): ReactElement {
  return (
    <>
      <p className="client-page__says" role="alert">{UNREAD}</p>
      <button type="button" className="client-page__quiet" aria-disabled={reading} aria-busy={reading} onClick={() => { if (!reading) onAgain(); }}>
        {reading && <ActivityIndicator size={18} />}
        {reading ? "Reading it again…" : "Read it again"}
      </button>
    </>
  );
}

/** For whoever works at the venue and lets nobody in: the names, and whose work this is. */
function Names({ clients: { people } }: { readonly clients: EventClientsToRead }): ReactElement {
  return (
    <>
      {people.length === 0 ? <p className="client-page__says">{NOBODY_YET}</p> : (
        <ul className="client-page__people">
          {people.map((who) => (
            <li key={who.id} className="client-person">
              <p className="client-person__name">{who.name ?? "Somebody without a name written down"}</p>
              <p className="client-person__stands">Can open the event’s page. {who.takenUp ? "They have signed in for it." : "They have not opened it yet."}</p>
            </li>
          ))}
        </ul>
      )}
      <p className="client-page__hint">{OFFICE_LETS_IN}</p>
    </>
  );
}

interface OfficeProps {
  readonly person: string;
  readonly eventId: string;
  readonly eventName: string;
  readonly at: SaidAt;
  /** Sent here by a link that is about the client. */
  readonly came: boolean;
  readonly clients: EventClientsForOffice;
  /** Which reading of the list this is. */
  readonly reading: number;
  readonly onAgain: () => void;
  /** The list as it was read just now. */
  readonly onRead: (fresh: Read) => void;
  /** What an answer says of the list. */
  readonly onTake: (change: (known: EventClientsForOffice) => EventClientsForOffice) => void;
  readonly placeRef: React.RefObject<HTMLElement>;
  readonly headingRef: React.RefObject<HTMLHeadingElement>;
}

function Office({ person, eventId, eventName, at, came, clients, reading, onAgain, onRead, onTake, placeRef, headingRef }: OfficeProps): ReactElement {
  const forms = useUnsentWords(letInDrafts, person, eventId);
  const draft = forms?.open ?? null;
  const [judged, setJudged] = useState(false);
  const [work, setWork] = useState<Work>(null);
  const [asking, setAsking] = useState<string | null>(null);
  /** What came of the last press, and what stopped one. */
  const [said, setSaid] = useState<string | null>(null);
  const [stopped, setStopped] = useState<Stopped | null>(null);
  /** The presses for somebody on the list that nobody can tell about, each with the last reading before it was given up. */
  const unheard = useRef(new Map<string, number>());
  const formRef = useRef<HTMLFormElement>(null);
  const here = useRef(true);
  const focusNext = useRef<string | null>(null);
  const change = (next: (open: LetInDraft) => LetInDraft | null): void => { letInDrafts.change(person, eventId, (current) => changing(current, next)); };

  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      // A form that was only filled in is not kept open for the next time.
      letInDrafts.change(person, eventId, (current) => changing(current, (open) => (waits(open) ? open : null)));
    };
  }, [person, eventId]);
  useLayoutEffect(() => {
    const wanted = focusNext.current;
    if (wanted === null) return;
    const found = wanted === "heading" ? null : placeRef.current?.querySelector<HTMLElement>(wanted) ?? null;
    // The press that opened a form can have gone meanwhile, with whom it was for.
    const target = found ?? (wanted === "heading" || wanted.startsWith("[data-opens") ? headingRef.current : null);
    if (target === null) return;
    focusNext.current = null;
    comeTo(target, placeRef.current);
  });

  const { goingAhead, candidates, sending, participants, pageUrl } = clients;
  const inside = participants.filter((who) => who.removedAt === null);
  const outside = participants.filter((who) => who.removedAt !== null);
  const busy = work !== null || draft?.sending === true;
  const about = { goingAhead, testVenue: sending.testVenue };
  const away = (words: string, kind: "success" | "error"): void => {
    useToastStore.getState().addToast(`${eventName}. ${words}`, kind, kind === "error" ? { stay: true, person } : { person });
  };

  const openForm = (next: LetInDraft, focus: string): void => {
    setSaid(null);
    setStopped(null);
    setAsking(null);
    setJudged(false);
    letInDrafts.change(person, eventId, (current) => opening(current, next));
    focusNext.current = focus;
  };
  const openFor = (candidate: LetInCandidate): void => { openForm(draftOf(candidate, { known: candidate }), ".client-let-in__title"); };
  const putAway = (): void => {
    if (draft === null) return;
    change(() => null);
    focusNext.current = `[data-opens=${JSON.stringify(formFor(draft))}]`;
  };

  // A link about the client opens the form where there is only one thing it can mean, and once: a form they put away stays
  // away while they are here, also when the page's address moves on.
  const [sentHere] = useState(came);
  const arrived = useRef(!sentHere);
  useEffect(() => () => { arrived.current = !sentHere; }, [sentHere]);
  useEffect(() => {
    if (arrived.current) return;
    arrived.current = true;
    const only = candidates.length === 1 ? candidates[0] : undefined;
    if (only !== undefined && inside.length === 0 && goingAhead && draft === null) openFor(only);
  });
  // Called off meanwhile, nobody can be let in: the forms go, and the panel says why.
  useEffect(() => { if (!goingAhead && forms !== null && forms.open?.sending !== true) letInDrafts.change(person, eventId, () => null); }, [goingAhead, forms, person, eventId]);
  // Words put aside for somebody who has come, or is gone, are for nobody any more.
  useEffect(() => {
    const offered = new Set([ANYBODY, ...candidates.map((one) => one.email), ...participants.filter((one) => one.removedAt === null && !one.takenUp).map((one) => one.id)]);
    if (stillFor(forms, offered) !== forms) letInDrafts.change(person, eventId, (current) => stillFor(current, offered));
  }, [forms, candidates, participants, person, eventId]);
  // A press that nobody heard: read again since, the list says what became of it.
  useEffect(() => {
    if (draft === null || draft.unheard === null || draft.sending || reading <= draft.unheard.reading) return;
    const { pressed } = draft.unheard;
    const who = doneBy(pressed, participants);
    if (who === null) {
      change((open) => ({ ...open, unheard: null, said: ofTheForm(pressed.aim, sending.refusal).still }));
      return;
    }
    // They may have gone on to write somebody else into it.
    const asPressed = addressTyped(draft.email) === pressed.email && nameTyped(draft.name) === pressed.name;
    change((open) => (asPressed ? null : { ...open, unheard: null, said: null }));
    setSaid(landedSaid(who, pressed, clients.letter.signedBy));
    if (asPressed) focusNext.current = `[data-person="${who.id}"]`;
  });

  /** The list with this person as an answer gave them; `gone` is whom they stand in for. */
  const put = (who: EventParticipant, gone: string | null = null): void => {
    onTake((known) => {
      const others = known.participants.filter((one) => one.id !== gone);
      return {
        ...known,
        participants: others.some((one) => one.id === who.id) ? others.map((one) => (one.id === who.id ? who : one)) : [who, ...others],
        candidates: who.removedAt === null ? known.candidates.filter((one) => one.email !== who.email) : known.candidates,
      };
    });
  };
  /** The list as it stands, or null when it cannot be read in time. */
  const readNow = async (): Promise<EventClientsForOffice | null> => {
    const now = await answeredWithin(readClients(eventId).catch(() => null), READ_LIMIT_MS);
    if (!now.answered || now.value === null) return null;
    const office = ofOffice(now.value);
    if (office !== null) onRead(now.value);
    return office;
  };

  const send = async (): Promise<void> => {
    if (draft === null || busy) return;
    const email = addressTyped(draft.email);
    if (email === null) {
      setJudged(true);
      formRef.current?.querySelector<HTMLInputElement>('input[name="email"]')?.focus();
      return;
    }
    const { insteadOf, unheard: before } = draft;
    const pressed: Pressed = { email, name: nameTyped(draft.name), insteadOf, aim: aimOf(draft, participants) };
    const { eventName: shownName, day, signedBy } = clients.letter;
    const [of, label] = [ofTheForm(pressed.aim, sending.refusal), letInPress(sending.refusal, pressed.aim)];
    const landed = (who: EventParticipant): void => {
      const gone = insteadOf === null || insteadOf.id === who.id ? null : insteadOf.id;
      change(() => null);
      put(who, gone);
      // Whom they stand in for is among those taken off now; and an earlier press may have let in somebody else.
      if (gone !== null || before !== null) onAgain();
      const says = landedSaid(who, pressed, signedBy);
      if (here.current) {
        setSaid(says);
        focusNext.current = `[data-person="${who.id}"]`;
      } else if (pressed.aim.there === null) {
        const state = who.takenUp ? null : who.letter?.state;
        away(letInAwaySaid(who, at, about), state === "not_sent" || state === "unknown" ? "error" : "success");
      } else away(says, "success");
    };
    /** Nothing was done, or nobody can say: the form stays as it is, with the words. */
    const stays = (words: string, unheard: LetInDraft["unheard"] = null): void => {
      change((open) => ({ ...open, sending: false, said: words, unheard }));
      if (!here.current) away(words, "error");
    };
    setSaid(null);
    setStopped(null);
    change((open) => ({ ...open, sending: true, said: null }));
    try {
      landed(await inTime((signal) => letInToEvent(eventId, {
        email, name: pressed.name, shown: { eventName: shownName, day }, ...(insteadOf === null ? {} : { insteadOf: insteadOf.id }),
      }, signal)));
    } catch (failure) {
      if (leavesUnknown(failure, before !== null)) {
        // The list says what became of it, where it can be read.
        const now = await readNow();
        const who = now === null ? null : doneBy(pressed, now.participants);
        const refused = !saveMayHaveLanded(failure);
        if (who !== null) landed(who);
        else if (now !== null) stays(refused ? refusedSaid(failure, of.so, label) : of.still);
        else stays(refused ? refusedAfterUnheard(failure, of, label) : of.unanswered, { pressed: refused && before !== null ? before.pressed : pressed, reading: readings });
        return;
      }
      const words = refusedSaid(failure, of.so, label);
      if (showsOld(failure)) onAgain();
      if (failure instanceof ApiError && (failure.code === "EVENT_ENDED" || failure.code === "ALREADY_TAKEN_UP")) {
        // There is nothing left for the form to do.
        change(() => null);
        if (!here.current) { away(words, "error"); return; }
        setStopped({ id: null, says: words });
        focusNext.current = "heading";
        return;
      }
      stays(words);
    }
  };

  /** One press for somebody on the list. */
  const press = async (who: EventParticipant, what: "letter" | "off"): Promise<void> => {
    if (busy) return;
    const which = `${who.id} ${what}`;
    const askedAgain = (unheard.current.get(which) ?? 0) >= reading;
    const [of, label] = what === "off" ? [OF_TAKING_OFF, "Take them off"] : [ofTheLetter(who), "Send the letter again"];
    setWork({ id: who.id, what });
    setSaid(null);
    setStopped(null);
    const stop = (says: string, since?: Stopped["since"]): void => {
      if (here.current) setStopped({ id: who.id, says, since });
      else away(`${called(who)}. ${says}`, "error");
    };
    const off = (): void => {
      setAsking(null);
      if (!here.current) return;
      setSaid(`${called(who)} can no longer open this event’s page.`);
      focusNext.current = "heading";
    };
    /** What became of the letter; the row says how it stands. */
    const tell = (now: EventParticipant): void => {
      const state = now.takenUp ? null : now.letter?.state;
      if (here.current) {
        if (state === "sent") setSaid(letterWentSaid(now));
        // The button goes with what it was for.
        if (now.letter?.canSendAgain !== true) focusNext.current = `[data-person="${who.id}"]`;
      } else if (state === "not_sent" || state === "unknown") away(letInAwaySaid(now, at, about), "error");
    };
    try {
      const now = await inTime((signal) => (what === "off" ? takeOffEvent : sendInvitationAgain)(eventId, who.id, signal));
      put(now);
      if (what === "off") {
        off();
        // Whom the venue's records name is offered again, and only the list knows whom they do.
        onAgain();
        return;
      }
      tell(now);
    } catch (failure) {
      if (!leavesUnknown(failure, askedAgain)) {
        stop(refusedSaid(failure, of.so, label));
        if (showsOld(failure)) onAgain();
        return;
      }
      const refused = !saveMayHaveLanded(failure);
      // The list says what became of it, where it can be read.
      const list = await readNow();
      if (list === null) {
        unheard.current.set(which, readings);
        stop(refused ? refusedAfterUnheard(failure, of, label) : of.unanswered, { reading: readings, says: what === "off" ? of.still : null });
        return;
      }
      const now = list.participants.find((one) => one.id === who.id && one.removedAt === null);
      if (now === undefined) off();
      else if (what === "letter" && now.letter?.canSendAgain !== true) tell(now);
      else if (refused) stop(refusedSaid(failure, what === "letter" ? ofTheLetter(now).so : of.so, label));
      else stop(what === "letter" && now.letter?.state === "unknown" ? of.unanswered : of.still);
    } finally {
      setWork(null);
    }
  };

  const ask = (id: string | null): void => {
    if (busy) return;
    setStopped(null);
    setAsking(id);
    focusNext.current = id === null ? `[data-person="${asking ?? ""}"] [data-off]` : `[data-person="${id}"] .client-person__question`;
  };

  const stoppedAt = (who: EventParticipant): string | null => {
    if (stopped?.id !== who.id) return null;
    return stopped.since !== undefined && reading > stopped.since.reading ? stopped.since.says : stopped.says;
  };
  const aside = new Set(forms?.aside.map(formFor));
  const tells = goingAhead && inside.some((who) => !who.takenUp);
  return (
    <>
      <p className="client-page__came" role="status">{said ?? ""}</p>
      <p className="client-page__stopped" role="alert">{stopped !== null && stopped.id === null ? stopped.says : ""}</p>
      {!goingAhead && <p className="client-page__says">{NOT_GOING_AHEAD}{inside.length > 0 ? ` ${UNTIL_TAKEN_OFF}` : ""}</p>}
      {goingAhead && inside.length === 0 && draft === null && <p className="client-page__says">{outside.length > 0 ? NOBODY_NOW : candidates.length === 0 ? NO_ADDRESS_KNOWN : NOBODY_YET}</p>}
      {inside.length > 0 && (
        <ul className="client-page__people">
          {inside.map((who) => (
            <Person key={who.id} who={who} at={at} about={about} work={work?.id === who.id ? work.what : null} busy={busy} asking={asking === who.id}
              stopped={stoppedAt(who)} wordsWait={aside.has(who.id)}
              onAgain={() => { void press(who, "letter"); }} onOff={() => { void press(who, "off"); }} onAsk={(open) => { ask(open ? who.id : null); }}
              onPutRight={() => { if (!busy) openForm(draftOf(who, { insteadOf: { id: who.id, email: who.email } }), 'input[name="email"]'); }} />
          ))}
        </ul>
      )}
      {tells && <PageAddress url={pageUrl} />}
      {goingAhead && (draft !== null ? (
        <LetInForm clients={clients} draft={draft} judged={judged} formRef={formRef} onSend={() => { void send(); }} onPutAway={putAway} onJudge={() => { setJudged(true); }}
          onType={(field, text) => { change((open) => (open.sending ? open : { ...open, [field]: text })); }} />
      ) : (
        <LetIn candidates={candidates} first={inside.length === 0} aside={aside} onOpen={(candidate) => {
          if (busy) return;
          if (candidate === null) openForm(draftOf(null), 'input[name="name"]');
          else openFor(candidate);
        }} />
      ))}
      {outside.length > 0 && (
        <details className="client-page__outside">
          <summary>{noLongerSaid(outside.length)}</summary>
          <ul>{outside.map((who) => <li key={who.id}><strong>{called(who)}</strong>{who.name === null ? "" : `, ${who.email}`}. {takenOffSaid(who, at)}</li>)}</ul>
        </details>
      )}
    </>
  );
}

/** Whom the venue's own records name, each with where the address is from; and anybody else. */
function LetIn({ candidates, first, aside, onOpen }: {
  readonly candidates: readonly LetInCandidate[];
  /** Nobody is in yet: the first of them is the next step. */
  readonly first: boolean;
  /** Whose forms were put aside with words in them. */
  readonly aside: ReadonlySet<string>;
  readonly onOpen: (candidate: LetInCandidate | null) => void;
}): ReactElement {
  return (
    <div className="client-page__next">
      {candidates.length > 0 && (
        <ul className="client-page__known">
          {candidates.map((candidate, index) => (
            <li key={candidate.email}>
              <div>
                <p className="client-person__name">{called(candidate)}</p>
                <p className="client-person__from">{candidate.name === null ? "" : `${candidate.email} · `}{fromSaid(candidate)}</p>
                {aside.has(candidate.email) && <p className="client-page__hint">{WORDS_WAIT}</p>}
              </div>
              <button type="button" data-opens={candidate.email} className={first && index === 0 ? "client-page__cta" : "client-page__quiet"} onClick={() => { onOpen(candidate); }}>Let {called(candidate)} in</button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" data-opens={ANYBODY} className={first && candidates.length === 0 ? "client-page__cta" : "client-page__quiet"} onClick={() => { onOpen(null); }}>
        {first && candidates.length === 0 ? "Let somebody in" : "Let somebody else in"}
      </button>
      {aside.has(ANYBODY) && <p className="client-page__hint">{WORDS_WAIT}</p>}
    </div>
  );
}

function Person({ who, at, about, work, busy, asking, stopped, wordsWait, onAgain, onOff, onAsk, onPutRight }: {
  readonly who: EventParticipant;
  readonly at: SaidAt;
  readonly about: { readonly goingAhead: boolean; readonly testVenue: boolean };
  readonly work: "letter" | "off" | null;
  readonly busy: boolean;
  /** Whether to take them off is being asked. */
  readonly asking: boolean;
  readonly stopped: string | null;
  /** What was typed to put their address right was put aside. */
  readonly wordsWait: boolean;
  readonly onAgain: () => void;
  readonly onOff: () => void;
  readonly onAsk: (open: boolean) => void;
  readonly onPutRight: () => void;
}): ReactElement {
  const id = useId();
  const standing = standingOf(who, at, about);
  const letIn = letInSaid(who, at);
  const again = about.goingAhead && !who.takenUp && who.letter?.canSendAgain === true;
  const putRight = about.goingAhead && !who.takenUp && who.letter !== null && who.letter.state !== "going";
  // An address that would not take the letter will not take it again: the first thing to do is to put it right.
  const rightFirst = putRight && who.letter?.why === "address_refused";
  const [first, second] = ["client-page__cta", "client-page__quiet"];
  const right = putRight && (
    <button type="button" data-opens={who.id} className={rightFirst ? first : second} aria-disabled={busy} aria-describedby={`${id}-name`} onClick={onPutRight}>Put the address right</button>
  );
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || work !== null) return;
    event.stopPropagation();
    onAsk(false);
  };
  return (
    <li className="client-person" data-person={who.id} tabIndex={-1}>
      <p id={`${id}-name`} className="client-person__name">{called(who)}</p>
      {who.name !== null && <p className="client-person__from">{who.email}</p>}
      <p className="client-person__stands">Can open the event’s page. {standing !== null && (standing.calls ? <strong>{standing.says}</strong> : standing.says)}</p>
      {standing === null && <ActivityStatus className="client-person__going">The letter is on its way…</ActivityStatus>}
      {letIn !== null && <p className="client-page__hint">{letIn}</p>}
      <p className="client-page__stopped" role="alert">{stopped ?? ""}</p>
      {asking ? (
        <div className="client-person__asks" role="group" aria-labelledby={`${id}-ask`} onKeyDown={onKeyDown}>
          <p id={`${id}-ask`} className="client-person__question" tabIndex={-1}>Take {called(who)} off this event’s page?</p>
          <p>From then on they cannot open the event, its times and rooms, or ask for anything there. Their own floor plans stay theirs, and what they asked stays with the event. Nobody writes to them about it.</p>
          <div className="client-page__actions">
            <button type="button" className="client-page__cta" aria-disabled={busy} aria-busy={work === "off"} onClick={onOff}>
              {work === "off" && <ActivityIndicator size={18} />}
              {work === "off" ? "Taking them off…" : "Take them off"}
            </button>
            <button type="button" className="client-page__quiet" aria-disabled={busy} onClick={() => { onAsk(false); }}>Leave them in</button>
          </div>
        </div>
      ) : (
        <div className="client-page__actions">
          {rightFirst && right}
          {again && (
            <button type="button" className={rightFirst ? second : first} aria-disabled={busy} aria-busy={work === "letter"} aria-describedby={`${id}-name`} onClick={onAgain}>
              {work === "letter" && <ActivityIndicator size={18} />}
              {work === "letter" ? "Sending the letter…" : "Send the letter again"}
            </button>
          )}
          {!rightFirst && right}
          <button type="button" data-off className="client-page__quiet" aria-disabled={busy} aria-describedby={`${id}-name`} onClick={() => { onAsk(true); }}>Take them off</button>
        </div>
      )}
      {right !== false && wordsWait && <p className="client-page__hint">{WORDS_WAIT}</p>}
    </li>
  );
}

/** For a colleague who tells them in another way. */
function PageAddress({ url }: { readonly url: string }): ReactElement {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const copy = (): void => {
    const clipboard = navigator.clipboard as Clipboard | undefined;
    if (clipboard === undefined) { setCopied("no"); return; }
    clipboard.writeText(url).then(() => { setCopied("yes"); }, () => { setCopied("no"); });
  };
  return (
    <div className="client-page__address">
      <p>To tell them yourself, give them the page’s address: <span className="client-page__url">{url}</span></p>
      <button type="button" className="client-page__quiet" onClick={copy}>Copy the address</button>
      <p className="client-page__hint" role="status">{copied === "yes" ? "The address is copied." : copied === "no" ? "It could not be copied here: select it and copy it by hand." : ""}</p>
      <p className="client-page__hint">It opens nothing by itself: only for whoever signs in with an address above.</p>
    </div>
  );
}
