import { useRef, useState, type ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import type { Night } from "@omnitwin/types";
import { SavedOrYours } from "../../../components/dashboard/SavedOrYours.js";
import { WaitingWorkLines, type WaitingAction, type WaitingLine } from "../../../components/shared/WaitingWorkLines.js";
import { authRouteWithReturnTo } from "../../../lib/auth-return.js";
import { ANOTHER_VENUES_WORK, askToRemove, isOldEnoughToRemove, keptBy, NOT_REMOVED, REMOVED, REMOVE_IT, theirWords } from "../../../lib/kept-work.js";
import { thingWords, type NightAccountInput } from "../../../lib/night-account.js";
import { bundleWords, nightName, type NightBundle, type NightOnDevice, type NightRow, type ThingRow } from "../../../lib/night-kept.js";
import { nightKey, type NightOutbox, type NightOutboxState, type NightPressed } from "../../../lib/night-outbox.js";
import { HOLD_WORDS, readRefusal, type NightRemedy } from "../../../lib/night-words.js";
import { formatWallTime } from "../../diary/lib/board-time.js";
import { GOES_WITHOUT, heldByPhotograph } from "./night-work.js";

// ---------------------------------------------------------------------------
// What this device holds beside the night's own account: what the venue did
// not take, with the ways on that are open to each; what a colleague pressed
// here; and what waits for other nights. Nothing of it is sent under another
// name, and nothing leaves the device without a press.
//
// A refusal can come while somebody is typing. Its lines appear above, and
// the keyboard stays where it is: the choice between two versions opens only
// when it is asked for.
// ---------------------------------------------------------------------------

/** A night as it was read since a refusal: what the person chooses between is then what the venue has now. */
export interface NightReadSince {
  readonly night: Night | null;
  readonly asOfMs: number | null;
}

/** What a refused press said, in its own sentence. */
function pressWords(row: NightRow, input: NightAccountInput): string {
  const at = (iso: string): string => formatWallTime(Date.parse(iso), input.timeZone);
  switch (row.kind) {
    case "thing": return thingWords({ ...row.thing, id: row.itemId, photos: row.photos.length, writtenAt: row.at }, input);
    case "remove": return `Take away ${theirWords(row.words)}`;
    case "guest": return row.leftAt === null ? "When the last guest left, taken back" : `The last guest left at ${at(row.leftAt)}`;
    case "close": return `The night closed at ${at(row.at)}`;
    case "reopen": return `The night opened again at ${at(row.at)}`;
  }
}

/** Read beside what stands on the night, a refused press must not read as what stands: it says whose word it is. */
function saidWords(row: NightRow, words: string): string {
  return row.kind === "thing" ? words : `You pressed: ${words}`;
}

function closed(words: string): string {
  return /[.!?…]["'”’)]*$/u.test(words) ? words : `${words}.`;
}

function copied(words: string): Promise<string> {
  // Typed as always there, but a page without a secure address has none.
  const clipboard = (navigator as { readonly clipboard?: Clipboard }).clipboard;
  const failed = `Could not copy. It reads: ${words}`;
  if (clipboard === undefined) return Promise.resolve(failed);
  return clipboard.writeText(words).then(() => "Copied.", () => failed);
}

/** What a press came to, for the line's own place: nothing where it went. */
const why = (done: NightPressed): string | null => (done.ok ? null : done.words);

export interface NightRefusedProps {
  readonly here: NightOnDevice;
  readonly outbox: NightOutbox;
  readonly venueId: string;
  /** The night on screen. */
  readonly day: string;
  readonly office: boolean;
  /** The account's input for that night, and each night as last read. */
  readonly inputOf: (day: string) => NightAccountInput;
  readonly readOf: (day: string) => NightReadSince;
  /** Opens a refused thing in the form, to be corrected. */
  readonly onCorrect: (row: ThingRow) => void;
  /** Opens the last guest's time on what was refused, to be corrected. */
  readonly onCorrectGuest: (leftAt: string | null) => void;
}

export function NightRefused({ here, outbox, venueId, day, office, inputOf, readOf, onCorrect, onCorrectGuest }: NightRefusedProps): ReactElement {
  const [choosing, setChoosing] = useState<string | null>(null);
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  /** The night as it stood after the refusal, or null: a choice needs what the venue has now. */
  const since = (row: NightRow): Night | null => {
    const { night, asOfMs } = readOf(row.day);
    return asOfMs !== null && row.refused !== null && asOfMs >= Date.parse(row.refused.at) ? night : null;
  };

  const actionOf = (row: NightRow, remedy: NightRemedy, night: Night | null, words: string): WaitingAction | null => {
    const ref = { venueId, day: row.day };
    switch (remedy) {
      case "choose": return night === null ? null : { label: "Read both", onPress: () => { setFailed(""); setChoosing(row.id); return Promise.resolve(null); } };
      case "again": return { label: "Send it again", onPress: () => outbox.again(row.id).then(why) };
      case "correct":
        if (row.kind === "thing") return { label: "Correct it", onPress: () => { onCorrect(row); return Promise.resolve(null); } };
        return row.kind === "guest" && row.day === day ? { label: "Correct it", onPress: () => { onCorrectGuest(row.leftAt); return Promise.resolve(null); } } : null;
      case "as-new": return { label: "Write it as a new one", onPress: () => outbox.asNew(row.id).then(why) };
      case "without-photographs": return { label: "Send it without photographs", onPress: () => outbox.withoutPhotographs(row.id).then(why) };
      case "close": return { label: "Close the night now", onPress: () => outbox.close(ref).then(why) };
      case "copy": return { label: "Copy its words", onPress: () => copied(words) };
    }
  };

  const lines = here.refused.map((row): WaitingLine => {
    const night = since(row);
    const told = readRefusal(row, night, office);
    const words = closed(pressWords(row, inputOf(row.day)));
    const reading = told.remedies.includes("choose") && night === null ? " You can read both once the night has been read again." : "";
    return {
      key: row.id,
      words: `${row.day === day ? "" : `For ${nightName(row.day)}. `}${saidWords(row, words)} ${told.words}${reading}`,
      item: words,
      name: `Not taken by the venue: ${words}`,
      actions: [
        ...told.remedies.flatMap((remedy) => actionOf(row, remedy, night, words) ?? []),
        // A taking away that was refused holds nothing to lose, and "Remove it" would read as the thing itself.
        row.kind === "remove" ? {
          label: "Leave it",
          onPress: () => outbox.remove(row.id).then((done) => (done.ok ? "Nothing was changed." : done.words)),
        } : {
          label: REMOVE_IT,
          ask: "Remove this from the device? The venue does not have it like this, and it cannot be brought back.",
          onPress: () => outbox.remove(row.id).then((done) => (done.ok ? REMOVED : done.words)),
        },
      ],
    };
  });

  const chosen = here.refused.find((row) => row.id === choosing);
  const stands = chosen === undefined ? null : since(chosen);
  const choice = chosen === undefined || stands === null ? null : versions(chosen, stands, inputOf(chosen.day));
  const choose = (row: NightRow, night: Night, which: "saved" | "yours"): void => {
    if (busy) return;
    setBusy(true);
    setFailed("");
    const item = "itemId" in row ? night.items.find(({ id }) => id === row.itemId) : undefined;
    const work = which === "saved" ? outbox.remove(row.id)
      : outbox.again(row.id, row.kind === "guest" ? { was: night.lastGuest?.leftAt ?? null } : item === undefined ? {} : { revision: item.revision });
    void work.then((done) => {
      setBusy(false);
      if (!done.ok) {
        setFailed(done.words);
        return;
      }
      setChoosing(null);
      listRef.current?.focus({ preventScroll: true });
    });
  };

  return (
    <div ref={listRef} className="night-device" tabIndex={-1}>
      <WaitingWorkLines lines={lines} lineClassName="night-kept" buttonClassName="night-kept-button" />
      {chosen !== undefined && stands !== null && choice !== null && (
        <SavedOrYours
          words="Choose which it is to be."
          fields={[{ field: "press", label: choice.label, saved: choice.saved, yours: choice.yours }]}
          disabled={busy}
          onChoose={(_field, which) => { choose(chosen, stands, which); }}
        />
      )}
      <p className="night-problem" role="status">{failed}</p>
    </div>
  );
}

/** The two versions of one press: the venue's as it stands now, and theirs. */
function versions(row: NightRow, night: Night, input: NightAccountInput): { readonly label: string; readonly saved: string; readonly yours: string } | null {
  if (row.kind === "guest") {
    const at = (iso: string | null): string => (iso === null ? "Not recorded" : formatWallTime(Date.parse(iso), input.timeZone));
    const saved = night.lastGuest === null ? at(null) : `${at(night.lastGuest.leftAt)}, by ${night.lastGuest.saidByName}`;
    return { label: "When the last guest left", saved, yours: at(row.leftAt) };
  }
  if (!("itemId" in row)) return null;
  const item = night.items.find(({ id }) => id === row.itemId);
  if (item === undefined) return null;
  const saved = thingWords({ ...item, photos: item.photos.length }, input);
  return { label: "This one", saved, yours: row.kind === "remove" ? "Taken away" : closed(pressWords(row, input)) };
}

/** What is not this person's, or not this night's: said, and taken off only once it is a day old. */
export function NightOthersWork({ here, outbox, holds, nowMs, timeZone }: {
  readonly here: NightOnDevice;
  readonly outbox: NightOutbox;
  /** Why the presses of each night wait. */
  readonly holds: NightOutboxState["holds"];
  readonly nowMs: number;
  readonly timeZone: string;
}): ReactElement {
  const navigate = useNavigate();
  const removal = (bundle: NightBundle): readonly WaitingAction[] => {
    const rows = [...bundle.waiting, ...bundle.refused];
    if (bundle.mine || !rows.every((row) => isOldEnoughToRemove(row.at, nowMs))) return [];
    return [{
      label: REMOVE_IT,
      ask: askToRemove(bundle.by, `work for ${nightName(bundle.day)}`),
      onPress: async () => {
        for (const row of rows) {
          const done = await outbox.remove(row.id);
          if (!done.ok) return NOT_REMOVED;
        }
        return REMOVED;
      },
    }];
  };
  /** What holds this person's own up on another night, and the way on that the open night has for the same. */
  const heldUp = ({ mine, waiting }: NightBundle): { readonly words?: string; readonly actions: readonly WaitingAction[] } => {
    const [first] = waiting;
    const hold = mine && first !== undefined ? holds.get(nightKey(first)) : undefined;
    if (hold === undefined || hold === "no-answer") return { actions: [] };
    const thing = hold === "photograph" ? heldByPhotograph(waiting) : undefined;
    if (thing !== undefined) return {
      words: `${HOLD_WORDS.photograph} The photograph is with ${theirWords(thing.thing.words)}`,
      actions: [{ label: "Send it without photographs", onPress: () => outbox.withoutPhotographs(thing.id).then((done) => why(done) ?? GOES_WITHOUT) }],
    };
    return {
      words: HOLD_WORDS[hold],
      actions: hold !== "signed-out" ? [] : [{
        label: "Sign in again",
        onPress: () => { void navigate(authRouteWithReturnTo("/login", `${window.location.pathname}${window.location.search}`)); return Promise.resolve(null); },
      }],
    };
  };
  const lines = [...here.theirs, ...here.otherNights].flatMap((bundle): readonly WaitingLine[] => {
    const held = heldUp(bundle);
    const words = bundleWords(bundle, nowMs, timeZone, held.words);
    return words === "" ? [] : [{ key: bundle.key, words, item: `what ${bundle.mine ? "you" : keptBy(bundle.by)} pressed for ${nightName(bundle.day)}`, actions: [...held.actions, ...removal(bundle)] }];
  });
  return (
    <div className="night-others">
      <WaitingWorkLines lines={lines} lineClassName="night-kept" buttonClassName="night-kept-button" />
      {here.elsewhere > 0 && <p className="night-note">{ANOTHER_VENUES_WORK}</p>}
    </div>
  );
}
