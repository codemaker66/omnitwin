import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { CloseNight, Night, ReviewNight } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { closeNight, getNight, reviewNight } from "../../../api/night-close.js";
import { correctedNowMs } from "../../../lib/clock-offset.js";
import { newOperationId } from "../../../lib/operation-id.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { keepWords, recallWords } from "../desk-words.js";
import { tellDeskOnScreen, useLeftSave } from "../left-save.js";
import { nightReviewRecord, showsLook, type NightReviewWords } from "./night-review-draft.js";
import { NOT_SEEN_CLOSED, notClosedWords, OPENED_AGAIN, notSavedWords, notSeenWords, troubleOf } from "./night-trouble.js";

// ---------------------------------------------------------------------------
// The two presses the office makes on a night: that it has been looked
// through, and the close of one that nobody closed.
//
// One goes at a time, and pressed twice it goes once. An answer that never
// comes says nothing of what became of the press, so the night is read again
// and only what that read shows is said. Both may be sent again unchanged.
//
// Somebody who has left the page meanwhile is told by name what did not go;
// what they typed is kept, and the page they come back to has the night.
// ---------------------------------------------------------------------------

export type NightPress = "look" | "close";

/** A press has ended after the page it was made on had gone. */
export interface NightsEnd {
  readonly day: string;
  readonly night: Night;
}

export interface PressOutcome {
  readonly press: NightPress;
  /** "asking" while the night is read again after an answer that never came. */
  readonly kind: "done" | "failed" | "asking";
  readonly words: string;
  /** The night should be read again before the next press: this did not go for something that is on it now. */
  readonly changed: boolean;
}

export interface NightPresses {
  readonly busy: { readonly day: string; readonly press: NightPress } | null;
  readonly outcomeOf: (day: string) => PressOutcome | null;
  /** `sent` is what is typed for the night, which is let go once it is saved. */
  readonly lookThrough: (day: string, body: ReviewNight, sent: NightReviewWords | null) => void;
  readonly closeIt: (day: string) => void;
  /** What was said of a press on that night is over. */
  readonly forget: (day: string) => void;
}

/** A press that nobody answers for this long has had no answer. */
export const PRESS_TIMEOUT_MS = 30_000;

export interface NightPressesInput {
  readonly venueId: string;
  /** "Saturday 5 June", for what is said once the page has been left. */
  readonly nameOf: (day: string) => string;
  /** The night as a press left it, or as it was read after one. */
  readonly onNight: (day: string, night: Night) => void;
  /** Reads that night again. */
  readonly onChanged: (day: string) => void;
}

/** Waits for an answer for so long, and no longer. */
async function within<T>(ask: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const asking = new AbortController();
  let limit: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    limit = setTimeout(() => { reject(new Error("No answer came.")); asking.abort(); }, PRESS_TIMEOUT_MS);
  });
  try {
    return await Promise.race([ask(asking.signal), late]);
  } finally {
    clearTimeout(limit);
  }
}

const signedIn = (): string => useAuthStore.getState().user?.id ?? "";

