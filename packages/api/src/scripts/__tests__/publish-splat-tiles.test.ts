import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  collectPackage,
  collectTiles,
  packageContentType,
  parsePublishArguments,
  publishFiles,
  uploadAction,
  type StagedFile,
} from "../publish-splat-tiles.js";

// What reaches R2 is exactly what this walk collects. The prebuilt trees live
// under lod/ beside the tiles and are keyed relative to the room, so the
// header's own chunk names resolve next to it on the bucket as they do on disk.
describe("collectTiles", () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir !== null) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it("collects the servable tiles of every room and the prebuilt trees under lod/, keyed relative to the room", () => {
    dir = mkdtempSync(join(tmpdir(), "publish-splats-"));
    const room = join(dir, "trades-hall", "saloon");
    mkdirSync(join(room, "lod"), { recursive: true });
    writeFileSync(join(room, "0_0.sog"), Buffer.alloc(3));
    writeFileSync(join(room, "notes.txt"), "not a tile");
    writeFileSync(join(room, "lod", "0_0-lod.rad"), Buffer.alloc(4));
    writeFileSync(join(room, "lod", "0_0-lod-0.radc"), Buffer.alloc(5));
    writeFileSync(join(room, "lod", "0_0-lod.rad.unchunked"), Buffer.alloc(6));
    writeFileSync(join(room, "lod", "README.md"), "not a tile either");

    const tiles = collectTiles(dir, "trades-hall");

    expect(tiles.map((tile) => `${tile.room}/${tile.file}:${String(tile.bytes)}`).sort()).toEqual([
      "saloon/0_0.sog:3",
      "saloon/lod/0_0-lod-0.radc:5",
      "saloon/lod/0_0-lod.rad:4",
    ]);
    expect(tiles.every((tile) => tile.path.startsWith(room))).toBe(true);
  });

  it("returns nothing for a venue that is not staged", () => {
    dir = mkdtempSync(join(tmpdir(), "publish-splats-"));
    expect(collectTiles(dir, "nowhere")).toEqual([]);
  });
});

const sha = (bytes: string | Buffer): string => createHash("sha256").update(bytes).digest("hex");

