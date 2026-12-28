import { z } from "zod";

// ---------------------------------------------------------------------------
// The brief: what a plan is for (slice S3 of docs/engineering/studio-bridge.md,
// 1.6). The event's name, its day, its number of guests, its running order and
// how the guests move between the rooms, as somebody gave them in the Studio
// planner.
//
// It is the plan's own word on its event and no event of the platform: those
// are in the Diary. Whatever nobody gave is empty here, and never filled in.
//
// It takes exactly what Studio's own cleaning of an event (`cleanPlan`,
// `cleanFlow`) leaves as it is. A brief that Studio would change as it reads it
// would come back changed from every device, as work that nobody did. A case in
// packages/studio-bridge holds the two together.
//
// Lengths are counted here as Studio counts them, in the units of a JavaScript
// text, and not as the rest of the plan document does.
// ---------------------------------------------------------------------------

export const PLAN_BRIEF_LIMITS = {
  title: 80,
  activities: 80,
  use: 30,
  links: 80,
} as const;

/** Studio's own names for the rooms and passages of Trades Hall, each with the platform's slug for it. Null where the platform has no such room. */
export const PLAN_BRIEF_ROOMS = {
  foyer: null,
  stairs: null,
  reception: "reception-room",
  "robert-adam": "robert-adam-room",
  saloon: "saloon",
  "grand-hall": "grand-hall",
  lady: null,
  deacon: null,
  north: "north-gallery",
  south: "south-gallery",
} as const satisfies Readonly<Record<string, string | null>>;
export type PlanBriefRoom = keyof typeof PLAN_BRIEF_ROOMS;
const ROOMS = Object.keys(PLAN_BRIEF_ROOMS) as [PlanBriefRoom, ...PlanBriefRoom[]];

const RoomSchema = z.enum(ROOMS);
const FoldSchema = z.literal([0, 1]);

/** Words a person wrote, with no room before or after them, that the database can keep. */
function briefText(least: 0 | 1, most: number) {
  return z.string().refine((text) => text.length >= least && text.length <= most, "Not a text of this length")
    .refine((text) => text === text.trim(), "The text begins or ends with a space")
    .refine((text) => !text.includes("\u0000") && !/\p{Surrogate}/u.test(text), "The text holds a character that cannot be stored");
}

/** A whole number from 1 as Studio keeps it, as text; "" when nobody gave one. */
const CountTextSchema = z.string().regex(/^(?:[1-9]\d{0,5})?$/u, "Not a number of people");
const MaybeClockSchema = z.string().regex(/^(?:(?:[01]\d|2[0-3]):[0-5]\d)?$/u, "Not a time of day");

