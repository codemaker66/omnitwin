import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// `measure` is the dry run people decide by, and `stage` is the run that
// builds the room. Both are run here as real commands on a capture made up in a
// temporary folder: the reception room's names, published size (13.4 x 11.2 x
// 3.2 m) and floor offset (0.51 m), from `capture-sources.ts`.

const PACKAGE_DIR = fileURLToPath(new URL("../../", import.meta.url));

// The miniature of `lcc2-manifest.test.ts`.
const MINI_MANIFEST = {
  version: "0.0.3",
  name: "XGrids Lcc2 Splats",
  description: "XGrids all rights reserved, GT 0.1.0.6",
  epsg: 0,
  guid: "3494d5d406293b1acf42379db4e7cdd1",
  source: "lcc",
  dataType: "PortalCam",
  offset: [0, 0, 0],
  shift: [0, 0, 0],
  scale: [1, 1, 1],
  fileType: "quality",
  totalSplats: 3933570,
  lodSplats: [2105298, 1045287, 522118, 260867],
  totalLevels: 4,
  virtualLoD: null,
  splatType: ".sog",
  env: {
    type: "splats",
    splatsCount: 3626,
    boundingBox: { min: [-298.5, -247.7, -263.9], max: [230.3, 558.7, 277.9] },
  },
  splatExtraAttributes: null,
  root: {
    id: "0",
    boundingBox: { min: [-12.47, -17.86, -5.02], max: [10.54, 17.89, 4.09] },
    childNum: 1,
    child: {
      "0": {
        id: "0_0",
        boundingBox: { min: [-6.96, -5.6, -3.98], max: [-1.87, -1.86, 1.72] },
        childNum: 0,
        child: {},
      },
    },
    data: { env: { name: 8 } },
    splatFiles: [
      "data/3dgs/0_0.sog",
      "data/3dgs/0_7_0_0.sog",
      "data/3dgs/0_7_0_0_1.sog",
      "data/3dgs/env.sog",
    ],
    meshFiles: ["data/mesh/0_0_0.ply"],
    bvhFiles: [],
  },
  renderingHints: {
    renderMethod: "splat",
    renderMethodVariant: "default",
    sortingMethod: "gpu",
    cameraModel: "pinhole",
    colorSpace: "srgb",
  },
};

/** A regular grid of 28 x 24 x 22 points over a room of 13.4 x 11.2 m. */
function roomObj(heightM: number): string {
  const [nx, ny, nz] = [28, 24, 22];
  const at = (index: number, count: number, lengthM: number): string =>
    ((index / (count - 1)) * lengthM).toFixed(4);
  const lines: string[] = [];
  for (let x = 0; x < nx; x += 1) {
    for (let y = 0; y < ny; y += 1) {
      for (let z = 0; z < nz; z += 1) {
        lines.push(`v ${at(x, nx, 13.4)} ${at(y, ny, 11.2)} ${at(z, nz, heightM)}`);
      }
    }
  }
  return `${lines.join("\n")}\n`;
}

async function runCli(args: readonly string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const cli = fileURLToPath(new URL("../cli.ts", import.meta.url));
  const child = spawn(process.execPath, ["--import", "tsx", cli, ...args], {
    cwd: PACKAGE_DIR,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  return { code, stdout, stderr };
}

/** The reception room's row of the printed table, by column. */
function receptionRow(stdout: string): { widthM: string; depthM: string; heightM: string; confidence: string; verdict: string } {
  const row = stdout.split("\n").find((line) => line.startsWith("reception-room"));
  if (row === undefined) throw new Error(`no row for the reception room in:\n${stdout}`);
  const [, , , widthM = "", depthM = "", heightM = "", , confidence = "", verdict = ""] = row.trim().split(/\s+/);
  return { widthM, depthM, heightM, confidence, verdict };
}

describe("lcc2 measure", () => {
  let scans = "";
  let captureDir = "";

  beforeEach(async () => {
    scans = await mkdtemp(join(tmpdir(), "lcc2-measure-"));
    captureDir = join(scans, "scan_output_1_reception");
    await mkdir(join(captureDir, "lcc2-result"), { recursive: true });
    await mkdir(join(captureDir, "mesh-files"));
    await writeFile(join(captureDir, "lcc2-result", "Reception_Room.lcc2"), JSON.stringify(MINI_MANIFEST));
  });
  afterEach(async () => {
    await rm(scans, { recursive: true, force: true });
  });

  it("measures the height that the real run writes", async () => {
    await writeFile(join(captureDir, "mesh-files", "Reception_Room.obj"), roomObj(4.2));

    const measured = await runCli(["measure", "--scans", scans, "--room", "reception-room"]);
    expect(measured.stderr).toBe("");
    expect(receptionRow(measured.stdout)).toEqual({
      widthM: "13.40",
      depthM: "11.20",
      heightM: "3.69",
      confidence: "confident",
      verdict: "agrees",
    });
    expect(measured.stdout).toContain("mesh z 0.00, gaussian slab +0.51 m, used z 0.51");
    expect(measured.code).toBe(0);

    await mkdir(join(captureDir, "lcc2-result", "data", "3dgs"), { recursive: true });
    for (const file of MINI_MANIFEST.root.splatFiles) {
      await writeFile(join(captureDir, "lcc2-result", file), `made up ${file}`);
    }
    const rooms = join(scans, "rooms.ts");
    const staged = await runCli([
      "stage",
      "--scans", scans,
      "--room", "reception-room",
      "--out", join(scans, "staged"),
      "--manifest", rooms,
    ]);
    expect(staged.stderr).toBe("");
    expect(staged.code).toBe(0);
    const written = await readFile(rooms, "utf8");
    const extent = /"extentM": \[\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\s*\]/u.exec(written);
    // Scene order: width, height, depth.
    expect(extent?.slice(1).map((metres) => Number(metres).toFixed(2))).toEqual(["13.40", "3.69", "11.20"]);
    expect(written).toContain('"alignmentConfidence": "confident"');
  });

  it("still refuses a room that is too high", async () => {
    await writeFile(join(captureDir, "mesh-files", "Reception_Room.obj"), roomObj(4.8));

    const measured = await runCli(["measure", "--scans", scans, "--room", "reception-room"]);
    expect(receptionRow(measured.stdout)).toMatchObject({
      heightM: "4.29",
      confidence: "review",
      verdict: "disagrees",
    });
    expect(measured.code).toBe(1);
  });
});
