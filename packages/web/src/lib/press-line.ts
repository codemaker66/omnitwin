import { useSyncExternalStore } from "react";
import { signedInIdentityNow } from "../api/auth-bridge.js";
import { useAuthStore } from "../stores/auth-store.js";
import { holdPage } from "./page-leave.js";

// ---------------------------------------------------------------------------
// Presses that wait for one another.
//
// Somebody rings one department after another, or decides on one gangway after
// another, and presses faster than a slow line answers. The first press is with
// the API; the others wait here, by the person and by what they are about, and
// not on the page that they were made on: they go on once the person is at
// another page, and a page that is opened again knows of them.
//
// A line belongs to whoever made it. The API writes a press down under the
// sign-in that it is sent with, so it is sent only while that is the one this
// page was confirmed for, by the sign-in provider's own word too, which is
// ahead of this page's. Whoever signs out is asked first
// (proposals/sign-out-words.tsx), and the browser asks before the page is
// closed or loaded again. After that, or once somebody else has signed in,
// what still waited is not sent.
// ---------------------------------------------------------------------------

export interface PressInLine {
  /** Sends it and says what came of it. It never fails: a refusal is something to say. */
  readonly send: () => Promise<void>;
}

/** The presses of one person about one record. `Place`: what the page that shows the record does with an answer. */
export interface PressLine<Press extends PressInLine, Place> {
  readonly person: string;
  /** The one that is with the API, and those behind it. */
  readonly waiting: readonly Press[];
  /** The page that is open by the time an answer comes, whichever one the press was made on; null while none is. */
  open: { readonly current: Place } | null;
}

export interface PressLines<Press extends PressInLine, Place> {
  readonly of: (person: string, record: string) => PressLine<Press, Place>;
  readonly join: (person: string, record: string, press: Press) => void;
  /** Those behind the first are not sent: what they were made on stands no more. */
  readonly keepTheFirst: (person: string, record: string) => void;
  /** The presses on their way, kept up to date, in the order they were made. */
  readonly useWaiting: (person: string, record: string) => readonly Press[];
}

interface Kept<Press extends PressInLine, Place> extends PressLine<Press, Place> {
  waiting: readonly Press[];
  /** The sign-in that the line's person was confirmed for when its first press was made; null where nobody has said. */
  identity: string | null;
  sending: boolean;
}

/** One kind of press, for what is done to all of them. */
interface Kind {
  /** What waits of this person's, in words; null while nothing does. */
  readonly named: (person: string) => string | null;
  readonly waits: () => boolean;
  /** Nothing that waits is sent any more. The one with the API may be on record all the same. */
  readonly letGo: (person: string) => void;
  readonly signedIn: (person: string | null) => void;
}
const kinds: Kind[] = [];
const listeners = new Set<() => void>();
const NOTHING: readonly never[] = [];

/** The browser asks before the page is closed over a press. */
const hold = (event: BeforeUnloadEvent): void => { holdPage(event); };
function changed(): void {
  if (kinds.some((kind) => kind.waits())) window.addEventListener("beforeunload", hold);
  else window.removeEventListener("beforeunload", hold);
  for (const listener of [...listeners]) listener();
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Whether a press sent now would be written down as this person's. "not yet": nobody is confirmed for the moment, while their access is checked. */
function theirs({ person, identity }: { readonly person: string; readonly identity: string | null }): "yes" | "no" | "not yet" {
  const { user, accessStatus } = useAuthStore.getState(), now = signedInIdentityNow();
  if (now !== null && identity !== null && now !== identity) return "no";
  if (user === null) return accessStatus === "signed_out" ? "no" : "not yet";
  return user.id === person ? "yes" : "no";
}

/** `named`: what waits, for the question at Sign Out, by how many there are: "who knows the guest numbers (2 departments)". */
export function pressLines<Press extends PressInLine, Place>(named: (count: number) => string): PressLines<Press, Place> {
  const lines = new Map<string, Kept<Press, Place>>();
  const keyOf = (person: string, record: string): string => `${person}\u0000${record}`;
  const of = (person: string, record: string): Kept<Press, Place> => {
    const key = keyOf(person, record);
    const line = lines.get(key) ?? { person, waiting: NOTHING, open: null, identity: null, sending: false };
    lines.set(key, line);
    return line;
  };
  const set = (line: Kept<Press, Place>, waiting: readonly Press[]): void => { line.waiting = waiting; changed(); };

  const goOn = (line: Kept<Press, Place>): void => {
    const first = line.waiting[0];
    if (first === undefined || line.sending) return;
    const whose = theirs(line);
    if (whose === "not yet") return;
    if (whose === "no") { set(line, NOTHING); return; }
    line.sending = true;
    void first.send().finally(() => {
      line.sending = false;
      set(line, line.waiting.filter((one) => one !== first));
      goOn(line);
    });
  };

  kinds.push({
    named: (person) => {
      const count = [...lines.values()].reduce((sum, line) => sum + (line.person === person ? line.waiting.length : 0), 0);
      return count === 0 ? null : named(count);
    },
    waits: () => [...lines.values()].some((line) => line.waiting.length > 0),
    letGo: (person) => { for (const line of lines.values()) if (line.person === person) line.waiting = NOTHING; },
    signedIn: (person) => {
      for (const [key, line] of [...lines]) {
        if (line.person === person) { goOn(line); continue; }
        line.waiting = NOTHING;
        lines.delete(key);
      }
    },
  });

  return {
    of,
    join: (person, record, press) => {
      const line = of(person, record);
      // The provider may not have said yet whose the sign-in is, or may name somebody else already.
      if (line.waiting.length === 0) line.identity = useAuthStore.getState().accessIdentity ?? signedInIdentityNow();
      set(line, [...line.waiting, press]);
      goOn(line);
    },
    keepTheFirst: (person, record) => { const line = of(person, record); set(line, line.waiting.slice(0, 1)); },
    useWaiting: (person, record) => useSyncExternalStore(subscribe, () => lines.get(keyOf(person, record))?.waiting ?? NOTHING),
  };
}

/** What of this person's is still on its way, each kind in words. */
export function pressesOnTheirWay(person: string): readonly string[] {
  return kinds.flatMap((kind) => kind.named(person) ?? []);
}

/** The same, kept up to date: a question about them goes by what is so while it stands. */
export function usePressesOnTheirWay(person: string | null): readonly string[] {
  const named = useSyncExternalStore(subscribe, () => (person === null ? "" : pressesOnTheirWay(person).join("\n")));
  return named === "" ? NOTHING : named.split("\n");
}

/** The person signs out having chosen not to wait: what has not been sent is not. */
export function letPressesGo(person: string): void {
  for (const kind of kinds) kind.letGo(person);
  changed();
}

// Whoever signs out, or is replaced by another person, takes what still waits with them. A moment with nobody confirmed,
// while an access check runs, is not that (auth-store.ts): the line stands still, and goes on once they are.
useAuthStore.subscribe(({ accessStatus, user }) => {
  if (user === null && accessStatus !== "signed_out") return;
  for (const kind of kinds) kind.signedIn(user?.id ?? null);
  changed();
});
