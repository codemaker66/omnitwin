import { z } from "zod";
import { SETUP_PHASES, SetupPhaseSchema } from "./hallkeeper-accessories.js";
import {
  AccessibilityRequirementsSchema,
  DietarySummarySchema,
  DoorScheduleSchema,
} from "./event-requirements.js";
import {
  ProtectedPremisesSchema,
  hasProtectedPremisesContent,
} from "./protected-premises.js";
import { GangwayReviewSchema } from "./gangway-review.js";

// ---------------------------------------------------------------------------
// Hallkeeper Instructions — the human layer
//
// Everything in hallkeeper-v2 describes GEOMETRY. What a planner actually
// wants to communicate to a hallkeeper is human: "fire exit must stay
// clear", "table 5 is reserved for the board", "my contact day-of is
// Sarah +44...", "furniture must be done by 3pm because the boss is
// arriving early". This module captures that human layer.
//
// Two scopes:
//
//   Event-level (EventInstructions) — one blob attached to the
//   configuration. Carries special instructions, day-of contact, and
//   optional per-phase deadlines. Stored on configurations.metadata
//   under the "instructions" key.
//
//   Object-level (PlacedObjectNote) — a single freeform note attached
//   to a placed object. Stored on placed_objects.metadata under the
//   "notes" key. When a row in the manifest aggregates several
//   placements, the row carries the union of their notes.
//
// Both fields are strictly optional — existing configs without
// metadata continue to render the sheet exactly as before.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// DayOfContact — who the hallkeeper rings if something goes wrong
// ---------------------------------------------------------------------------

export const DayOfContactSchema = z.object({
  name: z.string().min(1).max(120),
  role: z.string().max(120).default(""),
  phone: z.string().max(40).default(""),
  email: z.email().max(255).or(z.literal("")).default(""),
});
export type DayOfContact = z.infer<typeof DayOfContactSchema>;

// ---------------------------------------------------------------------------
// PhaseDeadline — a per-phase milestone inside the setup window
//
// If the planner wants "structure done by 1pm, furniture by 2:30pm,
// dress by 4pm" we store that here, and the sheet lists them in its day
// and against its steps. The final-touches deadline is the room's Ready by
// (sheetTimes); without one, the room is ready when guests come in. None of
// them is the sheet's timing.setupBy, which is when the setup window OPENS.
// An empty array = no per-phase milestones.
// ---------------------------------------------------------------------------

export const PhaseDeadlineSchema = z.object({
  phase: SetupPhaseSchema,
  /** ISO-8601 datetime this phase must be complete by. */
  deadline: z.iso.datetime(),
  /** Optional short justification ("boss arrives early", "AV check"). */
  reason: z.string().max(200).default(""),
});
export type PhaseDeadline = z.infer<typeof PhaseDeadlineSchema>;

// ---------------------------------------------------------------------------
// EventInstructions — everything the planner can communicate to the
// hallkeeper that isn't captured by the geometry of placed objects.
// ---------------------------------------------------------------------------

export const EventInstructionsSchema = z.object({
  /**
   * Freeform notes for the hallkeeper. Rendered prominently at the top
   * of the sheet and on page 1 of the PDF. Markdown is NOT parsed —
   * line breaks are preserved, nothing else.
   */
  specialInstructions: z.string().max(4000).default(""),
  /** Day-of contact block — who the hallkeeper rings on the day. */
  dayOfContact: DayOfContactSchema.nullable().default(null),
  /**
   * Per-phase deadlines — optional milestones; the final-touches one is
   * the room's Ready by. Capped at as many deadlines as SETUP_PHASES has
   * entries (5 today; the cap moves with it). A phase given twice is not
   * refused here: the sheet counts its earliest readable deadline.
   */
  phaseDeadlines: z.array(PhaseDeadlineSchema).max(SETUP_PHASES.length).default([]),
  /**
   * Access / load-in notes — "service entrance at south door, parking
   * in the cobbled yard, no vehicles after 15:00". Rendered in a
   * separate callout so it stands apart from event instructions.
   */
  accessNotes: z.string().max(1500).default(""),
  /**
   * Accessibility requirements — hearing loops, wheelchair spaces,
   * sign-language interpreters, large-print programmes. Rendered as a
   * high-contrast CRITICAL callout on the hallkeeper sheet when any
   * hearing-loop / wheelchair / interpreter flag is set, as a softer
   * block otherwise. Null when the planner hasn't touched this block —
   * renderer skips cleanly rather than printing an empty section.
   */
  accessibility: AccessibilityRequirementsSchema.nullable().default(null),
  /**
   * Per-diet guest counts + free-text allergy notes. Drives the catering
   * row on the hallkeeper sheet. Null when the planner hasn't entered
   * any counts.
   */
  dietary: DietarySummarySchema.nullable().default(null),
  /**
   * Per-door lock/unlock timeline. Rendered as a compact chronological
   * table so the hallkeeper knows when to secure each entrance. Null
   * when the planner hasn't authored a schedule.
   */
  doorSchedule: DoorScheduleSchema.nullable().default(null),
  /**
   * Martyn's Law readiness (T-648): what the operator recorded about the
   * Terrorism (Protection of Premises) Act 2025 procedures for this event.
   * Prompts only — see protected-premises.ts for the no-claims rule.
   *
   * Deliberately `.nullable().optional()` with NO default, unlike the blocks
   * above: a default would add the key to every parsed blob, change the
   * sheet's sourceHash for every configuration and force new snapshot
   * versions nobody asked for. Absent (or null) means nothing was entered,
   * and the sheet prints "Not set" / "Not checked".
   */
  protectedPremises: ProtectedPremisesSchema.nullable().optional(),
});
export type EventInstructions = z.infer<typeof EventInstructionsSchema>;

