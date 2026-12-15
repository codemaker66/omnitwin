import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { ACTION_LOG_MAX_BATCH, ACTION_LOG_MAX_REQUEST_BYTES, ACTION_MAX_BYTES, ACTION_MAX_DEPTH } from "@omnitwin/types";

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { buildServer } = await import("../index.js");

// ---------------------------------------------------------------------------
// G4 Slice 3 — the action-log write/read surface. Auth + validation boundary
// through the real server (body bounds run BEFORE any db touch, so the
// ingestion caps are provable without a live database), plus source-contract
// pins for the invariants that need one (idempotent conflict handling,
// ordinal ordering, access-check ordering, append-only code contract).
// ---------------------------------------------------------------------------

let server: FastifyInstance;

const CONFIG_ID = "00000000-0000-4000-8000-000000000021";
const USER_ID = "00000000-0000-4000-8000-000000000099";

const token = (): string =>
  JSON.stringify({ id: USER_ID, email: "planner@test.com", role: "customer", venueId: null });

function action(id: string, payload: unknown = { label: "Place" }): Record<string, unknown> {
  return {
    id,
    actor: { kind: "operator", ref: USER_ID },
    intent: "object.place",
    payload,
    inverse: { removed: [] },
    provenance: { surface: "planner" },
    ts: "2026-07-18T10:00:00.000Z",
  };
}

function batchBody(actions: readonly unknown[]): Record<string, unknown> {
  return {
    batchId: "0d4d0b6e-3a63-4a5d-9c1e-2f6b8a7c5d4e",
    revision: 3,
    actions,
  };
}

function nested(depth: number): unknown {
  let value: unknown = true;
  for (let i = 0; i < depth; i += 1) value = { next: value };
  return value;
}

beforeAll(async () => {
  server = await buildServer();
});
afterAll(async () => {
  await server.close();
});

