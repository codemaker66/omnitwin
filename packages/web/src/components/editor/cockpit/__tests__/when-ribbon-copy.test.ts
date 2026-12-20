import { describe, expect, it } from "vitest";
import { RIBBON_COPY } from "../when-ribbon-copy.js";

// ---------------------------------------------------------------------------
// Claim guard for the When ribbon's copy — same doctrine as the Diary's
// board-copy guard: planning-support language only. The ribbon may state
// database truth (two confirmed bookings cannot share a room) but never a
// compliance claim, and turnaround is always a guideline the team judges.
// It speaks Blake's hold words; pencil, ink, prospect and ladder never show.
// ---------------------------------------------------------------------------

/** Every string the ribbon can ever show, with functions exercised. */
function allCopyStrings(): string[] {
  const out: string[] = [];
  for (const value of Object.values(RIBBON_COPY)) {
    if (typeof value === "string") out.push(value);
  }
  out.push(
    RIBBON_COPY.bufferWarning(120, "Grand Hall"),
    RIBBON_COPY.pencilUnderInk("Chamber dinner"),
    RIBBON_COPY.inkConfirm("14:00 – 18:00"),
    RIBBON_COPY.moved("14:00 – 18:00"),
    RIBBON_COPY.announceMove("14:00 – 18:00"),
    RIBBON_COPY.announceBlocked("Chamber dinner"),
    RIBBON_COPY.proposeConfirm("14:00 – 18:00"),
    RIBBON_COPY.proposed("14:00 – 18:00"),
    RIBBON_COPY.confirmQuestion("14:00 – 18:00", "Chamber dinner"),
    RIBBON_COPY.confirmed("14:00 – 18:00"),
    RIBBON_COPY.handleSavedWith(["Live at 20:00"]),
    RIBBON_COPY.doorsSetAt("19:30"),
    RIBBON_COPY.askAloud(RIBBON_COPY.doorsFirst, RIBBON_COPY.doorsSetAt("19:30"), RIBBON_COPY.doorsLeave),
    RIBBON_COPY.priceLine("£1,250"),
  );
  return out;
}

describe("when-ribbon copy — the line that asks for Doors", () => {
  it("says what is missing and offers Doors at the time shown, or to leave it", () => {
    expect(RIBBON_COPY.doorsFirst).toBe("Set Doors first. Live ends the guests' arrival, which starts at Doors.");
    expect(RIBBON_COPY.doorsSetAt("19:30")).toBe("Set Doors at 19:30");
    expect(RIBBON_COPY.doorsLeave).toBe("Leave it");
  });

  it("is said aloud with both its choices", () => {
    expect(RIBBON_COPY.askAloud(RIBBON_COPY.doorsFirst, RIBBON_COPY.doorsSetAt("19:30"), RIBBON_COPY.doorsLeave))
      .toBe("Set Doors first. Live ends the guests' arrival, which starts at Doors. Set Doors at 19:30, or Leave it.");
  });

  it("a save names only Live as stored at a time nobody moved it to", () => {
    expect(RIBBON_COPY.handleSavedWith(["Live at 20:00"])).toBe("Phases saved, with Live at 20:00.");
  });
});

describe("when-ribbon copy — claim safety", () => {
  it("never uses compliance vocabulary", () => {
    const forbidden = /complian|certif|guarantee|approved|fire safe|legally|regulation-ready/iu;
    for (const line of allCopyStrings()) {
      expect(line).not.toMatch(forbidden);
    }
  });

  it("carries the planning-support disclosure", () => {
    expect(RIBBON_COPY.disclosure).toContain("Planning support only");
  });

  it("turnaround is a guideline the team judges — never a requirement", () => {
    const buffer = RIBBON_COPY.bufferWarning(120, "Grand Hall");
    expect(buffer).toContain("guideline");
    expect(buffer).toContain("the team judges");
    expect(buffer).not.toMatch(/required|must|enforce/iu);
  });

  it("the only hard wall claimed is the database's own exclusion of confirmed bookings", () => {
    expect(RIBBON_COPY.announceBlocked("X")).toContain("two confirmed bookings cannot share a room");
  });

  it("a provisional hold cannot be confirmed under a confirmed booking", () => {
    expect(RIBBON_COPY.pencilUnderInk("X")).toContain("cannot be confirmed while that booking stands");
  });

  it("speaks Blake's hold words: never pencil, ink, prospect or ladder", () => {
    for (const line of allCopyStrings()) {
      expect(line).not.toMatch(/\b(pencil\w*|ink(ed|s)?|prospects?|ladder)\b/iu);
    }
  });
});
