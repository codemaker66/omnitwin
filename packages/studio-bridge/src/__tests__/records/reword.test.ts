import type { PlanDocumentV1 } from "@omnitwin/types/plan-document";
import { PLAN_ERASED_WORD, planListedTexts } from "@omnitwin/types/plan-texts";
import { describe, expect, it } from "vitest";
import { composeDocument } from "../../core/records/compose.js";
import { rewordEvent } from "../../core/records/event.js";
import { rewordRoom } from "../../core/records/reword.js";
import type { StudioTexts } from "../../core/records/studio-texts.js";
import type { TextEdit } from "../../core/records/types.js";
import { documentOf, piece, pieceId } from "../../model/protocol/made-up.js";
import { asStudioHas, FIXTURES, generated, unmarked } from "./documents.js";
import { link } from "./studio.js";

const words = documentOf(
  piece(1, { label: "Anna Smith", notes: "Anna Smith by the door", chairStyle: "chiavari", centerpiece: "candles", stacked: [piece(3, { notes: "Ask Anna Smith" }), piece(4)] as never }),
  piece(2, { label: "Anna Smith" }),
);
const placed = (document: PlanDocumentV1): StudioTexts & { readonly room: string } => asStudioHas(document);
const room = placed(words).room;
const textsIn = (text: string | null, event: string | null = null): readonly unknown[] => {
  const made = composeDocument({ room: text, groups: null, count: null, event }, []);
  return made.kind === "document" ? made.texts : [made];
};

describe("the listed texts of a plan, reworded where they stand", () => {
  it("the named text of the named piece becomes the other words, a stack member's too, and nothing else moves", () => {
    const edits: readonly TextEdit[] = [
      { id: pieceId(1), field: "notes", text: `${PLAN_ERASED_WORD} by the door` }, { id: pieceId(3), field: "notes", text: `Ask ${PLAN_ERASED_WORD}` }, { id: pieceId(2), field: "label", text: PLAN_ERASED_WORD },
    ];
    const expected = JSON.parse(room) as { objects: Record<string, unknown>[] };
    Object.assign(expected.objects[0] ?? {}, { notes: "Erased by the door" });
    Object.assign((expected.objects[0]?.["stacked"] as object[])[0] ?? {}, { notes: "Ask Erased" });
    Object.assign(expected.objects[1] ?? {}, { label: "Erased" });
    // The same text, letter for letter, as Studio would write it: every other key where it was.
    expect(rewordRoom(room, edits)).toBe(JSON.stringify(expected));
  });

  it("a text that is to be none is no key: no note, and no name left empty", () => {
    for (const none of [null, ""]) {
      const after = rewordRoom(room, [{ id: pieceId(1), field: "notes", text: none }, { id: pieceId(3), field: "notes", text: none }, { id: pieceId(2), field: "label", text: none }]);
      expect(after).not.toMatch(/Anna Smith by|Ask Anna|"notes"/u);
      expect(textsIn(after)).toEqual([{ id: pieceId(1), field: "label", text: "Anna Smith" }, { id: pieceId(1), field: "chairStyle", text: "chiavari" }, { id: pieceId(1), field: "centerpiece", text: "candles" }]);
    }
  });

  it("with nothing to change the text is the one that was given, letter for letter, spaces and all", () => {
    const spaced = JSON.stringify(JSON.parse(room), null, 2);
    expect(rewordRoom(spaced, [])).toBe(spaced);
    expect(rewordRoom(spaced, [{ id: pieceId(9), field: "notes", text: "x" }, { id: pieceId(2), field: "label", text: "Anna Smith" }, { id: pieceId(4), field: "notes", text: null }])).toBe(spaced);
  });

  it("a text that has none yet is given one, and of two for one place the last counts", () => {
    const after = rewordRoom(room, [{ id: pieceId(2), field: "notes", text: "first" }, { id: pieceId(2), field: "notes", text: "second" }]);
    expect(textsIn(after)).toContainEqual({ id: pieceId(2), field: "notes", text: "second" });
    expect(after).not.toContain("first");
  });

  it("what the bridge does not know stays as it is, on a piece and on the room", () => {
    const odd = room.replace('"rev":2', '"rev":2,"view":{"zoom":2}').replace('"scale":1', '"scale":1,"locked":true,"__proto__":"x"');
    const after = String(rewordRoom(odd, [{ id: pieceId(1), field: "label", text: "Erased" }]));
    expect(after).toBe(odd.replace('"label":"Anna Smith"', '"label":"Erased"'));
  });

  it("the counter stays: rewording makes no plan of a sample room, and a room that cannot be read is not reworded", () => {
    expect(JSON.parse(String(rewordRoom(room, [{ id: pieceId(2), field: "label", text: "Erased" }])))).toMatchObject({ rev: 2 });
    for (const text of ["", "{", "{}", JSON.stringify(link.seedHall())]) expect(rewordRoom(text, [{ id: pieceId(2), field: "label", text: "Erased" }])).toBeNull();
  });

  it("every listed text of any plan can be reached, and then taken out: none of its words is left. What an activity is called is never nothing", () => {
    for (const { name, document } of [...FIXTURES, ...Array.from({ length: 40 }, (_, seed) => generated(seed))]) {
      const texts = planListedTexts(unmarked(document));
      const marked = texts.map((text, index) => ({ ...text, text: `word ${String(index)}` }));
      const { room: before, event } = placed(document);
      const [reworded, named] = [rewordRoom(before, marked), rewordEvent(event, marked)];
      expect(textsIn(reworded, named), name).toEqual(marked);
      const none = marked.map((text) => ({ ...text, text: null }));
      const [emptied, unnamed] = [rewordRoom(String(reworded), none), rewordEvent(named, none)];
      expect(textsIn(emptied, unnamed), name).toEqual(marked.filter(({ field }) => field === "use").map((text) => ({ ...text, text: PLAN_ERASED_WORD })));
      expect(`${String(emptied)}${String(unnamed)}`, name).not.toMatch(/word \d/u);
    }
  });
});