// A room package (T-639) is published once per version, whole or not at all:
// its manifest names every file and goes last, so a reader never finds a
// manifest whose files are absent.
describe("collectPackage", () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir !== null) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  const FILES = { "albedo-1024-0.webp": Buffer.from([1, 2, 3]), "height-5cm.i16": Buffer.alloc(4), "slab-mask-1024x512.u8": Buffer.alloc(2) };
  const LISTED = Object.fromEntries(Object.entries(FILES).map(([name, bytes]) => [name, sha(bytes)]));

  function stagePackage(manifest: unknown = { schema: "venviewer.floor-skin.v1", files: LISTED }): string {
    dir = mkdtempSync(join(tmpdir(), "publish-package-"));
    const pkg = join(dir, "trades-hall", "grand-hall", "floor-skin", "v1");
    mkdirSync(join(pkg, "scratch"), { recursive: true });
    writeFileSync(join(pkg, "floor-skin.json"), typeof manifest === "string" ? manifest : JSON.stringify(manifest));
    for (const [name, bytes] of Object.entries(FILES)) writeFileSync(join(pkg, name), bytes);
    writeFileSync(join(pkg, "scratch", "ignored.webp"), Buffer.alloc(1));
    writeFileSync(join(pkg, "notes about the shoot.txt"), "not for the public");
    return pkg;
  }

  const collect = () => collectPackage(dir ?? "", "trades-hall", "grand-hall/floor-skin/v1");

  it("keys the files the manifest names under the bucket prefix, manifest last, and says what it leaves out", () => {
    const pkg = stagePackage();
    const staged = collect();
    const manifestBytes = Buffer.byteLength(JSON.stringify({ schema: "venviewer.floor-skin.v1", files: LISTED }));

    expect(staged?.files.map((file) => `${file.key}|${file.contentType}|${String(file.bytes)}|${String(file.last)}`)).toEqual([
      "splats/trades-hall/grand-hall/floor-skin/v1/albedo-1024-0.webp|image/webp|3|false",
      "splats/trades-hall/grand-hall/floor-skin/v1/height-5cm.i16|application/octet-stream|4|false",
      "splats/trades-hall/grand-hall/floor-skin/v1/slab-mask-1024x512.u8|application/octet-stream|2|false",
      `splats/trades-hall/grand-hall/floor-skin/v1/floor-skin.json|application/json|${String(manifestBytes)}|true`,
    ]);
    expect(staged?.files[0]?.path).toBe(join(pkg, "albedo-1024-0.webp"));
    expect(staged?.files[0]?.expectedSha256).toBe(LISTED["albedo-1024-0.webp"]);
    expect(staged?.leftOut).toEqual(["notes about the shoot.txt", "scratch"]);
  });

  it("refuses a package that is not whole, naming every file at fault", () => {
    const pkg = stagePackage({ files: { ...LISTED, "albedo-4096-0.webp": sha("never staged") } });
    writeFileSync(join(pkg, "height-5cm.i16"), Buffer.alloc(4, 9));
    expect(collect).toThrow(/not whole, so nothing was published\.\n {2}albedo-4096-0\.webp: listed.*\n {2}height-5cm\.i16: not the bytes/u);
  });

  it("refuses a listed file that is a folder or leads somewhere else", () => {
    const pkg = stagePackage({ files: { ...LISTED, scratch: sha("a folder") } });
    expect(collect).toThrow(/scratch: listed in floor-skin\.json but not staged as a file of its own/u);
    rmSync(join(pkg, "scratch"), { recursive: true });
    mkdirSync(join(pkg, "..", "elsewhere"));
    // A junction needs no privilege on Windows; elsewhere the type is ignored and this is a symlink.
    symlinkSync(join(pkg, "..", "elsewhere"), join(pkg, "scratch"), "junction");
    expect(collect).toThrow(/scratch: listed/u);
  });

  // Windows lets only an administrator make a link to a file, so this runs where CI does.
  it.skipIf(process.platform === "win32")("refuses a listed file or a manifest that is a link to a file elsewhere, whatever its bytes", () => {
    const pkg = stagePackage();
    const elsewhere = join(pkg, "..", "elsewhere");
    mkdirSync(elsewhere);
    for (const name of ["height-5cm.i16", "floor-skin.json"]) renameSync(join(pkg, name), join(elsewhere, name));
    symlinkSync(join(elsewhere, "floor-skin.json"), join(pkg, "floor-skin.json"));
    expect(collect).toThrow(/has no floor-skin\.json/u);
    rmSync(join(pkg, "floor-skin.json"));
    renameSync(join(elsewhere, "floor-skin.json"), join(pkg, "floor-skin.json"));
    symlinkSync(join(elsewhere, "height-5cm.i16"), join(pkg, "height-5cm.i16"));
    expect(collect).toThrow(/height-5cm\.i16: listed in floor-skin\.json but not staged as a file of its own/u);
  });

  const NOT_A_LIST = /does not list the package's files with their SHA-256 checksums/u;
  it.each([
    ["is not JSON", "{", NOT_A_LIST],
    ["names no files", { schema: "venviewer.floor-skin.v1" }, NOT_A_LIST],
    ["names an empty list", { files: {} }, /lists no files/u],
    ["names a file in another folder", { files: { "../secret.webp": sha("x") } }, NOT_A_LIST],
    ["names a hidden file", { files: { ".env": sha("x") } }, NOT_A_LIST],
    ["gives no checksum", { files: { "albedo-1024-0.webp": "abc" } }, NOT_A_LIST],
    ["lists itself", { files: { "floor-skin.json": sha("x") } }, /a manifest cannot list itself/u],
  ])("refuses a manifest that %s", (_what, manifest, words) => {
    const pkg = stagePackage(manifest);
    // Really there, with the bytes the manifest gives them: only the name is at fault.
    for (const name of ["../secret.webp", ".env"]) writeFileSync(join(pkg, name), "x");
    expect(collect).toThrow(words);
  });

  it("refuses a folder without its manifest, and returns nothing for a package that is not staged", () => {
    const pkg = stagePackage();
    rmSync(join(pkg, "floor-skin.json"));
    expect(collect).toThrow(/has no floor-skin\.json/u);
    expect(collectPackage(dir ?? "", "trades-hall", "saloon/floor-skin/v1")).toBeNull();
  });

  it.each([
    "grand-hall",
    "grand-hall/floor-skin",
    "grand-hall/floor-skin/latest",
    "grand-hall/../floor-skin/v1",
    "../grand-hall/floor-skin/v1",
    "Grand-Hall/floor-skin/v1",
    "grand-hall/floor-skin/v1/extra",
    "grand-hall\\floor-skin\\v1",
  ])("refuses the package path %s: it must be <room>/<package>/v<number>", (packagePath) => {
    dir = mkdtempSync(join(tmpdir(), "publish-package-"));
    expect(() => collectPackage(dir ?? "", "trades-hall", packagePath)).toThrow(/package path/i);
  });
});

