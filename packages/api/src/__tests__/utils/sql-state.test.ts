import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { isUniqueViolation } from "../../utils/sql-state.js";

// ---------------------------------------------------------------------------
// Where the code of a refused duplicate is looked for, and what is not one.
// That PostgreSQL's own refusal arrives in this shape is shown by the suites
// of the routes that ask, on a real database: contract-signatures,
// forward-book, proposal-templates, turnaround-rules, rota and
// configuration-review-loop.
// ---------------------------------------------------------------------------

/** An error with a SQLSTATE on it, as the driver raises one. */
function refused(code: unknown): Error {
  return Object.assign(new Error("refused"), { code });
}

function throughDrizzle(cause: Error): Error {
  return new DrizzleQueryError("insert into t values ($1)", ["a"], cause);
}

describe("isUniqueViolation", () => {
  it("finds a refused duplicate on the driver's error and on the one drizzle wraps round it", () => {
    expect(isUniqueViolation(refused("23505"))).toBe(true);
    expect(isUniqueViolation(throughDrizzle(refused("23505")))).toBe(true);
  });

  it("is not any other refusal, nor anything without a SQLSTATE", () => {
    for (const other of [refused("23503"), throughDrizzle(refused("40P01")), refused(23505), refused(undefined), new Error("23505"), "23505", 23505, null, undefined]) {
      expect(isUniqueViolation(other)).toBe(false);
    }
  });
});
