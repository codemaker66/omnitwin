import { describe, expect, it } from "vitest";
import { bookingFieldsChangedSinceSeen, type BookingSeen, type CalendarBookingEntry } from "@omnitwin/types";
import { msToWallInput, wallInputToMs } from "../board-time.js";
import {
  changedHoldDetails,
  combinedNote,
  fieldShown,
  formToUpdatePayload,
  initialDrawerForm,
  initialPromotionForm,
  promotionDraft,
  promotionPayload,
  promotionSeen,
  rebaseDrawerForm,
  rebasePromotionForm,
  seenForSave,
  shownFields,
  standingSeen,
  type DrawerField,
  type DrawerForm,
  type PromotionField,
  type PromotionForm,
} from "../drawer-form.js";

// ---------------------------------------------------------------------------
// Generated sessions of the drawer's own form rules. Two or three people each
// open one booking in the drawer, change its fields, make interest only
// provisional or confirm it, and save, against a stand-in for the API that
// judges with the API's own rule. When refused, each takes the booking as it
// stands by the drawer's rules and, for a note, presses one of the three.
//
// What is checked is what the people saw, recorded apart from the rules under
// test: a value counts as seen once a field showed it (when the drawer opened
// or was brought up to date, beside a draft as "Saved elsewhere", or as
// Theirs). No value anyone saved may be replaced unless the person replacing
// it had seen it; a save of both hours may not replace a pair of hours its
// person had not seen together, which each hour seen on its own does not show
// (T-1000); no save may send a field its person never changed, nor one
// its form does not show, nor write a hold's detail on a booking that is no
// longer a hold.
// ---------------------------------------------------------------------------

const PLACE = 2;
const HOLD_FIELDS: readonly DrawerField[] = ["rank", "decisionAt", "nextAction", "nextActionDueAt"];
const TEXT_FIELDS: readonly DrawerField[] = ["title", "eventType", "notes", "startsAt", "endsAt", ...HOLD_FIELDS];

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function opening(kind: "hold" | "prospect"): CalendarBookingEntry {
  return {
    entryType: "booking", id: "00000000-0000-4000-8000-0000000000c1", spaceId: "00000000-0000-4000-8000-0000000000a1",
    kind, status: "active", state: kind, title: "Guild dinner", eventType: "dinner",
    startsAt: "2026-11-14T18:00:00.000Z", endsAt: "2026-11-14T23:00:00.000Z", rank: kind === "hold" ? 1 : null, jointFlag: false,
    decisionAt: "2026-10-01T11:00:00.000Z", ownerUserId: "00000000-0000-4000-8000-0000000000b1", nextAction: "Send the menus.",
    nextActionDueAt: "2026-09-30T09:00:00.000Z", eventId: "00000000-0000-4000-8000-0000000000e1", seriesId: null,
    notes: "Doors at 18:00",
  };
}

/** A time a day after the one a field shows (a day before the sessions' dates when it shows none). */
function dayLater(value: string): string {
  return msToWallInput((wallInputToMs(value) ?? Date.parse("2026-09-29T09:00:00.000Z")) + 86_400_000);
}

/** A field's value as the edit form shows it. */
function shown(entry: CalendarBookingEntry, field: DrawerField): string {
  const value = initialDrawerForm({ kind: "edit", booking: entry })[field];
  return typeof value === "string" ? value.trim() : String(value);
}

interface Person {
  readonly who: string;
  copy: CalendarBookingEntry | null;
  form: DrawerForm;
  touched: Set<DrawerField>;
  noteToChoose: { readonly theirs: string; readonly mine: string; readonly began: string } | null;
  question: { form: PromotionForm; filled: PromotionForm; from: CalendarBookingEntry; touched: Set<DrawerField> } | null;
}

interface Outcome { readonly problems: string[]; readonly refusals: number; readonly promotions: number }

