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
import { projectPlanDocument } from "../plan-projection.js";
import { planOpaqueGroupId } from "../plan-rows.js";
import { TABLE_SETTING_TOKENS } from "../plan-table-service.js";
import {
  PLAN_BRIEF_TEXT_FIELDS,
  PLAN_BRIEF_TEXT_ID,
  PLAN_ERASED_WORD,
  PLAN_LISTED_TEXT_FIELDS,
  PLAN_TEXT_BOUNDS,
  clipListedText,
  planListedTexts,
  rewritePlanRowTexts,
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
/** A dining table, which wears its number unless its label is a person's words. */
const ROUND_TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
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
/** The same for one word of the name, which is all of a name a group's id can hold. */
const eraseWord = (text: string): string => text.replaceAll("Erasable", PLAN_ERASED_WORD);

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
  brief: {
    title: "Winter dinner", date: "2027-01-23", guests: "96", exclusive: false,
    schedule: [
      { key: id(20), room: "grand-hall" as const, use: "Dinner", time: "19:00", fold: 0 as const, setup: "", finish: "", layout: "dinner" as const, guests: "", covers: "", coversReview: false },
      { key: id(21), room: "saloon" as const, use: "Drinks", time: "18:00", fold: 0 as const, setup: "", finish: "", layout: "" as const, guests: "", covers: "", coversReview: false },
    ],
    flow: {
      start: "saloon" as const, total: 96,
      links: [{ from: "saloon" as const, to: "grand-hall" as const, kind: "timed" as const, unit: "everyone" as const, amount: 0, time: "18:50", end: "", duration: 10, fold: 0 as const, endFold: 0 as const }],
    },
  },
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

/** The piece, stack member or activity a path of the two documents above is in, or the event itself. */
const pieceAt = (path: string): string => {
  if (path === "brief.title") return PLAN_BRIEF_TEXT_ID;
  if (path.startsWith("brief.schedule")) return id(20);
  return path.includes(".stacked[]") ? id(2) : id(1);
};
/** The brief's own texts, by their places in the schema. */
const IN_THE_BRIEF = ["brief.schedule[].use", "brief.title"];
const lastKey = (path: string): string => path.split(".").at(-1) as string;

describe("the texts of a plan document", () => {
  it("every text in the document's schema is on the list or can hold no name", () => {
    // The schema was read, and deeply: these places are in it, and nothing is at a path with no name.
    const read = leaves(PlanDocumentV1Schema).map((leaf) => leaf.path);
    expect(read.length).toBeGreaterThan(40);
    for (const place of ["schema", "room.pieces[].id", "room.pieces[].stacked[].notes", "room.tableSets[].ids[]", "rigidGroups.prior[][]", "counts.plannedGuests", "brief.date", "brief.schedule[].key", "brief.flow.links[].kind"]) {
      expect(read).toContain(place);
    }
    expect(leaves(StoredPlanDocumentV1Schema).map((leaf) => leaf.path)).toContain("room.pieces[].stacked[].carried");

    // The places that take a full name or an address are exactly the listed texts, on a piece and on a stack member.
    const listed = [...["room.pieces[]", "room.pieces[].stacked[]"].flatMap((place) => PLAN_LISTED_TEXT_FIELDS.map((field) => `${place}.${field}`)), ...IN_THE_BRIEF].sort();
    expect(placesThatHold(PlanDocumentV1Schema, "names")).toEqual(listed);
    // A stored document holds no note, and holds what the server kept for a piece, which may be anything.
    const kept = [...["room.pieces[]", "room.pieces[].stacked[]"]
      .flatMap((place) => [...PLAN_LISTED_TEXT_FIELDS.filter((field) => field !== "notes"), "carried"].map((field) => `${place}.${field}`)), ...IN_THE_BRIEF].sort();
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
    // So is a word of a name in each place that takes no more than a word: a group's id, on a piece and in a table set.
    for (const place of placesThatHold(StoredPlanDocumentV1Schema, "word")) {
      const document = StoredPlanDocumentV1Schema.parse(planted(STORED, place, "table-Erasable"));
      const { stored, changed } = rewriteStoredTexts(document, eraseWord);
      expect(changed, place).toBe(true);
      expect(stored, place).toEqual(planted(STORED, place, "table-Erased"));
      expect(StoredPlanDocumentV1Schema.safeParse(stored).error?.issues, place).toBeUndefined();
    }
  });

  it("lists each text with its piece, in the document's order, and no empty one", () => {
    expect(planListedTexts(TRAVELLING)).toEqual([
      { id: id(1), field: "notes", text: "A note" }, { id: id(1), field: "label", text: "Piece 1" },
      { id: id(1), field: "chairStyle", text: "Victoria" }, { id: id(1), field: "centerpiece", text: "Grand Flora" },
      { id: id(2), field: "notes", text: "A member's note" }, { id: id(2), field: "label", text: "Piece 2" },
      { id: id(2), field: "chairStyle", text: "Victoria" }, { id: id(2), field: "centerpiece", text: "Grand Flora" },
      { id: "brief", field: "title", text: "Winter dinner" }, { id: id(20), field: "use", text: "Dinner" }, { id: id(21), field: "use", text: "Drinks" },
    ]);
    expect(planListedTexts(PlanDocumentV1Schema.parse(planted(TRAVELLING, "brief.title", ""))).map(({ field }) => field)).not.toContain("title");
    const sparse = planted(planted(planted(TRAVELLING, "room.pieces[].chairStyle", null), "room.pieces[].centerpiece", ""), "room.pieces[].notes", "");
    expect(planListedTexts(PlanDocumentV1Schema.parse(sparse)).filter((one) => one.id === id(1))).toEqual([{ id: id(1), field: "label", text: "Piece 1" }]);
    const none = PlanDocumentV1Schema.parse({ ...TRAVELLING, room: { pieces: [], tableSets: null }, brief: null });
    expect(planListedTexts(none)).toEqual([]);
  });

  it("each listed text is clipped to its own bound", () => {
    expect(Object.keys(PLAN_TEXT_BOUNDS).sort()).toEqual([...PLAN_LISTED_TEXT_FIELDS, ...PLAN_BRIEF_TEXT_FIELDS].sort());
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
    expect(PLAN_TEXT_BOUNDS).toEqual({ notes: 500, label: 80, chairStyle: 40, centerpiece: 80, title: 80, use: 30 });
  });

  it("the event's texts are clipped as Studio counts them, with no room at their ends and no half of a pair", () => {
    for (const field of PLAN_BRIEF_TEXT_FIELDS) {
      const bound = PLAN_TEXT_BOUNDS[field];
      const place = leaves(PlanDocumentV1Schema).find((leaf) => leaf.path === IN_THE_BRIEF.find((path) => path.endsWith(field)))?.schema as z.ZodType;
      const takes = (text: string): boolean => place.safeParse(text).success;
      expect([takes("x".repeat(bound)), takes("x".repeat(bound + 1)), takes(" x"), takes("x ")], field).toEqual([true, false, false, false]);
      expect(clipListedText(field, "x".repeat(bound + 9)), field).toBe("x".repeat(bound));
      expect(clipListedText(field, `  ${"x".repeat(bound)}`), field).toBe("x".repeat(bound));
      // A pair counts twice here, so half of the bound of them fits, and one that would be cut in half is left out.
      const faces = "😀".repeat(bound / 2);
      expect([takes(faces), takes(`${faces}😀`)], field).toEqual([true, false]);
      expect(clipListedText(field, `${faces}😀`), field).toBe(faces);
      expect(clipListedText(field, `a${faces}`), field).toBe(`a${"😀".repeat(bound / 2 - 1)}`);
      // What the cut leaves at the end is trimmed again.
      expect(clipListedText(field, `${"x".repeat(bound - 1)} and more`), field).toBe("x".repeat(bound - 1));
      for (const fits of ["x", "Dinner", faces]) expect(clipListedText(field, fits), field).toBe(fits);
    }
  });

  it("an erasure that leaves nothing of the event leaves no brief, and an activity is always called something", () => {
    const named = (more: Record<string, unknown>): StoredPlanDocumentV1 => StoredPlanDocumentV1Schema.parse({ ...STORED, brief: { ...beside.brief, ...more } });
    expect(rewriteStoredTexts(named({ title: NAME, date: "", guests: "", schedule: [], flow: undefined }), () => "").stored.brief).toBeNull();
    expect(rewriteStoredTexts(named({ title: NAME }), () => "").stored.brief).toMatchObject({ title: "", date: "2027-01-23", schedule: [{ use: PLAN_ERASED_WORD }, { use: PLAN_ERASED_WORD }] });
    // Only an activity names them: that is a change, and the event's name and everything beside it stand.
    const one = rewriteStoredTexts(StoredPlanDocumentV1Schema.parse(planted(STORED, "brief.schedule[].use", `Toast by ${NAME}`)), erase);
    expect(one.changed).toBe(true);
    expect(one.stored).toEqual(planted(STORED, "brief.schedule[].use", `Toast by ${PLAN_ERASED_WORD}`));
    expect(one.stored.brief?.schedule[1]).toBe(rewriteStoredTexts(one.stored, erase).stored.brief?.schedule[1]);
  });

  it("a rewrite changes listed texts, group ids and carried texts only, and leaves a valid stored document", () => {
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
    // Only the texts a person can write, a group's id among them, and the texts the server kept, were offered: no
    // piece's id, setting or fixed word.
    expect([...given].sort()).toEqual([
      `${NAME}'s table`, "Victoria", "Grand Flora", "Piece 2", "Victoria", `Flowers from ${NAME}`, NAME, "kept", "MoragErasable", "grp-1",
      "Winter dinner", "Dinner", "Drinks",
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
    // A group's id cannot be empty, and a piece whose group had an id is still in a group: the id is the word.
    expect(emptied.stored.room.pieces[0]?.groupId).toBe(PLAN_ERASED_WORD);
    expect(emptied.stored.room.tableSets?.[0]?.groupId).toBe(PLAN_ERASED_WORD);
    // A label cannot be empty, so a label with nothing left is no label; a style and a centrepiece may be empty.
    expect(Object.hasOwn(emptied.stored.room.pieces[0] as object, "label")).toBe(false);
    expect(emptied.stored.room.pieces[0]).toMatchObject({ chairStyle: "", centerpiece: "" });
    expect(emptied.changed).toBe(true);
  });

  it("a group's id is reworded wherever the document names the group, the same way each time, and is still an id", () => {
    const three = (groupId: string): StoredPlanDocumentV1 => StoredPlanDocumentV1Schema.parse({
      ...STORED,
      room: {
        pieces: [
          { ...standing(1), groupId }, { ...standing(2), groupId }, { ...standing(3), groupId: "grp-7" }, { ...standing(4), groupId: null }, standing(5),
        ],
        tableSets: [{ groupId, ids: [id(1), id(2)] }, { groupId: "grp-7", ids: [id(3)] }],
      },
    });
    const groupsOf = (document: StoredPlanDocumentV1): readonly unknown[] =>
      [...document.room.pieces.map((piece) => piece.groupId), ...(document.room.tableSets ?? []).map((set) => set.groupId)];
    // The chairs stay with their table: the one id is one id afterwards, in the pieces and in the table set.
    const { stored, changed } = rewriteStoredTexts(three("Erasable-table"), eraseWord);
    expect(changed).toBe(true);
    expect(stored).toEqual(three("Erased-table"));
    // Only a table set names it: that alone is a change, and the pieces are the very same.
    const setAlone = StoredPlanDocumentV1Schema.parse(planted(STORED, "room.tableSets[].groupId", "Erasable"));
    const one = rewriteStoredTexts(setAlone, eraseWord);
    expect(one.changed).toBe(true);
    expect(one.stored).toEqual(planted(STORED, "room.tableSets[].groupId", "Erased"));
    expect(one.stored.room.pieces[0]).toBe(setAlone.room.pieces[0]);

    // Whatever a rewrite hands back, what is kept is an id the document holds: at most 120 characters, a character
    // outside the first plane counted once and never cut in half, with no space and no @ in it.
    const cases: readonly (readonly [(text: string) => string, string])[] = [
      [(text) => `${text}${"-and-more".repeat(20)}`, `Erasable-table${"-and-more".repeat(20)}`.slice(0, 120)],
      [() => "😀".repeat(130), "😀".repeat(120)],
      [() => "to be erased @ once", "tobeerasedonce"],
      [() => " @\u0000\ud83d", PLAN_ERASED_WORD],
    ];
    for (const [rewrite, expected] of cases) {
      const kept = rewriteStoredTexts(three("Erasable-table"), rewrite).stored;
      expect(StoredPlanDocumentV1Schema.safeParse(kept).error?.issues).toBeUndefined();
      expect([...groupsOf(kept).slice(0, 2), groupsOf(kept)[5]], expected).toEqual([expected, expected, expected]);
      // A piece with no group, or none said, is as it was.
      expect(groupsOf(kept).slice(3, 5)).toEqual([null, undefined]);
    }
    // An id a group travels under is nobody's words, and none is made here: it is neither offered nor changed.
    const opaque = planOpaqueGroupId(PLAN, "top table");
    const offered: string[] = [];
    const taken = rewriteStoredTexts(three(opaque), (text) => { offered.push(text); return text === "grp-7" ? opaque : text; }).stored;
    expect(groupsOf(taken)).toEqual([opaque, opaque, PLAN_ERASED_WORD, null, undefined, opaque, PLAN_ERASED_WORD]);
    expect(offered).not.toContain(opaque);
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

  it("a row's details are reworded by the document's own rules, and are the same details when nothing changed", () => {
    const lengthen = (text: string): string => text.replaceAll(NAME, `${PLAN_ERASED_WORD} and a good deal more besides`);
    const fits = (bound: number): string => `${NAME} ${"x".repeat(bound - NAME.length - 1)}`;
    // Each of the four listed texts under the key a row has it by: clipped to its bound when it fitted before.
    const listed = { notes: fits(500), displayLabel: fits(80), chairStyle: fits(40), centerpiece: fits(80) };
    const details = {
      ...listed, groupId: "Morag-table", clothed: true, clothStyle: "white", tableSetting: null, serviceToken: "service-5",
      seatAssignments: [{ seat: 1, guest: NAME, deeper: { deepest: [`For ${NAME}`, 4, null] } }],
    };
    const reworded = rewritePlanRowTexts(details, lengthen);
    expect(reworded).toEqual({
      ...details,
      notes: clipListedText("notes", lengthen(listed.notes)), displayLabel: clipListedText("label", lengthen(listed.displayLabel)),
      chairStyle: clipListedText("chairStyle", lengthen(listed.chairStyle)), centerpiece: clipListedText("centerpiece", lengthen(listed.centerpiece)),
      seatAssignments: [{ seat: 1, guest: lengthen(NAME), deeper: { deepest: [lengthen(`For ${NAME}`), 4, null] } }],
    });
    expect([reworded.notes, reworded.displayLabel, reworded.chairStyle, reworded.centerpiece].map((text) => text.length)).toEqual([500, 80, 40, 80]);
    // What was given is as it was.
    expect(JSON.stringify(details)).toContain(NAME);

    // A text that did not fit its field is in no document's field: the server carries it, whole, and so it stays whole.
    const over = { notes: `${fits(500)}y`, displayLabel: `${fits(80)}y`, chairStyle: `${fits(40)}y`, centerpiece: `${fits(80)}y`, groupId: `${NAME} and ${NAME}` };
    expect(rewritePlanRowTexts(over, lengthen)).toEqual({
      notes: lengthen(over.notes), displayLabel: lengthen(over.displayLabel), chairStyle: lengthen(over.chairStyle), centerpiece: lengthen(over.centerpiece),
      groupId: lengthen(over.groupId),
    });

    // A group's id as in the document: an id before, an id after; one it travels under is left.
    const opaque = planOpaqueGroupId(PLAN, "top table");
    expect(rewritePlanRowTexts({ groupId: "Erasable-table", other: 1 }, eraseWord)).toEqual({ groupId: "Erased-table", other: 1 });
    expect(rewritePlanRowTexts({ groupId: "Erasable-table" }, (text) => `${text} @ ${"y".repeat(200)}`)).toEqual({ groupId: `Erasable-table${"y".repeat(106)}` });
    expect(rewritePlanRowTexts({ groupId: opaque, displayLabel: "x" }, () => "y")).toEqual({ groupId: opaque, displayLabel: "y" });
    // A label with nothing left of it is no label; a style, a centrepiece and a note may be empty.
    expect(rewritePlanRowTexts({ displayLabel: NAME, chairStyle: NAME, centerpiece: NAME, notes: NAME }, () => "")).toEqual({ chairStyle: "", centerpiece: "", notes: "" });
    // A null character and half of a pair are in no row either.
    expect(rewritePlanRowTexts({ notes: "a", other: ["b"] }, (text) => `\ud83d${text}\u0000!`)).toEqual({ notes: "a!", other: ["b!"] });
    // A key is left as it is, however it reads.
    expect(rewritePlanRowTexts({ [NAME]: NAME }, erase)).toEqual({ [NAME]: PLAN_ERASED_WORD });

    // Nothing to change: the very same value, whatever a row's details are.
    for (const same of [details, {}, null, undefined, 4, "loose words", ["a list", { of: "things" }]]) {
      expect(rewritePlanRowTexts<unknown>(same, (text) => text.replaceAll("nobody here", PLAN_ERASED_WORD))).toBe(same);
    }
    // Details that are no record are the server's to carry: reworded all the same, and never clipped.
    expect(rewritePlanRowTexts([NAME, { label: `${NAME} `.repeat(20) }], erase)).toEqual([PLAN_ERASED_WORD, { label: `${PLAN_ERASED_WORD} `.repeat(20) }]);
    expect(rewritePlanRowTexts<string>(NAME, erase)).toBe(PLAN_ERASED_WORD);
  });

  it("over generated documents the reworded document's rows are its rows reworded, notes apart", () => {
    // What keeps a plan's rows the rows of its document after an erasure: one rule for both. A person's name is put
    // wherever a text can stand, at every length around the bounds, and taken out as the erasure takes one out: a word
    // is always left in its place. (A rewrite that left nothing of a table's label would have it wear its number.)
    const names: readonly { readonly name: string; readonly word: string }[] = [
      // Longer than the erasure's word, and shorter, so a text grows too, past its bound at times.
      { name: "Morag Erasable", word: "Erasable" }, { name: "Jo Li", word: "Li" },
    ];
    let state = 20_261_222;
    const next = (): number => {
      state = (state + 0x6d2b79f5) >>> 0;
      let mixed = Math.imul(state ^ (state >>> 15), state | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 0x100000000;
    };
    const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)] as T;
    const sometimes = (chance: number): boolean => next() < chance;
    const seen = { changed: 0, unchanged: 0, clipped: 0, groups: 0, sets: 0, carriedPastBound: 0, members: 0 };

    for (let round = 0; round < 1500; round += 1) {
      const { name, word } = pick(names);
      const rewrite = (text: string): string => text.replaceAll(name, PLAN_ERASED_WORD).replaceAll(word, PLAN_ERASED_WORD);
      const named = sometimes(0.8);
      /** A text of a length around a bound, or far from it, that names the person or does not. */
      const words = (bound: number): string => {
        const length = pick([1, 5, bound - 2, bound - 1, bound, Math.ceil(bound / 2)]);
        const text = named && sometimes(0.6)
          ? `${pick(["", "For ", "😀 "])}${pick([name, word, `${name}, ${name}`])}${pick(["", "'s own", "😀"])}`
          : pick(["Victoria", "Table 3", "table 12", "Top Table"]);
        return Array.from(text + "x".repeat(Math.max(0, length - Array.from(text).length))).slice(0, bound).join("");
      };
      const group = (): string => (named
        ? pick(["grp-1", `${word}-table`, word, `t-${word}-${"y".repeat(117 - word.length)}`, planOpaqueGroupId(PLAN, `the ${name}s`)])
        : pick(["grp-1", "grp-2"]));
      const over = (length: number): string => `${named ? name : "nobody"} ${"x".repeat(length)}`;
      const carried = (): Record<string, unknown> => ({
        ...(sometimes(0.3) ? { seatAssignments: [{ seat: 1, guest: over(3), deeper: { list: [over(1), null, 3] } }] } : {}),
        // A known key whose value the document cannot hold; now and then one it could, as an earlier erasure can leave it.
        ...(sometimes(0.3) ? { displayLabel: pick([over(90), `Table ${"0".repeat(90)}4`, words(80)]) } : {}),
        ...(sometimes(0.2) ? { chairStyle: pick([over(60), words(40), 7]) } : {}),
        ...(sometimes(0.2) ? { centerpiece: pick([over(90), words(80)]) } : {}),
        ...(sometimes(0.3) ? { groupId: pick([over(4), over(130), group()]) } : {}),
      });
      const dressed = (n: number) => {
        const kept = carried();
        return {
          ...standing(n), clothed: pick([true, false, null]), tableSetting: pick([null, ...TABLE_SETTING_TOKENS]),
          chairStyle: pick([null, "", words(40)]), centerpiece: pick([null, "", words(80)]),
          label: sometimes(0.7) ? words(80) : undefined, ...(Object.keys(kept).length === 0 ? {} : { carried: kept }),
        };
      };
      let serial = 0;
      const pieces = Array.from({ length: 1 + Math.floor(next() * 5) }, () => {
        serial += 1;
        const assetDefinitionId = pick([CHAIR, ROUND_TABLE, ROUND_TABLE]);
        const base = { ...dressed(serial), assetDefinitionId, ...(sometimes(0.6) ? { groupId: pick([null, group()]) } : {}) };
        if (!sometimes(0.3)) return base;
        const stacked = Array.from({ length: 1 + Math.floor(next() * 3) }, () => {
          serial += 1;
          seen.members += 1;
          return { ...dressed(serial), assetDefinitionId };
        });
        return { ...base, stacked };
      });
      const tableSets = sometimes(0.5) ? [{ groupId: group(), ids: [id(1)] }, { groupId: "grp-9", ids: [] }] : null;
      const document = StoredPlanDocumentV1Schema.parse(JSON.parse(JSON.stringify({ ...STORED, rigidGroups: null, room: { pieces, tableSets } })));
      const where = `round ${String(round)}`;

      const { stored, changed } = rewriteStoredTexts(document, rewrite);
      expect(StoredPlanDocumentV1Schema.safeParse(stored).error?.issues, where).toBeUndefined();
      const before = projectPlanDocument(document);
      const after = projectPlanDocument(stored);
      expect(before.map((row) => ({ ...row, metadata: rewritePlanRowTexts(row.metadata, rewrite) })), where).toEqual(after);
      expect(JSON.stringify([stored, after]), where).not.toContain(name);
      // A note is the row's alone, laid beside those details by the writer: it is reworded there, and moves nothing else.
      for (const [index, row] of before.entries()) {
        const { notes, ...rest } = rewritePlanRowTexts<Readonly<Record<string, unknown>>>({ ...row.metadata, notes: words(500) }, rewrite);
        expect(rest, where).toEqual(after[index]?.metadata ?? {});
        expect(typeof notes === "string" && Array.from(notes).length <= 500 && !notes.includes(name), where).toBe(true);
      }

      // What the rounds met, so that none of it is held by nothing.
      seen[changed ? "changed" : "unchanged"] += 1;
      const texts = (one: StoredPlanDocumentV1): readonly (string | null | undefined)[] => one.room.pieces.flatMap((piece) => [piece.label, piece.chairStyle, piece.centerpiece]);
      if (texts(document).some((text, index) => typeof text === "string" && rewrite(text) !== texts(stored)[index])) seen.clipped += 1;
      if (stored.room.pieces.some((piece, index) => piece.groupId !== document.room.pieces[index]?.groupId)) seen.groups += 1;
      if (stored.room.tableSets?.[0]?.groupId !== document.room.tableSets?.[0]?.groupId) seen.sets += 1;
      const label = after.map((row) => row.metadata?.["displayLabel"]);
      if (label.some((text) => typeof text === "string" && text.length > 80 && text.includes(PLAN_ERASED_WORD))) seen.carriedPastBound += 1;
    }
    for (const [what, times] of Object.entries(seen)) expect(times, what).toBeGreaterThan(20);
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
