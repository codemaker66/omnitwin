import { describe, expect, it } from "vitest";
import { SCOTTISH_GANGWAY_GUIDANCE, type GangwayPlace, type GangwayPlaceDecision, type ReviewGangways } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { prepareFrozenPlan, type ProjectedFrozenPlan } from "../../../lib/hallkeeper-frozen-plan.js";
import { GANGWAY_PLATE_H, gangwayMarks, gangwayPlateWidth } from "../reviews/gangway-marks.js";
import { foundOf, gangwayPressRefused, gangwaysIn, layoutMovedOn, standingOf } from "../reviews/gangway-press.js";

const SNAPSHOT_ID = "00000000-0000-4000-8000-000000007005";
const KEY = "00000000-0000-4000-8000-00000000aaaa";
const OTHER_KEY = "00000000-0000-4000-8000-00000000bbbb";
const STOOD = "00000000-0000-4000-8000-00000000cccc";
const NEWER = "00000000-0000-4000-8000-00000000dddd";

const decision = (id: string, press?: string): GangwayPlaceDecision => ({
  id, decision: "approved", note: null, by: "Graham Hall", mine: press !== undefined, at: "2026-06-19T09:40:00.000Z", version: 2, widthM: 0.7, ...(press === undefined ? {} : { press }),
});
const place = (id: string, made: GangwayPlaceDecision | null, x = 3, z = 0): GangwayPlace => ({
  id, widthM: 0.7, guidance: SCOTTISH_GANGWAY_GUIDANCE, gangway: "the window wall", sides: [], decision: made,
  location: { kind: "segment", from: { x, z }, to: { x, z: z + 0.7 } },
});
const now = (...places: GangwayPlace[]): ReviewGangways => ({ snapshotId: SNAPSHOT_ID, version: 2, measured: true, mayDecide: true, withVenue: false, places });

describe("what a reading says of a press that had no answer", () => {
  const press = { key: KEY, places: [{ id: "a", seen: null }, { id: "b", seen: STOOD }] };
  it("is on record when every place has the key of the press", () => {
    expect(foundOf(press, now(place("a", decision(NEWER, KEY)), place("b", decision(NEWER, KEY))))).toBe("there");
  });
  it("is not on record when every place still has what the press was made over", () => {
    expect(foundOf(press, now(place("a", null), place("b", decision(STOOD))))).toBe("not there");
  });
  it.each([
    ["one has a newer decision", now(place("a", decision(NEWER)), place("b", decision(STOOD)))],
    ["one was decided again after the press", now(place("a", decision(NEWER, KEY)), place("b", decision(NEWER, OTHER_KEY)))],
    ["one is gone", now(place("a", null))],
  ])("cannot be told when %s", (_, reading) => { expect(foundOf(press, reading)).toBe("untold"); });
});

describe("what words about a press were said of", () => {
  it("is another thing once a decision, a place or the version is another", () => {
    const before = standingOf(now(place("a", null), place("b", decision(STOOD))), ["a", "b"]);
    expect(standingOf(now(place("b", decision(STOOD)), place("a", null), place("c", decision(NEWER))), ["a", "b"])).toBe(before);
    expect(standingOf(now(place("a", decision(NEWER)), place("b", decision(STOOD))), ["a", "b"])).not.toBe(before);
    expect(standingOf(now(place("b", decision(STOOD))), ["a", "b"])).not.toBe(before);
    expect(standingOf({ ...now(place("a", null), place("b", decision(STOOD))), snapshotId: NEWER }, ["a", "b"])).not.toBe(before);
  });
});

