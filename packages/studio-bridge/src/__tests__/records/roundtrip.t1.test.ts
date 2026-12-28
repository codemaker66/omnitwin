import { travelFromStored, storedFromSent, planHoldsOpaqueGroup } from "@omnitwin/types/plan-held";
import { planDocumentDigest, planDocumentShown, planPieceCount, type PlanDocumentV1 } from "@omnitwin/types/plan-document";
import { PlanSaveRequestSchema, PlanSentDocumentV1Schema } from "@omnitwin/types/plan-save";
import { planListedTexts } from "@omnitwin/types/plan-texts";
import { describe, expect, it } from "vitest";
import { composeDocument } from "../../core/records/compose.js";
import { documentOf } from "../../model/protocol/made-up.js";
import { asStudioHas, byLink, chairs, FIXTURES, generated, type Given, heldIn, unmarked, WRITTEN } from "./documents.js";

const COUNT = 300;
const ALL: readonly Given[] = [...FIXTURES, ...WRITTEN, { name: "1,000 chairs", document: chairs(1000) }, ...Array.from({ length: COUNT }, (_, seed) => generated(seed))];

describe("T1: placed and composed again", () => {
  it("every plan comes back as it was, with the digest the server gave it, its pieces and its texts", () => {
    for (const { name, document } of ALL) {
      const result = composeDocument(asStudioHas(document), heldIn(document));
      const sent = unmarked(document);
      expect(result, name).toEqual({
        kind: "document", document: sent, digest: planDocumentDigest(document), pieces: planPieceCount(document), texts: planListedTexts(sent), keptTexts: [], event: document.brief === null ? "none" : "sent",
        carriesNote: planListedTexts(sent).some(({ field }) => field === "notes"),
      });
    }
  });

  it("the generated plans hold what a plan can hold: every state of every field, stacks, sets, groups, notes, marks and an event", () => {
    const seen = new Set<string>();
    for (const { document } of ALL) {
      for (const piece of document.room.pieces) for (const one of [piece, ...(piece.stacked ?? [])]) {
        for (const field of ["sortOrder", "groupId", "clothed", "clothStyle", "tableSetting", "chairStyle", "centerpiece", "label", "notes", "noteHeld"]) {
          const value: unknown = Reflect.get(one, field);
          seen.add(`${field} ${value === undefined ? "absent" : value === null ? "null" : value === "" ? "empty" : "a value"}`);
        }
        if (piece.stacked !== undefined) seen.add("stacked");
      }
      seen.add(`sets ${document.room.tableSets === null ? "null" : document.room.tableSets.length === 0 ? "none" : "some"}`);
      seen.add(`groups ${document.rigidGroups === null ? "null" : document.rigidGroups.current.length + document.rigidGroups.prior.length === 0 ? "none" : "some"}`);
      seen.add(`guests ${document.counts.plannedGuests === null ? "null" : "some"}`);
      const { brief } = document;
      seen.add(`brief ${brief === null ? "null" : "a value"}`);
      if (brief === null) continue;
      for (const field of ["title", "date", "guests"] as const) seen.add(`brief's ${field} ${brief[field] === "" ? "empty" : "a value"}`);
      seen.add(`flow ${brief.flow === undefined ? "absent" : "a value"}`);
      seen.add(`activities ${brief.schedule.length === 0 ? "none" : "some"}`);
      for (const one of brief.schedule) for (const field of ["time", "setup", "finish", "layout", "guests", "covers"] as const) seen.add(`activity's ${field} ${one[field] === "" ? "empty" : "a value"}`);
    }
    const states = (field: string, ...of: readonly string[]): readonly string[] => of.map((state) => `${field} ${state}`);
    expect([...seen].sort()).toEqual([
      ...states("sortOrder", "absent", "a value"), ...states("groupId", "absent", "null", "a value"), ...states("clothed", "absent", "null", "a value"), ...states("clothStyle", "absent", "null", "a value"),
      ...states("tableSetting", "absent", "null", "a value"), ...states("chairStyle", "absent", "null", "empty", "a value"), ...states("centerpiece", "absent", "null", "empty", "a value"),
      ...states("label", "absent", "a value"), ...states("notes", "absent", "empty", "a value"), ...states("noteHeld", "absent", "a value"), "stacked",
      ...states("sets", "null", "none", "some"), ...states("groups", "null", "none", "some"), ...states("guests", "null", "some"),
      ...states("brief", "null", "a value"), ...["title", "date", "guests"].flatMap((field) => states(`brief's ${field}`, "empty", "a value")), ...states("flow", "absent", "a value"), ...states("activities", "none", "some"),
      ...["time", "setup", "finish", "layout", "guests", "covers"].flatMap((field) => states(`activity's ${field}`, "empty", "a value")),
    ].sort());
  });

  it("placed over what stood there before, and placed again from what was composed, it is the same plan", () => {
    let before: string | null = null;
    for (const { name, document } of ALL) {
      const texts = asStudioHas(document, before);
      const first = composeDocument(texts, heldIn(document));
      if (first.kind !== "document") throw new Error(name);
      const again = composeDocument(asStudioHas(first.document, texts.room), heldIn(document));
      expect(again, name).toEqual(first);
      before = texts.room;
    }
  });

  it("two plans that differ have two digests after the way through the device as before it", () => {
    const digests = ALL.map(({ document }) => composeDocument(asStudioHas(document), heldIn(document))).map((result) => (result.kind === "document" ? result.digest : ""));
    expect(new Set(digests).size).toBe(new Set(ALL.map(({ document }) => planDocumentDigest(document))).size);
    expect(new Set(digests).size).toBeGreaterThan(COUNT);
  });
});

