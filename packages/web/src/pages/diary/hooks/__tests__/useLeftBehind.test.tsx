import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BringAlongInput, BroughtAlong, DayLeftBehind, HeldDays } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { offersOf } from "../../../../components/dashboard/moved-date-words.js";
import { ANSWERS, HALL_REFUSED } from "../../../../test/moved-date-answers.js";
import { noticeSpoken, useLeftBehind, type LeftBehind } from "../useLeftBehind.js";

// ---------------------------------------------------------------------------
// What is still asked after a second move, a press, the person's word and a
// refusal (T-948). The whole page is in DiaryBoardPage.left-behind.test.tsx;
// these are the days themselves. ANSWERS is what the API really answered.
// ---------------------------------------------------------------------------

const { bringMock } = vi.hoisted(() => ({ bringMock: vi.fn() }));
vi.mock("../../../../api/diary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/diary.js")>(), bringDatesAlong: bringMock,
}));

const HALL = "b1", SALOON = "b2";
const SUN = "2027-03-14", SAT = "2027-03-13", FRI = "2027-03-12", THU = "2027-03-11";
const days = (from: string, to = from): HeldDays => ({ from, to });
const SETUP_AND_WEDDING = days(FRI, SAT), WEEKEND = days(SAT, SUN);
const [ENQUIRY = ""] = ANSWERS.friday.enquiries.map(({ id }) => id), [DEAL = ""] = ANSWERS.friday.deals.map(({ id }) => id), [PROPOSAL = ""] = ANSWERS.friday.proposals.map(({ id }) => id);
const deal = (day: string, id = DEAL) => ({ id, title: "Grant wedding", day, mayBring: true });
const left = (held: HeldDays, over: Partial<DayLeftBehind> = {}): DayLeftBehind => ({ held, eventDays: [held], enquiries: [], deals: [], proposals: [], showing: [], ...over });

/** The board's booking from its first day to its last, 14:00 to 20:00. */
const times = (held: HeldDays) => ({ startsAt: `${held.from}T14:00:00.000Z`, endsAt: `${held.to}T20:00:00.000Z` });

const onDone = vi.fn();
const onMovedAgain = vi.fn();
const open = () => renderHook(() => useLeftBehind(onDone, onMovedAgain)).result;
type Result = ReturnType<typeof open>;

/** A move from the one to the other, as the page tells it. */
function move(result: Result, was: HeldDays, held: HeldDays, told: DayLeftBehind | null | undefined, bookingId = HALL): boolean {
  let says = false;
  act(() => { says = result.current.landed({ bookingId, title: "Grant wedding", ...times(held), stood: times(was) }, told); });
  return says;
}
const now = (result: Result): NonNullable<LeftBehind["notice"]> => {
  if (result.current.notice === null) throw new Error("no notice");
  return result.current.notice;
};
const named = (result: Result): string[] => {
  const standing = now(result).left;
  return standing === null ? [] : [...standing.enquiries, ...standing.deals].map(({ id, day }) => `${id} ${day}`).concat(standing.proposals.map(({ id, madeFor }) => `${id} ${madeFor}`));
};
const ALL_ON_SAT = [`${ENQUIRY} ${SAT}`, `${DEAL} ${SAT}`, `${PROPOSAL} ${SAT}`];
/** The days that the person is given to choose from. */
const choices = (result: Result): readonly (readonly string[])[] => { const standing = now(result).left; return standing === null ? [] : offersOf(standing).map((offer) => offer.days); };
const ask = (eventDays: HeldDays[], to: string): BringAlongInput => ({ eventDays, from: SAT, to, enquiryIds: [ENQUIRY], dealIds: [DEAL] });
const BOTH: BroughtAlong = { brought: { enquiryIds: [ENQUIRY], dealIds: [DEAL] }, left: [] };
async function press(result: Result, asked: BringAlongInput, answer: BroughtAlong | ApiError): Promise<void> {
  if (answer instanceof ApiError) bringMock.mockRejectedValueOnce(answer); else bringMock.mockResolvedValueOnce(answer);
  await act(async () => { result.current.bring(asked); await Promise.resolve(); });
}
function right(result: Result): void {
  const standing = now(result).left;
  const [offer] = standing === null ? [] : offersOf(standing);
  if (offer === undefined) throw new Error("nothing is asked");
  act(() => { result.current.right(offer); });
}

