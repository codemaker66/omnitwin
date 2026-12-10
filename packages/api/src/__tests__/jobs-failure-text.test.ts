import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  databaseFailureText,
  handlerFailureText,
  serverCodeOf,
} from "../services/jobs/failure-text.js";

// The text stored, logged and alerted for a failed job is by rule, never a
// statement or its values: the server's SQLSTATE, or fixed words, or the
// error's own text through `jobErrorText`. These cases pin the rule for a
// handler's error as well as for the worker's own database faults.

/** The server's own error: its code with its severity, as the driver's parser sets both. */
function serverError(code: string): Error {
  return Object.assign(new Error("relation does not exist"), { code, severity: "ERROR" });
}

describe("jobs: the text of a failure", () => {
  it("gives a plain error's own text", () => {
    expect(handlerFailureText(new Error("plain"))).toBe("plain");
  });

  it("gives the server's code, and nothing of the statement, for a statement the handler ran", () => {
    const failed = new DrizzleQueryError(
      "select * from a_table_that_is_not_there where note = $1",
      ["a guest's words"],
      serverError("42P01"),
    );
    expect(serverCodeOf(failed)).toBe("42P01");
    const text = handlerFailureText(failed);
    expect(text).toBe("A statement of the handler's failed (SQLSTATE 42P01).");
    expect(text).not.toContain("a_table_that_is_not_there");
    expect(text).not.toContain("a guest's words");
    // An error that only carries the server's error on its cause is read the same way.
    expect(handlerFailureText(new Error("Failed query: select 1", { cause: serverError("42P01") })))
      .toBe("A statement of the handler's failed (SQLSTATE 42P01).");
  });

  it("does not take a socket's errno code for a server code", () => {
    const reset = Object.assign(new Error("write EPIPE"), { code: "EPIPE", errno: -32, syscall: "write" });
    expect(serverCodeOf(reset)).toBeNull();
    // Not a code, so not a statement the handler ran: its own text.
    expect(handlerFailureText(reset)).toBe("write EPIPE");
    // A statement that ran and got no server code back is told in fixed words that claim nothing of the cause.
    const ended = new DrizzleQueryError("select * from guests where name = $1", ["A Guest"], reset);
    expect(handlerFailureText(ended)).toBe("A statement of the handler's failed without a code from the server.");
  });

  it("does not say the connection was ended for a handler's statement that failed on the client's side", () => {
    // A pool that could not connect in time: the driver's own error, no server code, and no ended connection.
    const failed = new DrizzleQueryError(
      "select * from guests where name = $1",
      ["A Guest"],
      new Error("timeout exceeded when trying to connect"),
    );
    const text = handlerFailureText(failed);
    expect(text).toBe("A statement of the handler's failed without a code from the server.");
    expect(text).not.toContain("connection");
    expect(text).not.toContain("guests");
    // The worker's own faults keep their words for the same error.
    expect(databaseFailureText("Recording a failed job", failed)).toBe(
      "Recording a failed job failed: the database connection was ended.",
    );
  });

  it("keeps the worker's own wording for its own faults", () => {
    expect(databaseFailureText("finishJob", serverError("55P03"))).toBe("finishJob failed (SQLSTATE 55P03).");
    expect(databaseFailureText("finishJob", new Error("The database is unreachable."))).toBe(
      "finishJob failed: The database is unreachable.",
    );
  });

  it("never throws on what is not an error", () => {
    expect(serverCodeOf(undefined)).toBeNull();
    expect(serverCodeOf("42P01")).toBeNull();
    // An object with a code and no severity is not the server's error: its text names no SQLSTATE.
    expect(serverCodeOf({ code: "42P01" })).toBeNull();
    expect(handlerFailureText({ code: "42P01" })).not.toContain("SQLSTATE");
    expect(databaseFailureText("finishJob", { code: "42P01" })).not.toContain("SQLSTATE");
  });

  it("never throws on an error whose cause cannot be read, and words what it could read", () => {
    // A cause behind a getter that throws.
    const behindGetter = new Error("the outer words");
    Object.defineProperty(behindGetter, "cause", { get: (): never => { throw new Error("no cause to read"); } });
    expect(serverCodeOf(behindGetter)).toBeNull();
    expect(handlerFailureText(behindGetter)).toBe("the outer words");
    expect(databaseFailureText("finishJob", behindGetter)).toBe("finishJob failed: the outer words");

    // A cause that is a revoked proxy: even `instanceof` throws on it.
    const { proxy: revoked, revoke } = Proxy.revocable(new Error("revoked words"), {});
    revoke();
    const overRevoked = new Error("over a revoked cause", { cause: revoked });
    expect(serverCodeOf(overRevoked)).toBeNull();
    expect(handlerFailureText(overRevoked)).toBe("over a revoked cause");
    expect(databaseFailureText("finishJob", overRevoked)).toBe("finishJob failed: over a revoked cause");

    // The revoked proxy as the error itself: nothing of it can be read, so `jobErrorText`'s own words.
    expect(serverCodeOf(revoked)).toBeNull();
    expect(handlerFailureText(revoked)).toBe("unknown error");
    expect(databaseFailureText("finishJob", revoked)).toBe("finishJob failed: unknown error");

    // A statement that ran, whose cause cannot be read: still the fixed words, never the statement.
    const statement = new DrizzleQueryError("select * from guests where name = $1", ["A Guest"], new Error("x"));
    Object.defineProperty(statement, "cause", { get: (): never => { throw new Error("no cause to read"); } });
    expect(handlerFailureText(statement)).toBe("A statement of the handler's failed without a code from the server.");
    expect(databaseFailureText("finishJob", statement)).toBe("finishJob failed: the database connection was ended.");
  });
});
