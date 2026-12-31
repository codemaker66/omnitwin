import { NIGHT_ITEM_PHOTOS_MAX, NIGHT_ITEM_QUANTITY_MAX, nightItemTakesPhotos, type Night, type NightItem, type NightItemKind, type NightRoom } from "@omnitwin/types";
import { newOperationId } from "../../../lib/operation-id.js";
import { unsentWords } from "../../../lib/unsent-words.js";
import type { NightPhotoKept, NightThing, ThingRow } from "../../../lib/night-kept.js";
import { newNightPhoto, venuePhotos } from "../../../lib/night-outbox.js";
import type { NightPhotoMade } from "../../../lib/night-photo.js";

// ---------------------------------------------------------------------------
// night-drafts: what is typed about a night and not added to it yet
//
// Kept for the person and the night, past the panel: opened again, or on the
// board's next day, a form is as it was left. There is one for each of the
// three presses, one for each thing that is being changed and one for the
// last guest's time, so no press ever moves somebody's words. One form is open
// at a time.
//
// A photograph that is still being made small belongs to its form in the same
// way: put away or not, the form is not sent before it is with it.
// ---------------------------------------------------------------------------

/** The three presses' own forms by their kind; a thing's or a refused press's by its id. */
export type DraftKey = NightItemKind | `item:${string}` | `row:${string}`;

export interface ThingDraft {
  readonly kind: NightItemKind;
  /** Made when the form opened: pressed twice, it is one thing. */
  readonly itemId: string;
  /** The venue's version it was opened on. */
  readonly from: number | null;
  readonly words: string;
  /** As typed: empty where no number was given. */
  readonly quantity: string;
  readonly bookingId: string | null;
  readonly spaceId: string | null;
  readonly photos: readonly NightPhotoKept[];
  /** How many more are being made small for it now. */
  readonly making: number;
  /** Why not all that were last chosen for it could be taken; empty where they could. */
  readonly notTaken: string;
  /** How many could not be taken since it was opened. The words can say the same of two: this never does. */
  readonly leftOut: number;
  /** Of how many of those a press said that it did not go without them. */
  readonly toldOf: number;
  /** It has been pressed, and goes as it stands: nothing is typed into it until it has gone, or could not. */
  readonly going: boolean;
  /** What the form held when it opened: only what differs from it was typed. */
  readonly opened: string;
  /** The refused press it corrects, by its id. */
  readonly corrects: string | null;
}

export interface NightDrafts {
  readonly open: DraftKey | null;
  readonly things: ReadonlyMap<DraftKey, ThingDraft>;
  /** The last guest's time as typed, or null where the field has only what the page offered. */
  readonly guest: GuestDraft | null;
}

export interface GuestDraft {
  readonly typed: string;
  /** What the page showed when it was opened: a colleague's answer since is then never replaced unread. */
  readonly shown: string | null;
}

export const NO_DRAFTS: NightDrafts = { open: null, things: new Map(), guest: null };

function held(draft: Pick<ThingDraft, "words" | "quantity" | "bookingId" | "photos">): string {
  return JSON.stringify([draft.words.trim(), draft.quantity, draft.bookingId, draft.photos.map((photo) => photo.id)]);
}

/** Whether a form says something else than when it was opened. */
export function isChanged(draft: ThingDraft): boolean {
  return held(draft) !== draft.opened;
}

/** Whether a form holds something that would be lost. A booking alone, chosen on a new one, is not a thing yet. */
export function isTyped(draft: ThingDraft): boolean {
  // Somebody took a photograph for it: it does not go unsaid, whatever became of it.
  if (draft.making > 0 || draft.notTaken !== "") return true;
  if (draft.from === null && draft.corrects === null && draft.words.trim() === "" && draft.quantity === "" && draft.photos.length === 0) return false;
  return isChanged(draft);
}

/** Photographs were chosen for a form: `count` are being made small now, and `left` more than one thing can have. */
export function withChosen(draft: ThingDraft, count: number, left: number): ThingDraft {
  return {
    ...draft,
    making: draft.making + count,
    leftOut: draft.leftOut + left,
    notTaken: left === 0 ? "" : `One thing can have ${String(NIGHT_ITEM_PHOTOS_MAX)} photographs at most, so ${String(left)} ${left === 1 ? "was" : "were"} left out.`,
  };
}

/** Said of the next one that could not be taken for the same reason. */
export const ANOTHER_LEFT_OUT = "Another was left out too.";

/** One of them is with it now, or could not be taken. */
export function withMade(draft: ThingDraft, made: NightPhotoMade): ThingDraft {
  const making = Math.max(0, draft.making - 1);
  if (!made.ok) {
    const words = draft.notTaken.includes(made.words) ? ANOTHER_LEFT_OUT : made.words;
    return { ...draft, making, leftOut: draft.leftOut + 1, notTaken: `${draft.notTaken} ${words}`.trim() };
  }
  return { ...draft, making, photos: draft.photos.length >= NIGHT_ITEM_PHOTOS_MAX ? draft.photos : [...draft.photos, newNightPhoto(made.photo)] };
}

