import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { INTEGRATION_TEST_DATABASE_VARIABLE, integrationTestDatabaseUrl } from "../scripts/run-integration-postgres-tests.js";
import { OUTBOUND_KEYS, isolateFromOutsideServices, outboundKeysSet } from "./support/integration-database-target.js";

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

/** A path beneath this regular file: it can never be a file. */
const UNREADABLE = join(fileURLToPath(import.meta.url), "no-env-file");

describe("the integration suite's cut from outside services", () => {
  it("empties every outbound key, stops the env file and dotenv's vault, and reports none left", () => {
    const env: NodeJS.ProcessEnv = Object.fromEntries(OUTBOUND_KEYS.map((key) => [key, "example-live-looking-value"]));
    env["DOTENV_KEY"] = "example-vault-key-not-real";
    expect(outboundKeysSet(env)).toEqual([...OUTBOUND_KEYS]);
    isolateFromOutsideServices(env, UNREADABLE);
    expect(OUTBOUND_KEYS.map((key) => env[key])).toEqual(OUTBOUND_KEYS.map(() => ""));
    expect(env["DOTENV_CONFIG_PATH"]).toBe(UNREADABLE);
    expect(env["DOTENV_KEY"]).toBe("");
    expect(env["DOTENV_CONFIG_DOTENV_KEY"]).toBe("");
    expect(outboundKeysSet(env)).toEqual([]);
  });

  it("counts an unset key as set: only an empty value is safe", () => {
    expect(outboundKeysSet({})).toEqual([...OUTBOUND_KEYS]);
  });

  it("holds against the installed dotenv/config, which index.ts imports: a .env beside it is not read, and no key comes back", () => {
    const dotenvConfig = createRequire(import.meta.url).resolve("dotenv/config");
    const folder = mkdtempSync(join(tmpdir(), "integration-env-cut-"));
    try {
      writeFileSync(join(folder, ".env"), "RESEND_API_KEY=re_example_not_real\nUNLISTED_FROM_ENV_FILE=read\n");
      const load = (env: NodeJS.ProcessEnv): Record<string, string | null> => JSON.parse(execFileSync(process.execPath, [
        "-e", `require(${JSON.stringify(dotenvConfig)}); process.stdout.write(JSON.stringify({`
          + "resend: process.env.RESEND_API_KEY ?? null, unlisted: process.env.UNLISTED_FROM_ENV_FILE ?? null }))",
      ], { cwd: folder, env, encoding: "utf8" })) as Record<string, string | null>;
      const base: NodeJS.ProcessEnv = { PATH: process.env["PATH"], SystemRoot: process.env["SystemRoot"] };
      // The control: as index.ts's import would without the cut, the file is read.
      expect(load({ ...base })).toEqual({ resend: "re_example_not_real", unlisted: "read" });
      const cut: NodeJS.ProcessEnv = { ...base, RESEND_API_KEY: "re_example_exported_in_the_shell" };
      isolateFromOutsideServices(cut, UNREADABLE);
      expect(load(cut)).toEqual({ resend: "", unlisted: null });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
