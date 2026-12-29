import { isEmptyPlanBrief, type PlanActivity, type PlanBrief, type PlanFlow, type PlanFlowLink } from "@omnitwin/types/plan-brief";
import { clipListedText, PLAN_BRIEF_TEXT_ID, PLAN_ERASED_WORD, type PlanListedText } from "@omnitwin/types/plan-texts";
import type { Named } from "./piece-fields.js";
import { isFields, parsed, type Fields } from "./studio-texts.js";
import type { TextEdit } from "./types.js";

// ---------------------------------------------------------------------------
// Studio's record of the event, and the brief that is made of it (contract
// 1.6). One record holds two kinds of things: what the event is, which travels
// with the plan, and what somebody has written down for themselves, which does
// not leave the device: the event's notes and questions, the note of an
// activity, the linen and the motion. Whoever puts a brief there leaves those
// where they are.
// ---------------------------------------------------------------------------

/** `true` travels with the plan, and `false` stays on the device. A name that is not here stops the save, as in a room. */
type Kinds<Travels> = Readonly<Record<Extract<keyof Travels, string>, true>> & Readonly<Record<string, boolean>>;

/** Studio's names. An activity's room is its `id` there. */
export const EVENT_FIELDS: Kinds<object> = { plan: false, stops: false, linen: false, reduced: false };
export const DETAIL_FIELDS: Kinds<Omit<PlanBrief, "schedule">> = { title: true, date: true, guests: true, exclusive: true, flow: true, entries: false, draftId: false, notes: false, questions: false };
export const ACTIVITY_FIELDS: Kinds<Omit<PlanActivity, "room"> & { readonly id: string }> = {
  key: true, id: true, use: true, time: true, fold: true, setup: true, finish: true, layout: true, guests: true, covers: true, coversReview: true, note: false,
};
export const FLOW_FIELDS: Named<PlanFlow> = { start: true, total: true, links: true };
export const LINK_FIELDS: Named<PlanFlowLink> = { from: true, to: true, kind: true, unit: true, amount: true, time: true, end: true, duration: true, fold: true, endFold: true };

/** An event as Studio keeps it: its plan, with the activities in it. */
export interface EventRecord extends Fields { readonly plan: Fields & { readonly title: string; readonly entries: readonly (Fields & { readonly use: string })[] } }

/** Null where there is no such record: nobody has given anything, and that is no fault. */
export function readEvent(text: string | null): EventRecord | "event-unreadable" | null {
  if (text === null) return null;
  const record = parsed(text);
  const plan = isFields(record) ? record["plan"] : undefined;
  const isRead = isFields(plan) && typeof plan["title"] === "string" && Array.isArray(plan["entries"]) && plan["entries"].every((entry: unknown) => isFields(entry) && typeof entry["use"] === "string");
  return isRead ? record as EventRecord : "event-unreadable";
}

/** Cut to its length by Studio, a text can end in half of a character. No plan holds one, and it is no part of what they wrote. */
const whole = (text: string): string => text.replace(/\p{Surrogate}/gu, "").trim();

type Taken = (stored: unknown, named: Readonly<Record<string, boolean>>, place: string) => Fields;

/** The brief that this record makes, for the schema to judge. Null for an event as Studio makes it: nobody has given anything. @param taken The fields of a record by their names, and a word for each that has none. */
export function briefIn(event: EventRecord, taken: Taken): unknown {
  taken(event, EVENT_FIELDS, "event");
  const { flow, entries: _entries, draftId: _draft, notes: _notes, questions: _questions, ...details } = taken(event.plan, DETAIL_FIELDS, "event.plan");
  const schedule = event.plan.entries.map((entry, index) => {
    const { id: room, note: _note, ...rest } = taken(entry, ACTIVITY_FIELDS, `brief.schedule.${String(index)}`);
    return { ...rest, room, use: whole(entry.use) };
  });
  const brief = { ...details, title: whole(event.plan.title), schedule, ...(flow === undefined ? {} : { flow: flowIn(flow, taken) }) };
  return isEmptyPlanBrief(brief) ? null : brief;
}

function flowIn(stored: unknown, taken: Taken): unknown {
  const { links, ...flow } = taken(stored, FLOW_FIELDS, "brief.flow");
  return { ...flow, links: Array.isArray(links) ? links.map((link: unknown, index) => taken(link, LINK_FIELDS, `brief.flow.links.${String(index)}`)) : links };
}

/** A brief's details as Studio has them, with nothing of what stays on a device. */
export function detailsOf({ schedule, ...brief }: PlanBrief): Fields {
  return { ...brief, entries: schedule.map(({ room, ...activity }) => ({ ...activity, id: room })) };
}

const texts = (value: unknown): value is string => typeof value === "string" && value !== "";

/** Where the note of an activity goes that the plan has no more: what they wrote is nowhere else, and is never let go of for somebody else's change. Its time says which it was, and not its name, which is the plan's to take back. */
const orphaned = (time: unknown, note: string): string => `${texts(time) ? `Activity at ${time}` : "An activity"}, no longer in the running order: ${note}`;

/**
 * Studio's record of an event with these details, under the plan it is now an event of. What stays on this device is
 * taken from `from`, the first of them that has it: an activity's note by its key, so that it goes where the activity
 * goes, and to the event's own notes where that is gone. Null where there is nothing to write down.
 */
