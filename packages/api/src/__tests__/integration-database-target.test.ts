import { describe, expect, it } from "vitest";
import {
  INTEGRATION_TEST_DATABASE_VARIABLE,
  integrationTestDatabaseUrl,
} from "./support/integration-database-target.js";

// ---------------------------------------------------------------------------
// The integration suite's database guard, as a pure function: no database.
//
// The suite writes users, layouts, placed pieces and enquiries, so it accepts
// one target only, the disposable loopback venviewer_integration_test
// database, and fails loudly on any other. Every URL here is synthetic.
// ---------------------------------------------------------------------------

const PASSWORD = "example-password-not-real";
const DISPOSABLE = `postgresql://postgres:${PASSWORD}@127.0.0.1:55477/venviewer_integration_test`;

/** The refusals, each a target a production or shared database could have. */
const REFUSED: readonly (readonly [string, string])[] = [
  ["a hosted Neon-style database with sslmode",
    `postgresql://app:${PASSWORD}@ep-example-000000.eu-west-2.aws.neon.tech/neondb?sslmode=require`],
  ["a Neon-style host with the right port and database name",
    `postgresql://app:${PASSWORD}@ep-example-000000.eu-west-2.aws.neon.tech:55477/venviewer_integration_test`],
  ["a non-loopback host", `postgresql://postgres:${PASSWORD}@db.example.invalid:55477/venviewer_integration_test`],
  ["a private-network host", `postgresql://postgres:${PASSWORD}@10.0.0.5:55477/venviewer_integration_test`],
  ["a name that starts like loopback", `postgresql://postgres:${PASSWORD}@127.0.0.1.example.invalid:55477/venviewer_integration_test`],
  ["localhost, which can resolve elsewhere", `postgresql://postgres:${PASSWORD}@localhost:55477/venviewer_integration_test`],
  ["the default PostgreSQL port", `postgresql://postgres:${PASSWORD}@127.0.0.1:5432/venviewer_integration_test`],
  ["no port", `postgresql://postgres:${PASSWORD}@127.0.0.1/venviewer_integration_test`],
  ["the platform gate's database", `postgresql://postgres:${PASSWORD}@127.0.0.1:55477/venviewer_platform_test`],
  ["a production-style database name", `postgresql://postgres:${PASSWORD}@127.0.0.1:55477/neondb`],
  ["a database name that only starts right", `postgresql://postgres:${PASSWORD}@127.0.0.1:55477/venviewer_integration_test_copy`],
  ["sslmode on the disposable target", `${DISPOSABLE}?sslmode=require`],
  ["a host taken from the query string", `${DISPOSABLE}?host=db.example.invalid&port=5432`],
  ["a fragment", `${DISPOSABLE}#elsewhere`],
  ["the postgres: scheme", DISPOSABLE.replace("postgresql:", "postgres:")],
  ["another scheme", DISPOSABLE.replace("postgresql:", "https:")],
  ["an empty value", ""],
  ["text that is not a URL", "not a database address"],
];

describe("the integration suite's database guard", () => {
  it("accepts the disposable loopback target, returning it unchanged", () => {
    expect(integrationTestDatabaseUrl(DISPOSABLE)).toBe(DISPOSABLE);
    expect(integrationTestDatabaseUrl("postgresql://127.0.0.1:55477/venviewer_integration_test"))
      .toBe("postgresql://127.0.0.1:55477/venviewer_integration_test");
  });

  it("skips when its variable is unset: no target, no error", () => {
    expect(integrationTestDatabaseUrl(undefined)).toBeUndefined();
  });

  it.each(REFUSED)("refuses %s, loudly", (_name, url) => {
    expect(() => integrationTestDatabaseUrl(url)).toThrow(/disposable 127\.0\.0\.1:55477\/venviewer_integration_test/u);
  });

  it("never repeats the refused URL or its password", () => {
    for (const [, url] of REFUSED) {
      let message = "";
      try { integrationTestDatabaseUrl(url); } catch (error) { message = error instanceof Error ? error.message : String(error); }
      expect(message).not.toBe("");
      expect(message).not.toContain(PASSWORD);
      if (url !== "") expect(message).not.toContain(url);
    }
  });

  it("names its own variable, never DATABASE_URL", () => {
    expect(INTEGRATION_TEST_DATABASE_VARIABLE).toBe("VENVIEWER_INTEGRATION_TEST_DATABASE_URL");
  });
});
