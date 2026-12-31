import type { ProposalFacts } from "@omnitwin/types";
import { holdPage } from "../../../lib/page-leave.js";
import type { AcceptanceMemory, AcceptanceWords } from "./acceptance-format.js";
import type { PaymentWork } from "./payment-press.js";
import type { SignatureWork } from "./signature-press.js";
import type { ProposalFailure, ProposalPending } from "./ProposalPanel.js";
import type { ProposalPress } from "./proposal-press.js";
import type { ComposerDraft, KeptVersion } from "./proposals-desk-format.js";
import type { MoveStart, StartStep } from "./start-from-enquiry.js";

// ---------------------------------------------------------------------------
// What a booker has written on the Proposals desk this visit, per person and
// proposal: the words in a composer not yet saved, the copies kept of words
// that did not save, a reply to the client not yet posted, how a client gave
// the answer not yet recorded, a new name not yet saved, a contract's terms
// not yet saved, a payment not yet on record, a signature not yet on record,
// and who accepted when it is being written down; and the client's link made
// this visit, which the API keeps hashed and can never give again; and a step
// on its way, with what did not go through; and how far a proposal opened from
// its enquiry has come by itself. It lives as long as the page does, so moving to
// another proposal, or to another part of the dashboard, loses nothing, and a
// save that answers after the desk was left still finds its words. A reload
// starts afresh, so the page asks before one while any words are here, until
// the person signs out. Kept per person, so an account signed in after
// another never reads theirs.
// ---------------------------------------------------------------------------

/** The words in one proposal's composer while they differ from where they
 *  started: which composer wrote them, and the version they started from. */
export interface WrittenDraft {
  readonly composer: number;
  readonly start: number;
  readonly draft: ComposerDraft;
  /** The event as it stood when a first version was begun, which no saved
   *  version remembers; none once there is one. */
  readonly begun?: ProposalFacts | null;
}

export type KeptCopies = Readonly<Record<string, readonly KeptVersion[]>>;
/** The steps on their way (a send, an answer, a new name), by proposal. */
export type StepsOnTheirWay = Readonly<Record<string, ProposalPending>>;
/** What did not go through and has not been read yet, by proposal. */
export type Failures = Readonly<Record<string, ProposalFailure>>;
/** A step that ended after the desk it was pressed on had gone. */
export interface EndedAway {
  readonly id: string;
}
/** The clients' links made this visit, by proposal. */
export type MadeLinks = Readonly<Record<string, string>>;

/** A contract's terms being written, and the contract version they were
 *  started from (0 when none was prepared yet), as a composer's words keep
 *  theirs: a version prepared since is told from the one they began on. */
export interface WrittenTerms {
  readonly start: number;
  readonly words: string;
}

const NONE: KeptCopies = {};
const NO_LINKS: MadeLinks = {};
const NO_STEPS: StepsOnTheirWay = {};
const NO_FAILURES: Failures = {};
const steps = new Map<string, StepsOnTheirWay>();
const failures = new Map<string, Failures>();
const endedAway = new Map<string, EndedAway>();
let onDesk: string | null = null;
const links = new Map<string, MadeLinks>();
const drafts = new Map<string, WrittenDraft>();
const kept = new Map<string, KeptCopies>();
const replies = new Map<string, string>();
const replySends = new Set<string>();
/** The other fields whose words are kept as a reply's are: how the client
 *  gave the answer being recorded, and a new name for the proposal. */
export type TypedField = "answer-note" | "name";
const typedIn: Readonly<Record<TypedField, Map<string, string>>> = { "answer-note": new Map(), name: new Map() };
/** Every field whose words are held against a reload, counted and forgotten alike. */
const fields: readonly Map<string, string>[] = [replies, ...Object.values(typedIn)];
// A contract's terms being written, while they differ from the version on record.
const contractTerms = new Map<string, WrittenTerms>();
// A payment being written down, or a record being taken back.
const paymentWork = new Map<string, PaymentWork>();
// A signature being written down, or a recorded one being taken back.
const signatureWork = new Map<string, SignatureWork>();
// Who accepted, how and when, as it is being written down. Three quick
// choices beside the note, which is what a reload or a sign-out asks about:
// they are kept for the visit, and never held against either.
const acceptances = new Map<string, AcceptanceWords>();
const listeners = new Set<() => void>();

