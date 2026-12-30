import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { GangwayDecision, PromotionDraft, ProposalBillTo } from "@omnitwin/types";
import { holdPage } from "../../lib/page-leave.js";
import { isBillToUnsaved, type BillToWords } from "../bill-to/bill-to-form.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { isCallWritten, type CallWords } from "./enquiries/call-draft.js";
import type { DecisionNote } from "./enquiries/decision-note.js";
import { isReplyUnsent, type ReplyWords } from "./enquiries/reply-words.js";
import type { CaptionWords } from "./loadout-captions.js";
import { isNoteWritten, type NoteGoingBack, type NoteWords } from "./notes/note-draft.js";
import type { RequestWords, ReservationWords } from "./inventory/stock-unsaved.js";
import { isNightReviewUnsaved, type NightReviewWords } from "./nights/night-review-draft.js";
import type { CaptureWords, CompetitorWords, LostPress, RateWords } from "./pricing/pricing-unsaved.js";
import type { BillingFields, ReviewFields, SetupWords } from "./setup-unsaved.js";
import { isShiftUnsaved, type LeaveWords, type ShiftWords, type StaffWords } from "./rota/rota-unsaved.js";
import { isVenueUnsaved, type VenueWords } from "./venue-settings-form.js";
import { isTermsUnsaved, type TermsWords } from "./contract-terms/contract-terms-form.js";
import type { HoldRuleWords } from "./hold-rule/hold-rule-format.js";
import type { NumbersToldWords } from "./numbers-told/numbers-told-format.js";
import { isBillingUnsaved, type BillingWords } from "./billing-details/billing-details-form.js";
import { isPlanUnsaved, type PlanWords } from "./payment-plan/payment-plan-form.js";

// ---------------------------------------------------------------------------
// Words a person has typed in a desk's form stay theirs until they are saved
// or let go by a press. A menu that closes, a row opened beside it, a read
// that answers late: each takes a form off the screen, and none of them may
// take what was typed in it. So a form keeps its words here, under the person,
// the form and the record they are about, and finds them again when it is
// next shown. They live as long as the page does. The browser asks before a
// reload while any are not yet saved, and Sign Out asks too, naming them
// (proposals/sign-out-words.tsx). An account signed in after another never
// reads theirs.
//
// The Proposals desk keeps its own (proposals/proposal-memory.ts): its words
// have copies, versions and replies that no other form has.
// ---------------------------------------------------------------------------

/** What each form keeps. */
export interface DeskWords {
  /** The drafted email for a hold that is now 1st option, as it was changed. */
  readonly email: {
    /** The draft it was written from, so the words can be shown with whom
     *  they are to and about what, though the draft cannot be read again. */
    readonly from: PromotionDraft;
    readonly body: string;
    /** These very words were handed to the person's own email, or copied. */
    readonly taken: boolean;
  };
  /** Changes to a shift on the rota, or a new one, by the shift's id or newShiftRecord(). */
  readonly shift: ShiftWords;
  /** Changes to somebody's staff record, by its id, or "new". */
  readonly staff: StaffWords;
  /** Leave being recorded for somebody, by their record's id. */
  readonly leave: LeaveWords;
  /** The note for a decision on an enquiry, by noteRecord(). */
  readonly decision: DecisionNote;
  /** A phone call being written down, by the key it is sent with. */
  readonly call: CallWords;
  /** A reply to an enquiry that has not gone yet, by the enquiry's id. */
  readonly reply: ReplyWords;
  /** A call or a note being written down from any page, by the venue it is for. */
  readonly note: NoteWords;
  /** A note being taken back, by its id: until an answer says what became of it, its words may be on no record. */
  readonly back: NoteGoingBack;
  /** A rate being added or changed, by rateRecord(). */
  readonly rate: RateWords;
  /** The person's changes to rates whose answers never came, by the venue's id, until its price list settles them. They
   *  are no words: the page is left, and Sign Out pressed, without a question about them. */
  readonly presses: readonly LostPress[];
  /** A venue being added to the competitor set or changed, by competitorRecord(). */
  readonly competitor: CompetitorWords;
  /** A figure being recorded for a competitor, by captureRecord(). */
  readonly figure: CaptureWords;
  /** The reason for a decision on a stock reservation, by reservationRecord(). */
  readonly reservation: ReservationWords;
  /** An internal request about stock being made, by requestRecord(). */
  readonly request: RequestWords;
  /** Changes to a client's setup review, by the review's id. */
  readonly review: SetupWords<ReviewFields>;
  /** Changes to a client's billing record, by the record's id. */
  readonly billing: SetupWords<BillingFields>;
  /** A caption for a photo on a reference loadout, by the photo's id. */
  readonly caption: CaptionWords;
  /** The venue's own details as their form stands, by the venue's id. */
  readonly venue: VenueWords;
  /** The venue's own terms for agreements as their form stands, by the venue's id. */
  readonly terms: TermsWords;
  /** Who the venue is on paper, and its VAT, as their form stands, by the venue's id. */
  readonly onPaper: BillingWords;
  /** When the venue's clients usually pay as its form stands, by the venue's id. */
  readonly plan: PlanWords;
  /** Where the venue's clients pay, by the venue's id: the name on the account where it was typed over, whether a number was,
   *  and the revision they were begun from. The numbers themselves are never kept, here or on the device. */
  readonly payTo: { readonly accountName: string | null; readonly numbers: boolean; readonly begun: number; readonly sending: boolean };
  /** Whom an accepted proposal's invoices are made out to as its form stands, by the proposal's id. */
  readonly billTo: BillToWords<ProposalBillTo>;
  /** The venue's rule for a new hold as it is being written, by the venue's id. */
  readonly holds: HoldRuleWords;
  /** The departments that are told the guest numbers, as they are being named, by the venue's id. */
  readonly told: NumbersToldWords;
  /** What to charge for the things on a night, by nightReviewRecord(). */
  readonly night: NightReviewWords;
  /** A decision on a tight gangway and its note, by gangwayNoteRecord(). */
  readonly gangway: { readonly decision: GangwayDecision; readonly note: string };
}
export type DeskForm = keyof DeskWords;

