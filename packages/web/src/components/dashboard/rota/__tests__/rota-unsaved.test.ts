import { describe, expect, it } from "vitest";
import type { RotaShift } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { answerUnknown } from "../../answer-unknown.js";
import { changeRecord } from "../../record-changes.js";
import { draftFromShift, type ShiftDraft } from "../rota-format.js";
import {
  awayWords, draftOfRecord, isShiftUnsaved, leftUnsaved, newShiftTitle, peopleAreToldOf, personBothChanged, settleShift, shiftBody, shiftBothChanged, shiftTitle,
  type ShiftWords,
} from "../rota-unsaved.js";
import { HALL, MORAG, MORAG_SATURDAY, RECORDS, TZ, UNFILLED_BAR, WEEK_START, rotaWeek, shift } from "./rota-fixtures.js";

// ---------------------------------------------------------------------------
// What the rota keeps of unsaved words, and what a week read again says of a
// save nobody answered: saved, not saved, or not to be told yet.
// ---------------------------------------------------------------------------

const recorded = draftFromShift(MORAG_SATURDAY, TZ, []);
const NEW: ShiftDraft = { ...recorded, staffMemberId: MORAG, date: "2026-10-07", start: "09:00", end: "12:00", breakMinutes: 0, spaceId: null };
const ADDED_ID = "00000000-0000-4000-8000-0000000000b9";

function typed(patch: Partial<ShiftDraft>, fields: Partial<ShiftWords> = {}): ShiftWords {
  return {
    shift: MORAG_SATURDAY, from: null, title: "Morag Sinclair, Saturday 10 October", week: WEEK_START, changes: changeRecord(recorded, [], patch),
    timesTouched: true, reasons: [], sending: false, toldOf: null, asked: null, ...fields,
  };
}

function body(draft: ShiftDraft): NonNullable<ReturnType<typeof shiftBody>> {
  const made = shiftBody(draft, TZ);
  if (made === null) throw new Error("fixture");
  return made;
}

const week = (saved: RotaShift) => rotaWeek({ shifts: [saved, UNFILLED_BAR] });
const known = rotaWeek().shifts.map(({ id }) => id);
const BY = "Elaine MacGregor";

describe("words about a shift", () => {
  it("are unsaved while a change, a reason or a save without an answer would be lost, and not for the form's own choice of function", () => {
    expect(isShiftUnsaved(typed({ note: "Keys" }))).toBe(true);
    expect(isShiftUnsaved(typed({ functionId: "f1" }))).toBe(false);
    expect(isShiftUnsaved(typed({}, { reasons: [{ code: "short_rest", reason: "She asked" }] }))).toBe(true);
    expect(isShiftUnsaved(typed({}, { reasons: [{ code: "short_rest", reason: "  " }] }))).toBe(false);
    expect(isShiftUnsaved(typed({}, { asked: { body: body(NEW), known, by: BY } }))).toBe(true);
  });

  it("are named by the person and day on record", () => {
    expect(shiftTitle(rotaWeek(), MORAG_SATURDAY)).toBe("Morag Sinclair, Saturday 10 October");
    expect(shiftTitle(rotaWeek(), UNFILLED_BAR)).toBe("Unfilled shift, Saturday 10 October");
    expect(newShiftTitle(rotaWeek(), NEW)).toBe("New shift, Morag Sinclair, Wednesday 7 October");
  });

  it("do not count spaces round a note, which are never saved", () => {
    const changes = changeRecord(recorded, [], { note: " Keys " });
    expect(leftUnsaved({ ...MORAG_SATURDAY, note: "Keys" }, changes, TZ)).toEqual([]);
    expect(leftUnsaved(MORAG_SATURDAY, changes, TZ)).toHaveLength(1);
  });

  it("reach the people on a published shift only for a change they are told of", () => {
    expect(peopleAreToldOf(changeRecord(recorded, [], { note: "Keys", eventId: "e1" }))).toBe(false);
    for (const patch of [{ start: "09:00" }, { spaceId: null }, { breakMinutes: 0 }, { role: "bar" as const }, { staffMemberId: null }, { date: "2026-10-09" }]) {
      expect(peopleAreToldOf(changeRecord(recorded, [], patch))).toBe(true);
    }
  });
});

