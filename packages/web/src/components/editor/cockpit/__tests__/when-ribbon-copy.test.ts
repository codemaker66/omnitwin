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
    RIBBON_COPY.otherBookingShown("Thu 17 Sept, 18:30 – 23:30"),
    ...(["moved", "moved-confirmed", "room", "room-confirmed", "confirmed", "changed"] as const).flatMap((change) =>
      (["move", "confirm"] as const).flatMap((asked) => [
        RIBBON_COPY.changedSince(change, asked),
        RIBBON_COPY.changedSinceOther(change, asked, "Thu 17 Sept, 18:30 – 23:30"),
      ])),
  );
  return out;
}

describe("when-ribbon copy — a write refused because the booking changed since it was read", () => {
  it("says what changed, that nothing was changed or confirmed, and what the person can do", () => {
    expect(RIBBON_COPY.changedSince("moved", "move")).toBe("This booking has been moved since you last saw it, so nothing was changed. Move it again from where it now stands if it still needs to change.");
    expect(RIBBON_COPY.changedSince("moved", "confirm")).toBe("This booking has been moved since you last saw it, so it was not confirmed. Confirm it where it now stands if that time is right.");
    expect(RIBBON_COPY.changedSince("moved-confirmed", "move")).toBe("This booking has been moved and confirmed since you last saw it, so nothing was changed. Move it again if it still needs to change: you will be asked first.");
    expect(RIBBON_COPY.changedSince("moved-confirmed", "confirm")).toBe("This booking has been moved and confirmed since you last saw it, so there is nothing more to confirm. Check the time it now stands at.");
    expect(RIBBON_COPY.changedSince("room", "move")).toBe("This booking has been moved to another room since you last saw it, so nothing was changed. The Diary shows where it stands.");
    expect(RIBBON_COPY.changedSince("room", "confirm")).toBe("This booking has been moved to another room since you last saw it, so it was not confirmed. The Diary shows where it stands.");
    expect(RIBBON_COPY.changedSince("room-confirmed", "move")).toBe("This booking has been moved to another room and confirmed since you last saw it, so nothing was changed. The Diary shows where it stands.");
    expect(RIBBON_COPY.changedSince("room-confirmed", "confirm")).toBe("This booking has been moved to another room and confirmed since you last saw it, so there is nothing more to confirm. The Diary shows where it stands.");
    expect(RIBBON_COPY.changedSince("confirmed", "move")).toBe("This booking has been confirmed since you last saw it, so nothing was changed. Move it again if it still needs to change: you will be asked first.");
    expect(RIBBON_COPY.changedSince("confirmed", "confirm")).toBe("This booking has been confirmed since you last saw it, so there is nothing more to confirm.");
    expect(RIBBON_COPY.changedSince("changed", "move")).toBe("This booking has been changed since you last saw it, so nothing was saved. Check how it now stands before you move it.");
    expect(RIBBON_COPY.changedSince("changed", "confirm")).toBe("This booking has been changed since you last saw it, so it was not confirmed. Check how it now stands before you confirm it.");
  });

  it("beside another booking of the event, says which booking was refused, and that the bar shows another one, with its day and hours", () => {
    const where = "Thu 17 Sept, 18:30 – 23:30";
    expect(RIBBON_COPY.changedSinceOther("changed", "confirm", where)).toBe("The booking you asked to confirm has been changed since you last saw it, so it was not confirmed. The ribbon now shows another booking of this event in this room: Thu 17 Sept, 18:30 – 23:30. Check it is the one you mean before you change it.");
    expect(RIBBON_COPY.changedSinceOther("room", "move", where)).toBe("The booking you asked to move has been moved to another room since you last saw it, so nothing was changed. The ribbon now shows another booking of this event in this room: Thu 17 Sept, 18:30 – 23:30. Check it is the one you mean before you change it.");
  });

  it("a typed time set aside because the bar has changed says it was not sent, and how to send it", () => {
    expect(RIBBON_COPY.typedNotSent).toBe("The time you typed was not sent, because the bar has changed since. Press Set to send it.");
    expect(RIBBON_COPY.typedNotSent).toContain(`Press ${RIBBON_COPY.typedSet} `);
  });

  it("a plan whose event is booked only in other rooms is told so, beside the sentence for a plan never booked", () => {
    expect(RIBBON_COPY.notInThisRoom).toBe("This event is booked in the Diary, but not in this room — times live in the Diary.");
    expect(RIBBON_COPY.notInDiary).toBe("This plan isn't in the Diary yet — times live in the Diary.");
  });
});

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
