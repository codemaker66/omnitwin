import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The built API reads its workspace packages' builds only under this condition
// (Dockerfile): without it Node opens a package's TypeScript source and stops.
const FLAG = "--conditions=omnitwin-dist";
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

describe("the command that starts the built API", () => {
  it("is the image's own in the package's start script", () => {
    const { scripts } = JSON.parse(read("../../package.json")) as { scripts: Record<string, string> };
    const image = /^CMD (\[.*\])\s*$/mu.exec(read("../../../../Dockerfile"))?.[1];
    if (image === undefined) throw new Error("The Dockerfile names no command");
    expect(scripts["start"]).toBe((JSON.parse(image) as string[]).join(" "));
    expect(scripts["start"]).toContain(FLAG);
  });
});
