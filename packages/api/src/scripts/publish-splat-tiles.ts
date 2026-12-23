import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { z } from "zod";
import { operatorArguments, startedWithThisFile } from "../lib/operator-script.js";

// ---------------------------------------------------------------------------
// Publish staged Gaussian-splat tiles, or one versioned room package, to R2.
//
// Tile bytes are deliberately not in the repository (roughly a gigabyte across
// the eight Trades Hall rooms), so production reads them from R2 under the same
// path shape the dev middleware serves: splats/<venue>/<room>/<tile>.
//
// What is published stays as it is: browsers keep every object for a year. A
// file already there with the same bytes is skipped, so an interrupted run is
// simply run again; one there with other bytes is reported and left alone. It
// reads the staging root and writes objects; it never deletes, and never
// touches a capture root.
//
// A room package (--package <room>/<package>/v<number>, e.g. the Grand Hall's
// photographic floor skin) is published whole or not at all: its manifest,
// <package>.json, names every file with its SHA-256 (tools/floor-skin), only
// those go up, and nothing does while one is missing or different. A rebuilt
// package is staged and published as the next version (v2).
//
// Credentials come from packages/api/.env and are never printed.
//
//   pnpm --filter @omnitwin/api exec tsx src/scripts/publish-splat-tiles.ts \
//     --staged "D:\\claude\\splats" [--venue trades-hall] [--dry-run]
//
//   pnpm --filter @omnitwin/api exec tsx src/scripts/publish-splat-tiles.ts \
//     --staged "D:\\claude\\splats" --package grand-hall/floor-skin/v1 [--dry-run]
// ---------------------------------------------------------------------------

interface R2Config {
  readonly accountId: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly bucket: string;
  readonly publicUrl: string;
}

/** Reads R2 settings from packages/api/.env without echoing secrets. */
function readR2Config(envPath: string): R2Config | string {
  if (!existsSync(envPath)) return `No env file at ${envPath}`;
  const values = new Map<string, string>();
  for (const rawLine of readFileSync(envPath, "utf8").split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    values.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim().replace(/^"|"$/g, ""));
  }
  const required = [
    "R2_ACCOUNT_ID",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_BUCKET_NAME",
    "R2_PUBLIC_URL",
  ] as const;
  const missing = required.filter((key) => (values.get(key) ?? "").length === 0);
  if (missing.length > 0) return `Missing in ${envPath}: ${missing.join(", ")}`;
  return {
    accountId: values.get("R2_ACCOUNT_ID") ?? "",
    accessKeyId: values.get("R2_ACCESS_KEY_ID") ?? "",
    secretAccessKey: values.get("R2_SECRET_ACCESS_KEY") ?? "",
    bucket: values.get("R2_BUCKET_NAME") ?? "",
    publicUrl: (values.get("R2_PUBLIC_URL") ?? "").replace(/\/$/, ""),
  };
}

/** Splat tiles are immutable: a tile is fixed by the capture it came from. */
const CACHE_CONTROL = "public, max-age=31536000, immutable";
const CONTENT_TYPE = "application/octet-stream";
/** Tiles, plus Spark's prebuilt level-of-detail trees (`.rad` header, `.radc` chunks). */
const SERVABLE = [".sog", ".spz", ".ply", ".splat", ".ksplat", ".rad", ".radc"];
/** Where `lcc2 lod` puts a room's prebuilt trees, beside its tiles. */
const LOD_DIR = "lod";

export interface Tile {
  readonly room: string;
  /** Path relative to the room: `0_0.sog`, or `lod/0_0-lod.rad`. */
  readonly file: string;
  readonly path: string;
  readonly bytes: number;
}

function servable(file: string): boolean {
  const lower = file.toLowerCase();
  return SERVABLE.some((ext) => lower.endsWith(ext));
}

/**
 * Everything under a venue's staging root that the viewer can load: the tiles
 * in each room, and the prebuilt trees one level down in `lod/`. A tree's
 * header names its chunks relative to itself, so both go up under the same
 * `lod/` prefix and resolve on the bucket exactly as they do on disk.
 */
