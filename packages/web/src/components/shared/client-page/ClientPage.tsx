import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { useLocation } from "react-router-dom";
import type { EventClientsForOffice, EventClientsToRead, EventParticipant, EventParticipants, LetInCandidate } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { getEventClients, letInToEvent, sendInvitationAgain, takeOffEvent } from "../../../api/event-clients.js";
import { answeredWithin } from "../../../lib/device-answer.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { focusInSight } from "../../../lib/stay-in-sight.js";
import { useUnsentWords } from "../../../lib/unsent-words.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { useWatchedRead } from "../../dashboard/enquiries/use-watched-read.js";
import { ActivityIndicator, ActivityStatus } from "../Activity.js";
import {
  LETTER_UNANSWERED, LET_IN_NOT_THERE, LET_IN_UNANSWERED, NOBODY_NOW, NOBODY_YET, NOT_GOING_AHEAD, NO_ADDRESS_KNOWN, OFFICE_LETS_IN, OFF_STILL_THERE, OFF_UNANSWERED,
  UNREAD, UNTIL_TAKEN_OFF, alreadySaid, called, fromSaid, letInAwaySaid, letInPress, letInSaid, noLongerSaid, refusedSaid, showsOld, standingOf, takenOffSaid,
  type SaidAt,
} from "./client-page-words.js";
import { CLIENT_PAGE_HASH, CLIENT_PAGE_PLACE } from "./client-page-link.js";
import { LetInForm } from "./LetInForm.js";
import { addressTyped, draftOf, letInDrafts, nameTyped, waits, type LetInDraft } from "./let-in-draft.js";
import "./client-page.css";

// ---------------------------------------------------------------------------
// "The client's own page" on an event's own day (T-NNN): who on the client's
// side can open the event in their own account, what is known of the letter
// that told them, and the two presses that let somebody in: one opens the form
// filled in from the proposal or the enquiry, one lets them in and sends it.
//
// Whoever works at the venue and lets nobody in reads the names alone. What is
// said of a letter is never more than is known of it, and a press that got no
// answer says that nobody can tell, until the list has been read again.
// ---------------------------------------------------------------------------

/** An event this account reads nothing of, or a list it may not see: the page around it says what there is to say. */
const NOT_THEIRS = "not theirs";
type Read = EventParticipants | typeof NOT_THEIRS;

async function readClients(eventId: string, signal?: AbortSignal): Promise<Read> {
  try {
    return await getEventClients(eventId, signal);
  } catch (failure) {
    if (failure instanceof ApiError && (failure.status === 403 || failure.status === 404)) return NOT_THEIRS;
    throw failure;
  }
}

const ofOffice = (read: Read | null): EventClientsForOffice | null => (read === null || read === NOT_THEIRS || !read.mayChange ? null : read);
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

  if (read.value === NOT_THEIRS) return null;
  return (
    <section ref={placeRef} id={CLIENT_PAGE_PLACE} className="client-page" aria-labelledby={headingId}>
      <h2 ref={headingRef} id={headingId} className="client-page__title" tabIndex={-1}>The client’s own page</h2>
      {read.value === null ? (
        read.status === "failed" ? <Unread reading={read.reading} onAgain={read.again} />
          : <ActivityStatus>Reading who can open the client’s page…</ActivityStatus>
      ) : read.value.mayChange
        ? <Office person={person} eventId={eventId} eventName={eventName} at={{ nowMs, timeZone }} came={came} clients={read.value} onAgain={read.again} placeRef={placeRef} headingRef={headingRef}
            onTake={(change) => { read.take((known) => { const office = ofOffice(known); return office === null ? known : change(office); }); }} />
        : <Names clients={read.value} />}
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
  readonly onAgain: () => void;
  /** What an answer says of the list. */
  readonly onTake: (change: (known: EventClientsForOffice) => EventClientsForOffice) => void;
  readonly placeRef: React.RefObject<HTMLElement>;
  readonly headingRef: React.RefObject<HTMLHeadingElement>;
}