/** What is typed in a form that has set out is with the night: only what is typed after that is not. */
export function sentAs(sent: ThingDraft, now: ThingDraft): ThingDraft | null {
  return now === sent ? null : { ...now, opened: held(sent) };
}

/** The forms with something in them, in the order they were opened. */
export function typedDrafts(drafts: NightDrafts): readonly (readonly [DraftKey, ThingDraft])[] {
  return [...drafts.things].filter(([, draft]) => isTyped(draft));
}

export const nightDrafts = unsentWords<NightDrafts>(
  (drafts) => typedDrafts(drafts).length + (drafts.guest === null || drafts.guest.typed === "" ? 0 : 1),
  (count) => count === 1 ? "something about the night, not added to it yet" : `${String(count)} things about the night, not added to it yet`,
);

/** Whoever waits for the photographs of a form: each looks again after every change. */
const waiting = new Set<() => void>();

/** Changes what is kept for that night, and lets it go once nothing is. */
export function changeDrafts(person: string, place: string, next: (drafts: NightDrafts) => NightDrafts): void {
  nightDrafts.change(person, place, (kept) => {
    const now = next(kept ?? NO_DRAFTS);
    return now.open === null && now.things.size === 0 && now.guest === null ? null : now;
  });
  for (const look of [...waiting]) look();
}

/** The form once no photograph is being made for it any more, as it is then; undefined where it has gone. */
export function onceMade(person: string, place: string, key: DraftKey): Promise<ThingDraft | undefined> {
  return new Promise((resolve) => {
    const look = (): void => {
      const draft = nightDrafts.recall(person, place)?.things.get(key);
      if (draft !== undefined && draft.making > 0) return;
      waiting.delete(look);
      resolve(draft);
    };
    waiting.add(look);
    look();
  });
}

function opens(draft: Omit<ThingDraft, "opened" | "making" | "notTaken" | "leftOut" | "toldOf" | "going">): ThingDraft {
  return { ...draft, making: 0, notTaken: "", leftOut: 0, toldOf: 0, going: false, opened: held(draft) };
}

/** The booking a new thing most likely belongs to: of those that have begun, the last to end. A note about the building belongs to none. */
export function likeliestRoom(rooms: readonly NightRoom[], kind: NightItemKind, nowMs: number): NightRoom | null {
  if (kind === "building") return null;
  const begun = rooms.filter((room) => Date.parse(room.startsAt) <= nowMs);
  const [first, ...more] = begun.length > 0 ? begun : rooms;
  return first === undefined ? null : more.reduce((last, room) => (Date.parse(room.endsAt) >= Date.parse(last.endsAt) ? room : last), first);
}

export function newDraft(kind: NightItemKind, night: Night, nowMs: number): ThingDraft {
  const room = likeliestRoom(night.rooms, kind, nowMs);
  return opens({
    kind, itemId: newOperationId(), from: null, words: "", quantity: "", bookingId: room?.bookingId ?? null, spaceId: room?.spaceId ?? null, photos: [], corrects: null,
  });
}

/** The venue's own version of a thing, opened to be changed. */
export function draftOfItem(item: NightItem): ThingDraft {
  const { id, kind, words, quantity, bookingId, spaceId } = item;
  return opens({
    kind, itemId: id, from: item.revision, words, quantity: quantity === null ? "" : String(quantity), bookingId, spaceId, photos: venuePhotos(item.photos), corrects: null,
  });
}

/** A press that is on this device: one that waits, or one the venue refused, to be corrected. */
export function draftOfRow(row: ThingRow): ThingDraft {
  const { kind, words, quantity, bookingId, spaceId } = row.thing;
  return opens({
    kind, itemId: row.itemId, from: null, words, quantity: quantity === null ? "" : String(quantity), bookingId, spaceId, photos: row.photos,
    corrects: row.refused === null ? null : row.id,
  });
}

export type ThingRead = { readonly ok: true; readonly thing: NightThing } | { readonly ok: false; readonly field: "words" | "quantity"; readonly words: string };

const ASKED: Readonly<Record<NightItemKind, string>> = {
  used: "Write what was used first.",
  damage: "Write what was damaged first.",
  building: "Write what the office should know first.",
};

/** What a form says, or what it still wants. */
export function readDraft(draft: ThingDraft): ThingRead {
  const words = draft.words.trim();
  if (words === "") return { ok: false, field: "words", words: ASKED[draft.kind] };
  const typed = draft.quantity.trim();
  const quantity = typed === "" ? null : Number(typed);
  if (quantity !== null && !(Number.isInteger(quantity) && quantity >= 1 && quantity <= NIGHT_ITEM_QUANTITY_MAX)) {
    return { ok: false, field: "quantity", words: `Write a number from 1 to ${String(NIGHT_ITEM_QUANTITY_MAX)}, or leave it empty.` };
  }
  return { ok: true, thing: { kind: draft.kind, words, quantity, bookingId: draft.bookingId, spaceId: draft.spaceId } };
}

/** Whether a thing of that kind can hold photographs, and so asks for them. */
export function takesPhotographs(draft: ThingDraft): boolean {
  return nightItemTakesPhotos(draft.kind);
}
