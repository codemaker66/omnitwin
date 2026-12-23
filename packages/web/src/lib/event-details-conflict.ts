import { z } from "zod";
import {
  ConfigurationMetadataSchema,
  emptyEventInstructions,
  normalizeProtectedPremises,
  readEventInstructions,
  type EventInstructions,
  type ReadInstructions,
} from "@omnitwin/types";
import { ApiError } from "../api/client.js";

// ---------------------------------------------------------------------------
// Event details saved over a change made elsewhere (T-935)
//
// The sheet saves its instructions with the copy it opened with, and the API
// merges them onto what it holds field by field. Where a field this sheet
// changed was changed elsewhere too since it opened (another person's sheet,
// another tab, the allergy note's retention date), nothing is saved and the
// API says where. The person keeps what they typed, is shown what is saved there
// now, and chooses: save theirs over those values only, or use the saved ones in
// those fields (event-details-saved-values).
// ---------------------------------------------------------------------------

/** One value that collided: its place ("dietary.otherAllergies"), and what the layout holds there, absent when that is nothing. */
export interface InstructionsCollision {
  readonly at: string;
  readonly stored?: unknown;
}

/** A save the API refused because a field it changed was changed elsewhere since the sheet opened. */
export interface InstructionsConflict {
  /** The sections that collided, as the API names them (the instructions' fields). */
  readonly sections: readonly string[];
  /** Each value that collided. Sent back with the same save when the person chooses their own over them, so the
   *  API replaces those, as they were told of them, and no other. */
  readonly collisions: readonly InstructionsCollision[];
}

// A refusal that names no value has nothing to choose between: it is shown as any other failure is.
const ConflictDetailsSchema = z.object({
  sections: z.array(z.string()),
  collisions: z.array(z.object({ at: z.string(), stored: z.unknown().optional() })).min(1),
});

/** The refusal an error is, or null for any other failure (or a refusal whose details do not read). */
export function instructionsConflictOf(error: unknown): InstructionsConflict | null {
  if (!(error instanceof ApiError) || error.status !== 409 || error.code !== "INSTRUCTIONS_CHANGED") return null;
  const parsed = ConflictDetailsSchema.safeParse(error.details);
  return parsed.success ? parsed.data : null;
}

/**
 * What the sheet says when a save collided. Not who made the change: the API
 * does not say, and it may have been this person in another tab, or the allergy
 * note's retention date. `again`: the person had chosen theirs, and the layout
 * had changed once more by then.
 */
export function instructionsConflictWords(again: boolean): string {
  return again
    ? "These details changed again in the meantime, and what you typed is still here, but not saved."
    : "These details changed after you opened them, and what you typed is still here, but not saved.";
}

/**
 * What the sheet says when a save had no answer and the layout then shows some
 * of its fields as they were when the sheet opened, written since (T-1016,
 * event-details-put-back). Nothing has been refused, and it is not known that
 * anybody put them back.
 */
export function putBackWords(): string {
  return "Your last save had no answer. Somebody may have put these details back as they were, and what you typed is still here, but not saved.";
}

/** What the sheet says once the saved values are in those sections, and whether anything typed elsewhere is still to be saved. */
export function savedValuesTakenWords(titles: readonly string[], unsaved: boolean): string {
  return `Now showing what is saved in ${inWords(titles)}.${unsaved ? " Your other changes are not saved yet." : ""}`;
}

function inWords(titles: readonly string[]): string {
  const last = titles[titles.length - 1] ?? "";
  return titles.length < 2 ? last : `${titles.slice(0, -1).join(", ")} and ${last}`;
}

/**
 * The event details a layout's metadata holds, read field by field as the API
 * reads them (T-1016): what reads, held as the sheet holds a copy it loads, and
 * the fields that do not. Undefined where none are saved; null where what is
 * there is no set of event details at all.
 */
export function detailsIn(metadata: unknown): ReadInstructions | null | undefined {
  if (metadata === null || metadata === undefined) return undefined;
  if (typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const stored: unknown = "instructions" in metadata ? metadata.instructions : undefined;
  if (stored === null || stored === undefined) return undefined;
  if (typeof stored !== "object" || Array.isArray(stored)) return null;
  const { instructions, unread } = readEventInstructions(stored);
  return { instructions: asOpened(instructions), unread };
}

/**
 * The allergy note a layout's metadata holds, read as the sheet reads it when
 * it opens; null when the note there does not read, or anything beside the
 * event details does not.
 */
export function allergyNoteIn(metadata: unknown): string | null {
  const details = detailsIn(metadata);
  const besides = typeof metadata === "object" && metadata !== null ? { ...metadata, instructions: undefined } : metadata ?? null;
  if (details === null || !ConfigurationMetadataSchema.nullable().safeParse(besides).success) return null;
  if (details?.unread.some(({ at }) => at === "dietary" || at === "dietary.otherAllergies") === true) return null;
  return details?.instructions.dietary?.otherAllergies ?? "";
}

/**
 * The event details a save's answer says the layout holds now. The API keeps
 * changes made elsewhere to fields the sheet left alone, so they can differ from
 * what the sheet sent. Undefined when the answer carries no metadata and says
 * nothing; null when what it carries is no set of event details.
 */
export function detailsSaved(answer: unknown): ReadInstructions | null | undefined {
  if (typeof answer !== "object" || answer === null || !("metadata" in answer)) return undefined;
  const saved = detailsIn(answer.metadata);
  return saved === undefined ? { instructions: emptyEventInstructions(), unread: [] } : saved;
}

/** Instructions as the sheet holds a copy it loads, so comparing one with the sheet's draft compares like with like. */
export function asOpened(instructions: EventInstructions): EventInstructions {
  return { ...emptyEventInstructions(), ...instructions, protectedPremises: normalizeProtectedPremises(instructions.protectedPremises) };
}
