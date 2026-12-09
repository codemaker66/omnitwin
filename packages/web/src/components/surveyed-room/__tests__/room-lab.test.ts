import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildRoomFrame, type PlanPoint } from "../room-frame.js";
import { parseRoomLabQuery, resolveRoomPose, ROOM_POSE_NAMES, roomPoses, wallPose } from "../room-lab.js";
import { SURVEYED_ROOMS } from "../room-registry.js";
import { parseSurveyRecord } from "../survey-record.js";

const SALOON = parseSurveyRecord(JSON.parse(
  readFileSync(path.resolve("src/components/surveyed-room/__tests__/fixtures/saloon-survey.fixture.json"), "utf-8"),
));
const FRAME = buildRoomFrame(SALOON.room.outline);
const HEIGHT = SALOON.room.ceilingHeight;
const IDS = SALOON.walls.map((wall) => wall.id);

const ORIGIN: PlanPoint = [0, 0];

/** Whether (x, z) lies inside an outline, by counting crossings of a ray along +x. */
function inside(outline: readonly PlanPoint[], x: number, z: number): boolean {
  let within = false;
  for (let i = 0; i < outline.length; i++) {
    const [x0, z0] = outline[i] ?? ORIGIN;
    const [x1, z1] = outline[(i + 1) % outline.length] ?? ORIGIN;
    if ((z0 > z) !== (z1 > z) && x < x0 + ((z - z0) / (z1 - z0)) * (x1 - x0)) within = !within;
  }
  return within;
}

describe("the surveyed-room lab's query", () => {
  it("reads the survey's folder and revision", () => {
    const listed = SURVEYED_ROOMS.get("saloon")?.revision;
    // A revision given is taken as given. It is one the registry does not list for this folder, so that a reader
    // that took the registry's in its place would be told from one that reads the address.
    expect(listed).not.toBe(9);
    expect(parseRoomLabQuery("?base=/rooms/saloon/survey-2026-07-11&r=9")).toEqual({
      entry: { slug: "saloon", base: "/rooms/saloon/survey-2026-07-11", revision: 9 }, problem: null, photoQuality: null,
    });
    // A revision left out is the registry's where the folder is a listed room's (the Saloon's is), so an address
    // written before the set was built again asks for the set that is there; a trailing slash is not part of the folder.
    expect(listed).toBeGreaterThanOrEqual(2);
    expect(parseRoomLabQuery("?base=/rooms/saloon/survey-2026-07-11/").entry).toEqual({ slug: "saloon", base: "/rooms/saloon/survey-2026-07-11", revision: listed });
    // ... and 1 for a folder the registry does not list
    expect(parseRoomLabQuery("?base=/rooms/saloon/survey-2026-07-12").entry).toEqual({ slug: "saloon", base: "/rooms/saloon/survey-2026-07-12", revision: 1 });
  });

  it("names the room the folder should hold: the one it is filed under, or the one it is told", () => {
    expect(parseRoomLabQuery("?base=/rooms/reception-room/survey-2026-08-01").entry?.slug).toBe("reception-room");
    expect(parseRoomLabQuery("?base=/rooms/saloon/survey-2026-07-11&slug=reception-room").entry?.slug).toBe("reception-room");
    expect(parseRoomLabQuery("?base=/staging/try-3&slug=saloon").entry).toEqual({ slug: "saloon", base: "/staging/try-3", revision: 1 });
    // A folder filed under no room cannot say which room it should hold.
    const unfiled = parseRoomLabQuery("?base=/staging/try-3");
    expect(unfiled.entry).toBeNull();
    expect(unfiled.problem).toMatch(/^Add &slug=<room>/);
    const shouted = parseRoomLabQuery("?base=/rooms/saloon/survey-2026-07-11&slug=The%20Saloon");
    expect(shouted.entry).toBeNull();
    expect(shouted.problem).toMatch(/is not a room/);
  });

  it("takes a photograph size when asked for one", () => {
    expect(parseRoomLabQuery("?base=/rooms/a&photos=half").photoQuality).toBe(0.5);
    expect(parseRoomLabQuery("?base=/rooms/a&photos=full").photoQuality).toBe(1);
    expect(parseRoomLabQuery("?base=/rooms/a&photos=huge").photoQuality).toBeNull();
  });

  it("says how to ask when no folder is given", () => {
    const query = parseRoomLabQuery("");
    expect(query.entry).toBeNull();
    expect(query.problem).toMatch(/^Add \?base=<public folder>&r=<revision>/);
  });

  it.each([
    "https://example.com/rooms/saloon",
    "//example.com/rooms/saloon",
    "rooms/saloon",
    "/rooms/../secrets",
    "/rooms/saloon?x=1",
    "/rooms/sal oon",
    "/",
  ])("refuses %s as a folder: only a plain path on this site", (base) => {
    const query = parseRoomLabQuery(`?base=${encodeURIComponent(base)}`);
    expect(query.entry).toBeNull();
    expect(query.problem).toMatch(/is not a public folder/);
  });

  it.each(["0", "-1", "1.5", "two", "1e3", ""])("refuses %s as a revision", (r) => {
    const query = parseRoomLabQuery(`?base=/rooms/saloon&r=${r}`);
    expect(query.entry).toBeNull();
    expect(query.problem).toMatch(/is not a revision/);
  });
});