export function collectTiles(stagedRoot: string, venue: string): Tile[] {
  const venueRoot = join(stagedRoot, venue);
  if (!existsSync(venueRoot)) return [];
  const tiles: Tile[] = [];
  for (const room of readdirSync(venueRoot)) {
    const roomDir = join(venueRoot, room);
    if (!statSync(roomDir).isDirectory()) continue;
    for (const file of readdirSync(roomDir)) {
      const path = join(roomDir, file);
      if (file === LOD_DIR && statSync(path).isDirectory()) {
        for (const tree of readdirSync(path)) {
          if (!servable(tree)) continue;
          const treePath = join(path, tree);
          tiles.push({ room, file: `${LOD_DIR}/${tree}`, path: treePath, bytes: statSync(treePath).size });
        }
        continue;
      }
      if (!servable(file)) continue;
      tiles.push({ room, file, path, bytes: statSync(path).size });
    }
  }
  return tiles.sort((a, b) => a.room.localeCompare(b.room) || a.file.localeCompare(b.file));
}

/** One staged file and where it goes. */
export interface StagedFile {
  readonly key: string;
  readonly path: string;
  readonly bytes: number;
  readonly contentType: string;
  /** The checksum its package's manifest gives it; null for a tile, which has none written down. */
  readonly expectedSha256: string | null;
  /** The manifest: held back while any file before it has not gone up, so a reader never finds one whose files are absent. */
  readonly last: boolean;
}

/** Package files keep their real content type; splat tiles never need one. */
const PACKAGE_CONTENT_TYPES: Record<string, string> = {
  ".json": "application/json",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ktx2": "image/ktx2",
};

export function packageContentType(name: string): string {
  const dot = name.lastIndexOf(".");
  const ext = dot === -1 ? "" : name.slice(dot).toLowerCase();
  return PACKAGE_CONTENT_TYPES[ext] ?? CONTENT_TYPE;
}

const PATH_SEGMENT = /^[a-z0-9][a-z0-9-]*$/u;
const PACKAGE_VERSION = /^v[0-9]+$/u;

const PackageManifestSchema = z.object({
  // Names beside the manifest only: no folder, no hidden file, never the manifest itself.
  files: z.record(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/u), z.string().regex(/^[0-9a-f]{64}$/u)),
}).loose();

export interface StagedPackage {
  readonly files: readonly StagedFile[];
  /** What else stands in the folder: said, never published. */
  readonly leftOut: readonly string[];
}

const sha256Of = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** A file of its own: a link could lead anywhere on this computer. */
function isPlainFile(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;
}

/**
 * One staged room package (T-639), checked against its own manifest: every file
 * the manifest names must be there with the bytes it names. Null when nothing is
 * staged at that path; throws, naming every file at fault, when it is not whole.
 */
export function collectPackage(stagedRoot: string, venue: string, packagePath: string): StagedPackage | null {
  const [room, name, version, ...more] = packagePath.split("/");
  if (room === undefined || name === undefined || version === undefined || more.length > 0
    || !PATH_SEGMENT.test(room) || !PATH_SEGMENT.test(name) || !PACKAGE_VERSION.test(version)) {
    throw new Error(`Invalid package path "${packagePath}": expected <room>/<package>/v<number>`);
  }
  const dir = join(stagedRoot, venue, room, name, version);
  if (!existsSync(dir)) return null;

  const manifestName = `${name}.json`;
  const manifestPath = join(dir, manifestName);
  if (!isPlainFile(manifestPath)) throw new Error(`${dir} has no ${manifestName}, which names the package's files.`);
  const manifestBytes = readFileSync(manifestPath);
  let manifest: z.infer<typeof PackageManifestSchema>;
  try {
    manifest = PackageManifestSchema.parse(JSON.parse(manifestBytes.toString("utf8")));
  } catch {
    throw new Error(`${manifestPath} does not list the package's files with their SHA-256 checksums.`);
  }
  const listed = Object.entries(manifest.files).sort(([a], [b]) => a.localeCompare(b));
  if (listed.length === 0) throw new Error(`${manifestPath} lists no files.`);

  const problems: string[] = [];
  const staged = (file: string, path: string, bytes: Uint8Array, last: boolean): StagedFile => ({
    key: `splats/${venue}/${packagePath}/${file}`,
    path,
    bytes: bytes.byteLength,
    contentType: packageContentType(file),
    expectedSha256: sha256Of(bytes),
    last,
  });
  const files = listed.flatMap(([file, sha256]) => {
    const path = join(dir, file);
    if (file === manifestName) {
      problems.push(`${file}: a manifest cannot list itself`);
      return [];
    }
    if (!isPlainFile(path)) {
      problems.push(`${file}: listed in ${manifestName} but not staged as a file of its own`);
      return [];
    }
    const bytes = readFileSync(path);
    if (sha256Of(bytes) !== sha256) {
      problems.push(`${file}: not the bytes ${manifestName} lists`);
      return [];
    }
    return [staged(file, path, bytes, false)];
  });
  if (problems.length > 0) throw new Error(`The package in ${dir} is not whole, so nothing was published.\n  ${problems.join("\n  ")}`);

  const published = new Set([manifestName, ...listed.map(([file]) => file)]);
  return {
    files: [...files, staged(manifestName, manifestPath, manifestBytes, true)],
    leftOut: readdirSync(dir).filter((entry) => !published.has(entry)).sort(),
  };
}