describe("a refusal", () => {
  const refused = (status: number, code: string, details?: unknown): ApiError => new ApiError(status, "The server's own sentence.", code, details);
  it("says that nothing was saved, whatever it was", () => {
    for (const failure of [new Error("x"), refused(401, "UNAUTHORIZED"), refused(403, "FORBIDDEN"), refused(429, "RATE_LIMITED"), refused(503, "SIGN_IN_UNAVAILABLE"), refused(400, "VALIDATION_ERROR"), refused(409, "RETRY")]) {
      expect(gangwayPressRefused(failure)).toContain("nothing was saved");
    }
  });
  it("is the server's own sentence where that names who decided or what is wrong", () => {
    for (const code of ["GANGWAY_DECIDED_SINCE", "GANGWAY_NOT_IN_LAYOUT", "IDEMPOTENCY_KEY_REUSED"]) expect(gangwayPressRefused(refused(409, code))).toBe("The server's own sentence.");
  });
  it("tells a layout that moved on from any other", () => {
    expect([refused(409, "SNAPSHOT_CONFLICT"), refused(409, "INVALID_TRANSITION"), refused(404, "NOT_FOUND")].map(layoutMovedOn)).toEqual([true, true, true]);
    expect([refused(409, "GANGWAY_DECIDED_SINCE"), refused(409, "RETRY"), refused(422, "SNAPSHOT_CONFLICT"), new Error("x")].map(layoutMovedOn)).toEqual([false, false, false, false]);
  });
  it("hands on the gangways only where it has them whole", () => {
    expect(gangwaysIn(refused(409, "GANGWAYS_UNDECIDED", now(place("a", null))))?.places).toHaveLength(1);
    expect(gangwaysIn(refused(409, "GANGWAYS_UNDECIDED", { places: [] }))).toBeNull();
    expect(gangwaysIn(new Error("x"))).toBeNull();
  });
});

describe("their marks on the plan", () => {
  const plan = (): ProjectedFrozenPlan => {
    const frozen = prepareFrozenPlan({ coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 10 }, { x: 0, z: 10 }], objects: [] });
    if (frozen.kind !== "saved") throw new Error("the plan did not draw");
    return frozen.plan;
  };
  it("cover the floor that the planner recorded, in the frame of the pieces", () => {
    const drawn = plan(), corners = [{ x: 9, z: 0 }, { x: 11, z: 0 }, { x: 11, z: 1.1 }, { x: 9, z: 1.1 }];
    const [mark] = gangwayMarks([{ ...place("gangway:zMin:g-1+wall:zMin", null), location: { kind: "polygon", points: corners } }], drawn);
    expect(mark).toMatchObject({ id: "gangway:zMin:g-1+wall:zMin", mark: "1", closed: true, points: corners.map(({ x, z }) => drawn.project({ x, y: z })) });
    expect(mark?.at.x).toBeCloseTo(drawn.project({ x: 10, y: 0.55 }).x);
  });
  it("are a line where the planner recorded one, as long as it is wide", () => {
    const drawn = plan();
    const [mark] = gangwayMarks([place("gangway:zMin:g-1+wall:zMin", null, 10, 4)], drawn);
    const [from, to] = mark?.points ?? [];
    if (mark === undefined || from === undefined || to === undefined) throw new Error("no mark");
    expect(Math.hypot(to.x - from.x, to.y - from.y)).toBeCloseTo(0.7 * drawn.pointsPerMetre);
    expect(from).toEqual(drawn.project({ x: 10, y: 4 }));
    expect(mark.at.x).toBeCloseTo(from.x);
    expect(mark.at.y).toBeCloseTo((from.y + to.y) / 2);
    expect(mark).toMatchObject({ mark: "1", closed: false, accepted: false });
  });
  it("are whole at the very wall, one for each place, each with its own answer", () => {
    const marks = gangwayMarks([place("gangway:zMin:g-1+wall:zMin", decision(NEWER), 0, 0), place("gangway:zMin:g-2+wall:zMin", null, 9, 0), place("gangway:xMax:g-3+wall:xMax", decision(NEWER), 20, 9.9)], plan());
    expect(marks.map(({ mark, accepted }) => [mark, accepted])).toEqual([["1a", true], ["1b", false], ["2", true]]);
    for (const { mark, at } of marks) {
      expect(at.x).toBeGreaterThan(gangwayPlateWidth(mark) / 2);
      expect(at.x).toBeLessThan(1000 - gangwayPlateWidth(mark) / 2);
      expect(at.y).toBeGreaterThan(GANGWAY_PLATE_H / 2);
      expect(at.y).toBeLessThan(600 - GANGWAY_PLATE_H / 2);
    }
  });
});
