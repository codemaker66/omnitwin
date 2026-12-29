import type { PlanActivity, PlanBrief } from "@omnitwin/types/plan-brief";
import type { PlanAround, PlanAroundEvent, PlanBooked } from "@omnitwin/types/plan-around";
import { describe, expect, it } from "vitest";
import { NO_DIARY, forgotten, onDiary, type DiaryAsk, type DiaryEvent, type DiaryState } from "../../core/protocol/diary.js";
import { diaryOf } from "../../core/protocol/diary-words.js";
import type { Heard } from "../../core/protocol/answers.js";

const EVENT = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d01", OTHER = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d02", CHAIR = "ea8b110e-b4a6-5185-8ee3-932d77508721";
const kept = (startsAt: string, endsAt: string, more: Partial<PlanBooked> = {}): PlanBooked => ({ isConfirmed: true, roomName: "Grand Hall", roomSlug: "grand-hall", isThisRoom: true, startsAt, endsAt, ...more });
const event = (more: Partial<PlanAroundEvent> = {}): PlanAroundEvent => ({
  id: EVENT, name: "Reid wedding", timeZone: "Europe/London", booked: [kept("2027-01-14T14:00:00.000Z", "2027-01-14T23:00:00.000Z")], layouts: [], ...more,
});
const around = (more: Partial<PlanAround> = {}): PlanAround => ({ events: [event()], stock: null, ...more });
const answer = (status: number, json: unknown): Heard => ({ kind: "response", status, isJson: true, json });
const refused = (status: number, code: string): Heard => answer(status, { error: "No.", code });
const LOST: Heard = { kind: "none", why: "timeout" };

/** What happens, one after another, and what was asked for on the way. */
function after(...events: readonly ((state: DiaryState) => DiaryEvent)[]): { readonly state: DiaryState; readonly asks: readonly DiaryAsk[]; readonly waits: readonly number[] } {
  let state = NO_DIARY;
  const asks: DiaryAsk[] = [], waits: number[] = [];
  for (const next of events) {
    const told = onDiary(state, next(state));
    state = told.state;
    for (const effect of told.effects) if (effect.type === "ask") asks.push(effect.ask); else waits.push(effect.afterMs);
  }
  return { state, asks, waits };
}
const looked = (at = 0) => (): DiaryEvent => ({ type: "looked", at });
const waited = (): DiaryEvent => ({ type: "waited" });
const answered = (heard: Heard, at = 0) => (state: DiaryState): DiaryEvent => ({ type: "answered", request: state.requests, at, answer: heard });
const given = answered(answer(200, { data: around() }));

