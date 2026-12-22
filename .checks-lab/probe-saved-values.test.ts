import { appendFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  SETUP_PHASES, ZONES, emptyEventInstructions, EventInstructionsSchema, normalizeProtectedPremises,
  type EventInstructions,
} from "@omnitwin/types";
import { mergeInstructions, type InstructionsCollision } from "../../../../api/src/lib/event-instructions-merge.js";
import { normalizeForSave } from "../../components/editor/EventDetailsPanel.js";
import { cutWhereAlike, draftWithSaved, openedWithSaved, savedFields, stillCollides } from "../event-details-saved-values.js";

// Checks lab, measuring only: the sheet's own handling of a refused save against the API's own merge, over many made-up
// layouts. Values come from small sets, so that two people often change the same field.

const OUT = process.env["LAB_OUT"] ?? process.env["PROBE_OUT"] ?? "";
const saw = (label: string, value: unknown): void => { const line = `${label} ${JSON.stringify(value)}`; console.log(line); if (OUT !== "") appendFileSync(`${OUT}/probe-saved-values-observed.txt`, `${line}\n`, "utf8"); };

let seed = 935;
function random(): number { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)] as T;
const maybe = <T>(make: () => T, share = 0.5): T | undefined => random() < share ? make() : undefined;
// Some of them long: five lines two people share, with one of them their own, at the end or at the beginning.
const SHARED = "Coats left\nPiper at ten\nNo candles\nFire exit clear";
const words = (): string => pick(["", "North", "North ", "North\nwall", "North wall", "South", "A longer note, with a comma", `${SHARED}\nNorth`, `${SHARED}\nSouth`, `North\n${SHARED}`, `South\n${SHARED}`]);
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
const byLine = (text: string): string => text.split("\n").map((line) => line.split(/\s+/u).filter((word) => word !== "").join(" ")).join("\n").trim();
/** A value with each text in it as its lines of words, one space between them. */
const asWords = (value: unknown): unknown => typeof value === "string" ? byLine(value) : Array.isArray(value) ? value.map(asWords)
  : typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value).map(([key, held]) => [key, asWords(held)])) : value;
const reads = (text: string): string => text === "Now empty" ? "" : byLine(text);
const at = (copy: unknown, path: string): unknown => path.split(".").reduce<unknown>((held, key) => typeof held === "object" && held !== null ? (held as Record<string, unknown>)[key] : undefined, copy);
function put(copy: unknown, [key, ...rest]: readonly string[], value: unknown): unknown {
  if (key === undefined) return value;
  const out = { ...(typeof copy === "object" ? copy as Record<string, unknown> : {}) };
  const inner = put(out[key], rest, value);
  if (inner === undefined) return Object.fromEntries(Object.entries(out).filter(([other]) => other !== key));
  out[key] = inner;
  return out;
}

