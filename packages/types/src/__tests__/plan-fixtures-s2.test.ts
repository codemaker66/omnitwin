import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PlanDocumentV1Schema, StoredPlanDocumentV1Schema, type StoredPlanDocumentV1 } from "../plan-document.js";
import { projectPlanDocument, tableNumbering } from "../plan-projection.js";
import { PlanSentDocumentV1Schema } from "../plan-save.js";
import { FIRST_PLAN_NAMES, firstPlan, SAMPLE_PLAN_NAMES, samplePlan, type SamplePlan } from "./plan-fixtures-s2/plans.js";

// ---------------------------------------------------------------------------
// The sample plans that came with saving. Studio's own tests are given them as
// files, so each must be one that the platform would answer with, and what is
// written beside it must be what the platform makes of it.
// ---------------------------------------------------------------------------

const ALL: readonly (readonly [string, SamplePlan])[] = [
  ...FIRST_PLAN_NAMES.map((name) => [name, firstPlan(name)] as const),
  ...SAMPLE_PLAN_NAMES.map((name) => [name, samplePlan(name)] as const),
];

/** As the platform keeps it, which has a note among the keys that never travel. */
const kept = ({ document }: SamplePlan): StoredPlanDocumentV1 => StoredPlanDocumentV1Schema.parse({ ...document, room: { ...document.room, pieces: document.room.pieces.map(({ notes: _notes, stacked, ...piece }) => (
  { ...piece, ...(stacked === undefined ? {} : { stacked: stacked.map(({ notes: _held, ...member }) => member) }) })) } });

describe.each(ALL)("the sample plan %s", (name, plan) => {
  it("is a document that travels, and what a device sent back of it would be taken", () => {
    expect(PlanDocumentV1Schema.parse(plan.document)).toEqual(plan.document);
    // A plan of rows may hold more pieces than a save may: it is what K-LIMIT is about.
    expect(PlanSentDocumentV1Schema.safeParse(plan.document).success).toBe(true);
  });

  it("comes to as many of the older planner's rows as it says, and to the pieces it says", () => {
    expect(projectPlanDocument(kept(plan))).toHaveLength(plan.expect.rows);
    const { pieces } = plan.document.room;
    // What Studio's reader refuses is not in the drawing that it shows instead.
    expect(pieces).toHaveLength(plan.expect.draw.topLevel + plan.expect.issues.length);
    expect(pieces.flatMap(({ stacked }) => (stacked === undefined || stacked.length === 0 ? [] : [stacked.length + 1]))).toEqual(plan.expect.draw.stacks);
  });

  it("says whether its tables have the numbers that Studio would give them", () => {
    expect(tableNumbering(plan.document) === "differs").toBe(plan.expect.readOnly === "older-table-numbers");
  });

  it(`is in the read-me: ${name}`, () => {
    if (plan.format === 1 && FIRST_PLAN_NAMES.includes(name)) return;
    const readMe = ["plan-fixtures", "plan-fixtures-s2"].map((folder) => readFileSync(new URL(`./${folder}/README.md`, import.meta.url), "utf8")).join("\n");
    expect(readMe).toContain(name);
  });
});

it("no two plans share an id, and no piece stands in two of them", () => {
  const plans = ALL.map(([, { plan }]) => plan.id);
  expect(new Set(plans).size).toBe(plans.length);
  const pieces = SAMPLE_PLAN_NAMES.flatMap((name) => samplePlan(name).document.room.pieces.flatMap((piece) => [piece.id, ...(piece.stacked ?? []).map(({ id }) => id)]));
  expect(new Set(pieces).size).toBe(pieces.length);
});
