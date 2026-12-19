import { z } from "zod";
import {
  ConfigurationMetadataSchema,
  EventInstructionsSchema,
  emptyEventInstructions,
  normalizeProtectedPremises,
  type EventInstructions,
} from "@omnitwin/types";
import { ApiError } from "../api/client.js";

// ---------------------------------------------------------------------------
// Event details saved over a change made elsewhere (T-935)
//
// The sheet saves its instructions with the copy it opened with, and the API
// merges them onto what it holds field by field. Where a field this sheet
// changed was changed elsewhere too since it opened (another person's sheet,
// another tab, the allergy note's retention date), nothing is saved and the
// API says which sections collided. The person keeps what they typed and
// chooses: save theirs over those fields only, or discard theirs and reload.
// ---------------------------------------------------------------------------

/** A save the API refused because a field it changed was changed elsewhere since the sheet opened. */
export interface InstructionsConflict {
  /** The sections that collided, as the API names them (the instructions' fields). */
  readonly sections: readonly string[];
  /** The copy to save from instead: the one the sheet opened with, holding what is stored now where the
   *  save collided. Saved from it, the sheet's own values go there and every other change stays. */
  readonly baseToOverwrite: EventInstructions;
}

const ConflictDetailsSchema = z.object({
  sections: z.array(z.string()),
  baseToOverwrite: EventInstructionsSchema,
});

/** The refusal an error is, or null for any other failure (or a refusal whose details do not read). */
export function instructionsConflictOf(error: unknown): InstructionsConflict | null {
  if (!(error instanceof ApiError) || error.status !== 409 || error.code !== "INSTRUCTIONS_CHANGED") return null;
  const parsed = ConflictDetailsSchema.safeParse(error.details);
  if (!parsed.success) return null;
  return { sections: parsed.data.sections, baseToOverwrite: asOpened(parsed.data.baseToOverwrite) };
}

/** Each section by the title the sheet gives it. */
const SECTION_TITLES: Readonly<Partial<Record<string, string>>> = {
  specialInstructions: "Special instructions",
  dayOfContact: "Day-of contact",
  accessNotes: "Access & load-in notes",
  phaseDeadlines: "Phase deadlines",
  accessibility: "Accessibility",
  dietary: "Dietary",
  doorSchedule: "Door schedule",
  protectedPremises: "Martyn's Law readiness",
};

/** What the sheet says when a save collided. */
export function instructionsConflictWords(sections: readonly string[]): string {
  const titles = sections.flatMap((section) => {
    const title = SECTION_TITLES[section];
    return title === undefined ? [] : [title];
  });
  const where = titles.length === 0 ? "" : `, in ${inWords(titles)}`;
  return `These event details were changed elsewhere after you opened them${where}. Your changes are not saved yet, and are still here.`;
}

function inWords(titles: readonly string[]): string {
  const last = titles[titles.length - 1] ?? "";
  return titles.length < 2 ? last : `${titles.slice(0, -1).join(", ")} and ${last}`;
}

/**
 * The allergy note a layout's metadata holds, read as the sheet reads it when
 * it opens; null when the metadata does not read as the sheet's.
 */
export function allergyNoteIn(metadata: unknown): string | null {
  const parsed = ConfigurationMetadataSchema.nullable().safeParse(metadata ?? null);
  return parsed.success ? parsed.data?.instructions?.dietary?.otherAllergies ?? "" : null;
}

/**
 * The instructions a save's answer says the layout holds now, held as the
 * sheet holds a copy it loads. The API keeps changes made elsewhere to fields
 * the sheet left alone, so this can differ from what the sheet sent. Undefined
 * when the answer carries no metadata and says nothing; null when its
 * metadata does not read as the sheet's.
 */
export function instructionsSaved(answer: unknown): EventInstructions | null | undefined {
  if (typeof answer !== "object" || answer === null || !("metadata" in answer)) return undefined;
  const parsed = ConfigurationMetadataSchema.nullable().safeParse(answer.metadata ?? null);
  if (!parsed.success) return null;
  const saved = parsed.data?.instructions;
  return saved === undefined ? emptyEventInstructions() : asOpened(saved);
}

/** Instructions as the sheet holds a copy it loads, so comparing one with the sheet's draft compares like with like. */
function asOpened(instructions: EventInstructions): EventInstructions {
  return { ...emptyEventInstructions(), ...instructions, protectedPremises: normalizeProtectedPremises(instructions.protectedPremises) };
}