describe("what the server makes of it", () => {
  const request = (document: PlanDocumentV1, digest: string): unknown => ({
    expectedRevision: 1, baseDigest: digest, previousSaveIds: [], withheld: [], removals: 1, digest, document: JSON.parse(JSON.stringify(document)) as unknown, client: { bridge: "1", studio: "1" },
  });

  it("the request is one by its schema, and the digest that travels is the one the server works out from what it was sent", () => {
    for (const { name, document } of ALL) {
      const result = composeDocument(asStudioHas(document), heldIn(document));
      if (result.kind !== "document") throw new Error(name);
      const read = PlanSaveRequestSchema.safeParse(request(result.document, result.digest));
      expect([name, read.success, read.success ? planDocumentDigest(read.data.document) : null]).toEqual([name, true, result.digest]);
    }
  });

  it("what it keeps and gives back at the next load has that digest again, for a reader who is shown notes and for one who is not", () => {
    let kept = 0;
    for (const { name, document } of ALL) {
      const result = composeDocument(asStudioHas(document), heldIn(document));
      if (result.kind !== "document") throw new Error(name);
      // A group under an opaque id is kept in no stored document yet: such a plan is not saved at all.
      if (planHoldsOpaqueGroup(result.document)) continue;
      kept += 1;
      const notes = new Map(result.document.room.pieces.flatMap((piece) => [piece, ...(piece.stacked ?? [])]).map(({ id, notes: note }) => [id, note]));
      const stored = storedFromSent(result.document, () => undefined);
      expect(planDocumentDigest(travelFromStored(stored, (id) => notes.get(id))), name).toBe(result.digest);
      const read = byLink(result.document);
      // The device may have words of its own beside either: they are in no digest.
      const again = composeDocument(asStudioHas(result.document), heldIn(read), true);
      expect(again.kind === "document" ? again.digest : again, name).toBe(planDocumentDigest(planDocumentShown(travelFromStored(stored, () => undefined), ["brief"])));
    }
    expect(kept).toBeGreaterThan(COUNT);
  });

  it("the same verdict: what the schema refuses of a document is refused of its records, at the same places", () => {
    const broken = (change: object): PlanDocumentV1 => ({ ...documentOf(), room: { pieces: [{ ...chairs(1).room.pieces[0], ...change }], tableSets: null } }) as PlanDocumentV1;
    const changes: readonly object[] = [{ id: "one" }, { scale: -1 }, { rotationX: 1000 }, { rotationY: 1e6 }, { positionZ: 1e5 }, { sortOrder: -1 }, { sortOrder: 0.5 }, { groupId: "" }, { groupId: "a b" }, { groupId: "a@b" }, { clothStyle: "ivory" },
      { tableSetting: "" }, { chairStyle: "s".repeat(41) }, { centerpiece: "c".repeat(81) }, { label: "l".repeat(81) }, { notes: "n".repeat(501) }, { notes: "\u0000" }, { label: "\ud800" }];
    for (const change of changes) {
      const document = broken(change);
      const verdict = PlanSentDocumentV1Schema.safeParse(document);
      const result = composeDocument(asStudioHas(document), []);
      expect(result, JSON.stringify(change)).toMatchObject({ kind: "refused", why: "invalid", paths: verdict.success ? [] : verdict.error.issues.map(({ path }) => path.join(".")) });
    }
  });
});
