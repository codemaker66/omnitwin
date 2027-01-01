import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// The notes' route as the whole server serves it (T-1023), for everything it
// decides before it reads the database: there is none behind this server, so
// an answer other than a 500 was given without one. What it keeps and reads
// is notes-postgres.test.ts's.
// ---------------------------------------------------------------------------

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { buildServer } = await import("../index.js");

const VENUE = "00000000-0000-4000-8000-00000000000a";
const ELSEWHERE = "00000000-0000-4000-8000-00000000000b";
const THING = "00000000-0000-4000-8000-0000000000c1";
const KINDS = ["contact", "organisation", "enquiry", "deal", "event", "booking"] as const;

let server: FastifyInstance;
beforeAll(async () => { server = await buildServer(); });
afterAll(async () => { await server.close(); });

/** Each role at each venue is an account of its own, as the server allows one
 *  account only so many requests a minute. */
const accounts = new Map<string, string>();

function as(role: string, venueId: string | null = VENUE): { authorization: string } {
  const who = `${role} at ${String(venueId)}`;
  const id = accounts.get(who) ?? `00000000-0000-4000-8000-${String(accounts.size + 1).padStart(12, "0")}`;
  accounts.set(who, id);
  return { authorization: `Bearer ${JSON.stringify({ id, email: "notes@test.invalid", role, venueId })}` };
}

function write(payload: object, headers: Record<string, string> = as("staff"), venue = VENUE) {
  return server.inject({ method: "POST", url: `/venues/${venue}/notes`, headers, payload });
}

function read(query: string, headers: Record<string, string> = as("staff"), venue = VENUE) {
  return server.inject({ method: "GET", url: `/venues/${venue}/notes${query}`, headers });
}

const note = (links: object, more: object = {}): object => ({ kind: "note", words: "Prefers the Saloon", links, ...more });

describe("the notes' route, before the database", () => {
  it("asks who is there first", async () => {
    expect((await write(note({ contact: THING }), {})).statusCode).toBe(401);
    expect((await read(`?contact=${THING}`, {})).statusCode).toBe(401);
  });

  it("refuses anybody whose work the thing is not, for writing and for reading", async () => {
    const outside: readonly (readonly [string, string | null])[] = [
      ["client", null], ["client", VENUE], ["planner", null], ["planner", VENUE], ["caterer", null], ["caterer", VENUE],
      ["staff", ELSEWHERE], ["admin", ELSEWHERE], ["staff", null],
    ];
    for (const kind of KINDS) {
      const refused = [...outside, [kind === "event" || kind === "booking" ? "sales" : "hallkeeper", VENUE] as const];
      for (const [role, venueId] of refused) {
        const wrote = await write(note({ [kind]: THING }), as(role, venueId));
        expect(wrote.statusCode, `${role} writing on the ${kind}`).toBe(403);
        expect(wrote.json()).toMatchObject({ code: "FORBIDDEN" });
        const got = await read(`?${kind}=${THING}`, as(role, venueId));
        expect(got.statusCode, `${role} reading the ${kind}`).toBe(403);
        expect(got.headers["cache-control"]).toBe("private, no-store");
      }
    }
    // One thing of theirs does not carry one that is not.
    expect((await write(note({ deal: THING, event: THING }), as("sales"))).statusCode).toBe(403);
    expect((await write(note({ deal: THING, event: THING }), as("hallkeeper"))).statusCode).toBe(403);
  });

  it("says what is wrong with a note that cannot be kept", async () => {
    const wrong: Readonly<Record<string, object>> = {
      "no words": note({ contact: THING }, { words: "  \n " }),
      "too many words": note({ contact: THING }, { words: "a".repeat(4001) }),
      "a character that cannot be stored": note({ contact: THING }, { words: "a\u0000b" }),
      "on nothing": note({}),
      "on something that is not an id": note({ contact: "morag" }),
      "on a kind of thing there is not": note({ proposal: THING }),
      "a kind this route does not write": note({ contact: THING }, { kind: "email" }),
      "a call that does not say which way": note({ contact: THING }, { kind: "call" }),
      "a note with a direction": note({ contact: THING }, { direction: "in" }),
      "a time of its own": note({ contact: THING }, { at: "2020-01-01T00:00:00.000Z" }),
    };
    for (const [what, payload] of Object.entries(wrong)) {
      const res = await write(payload);
      expect(res.statusCode, what).toBe(400);
      expect(res.json(), what).toMatchObject({ code: "VALIDATION_ERROR" });
    }
    expect((await write(note({ contact: THING }), { ...as("staff"), "idempotency-key": "press-1" })).statusCode).toBe(400);
    expect((await write(note({ contact: THING }), as("staff"), "not-a-venue")).statusCode).toBe(400);
  });

  it("reads the notes of one thing at a time", async () => {
    for (const query of ["", `?contact=${THING}&deal=${THING}`, "?contact=morag", `?proposal=${THING}`, `?contact=${THING}&before=yesterday`]) {
      const res = await read(query);
      expect(res.statusCode, query).toBe(400);
      expect(res.json(), query).toMatchObject({ code: "VALIDATION_ERROR" });
    }
    expect((await read(`?contact=${THING}`, as("staff"), "not-a-venue")).statusCode).toBe(400);
  });
});
