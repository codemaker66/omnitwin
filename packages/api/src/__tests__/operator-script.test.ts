import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { operatorArguments, startedWithThisFile } from "../lib/operator-script.js";

describe("operatorArguments", () => {
  it("drops the \"--\" the package runner hands on, and only that one", () => {
    expect(operatorArguments(["node", "script.ts", "--", "--apply", "--", "x"])).toEqual(["--apply", "--", "x"]);
    expect(operatorArguments(["node", "script.ts", "--apply"])).toEqual(["--apply"]);
    expect(operatorArguments(["node", "script.ts"])).toEqual([]);
  });
});

describe("startedWithThisFile", () => {
  let directory: string | undefined;
  afterEach(async () => {
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
    directory = undefined;
  });

  it("knows its own file by the path it was started with, and by the real path behind a linked folder", async () => {
    directory = await mkdtemp(join(tmpdir(), "operator-script-"));
    const real = join(directory, "real");
    await mkdir(real);
    const script = join(real, "check.ts");
    await writeFile(script, "");
    // A junction needs no privilege on Windows; elsewhere the type is ignored and this is a symlink.
    const linked = join(directory, "linked");
    await symlink(real, linked, "junction");
    const moduleUrl = pathToFileURL(script).href;

    expect(startedWithThisFile(script, moduleUrl)).toBe(true);
    // Node gives the module its real path and leaves the argument as it was typed.
    expect(startedWithThisFile(join(linked, "check.ts"), moduleUrl)).toBe(true);
  });

  it("is not fooled by another file, a missing file or no file at all", async () => {
    directory = await mkdtemp(join(tmpdir(), "operator-script-"));
    const script = join(directory, "check.ts");
    const other = join(directory, "other.ts");
    await writeFile(script, "");
    await writeFile(other, "");
    const moduleUrl = pathToFileURL(script).href;

    expect(startedWithThisFile(other, moduleUrl)).toBe(false);
    expect(startedWithThisFile(join(directory, "absent.ts"), moduleUrl)).toBe(false);
    expect(startedWithThisFile(undefined, moduleUrl)).toBe(false);
  });
});