export function useNightPresses({ venueId, nameOf, onNight, onChanged }: NightPressesInput): NightPresses {
  const [busy, setBusy] = useState<NightPresses["busy"]>(null);
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, PressOutcome>>(new Map());
  const going = useRef(false);
  const here = useRef(false);
  /** The close as it was first pressed: sent again, it is the same one. */
  const closes = useRef(new Map<string, CloseNight>());
  const latest = useRef({ nameOf, onNight, onChanged });
  useEffect(() => { latest.current = { nameOf, onNight, onChanged }; });
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);

  useLeftSave("nights", venueId, ({ day, night }) => {
    latest.current.onNight(day, night);
    return false;
  });

  const say = useCallback((day: string, outcome: PressOutcome | null): void => {
    setOutcomes((known) => {
      const next = new Map(known);
      if (outcome === null) next.delete(day);
      else next.set(day, outcome);
      return next;
    });
  }, []);

  /** One press from its sending to what is said of it. `shows` tells whether a night has it. */
  const run = useCallback(async (day: string, press: NightPress, send: (signal: AbortSignal) => Promise<Night>, shows: (night: Night) => boolean, went: (person: string) => void): Promise<void> => {
    const person = signedIn();
    const failed = (words: string, away: string, changed = false): void => {
      // It is about this person's work: the next one to sign in here is not told of it.
      if (signedIn() !== person) return;
      if (here.current) say(day, { press, kind: "failed", words, changed });
      else useToastStore.getState().addToast(`${latest.current.nameOf(day)}: ${away}`, "error", { stay: true, person });
    };
    const done = (night: Night): void => {
      const same = signedIn() === person;
      const onScreen = here.current;
      // The night first, and what was typed for it let go only then: between the two its fields would stand empty.
      if (same && onScreen) {
        flushSync(() => {
          latest.current.onNight(day, night);
          say(day, { press, kind: "done", words: "", changed: false });
        });
      }
      went(person);
      if (!same || onScreen) return;
      tellDeskOnScreen("nights", { person, venueId }, { day, night });
      useToastStore.getState().addToast(`${latest.current.nameOf(day)}: ${press === "look" ? "looked through" : "closed"}.`, "success", { person });
    };
    try {
      const answer = await within(send);
      if (press === "look" || shows(answer)) {
        done(answer);
        return;
      }
      // The close had reached the venue before this, and somebody has taken it back since.
      closes.current.delete(day);
      if (here.current) latest.current.onNight(day, answer);
      failed(OPENED_AGAIN, OPENED_AGAIN);
      return;
    } catch (error: unknown) {
      const trouble = troubleOf(error);
      if (trouble !== "no-answer") {
        // Refused, it is not on record: the next press is a new one, at its own time.
        if (press === "close") closes.current.delete(day);
        const refusal = error instanceof ApiError && error.code.startsWith("NIGHT_") ? error.message : null;
        const changed = trouble === "changed" || trouble === "not-closed" || (press === "close" && refusal !== null);
        if (press === "look") failed(notSavedWords(trouble), notSavedWords(trouble, true), changed);
        else failed(notClosedWords(trouble, refusal), notClosedWords(trouble, refusal), changed);
        if (changed && here.current) latest.current.onChanged(day);
        return;
      }
    }
    // Nobody can tell. The night itself may: it is read again, and never with the next person's sign-in.
    const unheard = (away: boolean): string => (press === "look" ? notSavedWords("no-answer", away) : notClosedWords("no-answer", null));
    if (here.current) say(day, { press, kind: "asking", words: unheard(false), changed: false });
    let night: Night | null = null;
    if (signedIn() === person) night = await within((signal) => getNight(venueId, day, signal)).catch(() => null);
    if (night === null) {
      failed(unheard(false), unheard(true));
    } else if (shows(night)) {
      done(night);
    } else {
      if (here.current) latest.current.onNight(day, night);
      if (press === "look") failed(notSeenWords(), notSeenWords(true));
      else failed(NOT_SEEN_CLOSED, NOT_SEEN_CLOSED);
    }
  }, [say, venueId]);

  const start = useCallback((day: string, press: NightPress, work: () => Promise<void>): void => {
    if (going.current) return;
    going.current = true;
    setBusy({ day, press });
    say(day, null);
    void work().finally(() => {
      going.current = false;
      setBusy(null);
    });
  }, [say]);

  const lookThrough = useCallback((day: string, body: ReviewNight, sent: NightReviewWords | null): void => {
    start(day, "look", () => run(day, "look", (signal) => reviewNight(venueId, day, body, signal), (night) => showsLook(night, body), (person) => {
      const record = nightReviewRecord(venueId, day);
      // What has been typed since is not what was saved.
      if (recallWords(person, "night", record) === sent) keepWords(person, "night", record, null);
    }));
  }, [run, start, venueId]);

  const closeIt = useCallback((day: string): void => {
    const body = closes.current.get(day) ?? { key: newOperationId(), closedAt: new Date(correctedNowMs()).toISOString() };
    closes.current.set(day, body);
    start(day, "close", () => run(day, "close", (signal) => closeNight(venueId, day, body, signal), (night) => night.close !== null, () => { closes.current.delete(day); }));
  }, [run, start, venueId]);

  const forget = useCallback((day: string): void => { say(day, null); }, [say]);
  const outcomeOf = useCallback((day: string): PressOutcome | null => outcomes.get(day) ?? null, [outcomes]);
  return useMemo(() => ({ busy, outcomeOf, lookThrough, closeIt, forget }), [busy, outcomeOf, lookThrough, closeIt, forget]);
}
