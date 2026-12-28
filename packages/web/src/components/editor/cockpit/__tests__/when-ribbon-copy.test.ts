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
    RIBBON_COPY.secondTimeOffice("19:30"),
    RIBBON_COPY.secondTimeClient("19:30"),
    RIBBON_COPY.secondTimeSent("19:30"),
    RIBBON_COPY.secondTimeUnasked("19:30", true),
    RIBBON_COPY.secondTimeUnasked("19:30", false),
    RIBBON_COPY.askAloud(RIBBON_COPY.doorsFirst, RIBBON_COPY.doorsSetAt("19:30"), RIBBON_COPY.doorsLeave),
    RIBBON_COPY.priceLine("£1,250"),
    RIBBON_COPY.otherBookingShown("Thu 17 Sept, 18:30 – 23:30"),
    RIBBON_COPY.notInThisRoom(RIBBON_COPY.elsewhere("Saloon", "Wed 16 Sept", 1)),
    RIBBON_COPY.typedNotSentMoved("14:00 – 18:00"),
    RIBBON_COPY.typedNotSentOther("Thu 17 Sept, 18:30 – 23:30"),
    ...(["moved", "moved-confirmed", "room", "room-confirmed", "confirmed", "left", "other-event", "changed"] as const).flatMap((change) =>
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

  it("a booking taken out of the Diary, or put on another event, is told so, and nothing is offered to do with it", () => {
    expect(RIBBON_COPY.changedSince("left", "move")).toBe("This booking has left the Diary since you last saw it, so nothing was changed.");
    expect(RIBBON_COPY.changedSince("left", "confirm")).toBe("This booking has left the Diary since you last saw it, so it was not confirmed.");
    expect(RIBBON_COPY.changedSince("other-event", "move")).toBe("This booking has been moved to another event since you last saw it, so nothing was changed.");
    expect(RIBBON_COPY.changedSince("other-event", "confirm")).toBe("This booking has been moved to another event since you last saw it, so it was not confirmed.");
  });

  it("its first sentence alone says what happened, for the line beside a time set aside", () => {
    for (const change of ["moved", "moved-confirmed", "room", "room-confirmed", "confirmed", "left", "other-event", "changed"] as const) {
      for (const asked of ["move", "confirm"] as const) {
        const said = RIBBON_COPY.changedSinceSaid(change, asked);
        expect(RIBBON_COPY.changedSince(change, asked).startsWith(said)).toBe(true);
        expect(said.split(". ")).toHaveLength(1);
        expect(RIBBON_COPY.changedSinceOther(change, asked, "Thu 17 Sept, 18:30 – 23:30").startsWith(RIBBON_COPY.changedSinceOtherSaid(change, asked))).toBe(true);
      }
    }
  });

  it("beside another booking of the event, says which booking was refused, and that the bar shows another one, with its day and hours", () => {
    const where = "Thu 17 Sept, 18:30 – 23:30";
    expect(RIBBON_COPY.changedSinceOther("changed", "confirm", where)).toBe("The booking you asked to confirm has been changed since you last saw it, so it was not confirmed. The ribbon now shows another booking of this event in this room: Thu 17 Sept, 18:30 – 23:30. Check it is the one you mean before you change it.");
    expect(RIBBON_COPY.changedSinceOther("room", "move", where)).toBe("The booking you asked to move has been moved to another room since you last saw it, so nothing was changed. The ribbon now shows another booking of this event in this room: Thu 17 Sept, 18:30 – 23:30. Check it is the one you mean before you change it.");
  });

  it("a typed time kept, then set aside, says what became of it, what the bar shows now, and the one thing to do", () => {
    expect(RIBBON_COPY.typedKept).toBe("The time you typed is not sent yet: it waits for the Diary to answer.");
    expect(RIBBON_COPY.typedNotSentMoved("19:30 – 00:30")).toBe("The time you typed was not sent, because the booking has since moved to 19:30 – 00:30. Press Set to send it.");
    expect(RIBBON_COPY.typedNotSentOther("Thu 17 Sept, 18:30 – 23:30")).toBe("The time you typed was not sent, because the ribbon now shows another booking of this event in this room: Thu 17 Sept, 18:30 – 23:30. Check it is the one you mean before you press Set.");
    expect(RIBBON_COPY.typedNotSentGone).toBe("The time you typed was not sent.");
    expect(RIBBON_COPY.typedNotSent).toBe("The time you typed was not sent. Press Set to send it.");
    for (const line of [RIBBON_COPY.typedNotSentMoved("x"), RIBBON_COPY.typedNotSent]) expect(line).toContain(`Press ${RIBBON_COPY.typedSet} `);
    expect(RIBBON_COPY.typedNotSentOther("x")).toContain(`press ${RIBBON_COPY.typedSet}.`);
  });

  it("a plan whose event is booked only in other rooms is told where, beside the sentences for a plan never booked and one booked a moment ago", () => {
    expect(RIBBON_COPY.notInThisRoom(RIBBON_COPY.elsewhere("Saloon", "Wed 16 Sept", 0))).toBe("This event is booked in another room: Saloon, Wed 16 Sept — times live in the Diary.");
    expect(RIBBON_COPY.elsewhere("Saloon", "Wed 16 Sept", 2)).toBe("Saloon, Wed 16 Sept, and 2 more");
    expect(RIBBON_COPY.elsewhere(null, "Wed 16 Sept", 0)).toBe("Wed 16 Sept");
    expect(RIBBON_COPY.notInDiary).toBe("This plan isn't in the Diary yet — times live in the Diary.");
    expect(RIBBON_COPY.noBookingNow).toBe("This plan has no booking in the Diary now — times live in the Diary.");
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
