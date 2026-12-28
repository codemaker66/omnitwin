import type { PlanDocumentV1 } from "@omnitwin/types/plan-document";
import { PLAN_BRIEF_TEXT_FIELDS, PLAN_LISTED_TEXT_FIELDS, planListedTexts, type PlanListedText } from "@omnitwin/types/plan-texts";
import { describe, expect, it } from "vitest";
import { composeDocument } from "../../core/records/compose.js";
import { rewordEvent } from "../../core/records/event.js";
import { rewordRoom } from "../../core/records/reword.js";
import { deviceKey, scopeOf } from "../../core/records/scope.js";
import type { BridgeRecordV1, ComposeResult, TextEdit } from "../../core/records/types.js";
import { annasPlan, PLAN } from "../../model/protocol/made-up.js";
import { ModelRecords, newDevice, type ModelDevice } from "../../model/protocol/records.js";
import { VENUE } from "../../model/protocol/server.js";
import { Session } from "../../model/protocol/session.js";
import { asStudioHas, FIXTURES, generated, heldIn, SAVED, WRITTEN } from "./documents.js";

// ---------------------------------------------------------------------------
// The machine was proven over made-up records that keep a document whole in
// one text. It is told the same of every plan by these, which keep it as
// Studio does: the same digest, the same count, the same listed texts and kept
// notes, before and after some of the words are taken out or are others.
// ---------------------------------------------------------------------------

const scope = scopeOf("anna", VENUE.id, PLAN);
const EVERY = [...FIXTURES, ...WRITTEN, ...Array.from({ length: 60 }, (_, seed) => generated(seed))];

/** A record as the machine writes it, of a page that has opened a plan. */
const session = new Session(annasPlan());
await session.open(PLAN);
const opened = JSON.parse(session.deviceAt(0).kept.get(deviceKey(scope, "bridge", "base")) ?? "null") as BridgeRecordV1;
const recordWith = (heldIds: readonly string[]): BridgeRecordV1 => ({ ...opened, base: opened.base === null ? null : { ...opened.base, heldIds } });

function madeUp(document: PlanDocumentV1): { readonly device: ModelDevice; readonly records: ModelRecords } {
  const device = newDevice();
  const records = new ModelRecords(device, { memory: null, wrote: () => undefined });
  expect(records.place({ scope, over: records.look(scope).mark, put: { kind: "document", document, savedAt: SAVED }, record: recordWith(heldIn(document)), orInTab: false })).toBe("placed");
  return { device, records };
}

/** What the machine goes by. The made-up records leave an empty note out, and an empty note is no note. */
function told(result: ComposeResult | null): unknown {
  if (result === null || result.kind === "fault") return result;
  const { pieces, texts, keptTexts, event } = result;
  return { kind: result.kind, pieces, texts, keptTexts, event, ...(result.kind === "document" ? { digest: result.digest, carriesNote: result.carriesNote } : { why: result.why, paths: result.paths }) };
}

/** Some of its words are taken out, and some are others: every second one, whichever they are. */
const editsOf = (texts: readonly PlanListedText[]): readonly TextEdit[] =>
  texts.flatMap(({ id, field }, index) => (index % 2 === 0 ? [{ id, field, text: index % 4 === 0 ? null : `other words ${String(index)}` }] : []));

describe("the machine is told the same by Studio's records as by the made-up ones", () => {
  it("of every plan as it was placed", () => {
    for (const { name, document } of EVERY) {
      expect(told(composeDocument(asStudioHas(document), heldIn(document))), name).toEqual(told(madeUp(document).records.look(scope).copy));
    }
  });

  it("of every plan when some of its words are taken out or are others", () => {
    const fields = new Set<string>();
    for (const { name, document } of EVERY) {
      const edits = editsOf(planListedTexts(document));
      for (const { field } of edits) fields.add(field);
      const texts = asStudioHas(document);
      const { records } = madeUp(document);
      expect(records.rewrite(scope, records.look(scope).mark, edits, () => recordWith(heldIn(document)), false), name).toBe("placed");
      expect(told(composeDocument({ ...texts, room: rewordRoom(texts.room, edits), event: rewordEvent(texts.event, edits) }, heldIn(document))), name).toEqual(told(records.look(scope).copy));
    }
    expect([...fields].sort()).toEqual([...PLAN_LISTED_TEXT_FIELDS, ...PLAN_BRIEF_TEXT_FIELDS].sort());
  });

  it("of a note that is on the device for a piece whose note this reader was not given, and of such a piece that is gone", () => {
    const held = EVERY.filter(({ document }) => heldIn(document).length > 0);
    expect(held.length).toBeGreaterThan(10);
    for (const { name, document } of held) {
      const [first = ""] = heldIn(document);
      const { device, records } = madeUp(document);
      const texts = asStudioHas(document);
      const key = deviceKey(scope, "studio", "room");
      const room = device.kept.get(key) ?? "";
      const noted = (text: string): string => text.replace(`"id":"${first}"`, `"id":"${first}","notes":"typed here"`);
      device.kept.set(key, noted(room));
      const mine = composeDocument({ ...texts, room: noted(texts.room) }, heldIn(document));
      expect(told(mine), name).toEqual(told(records.look(scope).copy));
      expect(mine.kind === "document" ? mine.keptTexts : mine, name).toEqual([{ id: first, field: "notes", text: "typed here" }]);
      const elsewhere = first.replace(/^.{8}/u, "ffffffff");
      const gone = (text: string): string => text.replaceAll(first, elsewhere);
      device.kept.set(key, gone(room));
      expect(told(composeDocument({ ...texts, room: gone(texts.room), groups: texts.groups === null ? null : gone(texts.groups) }, heldIn(document))), name).toEqual(told(records.look(scope).copy));
    }
  });

  it("of a room that is not there, once the bridge has a record of the plan", () => {
    const [first] = EVERY;
    if (first === undefined) throw new Error("no plan");
    const { device, records } = madeUp(first.document);
    device.kept.delete(deviceKey(scope, "studio", "room"));
    expect(composeDocument({ room: null, groups: null, count: null, event: null }, [])).toEqual(records.look(scope).copy);
  });
});
