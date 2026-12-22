import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PlanDocumentV1Schema, planContentDigest, planDocumentDigest, withNotesWithheld, type PlanDocumentV1 } from "../plan-document.js";
import { documentFromRows } from "../plan-rows.js";
import { PLAN_FIXTURE_NAMES, REPORTED_FIXTURE_NAMES, reportedFixture } from "./plan-fixtures/read.js";

// ---------------------------------------------------------------------------
// The document a plan's rows give, pinned by its digest.
//
// A device that holds unsent work names the digest it was given when it read
// the plan. For a plan still kept as rows that digest is of the document these
// rows give. So once saving is open, a change to how rows are read, or to how a
// digest is taken, would refuse every unsent save across the deploy that
// carried it. Changing a value below is then a decision, never a side effect:
// say so in the change that makes it.
// ---------------------------------------------------------------------------

const ROW_FIXTURES = [...PLAN_FIXTURE_NAMES, ...REPORTED_FIXTURE_NAMES] as const;
type RowFixture = (typeof ROW_FIXTURES)[number];

interface Golden {
  /** Pieces, counting every stack member. */
  readonly pieces: number;
  /** As a reader who is shown notes is given the document. */
  readonly shown: string;
  /** As a reader by link is given it: every note held. */
  readonly byLink: string;
  /** Of what stands in the room, whoever reads it. */
  readonly content: string;
}

const GOLDEN: Readonly<Record<RowFixture, Golden>> = {
  dinner: {
    pieces: 37,
    shown: "916ef618460adde1e4f6c5c8098196eda8853ed6f3854b20050c52a64a0d1c4e",
    byLink: "72fc2dac44916320264ed0964dbaccf20a46704482d02922e70a10ce43d8c793",
    content: "72fc2dac44916320264ed0964dbaccf20a46704482d02922e70a10ce43d8c793",
  },
  theatre: {
    pieces: 43,
    shown: "6f33a04290f877f5aa15e9dce66207c343ad5ec6011d0cb612518bae4b963919",
    byLink: "f049268f9f7f73ba0fb5493dbe337bca59d83cef285b96bf26945e1e9f9ba2c9",
    content: "f049268f9f7f73ba0fb5493dbe337bca59d83cef285b96bf26945e1e9f9ba2c9",
  },
  empty: {
    pieces: 0,
    shown: "19c805e58b236c8b18981f0a5cf57f530f7cdc9d6677166f4377fbee6924e8be",
    byLink: "19c805e58b236c8b18981f0a5cf57f530f7cdc9d6677166f4377fbee6924e8be",
    content: "19c805e58b236c8b18981f0a5cf57f530f7cdc9d6677166f4377fbee6924e8be",
  },
  "odd-values": {
    pieces: 39,
    shown: "bca71fa52ac2ff1cbcc44a6b15997b1d58b2f386de498d01a911f0b2fc7fc9dd",
    byLink: "d31d42740c4982850492de2e73ac6da44dff30151106923362ec8b7ecb9bd316",
    content: "d31d42740c4982850492de2e73ac6da44dff30151106923362ec8b7ecb9bd316",
  },
  "group-id-odd": {
    pieces: 15,
    shown: "fabb6c7342cdb8dc5872fb6a4ab07c22f833f5e4ed5f06f015436c289a273b88",
    byLink: "fabb6c7342cdb8dc5872fb6a4ab07c22f833f5e4ed5f06f015436c289a273b88",
    content: "fabb6c7342cdb8dc5872fb6a4ab07c22f833f5e4ed5f06f015436c289a273b88",
  },
  "numbers-replaced": {
    pieces: 9,
    shown: "a96c104e774e8e2a31053359400b7180046fdfeede13de81e6f105b420c1e5e6",
    byLink: "a96c104e774e8e2a31053359400b7180046fdfeede13de81e6f105b420c1e5e6",
    content: "a96c104e774e8e2a31053359400b7180046fdfeede13de81e6f105b420c1e5e6",
  },
};

