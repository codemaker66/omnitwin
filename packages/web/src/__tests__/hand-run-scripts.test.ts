import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The scripts in packages/web/scripts are run by hand, most of them with a browser and a graphics
// card that no test has. What they decide without either stands in small files beside them, with
// Node tests of their own; they run from here, so the site's ordinary test run holds them.
const SCRIPTS = join(import.meta.dirname, "../../scripts");

/** A drive's letter and a path on it: a place on one computer. An address (http://) has two slashes and passes. */
const NAMES_A_DRIVE = /\b[A-Za-z]:(?:\/(?!\/)|\\)/u;

/** Every script and every module beside them, subfolders included, but not their tests. */
function scriptFiles(): string[] {
  return readdirSync(SCRIPTS, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(?:mjs|ts)$/u.test(file) && !file.endsWith(".test.mjs"))
    .sort();
}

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
    ["the names of a room's pictures", "room-capture-name.test.mjs"],
    ["the fonts are replaced only when every new one is there", "self-host-google-fonts.test.mjs"],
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
    // A run that broke off has no checks to fail: the function has to be told.
    expect(source).toMatch(/catch \(error\) \{[^}]*hardFault = true;/u);
    expect(source).toMatch(/gpuErrors\.length > 0\) \{[^}]*hardFault = true;/u);
    expect(source).toMatch(/^\s*hardFault, gestures:/mu);
  });

  it("ends with an error where the check found one, or could not take a step", () => {
    const visual = code("visual-check.mjs");
    expect(visual).toMatch(/report\.ok = report\.errors\.length === 0 && !report\.steps\.some\(\(step\) => step\.startsWith\("SKIP "\)\);/u);
    // A run that broke off never came to `ok`, and ends the same way.
    expect(visual).toMatch(/if \(!report\.ok\) process\.exitCode = 1;\s*$/u);
    const arrival = code("arrival-budget.mjs");
    expect(arrival).toMatch(/load\.longestGapMs > GAP_MS/u);
    // No gap is found in a load that drew nothing, and none is the fault of a page that threw.
    expect(arrival).toMatch(/load\.firstDrawMs === null \|\| load\.presentedFrames === 0/u);
    expect(arrival).toMatch(/\.\.\.result\.errors\.map/u);
    expect(arrival).toMatch(/if \(faults\.length > 0\) process\.exitCode = 1;\s*$/u);
  });

  it("presses nothing in the guests, lighting and rigging panels that they no longer have", () => {
    const panels = ["GuestsLensPanel.tsx", "LightingLensPanel.tsx", "RiggingLensPanel.tsx"].map((file) => readFileSync(join(SCRIPTS, "..", "src", "components", "editor", "cockpit", file), "utf8")).join("\n");
    const marks = [...code("visual-check.mjs").matchAll(/getByTestId\("((?:guests|gdtf|rig|lighting)-[^"]+)"\)/gu)].flatMap(([, mark]) => mark === undefined ? [] : [mark]);
    expect(marks.length).toBeGreaterThan(8);
    // One button for each way to seat people: its name is put together there.
    expect(panels).toContain("data-testid={`guests-build-${");
    expect(marks.filter((mark) => mark !== "guests-build-theatre" && !panels.includes(`"${mark}"`))).toEqual([]);
  });

  it("names every picture of a room with the tested function", () => {
    const source = code("surveyed-room-lab.mjs");
    expect(source).toContain("join(OUT, roomCaptureName(PROFILE, pose))");
    // "walls" asks for each by its number: as a text it would take a typed wall's name.
    expect(source).toContain("summary.status.walls.map((_, index) => index)");
  });

  it("names no drive, so each one reads and writes where anybody can", () => {
    const files = scriptFiles();
    expect(files).toEqual(expect.arrayContaining(["arrival-budget.mjs", "generate-generated-furniture-part-manifests.ts", join("convener-voice", "generate.mjs")]));
    const named = files.flatMap((file) => readFileSync(join(SCRIPTS, file), "utf8").split("\n")
      .flatMap((line, index) => (NAMES_A_DRIVE.test(line) ? [`${file}:${String(index + 1)}: ${line.trim()}`] : [])));
    expect(named).toEqual([]);
  });

  // Each in two parts: CI refuses an added line that names a drive's folder (public-lines.mjs), an example too.
  it.each([["D:", "/x"], ["C:", "\\x"], ["file:///C:", "/x"]])("knows %s%s for a place on one computer", (drive, path) => {
    expect(`${drive}${path}`).toMatch(NAMES_A_DRIVE);
  });

  it.each(["http://127.0.0.1:5213", "https://example.test/a"])("lets the address %s pass", (text) => {
    expect(text).not.toMatch(NAMES_A_DRIVE);
  });
});
