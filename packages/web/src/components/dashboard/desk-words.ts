import { useCallback, useSyncExternalStore } from "react";
import type { PromotionDraft } from "@omnitwin/types";
import { holdPage } from "../../lib/page-leave.js";
import { useAuthStore } from "../../stores/auth-store.js";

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

const FORMS: { readonly [Form in DeskForm]: FormKept<DeskWords[Form]> } = {
  email: kept((email) => !email.taken, (count) => count === 1 ? "an email to a client" : `${String(count)} emails to clients`),
};
const EVERY_FORM: readonly DeskForm[] = ["email"];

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
function protect(event: BeforeUnloadEvent): void {
  holdPage(event);
}
function changed(): void {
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