function isDay(text: string): boolean {
  if (!/^20\d\d-\d\d-\d\d$/u.test(text)) return false;
  const at = new Date(`${text}T12:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === text;
}

/** One thing that happens at the event. `key` stays with it through every change; its place in the list does not name it. */
export const PlanActivitySchema = z.strictObject({
  key: z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u, "Not an id in lower case"),
  room: RoomSchema,
  /** What the room is used for then, in a person's words or Studio's. */
  use: briefText(1, PLAN_BRIEF_LIMITS.use),
  /** The venue's wall time, "" while nobody has said. */
  time: MaybeClockSchema,
  /** 1 for the second of the two hours that a clock change repeats. */
  fold: FoldSchema,
  setup: MaybeClockSchema,
  finish: MaybeClockSchema,
  layout: z.enum(["", "theatre", "classroom", "dinner", "reception"]),
  guests: CountTextSchema,
  covers: CountTextSchema,
  coversReview: z.boolean(),
}).refine((activity) => !activity.coversReview || activity.covers !== "", { path: ["coversReview"], message: "There are no covers to look at again" });
export type PlanActivity = z.infer<typeof PlanActivitySchema>;

/** How guests go from one room to another: at a time, over a while, or whenever they like. A field that its kind does not use holds the one value Studio gives it. */
export const PlanFlowLinkSchema = z.strictObject({
  from: RoomSchema,
  to: RoomSchema,
  kind: z.enum(["timed", "window", "all"]),
  unit: z.enum(["everyone", "people", "percent"]),
  amount: z.number().int().min(0).max(999_999),
  time: MaybeClockSchema,
  end: MaybeClockSchema,
  /** Minutes. */
  duration: z.number().int().min(1).max(720),
  fold: FoldSchema,
  endFold: FoldSchema,
}).superRefine((link, context) => {
  const wrong = (field: string, message: string): void => { context.addIssue({ code: "custom", path: [field], message }); };
  if (link.from === link.to) wrong("to", "A way leads to another room");
  if (link.unit === "everyone" ? link.amount !== 0 : link.amount < 1 || (link.unit === "percent" && link.amount > 100)) wrong("amount", "Not an amount of this unit");
  if (link.kind === "all" ? link.time !== "" : link.time === "") wrong("time", "Not a time of this kind of way");
  if (link.kind === "window" ? link.end === "" : link.end !== "") wrong("end", "Not an end of this kind of way");
  if (link.kind !== "timed" && link.duration !== 10) wrong("duration", "Only a way at one time takes a while");
});
export type PlanFlowLink = z.infer<typeof PlanFlowLinkSchema>;

export const PlanFlowSchema = z.strictObject({
  start: RoomSchema,
  /** 0 when nobody has said. */
  total: z.number().int().min(0).max(999_999),
  links: z.array(PlanFlowLinkSchema).min(1).max(PLAN_BRIEF_LIMITS.links),
});
export type PlanFlow = z.infer<typeof PlanFlowSchema>;

export const PlanBriefSchema = z.strictObject({
  title: briefText(0, PLAN_BRIEF_LIMITS.title),
  /** "" while nobody has said. */
  date: z.string().refine((text) => text === "" || isDay(text), "Not a day"),
  guests: CountTextSchema,
  /** The whole Hall, for this event alone. */
  exclusive: z.boolean(),
  schedule: z.array(PlanActivitySchema).max(PLAN_BRIEF_LIMITS.activities),
  /** Absent until somebody changes how Studio thinks the guests move. */
  flow: PlanFlowSchema.optional(),
}).superRefine((brief, context) => {
  const keys = new Set<string>();
  brief.schedule.forEach(({ key }, index) => {
    if (keys.has(key)) context.addIssue({ code: "custom", path: ["schedule", index, "key"], message: "Two activities have this key" });
    keys.add(key);
  });
  if (brief.flow === undefined) return;
  const rooms = new Set(brief.schedule.map(({ room }) => room));
  const known = (room: PlanBriefRoom, path: (string | number)[]): void => {
    if (!rooms.has(room)) context.addIssue({ code: "custom", path: ["flow", ...path], message: "Nothing happens in this room" });
  };
  known(brief.flow.start, ["start"]);
  brief.flow.links.forEach(({ from, to }, index) => {
    known(from, ["links", index, "from"]);
    known(to, ["links", index, "to"]);
  });
});
export type PlanBrief = z.infer<typeof PlanBriefSchema>;

/** Whether nobody has given anything: an event as Studio makes it. Such a brief is kept as null. */
export function isEmptyPlanBrief({ title, date, guests, exclusive, schedule }: { readonly [detail in "title" | "date" | "guests" | "exclusive"]?: unknown } & { readonly schedule: readonly unknown[] }): boolean {
  return title === "" && date === "" && guests === "" && exclusive === false && schedule.length === 0;
}

/** The number of guests a brief gives, or null when it gives none. */
export function planBriefGuests(brief: PlanBrief | null): number | null {
  return brief === null || brief.guests === "" ? null : Number(brief.guests);
}

/**
 * What a desk calls a plan: its event's title where the reader is given the brief and it has one, else the plan's own
 * name. Null when it has neither: nobody has named it, and the desk says so.
 */
export function planTitle(name: string | null, brief: PlanBrief | null): string | null {
  const title = brief?.title ?? "";
  if (title !== "") return title;
  return name === null || name.trim() === "" ? null : name;
}
