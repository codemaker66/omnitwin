import type { VenueDetail, VenueFormValues } from "../../api/spaces.js";
import { fieldStanding } from "../../lib/saved-or-yours.js";

// ---------------------------------------------------------------------------
// The venue's own form against the venue as it is stored. Pure: the page holds
// one VenueDesk and every answer from the API goes through one of these, so
// nothing typed is taken away by an answer that comes late. It is kept in
// desk-words.ts, so another desk opened meanwhile takes none of it either.
// ---------------------------------------------------------------------------

export type VenueField = keyof VenueFormValues;
export const VENUE_FIELDS = ["name", "address", "brandColour", "logoUrl"] as const satisfies readonly VenueField[];

/** What the four boxes hold, as typed. */
export type VenueForm = Readonly<Record<VenueField, string>>;

export interface VenueDesk {
  /** The venue as it was last known to be stored. */
  readonly venue: VenueDetail;
  readonly form: VenueForm;
  /** Fields typed here and changed there, waiting for the person's choice. */
  readonly asked: readonly VenueField[];
}

const same = (field: VenueField, one: VenueFormValues, other: VenueFormValues): boolean => one[field] === other[field];

function optionalText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/** What a save of the boxes as they stand would store. */
export function typedValues(form: VenueForm): VenueFormValues {
  return {
    name: form.name.trim(),
    address: form.address.trim(),
    brandColour: optionalText(form.brandColour),
    logoUrl: optionalText(form.logoUrl),
  };
}

export function storedValues(venue: VenueFormValues): VenueFormValues {
  return { name: venue.name, address: venue.address, brandColour: venue.brandColour, logoUrl: venue.logoUrl };
}

function boxesOf(venue: VenueFormValues): VenueForm {
  return { name: venue.name, address: venue.address, brandColour: venue.brandColour ?? "", logoUrl: venue.logoUrl ?? "" };
}

/** Only these fields of a set of values. */
export function pickFields(values: VenueFormValues, fields: readonly VenueField[]): Partial<VenueFormValues> {
  const held = new Set<VenueField>(fields);
  return {
    ...(held.has("name") ? { name: values.name } : {}),
    ...(held.has("address") ? { address: values.address } : {}),
    ...(held.has("brandColour") ? { brandColour: values.brandColour } : {}),
    ...(held.has("logoUrl") ? { logoUrl: values.logoUrl } : {}),
  };
}

export function openVenueDesk(venue: VenueDetail): VenueDesk {
  return { venue, form: boxesOf(venue), asked: [] };
}

/** The form as it is kept for the person, with what became of its saves. */
export interface VenueWords {
  readonly desk: VenueDesk;
  /** What is on its way: it cannot be sent again until that has ended. */
  readonly sending: Partial<VenueFormValues> | null;
  /** What was sent and never answered: it may be stored, or come to be. */
  readonly unanswered: readonly Partial<VenueFormValues>[];
  /** What became of the last save, said beside it. */
  readonly said: string | null;
  /** How many saves have been stored from here, so a venue read before one is known to be older. */
  readonly stored: number;
}

export function venueWords(venue: VenueDetail): VenueWords {
  return { desk: openVenueDesk(venue), sending: null, unanswered: [], said: null, stored: 0 };
}

export function isVenueUnsaved({ desk }: VenueWords): boolean {
  return changedFields(desk).length > 0;
}

export const NOT_THERE = "We could not confirm that save. The venue, read again just now, does not have your changes. They are still here: press Save changes again.";

/** The venue read again under a form that was left, perhaps while a save of it
 *  was on its way. What stands there now may be that save, or an earlier one
 *  whose answer never came: that is nobody else's change. */
export function reopenVenueWords(kept: VenueWords, now: VenueDetail): VenueWords {
  if (kept.sending === null && !isVenueUnsaved(kept)) return { ...kept, desk: openVenueDesk(now), said: null };
  const own = kept.sending === null ? kept.unanswered : [...kept.unanswered, kept.sending];
  const landed = VENUE_FIELDS.filter((field) => own.some((sent) => sent[field] !== undefined && sent[field] === now[field]));
  const shown = { ...kept.desk, venue: { ...kept.desk.venue, ...pickFields(now, landed) } };
  const words: VenueWords = { ...kept, desk: { ...meetStored(shown, now), venue: now }, said: null };
  const missing = kept.sending === null && kept.unanswered.length > 0 && landed.length === 0 && isVenueUnsaved(words);
  return missing ? { ...words, said: NOT_THERE } : words;
}

/** The fields whose boxes say something other than what is stored. */
export function changedFields(desk: VenueDesk): readonly VenueField[] {
  const typed = typedValues(desk.form);
  return VENUE_FIELDS.filter((field) => !same(field, typed, desk.venue));
}

/** A save was stored, and its answer is the whole venue. A box that still says
 *  what it said at the press shows the stored value; one typed in since keeps
 *  what was typed. What stands there now and was neither shown here nor sent
 *  from here is a colleague's: over words typed since, it is asked about. */
export function afterSave(desk: VenueDesk, stored: VenueFormValues, pressed: VenueForm): VenueDesk {
  const boxes = boxesOf(stored);
  const sent = typedValues(pressed);
  const typed = typedValues(desk.form);
  const untouched = (field: VenueField): boolean => desk.form[field] === pressed[field];
  const kept = (field: VenueField): string => untouched(field) ? boxes[field] : desk.form[field];
  return {
    venue: { ...desk.venue, ...storedValues(stored) },
    form: { name: kept("name"), address: kept("address"), brandColour: kept("brandColour"), logoUrl: kept("logoUrl") },
    asked: VENUE_FIELDS.filter((field) => !untouched(field)
      && !same(field, stored, desk.venue) && !same(field, stored, sent) && !same(field, stored, typed)),
  };
}

/** The venue as it is stored now, under a form that may hold unsaved words. */
export function meetStored(desk: VenueDesk, now: VenueFormValues): VenueDesk {
  const typed = typedValues(desk.form);
  const { take, ask } = fieldStanding(VENUE_FIELDS, same, { shown: desk.venue, now, typed });
  const boxes = boxesOf(now);
  const taken = new Set(take);
  const kept = (field: VenueField): string => taken.has(field) ? boxes[field] : desk.form[field];
  return {
    venue: { ...desk.venue, ...storedValues(now) },
    form: { name: kept("name"), address: kept("address"), brandColour: kept("brandColour"), logoUrl: kept("logoUrl") },
    // One already waiting for an answer still does, unless the two now agree.
    asked: VENUE_FIELDS.filter((field) => ask.includes(field) || (desk.asked.includes(field) && !same(field, typed, now))),
  };
}

/** One field settled. The stored value is already what a save is checked
 *  against, so keeping one's own words needs nothing more. */
export function settleField(desk: VenueDesk, field: VenueField, choice: "saved" | "yours"): VenueDesk {
  return {
    ...desk,
    form: choice === "saved" ? { ...desk.form, [field]: boxesOf(desk.venue)[field] } : desk.form,
    asked: desk.asked.filter((one) => one !== field),
  };
}
