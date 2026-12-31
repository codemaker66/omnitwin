import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { ProposalEmails, SentProposalEmail } from "@omnitwin/types";
import { getProposalEmails } from "../../../api/proposal-emails.js";
import type { DeskProposal } from "../../../api/proposals.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { emailSaid } from "../enquiries/email-later.js";
import { useWatchedRead } from "../enquiries/use-watched-read.js";
import type { SendProposal } from "./email-from-desk.js";
import type { ProposalWork } from "./ProposalPanel.js";
import { keepPress, recallPress, stepEndedAway, subscribeKept } from "./proposal-memory.js";
import { isAsked, letterOf, type ProposalPress } from "./proposal-press.js";
import { useAfterLimit } from "./use-after-limit.js";

// ---------------------------------------------------------------------------
// The emails of the open proposal, as its panel knows them: what the API says
// of them, read again while one is on its way, and the press this person made
// and has not seen the end of.
// ---------------------------------------------------------------------------

export interface ProposalEmailing {
  /** What is known; null until it is read. Of an API of another release nothing is, and nothing on the page speaks of email. */
  readonly known: ProposalEmails | null;
  /** Who is at the desk. */
  readonly viewer: { readonly id: string; readonly name: string | null };
  readonly kept: ProposalPress | null;
  /** sending: a press is on its way; asked: it was stopped, or nobody knows whether the API got it. */
  readonly phase: "idle" | "sending" | "asked";
  /** What a read of the letter found, for the rest of the panel. */
  readonly take: (read: ProposalEmails) => void;
  readonly send: (press: ProposalPress) => void;
  /** Puts away what stopped the last press. That its letter may have gone is kept. */
  readonly letGo: () => void;
}

const onItsWay = ({ emails }: ProposalEmails): boolean => emails.some(({ email }) => email.state === "going");

function withLetter(read: ProposalEmails, { email: letter, status, seen }: SentProposalEmail): ProposalEmails {
  return { ...read, status, seen, emails: [letter, ...read.emails.filter(({ id }) => id !== letter.id)] };
}

/** Whether a letter that was not known to have gone is now. */
function newlyWent(before: ProposalEmails | null, now: ProposalEmails): boolean {
  const waited = new Set(before?.emails.filter(({ email }) => email.state !== "sent").map(({ id }) => id));
  return now.emails.some(({ id, email }) => email.state === "sent" && waited.has(id));
}

export function useProposalEmailing({ proposal, waits, working, onEmail }: {
  readonly proposal: DeskProposal;
  /** The desk's own: the person is stepping through, and has not stopped at this one. */
  readonly waits: boolean;
  readonly working: ProposalWork;
  readonly onEmail: SendProposal;
}): ProposalEmailing {
  const { id, status, currentVersion } = proposal;
  const person = useAuthStore((state) => state.user?.id ?? "");
  const name = useAuthStore((state) => state.user?.name ?? null);
  const kept = useSyncExternalStore(subscribeKept, () => recallPress(person, id));

  // Refused because too much was asked in the minute, it is asked for once more by itself, as the panel's other parts are.
  const askAgain = useRef<() => void>(() => undefined);
  const limit = useAfterLimit(() => { askAgain.current(); });
  const readFrom = waits || currentVersion < 1 ? null : id;
  const { value: known, again, take, put } = useWatchedRead(readFrom, async (signal) => {
    limit.setsOut();
    try {
      return await getProposalEmails(id, signal);
    } catch (error) {
      if (!signal.aborted) limit.failed(error);
      throw error;
    }
  }, onItsWay, 0);
  useEffect(() => { askAgain.current = again; }, [again]);
  const phase = working === "email" ? "sending" : isAsked(kept) ? "asked" : "idle";

  // The letter reads otherwise once a version is saved or the proposal has moved. Nothing is asked twice: with the first
  // version the reading has only just set out by itself, and the time of a first sending comes to the desk a moment after
  // the status that it belongs to: the reading for that one has it already.
  const facts = [status, currentVersion, proposal.clientName].map(String).join(":");
  const sentAt = proposal.lastSentAt ?? null;
  const readFor = useRef({ readFrom, facts, sentAt, timeToCome: false });
  useEffect(() => {
    const last = readFor.current;
    const moved = last.facts !== facts;
    readFor.current = { readFrom, facts, sentAt, timeToCome: sentAt === null && (moved ? status === "sent" : last.timeToCome) };
    if (last.readFrom === readFrom && (moved || (last.sentAt !== sentAt && !last.timeToCome))) again();
  }, [readFrom, facts, sentAt, status, again]);

  // A press ended: its own answer says what became of it, or else it is read. One pressed before the proposal was left is read too.
  const answered = useRef(false);
  const lastPhase = useRef(phase);
  useEffect(() => {
    const before = lastPhase.current;
    lastPhase.current = phase;
    if (phase === "sending") return;
    if (before === "sending" && !answered.current) again();
    answered.current = false;
  }, [phase, again]);

  // What is read once the press has ended says what became of its letter. What was known before says nothing of it.
  const knownAtPress = useRef<ProposalEmails | null>(null);
  useEffect(() => {
    if (phase === "sending") { knownAtPress.current = known; return; }
    if (known === null || kept === null || known === knownAtPress.current) return;
    const letter = letterOf(kept, person, known.emails);
    if (letter === undefined) return;
    if (letter.email.state === "sent") keepPress(person, id, null);
    else if (kept.earlier?.email?.state !== letter.email.state || kept.earlier.email.canSendAgain !== letter.email.canSendAgain) {
      keepPress(person, id, { ...kept, earlier: { emailId: letter.id, email: letter.email } });
    }
  }, [phase, known, kept, person, id]);

  // Said here, nobody is told of it by a notice. And where the proposal has moved with a letter, or stands otherwise than
  // the panel shows it, the panel's other facts and the desk's list are read again.
  const row = useRef({ status, currentVersion });
  useEffect(() => { row.current = { status, currentVersion }; });
  const before = useRef<ProposalEmails | null>(null);
  useEffect(() => {
    if (known === null) return;
    for (const letter of known.emails) if (letter.email.state !== "going") emailSaid(letter.id);
    const moved = known.status !== row.current.status || (known.sending.version ?? 0) !== row.current.currentVersion || newlyWent(before.current, known);
    before.current = known;
    if (moved) stepEndedAway(person, id);
  }, [known, person, id]);

  const send = useCallback((press: ProposalPress): void => {
    onEmail(press, (sent) => {
      answered.current = true;
      take((now) => withLetter(now, sent));
    });
  }, [onEmail, take]);
  const letGo = useCallback((): void => {
    const press = recallPress(person, id);
    if (press !== null) keepPress(person, id, press.earlier === null ? null : { ...press, stopped: null });
  }, [person, id]);

  return {
    known, viewer: { id: person, name }, kept, phase, send, letGo,
    take: put,
  };
}
