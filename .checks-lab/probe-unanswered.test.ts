import { appendFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  SETUP_PHASES, ZONES, emptyAccessibilityRequirements, emptyDietarySummary, emptyDoorSchedule, emptyEventInstructions, EventInstructionsSchema, normalizeProtectedPremises,
  type EventInstructions,
} from "@omnitwin/types";
import { mergeInstructions } from "../../../../api/src/lib/event-instructions-merge.js";
import { normalizeForSave } from "../../components/editor/EventDetailsPanel.js";
import { openedAfterUnanswered } from "../event-details-unanswered-save.js";

// Checks lab, measuring only: the sheet's own handling of a save that had no answer against the API's own merge, over many made-up
// layouts. Values come from small sets, so that two people often change the same field.

const OUT = process.env["LAB_OUT"] ?? process.env["PROBE_OUT"] ?? "";
const saw = (label: string, value: unknown): void => { const line = `${label} ${JSON.stringify(value)}`; console.log(line); if (OUT !== "") appendFileSync(`${OUT}/probe-unanswered-observed.txt`, `${line}\n`, "utf8"); };

let seed = 935;
function random(): number { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)] as T;
const maybe = <T>(make: () => T, share = 0.5): T | undefined => random() < share ? make() : undefined;
const words = (): string => pick(["", "North", "South", "A longer note, with a comma"]);
const times = (): string => pick(["2026-12-12T16:30:00.000Z", "2026-12-12T17:00:00.000Z", "2026-12-12T23:30:00.000Z"]);

const contact = (): EventInstructions["dayOfContact"] => ({ name: pick(["Sarah", "Tom"]), role: words(), phone: pick(["", "111", "222"]), email: pick(["", "a@example.test", "b@example.test"]) });
const deadlines = (): EventInstructions["phaseDeadlines"] => Array.from({ length: Math.floor(random() * 3) }, () => ({ phase: pick(SETUP_PHASES), deadline: times(), reason: words() }));
const accessibility = (): EventInstructions["accessibility"] => ({
  hearingLoopRequired: random() < 0.5, hearingLoopZone: pick([null, ...ZONES.slice(0, 2)]), wheelchairSpaces: pick([0, 2, 3]), stepFreeRouteRequired: random() < 0.5,
  signLanguageInterpreter: random() < 0.5, largePrintProgrammes: pick([0, 20]), notes: words(),
});
const dietary = (): EventInstructions["dietary"] => ({ vegetarian: pick([0, 4, 5]), vegan: pick([0, 1, 2]), glutenFree: pick([0, 6]), nutFree: 0, halal: 0, kosher: pick([0, 1]), otherAllergies: words() });
const doors = (): EventInstructions["doorSchedule"] => ({ entries: Array.from({ length: Math.floor(random() * 3) }, () => ({ label: pick(["Front door", "Side door"]), events: random() < 0.5 ? [] : [{ at: times(), kind: pick(["open", "lock"] as const), note: words() }] })) });
const briefing = (): { briefed?: boolean; note?: string } => ({ briefed: maybe(() => random() < 0.5), note: maybe(words) });
const premises = (): EventInstructions["protectedPremises"] => ({
  responsiblePerson: maybe(words), dutyLead: maybe(() => ({ name: maybe(() => pick(["Ewan", "Rab"])), role: maybe(words) })),
  procedures: maybe(() => ({ evacuation: maybe(briefing), lockdown: maybe(briefing) })), briefingAt: maybe(times),
  doorSupervision: maybe(() => ({ arranged: maybe(() => random() < 0.5), note: maybe(words) })), notes: maybe(words),
});

/** A copy with some of it changed, some of it inside its sections. */
function changed(from: EventInstructions, share: number): EventInstructions {
  const on = (): boolean => random() < share;
  const inside = <T extends object>(held: T | null | undefined, make: () => T | null | undefined): T | null => {
    const fresh = make();
    if (held === null || held === undefined) return on() ? fresh ?? null : null;
    if (random() < share / 5) return null;
    const out = { ...held };
    for (const key of Object.keys({ ...held, ...fresh }) as (keyof T)[]) if (on() && fresh !== null && fresh !== undefined) out[key] = fresh[key];
    return out;
  };
  return settle({
    specialInstructions: on() ? words() : from.specialInstructions, accessNotes: on() ? words() : from.accessNotes, dayOfContact: inside(from.dayOfContact, contact),
    phaseDeadlines: on() ? deadlines() : from.phaseDeadlines, accessibility: inside(from.accessibility, accessibility), dietary: inside(from.dietary, dietary),
    doorSchedule: inside(from.doorSchedule, doors), protectedPremises: inside(from.protectedPremises, premises) ?? undefined,
  });
}
/** As the sheet holds a copy it loads, through JSON as it travels. */
function settle(value: EventInstructions): EventInstructions {
  const read = EventInstructionsSchema.parse(JSON.parse(JSON.stringify(value)));
  return { ...emptyEventInstructions(), ...read, protectedPremises: normalizeProtectedPremises(read.protectedPremises) };
}
const plain = (value: unknown): unknown => value === undefined ? undefined : JSON.parse(JSON.stringify(value)) as unknown;
const at = (copy: unknown, path: string): unknown => path.split(".").reduce<unknown>((held, key) => typeof held === "object" && held !== null ? (held as Record<string, unknown>)[key] : undefined, copy);

