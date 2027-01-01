import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import type { RoomBundle } from "./room-bundle.js";

// ---------------------------------------------------------------------------
// Staging.
//
// Tiles are large (roughly 1 GB across the eight Trades Hall rooms), so they
// are staged OUTSIDE the repository and served from there in development;
// production serves the same names from R2. What the repository keeps is the
// generated manifest — a few kilobytes of JSON naming the tiles, their bytes
// and their digests.
//
// Staging never writes to, renames inside, or deletes from a capture root. It
// only ever reads the source and writes to the staging root.
// ---------------------------------------------------------------------------

/** A staged file named relative to the room's staged directory. */
const StagedFileSchema = z.strictObject({ file: z.string().min(1), bytes: z.number(), sha256: z.string() });

/**
 * Historical Spark level-of-detail provenance: the header (`file`) and its
 * chunks, all under `lod/`. `splats` counts leaves and interior nodes together.
 * Native rendering uses the canonical capture tile, not this legacy tree.
 */
const StagedLodTreeSchema = StagedFileSchema.extend({
  splats: z.number(),
  chunks: z.array(StagedFileSchema.readonly()).readonly(),
});

const StagedTileSchema = StagedFileSchema.extend({
  lodLevel: z.number().nullable(),
  isEnvironment: z.boolean(),
  /** Historical tree metadata retained when rewriting an existing descriptor. */
  lod: StagedLodTreeSchema.readonly().optional(),
});
export type StagedTile = Readonly<z.infer<typeof StagedTileSchema>>;

export interface StageResult {
  readonly roomSlug: string;
  readonly stagedDir: string;
  readonly tiles: readonly StagedTile[];
  readonly totalBytes: number;
  readonly failures: readonly string[];
}

