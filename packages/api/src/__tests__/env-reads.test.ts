import { readdirSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { EnvSchema } from "../env.js";

// ---------------------------------------------------------------------------
// A setting read straight from the environment and declared nowhere is checked
// by nothing: mistyped, it changes what the server does and nobody is told
// (T-1041). Every one the API reads is declared in env.ts, or is on the list
// below with the reason it need not be.
//
// It reads names written out where they are read. A name held in a constant,
// as PEOPLE_RETENTION_STARTS_ON is in services/people-retention.ts, is not seen.
// ---------------------------------------------------------------------------

const SRC = resolve(import.meta.dirname, "..");

const PLATFORM = "what the platform or the build says about itself";
const TESTS_AND_SEEDS = "tests and seeds only";
const SWITCH = "a switch where only \"on\" counts, so no value can be wrong";

/** Read by the API and not declared, each with its reason. */
const NOT_DECLARED: ReadonlyMap<string, string> = new Map([
  ["APP_VERSION", PLATFORM],
  ["GIT_SHA", PLATFORM],
  ["RAILWAY_GIT_COMMIT_SHA", PLATFORM],
  ["RAILWAY_ENVIRONMENT", PLATFORM],
  ["RAILWAY_ENVIRONMENT_NAME", PLATFORM],
  ["BUILD_STAMP_FILE", PLATFORM],
  ["BUILD_TIMESTAMP", PLATFORM],
  ["npm_package_version", "the version in package.json, which npm and pnpm set for a script they run; nobody sets it by hand"],
  ["VITEST", TESTS_AND_SEEDS],
  ["SEED_ALLOW_REMOTE", TESTS_AND_SEEDS],
  ["SEED_WEEK_OF", TESTS_AND_SEEDS],
  ["ENQUIRY_FUNNEL_BROWSER_SIGNALS", SWITCH],
  ["WEB_VITALS_COLLECTION", SWITCH],
]);

/** The names a source file reads from the environment: process.env["NAME"],
 *  process.env.NAME, or env["NAME"] where the environment was handed in. */
function namesRead(source: string): string[] {
  return [...source.matchAll(/\bprocess\.env\.(\w+)|\benv\["(\w+)"\]/gu)].map((found) => found[1] ?? found[2] ?? "");
}

describe("the settings the API reads", () => {
  it("every variable the API reads is one it declares", () => {
    // The reader first, so that finding nothing means there was nothing.
    expect(namesRead(`
      const a = process.env["ONE"] ?? process.env.TWO;
      const b = (env: NodeJS.ProcessEnv) => env["THREE"]?.trim();
      const c = [config.FOUR, other["FIVE"], env.SIX];
    `)).toEqual(["ONE", "TWO", "THREE"]);

    const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/u.test(file) && !file.split(sep).some((folder) => folder === "__tests__" || folder === "scripts"));
    const read = files.flatMap((file) => namesRead(readFileSync(resolve(SRC, file), "utf8")).map((name) => ({ name, file })));
    expect(read.map(({ name }) => name)).toContain("FRONTEND_URL");

    const undeclared = read.filter(({ name }) => !Object.hasOwn(EnvSchema.shape, name) && !NOT_DECLARED.has(name));
    expect(undeclared).toEqual([]);
  });

  it("the runbook names every setting that decides who gets the mail", () => {
    const runbook = readFileSync(resolve(import.meta.dirname, "../../../../docs/RUNBOOK.md"), "utf8");
    const section = /^## Environment variables \(API\)$.*?(?=^## )/msu.exec(runbook)?.[0] ?? "";
    const rows = [...section.matchAll(/^\| `(\w+)`/gmu)].map((row) => row[1]);
    expect(rows).toEqual(expect.arrayContaining(["EMAIL_FROM", "EMAIL_REPLY_TO", "ENQUIRY_FALLBACK_EMAIL", "TWIN_PUBLIC_VENUE_SLUGS"]));

    // This repository is public: no real address stands in it.
    const domains = [...section.matchAll(/[\w.+-]+@([\w.-]*\w)/gu)].map((address) => address[1]);
    expect(domains).toContain("example.test");
    expect(domains.filter((domain) => domain !== "example.test" && domain !== "resend.dev")).toEqual([]);
  });
});