interface FormKept<Words> {
  readonly words: Map<string, Words>;
  /** Whether the words kept here would be lost with the page. */
  readonly isUnsaved: (at: string) => boolean;
  /** What they are, for the question at Sign Out. */
  readonly named: (count: number) => string;
}

function kept<Words>(unsaved: (words: Words) => boolean, named: (count: number) => string): FormKept<Words> {
  const words = new Map<string, Words>();
  return {
    words,
    isUnsaved: (at) => {
      const held = words.get(at);
      return held !== undefined && unsaved(held);
    },
    named,
  };
}

function counted(one: string, many: string): (count: number) => string {
  return (count) => count === 1 ? one : `${String(count)} ${many}`;
}

const FORMS: { readonly [Form in DeskForm]: FormKept<DeskWords[Form]> } = {
  email: kept((email) => !email.taken, counted("an email to a client", "emails to clients")),
  shift: kept(isShiftUnsaved, counted("a shift on the rota", "shifts on the rota")),
  staff: kept(({ changes }) => changes.length > 0, counted("a staff record", "staff records")),
  leave: kept(() => true, counted("leave for someone on the rota", "people's leave")),
  decision: kept((note) => !note.setAside, counted("a note on an enquiry", "notes on enquiries")),
  call: kept(isCallWritten, counted("a phone call", "phone calls")),
  reply: kept(isReplyUnsent, counted("a reply to an enquiry", "replies to enquiries")),
  note: kept(isNoteWritten, counted("a note you were writing down", "notes you were writing down")),
  back: kept(() => true, counted("a note you were taking back", "notes you were taking back")),
  rate: kept(() => true, counted("a rate on the price list", "rates on the price list")),
  presses: kept(() => false, counted("a save without an answer", "saves without an answer")),
  competitor: kept(() => true, counted("a venue in the competitor set", "venues in the competitor set")),
  figure: kept(() => true, counted("a competitor's figure", "competitors' figures")),
  reservation: kept(({ reason }) => reason.trim() !== "", counted("a reason for a stock decision", "reasons for stock decisions")),
  request: kept(() => true, counted("an internal stock request", "internal stock requests")),
  review: kept(({ changes }) => changes.length > 0, counted("a client's setup review", "clients' setup reviews")),
  billing: kept(({ changes }) => changes.length > 0, counted("a client's billing record", "clients' billing records")),
  caption: kept(() => true, counted("a photo's caption", "photos' captions")),
  venue: kept(isVenueUnsaved, counted("the venue's details", "venues' details")),
  terms: kept(isTermsUnsaved, counted("the venue's terms for agreements", "venues' terms for agreements")),
  onPaper: kept(isBillingUnsaved, counted("the venue's billing details", "venues' billing details")),
  plan: kept(isPlanUnsaved, counted("the venue's usual payments", "venues' usual payments")),
  payTo: kept(() => true, counted("the venue's bank details", "venues' bank details")),
  billTo: kept<BillToWords<ProposalBillTo>>(isBillToUnsaved, counted("whom to make a client's invoices out to", "clients with whom to make their invoices out to")),
  holds: kept(() => true, counted("the venue's rule for holds", "venues' rules for holds")),
  told: kept(() => true, counted("the list of who is told the guest numbers", "lists of who is told the guest numbers")),
  night: kept(isNightReviewUnsaved, counted("what to charge for a night", "nights with what to charge for them")),
  gangway: kept(({ note }) => note.trim() !== "", counted("a note on a tight gangway", "notes on tight gangways")),
};
const EVERY_FORM: readonly DeskForm[] = ["email", "shift", "staff", "leave", "decision", "call", "reply", "note", "back", "rate", "presses", "competitor", "figure", "reservation", "request", "review", "billing", "caption", "venue", "terms", "onPaper", "plan", "payTo", "billTo", "holds", "told", "night", "gangway"];

const listeners = new Set<() => void>();

function key(person: string, record: string): string {
  return `${person}\u0000${record}`;
}