export type UploadAction = "put" | "skip" | "conflict";

/**
 * What is published is never written over: the same bytes are skipped, and
 * different bytes, or bytes nobody can check, are a conflict.
 */
export function uploadAction(localSha256: string, remote: { readonly sha256: string | undefined } | null): UploadAction {
  if (remote === null) return "put";
  return remote.sha256 === localSha256 ? "skip" : "conflict";
}

function statusOf(error: unknown): number | undefined {
  return error instanceof Error && "$metadata" in error
    ? (error.$metadata as { readonly httpStatusCode?: number } | undefined)?.httpStatusCode
    : undefined;
}

export type ObjectClient = Pick<S3Client, "send">;

/** The published object's checksum, or null when there is none at that key. Only a 404 says so: any other failure is thrown. */
async function publishedSha256(s3: ObjectClient, bucket: string, key: string, bytes: number): Promise<{ readonly sha256: string | undefined } | null> {
  let head;
  try {
    head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  } catch (error) {
    if (statusOf(error) === 404) return null;
    throw error;
  }
  const recorded = head.Metadata?.["sha256"];
  if (recorded !== undefined) return { sha256: recorded };
  // Published before checksums were kept: another size settles it, and the same size is read back and compared.
  if (head.ContentLength !== bytes) return { sha256: undefined };
  const body = await (await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }))).Body?.transformToByteArray();
  return { sha256: body === undefined ? undefined : sha256Of(body) };
}

/** Publishes one file: true when it went up, false when the same bytes were there already. Throws when it could not. */
async function publishFile(s3: ObjectClient, bucket: string, file: StagedFile): Promise<boolean> {
  // One reading of the file gives what is sent and both checksums, so they cannot disagree.
  const body = readFileSync(file.path);
  const sha256 = sha256Of(body);
  if (file.expectedSha256 !== null && sha256 !== file.expectedSha256) throw new Error("changed on this computer while the package was being published");
  const conflict = "already published with other bytes, which browsers keep for a year; publish the new ones under a new name or version";
  const action = uploadAction(sha256, await publishedSha256(s3, bucket, file.key, body.byteLength));
  if (action === "conflict") throw new Error(conflict);
  if (action === "skip") return false;
  try {
    await s3.send(new PutObjectCommand({
      Bucket: bucket,
      Key: file.key,
      Body: body,
      ContentType: file.contentType,
      CacheControl: CACHE_CONTROL,
      ChecksumSHA256: createHash("sha256").update(body).digest("base64"),
      Metadata: { sha256 },
      // Only where nothing stands yet: somebody else may be publishing the same thing.
      IfNoneMatch: "*",
    }));
    return true;
  } catch (error) {
    if (statusOf(error) !== 412) throw error;
    if (uploadAction(sha256, await publishedSha256(s3, bucket, file.key, body.byteLength)) !== "skip") throw new Error(conflict, { cause: error });
    return false;
  }
}

const megabytes = (bytes: number, digits: number): string => `${(bytes / 1024 / 1024).toFixed(digits)} MB`;

