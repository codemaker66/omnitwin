import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  PLAN_DOCUMENT_LIMITS,
  PlanDocumentV1Schema,
  StoredPlanDocumentV1Schema,
  planContentDigest,
  planDocumentDigest,
  planDocumentShown,
  planPieceCount,
  withNotesWithheld,
  type PlanDocumentV1,
  type PlanPiece,
  type PlanStackMember,
} from "../plan-document.js";
import {
  DOCUMENT_FIXTURE_NAMES, PLAN_FIXTURE_NAMES, REPORTED_FIXTURE_NAMES, documentFixture, planFixture, reportedFixture,
} from "./plan-fixtures/read.js";

const TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const CHAIR = "ea8b110e-b4a6-5185-8ee3-932d77508721";

/** The nth id of this file. */
function id(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function member(n: number, more: Partial<PlanStackMember> = {}): PlanStackMember {
  return {
    id: id(n), assetDefinitionId: CHAIR, positionX: 0, positionY: 0, positionZ: 0,
    rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, ...more,
  };
}

function piece(n: number, more: Partial<PlanPiece> = {}): PlanPiece {
  return { ...member(n), ...more };
}

function plan(pieces: readonly PlanPiece[], more: Partial<PlanDocumentV1> = {}): PlanDocumentV1 {
  return {
    schema: "plan-document.v1", frame: "real_m_v1", room: { pieces: [...pieces], tableSets: null },
    rigidGroups: null, counts: { plannedGuests: null }, brief: null, ...more,
  };
}

const BRIEF: NonNullable<PlanDocumentV1["brief"]> = {
  title: "Winter dinner", date: "2027-01-23", guests: "96", exclusive: false, schedule: [],
};

/** Where the schema refuses a document; empty when it does not. */
function refusedAt(document: unknown): string[] {
  const result = PlanDocumentV1Schema.safeParse(document);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join("."));
}

/** A plan with every kind of record in it, values a float holds badly among them. */
const EVERYTHING = plan([], {
  room: {
    pieces: [
      piece(1, {
        assetDefinitionId: TABLE, positionX: 1 / 3, rotationY: 40, sortOrder: 0, groupId: "set-1", clothed: true, clothStyle: "white",
        tableSetting: "service-37", chairStyle: "chiavari", centerpiece: "Low winter greens", label: "Top table", notes: "By the door",
      }),
      piece(2, { groupId: "set-1", clothed: null, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, noteHeld: true }),
      piece(3, { groupId: null, scale: 100, stacked: [member(4, { groupId: null, notes: "Keep the top one dry" }), member(5, { notes: "" })] }),
    ],
    tableSets: [{ groupId: "set-1", ids: [id(1), id(2), id(99)] }],
  },
  rigidGroups: { current: [[id(1), id(2)]], prior: [[id(70), id(71), id(72)]] },
  counts: { plannedGuests: 120 },
});

