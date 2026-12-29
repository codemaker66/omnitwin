import type { PlanBrief } from "@omnitwin/types/plan-brief";
import { planDocumentDigest, planDocumentShown, type PlanDocumentV1 } from "@omnitwin/types/plan-document";
import { PLAN_ERASED_WORD } from "@omnitwin/types/plan-texts";
import { describe, expect, it } from "vitest";
import { composeDocument } from "../../core/records/compose.js";
import { eventText, eventUnder, remarksOf, rewordEvent, staysOfEvent } from "../../core/records/event.js";
import type { ComposeResult } from "../../core/records/types.js";
import { activity, briefOf, documentOf, PLAN } from "../../model/protocol/made-up.js";
import { beside } from "./beside.js";
import { anEvent, asStudioHas, FIXTURES, generated, WRITTEN } from "./documents.js";

// ---------------------------------------------------------------------------
// The event beside a plan: what of it travels, what stays on the device, and
// that Studio's own reader changes nothing of what it is given.
// ---------------------------------------------------------------------------

type Entry = Readonly<Record<string, unknown>>;
interface Event { readonly plan: Entry & { readonly entries: readonly Entry[] }; readonly linen: unknown; readonly reduced: unknown; readonly stops: unknown }
const { cleanPlan } = await beside<{ readonly cleanPlan: (raw: unknown) => Event["plan"] }>("studio/deskPlan.js");

const eventful = (more: Partial<PlanBrief>): PlanDocumentV1 => ({ ...documentOf(), brief: briefOf(more) });
const read = (text: string | null): Event => JSON.parse(String(text)) as Event;
const composed = (event: string | null, held = false): ComposeResult => composeDocument({ ...asStudioHas(documentOf()), event }, [], held);
const briefIn = (result: ComposeResult): unknown => (result.kind === "document" ? result.document.brief : result);

/** An event as Studio writes it once somebody has given all it asks for, with words of their own beside it. */
const REMARKS = { notes: "Ask the band about the piano", questions: "Is there a lift?", linen: false, reduced: true, note: "Two in wheelchairs" };
function remarked(document: PlanDocumentV1): string {
  const event = read(asStudioHas(document).event);
  return JSON.stringify({ ...event, linen: REMARKS.linen, reduced: REMARKS.reduced, plan: { ...event.plan, notes: REMARKS.notes, questions: REMARKS.questions, entries: event.plan.entries.map((entry, index) => ({ ...entry, note: index === 0 ? REMARKS.note : "" })) } });
}

describe("what of an event travels with its plan", () => {
  it("its name, its day, its guests, whose the Hall is, its running order and how the guests go; and none of what somebody wrote down for themselves", () => {
    const result = composed(remarked(anEvent.document));
    expect(briefIn(result)).toEqual(anEvent.document.brief);
    expect(JSON.stringify(result)).not.toMatch(/piano|lift|wheelchairs|linen|reduced/u);
  });

  it("nothing where nobody has given anything: no record of an event, and one as Studio makes it, are no work of anybody's", () => {
    const made = JSON.stringify({ plan: { ...cleanPlan({}), draftId: PLAN }, stops: [], linen: true, reduced: null });
    for (const event of [null, made]) expect(composed(event)).toMatchObject({ kind: "document", event: "none", digest: planDocumentDigest(documentOf()) });
    // Words for themselves alone make no version of the plan either.
    expect(composed(made.replace('"notes":""', '"notes":"Ask the band"'))).toMatchObject({ kind: "document", event: "none", digest: planDocumentDigest(documentOf()) });
  });

  it("a text that Studio cut to its length goes without the space at its end, and without half a character", () => {
    const event = read(asStudioHas(anEvent.document).event);
    const cut = JSON.stringify({ ...event, plan: { ...event.plan, title: `${"a".repeat(78)} \ud83c`, entries: event.plan.entries.map((entry) => ({ ...entry, use: "Drinks " })) } });
    expect(briefIn(composed(cut))).toMatchObject({ title: "a".repeat(78), schedule: [{ use: "Drinks" }, { use: "Drinks" }, { use: "Drinks" }, { use: "Drinks" }] });
  });

  it("an event that cannot be read is a fault, and is never taken for none", () => {
    for (const event of ["", "{", "null", "{}", '{"plan":{"title":"Dinner"}}', '{"plan":{"title":"Dinner","entries":[null]}}']) expect(composed(event), event).toEqual({ kind: "fault", fault: "event-unreadable" });
  });

  it("a field that has no place here stops the save, wherever it stands: it is never left behind without a word", () => {
    const event = read(asStudioHas(anEvent.document).event);
    const [first, ...others] = event.plan.entries;
    const flow = event.plan["flow"] as { readonly links: readonly object[] };
    const strange = { menu: "Haggis" };
    const events = [
      { ...event, ...strange }, { ...event, plan: { ...event.plan, ...strange } }, { ...event, plan: { ...event.plan, entries: [{ ...first, ...strange }, ...others] } },
      { ...event, plan: { ...event.plan, flow: { ...flow, ...strange } } }, { ...event, plan: { ...event.plan, flow: { ...flow, links: [{ ...flow.links[0], ...strange }] } } },
    ];
    expect(composed(JSON.stringify(event)).kind).toBe("document");
    for (const one of events) expect(composed(JSON.stringify(one)), JSON.stringify(one).slice(0, 80)).not.toMatchObject({ kind: "document" });
  });

  it("an activity that Studio has given no key is not sent, and is named by its place", () => {
    const event = read(asStudioHas(eventful({ schedule: [activity(1)] })).event);
    const [first] = event.plan.entries;
    const { key: _key, ...bare } = first ?? {};
    expect(composed(JSON.stringify({ ...event, plan: { ...event.plan, entries: [bare] } }))).toMatchObject({ kind: "refused", why: "invalid", paths: ["brief.schedule.0.key"] });
  });
});

