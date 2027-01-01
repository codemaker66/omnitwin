import { describe, expect, it } from "vitest";
import { EventInstructionsSchema, ManifestRowV2Schema, PhaseSchema, type HallkeeperSheetV2 } from "@omnitwin/types";
import { summarizeSheet, type CheckMark } from "../lib/hallkeeper-summary.js";

// ---------------------------------------------------------------------------
// The Day Board's line about a sheet counts as the sheet counts: every row of
// every zone of every phase, checked when its key carries a mark given to the
// number the row reads now.
// ---------------------------------------------------------------------------

const CONFIG = "00000000-0000-4000-8000-000000000501";

function row(key: string, qty = 1): unknown {
  return ManifestRowV2Schema.parse({ key, name: key.split("|")[2] ?? key, category: "table", qty, afterDepth: 0, isAccessory: false });
}

/** Marks that carry no number, as every mark did before migration 0127. */
function marks(...rowKeys: readonly string[]): readonly CheckMark[] {
  return rowKeys.map((rowKey) => ({ rowKey, quantity: null }));
}

const phases: HallkeeperSheetV2["phases"] = [
  PhaseSchema.parse({ phase: "furniture", zones: [
    { zone: "Centre", rows: [row("furniture|Centre|Round table|0"), row("furniture|Centre|Chair|0")] },
    { zone: "North wall", rows: [row("furniture|North wall|Lectern|0")] },
  ] }),
  PhaseSchema.parse({ phase: "dress", zones: [
    { zone: "Centre", rows: [row("dress|Centre|Tablecloth|1")] },
  ] }),
];

const timing: HallkeeperSheetV2["timing"] = {
  eventStart: "2026-10-03T17:30:00.000Z",
  setupBy: "2026-10-03T15:00:00.000Z",
  bufferMinutes: 150,
};

