import Fastify from "fastify";
import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { registerErrorNormalizer } from "../middleware/error-normalizer.js";
import { VALUE_REFUSAL, valueRefusalOf } from "../utils/sql-state.js";

// Which of PostgreSQL's refusals are the request's fault. The real database
// says them in refused-input-postgres.test.ts; the ones here that must stay a
// server error cannot be brought about through a route.

/** What the driver throws, as drizzle wraps it. */
function refusal(code: string, over: { readonly message?: string; readonly routine?: string } = {}): Error {
  const { message = "refused", ...rest } = over;
  return new DrizzleQueryError("insert into …", [], Object.assign(new Error(message), { code, ...rest }));
}

describe("a value PostgreSQL cannot keep", () => {
  it.each([
    ["22021", refusal("22021", { message: "invalid byte sequence for encoding \"UTF8\": 0x00" })],
    ["22P05", refusal("22P05")],
    ["22008", refusal("22008")],
    ["22009", refusal("22009")],
    ["22003", refusal("22003", { message: "value \"2147483648\" is out of range for type integer" })],
    ["22P02", refusal("22P02", { message: "invalid input syntax for type json", routine: "json_errsave_error" })],
  ])("is told from the driver's error, wrapped or not: %s", (code, error) => {
    expect(valueRefusalOf(error)).toBe(code);
    expect(valueRefusalOf(error.cause)).toBe(code);
  });

  it.each([
    ["a sum of the statement's own that overflowed", refusal("22003", { message: "integer out of range" })],
    ["an id that is no id, which its route must refuse", refusal("22P02", { message: "invalid input syntax for type uuid", routine: "string_to_uuid" })],
    ["a row that breaks a constraint", refusal("23514")],
    ["an error of our own", new Error("22003")],
    ["nothing", null],
  ])("is not %s", (_what, error) => {
    expect(valueRefusalOf(error)).toBeNull();
  });

  it("answers 400 in plain words, and what is ours stays a 500", async () => {
    const server = Fastify();
    registerErrorNormalizer(server);
    server.get("/theirs", () => { throw refusal("22003", { message: "value \"2147483648\" is out of range for type integer" }); });
    server.get("/ours", () => { throw refusal("22003", { message: "integer out of range" }); });
    try {
      const theirs = await server.inject("/theirs");
      expect([theirs.statusCode, theirs.json()]).toEqual([400, { error: VALUE_REFUSAL, code: "VALIDATION_ERROR" }]);
      expect((await server.inject("/ours")).statusCode).toBe(500);
    } finally {
      await server.close();
    }
  });
});
