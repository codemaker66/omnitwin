import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  PLAN_DOCUMENT_FRAME,
  PLAN_DOCUMENT_SCHEMA,
  PlanDocumentV1Schema,
  StoredPlanDocumentV1Schema,
  type PlanDocumentV1,
  type StoredPlanDocumentV1,
} from "../plan-document.js";
import { planOpaqueGroupId } from "../plan-rows.js";
import {
  PLAN_ERASED_WORD,
  PLAN_LISTED_TEXT_FIELDS,
  PLAN_TEXT_BOUNDS,
  clipListedText,
  planListedTexts,
  rewriteStoredTexts,
  type PlanListedTextField,
} from "../plan-texts.js";

// ---------------------------------------------------------------------------
// The texts of a plan document a person writes (the contract's T7 and 4.6).
//
// An erasure takes a name out wherever it stands. So the first case reads the
// document's schema itself, leaf by leaf, and asks each one what it can hold:
// a field added to the schema tomorrow is found by it without anyone adding it
// to a list here.
// ---------------------------------------------------------------------------

const PLAN = "5e4f0a2c-7b1d-4c3e-9f20-6a8b1c2d3e4f";
const CHAIR = "ea8b110e-b4a6-5185-8ee3-932d77508721";
const id = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

/** What an erasure looks for: a full name, of two words or more, and an address. Both invented. */
const NAME = "Morag Erasable";
const ADDRESS = ["morag.erasable", "example.test"].join("@");
/** A full name however its words are parted, an address in any case, and each inside a sentence. */
const NAMES: readonly string[] = [
  NAME, "morag erasable", "Morag\tErasable", "Morag\u00a0Erasable", "Morag\nErasable", `For ${NAME}, by the door`,
  ADDRESS, ADDRESS.toUpperCase(), `Ask ${ADDRESS}`,
];
/** What an erasure does to a text here: the name and the address out, the erasure's word in. */
const erase = (text: string): string => text.replaceAll(NAME, PLAN_ERASED_WORD).replaceAll(ADDRESS, PLAN_ERASED_WORD);

// --- Reading the schema -----------------------------------------------------

interface Leaf { readonly path: string; readonly schema: z.ZodType }
interface Definition {
  readonly type: string;
  readonly shape?: Readonly<Record<string, z.ZodType>>;
  readonly element?: z.ZodType;
  readonly innerType?: z.ZodType;
}

/** Every place in a schema where a value stands, by its path: `[]` for each entry of a list. A kind of schema this does not know stops the case. */
function leaves(schema: z.ZodType, path = ""): Leaf[] {
  const definition = schema.def as Definition;
  const under = (key: string): string => (path === "" ? key : `${path}.${key}`);
  switch (definition.type) {
    case "object":
      return Object.entries(definition.shape ?? {}).flatMap(([key, child]) => leaves(child, under(key)));
    case "array":
      return leaves(definition.element as z.ZodType, `${path}[]`);
    case "optional":
    case "nullable":
      return leaves(definition.innerType as z.ZodType, path);
    case "string":
    case "number":
    case "boolean":
    case "literal":
    case "enum":
    case "null":
    case "custom":
      return [{ path, schema }];
    default:
      throw new Error(`A kind of schema this case has not been taught to read: ${definition.type}, at ${path}`);
  }
}

/**
 * What a place in the schema can hold, asked of the schema itself:
 * "names" when it takes a full name or an address, as text or inside a record;
 * "word" when it takes a word of a person's choosing, but nothing with a space or an @ in it;
 * "none" when it takes only an id, a fixed word, a number, a yes or no, or nothing.
 */
function holds(leaf: z.ZodType): "names" | "word" | "none" {
  const takes = (value: unknown): boolean => leaf.safeParse(value).success;
  if ([...NAMES, { any: NAME }, { any: { deeper: [ADDRESS] } }, [NAME]].some(takes)) return "names";
  if (["Erasable", "erasable", "MoragErasable", "anything-at-all", planOpaqueGroupId(PLAN, NAME)].some(takes)) return "word";
  return "none";
}

const placesThatHold = (schema: z.ZodType, kind: "names" | "word"): string[] =>
  leaves(schema).filter((leaf) => holds(leaf.schema) === kind).map((leaf) => leaf.path).sort();

