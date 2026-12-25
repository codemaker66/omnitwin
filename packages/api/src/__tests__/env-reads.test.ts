import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DECLARED_SETTINGS } from "../env.js";

// ---------------------------------------------------------------------------
// What the API reads is held against what it checks when it starts (env.ts),
// and the other way round (T-1050); what it reads unchecked is named below.
// The two had drifted: a setting was checked that nothing read, and the
// escalation email built its link from a setting of its own that was named
// nowhere. The examples and the runbook are not read here.
// ---------------------------------------------------------------------------

const SRC = fileURLToPath(new URL("..", import.meta.url));

/** The host's and the build's own, and a test runner's: nobody sets them for us. */
const NOT_OURS_TO_SET: ReadonlySet<string> = new Set([
  "APP_VERSION", "BUILD_STAMP_FILE", "BUILD_TIMESTAMP", "GIT_SHA", "RAILWAY_ENVIRONMENT", "RAILWAY_ENVIRONMENT_NAME", "RAILWAY_GIT_COMMIT_SHA", "VITEST",
]);

/** Read where they are used and not checked at start-up: unset, each has its default there. The two that keep what a
 *  browser sends are off on anything but "on". PEOPLE_RETENTION_STARTS_ON names the first day on which people are
 *  erased after 24 months; unset, or no real date, that pass erases nobody (services/people-retention.ts). */
const READ_UNCHECKED: ReadonlySet<string> = new Set([
  "CLERK_JWT_KEY", "EMAIL_REPLY_TO", "ENQUIRY_FUNNEL_BROWSER_SIGNALS", "LEGACY_PROPOSAL_SHARE_CODE_SUNSET",
  "PEOPLE_RETENTION_STARTS_ON", "TWIN_PUBLIC_VENUE_SLUGS", "WEB_VITALS_COLLECTION",
]);

interface Source { readonly path: string; readonly text: string }

/** Every source file of the running API: no tests, no seeds and no scripts run by hand. */
const sources: readonly Source[] = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .map((path) => path.split(sep).join("/"))
  .filter((path) => path.endsWith(".ts") && !/(?:^|\/)(?:__tests__|scripts)\//u.test(path) && !/^db\/seed/u.test(path))
  .map((path) => ({ path, text: readFileSync(join(SRC, path), "utf8") }));

/** What each constant in capitals stands for: a setting may be read through one. */
const named = new Map(sources.flatMap(({ text }) =>
  [...text.matchAll(/\bconst ([A-Z][A-Z0-9_]*) = "([A-Z][A-Z0-9_]*)"/gu)].map(([, constant = "", name = ""]) => [constant, name] as const)));

describe("the API's settings", () => {
  it("are found by this check", () => {
    expect(sources.length).toBeGreaterThan(200);
    expect(sources.some(({ path }) => path === relative(SRC, join(SRC, "env.ts")))).toBe(true);
    expect(DECLARED_SETTINGS).toContain("DATABASE_URL");
  });

  it("are each checked at start-up when something reads them", () => {
    const unknown = new Set<string>();
    for (const { path, text } of sources) {
      for (const [, quoted, constant, dotted] of text.matchAll(/\benv\[\s*(?:["']([A-Z][A-Z0-9_]*)["']|([A-Z][A-Z0-9_]*))\s*\]|\bprocess\.env\.([A-Z][A-Z0-9_]*)/gu)) {
        const name = quoted ?? dotted ?? (constant === undefined ? undefined : named.get(constant) ?? constant);
        if (name !== undefined && !DECLARED_SETTINGS.includes(name) && !NOT_OURS_TO_SET.has(name) && !READ_UNCHECKED.has(name)) {
          unknown.add(`${name} in ${path}`);
        }
      }
    }
    expect([...unknown], "read here and not checked in env.ts").toEqual([]);
  });

  it("are each read by something when they are checked at start-up", () => {
    const elsewhere = sources.filter(({ path }) => path !== "env.ts").map(({ text }) => text).join("\n");
    expect(DECLARED_SETTINGS.filter((name) => !new RegExp(`\\b${name}\\b`, "u").test(elsewhere))).toEqual([]);
  });
});
