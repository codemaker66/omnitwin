import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { renameHeld } from "./folders.js";

/**
 * The lanes each config has run under, by config, in `lanes.json` in the work
 * folder. A session carries the lane that made it, so once `lane` is changed in
 * a config, the sessions made before would be passed by as another lane's and
 * never be booked. A name is written down before its first session is created.
 * Another config's lane is no earlier name of this one: two may run side by
 * side in one work folder, and each looks after its own sessions.
 */
const lanesSchema = z.record(z.string(), z.array(z.string().min(1)));
type Lanes = z.infer<typeof lanesSchema>;

function lanesFile(workRoot: string): string {
  return path.join(workRoot, "lanes.json");
}

/** The config's name in the file: its whole path when it was named with --config. Windows compares paths without case. */
function nameOf(configFile: string | undefined): string {
  if (configFile === undefined) return "the default config";
  return process.platform === "win32" ? configFile.toLowerCase() : configFile;
}

async function readLanes(workRoot: string): Promise<Lanes> {
  const file = lanesFile(workRoot);
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return {};
    throw error;
  }
  try {
    return lanesSchema.parse(JSON.parse(text));
  } catch {
    throw new Error(`${file} does not hold each config's list of lanes, so the sessions of an earlier lane cannot be looked for; correct it, or delete it if the lane was never renamed`);
  }
}

/** The lanes this config ran under before, `lane` left out. */
export async function earlierLanes(workRoot: string, lane: string, configFile: string | undefined): Promise<readonly string[]> {
  return ((await readLanes(workRoot))[nameOf(configFile)] ?? []).filter((name) => name !== lane);
}

/** Writes `lane` down for this config, unless it is there. Written whole beside the file and then renamed, so another launcher never reads half of it. */
export async function rememberLane(workRoot: string, lane: string, configFile: string | undefined): Promise<void> {
  const lanes = await readLanes(workRoot);
  const mine = lanes[nameOf(configFile)] ?? [];
  if (mine.includes(lane)) return;
  const file = lanesFile(workRoot);
  const written = `${file}.${randomUUID()}`;
  await mkdir(workRoot, { recursive: true });
  try {
    await writeFile(written, `${JSON.stringify({ ...lanes, [nameOf(configFile)]: [...mine, lane] }, null, 2)}\n`, "utf8");
    await renameHeld(written, file);
  } catch (error) {
    await rm(written, { force: true });
    throw error;
  }
}
