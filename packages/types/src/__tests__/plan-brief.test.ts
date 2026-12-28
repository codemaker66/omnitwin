import { describe, expect, it } from "vitest";
import {
  PLAN_BRIEF_ROOMS,
  PlanBriefSchema,
  isEmptyPlanBrief,
  planBriefGuests,
  planTitle,
  type PlanActivity,
  type PlanBrief,
  type PlanFlowLink,
} from "../plan-brief.js";
import { TRADES_HALL_ROOMS } from "../trades-hall-room-floors.js";

const key = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function activity(n: number, more: Partial<PlanActivity> = {}): PlanActivity {
  return {
    key: key(n), room: "grand-hall", use: "Dinner", time: "19:00", fold: 0, setup: "", finish: "", layout: "dinner", guests: "", covers: "", coversReview: false, ...more,
  };
}

const link = (more: Partial<PlanFlowLink> = {}): PlanFlowLink => ({
  from: "saloon", to: "grand-hall", kind: "timed", unit: "everyone", amount: 0, time: "18:50", end: "", duration: 10, fold: 0, endFold: 0, ...more,
});

const NOTHING: PlanBrief = { title: "", date: "", guests: "", exclusive: false, schedule: [] };
const DINNER: PlanBrief = {
  title: "Winter dinner of the Incorporation", date: "2027-01-23", guests: "96", exclusive: true,
  schedule: [
    activity(1, { room: "saloon", use: "Drinks", time: "18:00", setup: "16:30", finish: "18:55", layout: "reception", guests: "96" }),
    activity(2, { covers: "96", coversReview: true, finish: "00:30" }),
  ],
  flow: { start: "saloon", total: 96, links: [link()] },
};

/** Where the schema refuses a brief; empty when it takes it, whole and unchanged. */
function refusedAt(brief: unknown): string[] {
  const read = PlanBriefSchema.safeParse(brief);
  if (!read.success) return read.error.issues.map(({ path }) => path.join("."));
  expect(read.data).toEqual(brief);
  return [];
}
const withActivity = (more: Record<string, unknown>): unknown => ({ ...DINNER, flow: undefined, schedule: [{ ...activity(1), ...more }] });
const withLink = (more: Record<string, unknown>): unknown => ({ ...DINNER, flow: { start: "saloon", total: 0, links: [{ ...link(), ...more }] } });

