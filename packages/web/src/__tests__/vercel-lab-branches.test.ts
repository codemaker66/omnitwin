import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// Lab branches measure on GitHub's runners and are never merged, so Vercel
// builds none of them. Every other branch, master above all, must keep
// building: Vercel builds a branch that no pattern names.
// ---------------------------------------------------------------------------

const vercel = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "..", "vercel.json"), "utf8"),
) as { readonly git: { readonly deploymentEnabled: Readonly<Record<string, boolean>> } };

const rules = Object.entries(vercel.git.deploymentEnabled);

/** The one piece of Vercel's glob syntax these patterns use: `*` stops at a slash. */
function matches(pattern: string, branch: string): boolean {
  const source = pattern
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/gu, "\\$&"))
    .join("[^/]*");
  return new RegExp(`^${source}$`, "u").test(branch);
}

/** Vercel builds a branch that no pattern names, or that any matching pattern allows. */
function builds(branch: string): boolean {
  const named = rules.filter(([pattern]) => matches(pattern, branch));
  return named.length === 0 || named.some(([, enabled]) => enabled);
}

describe("which branches Vercel builds", () => {
  it.each([
    "claude/t817-checks-lab-send",
    "claude/t923-checks-lab-t963-enquiry",
    "claude/t924-checks-lab-call-box",
    "claude/audit-t798-instrument-lab-1",
  ])("builds nothing for the lab branch %s", (branch) => {
    expect(builds(branch)).toBe(false);
  });

  it.each([
    "master",
    "release/r1",
    "claude/g23-settings-forms",
    "claude/planner-phone-arrival",
    "claude/living-timetable-s5-slab",
    "codex/hall-desk",
  ])("still builds %s", (branch) => {
    expect(builds(branch)).toBe(true);
  });
});