describe("the plan document", () => {
  it("accepts a plan with every kind of record, and changes nothing in it", () => {
    const sent = JSON.parse(JSON.stringify(EVERYTHING)) as unknown;
    expect(PlanDocumentV1Schema.parse(sent)).toEqual(EVERYTHING);
    expect(JSON.stringify(PlanDocumentV1Schema.parse(sent))).toHaveLength(JSON.stringify(EVERYTHING).length);
    expect(planPieceCount(EVERYTHING)).toBe(5);
  });

  it.each(PLAN_FIXTURE_NAMES)("accepts the %s fixture's document", (name) => {
    const { document } = planFixture(name);
    expect(PlanDocumentV1Schema.parse(document)).toEqual(document);
  });

  it.each([...REPORTED_FIXTURE_NAMES, ...DOCUMENT_FIXTURE_NAMES])("accepts the %s fixture's document", (name) => {
    const document = name === "held-member" || name === "held-base" ? documentFixture(name).document : reportedFixture(name).document;
    expect(PlanDocumentV1Schema.parse(document)).toEqual(document);
  });

  // A plan whose room record has no list of table sets, as every row plan, and one whose list is empty, as a plan
  // saved in Studio with no tables can be, are two plans: the bridge writes the first with no `groups` and the second
  // with an empty one (the contract's 3.7 and 3.9).
  it("keeps a plan with no table sets apart from one with an empty list of them, everywhere it goes", () => {
    const none = plan([piece(1, { notes: "By the door" })]);
    const empty: PlanDocumentV1 = { ...none, room: { ...none.room, tableSets: [] } };
    for (const [document, tableSets] of [[none, null], [empty, []]] as const) {
      const sent = JSON.parse(JSON.stringify(document)) as unknown;
      expect(PlanDocumentV1Schema.parse(sent).room.tableSets).toStrictEqual(tableSets);
      expect(withNotesWithheld(document).room.tableSets).toStrictEqual(tableSets);
    }
    expect(planDocumentDigest(none)).not.toBe(planDocumentDigest(empty));
    expect(planContentDigest(none)).not.toBe(planContentDigest(empty));
    expect(planDocumentDigest(withNotesWithheld(none))).not.toBe(planDocumentDigest(withNotesWithheld(empty)));
  });

  it("keeps absent, null and a value apart", () => {
    const parsed = PlanDocumentV1Schema.parse(plan([piece(1), piece(2, { clothed: null }), piece(3, { clothed: false })]));
    expect(parsed.room.pieces.map((one) => ("clothed" in one ? one.clothed : "absent"))).toEqual(["absent", null, false]);
  });

  it.each<[string, unknown, string]>([
    ["at the top", { ...EVERYTHING, seating: [] }, ""],
    ["in the room", { ...plan([]), room: { pieces: [], tableSets: null, selected: null } }, "room"],
    ["on a piece", plan([{ ...piece(1), guestName: "nobody" } as PlanPiece]), "room.pieces.0"],
    ["carried, on a piece that travels", plan([{ ...piece(1), carried: {} } as PlanPiece]), "room.pieces.0"],
    ["on a stack member", plan([piece(1, { stacked: [{ ...member(2), selected: true } as PlanStackMember] })]), "room.pieces.0.stacked.0"],
    ["in the counts", { ...plan([]), counts: { plannedGuests: null, seated: 4 } }, "counts"],
    ["in a table set", plan([], { room: { pieces: [], tableSets: [{ groupId: "a", ids: [], name: "x" } as never] } }), "room.tableSets.0"],
    ["in the rigid groups", plan([], { rigidGroups: { current: [], prior: [], version: 1 } as never }), "rigidGroups"],
    // Version 1 does not carry a lock on a piece: no writer of the platform makes one (the contract's 1.7).
    ["on a piece, for its lock", plan([{ ...piece(1), locked: true } as PlanPiece]), "room.pieces.0"],
    ["on a stack member, for its lock", plan([piece(1, { stacked: [{ ...member(2), locked: true } as PlanStackMember] })]), "room.pieces.0.stacked.0"],
  ])("refuses a key nobody named %s, with its path", (_where, document, path) => {
    expect(refusedAt(document)).toEqual([path]);
  });

  it.each<[string, Partial<Record<keyof PlanPiece, unknown>>]>([
    ["an id in capitals", { id: "A1EF4D89-7786-4878-BEE1-87B3FAC28200" }],
    ["an id the older 2D editor makes", { id: "local-12" }],
    ["a place past the column", { positionX: 100_000 }],
    ["a height past the column", { positionY: -100_000 }],
    ["a place that is no number", { positionZ: Number.NaN }],
    ["a place as text", { positionZ: "1.000" }],
    ["a turn without end", { rotationY: 1_000_000 }],
    ["a tilt past the column", { rotationX: 1000 }],
    ["a scale below nothing", { scale: -0.001 }],
    ["a scale above 100", { scale: 100.001 }],
    ["half an order", { sortOrder: 0.5 }],
    ["an order below nothing", { sortOrder: -1 }],
    ["a group id with a space", { groupId: "table four" }],
    ["a group id with an @", { groupId: "four@hall" }],
    ["an empty group id", { groupId: "" }],
    ["a group id of 121", { groupId: "g".repeat(121) }],
    ["a cloth nobody has", { clothStyle: "red" }],
    ["a service past the last", { tableSetting: "service-64" }],
    ["a chair style of 41", { chairStyle: "s".repeat(41) }],
    ["a centrepiece of 81", { centerpiece: "c".repeat(81) }],
    ["an empty label", { label: "" }],
    ["a label of 81", { label: "l".repeat(81) }],
    ["a note of 501", { notes: "n".repeat(501) }],
    ["a mark that says no", { noteHeld: false }],
    ["a null character in a label", { label: "Table\u00004" }],
    ["half of a pair in a centrepiece", { centerpiece: "flowers \ud83c" }],
    ["an empty stack", { stacked: [] }],
    ["a stack of 17", { stacked: Array.from({ length: 16 }, (_, n) => member(n + 2)) }],
  ])("refuses %s", (_what, wrong) => {
    const paths = new Set(refusedAt(plan([{ ...piece(1), ...wrong } as PlanPiece])));
    expect([...paths]).toEqual([`room.pieces.0.${Object.keys(wrong)[0] ?? ""}`]);
  });

  it("holds every value at its bound", () => {
    expect(refusedAt(plan([piece(1, {
      positionX: 99_999.999, positionY: -99_999.999, rotationX: -999.99999, rotationY: 999_999.9, scale: 0, groupId: "g".repeat(120),
      chairStyle: "s".repeat(40), centerpiece: "c".repeat(80), label: "l".repeat(80), notes: "n".repeat(500),
      stacked: Array.from({ length: PLAN_DOCUMENT_LIMITS.stackMembers }, (_, n) => member(n + 2)),
    })]))).toEqual([]);
  });

  it("refuses one id twice, in the room or in a stack, and a stack of two kinds", () => {
    expect(refusedAt(plan([piece(1), piece(1)]))).toEqual(["room.pieces.1.id"]);
    expect(refusedAt(plan([piece(1), piece(2, { stacked: [member(1)] })]))).toEqual(["room.pieces.1.stacked.0.id"]);
    expect(refusedAt(plan([piece(1, { stacked: [member(2, { assetDefinitionId: TABLE })] })])))
      .toEqual(["room.pieces.0.stacked.0.assetDefinitionId"]);
  });

  it("refuses a stack member that belongs to a table or holds a stack of its own", () => {
    expect(refusedAt(plan([piece(1, { stacked: [{ ...member(2), groupId: "set-1" } as never] })])))
      .toEqual(["room.pieces.0.stacked.0.groupId"]);
    expect(refusedAt(plan([piece(1, { stacked: [{ ...member(2), stacked: [member(3)] } as PlanStackMember] })])))
      .toEqual(["room.pieces.0.stacked.0"]);
  });

  it("holds the table sets and the rigid groups to their rules", () => {
    const many = (from: number, count: number): string[] => Array.from({ length: count }, (_, n) => id(from + n));
    const sets = (ids: readonly string[][]): PlanDocumentV1 =>
      plan([], { room: { pieces: [], tableSets: ids.map((row, n) => ({ groupId: `set-${String(n)}`, ids: row })) } });
    expect(refusedAt(sets([many(0, 1200), many(2000, 800)]))).toEqual([]);
    expect(refusedAt(sets([many(0, 1200), many(2000, 801)]))).toEqual(["room.tableSets"]);
    const groups = (current: string[][], prior: string[][] = []): PlanDocumentV1 => plan([], { rigidGroups: { current, prior } });
    expect(refusedAt(groups([many(0, 2)], [many(5, 3)]))).toEqual([]);
    expect(refusedAt(groups([many(0, 1)]))).toEqual(["rigidGroups.current.0"]);
    expect(refusedAt(groups([many(0, 2)], [many(1, 2)]))).toEqual(["rigidGroups"]);
    expect(refusedAt(groups([many(0, 1200)], [many(2000, 801)]))).toEqual(["rigidGroups"]);
  });

  it("holds planned guests to a whole number from 1", () => {
    for (const plannedGuests of [0, -1, 1.5, 1_000_000, "40"]) {
      expect(refusedAt({ ...plan([]), counts: { plannedGuests } }), String(plannedGuests)).toEqual(["counts.plannedGuests"]);
    }
  });

  it("holds a brief whole, says what is wrong with one by its place, and takes none with nothing in it", () => {
    expect(refusedAt(plan([], { brief: BRIEF }))).toEqual([]);
    expect(refusedAt({ ...plan([]), brief: { ...BRIEF, date: "23 January" } })).toEqual(["brief.date"]);
    expect(refusedAt({ ...plan([]), brief: { ...BRIEF, notes: "Ring the bell" } })).toEqual(["brief"]);
    expect(refusedAt({ ...plan([]), brief: { ...BRIEF, title: "", date: "", guests: "" } })).toEqual(["brief"]);
    expect(refusedAt({ ...plan([]), brief: undefined })).toEqual(["brief"]);
  });

  it("reads a plan that already has more pieces than a save may hold", () => {
    const pieces = Array.from({ length: PLAN_DOCUMENT_LIMITS.pieces + 1 }, (_, n) => piece(n));
    expect(refusedAt(plan(pieces))).toEqual([]);
    expect(planPieceCount(plan(pieces))).toBe(1001);
  });
});

