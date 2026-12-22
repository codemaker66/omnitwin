import { useCallback, useSyncExternalStore } from "react";
import { useAuthStore } from "../stores/auth-store.js";
import { pageLetGo } from "./page-leave.js";

// ---------------------------------------------------------------------------
// Words a person has typed and not yet sent, filed under whose they are and
// where they were typed: one thread of a slot, one event's request. They live
// as long as the page does, not as long as the box, so another thread opened,
// the page's data read again or a send that answers late finds them where they
// were; and a person signed in after another never reads or sends theirs. A
// reload would take them, so the browser asks first while the person signed in
// has any here.
// ---------------------------------------------------------------------------

export interface UnsentWords<T> {
  readonly recall: (person: string, place: string) => T | null;
  /** Changes what is kept there, or forgets it when given null, whether or
   *  not its box is still on the page. */
  readonly change: (person: string, place: string, next: (current: T | null) => T | null) => void;
}

interface Shelf {
  /** Whether it holds words of this person's, or of anyone's when null. */
  readonly holds: (person: string | null) => boolean;
  readonly clear: () => void;
}

const shelves: Shelf[] = [];
const listeners = new Set<() => void>();

function askBeforeLeaving(event: BeforeUnloadEvent): void {
  const person = useAuthStore.getState().user?.id;
  if (pageLetGo() || person === undefined) return;
  if (shelves.some((shelf) => shelf.holds(person))) event.preventDefault();
}

function changed(): void {
  if (shelves.some((shelf) => shelf.holds(null))) window.addEventListener("beforeunload", askBeforeLeaving);
  else window.removeEventListener("beforeunload", askBeforeLeaving);
  for (const listener of [...listeners]) listener();
}

/** A place to keep one kind of unsent words. `isWritten` says whether what is
 *  kept holds anything a reload would lose. */
export function unsentWords<T>(isWritten: (kept: T) => boolean): UnsentWords<T> {
  const kept = new Map<string, T>();
  const at = (person: string, place: string): string => `${person}\u0000${place}`;
  shelves.push({
    holds: (person) => [...kept].some(([key, words]) => (person === null || key.startsWith(at(person, ""))) && isWritten(words)),
    clear: () => { kept.clear(); },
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

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** What this person has not yet sent here, and again each time it changes. */
export function useUnsentWords<T>(words: UnsentWords<T>, person: string, place: string): T | null {
  return useSyncExternalStore(subscribe, useCallback(() => words.recall(person, place), [words, person, place]));
}

/** What is still unsent in a box once `sent` has landed: the words typed after
 *  it, never the sent ones again. "Yes" sent and "Yesterday…" typed over it are
 *  different words, and are kept whole. */
export function wordsStillUnsent(current: string, sent: string): string {
  const words = current.trimStart();
  if (words.trimEnd() === sent) return "";
  const after = words.slice(sent.length);
  return words.startsWith(sent) && /^\s/u.test(after) ? after.trimStart() : current;
}

/** Forgets everything; for tests, which share one page. */
export function forgetUnsentWords(): void {
  for (const shelf of shelves) shelf.clear();
  changed();
}
