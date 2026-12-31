import { inspect } from "node:util";
import Fastify from "fastify";
import { sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-serverless";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { registerErrorNormalizer } from "../middleware/error-normalizer.js";
import { instantInJson, listsTogether } from "../utils/lists-together.js";

// ---------------------------------------------------------------------------
// Several lists in one statement (utils/lists-together.ts). JSON carries no
// types, so what matters here is what is refused: a row that is not what its
// list says it is never comes back as one, and is told as the server's fault.
// ---------------------------------------------------------------------------

const Named = z.object({ id: z.string(), name: z.string().nullable() });

/** A database that answers every statement with this one row, and keeps what it was asked. */
function answering(row: Record<string, unknown> | undefined): { readonly db: Pick<Database, "execute">; readonly asked: string[] } {
  const asked: string[] = [];
  const execute = (query: SQL): Promise<{ rows: unknown[] }> => {
    asked.push(new PgDialect().sqlToQuery(query).sql);
    return Promise.resolve({ rows: row === undefined ? [] : [row] });
  };
  return { db: Object.assign(drizzle.mock({ schema }), { execute }), asked };
}

describe("several lists in one question", () => {
  it("asks once for every list that is wanted, and answers the others empty", async () => {
    const { db, asked } = answering({ people: [{ id: "a", name: null }], places: [] });
    const lists = await listsTogether(db, {
      people: { row: Named, query: sql`SELECT id, name FROM people` },
      places: { row: Named, query: sql`SELECT id, name FROM places` },
      prices: { row: Named, query: null },
    }, { shared: sql`SELECT 1` });
    expect(lists).toEqual({ people: [{ id: "a", name: null }], places: [], prices: [] });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/^WITH "shared" AS \(SELECT 1\) SELECT .*FROM people.* AS "people", .*FROM places.* AS "places"$/u);
    expect(asked[0]).not.toContain("prices");
  });

  it("asks nothing when no list is wanted", async () => {
    const { db, asked } = answering(undefined);
    expect(await listsTogether(db, { people: { row: Named, query: null } })).toEqual({ people: [] });
    expect(asked).toEqual([]);
  });

  it("fails on a row that is not what its list says, a list that did not come, and an answer with no row, and names the list", async () => {
    const people = { people: { row: Named, query: sql`SELECT 1` } };
    for (const row of [{ people: [{ id: "a", name: 7 }] }, { people: [{ id: "a" }] }, { people: null }, { other: [] }, undefined]) {
      await expect(listsTogether(answering(row).db, people), JSON.stringify(row)).rejects.toThrow('The rows of the list "people"');
    }
  });

  it("answers such a failure as the server's own, reported without a word of the row, and never as the reader's mistake", async () => {
    const reported: unknown[] = [];
    const server = Fastify();
    registerErrorNormalizer(server, { onServerError: (error) => { reported.push(error); } });
    server.get("/people", () => listsTogether(answering({ people: [{ id: 7, name: { said: "Morag Henderson" } }] }).db, { people: { row: Named, query: sql`SELECT 1` } }));
    const response = await server.inject({ method: "GET", url: "/people" });
    await server.close();
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toMatch(/people|name|expected/u);
    expect(reported).toEqual([expect.objectContaining({ message: expect.stringContaining('"people"'), cause: expect.any(z.ZodError) })]);
    expect(inspect(reported, { depth: null })).not.toContain("Morag");
  });

  it("reads an instant to the millisecond, as the driver does, and refuses what is not one", () => {
    expect(instantInJson.parse("2026-06-05T00:30:00.123999+00:00")).toEqual(new Date("2026-06-05T00:30:00.123Z"));
    expect(instantInJson.parse("2026-06-05T01:30:00+01:00")).toEqual(new Date("2026-06-05T00:30:00.000Z"));
    for (const other of ["soon", "", null, 7]) expect(instantInJson.safeParse(other).success, String(other)).toBe(false);
  });
});
