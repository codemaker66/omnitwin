import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The scripts in packages/web/scripts are run by hand, most of them with a browser and a graphics
// card that no test has. What they decide without either stands in small files beside them, with
// Node tests of their own; they run from here, so the site's ordinary test run holds them.
const SCRIPTS = join(import.meta.dirname, "../../scripts");

/** A script's text without its comment lines: what it does, not what it says about it. */
function code(file: string): string {
  return readFileSync(join(SCRIPTS, file), "utf8")
    .split("\n")
    .filter((line) => !/^\s*(?:\/\/|\/\*|\*)/u.test(line))
    .join("\n");
}

describe("the scripts that are run by hand", () => {
  it.each([
    ["the drag check's verdict", "phone-drag-verdict.test.mjs"],
  ])("%s (%s)", (_name, file) => {
    const result = spawnSync(process.execPath, ["--test", "--test-reporter=tap", join(SCRIPTS, file)], {
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
  });

  it("takes the drag check's verdict from the tested function, and from nowhere else", () => {
    const source = code("phone-drag-budget.mjs");
    expect(source).toContain("result.verdict = phoneDragVerdict(");
    expect(source.match(/\bresult\.verdict\s*=[^=]/gu)).toHaveLength(1);
    expect(source).not.toContain("unmeasured:");
  });
});