describe("when the venue's diary is read", () => {
  it("once the plan stands open, and again when they come back to it after a minute, not at every look", () => {
    const { state, asks } = after(looked(0), looked(1), given, looked(59_999));
    expect([asks.length, state.known, state.ask]).toEqual([1, around(), null]);
    const later = after(looked(0), given, looked(60_000));
    expect(later.asks.map(({ request, tries }) => [request, tries])).toEqual([[1, 1], [2, 1]]);
    // What it knew stands while it asks again.
    expect(later.state.known).toEqual(around());
  });

  it("asks twice more where no answer comes, says nothing of it, and asks again at the next look", () => {
    const { state, asks, waits } = after(looked(), answered(LOST), waited, answered(refused(500, "INTERNAL_ERROR")), waited, answered(LOST));
    expect([asks.map(({ tries }) => tries), waits]).toEqual([[1, 2, 3], [5_000, 30_000]]);
    expect([state.ask, state.waits, state.known]).toEqual([null, false, null]);
    expect(after(looked(), answered(LOST), looked()).asks.map(({ tries }) => tries)).toEqual([1, 1]);
  });

  it("keeps what it knew where a later answer does not come, and lets go of it once they are told nothing any more", () => {
    expect(after(looked(0), given, looked(60_000), answered(LOST), waited, answered(LOST), waited, answered(LOST)).state.known).toEqual(around());
    for (const over of [refused(404, "PLAN_NOT_FOUND"), refused(403, "PLAN_NOT_YOURS"), refused(400, "VALIDATION_ERROR")]) {
      const { state } = after(looked(0), given, looked(60_000), answered(over));
      expect([state.known, state.ask, state.readAt]).toEqual([null, null, null]);
    }
  });

  it("shows a sign-in that was not taken once more with a new token, and then says nothing", () => {
    const { state, asks } = after(looked(), answered(refused(401, "UNAUTHORIZED")), answered(refused(401, "UNAUTHORIZED")));
    expect(asks.map(({ fresh, tries }) => [fresh, tries])).toEqual([[false, 1], [true, 1]]);
    expect([state.ask, state.known]).toEqual([null, null]);
    expect(after(looked(), answered({ kind: "no-token", signedOut: true })).asks.at(-1)?.fresh).toBe(true);
    expect(after(looked(), answered({ kind: "no-token", signedOut: false })).waits).toEqual([5_000]);
  });

  it("takes no answer to a question that it has put again, and none that it cannot read", () => {
    const old = after(looked(), answered(LOST), waited, () => ({ type: "answered", request: 1, at: 0, answer: answer(200, { data: around() }) }));
    expect(old.state.known).toBeNull();
    for (const wrong of [{}, { data: null }, { data: { events: [{ id: "x" }], stock: null } }]) expect(after(looked(), answered(answer(200, wrong))).state).toMatchObject({ known: null, ask: null, waits: false });
    // An answer of a later release says more.
    expect(after(looked(), answered(answer(200, { data: { ...around(), more: 1 } }))).state.known).toEqual(around());
  });

  it("forgets it for whoever sits here next, and no late answer brings it back", () => {
    const { state } = after(looked(), given, looked(60_000)), gone = forgotten(state);
    expect(onDiary(gone, { type: "answered", request: state.requests, at: 0, answer: answer(200, { data: around() }) }).state.known).toEqual(null);
    expect(onDiary(gone, { type: "looked", at: 0 }).effects).toHaveLength(1);
    // Nor does it stand as the answer to what is asked for the next one.
    const next = onDiary(forgotten(after(looked()).state), { type: "looked", at: 0 }).state;
    expect(onDiary(next, { type: "answered", request: 1, at: 0, answer: answer(200, { data: around() }) }).state.known).toBeNull();
  });
});

const activity = (more: Partial<PlanActivity>): PlanActivity => ({
  key: "3b1f0b0e-0000-4000-8000-000000000001", room: "grand-hall", use: "Dinner", time: "", fold: 0, setup: "", finish: "", layout: "", guests: "", covers: "", coversReview: false, ...more,
});
const brief = (more: Partial<PlanBrief>, ...schedule: readonly Partial<PlanActivity>[]): PlanBrief => ({ title: "", date: "2027-01-14", guests: "", exclusive: false, schedule: schedule.map(activity), ...more });
const said = (its: PlanBrief | null, more: Partial<PlanAroundEvent> = {}): readonly string[] => diaryOf(around({ events: [event(more)] }), its, {}, (id) => id).events[0]?.clashes ?? ["no event"];