/** How many records of a form hold this person's unsaved words; everyone's when no person is named. */
function unsavedIn(form: DeskForm, person?: string): number {
  const { words, isUnsaved } = FORMS[form];
  const prefix = person === undefined ? "" : key(person, "");
  return [...words.keys()].filter((at) => at.startsWith(prefix) && isUnsaved(at)).length;
}

let guarding = false;
/** Counts every change, so that a list of kept words is made again only then. */
let version = 0;
function protect(event: BeforeUnloadEvent): void {
  holdPage(event);
}
function changed(): void {
  version += 1;
  const unsaved = EVERY_FORM.some((form) => unsavedIn(form) > 0);
  if (unsaved !== guarding) {
    guarding = unsaved;
    if (unsaved) window.addEventListener("beforeunload", protect);
    else window.removeEventListener("beforeunload", protect);
  }
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function recallWords<Form extends DeskForm>(person: string, form: Form, record: string): DeskWords[Form] | null {
  return FORMS[form].words.get(key(person, record)) ?? null;
}

/** Keeps the words, or forgets them when given null: saved, or let go. */
export function keepWords<Form extends DeskForm>(person: string, form: Form, record: string, words: DeskWords[Form] | null): void {
  const { words: held } = FORMS[form];
  if (words === null) {
    if (!held.delete(key(person, record))) return;
  } else held.set(key(person, record), words);
  changed();
}

/** Changes words that are still kept; words let go meanwhile stay gone. */
export function amendWords<Form extends DeskForm>(person: string, form: Form, record: string, amend: (words: DeskWords[Form]) => DeskWords[Form]): void {
  const words = recallWords(person, form, record);
  if (words !== null) keepWords(person, form, record, amend(words));
}

/** Whether this record holds words of the person's that would be lost with the page. */
export function hasUnsavedWords(person: string, form: DeskForm, record: string): boolean {
  return FORMS[form].isUnsaved(key(person, record));
}

/** The person's unsaved words, each kind named with how many there are. */
export function unsavedWordsNamed(person: string): readonly string[] {
  return EVERY_FORM.flatMap((form) => {
    const count = unsavedIn(form, person);
    return count === 0 ? [] : [FORMS[form].named(count)];
  });
}

/** Forgets the person's words, as they sign out having chosen to leave them. */
export function forgetDeskWords(person: string): void {
  const prefix = key(person, "");
  for (const form of EVERY_FORM) {
    const { words } = FORMS[form];
    for (const at of [...words.keys()]) if (at.startsWith(prefix)) words.delete(at);
  }
  changed();
}

/** Forgets everything; for tests, which share one page. */
export function forgetAllDeskWords(): void {
  for (const form of EVERY_FORM) FORMS[form].words.clear();
  changed();
}

/** A form's words for one record, for the person signed in, and how to keep
 *  them: null while nothing is written that differs from what is on record. */
export function useDeskWords<Form extends DeskForm>(form: Form, record: string): readonly [
  DeskWords[Form] | null, (words: DeskWords[Form] | null) => void,
] {
  const person = useAuthStore((store) => store.user?.id ?? "");
  const words = useSyncExternalStore(subscribe, () => recallWords(person, form, record));
  const keep = useCallback((next: DeskWords[Form] | null): void => { keepWords(person, form, record, next); }, [person, form, record]);
  return [words, keep];
}

/** Whether the person signed in has words here that are not kept yet: for a
 *  page that only says so, and is not drawn again with every letter. */
export function useHasUnsavedWords(form: DeskForm, record: string): boolean {
  const person = useAuthStore((store) => store.user?.id ?? "");
  return useSyncExternalStore(subscribe, () => hasUnsavedWords(person, form, record));
}

export interface KeptRecord<Form extends DeskForm> {
  readonly record: string;
  readonly words: DeskWords[Form];
}

/** The records of a form that hold words of the person's which would be lost with the page. */
export function unsavedRecords<Form extends DeskForm>(person: string, form: Form): readonly KeptRecord<Form>[] {
  const prefix = key(person, "");
  return [...FORMS[form].words].filter(([at]) => at.startsWith(prefix) && FORMS[form].isUnsaved(at))
    .map(([at, words]) => ({ record: at.slice(prefix.length), words }));
}

/** Every record that the person signed in has a form of this kind open for, also one with nothing written in it yet. */
export function useKeptRecords(form: DeskForm): ReadonlySet<string> {
  const person = useAuthStore((store) => store.user?.id ?? "");
  const at = useSyncExternalStore(subscribe, () => version);
  return useMemo(() => {
    const prefix = key(person, "");
    return new Set([...FORMS[form].words.keys()].filter((kept) => kept.startsWith(prefix)).map((kept) => kept.slice(prefix.length)));
  }, [person, form, at]);
}

/** The records with words that would be lost with the page, for the person signed in, kept up to date. */
export function useUnsavedRecords<Form extends DeskForm>(form: Form): readonly KeptRecord<Form>[] {
  const person = useAuthStore((store) => store.user?.id ?? "");
  const at = useSyncExternalStore(subscribe, () => version);
  return useMemo(() => unsavedRecords(person, form), [person, form, at]);
}