beforeEach(() => { bringMock.mockReset(); onDone.mockReset(); onMovedAgain.mockReset(); });
afterEach(cleanup);

describe("the way back", () => {
  it("names nothing that is as it was before the first move, whatever the answer to the Undo names", () => {
    for (const [was, held, first, undone] of [[days(SAT), days(FRI), ANSWERS.friday, ANSWERS.fridayUndone], [SETUP_AND_WEDDING, WEEKEND, ANSWERS.dayOn, ANSWERS.dayOnUndone]] as const) {
      const result = open();
      expect(move(result, was, held, first)).toBe(true);
      expect(named(result)).toEqual(ALL_ON_SAT);
      expect(move(result, held, was, undone)).toBe(false);
      expect(result.current.notice).toBeNull();
      // And once more there and back.
      expect(move(result, was, held, first)).toBe(true);
      expect(move(result, held, was, undone)).toBe(false);
      cleanup();
    }
    // That this is the page's doing: the API names all three.
    expect(ANSWERS.dayOnUndone.enquiries.length + ANSWERS.dayOnUndone.deals.length + ANSWERS.dayOnUndone.proposals.length).toBe(3);
  });

  it("asks again for what was brought along before it, and not for the proposal, which is right again", async () => {
    const result = open();
    move(result, SETUP_AND_WEDDING, WEEKEND, ANSWERS.dayOn);
    await press(result, ask([WEEKEND], SUN), BOTH);
    expect(move(result, WEEKEND, SETUP_AND_WEDDING, ANSWERS.dayOnBroughtUndone)).toBe(true);
    expect([named(result), choices(result)]).toEqual([[`${ENQUIRY} ${SUN}`, `${DEAL} ${SUN}`], [[FRI, SAT]]]);
    expect(ANSWERS.dayOnBroughtUndone.proposals.map(({ madeFor }) => madeFor)).toEqual([SAT]);
  });

  it("asks for it too where the day it was brought to is one of the event's again, and for a version sent for that day", async () => {
    const was = days(FRI, SUN), held = days(SAT, "2027-03-15");
    const undone = (madeFor: string): DayLeftBehind =>
      ({ ...ANSWERS.dayOnBroughtUndone, held: was, eventDays: [was], proposals: ANSWERS.dayOnBroughtUndone.proposals.map((proposal) => ({ ...proposal, madeFor, heldOn: [was] })) });
    for (const [madeFor, proposals] of [[SAT, []], [SUN, [`${PROPOSAL} ${SUN}`]]] as const) {
      const result = open();
      move(result, was, held, { ...ANSWERS.dayOn, held, eventDays: [held] });
      await press(result, ask([held], SUN), BOTH);
      expect(move(result, held, was, undone(madeFor))).toBe(true);
      expect([named(result), choices(result)]).toEqual([[`${ENQUIRY} ${SUN}`, `${DEAL} ${SUN}`, ...proposals], [[FRI, SAT, SUN]]]);
      cleanup();
    }
  });

  it("names nothing where the first move had nothing to tell either", () => {
    const result = open();
    expect(move(result, days(FRI), days(SAT), ANSWERS.saloonOntoSaturday, SALOON)).toBe(false);
    expect(ANSWERS.saloonOffSaturday.deals).toHaveLength(1);
    expect(move(result, days(SAT), days(FRI), ANSWERS.saloonOffSaturday, SALOON)).toBe(false);
  });

  it("still names a record that is on no day of the event, which was wrong before the first move too", () => {
    const result = open();
    move(result, days(THU), days(FRI), left(days(FRI), { deals: [deal(SAT)] }));
    expect(move(result, days(FRI), days(THU), left(days(THU), { deals: [deal(SAT)] }))).toBe(true);
    expect(named(result)).toEqual([`${DEAL} ${SAT}`]);
  });

  it("is no way back for another venue's board, which starts afresh", () => {
    const result = open();
    move(result, SETUP_AND_WEDDING, WEEKEND, ANSWERS.dayOn);
    act(() => { result.current.clear(); });
    expect(result.current.notice).toBeNull();
    expect(move(result, WEEKEND, SETUP_AND_WEDDING, ANSWERS.dayOnUndone)).toBe(true);
  });
});