describe("what is said of it", () => {
  it("each time that a room is kept, by the venue's own clock, and whether it is only held", () => {
    const { events } = diaryOf(around({ events: [event({ booked: [
      kept("2027-07-01T08:00:00.000Z", "2027-07-01T11:30:00.000Z", { isConfirmed: false, isThisRoom: false, roomName: "Saloon", roomSlug: "saloon" }),
      kept("2027-07-01T13:00:00.000Z", "2027-07-02T00:00:00.000Z"),
      kept("2027-07-03T13:00:00.000Z", "2027-07-05T09:00:00.000Z"),
    ] })] }), null, {}, (id) => id);
    expect(events[0]?.booked).toEqual([
      { room: "Saloon", when: "Thursday 1 July 2027, 09:00 to 12:30", held: "Held, not confirmed yet", isThisRoom: false },
      { room: "Grand Hall", when: "Thursday 1 July 2027, 14:00 to 01:00 the next day", held: null, isThisRoom: true },
      { room: "Grand Hall", when: "Saturday 3 July 2027, 14:00 to Monday 5 July 2027, 10:00", held: null, isThisRoom: true },
    ]);
  });

  it("a plan that is for another day", () => {
    expect(said(brief({ date: "2027-01-15" }, { time: "18:00" }))).toEqual(["This plan is for Friday 15 January 2027. The venue’s diary has no room for the event on that day."]);
    expect(said(brief({ date: "2027-01-14" }))).toEqual([]);
    // It is kept over midnight, so the next day is one of its days too.
    expect(said(brief({ date: "2027-01-15" }), { booked: [kept("2027-01-14T18:00:00.000Z", "2027-01-15T02:00:00.000Z")] })).toEqual([]);
  });

  it("an activity that begins before its room is theirs, or goes on after", () => {
    expect(said(brief({}, { time: "13:30" }))).toEqual(["Dinner in the Grand Hall begins at 13:30. The room is booked from 14:00."]);
    expect(said(brief({}, { time: "14:30", setup: "12:00" }))).toEqual(["Dinner in the Grand Hall begins at 12:00, with its setting up. The room is booked from 14:00."]);
    expect(said(brief({}, { time: "18:00", finish: "23:30" }))).toEqual(["Dinner in the Grand Hall goes on until 23:30. The room is booked until 23:00."]);
    expect(said(brief({}, { time: "18:00", finish: "00:30" }))).toEqual(["Dinner in the Grand Hall goes on until 00:30. The room is booked until 23:00."]);
    expect(said(brief({}, { time: "23:15" }))).toEqual(["Dinner in the Grand Hall goes on until 23:15. The room is booked until 23:00."]);
    expect(said(brief({}, { time: "13:30" }), { booked: [kept("2027-01-14T14:00:00.000Z", "2027-01-14T23:00:00.000Z", { isConfirmed: false })] }))
      .toEqual(["Dinner in the Grand Hall begins at 13:30. The room is held from 14:00."]);
  });

  it("nothing where the times agree, to the minute, and over midnight", () => {
    expect(said(brief({}, { time: "14:00", finish: "23:00" }, { setup: "14:00", time: "18:00" }, { time: "23:00" }))).toEqual([]);
    const late = { booked: [kept("2027-01-14T14:00:00.000Z", "2027-01-15T01:00:00.000Z")] };
    expect(said(brief({}, { time: "22:00", finish: "01:00" }, { time: "00:30" }, { time: "00:15", finish: "01:00" }), late)).toEqual([]);
    expect(said(brief({}, { time: "22:00", finish: "01:30" }), late)).toEqual(["Dinner in the Grand Hall goes on until 01:30. The room is booked until 01:00."]);
    // Either of two times will do.
    expect(said(brief({}, { time: "10:00", finish: "11:00" }), { booked: [kept("2027-01-14T09:00:00.000Z", "2027-01-14T12:00:00.000Z"), kept("2027-01-14T14:00:00.000Z", "2027-01-14T23:00:00.000Z")] })).toEqual([]);
  });

  it("nothing of a room that the diary does not name, of an activity without a time, of a plan without a day or an event nobody has booked", () => {
    expect(said(brief({}, { room: "saloon", time: "09:00" }, { room: "foyer", time: "09:00" }, { time: "" }))).toEqual([]);
    expect(said(brief({ date: "" }, { time: "09:00" }))).toEqual([]);
    expect(said(brief({ date: "2027-03-01" }, { time: "09:00" }), { booked: [] })).toEqual([]);
    expect(said(null)).toEqual([]);
  });

  it("no more than three of them", () => {
    expect(said(brief({}, ...["09:00", "10:00", "11:00", "12:00"].map((time) => ({ time }))))).toHaveLength(3);
  });

  it("the event's other layouts, each with its room, how it stands and an address of its own", () => {
    const { events } = diaryOf(around({ events: [event({ layouts: [{ id: OTHER, name: "Theatre", roomName: "Saloon", reviewStatus: "changes_requested" }] })] }), null, {}, (id) => `/studio/?plan=${id}`);
    expect(events[0]?.layouts).toEqual([{ id: OTHER, name: "Theatre", detail: "Saloon · Changes asked for", address: `/studio/?plan=${OTHER}` }]);
  });

  it("only what the plan has more of than the hall can use, and nothing of a piece that nobody has counted", () => {
    const stock = [{ assetDefinitionId: CHAIR, name: "Chiavari chair", usable: 120 }], short = (counts: Readonly<Record<string, number>>, of: PlanAround["stock"] = stock): readonly string[] => diaryOf(around({ stock: of }), null, counts, (id) => id).short;
    expect(short({ [CHAIR]: 1_140, other: 9 })).toEqual(["Chiavari chair: 1,140 in this plan, and the hall has 120 to use."]);
    expect(short({ [CHAIR]: 120 })).toEqual([]);
    expect(short({ [CHAIR]: 140 }, null)).toEqual([]);
    expect(short({})).toEqual([]);
  });
});
