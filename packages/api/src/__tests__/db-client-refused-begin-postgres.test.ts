import { describe } from "vitest";
import { refusedBeginCases } from "./helpers/refused-begin-cases.js";

// ---------------------------------------------------------------------------
// A BEGIN the database refuses, with pg's pool (the API's factory picks it for
// a loopback address): twenty refusals of each kind one after another, twenty
// at once with queries beside, and then the pool must lend ten connections at
// once; and the same through the API's own app. The cases and the listener
// that refuses are in helpers/refused-begin-cases.ts and
// helpers/refusing-listener.ts; the Neon driver's suite runs the same cases.
//
// The suite reads and writes no table, so it shares CI's empty
// venviewer_db_client_test database with the ended-session suite. Opt-in only;
// never reads DATABASE_URL or .env:
//   VENVIEWER_DB_CLIENT_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:<port>/venviewer_db_client_test
// ---------------------------------------------------------------------------

const testUrl = process.env["VENVIEWER_DB_CLIENT_TEST_DATABASE_URL"];

function assertTestTarget(raw: string): string {
  const url = new URL(raw);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.hostname !== "127.0.0.1"
    || !/^\/venviewer_[a-z0-9_]+_test$/u.test(url.pathname) || url.search !== "" || url.hash !== "") {
    throw new Error("The refused-BEGIN tests require an explicit loopback venviewer_..._test database");
  }
  return raw;
}

describe.skipIf(testUrl === undefined)("a BEGIN the database refuses, with pg's pool", () => {
  refusedBeginCases({
    driver: "pg",
    testUrl: () => assertTestTarget(testUrl ?? ""),
    // The listener's own loopback address: the factory builds pg's pool for it.
    databaseUrl: (listener) => listener.url,
  });
});