// ---------------------------------------------------------------------------
// ConfigurationMetadataSchema — the shape of configurations.metadata JSONB
//
// "instructions", "gangwayReview" and "eventKind" are defined. Future additions (e.g.
// seating-chart, dietary flags) go alongside them without breaking
// existing records since the schema uses .passthrough() to tolerate
// unknown keys.
// ---------------------------------------------------------------------------

/** The kinds of event the planner asks about on a new layout's first open (T-674). */
export const PlannerEventKindSchema = z.enum(["wedding", "corporate", "other"]);

export const ConfigurationMetadataSchema = z.object({
  instructions: EventInstructionsSchema.optional(),
  /**
   * The layout's gangway review (Blake's B5; QoL E-03): every pinch under the
   * guidance, with the venue's decisions on them. The older planner writes it
   * with the layout (packages/web lib/gangway-review-record); for a plan kept
   * as one document the API does, as it is sent (services/plan-gangways.ts).
   */
  gangwayReview: GangwayReviewSchema.optional(),
  /**
   * The kind of event the layout is for, as the planner asks it on a new
   * layout's first open (T-674): absent until asked, null when the person
   * skipped the question. The planner reads it for the chair a new seat gets
   * and the shape Lay out starts with (web lib/event-kind-record). No default,
   * for the same reason as protectedPremises: an absent key keeps every
   * existing blob, and the sheet's sourceHash, exactly as it was.
   */
  eventKind: PlannerEventKindSchema.nullable().optional(),
}).loose();
export type ConfigurationMetadata = z.infer<typeof ConfigurationMetadataSchema>;

// ---------------------------------------------------------------------------
// PlacedObjectMetadataSchema — the shape of placed_objects.metadata JSONB
//
// `groupId` was already in use for chair↔table grouping; we formalise
// it here so the type system owns it. `notes` is new — a single string
// per placement ("VIP table", "needs HDMI cable", "keep chair at
// 45° exact"). When the manifest generator aggregates N placements
// into one row it concatenates distinct notes.
// ---------------------------------------------------------------------------

export const PlacedObjectMetadataSchema = z.object({
  clothed: z.boolean().optional(),
  clothStyle: z.enum(["black", "white"]).nullable().optional(),
  tableSetting: z.enum(["dinner"]).nullable().optional(),
  /** DRESSING (C2): the chair style dressed around this table ("Victoria"). */
  chairStyle: z.string().max(40).nullable().optional(),
  /** DRESSING (C2): the centrepiece on this table ("Grand Flora"). */
  centerpiece: z.string().max(80).nullable().optional(),
  groupId: z.string().nullable().optional(),
  displayLabel: z.string().max(80).optional(),
  notes: z.string().max(500).optional(),
  /**
   * Written by the planner, new each time, when somebody puts a piece back
   * after it was taken away (Undo, Redo or "Keep mine"): a page whose own
   * removal of the piece was made without knowing of that put-back then gives
   * the removal up. It says nothing of who or when, and is never shown.
   * Whoever writes a layout whole hands back the mark each piece was read
   * with; a save that drops one takes that protection off the piece.
   */
  putBackAs: z.string().optional(),
}).loose();
export type PlacedObjectMetadata = z.infer<typeof PlacedObjectMetadataSchema>;

// ---------------------------------------------------------------------------
// Empty-instructions builder — used by tests and by the route handler
// when a config has no metadata yet. Guarantees the shape is never
// "partially defaulted" — every field has a deterministic empty value.
// `protectedPremises` is left out on purpose: its absence IS its empty
// value, exactly as `EventInstructionsSchema.parse({})` produces it, so an
// empty blob keeps the same canonical JSON (and sheet sourceHash) it had
// before the field existed.
// ---------------------------------------------------------------------------

export function emptyEventInstructions(): EventInstructions {
  return {
    specialInstructions: "",
    dayOfContact: null,
    phaseDeadlines: [],
    accessNotes: "",
    accessibility: null,
    dietary: null,
    doorSchedule: null,
  };
}

/**
 * True if the instructions block contains actual content. Used by
 * renderers to skip the "no instructions" empty state cleanly.
 *
 * `protectedPremises` may be an absent key, which the schema leaves absent;
 * that reads as empty. A block holding only Martyn's Law entries still counts
 * as content, otherwise the live sheet would drop them.
 */
export function hasInstructionContent(i: EventInstructions): boolean {
  if (i.specialInstructions.trim().length > 0) return true;
  if (i.accessNotes.trim().length > 0) return true;
  if (i.phaseDeadlines.length > 0) return true;
  if (i.dayOfContact !== null) return true;
  if (i.accessibility !== null) return true;
  if (i.dietary !== null) return true;
  if (i.doorSchedule !== null) return true;
  if (hasProtectedPremisesContent(i.protectedPremises)) return true;
  return false;
}