function session(random: () => number, index: number): Outcome {
  let stored = opening(random() < 0.5 ? "hold" : "prospect");
  const problems: string[] = [];
  const saw = new Map<string, Set<string>>();
  const sawBy = (who: string, field: DrawerField): Set<string> => {
    const key = `${who}:${field}`;
    const found = saw.get(key);
    if (found !== undefined) return found;
    const made = new Set<string>();
    saw.set(key, made);
    return made;
  };
  const sawHours = new Set<string>();
  const hoursOf = (entry: CalendarBookingEntry): string => `${shown(entry, "startsAt")} to ${shown(entry, "endsAt")}`;
  let refusals = 0;
  let promotions = 0;
  const pick = <T,>(items: readonly T[]): T => {
    const item = items[Math.floor(random() * items.length)];
    if (item === undefined) throw new Error("Nothing to pick");
    return item;
  };
  const people: Person[] = Array.from({ length: 2 + Math.floor(random() * 2) }, (_, n) => ({
    who: `p${String(n)}`, copy: null, form: initialDrawerForm({ kind: "edit", booking: stored }), touched: new Set(),
    noteToChoose: null, question: null,
  }));

  /** What a person's drawer now shows of every field, recorded as seen. */
  function sees(person: Person, entry: CalendarBookingEntry, form: DrawerForm, contested: readonly DrawerField[]): void {
    for (const field of TEXT_FIELDS) {
      if (!fieldShown(field, form.kind)) continue;
      const value = form[field];
      sawBy(person.who, field).add(typeof value === "string" ? value.trim() : String(value));
      if (contested.includes(field)) sawBy(person.who, field).add(shown(entry, field));
    }
    // The two hours as saved, seen together: each in its field or beside the draft.
    if ((["startsAt", "endsAt"] as const).every((field) => form[field] === shown(entry, field) || contested.includes(field))) {
      sawHours.add(`${person.who}:${hoursOf(entry)}`);
    }
  }
  function open(person: Person): void {
    person.copy = stored;
    person.form = initialDrawerForm({ kind: "edit", booking: stored });
    person.touched = new Set();
    person.noteToChoose = null;
    person.question = null;
    sees(person, stored, person.form, []);
  }
  /** A refusal: the drawer takes the booking as it stands, by its own rules. */
  function refused(person: Person, carried: Partial<Record<PromotionField, string>> = {}): void {
    refusals += 1;
    if (person.copy === null) return;
    const draft: DrawerForm = { ...person.form, ...carried };
    for (const field of Object.keys(carried)) person.touched.add(field as DrawerField);
    const now = stored;
    const rebased = rebaseDrawerForm(draft, person.copy, now);
    person.noteToChoose = rebased.contested.includes("notes")
      ? { theirs: now.notes ?? "", mine: draft.notes, began: person.copy.notes ?? "" } : null;
    person.copy = now;
    person.form = rebased.form;
    sees(person, now, rebased.form, rebased.contested);
  }
  /** Before a write lands: each value it replaces was seen by its writer. */
  function judgeLoss(person: Person, before: CalendarBookingEntry, after: CalendarBookingEntry, fields: readonly DrawerField[]): void {
    if (fields.includes("startsAt") && fields.includes("endsAt") && hoursOf(before) !== hoursOf(after) && !sawHours.has(`${person.who}:${hoursOf(before)}`)) {
      problems.push(`session ${String(index)}: ${person.who} replaced the hours ${hoursOf(before)} without having seen them together`);
    }
    for (const field of fields) {
      const was = shown(before, field);
      if (was === "" || was === shown(after, field)) continue;
      if (!sawBy(person.who, field).has(was)) {
        problems.push(`session ${String(index)}: ${person.who} replaced ${field} ${JSON.stringify(was)} without having seen it`);
      }
    }
  }

  for (let step = 0; step < 14; step += 1) {
    const person = pick(people);
    if (person.copy === null) {
      open(person);
      continue;
    }
    const roll = random();
    const token = `${person.who}s${String(step)}`;
    if (person.question !== null) {
      // The question to make interest only provisional is open.
      const question = person.question;
      if (roll < 0.5) {
        const field = pick(["decisionAt", "nextAction", "nextActionDueAt"] as const);
        if (field === "nextAction") question.form = { ...question.form, nextAction: `${question.form.nextAction} ${token}`.trim() };
        else if (field === "decisionAt") question.form = { ...question.form, decisionAt: dayLater(question.form.decisionAt) };
        else question.form = { ...question.form, nextActionDueAt: dayLater(question.form.nextActionDueAt) };
        question.touched.add(field);
        continue;
      }
      const result = promotionPayload(question.form);
      if (!result.ok) continue;
      const hold = changedHoldDetails(result.hold, question.form, question.filled, question.from);
      const seen = promotionSeen(hold, person.copy);
      for (const field of Object.keys(hold) as DrawerField[]) {
        if (!question.touched.has(field) && shown(question.from, field) !== "") {
          problems.push(`session ${String(index)}: ${person.who} sent ${field}, which they never changed, to make it provisional`);
        }
      }
      if (bookingFieldsChangedSinceSeen(shownFields(stored), seen, hold).length === 0) {
        const after: CalendarBookingEntry = { ...stored, kind: "hold", state: "hold", rank: hold.rank ?? stored.rank,
          decisionAt: hold.decisionAt ?? stored.decisionAt, nextAction: hold.nextAction ?? stored.nextAction,
          nextActionDueAt: hold.nextActionDueAt ?? stored.nextActionDueAt };
        judgeLoss(person, stored, after, ["decisionAt", "nextAction", "nextActionDueAt"]);
        stored = after;
        promotions += 1;
        person.copy = null;
        continue;
      }
      if (stored.state === "prospect") {
        refused(person);
        const newer = initialPromotionForm(stored, PLACE);
        const rebased = rebasePromotionForm(question.form, question.filled, newer, stored);
        for (const field of ["decisionAt", "nextAction", "nextActionDueAt"] as const) {
          sawBy(person.who, field).add(rebased.form[field].trim());
          if (rebased.contested.includes(field)) sawBy(person.who, field).add(newer[field].trim());
        }
        person.question = { form: rebased.form, filled: newer, from: stored, touched: question.touched };
      } else {
        refused(person, promotionDraft(question.form, question.filled));
        person.question = null;
      }
      continue;
    }
    if (roll < 0.45) {
      // An edit to a field the form shows.
      const fields = TEXT_FIELDS.filter((field) => fieldShown(field, person.form.kind));
      const field = pick(fields);
      const form = person.form;
      if (field === "startsAt") {
        const shift = (value: string): string => msToWallInput((wallInputToMs(value) ?? 0) + 1_800_000);
        person.form = { ...form, startsAt: shift(form.startsAt), endsAt: shift(form.endsAt) };
        person.touched.add("startsAt");
        person.touched.add("endsAt");
      } else if (field === "endsAt") {
        person.form = { ...form, endsAt: msToWallInput((wallInputToMs(form.endsAt) ?? 0) + 1_800_000) };
        person.touched.add("endsAt");
      } else if (field === "rank") {
        person.form = { ...form, rank: String(Number(form.rank === "" ? "1" : form.rank) + 1) };
        person.touched.add("rank");
      } else if (field === "decisionAt") {
        person.form = { ...form, decisionAt: dayLater(form.decisionAt) };
        person.touched.add(field);
      } else if (field === "nextActionDueAt") {
        person.form = { ...form, nextActionDueAt: dayLater(form.nextActionDueAt) };
        person.touched.add(field);
      } else if (field === "notes") {
        person.form = { ...form, notes: `${form.notes}\n${token}`.trim() };
        person.touched.add("notes");
        // Written with both notes shown: what Keep mine keeps.
        if (person.noteToChoose !== null) person.noteToChoose = { ...person.noteToChoose, mine: person.form.notes };
      } else if (field === "eventType") {
        person.form = { ...form, eventType: token };
        person.touched.add("eventType");
      } else if (field === "title") {
        person.form = { ...form, title: `${form.title} ${token}`.trim() };
        person.touched.add(field);
      } else if (field === "nextAction") {
        person.form = { ...form, nextAction: `${form.nextAction} ${token}`.trim() };
        person.touched.add(field);
      }
      continue;
    }
    if (roll < 0.55 && person.copy.state === "prospect") {
      const filled = initialPromotionForm(person.copy, PLACE);
      for (const field of ["decisionAt", "nextAction", "nextActionDueAt"] as const) sawBy(person.who, field).add(filled[field].trim());
      person.question = { form: filled, filled, from: person.copy, touched: new Set() };
      continue;
    }
    if (roll < 0.62 && person.copy.state === "hold") {
      // Confirm it, on the standing the drawer shows.
      if (bookingFieldsChangedSinceSeen(shownFields(stored), standingSeen(person.copy), {}).length === 0) {
        stored = { ...stored, kind: "ink", state: "ink", rank: null };
        person.copy = null;
      } else {
        refused(person);
      }
      continue;
    }
    // Save. Two notes shown: one of the three is pressed first.
    if (person.noteToChoose !== null) {
      const note = person.noteToChoose;
      const choice = pick(["theirs", "mine", "both"] as const);
      person.form = { ...person.form, notes: choice === "theirs" ? note.theirs : choice === "mine" ? note.mine : combinedNote(note.theirs, note.mine, note.began) };
      person.noteToChoose = null;
    }
    const result = formToUpdatePayload(person.form, person.copy);
    if (!result.ok) continue;
    if (!result.changed) {
      person.copy = null;
      continue;
    }
    const { seen: _none, ...change } = result.payload;
    const sent = Object.keys(change) as DrawerField[];
    for (const field of sent) {
      if (!person.touched.has(field)) problems.push(`session ${String(index)}: ${person.who} sent ${field}, which they never changed`);
      if (!fieldShown(field, person.form.kind)) problems.push(`session ${String(index)}: ${person.who} sent ${field}, which the form does not show`);
    }
    const seen: BookingSeen = seenForSave(result.payload, person.copy);
    if (bookingFieldsChangedSinceSeen(shownFields(stored), seen, change).length > 0) {
      refused(person);
      continue;
    }
    // Confirmed elsewhere: an option or a decision date would be refused every
    // time, and any other of a hold's details would sit where no form shows it.
    const holdDetails = (["rank", "jointFlag", "decisionAt", "nextAction", "nextActionDueAt"] as const).filter((field) => change[field] !== undefined);
    if (holdDetails.length > 0 && stored.kind !== "hold") {
      problems.push(`session ${String(index)}: ${person.who} wrote ${holdDetails.join(", ")} on a booking that is not a hold`);
      continue;
    }
    const after: CalendarBookingEntry = { ...stored, ...change };
    judgeLoss(person, stored, after, sent);
    stored = after;
    person.copy = null;
  }
  return { problems, refusals, promotions };
}

describe("the drawer's form rules across generated sessions", () => {
  it("never replaces a value its person had not seen, and never sends a field its person did not change or cannot see", () => {
    const random = seeded(20261216);
    const sessions = 600;
    const problems: string[] = [];
    let refusals = 0;
    let promotions = 0;
    for (let index = 0; index < sessions; index += 1) {
      const outcome = session(random, index);
      problems.push(...outcome.problems);
      refusals += outcome.refusals;
      promotions += outcome.promotions;
    }
    expect(`${String(problems.length)} problems in ${String(sessions)} sessions`, problems.slice(0, 10).join("\n"))
      .toBe(`0 problems in ${String(sessions)} sessions`);
    // The sessions met each other, and some made interest only provisional.
    expect(refusals).toBeGreaterThan(0);
    expect(promotions).toBeGreaterThan(0);
  });
});
