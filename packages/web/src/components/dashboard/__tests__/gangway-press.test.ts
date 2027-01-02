import { describe, expect, it } from "vitest";
import { SCOTTISH_GANGWAY_GUIDANCE, plateBox, type GangwayPlace, type GangwayPlaceDecision, type ReviewGangways } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { prepareFrozenPlan, type ProjectedFrozenPlan } from "../../../lib/hallkeeper-frozen-plan.js";
import { GANGWAY_PLATE_H, gangwayMarks, gangwayPlateWidth } from "../../../lib/gangway-marks.js";
import { NOT_ON_RECORD, aboutTheOthers, foundOf, gangwayPressRefused, gangwaysIn, layoutMovedOn } from "../reviews/gangway-press.js";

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
    ["one that nobody had decided is gone", now(place("b", decision(STOOD)))],
  ])("cannot be told when %s", (_, reading) => { expect(foundOf(press, reading)).toBe("untold"); });
});

describe("the words of a press", () => {
  it("name the other places where some of the gangway are decided, whatever the press", () => {
    expect(["Accept it", "Ask for a change…", "Refuse it…", "Ask for this change", "Refuse it"].map((words) => aboutTheOthers(words, 2)))
      .toEqual(["Accept the other 2", "Ask for a change to the other 2…", "Refuse the other 2…", "Ask for this change to the other 2", "Refuse the other 2"]);
    expect(aboutTheOthers("Accept it", 1)).toBe("Accept the other one");
    expect(aboutTheOthers("Accept it", 0)).toBe("Accept it");
  });
  it("say that nothing is saved so far where no answer came, since the press may still arrive", () => {
    expect(NOT_ON_RECORD).toBe("No answer came, and nothing is saved so far. Press again: it is saved once.");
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
  const pieceId = (n: number): string => `00000000-0000-4000-8000-00000000720${String(n)}`;
  const chair = (n: number, x: number, z: number): unknown => ({
    objectId: pieceId(n), assetDefinitionId: STOOD, name: "Chair", category: "chair", x, z, rotationY: 0, scale: 1, widthM: 0.5, depthM: 0.5, collisionType: "box",
  });
  const plan = (objects: readonly unknown[] = []): ProjectedFrozenPlan => {
    const frozen = prepareFrozenPlan({ coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 10 }, { x: 0, z: 10 }], objects });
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
  // Two tables whose chairs stand 0.90 m apart at one end and 0.66 m at the other, and a chair of the first table 0.66 m
  // from the next one of its own. The gangway that they narrow is planned further over: the second table stands in it.
  const either = [chair(1, 9.4, 2), chair(2, 10.8, 2), chair(5, 9.4, 6.16), chair(3, 9.4, 5), chair(4, 10.56, 5)];
  const strip = [{ x: 10.2, z: 1.75 }, { x: 10.2, z: 6.41 }, { x: 11.3, z: 6.41 }, { x: 11.3, z: 1.75 }];
  const middle: GangwayPlace = {
    ...place("gangway:spine:g-1+g-2", null), widthM: 0.66, gangway: "the middle", location: { kind: "polygon", points: strip }, pieceIds: [3, 4, 1, 2, 5].map(pieceId),
  };
  it.each([
    ["with the two that stand closest named first", middle],
    ["in a list from before they were", { ...middle, pieceIds: [1, 2, 3, 4, 5].map(pieceId) }],
  ])("stand in the very gap of a middle gangway, from piece to piece, not on its stretch, %s", (_which, told) => {
    const drawn = plan(either), [mark] = gangwayMarks([told], drawn);
    const [from, to] = mark?.points ?? [];
    if (mark === undefined || from === undefined || to === undefined) throw new Error("no mark");
    expect(mark).toMatchObject({ mark: "1", closed: false });
    expect([from.x, to.x].sort((a, b) => a - b)).toEqual([expect.closeTo(drawn.project({ x: 9.65, y: 5 }).x, 6), expect.closeTo(drawn.project({ x: 10.31, y: 5 }).x, 6)]);
    expect(mark.at.x).toBeCloseTo(drawn.project({ x: 9.98, y: 5 }).x);
    expect(mark.at.y).toBeGreaterThanOrEqual(drawn.project({ x: 0, y: 4.75 }).y);
    expect(mark.at.y).toBeLessThanOrEqual(drawn.project({ x: 0, y: 5.25 }).y);
  });
  it("stand between two bare round tables as between two chairs", () => {
    const round = (n: number, x: number): unknown => ({ ...(chair(n, x, 5) as object), widthM: 1.8, depthM: 1.8, collisionType: "cylinder" });
    const drawn = plan([round(1, 8.75), round(2, 11.21)]), [mark] = gangwayMarks([middle], drawn);
    expect(mark?.closed).toBe(false);
    expect(mark?.at.x).toBeCloseTo(drawn.project({ x: 9.98, y: 5 }).x, 0);
    expect(mark?.at.y).toBeCloseTo(drawn.project({ x: 9.98, y: 5 }).y, 0);
  });
  it.each<readonly [string, GangwayPlace, readonly unknown[]]>([
    ["the pieces are not told", { ...middle, pieceIds: undefined }, either],
    ["no two of them stand that far apart", { ...middle, widthM: 0.75 }, either],
    ["the plan has them no more", middle, []],
    ["it is a gangway along a wall", { ...middle, id: "gangway:zMin:g-1+wall:zMin" }, either],
  ])("are the recorded floor where %s", (_which, told, objects) => {
    const drawn = plan(objects);
    expect(gangwayMarks([told], drawn)[0]).toMatchObject({ closed: true, points: strip.map(({ x, z }) => drawn.project({ x, y: z })) });
  });
  it("are whole at the very wall, one for each place, each with its own answer", () => {
    const refused = { ...decision(NEWER), decision: "denied" as const, note: "Too tight" }, toChange = { ...refused, decision: "adjustment-requested" as const };
    const marks = gangwayMarks([
      place("gangway:zMin:g-1+wall:zMin", decision(NEWER), 0, 0), place("gangway:zMin:g-2+wall:zMin", null, 9, 0),
      place("gangway:xMax:g-3+wall:xMax", refused, 20, 9.9), place("gangway:xMax:g-4+wall:xMax", toChange, 20, 4),
    ], plan());
    expect(marks.map(({ id, mark, accepted }) => [id.split(/[+:]/u)[2], mark, accepted])).toEqual([["g-4", "1a", false], ["g-3", "1b", false], ["g-1", "2a", true], ["g-2", "2b", false]]);
    for (const { mark, plate } of marks) {
      expect(plate.x).toBeGreaterThan(gangwayPlateWidth(mark) / 2);
      expect(plate.x).toBeLessThan(1000 - gangwayPlateWidth(mark) / 2);
      expect(plate.y).toBeGreaterThan(GANGWAY_PLATE_H / 2);
      expect(plate.y).toBeLessThan(600 - GANGWAY_PLATE_H / 2);
    }
  });
  it("lie on no other mark where two places are close together: a plate stands aside, and its place stays where it is", () => {
    const drawn = plan(), near = [place("gangway:zMin:g-1+wall:zMin", null, 5, 4), place("gangway:zMin:g-2+wall:zMin", null, 5.2, 4), place("gangway:zMin:g-3+wall:zMin", null, 5.4, 4)];
    const marks = gangwayMarks(near, drawn);
    for (const [index, one] of marks.entries()) {
      expect(one.at).toEqual(gangwayMarks([near[index] ?? near[0]].flatMap((only) => (only === undefined ? [] : [only])), drawn)[0]?.at);
      for (const other of marks.slice(index + 1)) {
        const apart = Math.abs(one.plate.x - other.plate.x) >= (gangwayPlateWidth(one.mark) + gangwayPlateWidth(other.mark)) / 2 || Math.abs(one.plate.y - other.plate.y) >= GANGWAY_PLATE_H;
        expect(apart).toBe(true);
      }
    }
    expect(marks[0]?.plate).toEqual(marks[0]?.at);
  });
  it("lie on nothing that is written on the plan already, and stay on their place where nothing is", () => {
    const drawn = plan(), one = [place("gangway:zMin:g-1+wall:zMin", null, 5, 4)], [alone] = gangwayMarks(one, drawn);
    if (alone === undefined) throw new Error("no mark");
    expect(alone.plate).toEqual(alone.at);
    const { x, y } = alone.at, note = { left: x - 12, top: y - 12, right: x + 12, bottom: y + 12 };
    const [aside] = gangwayMarks(one, drawn, [note]);
    if (aside === undefined) throw new Error("no mark");
    expect(aside.at).toEqual(alone.at);
    const own = plateBox({ at: aside.plate, width: gangwayPlateWidth(aside.mark), height: GANGWAY_PLATE_H });
    expect(own.left >= note.right || own.right <= note.left || own.top >= note.bottom || own.bottom <= note.top).toBe(true);
    // Beside it, and not anywhere on the plan.
    expect(Math.hypot(aside.plate.x - x, aside.plate.y - y)).toBeLessThan(2 * GANGWAY_PLATE_H);
    expect(gangwayMarks(one, drawn, [{ left: x + 200, top: y, right: x + 224, bottom: y + 24 }])[0]?.plate).toEqual(alone.at);
  });
});