// --- A document with something in every place ---------------------------------

const standing = (n: number) => ({
  id: id(n), assetDefinitionId: CHAIR, positionX: 1.5, positionY: 0, positionZ: -2.25, rotationX: 0, rotationY: 1.5708, rotationZ: 0, scale: 1,
  sortOrder: n, clothed: true, clothStyle: "white" as const, tableSetting: "service-5" as const,
  chairStyle: "Victoria", centerpiece: "Grand Flora", label: `Piece ${String(n)}`,
});

const beside = {
  rigidGroups: { current: [[id(1), id(3)]], prior: [[id(4), id(5)]] },
  counts: { plannedGuests: 10 },
  brief: null,
};

/** As it travels: a piece with one stack member, each with every field, and a table set. */
const TRAVELLING: PlanDocumentV1 = PlanDocumentV1Schema.parse({
  schema: PLAN_DOCUMENT_SCHEMA, frame: PLAN_DOCUMENT_FRAME,
  room: {
    pieces: [{ ...standing(1), groupId: "grp-1", notes: "A note", stacked: [{ ...standing(2), groupId: null, notes: "A member's note" }] }],
    tableSets: [{ groupId: "grp-1", ids: [id(1)] }],
  },
  ...beside,
});

/** As the server keeps it: no note, and something carried for the piece and for its member. */
const STORED: StoredPlanDocumentV1 = StoredPlanDocumentV1Schema.parse({
  schema: PLAN_DOCUMENT_SCHEMA, frame: PLAN_DOCUMENT_FRAME,
  room: {
    pieces: [{ ...standing(1), groupId: "grp-1", carried: { seatAssignments: [{ seat: 1 }] }, stacked: [{ ...standing(2), groupId: null, carried: { other: "kept" } }] }],
    tableSets: [{ groupId: "grp-1", ids: [id(1)] }],
  },
  ...beside,
});

/** The document with one value put at a path the schema was read to have: the first entry of each list on the way. */
function planted<T>(document: T, path: string, value: unknown): T {
  const copy = JSON.parse(JSON.stringify(document)) as T;
  const steps = path.replaceAll("[]", ".0").split(".");
  let at: unknown = copy;
  for (const step of steps.slice(0, -1)) at = (at as Record<string, unknown>)[step];
  if (typeof at !== "object" || at === null) throw new Error(`Nothing stands at ${path}`);
  (at as Record<string, unknown>)[steps.at(-1) as string] = value;
  return copy;
}

/** The piece or stack member a path of the two documents above is in. */
const pieceAt = (path: string): string => (path.includes(".stacked[]") ? id(2) : id(1));
const lastKey = (path: string): string => path.split(".").at(-1) as string;