describe("an event under a reader who was not given the plan's own", () => {
  it("stays on the device whatever is in it: the document is the one they were given, and its texts are told beside it", () => {
    const result = composed(remarked(anEvent.document), true);
    const given = planDocumentShown(documentOf(), ["brief"]);
    expect(result).toMatchObject({ kind: "document", document: given, digest: planDocumentDigest(given), texts: [], event: "here" });
    expect(result.kind === "document" ? result.keptTexts.map(({ text }) => text) : []).toEqual(["Drummond and Hay", "Drinks", "Dinner", "Dancing", "Photographs"]);
  });

  it("one that cannot be read is no fault of a plan that says nothing of it", () => {
    expect(composed("{", true)).toMatchObject({ kind: "document", event: "here" });
    expect(composed(null, true)).toMatchObject({ kind: "document", event: "none" });
  });
});

describe("a plan's event placed on a device", () => {
  it("Studio's own cleaning changes nothing of it, whatever a plan can hold: it would come back as work that nobody did", () => {
    let tried = 0;
    for (const { name, document } of [...FIXTURES, ...WRITTEN, ...Array.from({ length: 300 }, (_, seed) => generated(seed))]) {
      const { event } = asStudioHas(document);
      if (event === null) continue;
      tried += 1;
      const { plan } = read(event);
      // The Studio in this repository knows no keys yet, and leaves them out.
      expect({ ...cleanPlan(plan), entries: plan.entries.map(({ key }, index) => ({ key, ...cleanPlan(plan).entries[index] })) }, name).toEqual(plan);
    }
    expect(tried).toBeGreaterThan(100);
  });

  it("what somebody wrote down for themselves stays where it was, and an activity's note goes where the activity goes", () => {
    const [first, second, third, fourth] = anEvent.document.brief?.schedule ?? [];
    if (first === undefined || second === undefined || third === undefined || fourth === undefined) throw new Error("It has four");
    const newer = eventful({ title: "Hay and Drummond", schedule: [second, { ...first, time: "18:30" }, third] });
    const event = read(asStudioHas(newer, null, remarked(anEvent.document)).event);
    expect(event).toMatchObject({ linen: REMARKS.linen, reduced: REMARKS.reduced, plan: { title: "Hay and Drummond", notes: REMARKS.notes, questions: REMARKS.questions } });
    expect(event.plan.entries.map(({ time, note }) => [time, note])).toEqual([["19:00", ""], ["18:30", REMARKS.note], ["01:30", ""]]);
  });

  it("the note of an activity that is gone goes to the event's own notes and stays there, once, whoever took the activity out", () => {
    const [first, second] = anEvent.document.brief?.schedule ?? [];
    if (first === undefined || second === undefined) throw new Error("It has two");
    const gone = `${REMARKS.notes}\nActivity at ${first.time}, no longer in the running order: ${REMARKS.note}`;
    const without = asStudioHas(eventful({ schedule: [second] }), null, remarked(anEvent.document));
    expect(read(without.event).plan).toMatchObject({ notes: gone, questions: REMARKS.questions, entries: [{ key: second.key, note: "" }] });
    // Placed again, with the activity there once more or with no event at all, it is neither doubled nor lost.
    expect(read(asStudioHas(anEvent.document, null, without.event).event).plan.notes).toBe(gone);
    // Beside a copy of before, which has the note at its activity still, as when another version is brought back.
    expect(read(eventText(null, PLAN, [without.event, remarked(anEvent.document)])).plan.notes).toBe(gone);
    // Letters of it inside another of their notes are not that note.
    const longer = `1${REMARKS.note}`;
    const beside = asStudioHas(eventful({ schedule: [second] }), null, remarked(anEvent.document).replace(REMARKS.notes, longer));
    expect(read(beside.event).plan.notes).toBe(`${longer}\nActivity at ${first.time}, no longer in the running order: ${REMARKS.note}`);
    const none = asStudioHas({ ...anEvent.document, brief: null }, null, remarked(anEvent.document));
    expect(read(none.event).plan).toMatchObject({ notes: gone, entries: [] });
    // After a sign-out nobody knows the time of it any more.
    const left = remarksOf(remarked(anEvent.document));
    expect(read(eventText(null, PLAN, [left])).plan.notes).toBe(`${REMARKS.notes}\nAn activity, no longer in the running order: ${REMARKS.note}`);
  });

  it("after a sign-out only those words are left, and come back to their places when the plan is placed again", () => {
    const [first] = anEvent.document.brief?.schedule ?? [];
    const left = remarksOf(remarked(anEvent.document));
    expect(read(left)).toEqual({
      plan: { draftId: PLAN, title: "", date: "", guests: "", exclusive: false, entries: [{ key: first?.key, id: "", use: "", note: REMARKS.note }], notes: REMARKS.notes, questions: REMARKS.questions },
      stops: [], linen: REMARKS.linen, reduced: REMARKS.reduced,
    });
    expect(read(asStudioHas(anEvent.document, null, left).event)).toEqual(read(remarked(anEvent.document)));
    expect([remarksOf(asStudioHas(anEvent.document).event), remarksOf(null), remarksOf("{")]).toEqual([null, null, null]);
  });

  it("a plan with no event leaves no event there, and keeps those words", () => {
    expect(asStudioHas(documentOf()).event).toBeNull();
    const event = asStudioHas(documentOf(), null, remarked(anEvent.document)).event;
    const { notes, ...plan } = read(event).plan;
    expect(plan).toMatchObject({ title: "", date: "", guests: "", exclusive: false, entries: [], questions: REMARKS.questions, draftId: PLAN });
    expect([String(notes).startsWith(`${REMARKS.notes}\n`), String(notes).endsWith(REMARKS.note)]).toEqual([true, true]);
    expect(briefIn(composed(event))).toBeNull();
  });

  it("under another plan's name it is the same event, with the words that were there first", () => {
    const other = PLAN.replace(/^.{8}/u, "ffffffff");
    const mine = remarked(eventful({ title: "Mine" })).replace(REMARKS.notes, "Mine alone");
    const event = read(eventUnder(remarked(anEvent.document), other, [mine, remarked(anEvent.document)]));
    expect(event.plan).toMatchObject({ draftId: other, title: "Drummond and Hay", notes: "Mine alone", questions: REMARKS.questions });
    expect(event.plan.entries.map(({ note }) => note)).toEqual([REMARKS.note, "", "", ""]);
    const theirs = remarked(anEvent.document).replace(REMARKS.note, "Mine alone");
    expect(read(eventUnder(remarked(anEvent.document), other, [theirs, remarked(anEvent.document)])).plan.entries[0]?.note).toBe("Mine alone");
    expect([eventUnder("{", other, []), eventUnder(null, other, [])]).toEqual(["{", null]);
  });
});

