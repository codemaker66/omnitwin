import { describe, expect, it } from "vitest";
import { unreachableWords } from "../db/unreachable-reason.js";

// What the public health answer says of a database it could not reach: the
// kind of failure and the driver's code, never the driver's words, which name
// the database's user, host or name.

const failure = (code: string, message = "for user venviewer_owner at db.internal.example.test"): Error => Object.assign(new Error(message), { code });

describe("unreachableWords", () => {
  it("says what kind of failure it was, with its code", () => {
    const words: readonly (readonly [string, string])[] = [
      ["ECONNREFUSED", "it refused the connection"],
      ["ENOTFOUND", "its address was not found"],
      ["EAI_AGAIN", "its address was not found"],
      ["ECONNRESET", "the connection was cut"],
      ["08006", "the connection was cut"],
      ["ETIMEDOUT", "the network did not reach it"],
      ["28P01", "it refused the sign-in"],
      ["3D000", "it holds no database of the name it was asked for"],
      ["53300", "it has no room for another connection"],
      ["57P03", "it is starting or stopping"],
    ];
    for (const [code, reason] of words) {
      expect(unreachableWords(failure(code), 5)).toBe(`The database could not be reached: ${reason} (${code}).`);
    }
  });

  it("finds the code behind the driver's own error, wherever the driver keeps it", () => {
    const refused = "The database could not be reached: it refused the connection (ECONNREFUSED).";
    expect(unreachableWords(new Error("Failed query", { cause: failure("ECONNREFUSED") }), 5)).toBe(refused);
    expect(unreachableWords({ type: "error", error: failure("ECONNREFUSED") }, 5)).toBe(refused);
    expect(unreachableWords(new AggregateError([failure("ECONNREFUSED"), failure("ECONNREFUSED")]), 5)).toBe(refused);
  });

  it("says no more than it knows: a code it has no words for, no code, and no answer at all", () => {
    expect(unreachableWords(failure("XX000"), 5)).toBe("The database could not be reached (XX000).");
    expect(unreachableWords(new Error("password authentication failed for user venviewer_owner"), 5)).toBe("The database could not be reached.");
    expect(unreachableWords(failure("db.internal.example.test"), 5)).toBe("The database could not be reached.");
    expect(unreachableWords(undefined, 5)).toBe("The database could not be reached within 5 s.");
  });

  it("never fails itself, on an error that refers to itself or cannot be read", () => {
    const circular = new Error("round");
    circular.cause = circular;
    expect(unreachableWords(circular, 5)).toBe("The database could not be reached.");
    const unreadable = Object.defineProperty({}, "code", { get: () => { throw new Error("no"); } });
    expect(unreachableWords(unreadable, 5)).toBe("The database could not be reached.");
  });
});