describe("a second move of the same booking", () => {
  it("goes by its answer, with the days as they are now", () => {
    const result = open();
    move(result, SETUP_AND_WEDDING, WEEKEND, ANSWERS.dayOn);
    expect(choices(result)).toEqual([[SAT, SUN]]);
    move(result, WEEKEND, days("2027-03-20", "2027-03-21"), ANSWERS.weekOn);
    expect([named(result), choices(result)]).toEqual([ALL_ON_SAT, [["2027-03-20", "2027-03-21"]]]);
  });

  it("names once what both answers name", () => {
    const result = open(), first = days(FRI, SUN), second = days(SAT, "2027-03-15");
    move(result, days(THU, SAT), first, { ...ANSWERS.dayOn, held: first, eventDays: [first] });
    move(result, first, second, { ...ANSWERS.dayOn, held: second, eventDays: [second] });
    expect(named(result)).toEqual(ALL_ON_SAT);
  });

  it("goes on asking what had no answer yet, where the booking has gone from that day no further", () => {
    const result = open();
    move(result, SETUP_AND_WEDDING, WEEKEND, ANSWERS.dayOn);
    expect(ANSWERS.dayOnLonger).toBeNull();
    expect(move(result, WEEKEND, days(SAT, "2027-03-15"), ANSWERS.dayOnLonger)).toBe(true);
    expect([named(result), choices(result)]).toEqual([ALL_ON_SAT, [[SAT, SUN, "2027-03-15"]]]);
  });

  it("does so with an API that tells nothing, and where the second answer comes before the page is drawn", () => {
    const result = open();
    act(() => {
      result.current.landed({ bookingId: HALL, title: "Grant wedding", ...times(days(FRI)), stood: times(days(SAT)) }, ANSWERS.friday);
      expect(result.current.landed({ bookingId: HALL, title: "Grant wedding", ...times(days(THU)), stood: times(days(FRI)) }, undefined)).toBe(true);
    });
    expect([now(result).held, named(result), choices(result)]).toEqual([days(THU), ALL_ON_SAT, [[THU]]]);
    expect(now(result).left?.proposals[0]?.heldOn).toEqual([days(THU)]);
  });

  it("names no more what the answer leaves out because it has another day by now", () => {
    const result = open();
    move(result, days(SAT), days(FRI), ANSWERS.friday);
    move(result, days(FRI), days(THU), left(days(THU), { deals: [deal("2027-03-20")] }));
    expect(named(result)).toEqual([`${DEAL} 2027-03-20`]);
  });

  it("lets a change that moved nothing leave the notice as it is", () => {
    const result = open();
    move(result, days(SAT), days(FRI), ANSWERS.friday);
    expect(move(result, days(FRI), days(FRI), undefined)).toBe(false);
    expect(named(result)).toEqual(ALL_ON_SAT);
  });
});