describe("the texts of a plan document", () => {
  it("every text in the document's schema is on the list or can hold no name", () => {
    // The schema was read, and deeply: these places are in it, and nothing is at a path with no name.
    const read = leaves(PlanDocumentV1Schema).map((leaf) => leaf.path);
    expect(read.length).toBeGreaterThan(40);
    for (const place of ["schema", "room.pieces[].id", "room.pieces[].stacked[].notes", "room.tableSets[].ids[]", "rigidGroups.prior[][]", "counts.plannedGuests", "brief"]) {
      expect(read).toContain(place);
    }
    expect(leaves(StoredPlanDocumentV1Schema).map((leaf) => leaf.path)).toContain("room.pieces[].stacked[].carried");

    // The places that take a full name or an address are exactly the listed texts, on a piece and on a stack member.
    const listed = ["room.pieces[]", "room.pieces[].stacked[]"].flatMap((place) => PLAN_LISTED_TEXT_FIELDS.map((field) => `${place}.${field}`)).sort();
    expect(placesThatHold(PlanDocumentV1Schema, "names")).toEqual(listed);
    // A stored document holds no note, and holds what the server kept for a piece, which may be anything.
    const kept = ["room.pieces[]", "room.pieces[].stacked[]"]
      .flatMap((place) => [...PLAN_LISTED_TEXT_FIELDS.filter((field) => field !== "notes"), "carried"].map((field) => `${place}.${field}`)).sort();
    expect(placesThatHold(StoredPlanDocumentV1Schema, "names")).toEqual(kept);

    // One kind of place takes a word of a person's choosing and nothing an erasure looks for: a group's id, which
    // admits no space and no @. An opaque group id is made from a person's words and can be found from them, so it
    // counts as an id that holds no name only once it is made with a key the server alone holds (the contract, 10).
    // It is named here so that the day another such place appears, this case says so.
    for (const schema of [PlanDocumentV1Schema, StoredPlanDocumentV1Schema]) {
      expect(placesThatHold(schema, "word")).toEqual(["room.pieces[].groupId", "room.tableSets[].groupId"]);
    }
    for (const leaf of leaves(PlanDocumentV1Schema).filter((one) => holds(one.schema) === "word")) {
      for (const name of NAMES) expect(leaf.schema.safeParse(name).success, `${leaf.path} ${JSON.stringify(name)}`).toBe(false);
    }

    // By what the functions do, not by their lists: a name put in each such place of a travelling document is listed, with its piece.
    for (const place of placesThatHold(PlanDocumentV1Schema, "names")) {
      for (const text of [NAME, ADDRESS]) {
        const document = PlanDocumentV1Schema.parse(planted(TRAVELLING, place, text));
        expect(planListedTexts(document), place).toContainEqual({ id: pieceAt(place), field: lastKey(place), text });
      }
    }
    // And a name put in each such place of a stored document is gone after an erasure's rewrite, wherever it stood.
    for (const place of placesThatHold(StoredPlanDocumentV1Schema, "names")) {
      for (const text of [NAME, ADDRESS]) {
        const value = lastKey(place) === "carried" ? { any: { deeper: [text, { deepest: `For ${text}` }] } } : text;
        const document = StoredPlanDocumentV1Schema.parse(planted(STORED, place, value));
        expect(JSON.stringify(document), place).toContain(text);
        const { stored, changed } = rewriteStoredTexts(document, erase);
        expect(changed, place).toBe(true);
        expect(JSON.stringify(stored), place).not.toContain(text);
        expect(JSON.stringify(stored), place).toContain(PLAN_ERASED_WORD);
        expect(StoredPlanDocumentV1Schema.safeParse(stored).error?.issues, place).toBeUndefined();
      }
    }
  });

  it("lists each text with its piece, in the document's order, and no empty one", () => {
    expect(planListedTexts(TRAVELLING)).toEqual([
      { id: id(1), field: "notes", text: "A note" }, { id: id(1), field: "label", text: "Piece 1" },
      { id: id(1), field: "chairStyle", text: "Victoria" }, { id: id(1), field: "centerpiece", text: "Grand Flora" },
      { id: id(2), field: "notes", text: "A member's note" }, { id: id(2), field: "label", text: "Piece 2" },
      { id: id(2), field: "chairStyle", text: "Victoria" }, { id: id(2), field: "centerpiece", text: "Grand Flora" },
    ]);
    const sparse = planted(planted(planted(TRAVELLING, "room.pieces[].chairStyle", null), "room.pieces[].centerpiece", ""), "room.pieces[].notes", "");
    expect(planListedTexts(PlanDocumentV1Schema.parse(sparse)).filter((one) => one.id === id(1))).toEqual([{ id: id(1), field: "label", text: "Piece 1" }]);
    const none = PlanDocumentV1Schema.parse({ ...TRAVELLING, room: { pieces: [], tableSets: null } });
    expect(planListedTexts(none)).toEqual([]);
  });

  it("each listed text is clipped to its own bound", () => {
    expect(Object.keys(PLAN_TEXT_BOUNDS).sort()).toEqual([...PLAN_LISTED_TEXT_FIELDS].sort());
    for (const field of PLAN_LISTED_TEXT_FIELDS) {
      const bound = PLAN_TEXT_BOUNDS[field];
      // The bound is the schema's own: the place takes a text that long and refuses one longer.
      const place = leaves(PlanDocumentV1Schema).find((leaf) => leaf.path === `room.pieces[].${field}`)?.schema as z.ZodType;
      expect(place.safeParse("x".repeat(bound)).success, field).toBe(true);
      expect(place.safeParse("x".repeat(bound + 1)).success, field).toBe(false);

      const long = Array.from({ length: bound + 37 }, (_, index) => String.fromCharCode(97 + (index % 26))).join("");
      expect(clipListedText(field, long), field).toBe(long.slice(0, bound));
      expect(clipListedText(field, long.slice(0, bound + 1)), field).toBe(long.slice(0, bound));
      for (const fits of ["", "x", long.slice(0, bound - 1), long.slice(0, bound)]) expect(clipListedText(field, fits), field).toBe(fits);

      // A length is counted as the schema counts it: a character outside the first plane once, and never cut in half.
      const faces = "😀".repeat(bound);
      expect(place.safeParse(faces).success, field).toBe(true);
      expect(place.safeParse(`${faces}😀`).success, field).toBe(false);
      expect(clipListedText(field, faces), field).toBe(faces);
      expect(clipListedText(field, `${faces}😀😀`), field).toBe(faces);
      const mixed = "a😀".repeat(bound);
      const clipped = clipListedText(field, mixed);
      expect(clipped, field).toBe("a😀".repeat(bound / 2));
      expect(place.safeParse(clipped).success, field).toBe(true);
      expect(place.safeParse(`${clipped}a`).success, field).toBe(false);
      expect(clipListedText(field, clipped), field).toBe(clipped);
    }
    expect(PLAN_TEXT_BOUNDS).toEqual({ notes: 500, label: 80, chairStyle: 40, centerpiece: 80 });
  });

  it("a rewrite changes listed texts and carried texts only, and leaves a valid stored document", () => {
    const withNames = StoredPlanDocumentV1Schema.parse(planted(planted(planted(planted(STORED,
      "room.pieces[].label", `${NAME}'s table`),
      "room.pieces[].stacked[].centerpiece", `Flowers from ${NAME}`),
      "room.pieces[].carried", { seatAssignments: [{ seat: 1, guest: NAME }], count: 3 }),
      "room.pieces[].groupId", "MoragErasable"));
    const given: string[] = [];
    const { stored, changed } = rewriteStoredTexts(withNames, (text) => {
      given.push(text);
      return erase(text);
    });
    expect(changed).toBe(true);
    // Only the texts a person writes, and the texts the server kept, were offered: no id, group, setting or fixed word.
    expect([...given].sort()).toEqual([
      `${NAME}'s table`, "Victoria", "Grand Flora", "Piece 2", "Victoria", `Flowers from ${NAME}`, NAME, "kept",
    ].sort());
    const expected = planted(planted(planted(withNames,
      "room.pieces[].label", `${PLAN_ERASED_WORD}'s table`),
      "room.pieces[].stacked[].centerpiece", `Flowers from ${PLAN_ERASED_WORD}`),
      "room.pieces[].carried", { seatAssignments: [{ seat: 1, guest: PLAN_ERASED_WORD }], count: 3 });
    expect(stored).toEqual(expected);
    expect(StoredPlanDocumentV1Schema.safeParse(stored).error?.issues).toBeUndefined();
    // What was given is as it was.
    expect(JSON.stringify(withNames)).toContain(NAME);

    // What a rewrite hands back that no document and no row holds, a null character and half of a pair, is dropped, wherever the text stands.
    expect(rewriteStoredTexts(withNames, (text) => `\ud83d${erase(text)}\u0000`)).toEqual({ stored: expected, changed: true });
    expect(rewriteStoredTexts(withNames, (text) => `${text}\u0000`)).toEqual({ stored: withNames, changed: false });

    // Nothing to change: the same document, and it says so.
    const same = rewriteStoredTexts(withNames, (text) => text);
    expect(same.changed).toBe(false);
    expect(same.stored).toBe(withNames);
    expect(rewriteStoredTexts(STORED, erase)).toEqual({ stored: STORED, changed: false });

    // A rewrite may make a text longer than its place holds, or leave nothing of it: the document stays one the schema takes.
    const longer = rewriteStoredTexts(withNames, (text) => `${text} ${"and more ".repeat(20)}`);
    expect(StoredPlanDocumentV1Schema.safeParse(longer.stored).error?.issues).toBeUndefined();
    const [piece] = longer.stored.room.pieces;
    expect(piece?.label).toBe(clipListedText("label", `${NAME}'s table ${"and more ".repeat(20)}`));
    expect(piece?.label).toHaveLength(80);
    expect(piece?.chairStyle).toHaveLength(40);
    expect(piece?.stacked?.[0]?.centerpiece).toHaveLength(80);
    const emptied = rewriteStoredTexts(withNames, () => "");
    expect(StoredPlanDocumentV1Schema.safeParse(emptied.stored).error?.issues).toBeUndefined();
    // A label cannot be empty, so a label with nothing left is no label; a style and a centrepiece may be empty.
    expect(Object.hasOwn(emptied.stored.room.pieces[0] as object, "label")).toBe(false);
    expect(emptied.stored.room.pieces[0]).toMatchObject({ chairStyle: "", centerpiece: "" });
    expect(emptied.changed).toBe(true);
  });

  it("a text anywhere under `carried`, two levels down included, goes through the rewrite, and is not clipped", () => {
    const long = `${NAME} `.repeat(120);
    const carried = {
      top: NAME,
      one: { two: [NAME, { three: `Seat ${NAME} by the door`, four: [[ADDRESS]] }] },
      long,
      count: 5, nothing: null, yes: true, list: [1, "kept as it is", null],
      // A key is left as it is, as it is on a row.
      [NAME]: "under a key that is a name",
    };
    const withCarried = StoredPlanDocumentV1Schema.parse(planted(planted(STORED, "room.pieces[].carried", carried), "room.pieces[].stacked[].carried", { deep: { deeper: { deepest: NAME } } }));
    const lengthen = (text: string): string => text.replaceAll(NAME, `${PLAN_ERASED_WORD} and a good deal more besides`).replaceAll(ADDRESS, PLAN_ERASED_WORD);
    const { stored, changed } = rewriteStoredTexts(withCarried, lengthen);
    expect(changed).toBe(true);
    const [piece] = stored.room.pieces;
    expect(piece?.carried).toEqual({
      top: lengthen(NAME),
      one: { two: [lengthen(NAME), { three: lengthen(`Seat ${NAME} by the door`), four: [[PLAN_ERASED_WORD]] }] },
      long: lengthen(long),
      count: 5, nothing: null, yes: true, list: [1, "kept as it is", null],
      [NAME]: "under a key that is a name",
    });
    expect(piece?.stacked?.[0]?.carried).toEqual({ deep: { deeper: { deepest: lengthen(NAME) } } });
    // Far past any listed text's bound, and whole.
    expect((piece?.carried?.["long"] as string).length).toBe(lengthen(long).length);
    expect(lengthen(long).length).toBeGreaterThan(4000);
    expect(StoredPlanDocumentV1Schema.safeParse(stored).error?.issues).toBeUndefined();
    // The same rewrite does clip a listed text.
    const label = rewriteStoredTexts(StoredPlanDocumentV1Schema.parse(planted(STORED, "room.pieces[].label", `${NAME} ${NAME} ${NAME}`)), lengthen).stored.room.pieces[0]?.label;
    expect(label).toHaveLength(80);
    // Carried values that hold no name are the very same values afterwards.
    const untouched = rewriteStoredTexts(withCarried, (text) => text);
    expect(untouched.stored.room.pieces[0]?.carried).toBe(withCarried.room.pieces[0]?.carried);
  });

  it("the word an erasure leaves is the erasure's own", () => {
    expect(PLAN_ERASED_WORD).toBe("Erased");
    // The erasure's word, read where the erasure service writes it. A test of that service holds the two by import.
    const service = readFileSync(fileURLToPath(new URL("../../../api/src/services/people-erasure-text.ts", import.meta.url)), "utf8");
    expect(/^export const ERASED_TEXT = "([^"]+)";\r?$/mu.exec(service)?.[1]).toBe(PLAN_ERASED_WORD);
    // It fits every listed text, so a text that was only a name is never clipped to less than the word.
    for (const field of PLAN_LISTED_TEXT_FIELDS satisfies readonly PlanListedTextField[]) expect(clipListedText(field, PLAN_ERASED_WORD)).toBe(PLAN_ERASED_WORD);
    // And it is not itself something an erasure would take out again.
    expect(erase(PLAN_ERASED_WORD)).toBe(PLAN_ERASED_WORD);
    expect(PLAN_ERASED_WORD).toMatch(/^[^\s@]+$/u);
  });
});
