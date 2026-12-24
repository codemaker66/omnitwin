import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CANONICAL_ASSETS } from "../asset-catalogue.js";
import { PLAN_WITHHELD_SECTIONS, type PlanWithheldSection } from "../plan-envelope.js";
import {
  PLAN_SAVE_ID_NAMESPACE,
  planNameBasedId,
  planSaveId,
  planSaveIdKind,
  planSaveIdStands,
  type PlanSaveIdInput,
} from "../plan-save-id.js";

// ---------------------------------------------------------------------------
// The save id is the same for the same save on every device and on the server,
// for as long as a save can still be answered. So nothing here is held only to
// what the function itself gives: the hashing is held to values other people
// published, to the catalogue's own ids, and to the standard library.
// ---------------------------------------------------------------------------

/** The namespace for names in the DNS (RFC 9562, 6.6). */
const DNS = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
/** The namespace the catalogue's ids are made in (asset-catalogue.ts). */
const CATALOGUE = "43033bd6-17fd-599e-b305-0bd60dec57f0";

/** A name-based id by the standard library's SHA-1: the rule of RFC 9562 (5.5), written apart from the function under test. */
function standardId(namespace: string, name: string): string {
  const hash = createHash("sha1").update(Buffer.from(namespace.replaceAll("-", ""), "hex")).update(Buffer.from(name, "utf8")).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

/** The name a save's id is made from, written out by hand from the contract (4.2): canonical JSON, its keys in order. */
function nameOf(input: PlanSaveIdInput): string {
  const withheld = [...new Set(input.withheld)].sort().map((section) => `"${section}"`).join(",");
  return `{"digest":"${input.digest}","plan":"${input.planId.toLowerCase()}","revision":${String(input.expectedRevision)},"withheld":[${withheld}]}`;
}

interface SaveIdVectors {
  readonly namespace: { readonly catalogue: string; readonly name: string; readonly id: string };
  readonly published: readonly { readonly source: string; readonly namespace: string; readonly name: string; readonly id: string }[];
  readonly vectors: readonly { readonly about: string; readonly input: PlanSaveIdInput; readonly name: string; readonly id: string }[];
}

const FILE = JSON.parse(readFileSync(fileURLToPath(new URL("./plan-vectors/save-id.json", import.meta.url)), "utf8")) as SaveIdVectors;

/** Numbers that come out the same on every run. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 0x100000000;
  };
}

const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

const PLAN = "5e4f0a2c-7b1d-4c3e-9f20-6a8b1c2d3e4f";
const OTHER_PLAN = "c4e2a7d1-58f0-4b39-a6e3-91d7f02c5b18";
const SAVE: PlanSaveIdInput = { planId: PLAN, expectedRevision: 7, digest: sha256("a document"), withheld: [] };

describe("a name-based id", () => {
  it("the published value for a name in the DNS namespace", () => {
    // RFC 9562, appendix A.4, and the example in Python's documentation of uuid.uuid5: written here, and in the file.
    expect(planNameBasedId(DNS, "www.example.com")).toBe("2ed6657d-e927-568b-95e1-2665a8aea6a2");
    expect(planNameBasedId(DNS, "python.org")).toBe("886313e1-3b8a-5372-9b90-0c9aee199e5d");
    expect(FILE.published.map((one) => one.id)).toEqual(["2ed6657d-e927-568b-95e1-2665a8aea6a2", "886313e1-3b8a-5372-9b90-0c9aee199e5d"]);
    for (const one of FILE.published) expect(planNameBasedId(one.namespace, one.name), one.source).toBe(one.id);
  });

  it("the namespace is the catalogue's own, made again here", () => {
    expect(FILE.namespace).toEqual({ catalogue: CATALOGUE, name: "plan-save-id.v1", id: PLAN_SAVE_ID_NAMESPACE });
    expect(standardId(CATALOGUE, "plan-save-id.v1")).toBe(PLAN_SAVE_ID_NAMESPACE);
    expect(planNameBasedId(CATALOGUE, "plan-save-id.v1")).toBe(PLAN_SAVE_ID_NAMESPACE);
    // The method is the catalogue's: it gives every id the catalogue was written with, from the slug beside it.
    expect(CANONICAL_ASSETS.length).toBeGreaterThan(40);
    for (const asset of CANONICAL_ASSETS) expect(planNameBasedId(CATALOGUE, asset.slug), asset.slug).toBe(asset.id);
  });

  it("is the standard library's for a name of every length through three blocks of the hash", () => {
    // A name of 39, 40, 47 or 48 bytes ends on the edges of the hash's padding, and 103 to 112 on the next ones.
    const next = generator(20261222);
    const letters = ["a", "Z", "0", " ", "\"", "\\", "\n", "\u0000", "é", "ß", "€", "中", "😀", "🏛"];
    for (const plain of [true, false]) {
      // First in letters of one byte each, so every length in bytes is met; then in letters of one to four bytes.
      for (let length = 0; length <= 200; length += 1) {
        let name = "";
        for (let index = 0; index < length; index += 1) name += letters[Math.floor(next() * (plain ? 8 : letters.length))] ?? "a";
        expect(planNameBasedId(DNS, name), `a name of ${String(length)} letters`).toBe(standardId(DNS, name));
      }
    }
    expect(planNameBasedId(CATALOGUE, "x".repeat(5000))).toBe(standardId(CATALOGUE, "x".repeat(5000)));
  });

  it("reads half a pair as the standard library does, and refuses a namespace that is not an id", () => {
    for (const name of ["\ud83d", "\ude00", "a\ud83db", "\ude00\ud83d", "\ud83d\ud83d\ude00"]) {
      expect(planNameBasedId(DNS, name), JSON.stringify(name)).toBe(standardId(DNS, name));
    }
    expect(() => planNameBasedId("not-an-id", "name")).toThrow();
    expect(() => planNameBasedId(DNS.toUpperCase(), "name")).toThrow();
    expect(() => planNameBasedId(`${DNS}0`, "name")).toThrow();
  });
});

describe("the id of a save", () => {
  it("the same four inputs give the same id, and any one changed gives another", () => {
    const id = planSaveId(SAVE);
    expect(planSaveId({ planId: PLAN, expectedRevision: 7, digest: sha256("a document"), withheld: [] })).toBe(id);
    expect(planSaveId(SAVE)).toBe(id);
    expect(id).toBe(standardId(PLAN_SAVE_ID_NAMESPACE, nameOf(SAVE)));
    expect(planSaveIdKind(id)).toBe("worked-out");

    const changed = [
      planSaveId({ ...SAVE, planId: OTHER_PLAN }),
      planSaveId({ ...SAVE, expectedRevision: 8 }),
      planSaveId({ ...SAVE, digest: sha256("another document") }),
      planSaveId({ ...SAVE, withheld: ["notes"] }),
      planSaveId({ ...SAVE, withheld: ["brief"] }),
      planSaveId({ ...SAVE, withheld: ["notes", "brief"] }),
    ];
    expect(new Set([id, ...changed]).size).toBe(changed.length + 1);
    // The plan's id is one plan however its letters are written.
    expect(planSaveId({ ...SAVE, planId: PLAN.toUpperCase() })).toBe(id);
  });

  it("the order of withheld and a name given twice do not change it", () => {
    const both = planSaveId({ ...SAVE, withheld: ["brief", "notes"] });
    expect(planSaveId({ ...SAVE, withheld: ["notes", "brief"] })).toBe(both);
    expect(planSaveId({ ...SAVE, withheld: ["notes", "notes", "brief", "brief", "notes"] })).toBe(both);
    expect(both).toBe(standardId(PLAN_SAVE_ID_NAMESPACE, nameOf({ ...SAVE, withheld: ["brief", "notes"] })));
    expect(nameOf({ ...SAVE, withheld: ["notes", "brief"] })).toContain('"withheld":["brief","notes"]');
    expect(planSaveId({ ...SAVE, withheld: ["notes", "notes"] })).toBe(planSaveId({ ...SAVE, withheld: ["notes"] }));
    expect(planSaveId({ ...SAVE, withheld: ["notes"] })).not.toBe(both);
  });

  it("is the standard library's over generated saves", () => {
    const next = generator(4242);
    const sections: readonly (readonly PlanWithheldSection[])[] = [[], ["notes"], ["brief"], ["notes", "brief"], ["brief", "notes"], ["brief", "brief"]];
    const seen = new Set<string>();
    for (let index = 0; index < 400; index += 1) {
      const input: PlanSaveIdInput = {
        planId: randomUUID(),
        expectedRevision: index < 200 ? index + 1 : Math.floor(next() * Number.MAX_SAFE_INTEGER),
        digest: sha256(`document ${String(index)}`),
        withheld: sections[index % sections.length] ?? [],
      };
      const id = planSaveId(input);
      expect(id, nameOf(input)).toBe(standardId(PLAN_SAVE_ID_NAMESPACE, nameOf(input)));
      expect(planSaveIdKind(id)).toBe("worked-out");
      seen.add(id);
    }
    expect(seen.size).toBe(400);
  });

  it("a revision that is not a whole number has no id", () => {
    for (const expectedRevision of [1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, 1e21]) {
      expect(() => planSaveId({ ...SAVE, expectedRevision }), String(expectedRevision)).toThrow(RangeError);
      expect(planSaveIdStands(planSaveId(SAVE), { ...SAVE, expectedRevision }, false)).toBe(false);
    }
  });

  it("an id is worked out, random, or neither", () => {
    expect(planSaveIdKind("2ed6657d-e927-568b-95e1-2665a8aea6a2")).toBe("worked-out");
    for (let index = 0; index < 50; index += 1) expect(planSaveIdKind(randomUUID())).toBe("random");
    const neither = [
      "", "2ed6657d-e927-568b-95e1-2665a8aea6a", "2ed6657d-e927-568b-95e1-2665a8aea6a22", "2ED6657D-E927-568B-95E1-2665A8AEA6A2",
      "2ed6657de927568b95e12665a8aea6a2", "2ed6657d-e927-168b-95e1-2665a8aea6a2", "2ed6657d-e927-368b-95e1-2665a8aea6a2",
      "2ed6657d-e927-768b-95e1-2665a8aea6a2", "2ed6657d-e927-568b-15e1-2665a8aea6a2", "2ed6657d-e927-468b-c5e1-2665a8aea6a2",
      " 2ed6657d-e927-568b-95e1-2665a8aea6a2", "2ed6657d-e927-568b-95e1-2665a8aea6a2\n", "00000000-0000-0000-0000-000000000000",
    ];
    for (const id of neither) expect(planSaveIdKind(id), JSON.stringify(id)).toBeNull();
  });

  it("a random id stands only for a copy read without notes that carries one", () => {
    const random = randomUUID();
    const withoutNotes: PlanSaveIdInput = { ...SAVE, withheld: ["notes"] };
    const withoutBoth: PlanSaveIdInput = { ...SAVE, withheld: ["brief", "notes"] };
    expect(planSaveIdStands(random, withoutNotes, true)).toBe(true);
    expect(planSaveIdStands(random, withoutBoth, true)).toBe(true);
    expect(planSaveIdStands(random, withoutNotes, false)).toBe(false);
    expect(planSaveIdStands(random, SAVE, true)).toBe(false);
    expect(planSaveIdStands(random, SAVE, false)).toBe(false);
    expect(planSaveIdStands(random, { ...SAVE, withheld: ["brief"] }, true)).toBe(false);

    // A worked-out id stands when it is this save's own and gives no note away: over a note given to a copy read
    // without notes, it would let whoever sees the id test a guess at the words.
    for (const input of [SAVE, withoutNotes, withoutBoth]) {
      for (const carriesNote of [true, false]) {
        expect(planSaveIdStands(planSaveId(input), input, carriesNote)).toBe(!(carriesNote && input.withheld.includes("notes")));
        expect(planSaveIdStands(planSaveId({ ...input, expectedRevision: 8 }), input, carriesNote)).toBe(false);
        expect(planSaveIdStands(planSaveId({ ...input, planId: OTHER_PLAN }), input, carriesNote)).toBe(false);
        expect(planSaveIdStands(planSaveId({ ...input, digest: sha256("another document") }), input, carriesNote)).toBe(false);
        expect(planSaveIdStands("not an id", input, carriesNote)).toBe(false);
        expect(planSaveIdStands(planSaveId(input).toUpperCase(), input, carriesNote)).toBe(false);
      }
    }
    expect(planSaveIdStands(planSaveId(SAVE), withoutNotes, true)).toBe(false);
    expect(planSaveIdStands(planSaveId(withoutNotes), SAVE, false)).toBe(false);
  });

  it("every vector of the shared file", () => {
    expect(FILE.vectors.length).toBeGreaterThanOrEqual(12);
    for (const vector of FILE.vectors) {
      // The file agrees with itself by the standard library, and its name is the rule written out by hand here.
      expect(vector.name, vector.about).toBe(nameOf(vector.input));
      expect(standardId(PLAN_SAVE_ID_NAMESPACE, vector.name), vector.about).toBe(vector.id);
      expect(planSaveId(vector.input), vector.about).toBe(vector.id);
      expect(planNameBasedId(PLAN_SAVE_ID_NAMESPACE, vector.name), vector.about).toBe(vector.id);
      expect(planSaveIdKind(vector.id), vector.about).toBe("worked-out");
      for (const section of vector.input.withheld) expect(PLAN_WITHHELD_SECTIONS).toContain(section);
    }
    // One value is written here as well, so the file and the rule cannot both be changed without this line.
    expect(FILE.vectors[0]?.id).toBe("1842a16c-3b35-5bdf-9c89-083e1bd71290");
    const ids = FILE.vectors.map((vector) => vector.id);
    // Three ways of writing one save, and one plan id written in capitals, are in the file on purpose.
    expect(new Set(ids).size).toBe(ids.length - 3);
  });
});