function key(person: string, proposalId: string): string {
  return `${person}\u0000${proposalId}`;
}

// A reload or a closed tab would take every word here, on screen or not: the
// browser asks first while there are any, and the person can still save
// them (page-leave.ts says when it asks and when not).
let guarding = false;
function protect(event: BeforeUnloadEvent): void {
  holdPage(event);
}
function guardUnload(): void {
  const unsaved = drafts.size > 0 || kept.size > 0 || contractTerms.size > 0 || [...paymentWork.values(), ...signatureWork.values()].some((work) => work.unsaved)
    || fields.some((field) => [...field.values()].some((words) => words.trim() !== ""));
  if (unsaved === guarding) return;
  guarding = unsaved;
  if (unsaved) window.addEventListener("beforeunload", protect);
  else window.removeEventListener("beforeunload", protect);
}

export function recallDraft(person: string, proposalId: string): WrittenDraft | null {
  return drafts.get(key(person, proposalId)) ?? null;
}

/** Remembers the words, or forgets them when given null. */
export function rememberDraft(person: string, proposalId: string, written: WrittenDraft | null): void {
  if (written === null) drafts.delete(key(person, proposalId));
  else drafts.set(key(person, proposalId), written);
  guardUnload();
}

/** The person's kept copies, the same object until they change. */
export function recallKept(person: string): KeptCopies {
  return kept.get(person) ?? NONE;
}

/** Changes the person's kept copies, whether or not a desk is showing them. */
export function updateKept(person: string, update: (current: KeptCopies) => KeptCopies): void {
  const current = recallKept(person);
  const next = update(current);
  if (next === current) return;
  if (Object.keys(next).length === 0) kept.delete(person);
  else kept.set(person, next);
  guardUnload();
  for (const listener of listeners) listener();
}

/** The links the person has made this visit, the same object until one is
 *  made. They are nobody's unsaved words, so no reload is asked about. */
export function recallLinks(person: string): MadeLinks {
  return links.get(person) ?? NO_LINKS;
}

/** Keeps a link just made, in place of one made before, telling any desk. */
export function rememberLink(person: string, proposalId: string, url: string): void {
  links.set(person, { ...recallLinks(person), [proposalId]: url });
  for (const listener of listeners) listener();
}

// The press that emails a proposal, from when it is made until its letter has gone (proposal-press.ts). Its key is a secret,
// so it is here and nowhere that outlives the page. No reload is asked about: the API knows of every letter it got.
const presses = new Map<string, ProposalPress>();

export function recallPress(person: string, proposalId: string): ProposalPress | null {
  return presses.get(key(person, proposalId)) ?? null;
}

/** Keeps a press, or forgets it when given null, telling any desk. */
export function keepPress(person: string, proposalId: string, press: ProposalPress | null): void {
  if (press !== null) presses.set(key(person, proposalId), press);
  else if (!presses.delete(key(person, proposalId))) return;
  for (const listener of listeners) listener();
}

/** One proposal's entry set, or taken out when null; the same object when nothing changes. */
function withEntry<T>(all: Readonly<Record<string, T>>, id: string, next: T | null): Readonly<Record<string, T>> {
  if (next !== null) return { ...all, [id]: next };
  if (all[id] === undefined) return all;
  const { [id]: _gone, ...rest } = all;
  return rest;
}

// How far a proposal opened from its enquiry has come by itself (start-from-enquiry.ts). None of it is anybody's words.
const starts = new Map<string, StartStep>();

export function recallStart(person: string, proposalId: string): StartStep | null {
  return starts.get(key(person, proposalId)) ?? null;
}

/** Moves it on from where it is by now, or forgets it when that gives null, telling any desk. */
export function moveStart(person: string, proposalId: string, next: Parameters<MoveStart>[0]): void {
  const at = key(person, proposalId);
  const before = starts.get(at) ?? null;
  const after = next(before);
  if (after === before) return;
  if (after === null) starts.delete(at);
  else starts.set(at, after);
  for (const listener of listeners) listener();
}

/** The person's steps on their way, the same object until one starts or ends.
 *  They outlive the desk they were pressed on, so a desk opened again
 *  meanwhile shows each as it is and offers no second press. */
export function recallSteps(person: string): StepsOnTheirWay {
  return steps.get(person) ?? NO_STEPS;
}