describe("the word that it is right as it is", () => {
  it("writes nothing, and is the last of it where nothing else is named", () => {
    const result = open();
    move(result, SETUP_AND_WEDDING, WEEKEND, ANSWERS.dayOn);
    right(result);
    expect(result.current.notice).toBeNull();
    expect([onDone.mock.calls, bringMock.mock.calls]).toEqual([[[HALL, "The enquiry and the deal stay on Saturday 13 March.", null]], []]);
  });

  it("is of that day alone: what says another is asked about still", () => {
    const result = open();
    move(result, SETUP_AND_WEDDING, WEEKEND, { ...ANSWERS.dayOn, deals: [deal(FRI)] });
    expect(noticeSpoken(now(result))).toContain("Which day is it now for the deal? Which day is it now for the enquiry?");
    act(() => { const offer = offersOf(now(result).left ?? ANSWERS.dayOn).find(({ from }) => from === SAT); if (offer !== undefined) result.current.right(offer); });
    expect([named(result), now(result).said]).toEqual([[`${DEAL} ${FRI}`], ["The enquiry stays on Saturday 13 March."]]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("is given for that move: a later one that leaves the day asks by the same rule", () => {
    const result = open();
    move(result, SETUP_AND_WEDDING, WEEKEND, ANSWERS.dayOn);
    right(result);
    expect(move(result, WEEKEND, days("2027-03-20", "2027-03-21"), ANSWERS.weekOn)).toBe(true);
    expect(named(result)).toEqual(ALL_ON_SAT);
  });
});

describe("two bookings of one event", () => {
  it("keeps the question of the one where the other's move has nothing to tell, and lets a refusal put the days right", async () => {
    const result = open();
    move(result, days(SAT), days(SUN), ANSWERS.hallToSunday);
    expect(choices(result)).toEqual([[FRI, SUN]]);
    expect(move(result, days(FRI), days(SAT), ANSWERS.saloonToSaturday, SALOON)).toBe(false);
    await press(result, ask([days(FRI), days(SUN)], SUN), new ApiError(409, "moved", "BOOKING_MOVED_AGAIN", HALL_REFUSED));
    expect([named(result), choices(result), now(result).held]).toEqual([ALL_ON_SAT, [[SAT, SUN]], days(SUN)]);
    expect(now(result).failure).toBe("The days of this event have changed since, so nothing was changed.");
    expect(onMovedAgain).toHaveBeenCalledTimes(1);
  });

  it("asks once for a record that both left, and is done with it everywhere at one press or one word", async () => {
    for (const settle of ["press", "word", "close"] as const) {
      const result = open();
      move(result, days(SAT), days(SUN), { ...ANSWERS.hallToSunday, proposals: [] });
      move(result, days(SAT), days(FRI), { ...left(days(FRI)), eventDays: [days(FRI), WEEKEND], enquiries: ANSWERS.friday.enquiries, deals: ANSWERS.friday.deals }, SALOON);
      expect([now(result).bookingId, result.current.waiting]).toEqual([SALOON, 0]);
      if (settle === "press") await press(result, ask([days(FRI), WEEKEND], SUN), BOTH);
      else if (settle === "word") right(result);
      else act(() => { result.current.close(); });
      expect(result.current.notice).toBeNull();
      cleanup();
    }
  });

  it("asks it for the first again where the second is taken back", () => {
    const result = open();
    move(result, days(SAT), days(SUN), left(days(SUN), { eventDays: [WEEKEND], deals: [deal(SAT)] }));
    move(result, days(SAT), days(FRI), left(days(FRI), { eventDays: [days(FRI), days(SUN)], deals: [deal(SAT)] }), SALOON);
    expect(now(result).bookingId).toBe(SALOON);
    move(result, days(FRI), days(SAT), null, SALOON);
    expect([now(result).bookingId, named(result)]).toEqual([HALL, [`${DEAL} ${SAT}`]]);
  });

  it("counts those that wait with something of their own", () => {
    const result = open();
    move(result, days(SAT), days(FRI), ANSWERS.friday);
    move(result, days(SAT), days(FRI), left(days(FRI), { deals: [deal(SAT, "another")] }), SALOON);
    expect(result.current.waiting).toBe(1);
  });
});

describe("after a press", () => {
  it("drops what came along with the proposal that shows its date, and what is on a day of its own", async () => {
    const result = open();
    const [proposal] = ANSWERS.friday.proposals;
    if (proposal === undefined) throw new Error("no proposal");
    const showing = [{ proposalId: PROPOSAL, title: "A spring wedding", sentAt: null, record: "deal" as const, recordId: DEAL }];
    move(result, days(SAT), days(FRI), { ...ANSWERS.friday, proposals: [proposal, { ...proposal, id: "p2" }], showing });
    await press(result, ask([days(FRI)], FRI), { brought: { enquiryIds: [], dealIds: [DEAL] }, left: [{ record: "enquiry", id: ENQUIRY, why: "changed", date: "2027-04-01" }] });
    expect(named(result)).toEqual([`p2 ${SAT}`]);
    expect(now(result).left?.showing).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("names no proposal for the day that the person chose", async () => {
    const result = open(), held = days(THU, SAT);
    move(result, days(SAT, "2027-03-15"), held, { ...ANSWERS.dayOnBroughtUndone, held, eventDays: [held], proposals: ANSWERS.dayOnBroughtUndone.proposals.map((proposal) => ({ ...proposal, heldOn: [held] })) });
    expect(named(result)).toEqual([`${ENQUIRY} ${SUN}`, `${DEAL} ${SUN}`, `${PROPOSAL} ${SAT}`]);
    await press(result, { ...ask([held], SAT), from: SUN }, BOTH);
    expect(result.current.notice).toBeNull();
    expect(onDone.mock.calls).toEqual([[HALL, "The enquiry and the deal are now on Saturday 13 March.", null]]);
  });

  it("stays to say which was left as it is and why, though nothing is asked any more", async () => {
    const result = open();
    move(result, days(SAT), days(FRI), { ...ANSWERS.friday, proposals: [] });
    await press(result, ask([days(FRI)], FRI), { brought: { enquiryIds: [ENQUIRY], dealIds: [] }, left: [{ record: "deal", id: DEAL, why: "not_open", date: null }] });
    expect([now(result).left, now(result).said]).toEqual([null, ["The enquiry is now on Friday 12 March.", "The deal was left as it is: it is no longer an open deal of this event."]]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("is done, with its last words, once nothing is left", async () => {
    const result = open();
    move(result, days(SAT), days(FRI), { ...ANSWERS.friday, proposals: [] });
    await press(result, ask([days(FRI)], FRI), BOTH);
    expect(result.current.notice).toBeNull();
    expect(onDone.mock.calls).toEqual([[HALL, "The enquiry and the deal are now on Friday 12 March.", null]]);
  });
});

describe("a press that was refused because the event is on other days", () => {
  const refused = (held: HeldDays | null): ApiError => new ApiError(409, "moved", "BOOKING_MOVED_AGAIN", { held, eventDays: held === null ? [] : [held] });
  const start = (): Result => {
    const result = open();
    move(result, days(SAT), days(FRI), ANSWERS.friday);
    return result;
  };

  it("goes on from where it stands now", async () => {
    const result = start();
    await press(result, ask([days(FRI)], FRI), refused(days(THU)));
    expect([now(result).held, named(result), choices(result), onMovedAgain.mock.calls.length]).toEqual([days(THU), ALL_ON_SAT, [[THU]], 1]);
    expect(now(result).left?.proposals[0]?.heldOn).toEqual([days(THU)]);
  });

  it("asks nothing where it is back on the day, or on no day, and says so", async () => {
    for (const held of [days(SAT), null]) {
      const result = start();
      await press(result, ask([days(FRI)], FRI), refused(held));
      expect([now(result).held, now(result).left, now(result).undo]).toEqual([held, null, null]);
      expect(now(result).failure).toContain("nothing was changed");
      cleanup();
    }
  });
});