function Office({ person, eventId, eventName, at, came, clients, onAgain, onTake, placeRef, headingRef }: OfficeProps): ReactElement {
  const draft = useUnsentWords(letInDrafts, person, eventId);
  const [judged, setJudged] = useState(false);
  const [work, setWork] = useState<Work>(null);
  const [asking, setAsking] = useState<string | null>(null);
  /** What came of the last press, and what stopped one: of somebody on the list, or of the panel. */
  const [said, setSaid] = useState<string | null>(null);
  const [stopped, setStopped] = useState<{ readonly id: string | null; readonly says: string } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const here = useRef(true);
  const focusNext = useRef<string | null>(null);
  const change = (next: (current: LetInDraft | null) => LetInDraft | null): void => { letInDrafts.change(person, eventId, next); };

  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      // A form that was only filled in is not kept open for the next time.
      letInDrafts.change(person, eventId, (current) => (current !== null && waits(current) ? current : null));
    };
  }, [person, eventId]);
  useLayoutEffect(() => {
    if (focusNext.current === null) return;
    const target = focusNext.current === "heading" ? headingRef.current : placeRef.current?.querySelector<HTMLElement>(focusNext.current) ?? null;
    if (target === null) return;
    focusNext.current = null;
    // What held the keyboard here is gone from the page. Somebody who has gone on to something else keeps their place.
    const now = document.activeElement;
    if (now === null || now === document.body || placeRef.current?.contains(now) === true) focusInSight(target);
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
    change(() => next);
    focusNext.current = focus;
  };
  const openFor = (candidate: LetInCandidate): void => { openForm(draftOf(candidate, { known: candidate }), ".client-let-in__title"); };
  const putAway = (): void => {
    change(() => null);
    focusNext.current = "[data-opens]";
  };

  // A link about the client opens the form where there is only one thing it can mean.
  const arrived = useRef(!came);
  useEffect(() => () => { arrived.current = !came; }, [came]);
  useEffect(() => {
    if (arrived.current) return;
    arrived.current = true;
    const only = candidates.length === 1 ? candidates[0] : undefined;
    if (only !== undefined && inside.length === 0 && goingAhead && draft === null) openFor(only);
  });
  // Called off meanwhile, nobody can be let in: the form goes, and the panel says why.
  useEffect(() => { if (!goingAhead && draft !== null && !draft.sending) letInDrafts.change(person, eventId, () => null); }, [goingAhead, draft, person, eventId]);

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
    const office = now.answered ? ofOffice(now.value) : null;
    if (office !== null) onTake(() => office);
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
    const gone = draft.insteadOf?.id ?? null;
    const { eventName: shownName, day } = clients.letter;
    const landed = (who: EventParticipant): void => {
      change(() => null);
      put(who, gone);
      // Whom they stand in for is among those taken off now, or a colleague was first.
      if (gone !== null) onAgain();
      const was = who.addedByName !== null && who.addedByName !== clients.letter.signedBy && !participants.some((one) => one.id === who.id);
      if (!here.current) {
        const state = who.takenUp ? null : who.letter?.state;
        away(letInAwaySaid(who, at, about), state === "not_sent" || state === "unknown" ? "error" : "success");
        return;
      }
      setSaid(was ? alreadySaid(who) : `${called(who)} was let in.`);
      focusNext.current = `[data-person="${who.id}"]`;
    };
    /** Nobody was let in, or nobody can say: the form stays as it is, with the words. */
    const stays = (words: string): void => {
      change((current) => (current === null ? null : { ...current, sending: false, said: words }));
      if (!here.current) away(words, "error");
    };
    setSaid(null);
    setStopped(null);
    change((current) => (current === null ? null : { ...current, sending: true, said: null }));
    try {
      landed(await inTime((signal) => letInToEvent(eventId, {
        email, name: nameTyped(draft.name), shown: { eventName: shownName, day }, ...(gone === null ? {} : { insteadOf: gone }),
      }, signal)));
    } catch (failure) {
      if (saveMayHaveLanded(failure)) {
        // The list says what became of it, where it can be read.
        const now = await readNow();
        const who = now?.participants.find((one) => one.email === email && one.removedAt === null);
        if (who !== undefined) landed(who);
        else stays(now === null ? LET_IN_UNANSWERED : LET_IN_NOT_THERE);
        return;
      }
      const words = refusedSaid(failure, "nobody was let in", letInPress(sending.refusal, gone !== null));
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
    setWork({ id: who.id, what });
    setSaid(null);
    setStopped(null);
    const stop = (says: string): void => {
      if (here.current) setStopped({ id: who.id, says });
      else away(`${called(who)}. ${says}`, "error");
    };
    const off = (): void => {
      setAsking(null);
      if (!here.current) return;
      setSaid(`${called(who)} can no longer open this event’s page.`);
      focusNext.current = "heading";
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
      const state = now.takenUp ? null : now.letter?.state;
      if (here.current) {
        if (state === "sent") setSaid(`The letter to ${called(now)} went.`);
        // The button goes with what it was for.
        if (now.letter?.canSendAgain !== true) focusNext.current = `[data-person="${who.id}"]`;
      } else if (state === "not_sent" || state === "unknown") away(letInAwaySaid(now, at, about), "error");
    } catch (failure) {
      if (!saveMayHaveLanded(failure)) {
        stop(what === "off" ? refusedSaid(failure, "nobody was taken off", "Take them off") : refusedSaid(failure, "the letter has not gone", "Send the letter again"));
        if (showsOld(failure)) onAgain();
        return;
      }
      if (what === "letter") {
        stop(LETTER_UNANSWERED);
        onAgain();
        return;
      }
      const list = await readNow();
      if (list?.participants.some((one) => one.id === who.id && one.removedAt !== null) === true) off();
      else stop(list === null ? OFF_UNANSWERED : OFF_STILL_THERE);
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
              stopped={stopped?.id === who.id ? stopped.says : null}
              onAgain={() => { void press(who, "letter"); }} onOff={() => { void press(who, "off"); }} onAsk={(open) => { ask(open ? who.id : null); }}
              onPutRight={() => { if (!busy) openForm(draftOf(who, { insteadOf: { id: who.id, email: who.email } }), 'input[name="email"]'); }} />
          ))}
        </ul>
      )}
      {tells && <PageAddress url={pageUrl} />}
      {goingAhead && (draft !== null ? (
        <LetInForm clients={clients} draft={draft} judged={judged} formRef={formRef} onSend={() => { void send(); }} onPutAway={putAway} onJudge={() => { setJudged(true); }}
          onType={(field, text) => { change((current) => (current === null || current.sending ? current : { ...current, [field]: text })); }} />
      ) : (
        <LetIn candidates={candidates} first={inside.length === 0} onOpen={(candidate) => {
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
function LetIn({ candidates, first, onOpen }: {
  readonly candidates: readonly LetInCandidate[];
  /** Nobody is in yet: the first of them is the next step. */
  readonly first: boolean;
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
              </div>
              <button type="button" data-opens className={first && index === 0 ? "client-page__cta" : "client-page__quiet"} onClick={() => { onOpen(candidate); }}>Let {called(candidate)} in</button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" data-opens className={first && candidates.length === 0 ? "client-page__cta" : "client-page__quiet"} onClick={() => { onOpen(null); }}>
        {first && candidates.length === 0 ? "Let somebody in" : "Let somebody else in"}
      </button>
    </div>
  );
}

function Person({ who, at, about, work, busy, asking, stopped, onAgain, onOff, onAsk, onPutRight }: {
  readonly who: EventParticipant;
  readonly at: SaidAt;
  readonly about: { readonly goingAhead: boolean; readonly testVenue: boolean };
  readonly work: "letter" | "off" | null;
  readonly busy: boolean;
  /** Whether to take them off is being asked. */
  readonly asking: boolean;
  readonly stopped: string | null;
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
          {again && (
            <button type="button" className="client-page__cta" aria-disabled={busy} aria-busy={work === "letter"} aria-describedby={`${id}-name`} onClick={onAgain}>
              {work === "letter" && <ActivityIndicator size={18} />}
              {work === "letter" ? "Sending the letter…" : "Send the letter again"}
            </button>
          )}
          {putRight && <button type="button" className="client-page__quiet" aria-disabled={busy} aria-describedby={`${id}-name`} onClick={onPutRight}>Put the address right</button>}
          <button type="button" data-off className="client-page__quiet" aria-disabled={busy} aria-describedby={`${id}-name`} onClick={() => { onAsk(true); }}>Take them off</button>
        </div>
      )}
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