describe("the surveyed-room lab's poses", () => {
  const poses = roomPoses(FRAME, HEIGHT);
  const { minX, maxX, minZ, maxZ } = FRAME.bounds;

  it("stands the overview and the plan outside the room and the walk poses inside it", () => {
    expect(Object.keys(poses)).toEqual([...ROOM_POSE_NAMES]);
    expect(inside(SALOON.room.outline, poses.overview.position[0], poses.overview.position[2])).toBe(false);
    expect(poses.overview.position[1]).toBeGreaterThan(HEIGHT);
    expect(poses.plan.position[1]).toBeGreaterThan(HEIGHT);
    for (const name of ["eye", "ceiling", "floor"] as const) {
      const [x, y, z] = poses[name].position;
      expect(inside(SALOON.room.outline, x, z), name).toBe(true);
      expect(y, name).toBeGreaterThan(0);
      expect(y, name).toBeLessThan(HEIGHT);
    }
    // Every pose looks at a point inside the room's box.
    for (const name of ROOM_POSE_NAMES) {
      const [x, y, z] = poses[name].target;
      expect(x).toBeGreaterThanOrEqual(minX);
      expect(x).toBeLessThanOrEqual(maxX);
      expect(z).toBeGreaterThanOrEqual(minZ);
      expect(z).toBeLessThanOrEqual(maxZ);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(HEIGHT);
    }
    // Looking straight up or down, the camera is a hair off its target so its heading is defined.
    expect(poses.plan.position[2]).not.toBe(poses.plan.target[2]);
    expect(poses.ceiling.target[1]).toBe(HEIGHT);
    expect(poses.floor.target[1]).toBe(0);
  });

  it("faces each wall square on from the room's side of it", () => {
    FRAME.walls.forEach((wall, index) => {
      const pose = wallPose(FRAME, index, HEIGHT);
      if (pose === null) throw new Error("no pose");
      const toWall = [pose.target[0] - pose.position[0], pose.target[2] - pose.position[2]] as const;
      const distance = Math.hypot(...toWall);
      // Along the wall's normal, looking against it, between 1.5 m and 4.5 m back.
      expect((toWall[0] * wall.normal[0] + toWall[1] * wall.normal[2]) / distance, wall.index.toString()).toBeCloseTo(-1, 9);
      expect(distance).toBeGreaterThanOrEqual(1.5 - 1e-9);
      expect(distance).toBeLessThanOrEqual(4.5 + 1e-9);
      // It looks at the middle of the wall.
      expect(Math.hypot(pose.target[0] - (wall.start[0] + wall.end[0]) / 2, pose.target[2] - (wall.start[1] + wall.end[1]) / 2)).toBeCloseTo(0, 9);
    });
    expect(wallPose(FRAME, 12, HEIGHT)).toBeNull();
    expect(wallPose(FRAME, -1, HEIGHT)).toBeNull();
  });

  it("resolves a name, a wall's index as a number or as digits, or a wall's id", () => {
    expect(resolveRoomPose(FRAME, HEIGHT, IDS, "plan")).toEqual(poses.plan);
    expect(resolveRoomPose(FRAME, HEIGHT, IDS, 3)).toEqual(wallPose(FRAME, 3, HEIGHT));
    expect(resolveRoomPose(FRAME, HEIGHT, IDS, "3")).toEqual(wallPose(FRAME, 3, HEIGHT));
    expect(resolveRoomPose(FRAME, HEIGHT, IDS, "fireplace")).toEqual(wallPose(FRAME, 9, HEIGHT));
    expect(resolveRoomPose(FRAME, HEIGHT, IDS, "nowhere")).toBeNull();
    expect(resolveRoomPose(FRAME, HEIGHT, IDS, 40)).toBeNull();
    expect(resolveRoomPose(FRAME, HEIGHT, IDS, 2.5)).toBeNull();
  });

  it("lets a wall's exact id win over a pose's name or an index, so any wall can be faced by its id", () => {
    const awkward = ["floor", "3", ...IDS.slice(2)];
    expect(resolveRoomPose(FRAME, HEIGHT, awkward, "floor")).toEqual(wallPose(FRAME, 0, HEIGHT));
    expect(resolveRoomPose(FRAME, HEIGHT, awkward, "3")).toEqual(wallPose(FRAME, 1, HEIGHT));
    // Its index still reaches the wall the digits would have, and the other names are poses as before.
    expect(resolveRoomPose(FRAME, HEIGHT, awkward, 3)).toEqual(wallPose(FRAME, 3, HEIGHT));
    expect(resolveRoomPose(FRAME, HEIGHT, awkward, "plan")).toEqual(poses.plan);
  });
});