describe("summarizeSheet", () => {
  // timing.setupBy is when setup STARTS (the name is historical): the board's
  // "Ready by" is the sheet's, the planner's final time or else guests in.
  // Unasked, the summary keeps the shape it has always had, key for key: the
  // web's summary schema is strict, so a Day Board still running older web
  // code would refuse any key it does not know and freeze its line until
  // reloaded (#454 round 1).
  it("counts every row across phases and zones, and those checked, ready when guests come in", () => {
    expect(summarizeSheet(CONFIG, { phases, timing, instructions: null }, marks("furniture|Centre|Round table|0", "dress|Centre|Tablecloth|1"))).toEqual({
      configId: CONFIG,
      readyBy: "2026-10-03T17:30:00.000Z",
      eventStart: "2026-10-03T17:30:00.000Z",
      total: 4,
      checked: 2,
    });
  });

  // The Day Board says "No time to set the room" on the sheet's own rule
  // (sheetIntervals), so the summary carries when setup starts when the board
  // asks for it (#454 YA5).
  it("carries when setup starts when asked, so the board can tell when the window leaves no time to set the room", () => {
    const instructions = EventInstructionsSchema.parse({ phaseDeadlines: [{ phase: "final", deadline: "2026-10-03T14:30:00.000Z" }] });
    const asked = { setupFrom: true } as const;
    expect(summarizeSheet(CONFIG, { phases, timing, instructions }, [], asked)).toMatchObject({
      setupFrom: "2026-10-03T15:00:00.000Z", readyBy: "2026-10-03T14:30:00.000Z", eventStart: "2026-10-03T17:30:00.000Z",
    });
    expect(summarizeSheet(CONFIG, { phases, timing: { ...timing, setupBy: null, bufferMinutes: null }, instructions: null }, [], asked).setupFrom).toBeNull();
    expect(summarizeSheet(CONFIG, { phases, timing: null, instructions: null }, [], asked).setupFrom).toBeNull();
  });

  it("leaves setupFrom out unless asked, even when setup has a start", () => {
    const unasked = summarizeSheet(CONFIG, { phases, timing, instructions: null }, []);
    expect(Object.keys(unasked).sort()).toEqual(["checked", "configId", "eventStart", "readyBy", "total"]);
    expect(Object.keys(summarizeSheet(CONFIG, { phases, timing, instructions: null }, [], { setupFrom: false }))).not.toContain("setupFrom");
  });

  it("counts the lines the venue has changed since the approval when asked, and only then", () => {
    const tables = "furniture|Centre|Round table|0";
    const changed: Pick<HallkeeperSheetV2, "phases" | "timing" | "instructions" | "lineChanges"> = {
      phases: [PhaseSchema.parse({ phase: "furniture", zones: [{ zone: "Centre", rows: [row(tables, 13), row("furniture|Centre|Chair|0", 8)] }] })],
      timing, instructions: null,
      lineChanges: { version: 1, eventId: null, mayChange: false, otherPlans: [], made: [], lines: [{ rowKey: tables, onPlan: 12, noteChanged: false, last: 1 }] },
    };
    expect(summarizeSheet(CONFIG, changed, [], { changedLines: true }).changedLines).toEqual({ lines: 1, numbers: 1 });
    expect(summarizeSheet(CONFIG, { phases, timing, instructions: null }, [], { changedLines: true }).changedLines).toEqual({ lines: 0, numbers: 0 });
    expect(Object.keys(summarizeSheet(CONFIG, changed, []))).not.toContain("changedLines");
  });

  it("gives the planner's final time as the ready-by time", () => {
    const instructions = EventInstructionsSchema.parse({ phaseDeadlines: [{ phase: "final", deadline: "2026-10-03T17:00:00.000Z" }] });
    expect(summarizeSheet(CONFIG, { phases, timing, instructions }, []).readyBy).toBe("2026-10-03T17:00:00.000Z");
  });

  // #454 round 2 (ZC3): a final time written into a layout's metadata outside the
  // API can carry a UTC offset. The sheet and the PDF read it; so must the board's
  // line, as the same instant, never as a refused summary and a 500.
  it("gives a planner's final time written with a UTC offset as the same instant", () => {
    const instructions: HallkeeperSheetV2["instructions"] = {
      ...EventInstructionsSchema.parse({}),
      phaseDeadlines: [{ phase: "final", deadline: "2026-10-03T18:00:00+01:00", reason: "" }],
    };
    expect(summarizeSheet(CONFIG, { phases, timing, instructions }, []).readyBy).toBe("2026-10-03T17:00:00.000Z");
  });

  it("does not count a mark left on a row a re-save removed, or the same mark twice", () => {
    const summary = summarizeSheet(CONFIG, { phases, timing, instructions: null }, marks(
      "furniture|Centre|Chair|0", "furniture|Centre|Chair|0", "furniture|Centre|Trestle table|0",
    ));
    expect(summary.checked).toBe(1);
    expect(summary.total).toBe(4);
  });

  it("is ready when guests come in where no changeover rule opens the setup, and has no time without timing", () => {
    expect(summarizeSheet(CONFIG, { phases, timing: { ...timing, setupBy: null, bufferMinutes: null }, instructions: null }, []).readyBy)
      .toBe("2026-10-03T17:30:00.000Z");
    const untimed = summarizeSheet(CONFIG, { phases, timing: null, instructions: null }, []);
    expect(untimed.readyBy).toBeNull();
    expect(untimed.eventStart).toBeNull();
  });

  it("reads nothing placed as none of none", () => {
    expect(summarizeSheet(CONFIG, { phases: [], timing, instructions: null }, marks("furniture|Centre|Chair|0"))).toMatchObject({ total: 0, checked: 0 });
  });

  // T-1042: "Round table" ticked at 2 stayed ticked when the layout went to 12,
  // and the board counted a row nobody had finished.
  it("counts a mark only for the number it was given to: more or fewer than that leaves the row open", () => {
    const tables = "furniture|Centre|Round table|0";
    const layoutOf = (qty: number): HallkeeperSheetV2["phases"] => [
      PhaseSchema.parse({ phase: "furniture", zones: [{ zone: "Centre", rows: [row(tables, qty), row("furniture|Centre|Chair|0", 8)] }] }),
    ];
    const checked = (qty: number, given: number | null): number =>
      summarizeSheet(CONFIG, { phases: layoutOf(qty), timing, instructions: null }, [{ rowKey: tables, quantity: given }]).checked;
    expect(checked(2, 2)).toBe(1);
    expect(checked(12, 2)).toBe(0);
    expect(checked(1, 2)).toBe(0);
    // Back to the number it was given to, it stands again.
    expect(checked(12, 12)).toBe(1);
    // A mark from before marks carried a number stands whatever the row says.
    expect(checked(12, null)).toBe(1);
  });
});