/** Each single value of the sheet; a list is one. */
const PLACES = [
  "specialInstructions", "accessNotes", "phaseDeadlines", "dayOfContact.role", "dayOfContact.phone", "dayOfContact.email",
  ...["hearingLoopRequired", "hearingLoopZone", "wheelchairSpaces", "stepFreeRouteRequired", "signLanguageInterpreter", "largePrintProgrammes", "notes"].map((key) => `accessibility.${key}`),
  ...["vegetarian", "vegan", "glutenFree", "kosher", "otherAllergies"].map((key) => `dietary.${key}`), "doorSchedule.entries",
  "protectedPremises.responsiblePerson", "protectedPremises.dutyLead.role", "protectedPremises.procedures.evacuation.briefed", "protectedPremises.procedures.evacuation.note",
  "protectedPremises.procedures.lockdown.briefed", "protectedPremises.procedures.lockdown.note", "protectedPremises.briefingAt", "protectedPremises.doorSupervision.arranged",
  "protectedPremises.doorSupervision.note", "protectedPremises.notes",
];
const same = (a: unknown, b: unknown): boolean => JSON.stringify(plain(a) ?? null) === JSON.stringify(plain(b) ?? null);
/** A section nobody had added when the sheet opened counts as it looks when first added; one taken off whole since is not looked into. */
const FIRST: Readonly<Record<string, unknown>> = {
  dayOfContact: { name: "", role: "", phone: "", email: "" }, accessibility: emptyAccessibilityRequirements(), dietary: emptyDietarySummary(), doorSchedule: emptyDoorSchedule(),
};
const valueOf = (copy: EventInstructions, place: string, opened: EventInstructions): unknown => {
  const block = place.split(".")[0] ?? "";
  return at(copy, block) === null && at(opened, block) === null ? at(FIRST, place) : at(copy, place);
};
const contactOf = (copy: EventInstructions): string => copy.dayOfContact?.name ?? "";
const leadOf = (copy: EventInstructions): string => copy.protectedPremises?.dutyLead?.name ?? "";

describe("the save after one that had no answer, against the API's own merge", () => {
  it("leaves none of this person's taken-back words on the layout, and drops or replaces no colleague's words untold", { timeout: 170000 }, () => {
    const count = { layouts: 0, reached: 0, landed: 0, asked: 0, nothingToSend: 0, takenBack: 0, colleagueChanged: 0, coincidences: 0 };
    for (let n = 0; n < 12000; n += 1) {
      const opened = changed(changed(emptyEventInstructions(), 0.6), 0.2);
      const sent = normalizeForSave(changed(opened, 0.35));
      if (same(sent, opened)) continue;
      count.layouts += 1;
      const reached = random() < 0.6;
      if (reached) count.reached += 1;
      const before = reached ? sent : opened;
      const held = random() < 0.5 ? before : changed(before, 0.2);
      if (!same(held, before)) count.colleagueChanged += 1;
      // What the sheet shows by then: the same words, or some put back, some typed anew.
      const draft = normalizeForSave(pick([sent, opened, changed(sent, 0.2), changed(opened, 0.2)]));
      const seen = JSON.stringify({ n, opened, sent, held, draft });

      const checked = openedAfterUnanswered(opened, sent, held, draft);
      if (checked === null) throw new Error(`not read: ${seen}`);
      if (same(checked.opened, draft)) count.nothingToSend += 1;
      const save = mergeInstructions(checked.opened, draft, held);
      if (save.kind === "conflict") { count.asked += 1; continue; }
      count.landed += 1;
      const after = settle(save.instructions);
      // A person named differently on the copies is one value; its parts are not compared here.
      const people = new Set([opened, sent, held, draft, after].map(contactOf)).size > 1 ? ["dayOfContact."] : [];
      if (new Set([opened, sent, held, draft, after].map(leadOf)).size > 1) people.push("protectedPremises.dutyLead.");
      for (const place of PLACES.filter((one) => !people.some((start) => one.startsWith(start)))) {
        const [was, mine, theirs, shown, now] = [opened, sent, held, draft, after].map((copy) => valueOf(copy, place, opened));
        const block = place.split(".")[0] ?? "";
        if (at(opened, block) !== null && [sent, held, draft].some((copy) => at(copy, block) === null)) continue;
        // A colleague who happens to set just what this person's lost save would have set cannot be told from that save; nor one
        // who puts a field back to just how this sheet opened from a save that was never stored.
        if (!same(mine, was) && same(theirs, reached ? was : mine)) { count.coincidences += 1; continue; }
        const words = `${place} ${seen}`;
        const byThem = !same(valueOf(held, place, opened), valueOf(before, place, opened));
        if (!same(mine, was) && !byThem && reached && !same(shown, mine)) { count.takenBack += 1; expect(same(now, shown), `taken back, and still there: ${words}`).toBe(true); }
        // What the person shows and changed, in either save, is on the layout, unless it is as a colleague left it and they were asked.
        if (!same(shown, was)) expect(same(now, shown) || (byThem && same(mine, shown) && same(now, shown)), `typed, and not there: ${words}`).toBe(true);
        // Typed by this person too, whole sections included: the API asked, or both wanted the same.
        if (byThem) expect(same(now, theirs), `a colleague's words replaced: ${words}`).toBe(true);
        if (byThem && !same(mine, was)) expect(same(now, shown), `a colleague's words left where this person had typed, untold: ${words}`).toBe(true);
      }
    }
    saw("counted", count);
    expect(count.takenBack).toBeGreaterThan(1000);
  });
});