describe("what the page tells of an event", () => {
  it("that its details stay here, to a reader who was not given the plan's; and that somebody's own notes do, to everybody", () => {
    const bare = asStudioHas(anEvent.document).event;
    expect([staysOfEvent(null, true), staysOfEvent(bare, false), staysOfEvent(bare, true), staysOfEvent(remarked(anEvent.document), false), staysOfEvent(remarked(anEvent.document), true)])
      .toEqual([[], [], ["event"], ["event/questions", "event/notes"], ["event", "event/questions", "event/notes"]]);
    // A note of the event's own or an activity's is a note; a question for the venue is told by the name its field has.
    const without = (...words: readonly string[]): string => words.reduce((text, word) => text.replace(word, ""), remarked(anEvent.document));
    expect([without(REMARKS.notes, REMARKS.questions), without(REMARKS.note, REMARKS.questions), without(REMARKS.notes, REMARKS.note)].map((text) => staysOfEvent(text, false)))
      .toEqual([["event/notes"], ["event/notes"], ["event/questions"]]);
  });
});

describe("words taken out of an event", () => {
  it("out of its name and out of what an activity is called, by its key, and out of nothing else", () => {
    const text = remarked(anEvent.document);
    const [first] = anEvent.document.brief?.schedule ?? [];
    const after = rewordEvent(text, [{ id: "brief", field: "title", text: `${PLAN_ERASED_WORD} and Hay` }, { id: String(first?.key), field: "use", text: null }, { id: "another", field: "use", text: "x" }]);
    expect(after).toBe(text.replace("Drummond and Hay", "Erased and Hay").replace('"use":"Drinks"', '"use":"Erased"'));
  });

  it("with nothing to change it is the text that was given, letter for letter; and one that cannot be read is not reworded", () => {
    const text = JSON.stringify(read(remarked(anEvent.document)), null, 2);
    expect([rewordEvent(text, []), rewordEvent(null, []), rewordEvent("{", [{ id: "brief", field: "title", text: "x" }])]).toEqual([text, null, null]);
  });
});
