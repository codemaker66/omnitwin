import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BringAlongInput, BroughtAlong, DayLeftBehind, HeldDays, PlaceInBooking } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { useLeftBehind, type LeftBehind } from "../useLeftBehind.js";

// ---------------------------------------------------------------------------
// What is still left behind after a second move, a press and a refusal (T-948),
// where the hall is held for one day or for several. The whole page is in
// DiaryBoardPage.left-behind.test.tsx; these are the days themselves.
// ---------------------------------------------------------------------------

const { bringMock } = vi.hoisted(() => ({ bringMock: vi.fn() }));
vi.mock("../../../../api/diary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/diary.js")>(), bringDatesAlong: bringMock,
}));

const GRANT = "b1";
const days = (from: string, to = from): HeldDays => ({ from, to });
const at = (nth: number, of: number): PlaceInBooking => ({ nth, of });
const deal = (day: string, place = at(1, 1), id = "d1") => ({ id, title: "Grant wedding", day, place, mayBring: true });
const enquiry = (day: string, place = at(1, 1)) => ({ id: "e1", name: "Ailsa Grant", day, place, mayBring: true });
const proposal = (madeFor: string, heldOn: HeldDays, id = "p1") =>
  ({ id, title: "A spring wedding", clientName: "Ailsa Grant", status: "sent", sentAt: null, madeFor, heldOn: [heldOn] });
const left = (held: HeldDays, over: Partial<DayLeftBehind> = {}): DayLeftBehind => ({ held, enquiries: [], deals: [], proposals: [], showing: [], ...over });

/** The board's booking from its first day to its last, 14:00 to 20:00. */
const times = (held: HeldDays) => ({ startsAt: `${held.from}T14:00:00.000Z`, endsAt: `${held.to}T20:00:00.000Z` });

const onDone = vi.fn();
const onMovedAgain = vi.fn();
const open = () => renderHook(() => useLeftBehind(onDone, onMovedAgain)).result;
type Result = ReturnType<typeof open>;

