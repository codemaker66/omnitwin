import { describe, expect, it } from "vitest";
import { ConfigurationMetadataSchema, EventInstructionsSchema, emptyDietarySummary, emptyEventInstructions } from "@omnitwin/types";
import { detailsToRead, withDetailsToRead } from "../lib/stored-event-details.js";

// ---------------------------------------------------------------------------
// Stored event details made to read, for the readers that take them as one set
// (T-1016). What the setup sheet makes of them is in
// services/hallkeeper-sheet-v2-data.test.ts, and what a submission and a phase's
// freeze do is in the PostgreSQL suites (hallkeeper-long-notes,
// phase-layout-snapshot).
// ---------------------------------------------------------------------------

/** Details with a text at every length its schema allows, and one character more in the texts named. */
function filled(over: { readonly box?: number; readonly line?: number } = {}): object {
  const box = over.box ?? 0; const line = over.line ?? 0;
  const text = (length: number): string => "x".repeat(length);
  return {
    specialInstructions: text(4000 + box), accessNotes: text(1500 + box),
    dayOfContact: { name: text(120 + line), role: text(120 + line), phone: text(40 + line), email: "anna@example.test" },
    phaseDeadlines: [{ phase: "final", deadline: "2026-10-03T17:00:00.000Z", reason: text(200 + line) }],
    dietary: { ...emptyDietarySummary(), otherAllergies: text(1000 + box) },
    doorSchedule: { entries: [{ label: text(100 + line), events: [{ at: "2026-10-03T17:00:00.000Z", kind: "open", note: text(200 + line) }] }] },
    protectedPremises: { responsiblePerson: text(200 + line), notes: text(1500 + box), doorSupervision: { note: text(300 + box) } },
  };
}

/** Every text in a value, in order. */
function texts(value: unknown): string[] {
  if (typeof value === "string") return [value];
  return typeof value === "object" && value !== null ? Object.values(value).flatMap(texts) : [];
}

describe("detailsToRead", () => {
  it("gives details that read as their schema reads them", () => {
    expect(detailsToRead(filled())).toEqual(EventInstructionsSchema.parse(filled()));
  });

  it("cuts each text that is past its limit, wherever it stands, to a text of that length that says so", () => {
    const [whole, box, line] = [filled(), filled({ box: 1 }), filled({ line: 1 })].map((stored) => texts(detailsToRead(stored)));
    const cut = (from: readonly string[] | undefined, ending: string): string[] => (from ?? []).filter((text) => text.endsWith(ending));
    expect(box?.map((text) => text.length)).toEqual(whole?.map((text) => text.length));
    expect(line?.map((text) => text.length)).toEqual(whole?.map((text) => text.length));
    expect(cut(box, "x\u2026 [cut off here, ask the planner]")).toHaveLength(5);
    expect(cut(line, "x\u2026")).toHaveLength(7);
    // A text that fits is not said to be cut.
    expect(cut(box, "\u2026").concat(cut(line, "]"))).toEqual([]);
  });

  it("counts whole characters, and leaves no half of one", () => {
    const read = detailsToRead({ accessNotes: "\u{1F600}".repeat(1501) }).accessNotes;
    expect(read).toBe(`${"\u{1F600}".repeat(1467)}\u2026 [cut off here, ask the planner]`);
  });

  it("leaves blank what is no text of its kind, a cut address among them, and is the empty set for a value that is no set of fields", () => {
    const name = "TEST ONLY Anna";
    for (const email of ["anna.Erased", `${"a".repeat(250)}@example.test`, 7]) {
      expect(detailsToRead({ dayOfContact: { name, email } }).dayOfContact).toEqual({ name, role: "", phone: "", email: "" });
    }
    expect(detailsToRead({ phaseDeadlines: [{ phase: "final", deadline: "half past six" }], accessNotes: "By the south door." }))
      .toEqual({ ...emptyEventInstructions(), accessNotes: "By the south door." });
    for (const stored of [undefined, null, "a text", ["a list"]]) expect(detailsToRead(stored)).toEqual(emptyEventInstructions());
  });
});

describe("withDetailsToRead", () => {
  it("leaves what is stored beside the details, and a layout that holds none without any", () => {
    const beside = { eventKind: "wedding", seating: { plan: "later" } };
    expect(withDetailsToRead(beside)).toEqual(beside);
    expect(withDetailsToRead(null)).toBeNull();
    const stored = { ...beside, instructions: { accessNotes: "By the south door." } };
    expect(ConfigurationMetadataSchema.parse(withDetailsToRead(stored))).toEqual(ConfigurationMetadataSchema.parse(stored));
    expect(withDetailsToRead({ ...beside, instructions: { dayOfContact: { name: "TEST ONLY Anna", email: "anna.Erased" } } }))
      .toMatchObject({ ...beside, instructions: { dayOfContact: { name: "TEST ONLY Anna", email: "" } } });
  });
});