describe("action-log routes: auth boundary", () => {
  it("rejects unauthenticated writes and reads", async () => {
    const post = await server.inject({
      method: "POST",
      url: `/configurations/${CONFIG_ID}/actions`,
      payload: batchBody([action("6f9619ff-8b86-4d01-b42d-00cf4fc964ff")]),
    });
    expect(post.statusCode).toBe(401);

    const get = await server.inject({
      method: "GET",
      url: `/configurations/${CONFIG_ID}/actions`,
    });
    expect(get.statusCode).toBe(401);
  });

  it("rejects a malformed configuration id", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/configurations/not-a-uuid/actions",
      headers: { authorization: `Bearer ${token()}` },
      payload: batchBody([action("6f9619ff-8b86-4d01-b42d-00cf4fc964ff")]),
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("action-log routes: ingestion bounds run before any db touch", () => {
  it("rejects a schema-invalid batch body", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/configurations/${CONFIG_ID}/actions`,
      headers: { authorization: `Bearer ${token()}` },
      payload: { batchId: "not-a-uuid", revision: -1, actions: [] },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ code: string }>().code).toBe("VALIDATION_ERROR");
  });

  it("rejects an oversized batch", async () => {
    const oversized = Array.from({ length: ACTION_LOG_MAX_BATCH + 1 }, (_, i) =>
      action(`00000000-0000-4000-8000-${String(i).padStart(12, "0")}`),
    );
    const res = await server.inject({
      method: "POST",
      url: `/configurations/${CONFIG_ID}/actions`,
      headers: { authorization: `Bearer ${token()}` },
      payload: batchBody(oversized),
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects over-deep and prototype-polluting payloads at the boundary", async () => {
    const deep = await server.inject({
      method: "POST",
      url: `/configurations/${CONFIG_ID}/actions`,
      headers: { authorization: `Bearer ${token()}` },
      payload: batchBody([
        action("6f9619ff-8b86-4d01-b42d-00cf4fc964ff", nested(ACTION_MAX_DEPTH + 5)),
      ]),
    });
    expect(deep.statusCode).toBe(400);

    // Raw body: JSON.parse must be the one constructing the __proto__ own-key
    // (an object literal here would set the prototype instead).
    const polluted = await server.inject({
      method: "POST",
      url: `/configurations/${CONFIG_ID}/actions`,
      headers: {
        authorization: `Bearer ${token()}`,
        "content-type": "application/json",
      },
      payload:
        '{"batchId":"0d4d0b6e-3a63-4a5d-9c1e-2f6b8a7c5d4e","revision":3,"actions":[{"id":"6f9619ff-8b86-4d01-b42d-00cf4fc964ff","actor":{"kind":"operator"},"intent":"object.place","payload":{"__proto__":{"polluted":true}},"inverse":null,"provenance":{"surface":"planner"},"ts":"2026-07-18T10:00:00.000Z"}]}',
    });
    expect(polluted.statusCode).toBe(400);
  });

  it("names what it refuses by code, path and message only, however deep the value it refused", async () => {
    // Every branch of the JSON value's union refuses a forbidden key, level
    // after level; zod's own issue carries all of those refusals, nested.
    const raw = (levels: number): string => {
      const payload = `${'{"next":'.repeat(levels)}{"constructor":{"x":1}}${"}".repeat(levels)}`;
      const entry = JSON.stringify(action("6f9619ff-8b86-4d01-b42d-00cf4fc964ff", "PAYLOAD")).replace('"PAYLOAD"', payload);
      return `{"batchId":"0d4d0b6e-3a63-4a5d-9c1e-2f6b8a7c5d4e","revision":3,"actions":[${entry}]}`;
    };
    const refuse = async (levels: number) => {
      const res = await server.inject({
        method: "POST",
        url: `/configurations/${CONFIG_ID}/actions`,
        headers: { authorization: `Bearer ${token()}`, "content-type": "application/json" },
        payload: raw(levels),
      });
      expect(res.statusCode, res.body.slice(0, 300)).toBe(400);
      return { details: res.json<{ details: readonly Record<string, unknown>[] }>().details, bytes: Buffer.byteLength(res.body) };
    };
    const shallow = await refuse(1);
    const deep = await refuse(20);
    for (const { details } of [shallow, deep]) {
      expect(details).toHaveLength(1);
      expect(details.map((issue) => Object.keys(issue).sort())).toEqual([["code", "message", "path"]]);
      expect(details[0]?.["path"]).toEqual(["actions", 0, "payload"]);
    }
    expect(deep.bytes).toBe(shallow.bytes);
  });

  it("takes a body of exactly its stated request limit in multi-byte text, refuses one byte more as too large, and states its limits either way", async () => {
    // A batch the schema refuses at once (actions is a string), so the body
    // limit is what is tested, before any database work.
    const body = (bytes: number): string => {
      const head = '{"batchId":"not-a-uuid","revision":3,"actions":"';
      const room = bytes - Buffer.byteLength(`${head}"}`);
      return `${head}${"é".repeat(Math.floor(room / 2))}${"a".repeat(room % 2)}"}`;
    };
    const post = (payload: string) => server.inject({
      method: "POST",
      url: `/configurations/${CONFIG_ID}/actions`,
      headers: { authorization: `Bearer ${token()}`, "content-type": "application/json" },
      payload,
    });
    const limits = { actionBytes: ACTION_MAX_BYTES, requestBytes: ACTION_LOG_MAX_REQUEST_BYTES, batchActions: ACTION_LOG_MAX_BATCH };

    const atLimit = body(ACTION_LOG_MAX_REQUEST_BYTES);
    expect(Buffer.byteLength(atLimit)).toBe(ACTION_LOG_MAX_REQUEST_BYTES);
    const taken = await post(atLimit);
    expect(taken.statusCode).toBe(400);
    expect(taken.json<{ code: string; limits: unknown }>()).toMatchObject({ code: "VALIDATION_ERROR", limits });

    const overLimit = body(ACTION_LOG_MAX_REQUEST_BYTES + 1);
    expect(Buffer.byteLength(overLimit)).toBe(ACTION_LOG_MAX_REQUEST_BYTES + 1);
    const refused = await post(overLimit);
    expect(refused.statusCode).toBe(413);
    expect(refused.json<{ limits: unknown }>().limits).toEqual(limits);
  });

  it("bounds the read query (limit and cursor)", async () => {
    for (const query of ["?limit=0", "?limit=101", "?limit=501", "?after=-1", "?after=NaN"]) {
      const res = await server.inject({
        method: "GET",
        url: `/configurations/${CONFIG_ID}/actions${query}`,
        headers: { authorization: `Bearer ${token()}` },
      });
      expect(res.statusCode, query).toBe(400);
    }
  });
});

describe("action-log routes: source contract (db-dependent invariants)", () => {
  it("pins idempotent append-only ingestion and ordinal-ordered reads", async () => {
    const source = await readFile(resolve("src/routes/action-log.ts"), "utf8");
    // Idempotent retries: client action id is the conflict target, silently skipped.
    expect(source).toContain("onConflictDoNothing({ target: actionLog.id })");
    // The audit read pages by the server-assigned ordinal, never client time
    // (its ordering and byte budget are proven on PostgreSQL in
    // action-log-postgres.test.ts).
    expect(source).toMatch(/ORDER BY a\.ordinal\s*\n\s*`;/);
    // The page's rows are read as one index range, never by joining the walk
    // back to the log: on a large table such a join can choose a good plan and
    // pass the plan case, and still read every row of the layout on another.
    expect(source).not.toMatch(/JOIN\s+page\b/i);
    // That range starts at the page's own first row, not at the caller's
    // cursor: from the cursor, a plan through the ordinal index alone reads
    // every earlier row of other layouts as well.
    expect(source).toMatch(/AND a\.ordinal >= \(SELECT min\(ordinal\) FROM page\)\s*\n\s*AND a\.ordinal <= \(SELECT max\(ordinal\) FROM page\)/);
    // Append-only code contract: the route never updates or deletes.
    expect(source).not.toMatch(/\.update\(|\.delete\(/);
    // Access check runs in both handlers before touching the log.
    expect((source.match(/verifyConfigAccess\(/g) ?? []).length).toBeGreaterThanOrEqual(3);
    // The bounded ingestion contract is the parse gate (not bare ActionSchema).
    expect(source).toContain("ActionLogBatchSchema");
    // Claim safety: operator clock and server clock stay distinct fields.
    expect(source).toContain("recordedTs");
    expect(source).toContain("receivedAt");
  });

  it("stores every payload and inverse through the allergy-note redaction", async () => {
    const source = await readFile(resolve("src/routes/action-log.ts"), "utf8");
    expect(source).toContain("payload: redactAllergyNote(entry.payload)");
    expect(source).toContain("inverse: redactAllergyNote(entry.inverse)");
  });

  it("pins the route registration prefix", async () => {
    const index = await readFile(resolve("src/index.ts"), "utf8");
    expect(index).toContain('prefix: "/configurations/:configId/actions"');
  });
});

describe("action-log routes: the server's rate limit", () => {
  it("answers 429 once a quick run of requests reaches the limit, reads and writes each on an allowance of their own", async () => {
    // A server of its own, so the limit counts from nothing.
    const limited: FastifyInstance = await buildServer();
    try {
      const answers: { readonly status: number; readonly limited: boolean }[] = [];
      for (let n = 0; n < 110 && !answers.some((answer) => answer.limited); n += 1) {
        const answer = await limited.inject({ method: "GET", url: `/configurations/${CONFIG_ID}/actions` });
        answers.push({ status: answer.statusCode, limited: answer.body.includes("RATE_LIMITED") });
      }
      const first = answers.find((answer) => answer.limited);
      expect(first?.status).toBe(429);
      expect(answers.filter((answer) => !answer.limited).every((answer) => answer.status === 401)).toBe(true);

      // With the reads' allowance used up, a write from the same address is
      // still answered, until as many writes have been sent.
      const write = () => limited.inject({ method: "POST", url: `/configurations/${CONFIG_ID}/actions`, payload: {} });
      const written: number[] = [];
      for (let n = 0; n < 100; n += 1) written.push((await write()).statusCode);
      expect(written).toEqual(Array(100).fill(401));
      const over = await write();
      expect(over.statusCode).toBe(429);
      expect(over.json<{ code: string }>().code).toBe("RATE_LIMITED");
      // Only a 413 states the route's limits; a rate-limited answer does not.
      expect(over.json<{ limits?: unknown }>().limits).toBeUndefined();
    } finally {
      await limited.close();
    }
  });
});