/** Publishes the files in order and says what became of each; the exit code. */
export async function publishFiles(s3: ObjectClient, bucket: string, files: readonly StagedFile[], say: (words: string) => void): Promise<number> {
  let uploaded = 0;
  let skipped = 0;
  let uploadedBytes = 0;
  const failures: string[] = [];
  for (const [index, file] of files.entries()) {
    if (file.last && failures.length > 0) {
      failures.push(`${file.key}: held back, because ${String(failures.length)} of its files did not go up`);
      continue;
    }
    try {
      if (!await publishFile(s3, bucket, file)) {
        skipped += 1;
        continue;
      }
      uploaded += 1;
      uploadedBytes += file.bytes;
      say(`[${String(index + 1).padStart(3)}/${String(files.length)}] ${file.key} (${megabytes(file.bytes, 1)})`);
    } catch (error) {
      failures.push(`${file.key}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  say(`\nuploaded ${String(uploaded)} (${megabytes(uploadedBytes, 0)}), skipped ${String(skipped)} already there, failed ${String(failures.length)}`);
  for (const failure of failures) say(`  FAILED ${failure}`);
  return failures.length === 0 ? 0 : 1;
}

export interface PublishRequest {
  readonly stagedRoot: string;
  readonly venue: string;
  readonly packagePath: string | null;
  readonly dryRun: boolean;
}

/** The command's options. An option it does not know, or one without its value, is refused: a lost --package would publish every tile. */
export function parsePublishArguments(argv: readonly string[]): PublishRequest {
  const { values } = parseArgs({
    args: [...argv],
    options: { staged: { type: "string" }, venue: { type: "string" }, package: { type: "string" }, "dry-run": { type: "boolean" } },
  });
  const stagedRoot = values.staged?.trim() ?? "";
  if (stagedRoot === "") throw new Error("Provide --staged <staging root>.");
  const venue = values.venue ?? "trades-hall";
  if (!PATH_SEGMENT.test(venue)) throw new Error(`"${venue}" is not a venue's folder name.`);
  if (values.package?.trim() === "") throw new Error("--package needs <room>/<package>/v<number>.");
  return { stagedRoot, venue, packagePath: values.package ?? null, dryRun: values["dry-run"] === true };
}

/** What the request publishes, in order; throws in plain words when there is nothing to publish or a package is not whole. */
function filesOf(request: PublishRequest, say: (words: string) => void): readonly StagedFile[] {
  const { stagedRoot, venue, packagePath } = request;
  if (packagePath !== null) {
    const staged = collectPackage(stagedRoot, venue, packagePath);
    if (staged === null) throw new Error(`No package under ${join(stagedRoot, venue, packagePath)}.`);
    if (staged.leftOut.length > 0) say(`Not in the manifest, so not published: ${staged.leftOut.join(", ")}`);
    return staged.files;
  }
  const tiles = collectTiles(stagedRoot, venue);
  if (tiles.length === 0) throw new Error(`No tiles found under ${join(stagedRoot, venue)}.`);
  return tiles.map((tile) => ({
    key: `splats/${venue}/${tile.room}/${tile.file}`,
    path: tile.path,
    bytes: tile.bytes,
    contentType: CONTENT_TYPE,
    expectedSha256: null,
    last: false,
  }));
}

const SHOWN_IN_A_DRY_RUN = 20;

async function main(argv: readonly string[]): Promise<number> {
  const say = (words: string): void => { process.stdout.write(`${words}\n`); };
  const request = parsePublishArguments(argv);
  const files = filesOf(request, say);
  const config = readR2Config(join(process.cwd(), ".env"));
  if (typeof config === "string") throw new Error(config);
  say(`${String(files.length)} files, ${megabytes(files.reduce((sum, file) => sum + file.bytes, 0), 0)} -> bucket ${config.bucket}`);
  say(`Public base: ${config.publicUrl}\n`);
  if (request.dryRun) {
    for (const file of files.slice(0, SHOWN_IN_A_DRY_RUN)) say(`  would publish ${file.key} (${file.contentType})`);
    if (files.length > SHOWN_IN_A_DRY_RUN) say(`  ... and ${String(files.length - SHOWN_IN_A_DRY_RUN)} more`);
    say("\nDry run: nothing was published.");
    return 0;
  }
  const s3 = new S3Client({
    region: "auto",
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  return publishFiles(s3, config.bucket, files, say);
}

if (startedWithThisFile(process.argv[1], import.meta.url)) {
  main(operatorArguments(process.argv)).then((code) => { process.exitCode = code; }, (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : "The files could not be published"}\n`);
    process.exitCode = 1;
  });
}
