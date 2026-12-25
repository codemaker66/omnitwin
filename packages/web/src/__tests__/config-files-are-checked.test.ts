import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { z } from "zod";

// The site is built, served and tested by the settings files at the root of
// packages/web. No other source file lies there, so a check that names folders
// passes over them, and the tools themselves ignore an option they do not know.
// The files are read from the disk here: a new one has to be checked as well.

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const settingsFiles = readdirSync(webRoot).filter((name) => /\.config\.[cm]?ts$/u.test(name)).sort();
const { scripts } = z.object({ scripts: z.object({ typecheck: z.string(), lint: z.string() }) })
  .parse(JSON.parse(readFileSync(resolve(webRoot, "package.json"), "utf8")));

describe("the web app's settings files", () => {
  it("finds the web app's settings files", () => {
    // An empty list would let every other case here pass.
    expect(settingsFiles).toEqual(expect.arrayContaining(["playwright.config.ts", "vite.config.ts", "vitest.config.ts"]));
  });

  it("checks the types of every settings file", () => {
    expect(scripts.typecheck.split("&&").map((command) => command.trim()))
      .toContain("tsc -p tsconfig.config-files.json --noEmit");

    const { config, error } = ts.readConfigFile(resolve(webRoot, "tsconfig.config-files.json"), (path) => ts.sys.readFile(path));
    expect(error?.messageText).toBeUndefined();
    const project = ts.parseJsonConfigFileContent(config, ts.sys, webRoot);
    expect(project.errors.map(({ messageText }) => messageText)).toEqual([]);
    expect(project.options.strict).toBe(true);

    const checked = new Set(project.fileNames.map((path) => resolve(path)));
    expect(settingsFiles.filter((name) => !checked.has(resolve(webRoot, name))), "settings files that tsconfig.config-files.json leaves out").toEqual([]);
  });

  it("lints every settings file", () => {
    const words = scripts.lint.split(/\s+/u);
    const eslint = words.findIndex((word) => word.endsWith("eslint.js"));
    expect(eslint, "the word of the lint line that starts ESLint").toBeGreaterThan(-1);

    const linted = new Set(words.slice(eslint + 1));
    const byPattern = (name: string): boolean => name.endsWith(".config.ts") && linted.has("*.config.ts");
    expect(settingsFiles.filter((name) => !linted.has(name) && !byPattern(name)), "settings files that the lint line leaves out").toEqual([]);
  });
});
