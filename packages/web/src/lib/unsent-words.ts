import { useCallback, useSyncExternalStore } from "react";
import { useAuthStore } from "../stores/auth-store.js";
import { holdPage } from "./page-leave.js";

// ---------------------------------------------------------------------------
// Words a person has typed and not yet sent, filed under whose they are and
// where they were typed: one slot's conversations, one event's request. They
// live as long as the page does, not as long as the box, so a slot opened again,
// the page's data read again or a send that answers late finds them where they
// were; and a person signed in after another never reads or sends theirs. A
// reload would take them, so the browser asks first while the person signed in
// has any here; and so does Sign Out, on the staff pages and on the client's,
// which names them (components/dashboard/proposals/sign-out-words.tsx).
// ---------------------------------------------------------------------------

export interface UnsentWords<T> {
  readonly recall: (person: string, place: string) => T | null;
  /** Changes what is kept there, or forgets it when given null, whether or
   *  not its box is still on the page. */
  readonly change: (person: string, place: string, next: (current: T | null) => T | null) => void;
}

interface Shelf {
  /** How many places hold words of this person's, or of anyone's when null. */
  readonly count: (person: string | null) => number;
  /** What they are, for the question at Sign Out: "a message about a slot". */
  readonly named: (count: number) => string;
  /** Forgets this person's, or everyone's when null. */
  readonly clear: (person: string | null) => void;
  /** Whether the browser asks about them with nobody signed in too. */
  readonly signedOutToo: boolean;
}

const shelves: Shelf[] = [];
const listeners = new Set<() => void>();

// Nobody is signed in while their access is checked, or could not be: the words
// kept here are then still the words of whoever was, and holdPage asks for them.
function askBeforeLeaving(event: BeforeUnloadEvent): void {
  const person = useAuthStore.getState().user?.id ?? null;
  const holding = shelves.filter((shelf) => shelf.count(person) > 0);
  if (holding.length > 0) holdPage(event, holding.some((shelf) => shelf.signedOutToo));
}

function changed(): void {
  if (shelves.some((shelf) => shelf.count(null) > 0)) window.addEventListener("beforeunload", askBeforeLeaving);
  else window.removeEventListener("beforeunload", askBeforeLeaving);
  for (const listener of [...listeners]) listener();
}

/** A place to keep one kind of unsent words. `written` says how much of what is
 *  kept a reload would lose (none, one message or several), and `named` what
 *  that many are called. `signedOutToo`: the page says that they wait here once
 *  their person's sign-in has ended, and the browser asks about them then too. */
export function unsentWords<T>(written: (kept: T) => number, named: (count: number) => string, { signedOutToo = false } = {}): UnsentWords<T> {
  const kept = new Map<string, T>();
  const at = (person: string, place: string): string => `${person}\u0000${place}`;
  const theirs = (person: string | null): readonly (readonly [string, T])[] =>
    [...kept].filter(([key]) => person === null || key.startsWith(at(person, "")));
  shelves.push({
    count: (person) => theirs(person).reduce((sum, [, words]) => sum + written(words), 0),
    named,
    signedOutToo,
    clear: (person) => { for (const [key] of theirs(person)) kept.delete(key); },
  });
  return {
    recall: (person, place) => kept.get(at(person, place)) ?? null,
    change: (person, place, next) => {
      const key = at(person, place);
      const words = next(kept.get(key) ?? null);
      if (words === null) kept.delete(key);
      else kept.set(key, words);
      changed();
    },
  };
}

/** Calls back each time anything kept here changes, until the function it gives is called. */
export function onUnsentWordsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** What this person has not yet sent here, and again each time it changes. */
export function useUnsentWords<T>(words: UnsentWords<T>, person: string, place: string): T | null {
  return useSyncExternalStore(onUnsentWordsChange, useCallback(() => words.recall(person, place), [words, person, place]));
}

/** What this person has written and not sent, each kind named with how many there are. */
export function unsentWordsNamed(person: string): readonly string[] {
  return shelves.flatMap((shelf) => {
    const count = shelf.count(person);
    return count === 0 ? [] : [shelf.named(count)];
  });
}

/** Forgets the person's words, as they sign out having chosen to leave them;
 *  or everyone's, for tests, which share one page. */
export function forgetUnsentWords(person: string | null = null): void {
  for (const shelf of shelves) shelf.clear(person);
  changed();
}
