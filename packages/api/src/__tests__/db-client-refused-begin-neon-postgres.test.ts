import { neonConfig } from "@neondatabase/serverless";
import { describe } from "vitest";
import { refusedBeginCases } from "./helpers/refused-begin-cases.js";

// ---------------------------------------------------------------------------
// A BEGIN the database refuses, with the Neon driver production uses: the same
// cases as db-client-refused-begin-postgres.test.ts (twenty refusals of each
// kind one after another, twenty at once with queries beside, then ten
// connections at once; and the same through the API's own app). The driver
// speaks over a WebSocket, so the listener in front of the test's PostgreSQL
// speaks it too; the address the API is given is not a loopback one, so the
// factory builds the Neon pool, and only the driver's WebSocket address points
// at the listener. Its own write batching stays on, as in production; the
// startup is not pipelined, because the test's PostgreSQL asks for SCRAM.
// This file sets the Neon driver's globals for its own process only.
//
// Opt-in only; never reads DATABASE_URL or .env:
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

/** A name that resolves nowhere: the driver never looks it up, as its WebSocket address is set below. */
const NOT_LOOPBACK = "refused-begin.invalid";

describe.skipIf(testUrl === undefined)("a BEGIN the database refuses, with the Neon driver", () => {
  refusedBeginCases({
    driver: "neon",
    testUrl: () => assertTestTarget(testUrl ?? ""),
    databaseUrl: (listener) => {
      neonConfig.wsProxy = () => listener.wsProxy;
      neonConfig.useSecureWebSocket = false;
      neonConfig.pipelineConnect = false;
      const url = new URL(listener.url);
      url.host = `${NOT_LOOPBACK}:${url.port}`;
      return url.href;
    },
  });
});