function move(result: Result, held: HeldDays, told: DayLeftBehind | null | undefined, id = GRANT): boolean {
  let says = false;
  act(() => { says = result.current.landed({ bookingId: id, title: "Grant wedding", ...times(held) }, told); });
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
async function press(result: Result, asked: BringAlongInput, answer: BroughtAlong | ApiError): Promise<void> {
  if (answer instanceof ApiError) bringMock.mockRejectedValueOnce(answer); else bringMock.mockResolvedValueOnce(answer);
  await act(async () => { result.current.bring(asked); await Promise.resolve(); });
}

const SAT = "2027-03-13", FRI = "2027-03-12", THU = "2027-03-11";
const ask = (held: HeldDays, to: string): BringAlongInput => ({ held, from: SAT, to, enquiryIds: ["e1"], dealIds: ["d1"] });

beforeEach(() => { bringMock.mockReset(); onDone.mockReset(); onMovedAgain.mockReset(); });
afterEach(cleanup);

describe("a second move of the same booking", () => {
  it("still names what the first left, for the day it says, where the answer to the second names nothing", () => {
    const result = open();
    expect(move(result, days(FRI), left(days(FRI), { enquiries: [enquiry(SAT)], deals: [deal(SAT)] }))).toBe(true);
    expect(move(result, days(THU), null)).toBe(true);
    expect([now(result).held, named(result)]).toEqual([days(THU), [`e1 ${SAT}`, `d1 ${SAT}`]]);
  });

  it("does so with an API that tells nothing, and where the second answer comes before the page is drawn", () => {
    const result = open();
    act(() => {
      result.current.landed({ bookingId: GRANT, title: "Grant wedding", ...times(days(FRI)) }, left(days(FRI), { deals: [deal(SAT)] }));
      expect(result.current.landed({ bookingId: GRANT, title: "Grant wedding", ...times(days(THU)) }, undefined)).toBe(true);
    });
    expect([now(result).held, named(result)]).toEqual([days(THU), [`d1 ${SAT}`]]);
  });

  it("goes when the booking is back where it was, and stays gone", () => {
    const result = open();
    move(result, days(FRI), left(days(FRI), { deals: [deal(SAT)], proposals: [proposal(SAT, days(FRI))] }));
    expect(move(result, days(SAT), null)).toBe(false);
    expect(result.current.notice).toBeNull();
  });

  it("is not taken for a return where the wedding would stand on the day of the setting up", () => {
    // Friday and Saturday, the wedding on Saturday. Moved a week on, then to Saturday and Sunday: the 13th is held again, as the first of two.
    const result = open();
    move(result, days("2027-03-19", "2027-03-20"), left(days("2027-03-19", "2027-03-20"), { deals: [deal(SAT, at(2, 2))] }));
    move(result, days(SAT, "2027-03-14"), null);
    expect(named(result)).toEqual([`d1 ${SAT}`]);
    expect(now(result).left?.deals[0]?.place).toEqual(at(2, 2));
    // And back where it stood at first.
    expect(move(result, days(FRI, SAT), null)).toBe(false);
  });

  it("keeps the place that a record had at first, but goes by its new date where that has been changed since", () => {
    const result = open();
    const first = days("2027-03-19", "2027-03-20"), second = days("2027-03-26", "2027-03-27");
    move(result, first, left(first, { deals: [deal(SAT, at(2, 2)), deal(SAT, at(2, 2), "d2")] }));
    move(result, second, left(second, { deals: [deal(SAT, at(1, 2)), deal("2027-03-20", at(2, 2), "d2")] }));
    expect(now(result).left?.deals.map(({ id, day, place }) => [id, day, place.nth])).toEqual([["d1", SAT, 2], ["d2", "2027-03-20", 2]]);
  });

  it("goes by the second answer for the proposals, which names every one that is out of date", () => {
    const result = open();
    move(result, days(FRI), left(days(FRI), { deals: [deal(SAT)], proposals: [proposal(SAT, days(FRI))] }));
    move(result, days(THU), left(days(THU), { proposals: [proposal(SAT, days(THU), "p2")] }));
    expect(named(result)).toEqual([`d1 ${SAT}`, `p2 ${SAT}`]);
    // Told nothing, it says of the first where the hall is held now.
    move(result, days(FRI), undefined);
    expect(now(result).left?.proposals.map(({ id, heldOn }) => [id, heldOn])).toEqual([["p2", [days(FRI)]]]);
  });

  it("lets a change that moved nothing leave the notice as it is", () => {
    const result = open();
    move(result, days(FRI), left(days(FRI), { deals: [deal(SAT)] }));
    expect(move(result, days(FRI), undefined)).toBe(false);
    expect(named(result)).toEqual([`d1 ${SAT}`]);
  });
});

describe("after a press", () => {
  it("drops what came along with the proposal that shows its date, and what is on a day of its own", async () => {
    const result = open();
    const showing = [{ proposalId: "p1", title: "A spring wedding", sentAt: null, record: "deal" as const, recordId: "d1" }];
    move(result, days(FRI), left(days(FRI), { enquiries: [enquiry(SAT)], deals: [deal(SAT)], proposals: [proposal(SAT, days(FRI)), proposal(SAT, days(FRI), "p2")], showing }));
    await press(result, ask(days(FRI), FRI), { brought: { enquiryIds: [], dealIds: ["d1"] }, left: [{ record: "enquiry", id: "e1", why: "changed", date: "2027-04-01" }] });
    expect(named(result)).toEqual([`p2 ${SAT}`]);
    expect(now(result).left?.showing).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("is done, with its last words, once nothing is left", async () => {
    const result = open();
    move(result, days(FRI), left(days(FRI), { enquiries: [enquiry(SAT)], deals: [deal(SAT)] }));
    await press(result, ask(days(FRI), FRI), { brought: { enquiryIds: ["e1"], dealIds: ["d1"] }, left: [] });
    expect(result.current.notice).toBeNull();
    expect(onDone.mock.calls).toEqual([[GRANT, "The enquiry and the deal are now on Friday 12 March.", null]]);
  });
});

describe("a press that was refused because the booking stands elsewhere", () => {
  const refused = (held: HeldDays | null): ApiError => new ApiError(409, "moved", "BOOKING_MOVED_AGAIN", { held });
  const start = (): Result => {
    const result = open();
    move(result, days(FRI), left(days(FRI), { enquiries: [enquiry(SAT)], deals: [deal(SAT)], proposals: [proposal(SAT, days(FRI))] }));
    return result;
  };

  it("goes on from where it stands now", async () => {
    const result = start();
    await press(result, ask(days(FRI), FRI), refused(days(THU)));
    expect([now(result).held, named(result), onMovedAgain.mock.calls.length]).toEqual([days(THU), [`e1 ${SAT}`, `d1 ${SAT}`, `p1 ${SAT}`], 1]);
    expect(now(result).left?.proposals[0]?.heldOn).toEqual([days(THU)]);
  });

  it("offers nothing where it is back on the day, or on no day, and says so", async () => {
    for (const held of [days(SAT), null]) {
      const result = start();
      await press(result, ask(days(FRI), FRI), refused(held));
      expect([now(result).held, now(result).left, now(result).undo]).toEqual([held, null, null]);
      expect(now(result).failure).toContain("nothing was changed");
      cleanup();
    }
  });

  it("offers a day no more on which another booking of the event stands", async () => {
    const result = start();
    await press(result, ask(days(FRI), FRI), refused(days(FRI)));
    expect(now(result).left).toBeNull();
    expect(now(result).failure).toBe("Another booking of this event stands on Saturday 13 March, so nothing was changed.");
  });
});