function sha256Of(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/**
 * Copies a room's tiles into `<stagingRoot>/<venueSlug>/<roomSlug>/` and
 * returns a byte-and-digest receipt for each. A tile that cannot be read is
 * recorded as a failure rather than aborting the room, so one bad file does
 * not hide the state of the rest.
 */
export function stageRoomTiles(
  bundle: RoomBundle,
  captureRoot: string,
  stagingRoot: string,
  venueSlug: string,
): StageResult {
  const stagedDir = join(stagingRoot, venueSlug, bundle.roomSlug);
  mkdirSync(stagedDir, { recursive: true });

  const tiles: StagedTile[] = [];
  const failures: string[] = [];
  let totalBytes = 0;

  for (const tile of bundle.tiles) {
    const source = join(captureRoot, "lcc2-result", tile.sourcePath);
    const destination = join(stagedDir, tile.file);
    try {
      const sourceBytes = statSync(source).size;
      // Skip a byte-identical tile that is already staged: re-staging a gigabyte
      // to rediscover the same digests is waste, not diligence.
      let alreadyStaged = false;
      try {
        alreadyStaged = statSync(destination).size === sourceBytes;
      } catch {
        alreadyStaged = false;
      }
      if (!alreadyStaged) copyFileSync(source, destination);

      const bytes = statSync(destination).size;
      if (bytes !== sourceBytes) {
        failures.push(`${tile.file}: staged ${String(bytes)} bytes but source is ${String(sourceBytes)}`);
        continue;
      }
      tiles.push({
        file: tile.file,
        bytes,
        sha256: sha256Of(destination),
        lodLevel: tile.lodLevel,
        isEnvironment: tile.isEnvironment,
      });
      totalBytes += bytes;
    } catch (error) {
      failures.push(`${tile.file}: ${String(error)}`);
    }
  }

  return { roomSlug: bundle.roomSlug, stagedDir, tiles, totalBytes, failures };
}

const PointSchema = z.tuple([z.number(), z.number(), z.number()]).readonly();

/** One room of the generated list. Strict: a list that holds more than this tool knows is not rewritten without it. */
const RoomManifestEntrySchema = z.strictObject({
  roomSlug: z.string().min(1),
  captureDir: z.string(),
  splatType: z.string(),
  totalSplats: z.number(),
  totalLevels: z.number(),
  splatsByLevel: z.array(z.number()).readonly(),
  finestLevel: z.number(),
  finestLevelSplats: z.number(),
  tiles: z.array(StagedTileSchema.readonly()).readonly(),
  totalBytes: z.number(),
  transform: z.strictObject({ position: PointSchema, rotation: PointSchema, scale: z.literal(1) }).readonly(),
  /** Scene-space width, height, depth in metres. */
  extentM: PointSchema,
  /** Where the viewer starts: a pose the scanner actually occupied. */
  spawn: z.strictObject({ position: PointSchema, yaw: z.number() }).readonly().nullable(),
  /** The box the viewer may move within, in scene metres. */
  bounds: z.strictObject({ min: PointSchema, max: PointSchema }).readonly().nullable(),
  /** How high the scanner was carried above the floor, in metres. */
  eyeHeightM: z.number().nullable(),
  alignmentConfidence: z.enum(["confident", "review"]),
  alignmentNote: z.string(),
});
export type RoomManifestEntry = Readonly<z.infer<typeof RoomManifestEntrySchema>>;

const LIST_OPENS = "export const GENERATED_ROOM_SPLAT_BUNDLES: readonly GeneratedRoomSplatBundle[] =";
const LIST_ENDS = " as const;";

/**
 * The rooms that a generated module lists, in its order; none where there is no module yet. Throws where one stands
 * whose rooms cannot be read whole: whoever rewrites it then would drop them.
 */
export function readRoomManifest(path: string): readonly RoomManifestEntry[] {
  if (!existsSync(path)) return [];
  const text = readFileSync(path, "utf8");
  const opens = text.indexOf(LIST_OPENS);
  const ends = text.lastIndexOf(LIST_ENDS);
  if (opens === -1 || ends < opens) throw new Error("it holds no list of rooms");
  return z.array(RoomManifestEntrySchema).parse(JSON.parse(text.slice(opens + LIST_OPENS.length, ends)));
}

/** A tile of the same bytes keeps the history that the list had of it. */
function withItsHistory(room: RoomManifestEntry, before: RoomManifestEntry): RoomManifestEntry {
  const tiles = room.tiles.map((tile) => {
    const was = before.tiles.find((other) => other.file === tile.file && other.sha256 === tile.sha256);
    return was?.lod === undefined ? tile : { ...tile, lod: was.lod };
  });
  return { ...room, tiles };
}

/** The list as it stands after a run: a staged room in its old place, a new one at the end, every other room as it was. */
export function withRoomsStaged(listed: readonly RoomManifestEntry[], staged: readonly RoomManifestEntry[]): readonly RoomManifestEntry[] {
  return [
    ...listed.map((before) => {
      const room = staged.find((other) => other.roomSlug === before.roomSlug);
      return room === undefined ? before : withItsHistory(room, before);
    }),
    ...staged.filter((room) => !listed.some((before) => before.roomSlug === room.roomSlug)),
  ];
}

/**
 * Writes the generated manifest as a TypeScript module.
 *
 * TypeScript rather than JSON so the web package gets compile-time types
 * without `resolveJsonModule`, matching how `data/room-geometries.ts` is
 * already consumed. Stable key order keeps regeneration diffs readable.
 */
export function writeRoomManifest(outPath: string, entries: readonly RoomManifestEntry[]): void {
  const header = [
    "// GENERATED FILE - DO NOT EDIT BY HAND.",
    "//",
    "// Produced by @omnitwin/xgrids-lcc2:",
    "//   pnpm --filter @omnitwin/xgrids-lcc2 lcc2 -- stage",
    '//     --scans "<capture root>" --grand-hall "<grand hall root>"',
    '//     --out "<staging root>" --manifest "<this file>"',
    "//",
    "// Tile bytes are NOT in the repository: roughly a gigabyte across these",
    "// rooms is staged outside it and served from R2 in production. What lives",
    "// here is the descriptor - tile names, sizes, digests, and the room-local",
    "// transform derived from each capture's own room mesh.",
    "",
    "/** A staged file, named relative to the room's directory. */",
    "export interface GeneratedSplatFile {",
    "  readonly file: string;",
    "  readonly bytes: number;",
    "  readonly sha256: string;",
    "}",
    "",
    "/**",
    " * Historical Spark level-of-detail provenance: the header (`file`) and",
    " * its chunks under `lod/`. Native rendering uses the canonical capture",
    " * tile. `splats` counts leaves and interior nodes together.",
    " */",
    "export interface GeneratedSplatLod extends GeneratedSplatFile {",
    "  readonly splats: number;",
    "  readonly chunks: readonly GeneratedSplatFile[];",
    "}",
    "",
    "export interface GeneratedSplatTile {",
    "  readonly file: string;",
    "  readonly bytes: number;",
    "  readonly sha256: string;",
    "  /** Octree depth: 1 is coarsest and loads first. Null for the sky shell. */",
    "  readonly lodLevel: number | null;",
    "  /** The environment sphere, which is not room geometry. */",
    "  readonly isEnvironment: boolean;",
    "  /** Historical tree metadata; not selected by the native renderer. */",
    "  readonly lod?: GeneratedSplatLod;",
    "}",
    "",
    "export interface GeneratedRoomSplatBundle {",
    "  readonly roomSlug: string;",
    "  readonly captureDir: string;",
    "  readonly splatType: string;",
    "  /** Sum over EVERY level. Not what one level draws - see splatsByLevel. */",
    "  readonly totalSplats: number;",
    "  readonly totalLevels: number;",
    "  /**",
    "   * Splats per level: `splatsByLevel[level - 1]` is tile level `level`,",
    "   * with level 1 the coarsest. Every level is the whole room at a different",
    "   * density, so drawing two levels draws the room twice; the finest level",
    "   * alone is the complete reconstruction.",
    "   */",
    "  readonly splatsByLevel: readonly number[];",
    "  /** The deepest octree level: the full-resolution reconstruction. */",
    "  readonly finestLevel: number;",
    "  /** How many splats the finest level alone draws. */",
    "  readonly finestLevelSplats: number;",
    "  /** Every staged tile, all levels. The runtime picks one level to serve. */",
    "  readonly tiles: readonly GeneratedSplatTile[];",
    "  /** Bytes across every staged tile, all levels. */",
    "  readonly totalBytes: number;",
    "  readonly transform: {",
    "    readonly position: readonly [number, number, number];",
    "    readonly rotation: readonly [number, number, number];",
    "    readonly scale: 1;",
    "  };",
    "  /** Scene-space width, height, depth in metres. */",
    "  readonly extentM: readonly [number, number, number];",
    "  /**",
    "   * Where the viewer starts, from the scanner's own walk.",
    "   *",
    "   * A pose the operator actually occupied, so it cannot be outside the room",
    "   * and is guaranteed to have captured surface in every direction. Null when",
    "   * the capture shipped no usable trajectory.",
    "   */",
    "  readonly spawn: {",
    "    readonly position: readonly [number, number, number];",
    "    readonly yaw: number;",
    "  } | null;",
    "  /**",
    "   * The box the viewer may move within, in scene metres.",
    "   *",
    "   * The region the operator walked. Outside it a capture has no data at all —",
    "   * only the backs of surfaces — so there is nothing there worth showing.",
    "   */",
    "  readonly bounds: {",
    "    readonly min: readonly [number, number, number];",
    "    readonly max: readonly [number, number, number];",
    "  } | null;",
    "  /** How high the scanner was carried above the floor, in metres. */",
    "  readonly eyeHeightM: number | null;",
    "  /**",
    "   * Whether the derived alignment can be trusted without human review.",
    "   * `review` means the capture is probably a whole-floor scan in which this",
    "   * room is only a part - see the tool's roomCropM.",
    "   */",
    "  readonly alignmentConfidence: \"confident\" | \"review\";",
    "  readonly alignmentNote: string;",
    "}",
    "",
    'export const GENERATED_VENUE_SLUG = "trades-hall";',
    "",
    LIST_OPENS,
    `  ${JSON.stringify(entries, null, 2).split("\n").join("\n  ")}${LIST_ENDS}`,
    "",
  ].join("\n");

  writeFileSync(outPath, header, "utf8");
}
