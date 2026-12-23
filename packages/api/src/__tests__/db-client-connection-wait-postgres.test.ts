import { describe } from "vitest";
import { connectionWaitCases } from "./helpers/connection-wait-cases.js";

// ---------------------------------------------------------------------------
// A request waiting for a database connection, with pg's pool (the API's
// factory picks it for a loopback address): ten connections held, one request
// and a hundred refused at the limit with nothing of them reaching the
// database, a connection being made that never comes, the pool closing with
// requests queued, and the same through the API's own app at its own limit.
// The cases are in helpers/connection-wait-cases.ts; the Neon driver's suite
// runs the same.
//
// The suite reads and writes no table (it listens for pg_notify), so it shares
// CI's empty venviewer_db_client_test database with the other client suites.
// Opt-in only; never reads DATABASE_URL or .env:
//   VENVIEWER_DB_CLIENT_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:<port>/venviewer_db_client_test
// ---------------------------------------------------------------------------

const testUrl = process.env["VENVIEWER_DB_CLIENT_TEST_DATABASE_URL"];

function assertTestTarget(raw: string): string {
  const url = new URL(raw);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.hostname !== "127.0.0.1"
    || !/^\/venviewer_[a-z0-9_]+_test$/u.test(url.pathname) || url.search !== "" || url.hash !== "") {
    throw new Error("The connection-wait tests require an explicit loopback venviewer_..._test database");
  }
  return raw;
}

describe.skipIf(testUrl === undefined)("a request waiting for a database connection, with pg's pool", () => {
  connectionWaitCases({
    driver: "pg",
    testUrl: () => assertTestTarget(testUrl ?? ""),
    // The listener's own loopback address: the factory builds pg's pool for it.
    databaseUrl: (listener) => listener.url,
    silentUrl: (silent) => {
      const url = new URL(assertTestTarget(testUrl ?? ""));
      url.port = String(silent.port);
      return url.href;
    },
  });
});
