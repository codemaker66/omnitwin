import { readdirSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { EnvSchema } from "../env.js";

// ---------------------------------------------------------------------------
// A setting read straight from the environment and declared nowhere is checked
// by nothing: mistyped, it changes what the server does and nobody is told
// (T-1041). Every one the API reads is declared in env.ts, or is on the list
// below with the reason it need not be. And every one declared is read by
// something: a setting that nothing reads is looked after for nothing (T-1050).
//
// It reads names written out where they are read, and names held in a constant
// in capitals, as PEOPLE_RETENTION_STARTS_ON is in services/people-retention.ts.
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
  ["PEOPLE_RETENTION_STARTS_ON", "the first day on which people are erased after 24 months; unset, or no real date, that pass erases nobody"],
]);

/** What each constant in capitals stands for, as in `const NAME_ENV = "NAME"`. */
function constantsIn(source: string): readonly (readonly [string, string])[] {
  return [...source.matchAll(/\bconst ([A-Z][A-Z0-9_]*) = "([A-Z][A-Z0-9_]*)"/gu)].map((found) => [found[1] ?? "", found[2] ?? ""] as const);
}

/** The names a source file reads from the environment: process.env["NAME"],
 *  process.env.NAME, or env["NAME"] where the environment was handed in; and
 *  either with a constant that holds the name. */
function namesRead(source: string, constants: ReadonlyMap<string, string> = new Map(constantsIn(source))): string[] {
  return [...source.matchAll(/\bprocess\.env\.(\w+)|\benv\[\s*(?:"(\w+)"|([A-Z][A-Z0-9_]*))\s*\]/gu)]
    .map((found) => found[1] ?? found[2] ?? constants.get(found[3] ?? "") ?? found[3] ?? "");
}

/** Every source file of the running API: no tests and no scripts run by hand. */
const sources = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((file) => /\.tsx?$/u.test(file) && !file.split(sep).some((folder) => folder === "__tests__" || folder === "scripts"))
  .map((file) => ({ file, text: readFileSync(resolve(SRC, file), "utf8") }));

describe("the settings the API reads", () => {
  it("every variable the API reads is one it declares", () => {
    // The reader first, so that finding nothing means there was nothing.
    expect(namesRead(`
      const a = process.env["ONE"] ?? process.env.TWO;
      const b = (env: NodeJS.ProcessEnv) => env["THREE"]?.trim();
      const c = [config.FOUR, other["FIVE"], env.SIX];
      const SEVEN_ENV = "SEVEN"; const d = env[SEVEN_ENV] ?? env[EIGHT];
    `)).toEqual(["ONE", "TWO", "THREE", "SEVEN", "EIGHT"]);

    const constants = new Map(sources.flatMap(({ text }) => constantsIn(text)));
    const read = sources.flatMap(({ file, text }) => namesRead(text, constants).map((name) => ({ name, file })));
    expect(read.map(({ name }) => name)).toEqual(expect.arrayContaining(["FRONTEND_URL", "PEOPLE_RETENTION_STARTS_ON"]));

    const undeclared = read.filter(({ name }) => !Object.hasOwn(EnvSchema.shape, name) && !NOT_DECLARED.has(name));
    expect(undeclared).toEqual([]);
  });

  it("every variable the API declares is one that something reads", () => {
    const elsewhere = sources.filter(({ file }) => file !== "env.ts").map(({ text }) => text).join("\n");
    expect(Object.keys(EnvSchema.shape).filter((name) => !new RegExp(`\\b${name}\\b`, "u").test(elsewhere))).toEqual([]);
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