describe("packageContentType", () => {
  it.each([
    ["floor-skin.json", "application/json"],
    ["albedo-4096-0.webp", "image/webp"],
    ["preview.PNG", "image/png"],
    ["photo.jpg", "image/jpeg"],
    ["photo.jpeg", "image/jpeg"],
    ["albedo.ktx2", "image/ktx2"],
    ["height-5cm.i16", "application/octet-stream"],
  ])("labels %s as %s", (name, contentType) => {
    expect(packageContentType(name)).toBe(contentType);
  });
});

describe("uploadAction", () => {
  it("puts a file the bucket does not have", () => {
    expect(uploadAction("aa", null)).toBe("put");
  });

  it("skips a file already published with the same bytes, so a rerun resumes", () => {
    expect(uploadAction("aa", { sha256: "aa" })).toBe("skip");
  });

  it("refuses to overwrite a published file with different or unverifiable bytes", () => {
    expect(uploadAction("aa", { sha256: "bb" })).toBe("conflict");
    expect(uploadAction("aa", { sha256: undefined })).toBe("conflict");
  });
});

describe("parsePublishArguments", () => {
  it("reads a request, with Trades Hall and every tile by default", () => {
    expect(parsePublishArguments(["--staged", "staged"])).toEqual({ stagedRoot: "staged", venue: "trades-hall", packagePath: null, dryRun: false });
    expect(parsePublishArguments(["--staged", "staged", "--venue", "city-hall", "--package", "hall/floor/v2", "--dry-run"]))
      .toEqual({ stagedRoot: "staged", venue: "city-hall", packagePath: "hall/floor/v2", dryRun: true });
  });

  // A lost or misspelt --package would otherwise publish every tile, and a misspelt --dry-run would be a real run.
  it.each([
    ["nothing to publish from", []],
    ["a blank staging root", ["--staged", " "]],
    ["a package without its path", ["--staged", "staged", "--package"]],
    ["a blank package", ["--staged", "staged", "--package", ""]],
    ["an option it does not know", ["--staged", "staged", "--dryrun"]],
    ["a word that belongs to no option", ["--staged", "staged", "grand-hall/floor-skin/v1"]],
    ["a venue that is a path", ["--staged", "staged", "--venue", "../other"]],
  ])("refuses %s", (_what, argv) => {
    expect(() => parsePublishArguments(argv)).toThrow();
  });
});

/** A bucket in memory that answers as R2 does, If-None-Match included. */
function bucket(objects: Record<string, { readonly body: Buffer; readonly sha256?: string }> = {}) {
  const held = new Map(Object.entries(objects));
  const refusal = (status: number): Error => Object.assign(new Error(`answered ${String(status)}`), { $metadata: { httpStatusCode: status } });
  const puts: PutObjectCommand["input"][] = [];
  let beforePut: ((key: string) => void) | null = null;
  const send = vi.fn((command: unknown): Promise<unknown> => {
    if (command instanceof PutObjectCommand) {
      const key = command.input.Key ?? "";
      beforePut?.(key);
      if (command.input.IfNoneMatch === "*" && held.has(key)) return Promise.reject(refusal(412));
      puts.push(command.input);
      held.set(key, { body: command.input.Body as Buffer, sha256: command.input.Metadata?.["sha256"] ?? "" });
      return Promise.resolve({});
    }
    if (!(command instanceof HeadObjectCommand) && !(command instanceof GetObjectCommand)) return Promise.reject(refusal(400));
    const found = held.get(command.input.Key ?? "");
    if (found === undefined) return Promise.reject(refusal(404));
    if (command instanceof HeadObjectCommand) {
      return Promise.resolve({ ContentLength: found.body.length, Metadata: found.sha256 === undefined ? {} : { sha256: found.sha256 } });
    }
    return Promise.resolve({ Body: { transformToByteArray: () => Promise.resolve(new Uint8Array(found.body)) } });
  });
  return {
    client: Object.assign(new S3Client({ region: "auto" }), { send }),
    send,
    puts,
    held,
    refusal,
    beforeEachPut: (act: (key: string) => void) => { beforePut = act; },
  };
}

