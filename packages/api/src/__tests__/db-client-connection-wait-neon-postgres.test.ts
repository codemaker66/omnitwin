import { neonConfig } from "@neondatabase/serverless";
import { describe } from "vitest";
import { connectionWaitCases } from "./helpers/connection-wait-cases.js";

// ---------------------------------------------------------------------------
// A request waiting for a database connection, with the Neon driver production
// uses: the same cases as db-client-connection-wait-postgres.test.ts, over a
// WebSocket. The address the API is given is not a loopback one, so the
// factory builds the Neon pool, and only the driver's WebSocket address points
// at the listener (or at a server that never answers). The startup is not
// pipelined, because the test's PostgreSQL asks for SCRAM. This file sets the
// Neon driver's globals for its own process only.
//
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

/** A name that resolves nowhere: the driver never looks it up, as its WebSocket address is set below. */
const NOT_LOOPBACK = "connection-wait.invalid";

function throughWebSocket(wsProxy: string, port: string): string {
  neonConfig.wsProxy = () => wsProxy;
  neonConfig.useSecureWebSocket = false;
  neonConfig.pipelineConnect = false;
  const url = new URL(assertTestTarget(testUrl ?? ""));
  url.host = `${NOT_LOOPBACK}:${port}`;
  return url.href;
}

describe.skipIf(testUrl === undefined)("a request waiting for a database connection, with the Neon driver", () => {
  connectionWaitCases({
    driver: "neon",
    testUrl: () => assertTestTarget(testUrl ?? ""),
    databaseUrl: (listener) => throughWebSocket(listener.wsProxy, new URL(listener.url).port),
    silentUrl: (silent) => throughWebSocket(silent.wsProxy, String(silent.port)),
  });
});