export function eventText(details: Fields | null, planId: string, from: readonly (string | null)[]): string | null {
  const before = from.map(readEvent).filter((event) => event !== null && event !== "event-unreadable");
  const [first] = before;
  if (details === null && first === undefined) return null;
  const { entries = [], ...rest } = details ?? { title: "", date: "", guests: "", exclusive: false };
  const said = (field: "notes" | "questions"): string => before.map(({ plan }) => plan[field]).find(texts) ?? "";
  const noted = new Map([...before].reverse().flatMap(({ plan }) => plan.entries.flatMap(({ key, note, time }) => (texts(note) ? [[key, { note, time }] as const] : []))));
  const keys = new Set((entries as readonly Fields[]).map(({ key }) => key));
  const notes = [...noted].reduce((all, [key, { note, time }]) => (keys.has(key) || `${all}\n`.includes(`order: ${note}\n`) ? all : [...(all === "" ? [] : [all]), orphaned(time, note)].join("\n")), said("notes"));
  return JSON.stringify({
    plan: {
      ...rest, draftId: planId, entries: (entries as readonly Fields[]).map((entry) => ({ ...entry, note: noted.get(entry["key"])?.note ?? "" })),
      notes, questions: said("questions"),
    },
    // Studio works its stops out of the activities, and reads none here.
    stops: [], linen: first?.["linen"] ?? true, reduced: first?.["reduced"] ?? null,
  });
}

/** The same of the event in another text: a version set aside, or a copy from under another name. One that Studio would not read is put back as it is, for whoever reads it next to say so. */
export function eventUnder(text: string | null, planId: string, from: readonly (string | null)[]): string | null {
  const event = readEvent(text);
  if (event === "event-unreadable") return text;
  if (event === null) return eventText(null, planId, from);
  const { draftId: _draft, notes: _notes, questions: _questions, ...plan } = event.plan;
  return eventText({ ...plan, entries: event.plan.entries.map(({ note: _note, ...entry }) => entry) }, planId, from);
}

/** Whether somebody has given anything of what would travel. An event that cannot be read may hold it. */
export function hasDetails(text: string | null): boolean {
  const event = readEvent(text);
  return event === "event-unreadable" || (event !== null && briefIn(event, (stored) => stored as Fields) !== null);
}

/** What it says that would travel, as the texts of a document are named. */
export function textsOfEvent(text: string | null): readonly PlanListedText[] {
  const event = readEvent(text);
  if (event === null || event === "event-unreadable") return [];
  const { title, entries } = event.plan;
  const said = entries.map(({ key, use }): PlanListedText => ({ id: String(key), field: "use", text: whole(use) }));
  return [{ id: PLAN_BRIEF_TEXT_ID, field: "title", text: whole(title) } as const, ...said].filter((one) => one.text !== "");
}

/** What of the event stays on this device, by the names that names.ts has for it: its details, for a reader who is not given the plan's; and what somebody wrote down for themselves. */
export function staysOfEvent(text: string | null, withheld: boolean): readonly ("event" | "event/questions" | "event/notes")[] {
  const event = readEvent(text);
  if (event === null || event === "event-unreadable") return [];
  const { plan } = event;
  const hasNotes = texts(plan["notes"]) || plan.entries.some(({ note }) => texts(note));
  return [...(withheld && hasDetails(text) ? ["event" as const] : []), ...(texts(plan["questions"]) ? ["event/questions" as const] : []), ...(hasNotes ? ["event/notes" as const] : [])];
}

/** Of an event that is saved, what its person wrote down for themselves and nothing else: the note of an activity stands at its key. Null where they wrote nothing down. */
export function remarksOf(text: string | null): string | null {
  const event = readEvent(text);
  if (event === null || event === "event-unreadable" || staysOfEvent(text, false).length === 0) return null;
  const { draftId, notes, questions, entries } = event.plan;
  const noted = entries.flatMap(({ key, note }) => (texts(note) ? [{ key, id: "", use: "", note }] : []));
  return JSON.stringify({ ...event, plan: { draftId, title: "", date: "", guests: "", exclusive: false, entries: noted, notes, questions }, stops: [] });
}

/** The event with some of its texts reworded, as rewordRoom does it: its name, and what an activity is called, which is always something. The very text where nothing changes, and null for one that cannot be read. */
export function rewordEvent(text: string | null, edits: readonly TextEdit[]): string | null {
  const event = readEvent(text);
  if (event === null || event === "event-unreadable") return event === null ? text : null;
  const to = (id: unknown, field: "title" | "use", now: string): string => {
    const edit = edits.find((one) => one.id === id && one.field === field);
    return edit === undefined ? now : clipListedText(field, edit.text ?? "");
  };
  const { plan } = event;
  const title = to(PLAN_BRIEF_TEXT_ID, "title", plan.title);
  const entries = plan.entries.map((entry) => {
    const use = to(entry["key"], "use", entry.use) || PLAN_ERASED_WORD;
    return use === entry.use ? entry : { ...entry, use };
  });
  return title === plan.title && entries.every((entry, index) => entry === plan.entries[index]) ? text : JSON.stringify({ ...event, plan: { ...plan, title, entries } });
}
