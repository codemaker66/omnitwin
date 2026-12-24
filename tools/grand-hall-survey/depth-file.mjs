// A station's depth map on disk, for render-depth.mjs and ../surveyed-rooms/render-depth-room.mjs:
// six faces of size x size 32-bit floats (page/index.html, renderCubeDistance), so exactly
// 24 * size * size bytes. A run that was stopped while it wrote a map used to leave a short file
// under the map's own name, which every later run then skipped.
import { renameSync, statSync, writeFileSync } from "node:fs";

const wholeBytes = (size) => 24 * size * size;

/** True only when the file is there and has exactly a whole map's bytes. */
export function depthFileIsWhole(file, size) {
  return statSync(file, { throwIfNoEntry: false })?.size === wholeBytes(size);
}

/**
 * Writes a whole map beside its name and then gives it the name; a map of any other length is an error.
 * Never writes into a file that is there: with --reuse-depth it can be a hard link to another work
 * folder's map, which a rename leaves as it is.
 */
export function writeDepthFile(file, bytes, size) {
  if (bytes.length !== wholeBytes(size)) {
    throw new Error(`${file}: the rendered map has ${String(bytes.length)} bytes, a whole one has ${String(wholeBytes(size))}`);
  }
  writeFileSync(`${file}.part`, bytes);
  renameSync(`${file}.part`, file);
}
