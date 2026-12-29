import { CANONICAL_ASSETS } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import { migrationText as migration } from "./migration-text.js";

// The catalogue migration carries the catalogue as a literal VALUES list,
// because a migration must describe the state it migrates to and cannot import
// TypeScript. That literal is therefore a copy, and a copy drifts: an item
// added to CANONICAL_ASSETS but not to the migration silently never reaches
// the database, and the planner then offers furniture the API has no identity
// for. This test is the join between them.
//
// NOTHING HERE NAMES A MIGRATION NUMBER. The captain allocates those and may
// renumber at merge, so every file is found through the journal by the stable
// half of its tag. Resolving it this way also asserts that the migration is
// journaled at all — an unjournaled migration never runs.

interface CatalogueRow {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly widthM: number;
  readonly depthM: number;
  readonly heightM: number;
  readonly seatCount: number | null;
  readonly collisionType: string;
  readonly meshUrl: string | null;
  readonly thumbnailUrl: string | null;
}

/** Split one VALUES tuple, honouring '' inside a quoted literal. */
function splitTuple(body: string): string[] {
  const fields: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < body.length; index += 1) {
    const character = body[index];
    if (quoted) {
      if (character === "'" && body[index + 1] === "'") { current += "'"; index += 1; continue; }
      if (character === "'") { quoted = false; continue; }
      current += character ?? "";
      continue;
    }
    if (character === "'") { quoted = true; continue; }
    if (character === ",") { fields.push(current.trim()); current = ""; continue; }
    current += character ?? "";
  }
  fields.push(current.trim());
  return fields;
}

function parseCatalogue(sql: string): CatalogueRow[] {
  const start = sql.indexOf("SELECT * FROM (VALUES");
  const end = sql.indexOf(") AS catalogue(", start);
  expect(start, "the catalogue migration must declare its catalogue as a VALUES list").toBeGreaterThan(-1);
  expect(end, "the VALUES list must close into the catalogue alias").toBeGreaterThan(start);
  const body = sql.slice(start, end);
  return [...body.matchAll(/^\s+\((.+?)\),?\s*$/gmu)].map((match) => {
    const fields = splitTuple(match[1] ?? "");
    expect(fields, `each row carries ten fields: ${match[1] ?? ""}`).toHaveLength(10);
    const optional = (value: string | undefined): string | null =>
      value === undefined || value === "NULL" ? null : value;
    return {
      id: fields[0] ?? "", name: fields[1] ?? "", category: fields[2] ?? "",
      widthM: Number(fields[3]), depthM: Number(fields[4]), heightM: Number(fields[5]),
      seatCount: fields[6] === "NULL" ? null : Number(fields[6]),
      collisionType: fields[7] ?? "",
      meshUrl: optional(fields[8]), thumbnailUrl: optional(fields[9]),
    };
  });
}

interface SizeCorrection {
  /** The size the reconcile registered, which the correction starts from. */
  readonly was: readonly number[];
  readonly size: { readonly widthM: number; readonly depthM: number; readonly heightM: number };
}

/** The researched chair sizes migration's rows, by id: the size it starts from and the size it ends at. */
function parseSizeCorrections(sql: string): ReadonlyMap<string, SizeCorrection> {
  const start = sql.indexOf("SELECT * FROM (VALUES");
  const end = sql.indexOf(") AS sizes(", start);
  expect(start, "the chair sizes migration must declare its sizes as a VALUES list").toBeGreaterThan(-1);
  expect(end, "the VALUES list must close into the sizes alias").toBeGreaterThan(start);
  return new Map([...sql.slice(start, end).matchAll(/^\s+\((.+?)\),?\s*$/gmu)].map((match): [string, SizeCorrection] => {
    const [id = "", ...metres] = splitTuple(match[1] ?? "");
    expect(metres, `each size carries an id and six measures: ${match[1] ?? ""}`).toHaveLength(6);
    const [wasWidth, wasDepth, wasHeight, widthM, depthM, heightM] = metres.map(Number);
    return [id, {
      was: [wasWidth ?? Number.NaN, wasDepth ?? Number.NaN, wasHeight ?? Number.NaN],
      size: { widthM: widthM ?? Number.NaN, depthM: depthM ?? Number.NaN, heightM: heightM ?? Number.NaN },
    }];
  }));
}

describe("the catalogue reconcile migration", () => {
  it("carries exactly the canonical catalogue, field for field, once the researched chair sizes are applied after it", async () => {
    const corrections = parseSizeCorrections(await migration("_researched_chair_sizes"));
    const rows = parseCatalogue(await migration("_catalogue_reconcile")).map((row) => {
      const correction = corrections.get(row.id);
      if (correction === undefined) return row;
      // A correction starts from the size registered here, or it stops with CHAIR_SIZES_CONFLICT.
      expect([row.widthM, row.depthM, row.heightM], `${row.name} is corrected from the size the reconcile registers`).toEqual(correction.was);
      return { ...row, ...correction.size };
    });
    for (const id of corrections.keys()) expect(rows.some((row) => row.id === id), `${id} is a catalogue identity`).toBe(true);
    expect(rows).toHaveLength(CANONICAL_ASSETS.length);
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const asset of CANONICAL_ASSETS) {
      const row = byId.get(asset.id);
      expect(row, `${asset.slug} (${asset.id}) is missing from the catalogue migration`).toBeDefined();
      expect(row).toEqual({
        id: asset.id, name: asset.name, category: asset.category,
        widthM: asset.widthM, depthM: asset.depthM, heightM: asset.heightM,
        seatCount: asset.seatCount, collisionType: asset.collisionType,
        meshUrl: asset.meshUrl ?? null, thumbnailUrl: asset.thumbnailUrl ?? null,
      });
    }
  });
});
