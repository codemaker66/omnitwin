import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateEnv } from "../env.js";

// ---------------------------------------------------------------------------
// The two templates people copy the API's settings from. The production one
// once held a live payment key, with which the API refuses to start, and a
// signing secret that nothing reads.
// ---------------------------------------------------------------------------

const SOURCE = fileURLToPath(new URL("..", import.meta.url));
const template = (name: string): string => readFileSync(join(SOURCE, "..", name), "utf8");

/** Every line that sets something: `NAME=value`, commented out or not. */
function settings(text: string): readonly { readonly name: string; readonly value: string; readonly optional: boolean }[] {
  return [...text.matchAll(/^(# )?([A-Z][A-Z0-9_]+)=(.*)$/gm)]
    .map((line) => ({ name: line[2] ?? "", value: (line[3] ?? "").trim(), optional: line[1] !== undefined }));
}

/** The source the running API is made of, without its tests. */
const source = readdirSync(SOURCE, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".ts") && !file.includes("__tests__"))
  .map((file) => readFileSync(join(SOURCE, file), "utf8"))
  .join("\n");

describe("the settings templates", () => {
  it.each([".env.example", ".env.production.example"])("name only settings that the API reads: %s", (name) => {
    const named = settings(template(name));
    expect(named.length).toBeGreaterThan(20);
    expect(named.filter((setting) => !new RegExp(`\\b${setting.name}\\b`, "u").test(source)).map((setting) => setting.name)).toEqual([]);
  });

  it("start the API in production once the blanks are filled in", () => {
    const filled = Object.fromEntries(settings(template(".env.production.example"))
      .filter((setting) => !setting.optional)
      .map(({ name, value }) => [name, value === "" ? `${name.toLowerCase()}-value` : value.replace(/<[^>]+>/gu, "0123456789abcdef")]));
    // The test runner's own mark is refused in production, so it is taken away for this call.
    const mark = process.env["VITEST"];
    delete process.env["VITEST"];
    try {
      expect(validateEnv(filled).NODE_ENV).toBe("production");
    } finally {
      if (mark !== undefined) process.env["VITEST"] = mark;
    }
  });
});