describe("the document the server keeps", () => {
  const kept = (more: Record<string, unknown>, onMember: Record<string, unknown> = {}): unknown =>
    plan([{ ...piece(1), ...more, stacked: [{ ...member(2), ...onMember }] } as PlanPiece]);

  it("may carry other services' keys on a piece and on a stack member", () => {
    const stored = kept({ carried: { eventArchitectCandidateId: "candidate-3", deep: [1, { two: null }] } }, { carried: { tableSetting: "service-64" } });
    expect(StoredPlanDocumentV1Schema.parse(stored)).toEqual(stored);
  });

  it.each<[string, unknown]>([
    ["a note on a piece", kept({ notes: "By the door" })],
    ["a note on a stack member", kept({}, { notes: "By the door" })],
    ["an empty note", kept({ notes: "" })],
    ["a mark of a note", kept({ noteHeld: true })],
    ["a note among the carried keys", kept({ carried: { notes: "By the door" } })],
    ["a note that is not text among them", kept({ carried: { notes: { text: "By the door" } } })],
    ["a mark among them", kept({}, { carried: { noteHeld: true } })],
    ["a word of its own rows among them", kept({ carried: { stackLevel: 1 } })],
    ["carried keys that are a list", kept({ carried: ["By the door"] })],
  ])("never holds %s", (_what, stored) => {
    expect(StoredPlanDocumentV1Schema.safeParse(stored).success).toBe(false);
  });
});