// --- The digest, taken again by hand ------------------------------------------

/** JSON with every object's keys in order and nothing between the parts. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const record = value as Readonly<Record<string, unknown>>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
}

/** SHA-256 of the document's canonical JSON, less every mark, every empty note and, for the content, every note. */
function byHand(document: PlanDocumentV1, notes: "as-read" | "none"): string {
  const bare = (piece: object): object => Object.fromEntries(Object.entries(piece).filter(([key, value]) =>
    key !== "noteHeld" && key !== "stacked" && value !== undefined && !(key === "notes" && (notes === "none" || value === ""))));
  const pieces = document.room.pieces.map((piece) => (piece.stacked === undefined ? bare(piece) : { ...bare(piece), stacked: piece.stacked.map(bare) }));
  return createHash("sha256").update(canonical({ ...document, room: { ...document.room, pieces } }), "utf8").digest("hex");
}

describe("the derivation of a document from a plan's rows", () => {
  it("the document each fixture's rows give has the digest written here", () => {
    expect(Object.keys(GOLDEN).sort()).toEqual([...ROW_FIXTURES].sort());
    expect(ROW_FIXTURES).toHaveLength(6);
    for (const name of ROW_FIXTURES) {
      const fixture = reportedFixture(name);
      const { document } = documentFromRows(fixture.rows, fixture.plan.id);
      expect(PlanDocumentV1Schema.safeParse(document).error?.issues, name).toBeUndefined();
      const told = {
        pieces: document.room.pieces.reduce((sum, piece) => sum + 1 + (piece.stacked?.length ?? 0), 0),
        shown: planDocumentDigest(document),
        byLink: planDocumentDigest(withNotesWithheld(document)),
        content: planContentDigest(document),
      };
      expect(told, name).toEqual(GOLDEN[name]);
      // Each value is what it says it is: SHA-256 of the canonical JSON, taken here a second way.
      expect(byHand(document, "as-read"), name).toBe(GOLDEN[name].shown);
      expect(byHand(withNotesWithheld(document), "as-read"), name).toBe(GOLDEN[name].byLink);
      expect(byHand(document, "none"), name).toBe(GOLDEN[name].content);
      // And of the document the fixture itself writes down for both sides to read.
      expect(planDocumentDigest(fixture.document), name).toBe(GOLDEN[name].shown);

      // The order the database hands the rows over in, and the case their ids are written in, move nothing.
      expect(planDocumentDigest(documentFromRows([...fixture.rows].reverse(), fixture.plan.id).document), name).toBe(GOLDEN[name].shown);
      expect(planDocumentDigest(documentFromRows(fixture.rows.map((row) => ({ ...row, id: row.id.toUpperCase() })), fixture.plan.id).document), name).toBe(GOLDEN[name].shown);
    }
    // Six plans, six documents: no two share a digest.
    expect(new Set(ROW_FIXTURES.map((name) => GOLDEN[name].shown)).size).toBe(6);
    // A reader by link is given no note, so their digest is the content's; with a note to show, the two part.
    for (const name of ROW_FIXTURES) expect(GOLDEN[name].byLink, name).toBe(GOLDEN[name].content);
    expect(ROW_FIXTURES.filter((name) => GOLDEN[name].shown !== GOLDEN[name].content)).toEqual(["dinner", "theatre", "odd-values"]);
  });

  it("the plan's id is in the digest only where a group travels under an id made with it", () => {
    const other = "0f0e0d0c-0b0a-4908-8706-050403020100";
    const moved = ROW_FIXTURES.filter((name) => {
      const fixture = reportedFixture(name);
      return planDocumentDigest(documentFromRows(fixture.rows, other).document) !== GOLDEN[name].shown;
    });
    expect(moved).toEqual(["odd-values", "group-id-odd"]);
  });
});