/** Marks a step as on its way, or as ended when given null, telling any desk. */
export function markStep(person: string, proposalId: string, step: ProposalPending | null): void {
  steps.set(person, withEntry(recallSteps(person), proposalId, step));
  for (const listener of listeners) listener();
}

/** What did not go through for the person, the same object until it changes. */
export function recallFailures(person: string): Failures {
  return failures.get(person) ?? NO_FAILURES;
}

/** Keeps what did not go through until it has been read on its proposal, or
 *  forgets it when given null, telling any desk. */
export function rememberFailure(person: string, proposalId: string, failure: ProposalFailure | null): void {
  const current = recallFailures(person);
  const next = withEntry(current, proposalId, failure);
  if (next === current) return;
  failures.set(person, next);
  for (const listener of listeners) listener();
}

/** The last step that ended after its own desk had gone: a desk opened since
 *  reads that proposal again. */
export function recallEndedAway(person: string): EndedAway | null {
  return endedAway.get(person) ?? null;
}

/** Tells a desk opened since that a step pressed on one now gone has ended. */
export function stepEndedAway(person: string, proposalId: string): void {
  endedAway.set(person, { id: proposalId });
  for (const listener of listeners) listener();
}

/** The proposal open on the desk on screen, whichever desk that is. */
export function openOnDesk(): string | null {
  return onDesk;
}

/** The desk on screen says which proposal it has open, and none as it goes. */
export function showsOnDesk(proposalId: string | null): void {
  onDesk = proposalId;
}

/** The words of a reply to the client not yet posted on this proposal. */
export function recallReply(person: string, proposalId: string): string {
  return replies.get(key(person, proposalId)) ?? "";
}

/** Remembers a reply's words as they are typed, telling any desk. */
export function rememberReply(person: string, proposalId: string, words: string): void {
  const at = key(person, proposalId);
  if ((replies.get(at) ?? "") === words) return;
  if (words === "") replies.delete(at);
  else replies.set(at, words);
  guardUnload();
  for (const listener of listeners) listener();
}

/** Whether a reply on this proposal is on its way. It outlives the desk that
 *  sent it, so a desk opened again meanwhile offers no second press. */
export function replySending(person: string, proposalId: string): boolean {
  return replySends.has(key(person, proposalId));
}

/** Marks a reply as on its way, or as answered, telling any desk. */
export function markReplySending(person: string, proposalId: string, sending: boolean): void {
  const at = key(person, proposalId);
  if (replySends.has(at) === sending) return;
  if (sending) replySends.add(at);
  else replySends.delete(at);
  for (const listener of listeners) listener();
}

/** A reply posted: its words are forgotten, unless others were written there since. */
export function replyPosted(person: string, proposalId: string, posted: string): void {
  if (recallReply(person, proposalId) === posted) rememberReply(person, proposalId, "");
}

/** What is typed in one field of a proposal, kept until it is saved or let go of. */
export interface TypedMemory {
  readonly subscribe: (listener: () => void) => () => void;
  readonly recall: () => string;
  readonly remember: (words: string) => void;
  /** Saved: forgets the words, unless others were typed there since. */
  readonly saved: (words: string) => void;
}

export function typedMemory(field: TypedField, person: string, proposalId: string): TypedMemory {
  const words = typedIn[field];
  const at = key(person, proposalId);
  const recall = (): string => words.get(at) ?? "";
  const remember = (next: string): void => {
    if (recall() === next) return;
    if (next === "") words.delete(at);
    else words.set(at, next);
    guardUnload();
    for (const listener of listeners) listener();
  };
  return { subscribe: subscribeKept, recall, remember, saved: (done) => { if (recall() === done) remember(""); } };
}

/** A contract's terms being written on this proposal and not yet saved, with
 *  the version they were started from, or null. */
export function recallTerms(person: string, proposalId: string): WrittenTerms | null {
  return contractTerms.get(key(person, proposalId)) ?? null;
}

/** Remembers terms as they are typed, with the version they were started
 *  from, or forgets them when given null (saved, or the version on record
 *  kept by a press). */
export function rememberTerms(person: string, proposalId: string, written: WrittenTerms | null): void {
  if (written === null) contractTerms.delete(key(person, proposalId));
  else contractTerms.set(key(person, proposalId), written);
  guardUnload();
}