describe("a reader who is not shown notes", () => {
  it("sees a mark in place of each note, stacked pieces too, and every other value as it stands", () => {
    const shown = withNotesWithheld(EVERYTHING);
    expect(PlanDocumentV1Schema.parse(shown)).toEqual(shown);
    expect(JSON.stringify(shown)).not.toMatch(/By the door|Keep the top one dry|"notes"/u);
    const [table, chair, stack] = shown.room.pieces;
    expect([table?.noteHeld, chair?.noteHeld, stack?.noteHeld]).toEqual([true, true, undefined]);
    expect(stack?.stacked?.map((one) => one.noteHeld)).toEqual([true, undefined]);
    // All the rest is the maker's document, and the maker's own is left as it was.
    const bare = (document: PlanDocumentV1): unknown =>
      JSON.parse(JSON.stringify(document, (key, value: unknown) => (key === "notes" || key === "noteHeld" ? undefined : value)));
    expect(bare(shown)).toEqual(bare(EVERYTHING));
    expect(EVERYTHING.room.pieces[0]?.notes).toBe("By the door");
  });
});

describe("what a reader is given of a plan", () => {
  const whole = { ...EVERYTHING, brief: BRIEF };

  it("holds neither what is withheld from them nor anything less", () => {
    expect(planDocumentShown(whole, [])).toBe(whole);
    expect(planDocumentShown(whole, ["notes"])).toEqual({ ...withNotesWithheld(EVERYTHING), brief: BRIEF });
    expect(planDocumentShown(whole, ["brief"])).toEqual(EVERYTHING);
    expect(planDocumentShown(whole, ["notes", "brief"])).toEqual(withNotesWithheld(EVERYTHING));
    expect(JSON.stringify(planDocumentShown(whole, ["notes", "brief"]))).not.toMatch(/Winter dinner|2027|By the door/u);
    expect(planDocumentShown(EVERYTHING, ["brief"])).toBe(EVERYTHING);
  });

  it("has a digest that says nothing of a brief it does not have, and moves with any part of one it has", () => {
    const digest = (brief: PlanDocumentV1["brief"]): string => planDocumentDigest({ ...EVERYTHING, brief });
    expect(planDocumentDigest(planDocumentShown(whole, ["brief"]))).toBe(digest(null));
    const all = [null, BRIEF, { ...BRIEF, title: "Spring dinner" }, { ...BRIEF, date: "" }, { ...BRIEF, guests: "" }, { ...BRIEF, exclusive: true }].map(digest);
    expect(new Set(all).size).toBe(all.length);
    expect(planContentDigest(whole)).not.toBe(planContentDigest(EVERYTHING));
  });
});