describe("publishFiles", () => {
  let dir = "";
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "publish-files-")); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  function file(name: string, body: string, rest: Partial<StagedFile> = {}): StagedFile {
    const path = join(dir, name);
    writeFileSync(path, body);
    return { key: `splats/th/${name}`, path, bytes: Buffer.byteLength(body), contentType: "application/octet-stream", expectedSha256: null, last: false, ...rest };
  }

  async function publish(store: ReturnType<typeof bucket>, files: readonly StagedFile[]): Promise<{ readonly code: number; readonly said: string }> {
    const said: string[] = [];
    const code = await publishFiles(store.client, "tiles", files, (words) => { said.push(words); });
    return { code, said: said.join("\n") };
  }

  it("sends each file once with its checksum, and only where nothing stands yet", async () => {
    const store = bucket();
    const files = [file("0_0.sog", "one"), file("0_1.sog", "two")];
    expect((await publish(store, files)).code).toBe(0);
    expect(store.puts.map((put) => put.Key)).toEqual(["splats/th/0_0.sog", "splats/th/0_1.sog"]);
    expect(store.puts[0]).toMatchObject({
      Bucket: "tiles",
      IfNoneMatch: "*",
      CacheControl: "public, max-age=31536000, immutable",
      Metadata: { sha256: sha("one") },
      ChecksumSHA256: createHash("sha256").update("one").digest("base64"),
    });
    const again = await publish(store, files);
    expect(again.code).toBe(0);
    expect(again.said).toContain("uploaded 0 (0 MB), skipped 2 already there, failed 0");
    expect(store.puts).toHaveLength(2);
  });

  it("never writes over what is published: other bytes are reported and the rest goes on", async () => {
    const store = bucket({ "splats/th/0_0.sog": { body: Buffer.from("old"), sha256: sha("old") } });
    const { code, said } = await publish(store, [file("0_0.sog", "new"), file("0_1.sog", "two")]);
    expect(code).toBe(1);
    expect(said).toContain("FAILED splats/th/0_0.sog: already published with other bytes");
    expect(store.held.get("splats/th/0_0.sog")?.body.toString()).toBe("old");
    expect(store.held.has("splats/th/0_1.sog")).toBe(true);
  });

  it("reads back a file published before checksums were kept, and compares its bytes", async () => {
    const store = bucket({
      "splats/th/same.sog": { body: Buffer.from("same") },
      "splats/th/edit.sog": { body: Buffer.from("edi1") },
      "splats/th/size.sog": { body: Buffer.from("longer") },
    });
    const { code, said } = await publish(store, [file("same.sog", "same"), file("edit.sog", "edi2"), file("size.sog", "size")]);
    expect(code).toBe(1);
    expect(said).toContain("skipped 1 already there, failed 2");
    expect(store.puts).toEqual([]);
    // The one of another size is settled without reading it back.
    expect(store.send.mock.calls.filter(([command]) => command instanceof GetObjectCommand)).toHaveLength(2);
  });

  it("takes only a 404 for a file that is not there", async () => {
    const store = bucket();
    store.send.mockRejectedValueOnce(store.refusal(403));
    const { code, said } = await publish(store, [file("0_0.sog", "one")]);
    expect(code).toBe(1);
    expect(said).toContain("answered 403");
    expect(store.puts).toEqual([]);
  });

  it("looks again when somebody else publishes the same key first", async () => {
    const store = bucket();
    store.beforeEachPut((key) => {
      if (!store.held.has(key)) store.held.set(key, { body: Buffer.from("one"), sha256: sha(key.endsWith("0_0.sog") ? "one" : "theirs") });
    });
    const { code, said } = await publish(store, [file("0_0.sog", "one"), file("0_1.sog", "one")]);
    expect(code).toBe(1);
    expect(said).toContain("uploaded 0 (0 MB), skipped 1 already there, failed 1");
    expect(said).toContain("FAILED splats/th/0_1.sog: already published with other bytes");
  });

  it("holds the manifest back while one of its files has not gone up", async () => {
    const store = bucket({ "splats/th/a.webp": { body: Buffer.from("old"), sha256: sha("old") } });
    const manifest = file("skin.json", "{}", { expectedSha256: sha("{}"), last: true });
    const { code, said } = await publish(store, [file("a.webp", "new", { expectedSha256: sha("new") }), file("b.webp", "b"), manifest]);
    expect(code).toBe(1);
    expect(said).toContain("FAILED splats/th/skin.json: held back, because 1 of its files did not go up");
    expect(store.held.has("splats/th/skin.json")).toBe(false);
  });

  it("does not send a package file that changed after the package was checked", async () => {
    const store = bucket();
    const { code, said } = await publish(store, [file("a.webp", "changed", { expectedSha256: sha("as checked") })]);
    expect(code).toBe(1);
    expect(said).toContain("changed on this computer while the package was being published");
    expect(store.send).not.toHaveBeenCalled();
  });
});