describe("the same thing changed by two people", () => {
  it("is said whole, in words, for a shift and for a record", () => {
    const long = `${"Doors at the side. ".repeat(12)}Nut allergy at table 4.`;
    const said = (field: keyof ShiftDraft, patch: Partial<ShiftDraft>) =>
      shiftBothChanged({ field, recorded, mine: { ...recorded, ...patch }, week: rotaWeek(), shift: MORAG_SATURDAY, functions: [] });
    expect(said("note", { note: long })).toEqual({ label: "Note", recorded: "No note", mine: long });
    expect(said("spaceId", { spaceId: null })).toEqual({ label: "Room", recorded: "Grand Hall", mine: "No particular room" });
    expect(said("staffMemberId", { staffMemberId: null })).toEqual({ label: "Who", recorded: "Morag Sinclair", mine: "Nobody yet" });
    expect(said("date", { date: "2026-10-09" })).toEqual({ label: "Day", recorded: "Saturday 10 October", mine: "Friday 9 October" });
    const [morag] = RECORDS;
    if (morag === undefined) throw new Error("fixture");
    const person = draftOfRecord(morag);
    expect(personBothChanged("barTrainedOn", person, { ...person, barTrainedOn: "" }, rotaWeek()))
      .toEqual({ label: "Bar training done on", recorded: "1 April 2025", mine: "Not recorded" });
  });
});

describe("what became of a save whose rota has been left", () => {
  const failed = (text: string): string => awayWords("Morag Sinclair, Saturday 10 October", { tone: "alert", text }, true).replace("Morag Sinclair, Saturday 10 October: ", "");

  it("sends nobody to what is \"here\", and says once that what they typed is kept", () => {
    expect(failed("The shift could not be saved. Nothing has changed, and your changes are still here."))
      .toBe("The shift could not be saved. Nothing has changed, and your changes are kept on the rota.");
    expect(failed("Someone changed this shift a moment ago, so that was not done. Here is how it stands now. Your other changes are still here, and not saved yet."))
      .toBe("Someone changed this shift a moment ago, so that was not done. The rota shows how it stands now. Your other changes are kept on the rota, and not saved yet.");
    expect(failed("Shift not found.")).toBe("Shift not found. What you typed is kept on the rota.");
  });

  it("claims nothing kept where nothing is, and adds nothing to a success", () => {
    expect(awayWords("New shift", { tone: "alert", text: "Shift not found." }, false)).toBe("New shift: Shift not found.");
    expect(awayWords("New shift", { tone: "settled", text: "Saved." }, true)).toBe("New shift: Saved.");
  });
});