describe("a plan saved as a document, whose notes a reader by link is not shown", () => {
  it.each(DOCUMENT_FIXTURE_NAMES)("%s: the reader by link sees the mark on each held piece and member, and on no other", (name) => {
    const { document, asLink, heldForLink } = documentFixture(name);
    expect(withNotesWithheld(document)).toEqual(asLink);
    const everyPiece = (from: PlanDocumentV1): (PlanPiece | PlanStackMember)[] =>
      from.room.pieces.flatMap((one) => [one, ...(one.stacked ?? [])]);
    expect(everyPiece(asLink).filter((one) => one.noteHeld === true).map((one) => one.id)).toEqual(heldForLink);
    expect(everyPiece(document).filter((one) => (one.notes ?? "") !== "").map((one) => one.id)).toEqual(heldForLink);
    expect(JSON.stringify(asLink)).not.toContain("\"notes\"");
    // Nothing else moves: the same pieces, members and order, and one content digest.
    expect(everyPiece(asLink).map((one) => one.id)).toEqual(everyPiece(document).map((one) => one.id));
    expect(planContentDigest(asLink)).toBe(planContentDigest(document));
    expect(planPieceCount(asLink)).toBe(planPieceCount(document));
    expect(PlanDocumentV1Schema.parse(asLink)).toEqual(asLink);
  });

  it("holds the third member of a stack of five in held-member, and a base and a dining table in held-base", () => {
    const member = documentFixture("held-member");
    const stack = member.document.room.pieces.find((one) => one.stacked !== undefined);
    expect([stack?.stacked?.length, stack?.stacked?.[2]?.id]).toEqual([4, member.heldForLink[0]]);
    expect(member.heldForLink).toHaveLength(1);
    const base = documentFixture("held-base");
    const [table] = base.document.room.pieces;
    const held = base.document.room.pieces.find((one) => one.stacked !== undefined);
    expect(base.heldForLink).toEqual([table?.id, held?.id]);
    expect(table?.assetDefinitionId).toBe(TABLE);
  });
});

describe("the digests", () => {
  const digest = planDocumentDigest(EVERYTHING);

  it("are 64 hex characters and the same on every side of a wire", () => {
    expect(digest).toMatch(/^[0-9a-f]{64}$/u);
    expect(planDocumentDigest(JSON.parse(JSON.stringify(EVERYTHING)) as PlanDocumentV1)).toBe(digest);
    // Keys in another order, and a key with no value, are the same document.
    const [first, ...others] = EVERYTHING.room.pieces;
    const turned = Object.fromEntries(Object.entries({ ...first, label: first?.label, clothed: first?.clothed }).reverse()) as PlanPiece;
    expect(planDocumentDigest({ ...EVERYTHING, room: { pieces: [{ ...turned, stacked: undefined }, ...others], tableSets: EVERYTHING.room.tableSets } })).toBe(digest);
  });

  it("are the SHA-256 of the canonical JSON, which anyone can work out", () => {
    const empty = "{\"brief\":null,\"counts\":{\"plannedGuests\":null},\"frame\":\"real_m_v1\",\"rigidGroups\":null,\"room\":{\"pieces\":[],\"tableSets\":null},\"schema\":\"plan-document.v1\"}";
    expect(planDocumentDigest(plan([]))).toBe(createHash("sha256").update(empty).digest("hex"));
  });

  it("leave out the marks of held notes and an empty note, and move with anything else", () => {
    const changed = (more: Partial<PlanPiece>): string =>
      planDocumentDigest(plan([piece(1, more)]));
    expect(changed({ noteHeld: true })).toBe(changed({}));
    expect(changed({ notes: "" })).toBe(changed({}));
    const moved = [changed({}), changed({ notes: "a" }), changed({ clothed: null }), changed({ clothed: false }), changed({ positionX: 0.001 }),
      changed({ label: "A" }), changed({ tableSetting: "dinner" }), changed({ tableSetting: "service-15" }), changed({ sortOrder: 0 })];
    expect(new Set(moved).size).toBe(moved.length);
    expect(planDocumentDigest(plan([piece(1), piece(2)]))).not.toBe(planDocumentDigest(plan([piece(2), piece(1)])));
  });

  it("tell readers who are shown different notes apart, while the content is one", () => {
    const shown = withNotesWithheld(EVERYTHING);
    expect(planDocumentDigest(shown)).not.toBe(digest);
    expect(planContentDigest(shown)).toBe(planContentDigest(EVERYTHING));
    expect(planContentDigest(EVERYTHING)).toBe(planDocumentDigest(shown));
  });
});
