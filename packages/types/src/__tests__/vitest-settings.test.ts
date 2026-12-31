import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = path.resolve(TEST_DIR, "../..");

describe("the test settings of the types package", () => {
  it("let a run that finds no test fail", async () => {
    const source = await readFile(path.join(PACKAGE_ROOT, "vitest.config.ts"), "utf-8");
    expect(source).not.toContain("passWithNoTests");
  });
});
