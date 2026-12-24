import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FOUNDRY_MAX_BUNDLE_BYTES, FOUNDRY_MAX_FILE_BYTES, inventoryTwinBundle } from "../inventory.js";
import { twinFixture } from "./fixture.js";

/** Every path that was digested, and the size to answer with when a file grows meanwhile. */
const digests = vi.hoisted(() => {
  const paths: string[] = [];
  const grownSizeBytes: { value: number | null } = { value: null };
  return { paths, grownSizeBytes };
});

vi.mock("../hash.js", async () => {
  const actual = await vi.importActual<typeof import("../hash.js")>("../hash.js");
  return {
    ...actual,
    sha256RegularFile: async (path: string) => {
      digests.paths.push(path);
      const digest = await actual.sha256RegularFile(path);
      return { ...digest, sizeBytes: digests.grownSizeBytes.value ?? digest.sizeBytes };
    },
  };
});

const MIB = 1024 * 1024;
const cleanup: string[] = [];

afterEach(async () => {
  digests.paths.length = 0;
  digests.grownSizeBytes.value = null;
  await Promise.all(cleanup.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

/** A folder of files of the given sizes. They are only made long, so they take no room on disk. */
async function folderOf(sizes: Readonly<Record<string, number>>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "foundry-inventory-"));
  cleanup.push(root);
  for (const [name, sizeBytes] of Object.entries(sizes)) {
    await writeFile(join(root, name), "");
    await truncate(join(root, name), sizeBytes);
  }
  return root;
}

describe("Twin bundle inventory", () => {
  it("reads nothing when one file is too large", async () => {
    const root = await folderOf({ "a.webp": 8, "z.webp": FOUNDRY_MAX_FILE_BYTES + 1 });
    await expect(inventoryTwinBundle(root)).rejects.toMatchObject({
      code: "BUNDLE_FILE_SIZE_OUT_OF_BOUNDS",
      message: "Twin bundle file is empty or too large: z.webp",
    });
    expect(digests.paths).toEqual([]);
  });

  it("reads nothing when the folder is too large", async () => {
    const root = await folderOf({ "a.webp": 400 * MIB, "b.webp": 400 * MIB, "c.webp": 400 * MIB });
    await expect(inventoryTwinBundle(root)).rejects.toMatchObject({
      code: "BUNDLE_SIZE_OUT_OF_BOUNDS",
      message: `Twin bundle exceeds ${String(FOUNDRY_MAX_BUNDLE_BYTES)} bytes.`,
    });
    expect(digests.paths).toEqual([]);
  });

  it("reads nothing when a file does not belong there", async () => {
    const root = await folderOf({ "a.webp": 8, "notes.txt": 8 });
    await expect(inventoryTwinBundle(root)).rejects.toMatchObject({
      code: "UNSUPPORTED_BUNDLE_FILE",
      message: "Twin release contains an unsupported file: notes.txt",
    });
    expect(digests.paths).toEqual([]);
  });

  it("reads nothing when one file is empty", async () => {
    const root = await folderOf({ "a.webp": 8, "z.webp": 0 });
    await expect(inventoryTwinBundle(root)).rejects.toMatchObject({
      code: "BUNDLE_FILE_SIZE_OUT_OF_BOUNDS",
      message: "Twin bundle file is empty or too large: z.webp",
    });
    expect(digests.paths).toEqual([]);
  });

  it("does not call a file or a folder of exactly the limit too large", async () => {
    // The last file does not belong there, so that a gigabyte need not be read to see it.
    const root = await folderOf({
      "a.webp": FOUNDRY_MAX_FILE_BYTES,
      "notes.txt": FOUNDRY_MAX_BUNDLE_BYTES - FOUNDRY_MAX_FILE_BYTES,
    });
    await expect(inventoryTwinBundle(root)).rejects.toMatchObject({ code: "UNSUPPORTED_BUNDLE_FILE" });
  });

  it("still refuses a file that grows while it is read", async () => {
    const root = await folderOf({ "a.webp": 8 });
    digests.grownSizeBytes.value = FOUNDRY_MAX_FILE_BYTES + 1;
    await expect(inventoryTwinBundle(root)).rejects.toMatchObject({ code: "BUNDLE_FILE_SIZE_OUT_OF_BOUNDS" });
    expect(digests.paths).toHaveLength(1);
  });

  it("still refuses a folder that grows while it is read", async () => {
    const root = await folderOf({ "a.webp": 8, "b.webp": 8, "c.webp": 8 });
    digests.grownSizeBytes.value = 400 * MIB;
    await expect(inventoryTwinBundle(root)).rejects.toMatchObject({ code: "BUNDLE_SIZE_OUT_OF_BOUNDS" });
    expect(digests.paths).toHaveLength(3);
  });

  it("lists a good folder as before", async () => {
    const fixture = await twinFixture();
    cleanup.push(fixture.root);
    const inventory = await inventoryTwinBundle(fixture.root);
    const expected = [
      ["manifest.json", "manifest"],
      ["mesh/dollhouse.glb", "glb"],
      ["tiles/scan_000/equirect_4096.webp", "webp"],
      ["tiles/scan_000/equirect_512.webp", "webp"],
      ["tiles/scan_000/equirect_8192.webp", "webp"],
      ["tiles/scan_001/equirect_4096.webp", "webp"],
      ["tiles/scan_001/equirect_512.webp", "webp"],
      ["tiles/scan_001/equirect_8192.webp", "webp"],
    ] as const;
    const files = await Promise.all(expected.map(async ([path, mediaKind]) => {
      const bytes = await readFile(resolve(fixture.root, path));
      return { path, sha256: createHash("sha256").update(bytes).digest("hex"), sizeBytes: bytes.length, mediaKind };
    }));
    expect(inventory).toEqual({
      root: fixture.root,
      files,
      totalBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
    });
    expect(digests.paths).toHaveLength(expected.length);
  });
});
