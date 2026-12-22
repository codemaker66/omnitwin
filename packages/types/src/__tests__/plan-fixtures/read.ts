import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { PlanDocumentV1 } from "../../plan-document.js";
import type { PlanDecision, PlanRow, UnfitValue } from "../../plan-rows.js";

/** The row plans written first. Studio's own tests hold them as they are, so they are never changed. */
export const PLAN_FIXTURE_NAMES = ["dinner", "theatre", "empty", "odd-values"] as const;
export type PlanFixtureName = (typeof PLAN_FIXTURE_NAMES)[number];

/** The row plans written since, each with the plan's id and what the answer reports of its rows. */
export const REPORTED_FIXTURE_NAMES = ["group-id-odd", "numbers-replaced"] as const;
export type ReportedFixtureName = (typeof REPORTED_FIXTURE_NAMES)[number];

/** Plans saved as a document, each with a note a reader by link is not shown. */
export const DOCUMENT_FIXTURE_NAMES = ["held-member", "held-base"] as const;
export type DocumentFixtureName = (typeof DOCUMENT_FIXTURE_NAMES)[number];

export interface PlanFixture {
  readonly about: string;
  readonly room: { readonly venueSlug: string; readonly spaceSlug: string };
  readonly plan: { readonly name: string; readonly guestCount: number };
  readonly rows: readonly PlanRow[];
  readonly document: PlanDocumentV1;
  readonly carried: readonly { readonly pieceId: string; readonly carried: Readonly<Record<string, unknown>> }[];
  readonly unfit: readonly UnfitValue[];
}

/** A row plan as the answer gives it now: for the plan's id, its document, and its report piece by piece. */
export interface ReportedPlanFixture extends PlanFixture {
  readonly plan: { readonly id: string; readonly name: string; readonly guestCount: number };
  readonly decisions: readonly PlanDecision[];
}

export interface DocumentPlanFixture {
  readonly about: string;
  readonly room: { readonly venueSlug: string; readonly spaceSlug: string };
  readonly plan: { readonly name: string; readonly guestCount: number };
  /** As a reader who is shown notes receives it. */
  readonly document: PlanDocumentV1;
  /** As a reader by link receives it. */
  readonly asLink: PlanDocumentV1;
  /** The pieces and stack members that hold a note, in the order of the document: a reader by link sees each held. */
  readonly heldForLink: readonly string[];
}

/** What the answer gives for odd-values.json's rows beyond that file (odd-values.report.json). */
interface OddValuesReport {
  readonly plan: { readonly id: string };
  readonly groups: readonly { readonly pieceId: string; readonly groupId: string }[];
  readonly decisions: readonly PlanDecision[];
}

function read(name: string): unknown {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`./${name}.json`, import.meta.url)), "utf8"));
}

export function planFixture(name: PlanFixtureName): PlanFixture {
  return read(name) as PlanFixture;
}

/** No group of the first three plans holds text the document cannot hold, so any plan id gives the same answer. */
const FIRST_PLAN_ID = "3d0e5b7a-1c9f-4a26-8e4b-f2a6c8d0b1e5";

/**
 * Any row plan as the answer gives it now. The four first written gain a plan id and their report here, and
 * odd-values the opaque id each of its four stored groups of text travels under (odd-values.report.json).
 */
export function reportedFixture(name: PlanFixtureName | ReportedFixtureName): ReportedPlanFixture {
  if (name === "group-id-odd" || name === "numbers-replaced") return read(name) as ReportedPlanFixture;
  const fixture = planFixture(name);
  if (name !== "odd-values") return { ...fixture, plan: { ...fixture.plan, id: FIRST_PLAN_ID }, decisions: [] };
  const report = read("odd-values.report") as OddValuesReport;
  const groups = new Map(report.groups.map(({ pieceId, groupId }) => [pieceId, groupId]));
  const pieces = fixture.document.room.pieces.map((piece) => {
    const groupId = groups.get(piece.id);
    return groupId === undefined ? piece : { ...piece, groupId };
  });
  return {
    ...fixture,
    plan: { ...fixture.plan, id: report.plan.id },
    document: { ...fixture.document, room: { ...fixture.document.room, pieces } },
    decisions: report.decisions,
  };
}

export function documentFixture(name: DocumentFixtureName): DocumentPlanFixture {
  return read(name) as DocumentPlanFixture;
}
