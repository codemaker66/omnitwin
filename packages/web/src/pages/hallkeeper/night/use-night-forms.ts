import { useCallback, useRef, useState, type MutableRefObject } from "react";
import { flushSync } from "react-dom";
import { useUnsentWords } from "../../../lib/unsent-words.js";
import {
  changeDrafts, isTyped, nightDrafts, NO_DRAFTS, onceMade, sentAs, typedDrafts, type DraftKey, type GuestDraft, type NightDrafts, type ThingDraft,
} from "./night-drafts.js";

// ---------------------------------------------------------------------------
// The forms of one night's panel: which is open, what each holds, and which of
// them still held something when the night was closed.
// ---------------------------------------------------------------------------

export interface NightForms {
  readonly drafts: NightDrafts;
  /** The form that the press being drawn opened: it takes the keyboard. One that was open already never does. */
  readonly opening: MutableRefObject<DraftKey | null>;
  /** Opens a form, with `fresh` where nothing was typed in it, or puts it away again. */
  readonly toggle: (key: DraftKey, fresh: () => ThingDraft | null) => void;
  readonly amend: (key: DraftKey, next: (draft: ThingDraft) => ThingDraft) => void;
  /** A form as it stands at this moment, whatever has been drawn. */
  readonly now: (key: DraftKey) => ThingDraft | undefined;
  /** The same, once every photograph that is being made for it is with it or could not be taken. */
  readonly made: (key: DraftKey) => Promise<ThingDraft | undefined>;
  /** What was sent is with the night. What was typed after it set out stays. */
  readonly sent: (key: DraftKey, sent: ThingDraft) => void;
  readonly leave: (key: DraftKey) => void;
  readonly guest: (next: (guest: GuestDraft | null) => GuestDraft | null) => void;
  /** What is typed and neither added nor before the person's eyes in the open form. */
  readonly unadded: readonly (readonly [DraftKey, ThingDraft])[];
  /** The night is being closed: whatever is typed now is said until it is added or left out, open or not. */
  readonly closing: () => void;
}

function without(things: NightDrafts["things"], key: DraftKey): NightDrafts["things"] {
  return new Map([...things].filter(([one]) => one !== key));
}

export function useNightForms(person: string, place: string): NightForms {
  const drafts = useUnsentWords(nightDrafts, person, place) ?? NO_DRAFTS;
  const change = useCallback((next: (now: NightDrafts) => NightDrafts): void => { changeDrafts(person, place, next); }, [person, place]);
  const opening = useRef<DraftKey | null>(null);
  const [saidAtClose, setSaidAtClose] = useState<ReadonlySet<DraftKey>>(new Set());
  const settled = (key: DraftKey): void => { setSaidAtClose((known) => new Set([...known].filter((one) => one !== key))); };
  const now = (key: DraftKey): ThingDraft | undefined => nightDrafts.recall(person, place)?.things.get(key);

  return {
    drafts,
    opening,
    now,
    made: (key) => onceMade(person, place, key),
    toggle: (key, fresh) => {
      const opens = drafts.open !== key;
      opening.current = opens ? key : null;
      // Within the press: a phone brings up its keyboard only then.
      flushSync(() => {
        change((current) => {
          // What was open is put away as it is: a photograph still being made small finds it there.
          if (!opens) return { ...current, open: null };
          const known = current.things.get(key);
          const draft = known !== undefined && isTyped(known) ? known : fresh();
          return draft === null ? { ...current, open: null } : { ...current, things: new Map(current.things).set(key, draft), open: key };
        });
      });
      opening.current = null;
    },
    amend: (key, next) => {
      change((current) => {
        const draft = current.things.get(key);
        return draft === undefined ? current : { ...current, things: new Map(current.things).set(key, next(draft)) };
      });
    },
    sent: (key, sent) => {
      change((current) => {
        const draft = current.things.get(key);
        const left = draft === undefined ? null : sentAs(sent, draft);
        return left === null
          ? { ...current, things: without(current.things, key), open: current.open === key ? null : current.open }
          : { ...current, things: new Map(current.things).set(key, left) };
      });
      settled(key);
    },
    leave: (key) => {
      change((current) => ({ ...current, things: without(current.things, key), open: current.open === key ? null : current.open }));
      settled(key);
    },
    guest: (next) => { change((current) => ({ ...current, guest: next(current.guest) })); },
    unadded: typedDrafts(drafts).filter(([key]) => key !== drafts.open || saidAtClose.has(key)),
    closing: () => { setSaidAtClose(new Set(typedDrafts(nightDrafts.recall(person, place) ?? NO_DRAFTS).map(([key]) => key))); },
  };
}