describe("a refused save, answered with what is saved, against the API's own merge", () => {
  it("loses no typing, overwrites nothing, and does not collide there again", { timeout: 170000 }, () => {
    const count = { layouts: 0, refused: 0, collisions: 0, cutShort: 0, longAndWhole: 0, nothingLeft: 0, changedBetween: 0, askedAgain: 0, typedOn: 0, settledByTyping: 0, askedForNothing: 0 };
    const places = new Set<string>();
    for (let n = 0; n < 12000; n += 1) {
      count.layouts += 1;
      const opened = changed(changed(emptyEventInstructions(), 0.6), 0.2);
      const stored = changed(opened, 0.35);
      const draft = changed(opened, 0.35);
      const sent = normalizeForSave(draft);
      const first = mergeInstructions(opened, sent, stored);
      if (first.kind === "merged") continue;
      const told = plain(first.collisions) as readonly InstructionsCollision[];
      count.refused += 1;
      count.collisions += told.length;
      for (const one of told) places.add(one.at);
      const seen = JSON.stringify({ n, opened, stored, draft, told });

      // Every collision is shown, in words, and stands.
      expect(told.filter((one) => !stillCollides(one, opened, sent)), seen).toEqual([]);
      const fields = savedFields(told, opened, sent, draft);
      expect(fields).toHaveLength(told.length);
      expect(fields.filter((field) => field.section === null || field.words.includes("can't be shown") || /[{}[\]"]/u.test(field.words)), seen).toEqual([]);

      // Of a value the notice cuts short, every line left out stands in the person's own words too: nothing they would lose is out of sight.
      for (const { at: place, words: whole, mine: own } of fields) {
        const short = cutWhereAlike(whole, own);
        if (short === null) {
          if (whole.split("\n").length > 4) count.longAndWhole += 1;
          continue;
        }
        count.cutShort += 1;
        const readable = new Set([...short.saved.replace(/ ?…$/u, "").split("\n"), ...own.split("\n")]);
        expect(whole.split("\n").filter((line) => !readable.has(line)), `${place} ${seen}`).toEqual([]);
        // And where a line of the person's own is left out, the saved value has it.
        const mineReadable = new Set([...short.mine.replace(/ ?…$/u, "").split("\n"), ...whole.split("\n")]);
        expect(own.split("\n").filter((line) => !mineReadable.has(line)), `${place} ${seen}`).toEqual([]);
      }

      // Use what is saved, then save: no collision, and the layout is the person's save with the saved values left in place.
      const saved = openedWithSaved(told, opened, sent);
      if (saved === null) throw new Error(`cannot be used: ${seen}`);
      const after = draftWithSaved(told, draft, saved);
      const second = mergeInstructions(saved, normalizeForSave(after), stored);
      const mine = mergeInstructions(opened, sent, stored, told);
      if (second.kind !== "merged" || mine.kind !== "merged") throw new Error(`collides again: ${seen}`);
      const expected = told.reduce<unknown>((copy, one) => put(copy, one.at.split("."), at(stored, one.at)), plain(mine.instructions));
      expect(asWords(plain(settle(second.instructions))), seen).toEqual(asWords(plain(settle(expected as EventInstructions))));
      if (JSON.stringify(normalizeForSave(after)) === JSON.stringify(saved)) count.nothingLeft += 1;

      // Another change lands before that save: whatever those fields hold by then stays, and none of them is asked about again.
      const later = changed(stored, 0.3);
      const third = mergeInstructions(saved, normalizeForSave(after), later);
      count.changedBetween += 1;
      if (third.kind === "merged") {
        for (const one of told) expect(asWords(plain(at(third.instructions, one.at))), `${one.at} ${JSON.stringify(later)} ${seen}`).toEqual(asWords(plain(at(later, one.at))));
      } else {
        count.askedAgain += 1;
        expect(third.collisions.filter((one) => told.some((was) => was.at === one.at)), `${JSON.stringify(later)} ${seen}`).toEqual([]);
      }

      // The person types on before answering. A field the sheet calls settled is one the API would not refuse, and what is
      // used is then only what still stands.
      const typed = changed(draft, 0.25);
      count.typedOn += 1;
      const standing = told.filter((one) => stillCollides(one, opened, normalizeForSave(typed)));
      if (standing.length < told.length) count.settledByTyping += 1;
      const now = mergeInstructions(opened, normalizeForSave(typed), stored);
      const colliding = now.kind === "conflict" ? now.collisions.map((one) => one.at) : [];
      expect(colliding.filter((one) => told.some((was) => was.at === one) && !standing.some((was) => was.at === one)), `${JSON.stringify(typed)} ${seen}`).toEqual([]);
      // And nobody is ever asked to choose between two texts that read the same, now or after typing on.
      expect([...fields, ...savedFields(standing, opened, sent, typed)].filter(({ words: there, mine: own }) => reads(there) === reads(own)), `two that read the same ${JSON.stringify(typed)} ${seen}`).toEqual([]);
      // Counted, not asserted: a field asked about although the API would by now take the save as it stands there.
      const near = (a: string, b: string): boolean => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);
      for (const one of standing) if (!colliding.some((other) => near(one.at, other))) { count.askedForNothing += 1; places.add(`${one.at} asked for nothing`); }
      const savedNow = openedWithSaved(standing, opened, sent);
      if (savedNow === null) throw new Error(`cannot be used after typing: ${seen}`);
      const next = mergeInstructions(savedNow, normalizeForSave(draftWithSaved(standing, typed, savedNow)), stored);
      if (next.kind === "conflict") expect(next.collisions.filter((one) => told.some((was) => was.at === one.at)), `${JSON.stringify(typed)} ${seen}`).toEqual([]);
    }
    saw("counted", count);
    saw("places", [...places].sort());
    expect(count.refused).toBeGreaterThan(2000);
    expect(Math.min(count.cutShort, count.longAndWhole)).toBeGreaterThan(100);
  });
});