describe("the event a plan is for", () => {
  it("is taken as it was given, and nothing in it is filled in", () => {
    expect(refusedAt(DINNER)).toEqual([]);
    expect(refusedAt(NOTHING)).toEqual([]);
  });

  it.each<[string, unknown, string]>([
    ["a name with a space at its end", { ...DINNER, title: "Winter dinner " }, "title"],
    ["a name of 81 characters", { ...DINNER, title: "x".repeat(81) }, "title"],
    ["a name with half of a character", { ...DINNER, title: "Winter \ud83d" }, "title"],
    ["a day that is not in the calendar", { ...DINNER, date: "2027-02-29" }, "date"],
    ["a day written another way", { ...DINNER, date: "23/01/2027" }, "date"],
    ["a day of another century", { ...DINNER, date: "1927-01-23" }, "date"],
    ["no guests, said as a nought", { ...DINNER, guests: "0" }, "guests"],
    ["a number of guests that is no text", { ...DINNER, guests: 96 }, "guests"],
    ["a million guests", { ...DINNER, guests: "1000000" }, "guests"],
    ["81 activities", { ...DINNER, schedule: Array.from({ length: 81 }, (_, n) => activity(n, { room: n % 2 === 0 ? "saloon" : "grand-hall" })) }, "schedule"],
    ["notes of the event, which stay on the device", { ...DINNER, notes: "Ring the bell" }, ""],
    ["questions for the venue, which stay there too", { ...DINNER, questions: "Is there a piano?" }, ""],
  ])("refuses %s", (_what, brief, where) => {
    expect(refusedAt(brief)).toEqual([where]);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ["no key", { key: undefined }, "key"],
    ["a key in capitals", { key: key(1).replace("8", "A") }, "key"],
    ["a room Studio does not have", { room: "ballroom" }, "room"],
    ["a room by the platform's slug", { room: "robert-adam-room" }, "room"],
    ["nothing it is for", { use: "" }, "use"],
    ["31 characters of what it is for", { use: "x".repeat(31) }, "use"],
    ["a time past midnight", { time: "24:00" }, "time"],
    ["half a time", { finish: "9:30" }, "finish"],
    ["a clock change that is no nought or one", { fold: 2 }, "fold"],
    ["a layout Studio does not have", { layout: "cabaret" }, "layout"],
    ["covers to look at again, and no covers", { covers: "", coversReview: true }, "coversReview"],
    ["a note, which stays on the device", { note: "Mind the step" }, ""],
  ])("refuses an activity with %s", (_what, more, where) => {
    expect(refusedAt(withActivity(more))).toEqual([where === "" ? "schedule.0" : `schedule.0.${where}`]);
  });

  it("refuses two activities with one key, and says which", () => {
    expect(refusedAt({ ...DINNER, flow: undefined, schedule: [activity(1), activity(2), activity(1, { use: "Dancing" })] })).toEqual(["schedule.2.key"]);
  });

  it("knows each kind of way between two rooms, and holds the fields a kind does not use to one value", () => {
    for (const more of [
      { kind: "window", end: "19:10" }, { kind: "all", time: "" }, { unit: "people", amount: 40 }, { unit: "percent", amount: 100 }, { duration: 720 },
    ]) expect(refusedAt(withLink(more)), JSON.stringify(more)).toEqual([]);
    const refused: readonly (readonly [Record<string, unknown>, string])[] = [
      [{ from: "grand-hall" }, "to"], [{ amount: 40 }, "amount"], [{ unit: "people" }, "amount"], [{ unit: "percent", amount: 101 }, "amount"],
      [{ time: "" }, "time"], [{ kind: "all" }, "time"], [{ kind: "window" }, "end"], [{ end: "19:10" }, "end"],
      [{ kind: "window", end: "19:10", duration: 20 }, "duration"], [{ duration: 721 }, "duration"], [{ duration: 0 }, "duration"],
    ];
    for (const [more, where] of refused) expect(refusedAt(withLink(more)), JSON.stringify(more)).toEqual([`flow.links.0.${where}`]);
  });

  it("refuses a way to or from a room in which nothing happens, and a flow with no way in it", () => {
    expect(refusedAt(withLink({ to: "north" }))).toEqual(["flow.links.0.to"]);
    expect(refusedAt({ ...DINNER, flow: { start: "foyer", total: 0, links: [link()] } })).toEqual(["flow.start"]);
    expect(refusedAt({ ...DINNER, flow: { start: "saloon", total: 0, links: [] } })).toEqual(["flow.links"]);
  });
});

describe("what is read off a brief", () => {
  it("is empty when nobody has given anything", () => {
    expect(isEmptyPlanBrief(NOTHING)).toBe(true);
    for (const more of [{ title: "A" }, { date: "2027-01-23" }, { guests: "1" }, { exclusive: true }, { schedule: [activity(1)] }]) {
      expect(isEmptyPlanBrief({ ...NOTHING, ...more }), JSON.stringify(more)).toBe(false);
    }
  });

  it("gives its number of guests, and none when it has none", () => {
    expect([planBriefGuests(DINNER), planBriefGuests(NOTHING), planBriefGuests(null)]).toEqual([96, null, null]);
  });

  it("names the plan by its event, else by its own name, else not at all", () => {
    expect(planTitle("Plan of the hall", DINNER)).toBe("Winter dinner of the Incorporation");
    expect(planTitle("Plan of the hall", NOTHING)).toBe("Plan of the hall");
    expect(planTitle("Plan of the hall", null)).toBe("Plan of the hall");
    expect([planTitle("  ", NOTHING), planTitle(null, null)]).toEqual([null, null]);
  });

  it("knows a room of the platform for each of Studio's that has one", () => {
    const slugs = Object.values(PLAN_BRIEF_ROOMS).filter((slug) => slug !== null);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect([...slugs].sort()).toEqual(["grand-hall", "north-gallery", "reception-room", "robert-adam-room", "saloon", "south-gallery"]);
    const catalogue = TRADES_HALL_ROOMS.map(({ slug }) => slug);
    for (const slug of catalogue) expect(slugs).toContain(slug);
  });
});