describe("a save nobody answered", () => {
  it("is one with no answer, or an answer that does not say; a refusal says", () => {
    expect(answerUnknown(new ApiError(0, "Network error", "NETWORK_ERROR"))).toBe(true);
    expect(answerUnknown(new ApiError(502, "Bad gateway", "HTTP_ERROR"))).toBe(true);
    expect(answerUnknown(new TypeError("Failed to fetch"))).toBe(true);
    expect(answerUnknown(new ApiError(409, "Changed", "SHIFT_CHANGED"))).toBe(false);
    expect(answerUnknown(new ApiError(422, "No", "VALIDATION_ERROR"))).toBe(false);
  });

  const adding = (fields: Partial<ShiftWords> = {}): ShiftWords =>
    typed({}, { shift: null, from: NEW, changes: [], title: "New shift, Morag Sinclair, Wednesday 7 October", asked: { body: body(NEW), known, by: BY }, ...fields });
  const added = shift({ id: ADDED_ID, staffMemberId: MORAG, startsAt: body(NEW).startsAt, endsAt: body(NEW).endsAt, breakMinutes: 0, spaceId: null, spaceName: null });
  const withAdded = rotaWeek({ shifts: [...rotaWeek().shifts, added] });

  it("had added the shift when the week has one that was not there before, just as it was asked for", () => {
    const settled = settleShift("new", adding(), withAdded);
    expect(settled?.added?.id).toBe(ADDED_ID);
    expect(settled?.words).toBeNull();
    expect(settled?.said).toEqual({ tone: "settled", text: "Added as a draft: the answer was lost, but the shift is on the rota." });
  });

  it("had not when the only one like it was there already, or none is", () => {
    const twin = adding({ asked: { body: body(NEW), known: [...known, ADDED_ID], by: BY } });
    for (const settled of [settleShift("new", twin, withAdded), settleShift("new", adding(), rotaWeek())]) {
      expect(settled?.added).toBeNull();
      expect(settled?.words).toBeNull();
      expect(settled?.said).toEqual({ tone: "alert", text: "No answer came, and no shift just like it is on the rota as it has just been read. Look first for one that somebody may have changed since, then add it again if it is still needed." });
    }
  });

  it("claims nothing of one just like it when nobody knows what its week had before, or when somebody else made it", () => {
    const typedOn = changeRecord(NEW, [], { note: "Keys at 07:45" });
    const elsewhere = settleShift("new", adding({ changes: typedOn, asked: { body: body(NEW), known: null, by: BY } }), withAdded);
    const colleague = rotaWeek({ shifts: [...rotaWeek().shifts, { ...added, updatedByName: "Rhona Bell" }] });
    for (const settled of [elsewhere, settleShift("new", adding({ changes: typedOn }), colleague)]) {
      expect(settled?.added).toBeNull();
      expect(settled?.words).toMatchObject({ shift: null, asked: null, changes: typedOn });
      expect(settled?.said).toEqual({ tone: "alert", text: "No answer came. A shift just like it is on this week's rota, and nobody can tell whether it is this one or another: look before you add it again." });
    }
    // With none like it, the week says so, whatever it had before.
    expect(settleShift("new", adding({ asked: { body: body(NEW), known: null, by: BY } }), rotaWeek())?.said?.text)
      .toBe("No answer came, and no shift just like it is on the rota as it has just been read. Look first for one that somebody may have changed since, then add it again if it is still needed.");
    // The person's own, among a colleague's, is still found.
    const own = { ...added, id: "00000000-0000-4000-8000-0000000000ba", updatedByName: BY };
    expect(settleShift("new", adding(), rotaWeek({ shifts: [...colleague.shifts, own] }))?.added?.id).toBe(own.id);
  });

  it("sends the person to look for one that a colleague has changed since, before it is added again", () => {
    const changed = rotaWeek({ shifts: [...rotaWeek().shifts, { ...added, breakMinutes: 30, revision: 2, updatedByName: "Rhona Bell" }] });
    const settled = settleShift("new", adding(), changed);
    expect(settled?.added).toBeNull();
    expect(settled?.said).toEqual({ tone: "alert", text: "No answer came, and no shift just like it is on the rota as it has just been read. Look first for one that somebody may have changed since, then add it again if it is still needed." });
  });

  it("takes what was typed since on to the shift that was added", () => {
    const settled = settleShift("new", adding({ changes: changeRecord(NEW, [], { note: "Keys at 07:45" }) }), withAdded);
    expect(settled?.words).toMatchObject({ shift: { id: ADDED_ID }, from: null, asked: null, title: "Morag Sinclair, Wednesday 7 October" });
    expect(settled?.words?.changes).toEqual([{ field: "note", was: "", now: "Keys at 07:45" }]);
    expect(settled?.said?.text).toBe("Added as a draft: the answer was lost, but the shift is on the rota. What you typed since is still here, and not saved yet.");
  });

  it("says nothing of a shift that another week would show, or of one still on its way", () => {
    const other = rotaWeek({ weekStart: "2026-10-12", from: "2026-10-11T23:00:00.000Z", to: "2026-10-18T23:00:00.000Z", shifts: [] });
    expect(settleShift("new", adding(), other)).toBeNull();
    expect(settleShift(MORAG_SATURDAY.id, typed({ note: "Keys" }, { asked: { body: body(recorded), known, by: BY } }), other)).toBeNull();
    expect(settleShift("new", adding({ sending: true }), withAdded)).toBeNull();
  });

  const changing = (patch: Partial<ShiftDraft>, sent: Partial<ShiftDraft>): ShiftWords =>
    typed(patch, { asked: { body: body({ ...recorded, ...sent }), known, by: BY } });

  it("had saved a change that is on the rota now, and keeps what was typed since", () => {
    const saved = week({ ...MORAG_SATURDAY, note: "Keys", revision: 2 });
    expect(settleShift(MORAG_SATURDAY.id, changing({ note: "Keys" }, { note: "Keys" }), saved)).toEqual({
      added: null, words: null, said: { tone: "settled", text: "Saved: the answer was lost, but your changes are on the rota." },
    });
    const since = settleShift(MORAG_SATURDAY.id, changing({ note: "Keys", breakMinutes: 30 }, { note: "Keys" }), saved);
    expect(since?.said?.text).toBe("Saved: the answer was lost, but your changes are on the rota. What you typed since is still here, and not saved yet.");
    expect(since?.words?.changes.map(({ field }) => field)).toEqual(["breakMinutes"]);
  });

  it("had not saved a change that is not, and keeps every word", () => {
    const settled = settleShift(MORAG_SATURDAY.id, changing({ note: "Keys" }, { note: "Keys" }), week(MORAG_SATURDAY));
    expect(settled?.said).toEqual({ tone: "alert", text: "No answer came, and your changes are not on the rota as it has just been read. They are still here: save them again." });
    expect(settled?.words).toMatchObject({ asked: null, changes: [{ field: "note", now: "Keys" }] });
  });

  it("is said to be cancelled, with the words kept, when the shift has been", () => {
    const cancelled = shift({ ...MORAG_SATURDAY, status: "cancelled", publishedAt: "2026-10-01T09:00:00.000Z", cancelledAt: "2026-10-02T09:00:00.000Z", cancellationNoticeHours: 60 });
    const settled = settleShift(MORAG_SATURDAY.id, changing({ note: "Keys" }, { note: "Keys" }), week(cancelled));
    expect(settled?.said?.text).toBe("This shift has been cancelled since.");
    expect(settled?.words?.changes).toHaveLength(1);
    expect(settleShift(MORAG_SATURDAY.id, typed({ note: "Keys" }), week(cancelled))).toBeNull();
  });

  it("lets go of words that somebody else has put on record, and keeps a typed reason", () => {
    const saved = week({ ...MORAG_SATURDAY, note: "Keys", revision: 2 });
    expect(settleShift(MORAG_SATURDAY.id, typed({ note: "Keys" }), saved)).toEqual({ added: null, words: null, said: null });
    expect(settleShift(MORAG_SATURDAY.id, typed({ note: "Other" }), saved)).toBeNull();
    const reason = settleShift(MORAG_SATURDAY.id, typed({ note: "Keys" }, { reasons: [{ code: "short_rest", reason: "She asked" }] }), saved);
    expect(reason?.words).toMatchObject({ changes: [], reasons: [{ code: "short_rest", reason: "She asked" }] });
  });

  it("reads the room asked for, so the same hours in another room are not the shift", () => {
    const elsewhere = rotaWeek({ shifts: [...rotaWeek().shifts, { ...added, spaceId: HALL, spaceName: "Grand Hall" }] });
    expect(settleShift("new", adding(), elsewhere)?.added).toBeNull();
  });
});
