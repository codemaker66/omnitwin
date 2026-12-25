import { createHash } from "node:crypto";
import { isAbsolute, relative } from "node:path";
import type { Plugin, Rollup } from "vite";

// ---------------------------------------------------------------------------
// Keeps a script's mark the same for as long as the script is the same.
//
// The error reporter marks each script with a number made from its code, so
// that a report finds its source map; and a script's file name is made from its
// contents, the mark included. At that moment the names of the other scripts
// are not known yet: stand-ins that Rollup counts up ("!~{00a}~") are in their
// places. One script more moves the count, so a release that added one page
// gave every script that names another a new mark and with it a new name, and a
// returning visitor downloaded them all again though none had changed (T-1058).
//
// So the mark is made again here, with each stand-in read as what the script
// behind it holds: its modules. No two scripts hold the same module, so two
// that differ in nothing but the file they open, or in where they lie, never
// share a mark; a report would then be read by another script's source map,
// which is worse than a download too many. The new mark is as long as the old
// one, so nothing in the script moves and its own source map still fits.
//
// Vite has a stand-in of its own: a style that a script opens by its address
// ("./print.css?url") is first written as the path on the machine that builds,
// and gets its real name late. The mark is made after that, or a build in
// another folder would rename the script.
// ---------------------------------------------------------------------------

/** Rollup's own form for a file name that is not known yet. */
const STAND_IN = /!~\{[\w$]+\}~/gu;
const MARK = /sentry-dbid-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/u;
/**
 * pnpm's folder for a package: its name and version, then what it was installed
 * beside and the digest of our patch. These change when another package does.
 */
const INSTALLED_BESIDE = /(\/\.pnpm\/[^/]*?@\d[^/_]*)_[^/]*/u;

/** The scripts of a build by their file names, stand-ins included, as Rollup gives them. */
export type Scripts = Readonly<Record<string, Pick<Rollup.RenderedChunk, "facadeModuleId" | "moduleIds">>>;

function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** A module by its path from the app's folder, so that a build in another folder gives the same names. */
function fromTheApp(id: string, root: string): string {
  const path = id.replace("\0", "");
  return (isAbsolute(path) ? relative(root, path) : path).replaceAll("\\", "/").replace(INSTALLED_BESIDE, "$1");
}

/** For each stand-in, what the script behind it holds. */
export function whatEachHolds(scripts: Scripts, root: string): ReadonlyMap<string, string> {
  return new Map(Object.entries(scripts).flatMap(([fileName, { facadeModuleId, moduleIds }]) => {
    const held = digest([facadeModuleId ?? "", ...moduleIds].map((id) => fromTheApp(id, root)).join("\n"));
    return (fileName.match(STAND_IN) ?? []).map((standIn): [string, string] => [standIn, held]);
  }));
}

/** A mark in the reporter's own form, made from a script's name and code. */
export function steadyMark(fileName: string, code: string, holds: ReadonlyMap<string, string>): string {
  // A stand-in that nothing is known of stays, count and all: rather a new name than a shared mark.
  const hex = digest(`${fileName}\n${code}`.replace(STAND_IN, (standIn) => holds.get(standIn) ?? standIn));
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Stands behind the reporter's plugin, which marks each script first, and behind the step of Vite's that names the styles. */
export function steadyMarksPlugin(): Plugin {
  let root = "";
  const known = new WeakMap<Scripts, ReadonlyMap<string, string>>();
  return {
    name: "venviewer-steady-marks",
    enforce: "post",
    configResolved(config) { root = config.root; },
    renderChunk(code, { fileName }, _options, { chunks }) {
      const mark = MARK.exec(code)?.[1];
      if (mark === undefined) return null;
      const holds = known.get(chunks) ?? whatEachHolds(chunks, root);
      known.set(chunks, holds);
      // `map: null` keeps the source map as it is: no character has moved.
      return { code: code.replaceAll(mark, steadyMark(fileName, code.replaceAll(mark, ""), holds)), map: null };
    },
  };
}
