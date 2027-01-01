import type { PlanActivity, PlanBrief } from "@omnitwin/types/plan-brief";
import type { PlanAround, PlanAroundEvent, PlanBooked } from "@omnitwin/types/plan-around";
import { describe, expect, it } from "vitest";
import { NO_DIARY, forgotten, onDiary, type DiaryAsk, type DiaryEvent, type DiaryState } from "../../core/protocol/diary.js";
import { diaryOf, type Around } from "../../core/protocol/diary-words.js";
import { NO_ACTS } from "../../core/protocol/acts.js";
import type { Heard } from "../../core/protocol/answers.js";

const EVENT = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d01", OTHER = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d02", CHAIR = "ea8b110e-b4a6-5185-8ee3-932d77508721";
const kept = (startsAt: string, endsAt: string, more: Partial<PlanBooked> = {}): PlanBooked => ({ isConfirmed: true, roomName: "Grand Hall", roomSlug: "grand-hall", isThisRoom: true, startsAt, endsAt, ...more });
const event = (more: Partial<PlanAroundEvent> = {}): PlanAroundEvent => ({
  id: EVENT, name: "Reid wedding", isCalledOff: false, timeZone: "Europe/London", booked: [kept("2027-01-14T14:00:00.000Z", "2027-01-14T23:00:00.000Z")], layouts: [], acts: null, mayChoose: false, ...more,
});
const HERE: Around = { acts: NO_ACTS, isAsRead: true, wallNow: Date.UTC(2027, 0, 10, 12), addressOf: (id) => id };
const around = (more: Partial<PlanAround> = {}): PlanAround => ({ revision: 7, events: [event()], further: 0, stock: null, ...more });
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

  it("and every five minutes while the page stays in front, whether the last answer came or not", () => {
    const read = after(looked(0), given);
    expect(read.waits).toEqual([300_000]);
    const again = after(looked(0), given, waited);
    expect(again.asks.map(({ request, tries, fresh }) => [request, tries, fresh])).toEqual([[1, 1, false], [2, 1, false]]);
    expect(again.state.known).toEqual(around());
    // Told that they may not have it, it does not go on asking.
    expect(after(looked(0), answered(refused(404, "PLAN_NOT_FOUND"))).waits).toEqual([]);
  });

  it("asks twice more where no answer comes, says nothing of it, and asks again at the next look", () => {
    const { state, asks, waits } = after(looked(), answered(LOST), waited, answered(refused(500, "INTERNAL_ERROR")), waited, answered(LOST));
    expect([asks.map(({ tries }) => tries), waits]).toEqual([[1, 2, 3], [5_000, 30_000, 300_000]]);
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
    // The new token stays asked for where no answer comes in between.
    expect(after(looked(), answered(refused(401, "UNAUTHORIZED")), answered(LOST), waited).asks.map(({ fresh, tries }) => [fresh, tries])).toEqual([[false, 1], [true, 1], [true, 2]]);
    expect(after(looked(), answered({ kind: "no-token", signedOut: false })).waits).toEqual([5_000]);
  });

  it("takes no answer to a question that it has put again, and none that it cannot read", () => {
    const old = after(looked(), answered(LOST), waited, () => ({ type: "answered", request: 1, at: 0, answer: answer(200, { data: around() }) }));
    expect(old.state.known).toBeNull();
    for (const wrong of [{}, { data: null }, { data: { events: [{ id: "x" }], stock: null } }]) expect(after(looked(), answered(answer(200, wrong))).state).toMatchObject({ known: null, ask: null, waits: false });
    // It was not read by that, so the next look asks again.
    expect(after(looked(0), answered(answer(200, {}), 1), looked(2)).asks).toHaveLength(2);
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
const said = (its: PlanBrief | null, more: Partial<PlanAroundEvent> = {}): readonly string[] => diaryOf(around({ events: [event(more)] }), its, {}, null, HERE).events[0]?.clashes ?? ["no event"];

describe("what is said of it", () => {
  it("each time that a room is kept, by the venue's own clock, and whether it is only held", () => {
    const { events } = diaryOf(around({ events: [event({ booked: [
      kept("2027-06-30T08:00:00.000Z", "2027-06-30T23:00:00.000Z"),
      kept("2027-07-01T08:00:00.000Z", "2027-07-01T11:30:00.000Z", { isConfirmed: false, isThisRoom: false, roomName: "Saloon", roomSlug: "saloon" }),
      kept("2027-07-01T13:00:00.000Z", "2027-07-02T00:00:00.000Z"),
      kept("2027-07-03T13:00:00.000Z", "2027-07-05T09:00:00.000Z"),
    ] })] }), null, {}, null, HERE);
    expect(events[0]?.booked).toEqual([
      { room: "Grand Hall", when: "Wednesday 30 June 2027, 09:00 to midnight", held: null, isThisRoom: true },
      { room: "Saloon", when: "Thursday 1 July 2027, 09:00 to 12:30", held: "Held, not confirmed yet", isThisRoom: false },
      { room: "Grand Hall", when: "Thursday 1 July 2027, 14:00 to 01:00 the next day", held: null, isThisRoom: true },
      { room: "Grand Hall", when: "Saturday 3 July 2027, 14:00 to Monday 5 July 2027, 10:00", held: null, isThisRoom: true },
    ]);
  });

  it("a plan that is for another day", () => {
    expect(said(brief({ date: "2027-01-15" }, { time: "18:00" }))).toEqual(["This plan is for Friday 15 January 2027. The venue’s diary has no room for the event on that day."]);
    expect(said(brief({ date: "2027-01-14" }))).toEqual([]);
    // An evening that ends after midnight is not the next day's, and what stands on that day is not measured by it.
    const evening = { booked: [kept("2027-01-14T18:00:00.000Z", "2027-01-15T02:00:00.000Z")] };
    expect(said(brief({ date: "2027-01-15" }, { time: "18:00", finish: "23:00" }), evening)).toEqual(["This plan is for Friday 15 January 2027. The venue’s diary has no room for the event on that day."]);
    expect(said(brief({ date: "2027-01-14" }, { time: "18:00", finish: "23:00" }), evening)).toEqual([]);
    // One that is kept for several days has every one of them.
    const days = { booked: [kept("2027-01-14T18:00:00.000Z", "2027-01-16T09:00:00.000Z")] };
    expect(["2027-01-14", "2027-01-15", "2027-01-16"].map((date) => said(brief({ date }), days))).toEqual([[], [], []]);
    expect(said(brief({ date: "2027-01-17" }), days)).toHaveLength(1);
  });

  it("an activity that begins before its room is theirs, or goes on after", () => {
    expect(said(brief({}, { time: "13:30" }))).toEqual(["Dinner in the Grand Hall begins at 13:30. The room is booked from 14:00."]);
    expect(said(brief({}, { time: "14:30", setup: "12:00" }))).toEqual(["Dinner in the Grand Hall begins at 12:00, with its setting up. The room is booked from 14:00."]);
    expect(said(brief({}, { time: "18:00", finish: "23:30" }))).toEqual(["Dinner in the Grand Hall goes on until 23:30. The room is booked until 23:00."]);
    expect(said(brief({}, { time: "18:00", finish: "00:30" }))).toEqual(["Dinner in the Grand Hall goes on until 00:30. The room is booked until 23:00."]);
    expect(said(brief({}, { time: "23:15" }))).toEqual(["Dinner in the Grand Hall begins at 23:15. The room is booked until 23:00."]);
    expect(said(brief({}, { time: "23:30", setup: "23:15", finish: "23:45" }))).toEqual(["Dinner in the Grand Hall begins at 23:15, with its setting up. The room is booked until 23:00."]);
    expect(said(brief({}, { time: "13:30" }), { booked: [kept("2027-01-14T14:00:00.000Z", "2027-01-14T23:00:00.000Z", { isConfirmed: false })] }))
      .toEqual(["Dinner in the Grand Hall begins at 13:30. The room is held from 14:00."]);
  });

  it("by the venue's own clock in summer too", () => {
    const summer = { booked: [kept("2027-07-01T13:00:00.000Z", "2027-07-01T22:00:00.000Z")] };
    expect(said(brief({ date: "2027-07-01" }, { time: "14:00", finish: "23:00" }), summer)).toEqual([]);
    expect(said(brief({ date: "2027-07-01" }, { time: "13:30" }), summer)).toEqual(["Dinner in the Grand Hall begins at 13:30. The room is booked from 14:00."]);
  });

  it("one after midnight by the end of that night, and not by the beginning of the day before it", () => {
    const night = { booked: [kept("2027-01-14T14:00:00.000Z", "2027-01-15T00:00:00.000Z")] };
    expect(said(brief({}, { use: "Carriages", time: "00:30" }), night)).toEqual(["Carriages in the Grand Hall begins at 00:30. The room is booked until midnight."]);
    expect(said(brief({}, { time: "19:00", finish: "00:00" }), night)).toEqual([]);
    expect(said(brief({}, { use: "Disco", time: "00:15", finish: "01:30" }), { booked: [kept("2027-01-14T14:00:00.000Z", "2027-01-15T01:00:00.000Z")] }))
      .toEqual(["Disco in the Grand Hall goes on until 01:30. The room is booked until 01:00."]);
    // One of the early morning is that morning's.
    expect(said(brief({}, { use: "Deliveries", time: "06:30" }), night)).toEqual(["Deliveries in the Grand Hall begins at 06:30. The room is booked from 14:00."]);
  });

  it("two times of one room that touch as one, and otherwise the nearer of them", () => {
    const touching = { booked: [kept("2027-01-14T08:00:00.000Z", "2027-01-14T14:00:00.000Z"), kept("2027-01-14T14:00:00.000Z", "2027-01-14T23:00:00.000Z")] };
    expect(said(brief({}, { time: "12:00", finish: "22:00" }), touching)).toEqual([]);
    expect(said(brief({}, { time: "18:00", finish: "23:30" }), touching)).toEqual(["Dinner in the Grand Hall goes on until 23:30. The room is booked until 23:00."]);
    const apart = { booked: [kept("2027-01-14T09:00:00.000Z", "2027-01-14T12:00:00.000Z"), kept("2027-01-14T14:00:00.000Z", "2027-01-14T23:00:00.000Z")] };
    expect(said(brief({}, { time: "23:30" }), apart)).toEqual(["Dinner in the Grand Hall begins at 23:30. The room is booked until 23:00."]);
    expect(said(brief({}, { time: "08:30", finish: "10:00" }), apart)).toEqual(["Dinner in the Grand Hall begins at 08:30. The room is booked from 09:00."]);
  });

  it("a room that is kept twice, with a gap: it is not said to end where it begins again", () => {
    const apart = { booked: [kept("2027-01-14T09:00:00.000Z", "2027-01-14T12:00:00.000Z"), kept("2027-01-14T14:00:00.000Z", "2027-01-14T23:00:00.000Z")] };
    expect(said(brief({}, { use: "Lunch", time: "11:00", finish: "13:00" }), apart)).toEqual(["Lunch in the Grand Hall goes on until 13:00. The room is booked until 12:00, and again from 14:00."]);
    expect(said(brief({}, { time: "13:00", finish: "22:00" }), apart)).toEqual(["Dinner in the Grand Hall begins at 13:00. The room is booked from 14:00, and before that until 12:00."]);
  });

  it("the day of a time that is kept only where it is not the plan's own", () => {
    const whens = (its: PlanBrief | null): readonly (readonly string[])[] => diaryOf(around({ events: [event({ booked: [kept("2027-01-13T14:00:00.000Z", "2027-01-13T18:00:00.000Z"), kept("2027-01-14T14:00:00.000Z", "2027-01-15T01:00:00.000Z")] })] }), its, {}, null, HERE).events.map(({ booked }) => booked.map(({ when }) => when));
    expect(whens(brief({}))).toEqual([["Wednesday 13 January 2027, 14:00 to 18:00", "14:00 to 01:00 the next day"]]);
    for (const its of [null, brief({ date: "" })]) expect(whens(its)).toEqual([["Wednesday 13 January 2027, 14:00 to 18:00", "Thursday 14 January 2027, 14:00 to 01:00 the next day"]]);
  });

  it("to whoever has the plan, that the venue's diary has the event no more, and whom they ask; to nobody else", () => {
    const over = (about: Parameters<typeof diaryOf>[3]): unknown => { const [one] = diaryOf(around({ events: [event({ isCalledOff: true })] }), brief({}), {}, about, HERE).events; return [one?.over, one?.overAsks]; };
    const venue = { name: "The venue" } as NonNullable<Parameters<typeof diaryOf>[3]>["venue"];
    expect(over({ reader: "owner", venue })).toEqual(["The venue’s diary says this event is no longer going ahead.", "Ask them before you plan further."]);
    for (const reader of ["venue", "platform"] as const) expect(over({ reader, venue })).toEqual(["The diary says this event is no longer going ahead.", null]);
  });

  it("time that is only held, where the rest is booked", () => {
    const more = { booked: [kept("2027-01-14T14:00:00.000Z", "2027-01-14T23:00:00.000Z"), kept("2027-01-14T23:00:00.000Z", "2027-01-15T01:00:00.000Z", { isConfirmed: false })] };
    expect(said(brief({}, { time: "18:00", finish: "22:30" }), more)).toEqual([]);
    expect(said(brief({}, { time: "20:00", finish: "00:30" }), more)).toEqual(["Dinner in the Grand Hall goes on until 00:30. The room is booked until 23:00, and held until 01:00."]);
    expect(said(brief({}, { time: "20:00", finish: "01:30" }), more)).toEqual(["Dinner in the Grand Hall goes on until 01:30. The room is held until 01:00."]);
    const early = { booked: [kept("2027-01-14T10:00:00.000Z", "2027-01-14T14:30:00.000Z", { isConfirmed: false }), kept("2027-01-14T14:00:00.000Z", "2027-01-14T23:00:00.000Z")] };
    expect(said(brief({}, { time: "18:00", setup: "11:00" }), early)).toEqual(["Dinner in the Grand Hall begins at 11:00, with its setting up. The room is booked from 14:00, and held from 10:00."]);
  });

  it("a room of theirs that the diary does not have for the event on that day, once", () => {
    expect(said(brief({}, { room: "saloon", use: "Drinks", time: "17:00" }, { room: "saloon", use: "Speeches" }, { time: "18:00" })))
      .toEqual(["Drinks in the Saloon: the venue’s diary does not have that room for the event on that day."]);
    // Kept for the event, and on another day.
    const other = { booked: [kept("2027-01-13T14:00:00.000Z", "2027-01-13T23:00:00.000Z"), kept("2027-01-14T14:00:00.000Z", "2027-01-14T23:00:00.000Z", { isThisRoom: false, roomName: "Robert Adam Room", roomSlug: "robert-adam-room" })] };
    expect(said(brief({}, { time: "18:00" }, { room: "robert-adam", time: "16:00" }), other)).toEqual(["Dinner in the Grand Hall: the venue’s diary does not have that room for the event on that day."]);
    // Whoever has the whole house needs no room by its name.
    expect(said(brief({ exclusive: true }, { room: "saloon", time: "17:00" }))).toEqual([]);
  });

  it("nothing where the times agree, to the minute, and over midnight", () => {
    expect(said(brief({}, { time: "14:00", finish: "23:00" }, { setup: "14:00", time: "18:00" }, { time: "23:00" }))).toEqual([]);
    const late = { booked: [kept("2027-01-14T14:00:00.000Z", "2027-01-15T01:00:00.000Z")] };
    expect(said(brief({}, { time: "22:00", finish: "01:00" }, { time: "00:30" }, { time: "00:15", finish: "01:00" }), late)).toEqual([]);
    expect(said(brief({}, { time: "22:00", finish: "01:30" }), late)).toEqual(["Dinner in the Grand Hall goes on until 01:30. The room is booked until 01:00."]);
    // Either of two times will do.
    expect(said(brief({}, { time: "10:00", finish: "11:00" }), { booked: [kept("2027-01-14T09:00:00.000Z", "2027-01-14T12:00:00.000Z"), kept("2027-01-14T14:00:00.000Z", "2027-01-14T23:00:00.000Z")] })).toEqual([]);
  });

  it("nothing of a room that no diary keeps, of an activity without a time, of a plan without a day or an event nobody has booked", () => {
    expect(said(brief({}, { room: "foyer", time: "09:00" }, { time: "" }))).toEqual([]);
    expect(said(brief({ date: "" }, { time: "09:00" }))).toEqual([]);
    expect(said(brief({ date: "2027-03-01" }, { time: "09:00" }), { booked: [] })).toEqual([]);
    expect(said(null)).toEqual([]);
  });

  it("nothing of what may stand beyond the times that one answer holds", () => {
    const many = { booked: Array.from({ length: 200 }, (_, day) => kept(new Date(Date.UTC(2026, 10, 1 + day, 14)).toISOString(), new Date(Date.UTC(2026, 10, 1 + day, 23)).toISOString())) };
    expect(said(brief({ date: "2027-10-14" }, { time: "18:00" }), many)).toEqual([]);
    expect(said(brief({ date: "2026-11-05" }, { room: "saloon", time: "18:00" }, { time: "13:00" }), many)).toEqual(["Dinner in the Grand Hall begins at 13:00. The room is booked from 14:00."]);
  });

  it("an event that no longer goes ahead, first of all, and no times that would not agree with it", () => {
    const { events } = diaryOf(around({ events: [event({ isCalledOff: true, booked: [kept("2027-01-20T14:00:00.000Z", "2027-01-20T23:00:00.000Z")] }), event()] }), brief({}, { time: "13:00" }), {}, null, HERE);
    // Where there are several it says of which.
    expect(events.map(({ over, clashes }) => [over, clashes.length])).toEqual([["Reid wedding: The diary says this event is no longer going ahead.", 0], [null, 1]]);
    expect(diaryOf(around({ events: [event({ isCalledOff: true })] }), brief({}), {}, null, HERE).events[0]?.over).toBe("The diary says this event is no longer going ahead.");
  });

  it("no more than three of them, and how many more there are", () => {
    const four = brief({}, ...["09:00", "10:00", "11:00", "12:00"].map((time) => ({ time })));
    expect(said(four).slice(3)).toEqual(["1 more of the plan’s times or rooms does not agree with the diary."]);
    // Of several events there are three in all, and each says whose it is.
    const { events } = diaryOf(around({ events: [event({ booked: [kept("2027-01-14T11:30:00.000Z", "2027-01-14T23:00:00.000Z")] }), event({ id: OTHER, name: "The dance" })] }), brief({}, { time: "11:00" }, { time: "11:15", use: "Lunch" }), {}, null, HERE);
    expect(events.map(({ clashes }) => clashes)).toEqual([
      ["Reid wedding: Dinner in the Grand Hall begins at 11:00. The room is booked from 11:30.", "Reid wedding: Lunch in the Grand Hall begins at 11:15. The room is booked from 11:30."],
      ["The dance: Dinner in the Grand Hall begins at 11:00. The room is booked from 14:00.", "1 more of the plan’s times or rooms does not agree with the diary."],
    ]);
    expect(diaryOf(around({ events: [event(), event({ id: OTHER, name: "The dance" })] }), four, {}, null, HERE).events.map(({ clashes }) => clashes.length)).toEqual([4, 0]);
  });

  it("of two events that both go ahead, nothing of one that the other has: a plan may be for both", () => {
    const saloon = { isThisRoom: false, roomName: "Saloon", roomSlug: "saloon" };
    const of = (its: PlanBrief, ...events: readonly Partial<PlanAroundEvent>[]): readonly (readonly string[])[] =>
      diaryOf(around({ events: events.map((more, index) => event(index === 0 ? more : { id: OTHER, name: "The dance", ...more })) }), its, {}, null, HERE).events.map(({ clashes }) => clashes);
    const both = brief({}, { room: "saloon", use: "Drinks", time: "17:00" }, { time: "18:00", finish: "23:00" });
    const upstairs = { booked: [kept("2027-01-14T16:00:00.000Z", "2027-01-14T19:00:00.000Z", saloon)] };
    // Each has one of the two rooms.
    expect(of(both, {}, upstairs)).toEqual([[], []]);
    // The other is another day's.
    expect(of(both, { booked: [kept("2027-01-14T14:00:00.000Z", "2027-01-14T23:00:00.000Z"), ...upstairs.booked] }, { booked: [kept("2027-01-13T14:00:00.000Z", "2027-01-13T23:00:00.000Z")] })).toEqual([[], []]);
    // Neither is on its day.
    expect(of(brief({ date: "2027-01-20" }, { time: "18:00" }), {}, upstairs).map((one) => one.length)).toEqual([1, 1]);
    // One has the room for all of it, or for more of it than none: that one says what is wrong.
    expect(of(brief({}, { time: "13:00" }), {}, { booked: [kept("2027-01-14T12:00:00.000Z", "2027-01-14T23:00:00.000Z")] })).toEqual([[], []]);
    expect(of(brief({}, { time: "13:00" }), {}, upstairs)).toEqual([["Reid wedding: Dinner in the Grand Hall begins at 13:00. The room is booked from 14:00."], []]);
    // Whoever has the whole house has every room, and that says nothing of the times of this one.
    expect(of(brief({ exclusive: true }, { time: "13:00" }), {}, upstairs)).toEqual([["Reid wedding: Dinner in the Grand Hall begins at 13:00. The room is booked from 14:00."], []]);
    // One that no longer goes ahead has nothing for the other.
    expect(of(both, {}, { ...upstairs, isCalledOff: true })).toEqual([["Reid wedding: Drinks in the Saloon: the venue’s diary does not have that room for the event on that day."], []]);
  });

  it("and nothing of an event whose clock this device does not know", () => {
    expect(diaryOf(around({ events: [event({ timeZone: "Europe/Nowhere" }), event({ id: OTHER })] }), brief({}, { time: "11:00" }), {}, null, HERE).events.map(({ id }) => id)).toEqual([OTHER]);
  });

  it("how many more events have this plan, where more do than are told here", () => {
    expect([0, 1, 1_250].map((further) => diaryOf(around({ further }), null, {}, null, HERE).further)).toEqual([null, "1 more event in the diary has this plan.", "1,250 more events in the diary have this plan."]);
  });

  it("the event's other layouts, each with its room, how it stands and an address of its own", () => {
    const { events } = diaryOf(around({ events: [event({ layouts: [
      { id: OTHER, name: "Theatre", roomName: "Grand Hall", reviewStatus: "changes_requested", opensHere: true }, { id: EVENT, name: "Drinks", roomName: "Saloon", reviewStatus: "draft", opensHere: false },
    ] })] }), null, {}, null, { ...HERE, addressOf: (id, opensHere) => `${opensHere ? "/studio/?plan=" : "/plan/"}${id}` });
    expect(events[0]?.layouts).toEqual([
      { id: OTHER, name: "Theatre", detail: "Grand Hall · Changes asked for", address: `/studio/?plan=${OTHER}` },
      { id: EVENT, name: "Drinks", detail: "Saloon · Not sent yet · Opens in the earlier planner", address: `/plan/${EVENT}` },
    ]);
  });

  it("only what the plan has more of than the hall can use, and nothing of a piece that nobody has counted", () => {
    const stock = [{ assetDefinitionId: CHAIR, name: "Chiavari chair", usable: 120 }], short = (counts: Readonly<Record<string, number>>, of: PlanAround["stock"] = stock, events = [event()]): readonly string[] => diaryOf(around({ events, stock: of }), null, counts, null, HERE).short;
    expect(short({ [CHAIR]: 1_140, other: 9 })).toEqual(["Chiavari chair: this plan uses 1,140. The hall has 120 for this booking, and other events may need some of them."]);
    // The room of this plan is not kept: what is hired for a time is not in the number.
    for (const events of [[], [event({ booked: [] })], [event({ booked: [kept("2027-01-14T14:00:00.000Z", "2027-01-14T23:00:00.000Z", { isThisRoom: false })] })]]) {
      expect(short({ [CHAIR]: 140 }, stock, events)).toEqual(["Chiavari chair: this plan uses 140. The hall has 120, and other events may need some of them."]);
    }
    expect(short({ [CHAIR]: 120 })).toEqual([]);
    expect(short({ [CHAIR]: 140 }, null)).toEqual([]);
    expect(short({})).toEqual([]);
  });
});