/** The payment form open on this proposal, with where its press stands, or null. */
export function recallPaymentWork(person: string, proposalId: string): PaymentWork | null {
  return paymentWork.get(key(person, proposalId)) ?? null;
}

/** Keeps the payment form as it stands, or forgets it when given null (on
 *  record, or let go), telling any desk. It outlives the desk it was pressed
 *  on, and with it the key that lets the same press be sent again safely. */
export function rememberPaymentWork(person: string, proposalId: string, work: PaymentWork | null): void {
  if (work === null) paymentWork.delete(key(person, proposalId));
  else paymentWork.set(key(person, proposalId), work);
  guardUnload();
  for (const listener of listeners) listener();
}

/** The form that writes a signature down on this proposal, or takes one back, with where its press stands, or null. */
export function recallSignatureWork(person: string, proposalId: string): SignatureWork | null {
  return signatureWork.get(key(person, proposalId)) ?? null;
}

/** Keeps that form as it stands, or forgets it when given null, telling any
 *  desk. As a payment's, it outlives the desk it was pressed on, with its key. */
export function rememberSignatureWork(person: string, proposalId: string, work: SignatureWork | null): void {
  if (work === null) signatureWork.delete(key(person, proposalId));
  else signatureWork.set(key(person, proposalId), work);
  guardUnload();
  for (const listener of listeners) listener();
}

/** Where an acceptance being written down on this proposal is kept, so that opening another one loses none of it. */
export function acceptanceMemory(person: string, proposalId: string): AcceptanceMemory {
  const at = key(person, proposalId);
  return {
    recall: () => acceptances.get(at) ?? null,
    remember: (words) => {
      if (words === null) acceptances.delete(at);
      else acceptances.set(at, words);
    },
  };
}

/** Tells a desk when kept copies, replies or links change; returns how to stop. */
export function subscribeKept(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** How many proposals hold words of the person's not yet saved, in a
 *  composer, kept to copy, in a reply not yet posted, typed for an answer or
 *  a new name, or in a payment or a signature not yet on record. */
export function proposalsWithWords(person: string): number {
  const prefix = key(person, "");
  const ids = new Set(Object.keys(recallKept(person)));
  for (const written of drafts.keys()) if (written.startsWith(prefix)) ids.add(written.slice(prefix.length));
  for (const field of fields) {
    for (const [written, words] of field) if (written.startsWith(prefix) && words.trim() !== "") ids.add(written.slice(prefix.length));
  }
  for (const written of contractTerms.keys()) if (written.startsWith(prefix)) ids.add(written.slice(prefix.length));
  for (const [written, work] of [...paymentWork, ...signatureWork]) if (written.startsWith(prefix) && work.unsaved) ids.add(written.slice(prefix.length));
  return ids.size;
}

/** Forgets the person's words, as they sign out having chosen to leave them,
 *  and the links they made. */
export function forgetWords(person: string): void {
  const prefix = key(person, "");
  for (const written of [...drafts.keys()]) if (written.startsWith(prefix)) drafts.delete(written);
  for (const field of fields) {
    for (const written of [...field.keys()]) if (written.startsWith(prefix)) field.delete(written);
  }
  for (const written of [...contractTerms.keys()]) if (written.startsWith(prefix)) contractTerms.delete(written);
  for (const written of [...paymentWork.keys()]) if (written.startsWith(prefix)) paymentWork.delete(written);
  for (const written of [...signatureWork.keys()]) if (written.startsWith(prefix)) signatureWork.delete(written);
  for (const written of [...acceptances.keys()]) if (written.startsWith(prefix)) acceptances.delete(written);
  for (const written of [...presses.keys()]) if (written.startsWith(prefix)) presses.delete(written);
  for (const written of [...starts.keys()]) if (written.startsWith(prefix)) starts.delete(written);
  kept.delete(person);
  links.delete(person);
  failures.delete(person);
  guardUnload();
  for (const listener of listeners) listener();
}

/** Forgets everything; for tests, which share one page. */
export function forgetProposalMemory(): void {
  drafts.clear();
  kept.clear();
  for (const field of fields) field.clear();
  replySends.clear();
  contractTerms.clear();
  paymentWork.clear();
  signatureWork.clear();
  acceptances.clear();
  presses.clear();
  starts.clear();
  links.clear();
  steps.clear();
  failures.clear();
  endedAway.clear();
  onDesk = null;
  guardUnload();
  for (const listener of listeners) listener();
}
