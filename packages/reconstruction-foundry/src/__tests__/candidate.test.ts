import { createHash } from "node:crypto";
import { appendFile, copyFile, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import {
  ReconstructionQaReportSchema,
  ReconstructionReleaseManifestSchema,
  computeReconstructionQaReportDigest,
  computeReconstructionReleaseDigest,
} from "@omnitwin/types";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  transferImmutableCandidateObject,
  uploadCandidateRelease,
  verifyRemoteCandidateRelease,
} from "../candidate.js";
import { FOUNDRY_GLB_MAX_BYTES } from "../glb.js";
import type { CandidateObjectStore } from "../object-store.js";
import { resolveBundlePath } from "../path-safety.js";
import {
  FOUNDRY_PREPARATION_NAME,
  loadPreparedReconstructionRelease,
  prepareReconstructionRelease,
} from "../preparation.js";
import { FOUNDRY_WEBP_MAX_BYTES } from "../webp.js";
import { twinFixture } from "./fixture.js";
import { MemoryImmutableStore } from "./store-fixture.js";

const cleanup: string[] = [];

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(cleanup.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function preparedFixture(): Promise<{
  readonly store: MemoryImmutableStore;
  readonly preparedDirectory: string;
  readonly sourceRoot: string;
}> {
  const fixture = await twinFixture();
  const output = await mkdtemp(join(tmpdir(), "foundry-upload-"));
  cleanup.push(fixture.root, output);
  const preparedDirectory = join(output, "evidence");
  await prepareReconstructionRelease({ bundleRoot: fixture.root, outDir: preparedDirectory });
  return { store: new MemoryImmutableStore(), preparedDirectory, sourceRoot: fixture.root };
}

/** The picture that is sent last, as it stands on disk and as it is called in storage. */
async function lastImagery(fixture: {
  readonly preparedDirectory: string;
  readonly sourceRoot: string;
}): Promise<{ readonly key: string; readonly path: string; readonly bytes: Buffer }> {
  const { manifest, preparation } = await loadPreparedReconstructionRelease(fixture.preparedDirectory);
  const file = manifest.files.filter((candidate) => candidate.role === "imagery").at(-1)!;
  const path = resolveBundlePath(await realpath(fixture.sourceRoot), file.path);
  return { key: `${preparation.candidateR2Prefix}/${file.path}`, path, bytes: await readFile(path) };
}

/**
 * A release in storage in which one file claims another size, and in which every
 * digest around that claim has been made right again. Its bytes stay as they are.
 */
async function releaseWithClaimedSize(
  hall: { readonly preparedDirectory: string; readonly sourceRoot: string },
  role: "imagery" | "geometry",
  sizeBytes: number,
): Promise<{
  readonly candidatePrefix: string;
  readonly claimedKey: string;
  readonly askedKeys: readonly string[];
  readonly store: CandidateObjectStore;
}> {
  const prepared = await loadPreparedReconstructionRelease(hall.preparedDirectory);
  const claimed = prepared.manifest.files.find((file) => file.role === role)!;
  const files = prepared.manifest.files.map((file) => file.path === claimed.path ? { ...file, sizeBytes } : file);
  const releaseDigest = computeReconstructionReleaseDigest(files);
  const manifest = ReconstructionReleaseManifestSchema.parse({
    ...prepared.manifest,
    releaseDigest,
    files,
    totalBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
  });
  const { reportDigest: _reportDigest, ...reportMaterial } = { ...prepared.qaReport, releaseDigest };
  const report = ReconstructionQaReportSchema.parse({
    ...reportMaterial,
    reportDigest: computeReconstructionQaReportDigest(reportMaterial),
  });
  const candidatePrefix = `candidates/${manifest.venueSlug}/${releaseDigest}`;
  const storage = new MemoryImmutableStore();
  for (const file of files) {
    storage.set(`${candidatePrefix}/${file.path}`, await readFile(resolveBundlePath(hall.sourceRoot, file.path)));
  }
  storage.set(`${candidatePrefix}/qa-report.json`, Buffer.from(`${JSON.stringify(report, null, 2)}\n`));
  storage.set(`${candidatePrefix}/release-manifest.json`, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));

  const askedKeys: string[] = [];
  return {
    candidatePrefix,
    claimedKey: `${candidatePrefix}/${claimed.path}`,
    askedKeys,
    store: {
      putIfAbsent: (input) => storage.putIfAbsent(input),
      get(key) {
        askedKeys.push(key);
        return storage.get(key);
      },
    },
  };
}

/** The same store, with something happening on disk before it takes each object. */
function storeWhileDiskChanges(
  store: MemoryImmutableStore,
  beforePut: (key: string, putsBefore: number) => Promise<void>,
): CandidateObjectStore {
  return {
    async putIfAbsent(input) {
      await beforePut(input.key, store.putOrder.length);
      return store.putIfAbsent(input);
    },
    get: (key) => store.get(key),
  };
}

describe("private candidate commit and remote verification", () => {
  it("uploads content first and the release commit marker last", async () => {
    const fixture = await preparedFixture();
    const receipt = await uploadCandidateRelease(fixture);
    expect(fixture.store.putOrder.at(-1)).toBe(receipt.candidateManifestKey);
    expect(receipt.createdKeys).toHaveLength(receipt.manifest.fileCount + 2);
    expect(receipt.reusedKeys).toHaveLength(0);
    expect(receipt.qaReport.outcome).toBe("passed");
    expect(receipt.verifiedFiles).toHaveLength(receipt.manifest.fileCount);
  });

  it("is idempotent only when every immutable byte is identical", async () => {
    const fixture = await preparedFixture();
    const first = await uploadCandidateRelease(fixture);
    const second = await uploadCandidateRelease(fixture);
    expect(second.createdKeys).toHaveLength(0);
    expect(second.reusedKeys).toHaveLength(first.manifest.fileCount + 2);

    const image = first.manifest.files.find((file) => file.role === "imagery");
    expect(image).toBeDefined();
    const key = `${first.candidatePrefix}/${image!.path}`;
    const bytes = fixture.store.bytes(key);
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
    fixture.store.set(key, bytes);
    await expect(verifyRemoteCandidateRelease({
      candidatePrefix: first.candidatePrefix,
      store: fixture.store,
    })).rejects.toThrow("readback verification failed");
  });

  it("rebuilds QA instead of trusting a syntactically valid report", async () => {
    const fixture = await preparedFixture();
    const receipt = await uploadCandidateRelease(fixture);
    const original = JSON.parse(fixture.store.bytes(receipt.candidateQaReportKey).toString("utf8"));
    const material = {
      schemaVersion: original.schemaVersion,
      releaseDigest: original.releaseDigest,
      sourceManifestSha256: original.sourceManifestSha256,
      qaProfileVersion: "forged.v1",
      qaProfileDigest: original.qaProfileDigest,
      outcome: original.outcome,
      checks: original.checks,
    };
    const forged = ReconstructionQaReportSchema.parse({
      ...material,
      reportDigest: computeReconstructionQaReportDigest(material),
    });
    fixture.store.set(receipt.candidateQaReportKey, Buffer.from(`${JSON.stringify(forged)}\n`));
    await expect(verifyRemoteCandidateRelease({
      candidatePrefix: receipt.candidatePrefix,
      store: fixture.store,
    })).rejects.toThrow("independently rebuilt");
  });

  it("reruns image-header QA even when an attacker recomputes every surrounding digest", async () => {
    const fixture = await preparedFixture();
    const receipt = await uploadCandidateRelease(fixture);
    const image = receipt.manifest.files.find((file) => file.role === "imagery")!;
    const forgedImage = fixture.store.bytes(`${receipt.candidatePrefix}/${image.path}`);
    forgedImage.writeUIntLE(1023, 24, 3);

    const sourceFile = receipt.manifest.files.find((file) => file.path === "manifest.json")!;
    const sourceRaw = JSON.parse(fixture.store.bytes(`${receipt.candidatePrefix}/manifest.json`).toString("utf8"));
    sourceRaw.contentHashes[image.path] = sha256(forgedImage);
    const forgedSource = Buffer.from(`${JSON.stringify(sourceRaw, null, 2)}\n`);
    const files = receipt.manifest.files.map((file) => {
      if (file.path === image.path) return { ...file, sha256: sha256(forgedImage) };
      if (file.path === sourceFile.path) {
        return { ...file, sha256: sha256(forgedSource), sizeBytes: forgedSource.length };
      }
      return file;
    });
    const releaseDigest = computeReconstructionReleaseDigest(files);
    const manifest = ReconstructionReleaseManifestSchema.parse({
      ...receipt.manifest,
      releaseDigest,
      sourceManifestSha256: sha256(forgedSource),
      files,
      totalBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
    });
    const prefix = `candidates/${manifest.venueSlug}/${manifest.releaseDigest}`;
    for (const file of manifest.files) {
      let bytes = fixture.store.bytes(`${receipt.candidatePrefix}/${file.path}`);
      if (file.path === image.path) bytes = forgedImage;
      if (file.path === "manifest.json") bytes = forgedSource;
      fixture.store.set(`${prefix}/${file.path}`, bytes);
    }

    const reportMaterial = {
      schemaVersion: receipt.qaReport.schemaVersion,
      releaseDigest,
      sourceManifestSha256: manifest.sourceManifestSha256,
      qaProfileVersion: receipt.qaReport.qaProfileVersion,
      qaProfileDigest: receipt.qaReport.qaProfileDigest,
      outcome: receipt.qaReport.outcome,
      checks: receipt.qaReport.checks,
    };
    const report = ReconstructionQaReportSchema.parse({
      ...reportMaterial,
      reportDigest: computeReconstructionQaReportDigest(reportMaterial),
    });
    fixture.store.set(`${prefix}/qa-report.json`, Buffer.from(`${JSON.stringify(report, null, 2)}\n`));
    fixture.store.set(`${prefix}/release-manifest.json`, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));

    await expect(verifyRemoteCandidateRelease({ candidatePrefix: prefix, store: fixture.store }))
      .rejects.toThrow("fully decoded");
  });

  it("fails closed when a declared object is absent", async () => {
    const fixture = await preparedFixture();
    const receipt = await uploadCandidateRelease(fixture);
    fixture.store.delete(receipt.verifiedFiles[0]!.key);
    await expect(verifyRemoteCandidateRelease({
      candidatePrefix: receipt.candidatePrefix,
      store: fixture.store,
    })).rejects.toThrow("missing test object");
  });

  it("checks a file from one copy of it in memory", async () => {
    const fixture = await preparedFixture();
    const receipt = await uploadCandidateRelease(fixture);
    const store: CandidateObjectStore = {
      putIfAbsent: () => Promise.reject(new Error("a check writes nothing")),
      get: (key) => {
        const bytes = fixture.store.bytes(key);
        const chunkBytes = Math.ceil(bytes.length / 5);
        const chunks = [0, 1, 2, 3, 4].map((index) =>
          bytes.subarray(index * chunkBytes, (index + 1) * chunkBytes));
        return Promise.resolve({ contentLength: bytes.length, body: Readable.from(chunks) });
      },
    };
    const concat = vi.spyOn(Buffer, "concat");
    const verified = await verifyRemoteCandidateRelease({
      candidatePrefix: receipt.candidatePrefix,
      store,
    });
    const joined = concat.mock.calls.map(([parts, totalLength]) =>
      totalLength ?? parts.reduce((sum, part) => sum + part.byteLength, 0));
    concat.mockRestore();
    expect(verified.verifiedFiles).toEqual(receipt.verifiedFiles);
    const joinedWhole = receipt.manifest.files
      .filter((file) => joined.includes(file.sizeBytes))
      .map((file) => file.path);
    expect(joinedWhole).toEqual([]);
  });

  it("transfers a declared object to only its digest-addressed public key", async () => {
    const fixture = await preparedFixture();
    const receipt = await uploadCandidateRelease(fixture);
    const destinationStore = new MemoryImmutableStore();
    const sourceFile = receipt.manifest.files[0]!;
    const sourceKey = `${receipt.candidatePrefix}/${sourceFile.path}`;
    const destinationKey = `releases/sha256/${receipt.manifest.releaseDigest.slice(0, 2)}/${receipt.manifest.releaseDigest}/${sourceFile.path}`;
    const result = await transferImmutableCandidateObject({
      sourceStore: fixture.store,
      destinationStore,
      sourceKey,
      destinationKey,
      contentType: sourceFile.mimeType,
      sha256: sourceFile.sha256,
      sizeBytes: sourceFile.sizeBytes,
    });
    expect(result.disposition).toBe("created");
    expect(destinationStore.bytes(destinationKey)).toEqual(fixture.store.bytes(sourceKey));
  });

  it("closes a candidate response whose size is wrong", async () => {
    const fixture = await preparedFixture();
    const receipt = await uploadCandidateRelease(fixture);
    const wrong = [
      { key: receipt.candidateManifestKey, code: "CANDIDATE_SIZE_OUT_OF_BOUNDS" },
      { key: receipt.verifiedFiles[0]!.key, code: "CANDIDATE_SIZE_MISMATCH" },
    ];
    for (const { key, code } of wrong) {
      const discard = vi.fn();
      const store: CandidateObjectStore = {
        putIfAbsent: () => Promise.reject(new Error("a check writes nothing")),
        get: async (asked) => {
          const result = await fixture.store.get(asked);
          return asked === key ? { ...result, contentLength: 5 * 1024 * 1024, discard } : result;
        },
      };
      await expect(verifyRemoteCandidateRelease({ candidatePrefix: receipt.candidatePrefix, store }))
        .rejects.toMatchObject({ code });
      expect.soft(discard, code).toHaveBeenCalledOnce();
    }
  });

  it("closes the source when a copy is refused", async () => {
    const bytes = Buffer.from("one file of a release", "utf8");
    const digest = "a".repeat(64);
    const refusal = new Error("public storage refused the upload");
    const refused = [
      { announced: bytes.length + 1, uploads: 0, because: "Candidate source size mismatch" },
      { announced: bytes.length, uploads: 1, because: refusal.message },
    ];
    for (const { announced, uploads, because } of refused) {
      const discard = vi.fn();
      const sourceStore: CandidateObjectStore = {
        putIfAbsent: () => Promise.reject(new Error("a copy never writes to its source")),
        get: () => Promise.resolve({
          contentLength: announced,
          body: Readable.from([bytes]),
          discard,
        }),
      };
      const putIfAbsent = vi.fn(() => Promise.reject(refusal));
      await expect(transferImmutableCandidateObject({
        sourceStore,
        destinationStore: { putIfAbsent, get: () => Promise.reject(new Error("nothing was copied")) },
        sourceKey: `candidates/fixture-hall/${digest}/manifest.json`,
        destinationKey: `releases/sha256/aa/${digest}/manifest.json`,
        contentType: "application/json",
        sha256: sha256(bytes),
        sizeBytes: bytes.length,
      })).rejects.toThrow(because);
      expect(putIfAbsent).toHaveBeenCalledTimes(uploads);
      expect.soft(discard, because).toHaveBeenCalledOnce();
    }
  });
});

describe("private candidate that is not what it says", () => {
  // One prepared hall for all of these cases, because preparing one takes
  // seconds. Each case has its own storage and finds the disk as it was.
  let hall: Awaited<ReturnType<typeof preparedFixture>>;
  let image: Awaited<ReturnType<typeof lastImagery>>;
  let recordPath: string;
  let record: string;
  const kept: string[] = [];

  beforeAll(async () => {
    hall = await preparedFixture();
    kept.push(...cleanup.splice(0));
    image = await lastImagery(hall);
    recordPath = join(hall.preparedDirectory, FOUNDRY_PREPARATION_NAME);
    record = await readFile(recordPath, "utf8");
  }, 60_000);

  afterEach(async () => {
    await rm(image.path, { force: true });
    await writeFile(image.path, image.bytes);
    await writeFile(recordPath, record);
  });

  afterAll(async () => {
    await Promise.all(kept.map((path) => rm(path, { recursive: true, force: true })));
  });

  it("sends nothing in place of a file that changed during the upload", async () => {
    const storage = new MemoryImmutableStore();
    const store = storeWhileDiskChanges(storage, async (_key, putsBefore) => {
      if (putsBefore === 0) await writeFile(image.path, Buffer.alloc(image.bytes.length, 0x5a));
    });
    await expect(uploadCandidateRelease({ preparedDirectory: hall.preparedDirectory, store }))
      .rejects.toMatchObject({ code: "LOCAL_SOURCE_DRIFT" });
    expect(() => storage.bytes(image.key)).toThrow("missing test object");
    expect(storage.putOrder).not.toContain(image.key);

    await writeFile(image.path, image.bytes);
    const receipt = await uploadCandidateRelease({ preparedDirectory: hall.preparedDirectory, store: storage });
    expect(receipt.createdKeys).toContain(image.key);
    expect(storage.bytes(image.key).equals(image.bytes)).toBe(true);
  });

  it("sends the bytes it checked, even when the file changes under it", async () => {
    const storage = new MemoryImmutableStore();
    const store = storeWhileDiskChanges(storage, async (key) => {
      if (key === image.key) await writeFile(image.path, Buffer.alloc(image.bytes.length, 0x5a));
    });
    const [upload] = await Promise.allSettled([
      uploadCandidateRelease({ preparedDirectory: hall.preparedDirectory, store }),
    ]);
    expect(storage.bytes(image.key).equals(image.bytes)).toBe(true);
    expect(upload.status).toBe("fulfilled");
  });

  it("says of each file what it is", async () => {
    const storage = new MemoryImmutableStore();
    const contentTypes: Record<string, string> = {};
    const store: CandidateObjectStore = {
      putIfAbsent(input) {
        contentTypes[input.key] = input.contentType;
        return storage.putIfAbsent(input);
      },
      get: (key) => storage.get(key),
    };
    await uploadCandidateRelease({ preparedDirectory: hall.preparedDirectory, store });
    const { manifest, preparation } = await loadPreparedReconstructionRelease(hall.preparedDirectory);
    expect(new Set(manifest.files.map((file) => file.mimeType)).size).toBe(3);
    for (const file of manifest.files) {
      expect(contentTypes[`${preparation.candidateR2Prefix}/${file.path}`], file.path).toBe(file.mimeType);
    }
  });

  async function expectRefusedBeforeSending(changeFile: () => Promise<void>): Promise<void> {
    const storage = new MemoryImmutableStore();
    const store = storeWhileDiskChanges(storage, async (_key, putsBefore) => {
      if (putsBefore === 0) await changeFile();
    });
    const [upload] = await Promise.allSettled([
      uploadCandidateRelease({ preparedDirectory: hall.preparedDirectory, store }),
    ]);
    expect(storage.putOrder).not.toContain(image.key);
    expect(upload).toMatchObject({
      status: "rejected",
      reason: {
        code: "LOCAL_SOURCE_DRIFT",
        message: `Local source changed before it could be uploaded: ${image.path}.`,
      },
    });
  }

  it("refuses a file that has become longer or a link: longer", async () => {
    await expectRefusedBeforeSending(() => appendFile(image.path, Buffer.from([0])));
  });

  // Windows lets only some accounts make a link to a file.
  it.runIf(process.platform !== "win32")("refuses a file that has become longer or a link: a link", async () => {
    await expectRefusedBeforeSending(async () => {
      const copy = join(dirname(hall.preparedDirectory), "copy.webp");
      await copyFile(image.path, copy);
      await rm(image.path);
      await symlink(copy, image.path, "file");
    });
  });

  it.each([
    {
      kind: "picture",
      role: "imagery",
      sizeBytes: FOUNDRY_WEBP_MAX_BYTES + 1,
      refusal: { code: "WEBP_SIZE_OUT_OF_BOUNDS", message: "WebP must be no larger than 33554432 bytes." },
    },
    {
      kind: "model",
      role: "geometry",
      sizeBytes: FOUNDRY_GLB_MAX_BYTES + 1,
      refusal: { code: "GLB_SIZE_OUT_OF_BOUNDS", message: "GLB must be no larger than 8388608 bytes." },
    },
  ] as const)("does not fetch a picture or a model that says it is too large: $kind", async ({ role, sizeBytes, refusal }) => {
    const release = await releaseWithClaimedSize(hall, role, sizeBytes);
    const [verification] = await Promise.allSettled([verifyRemoteCandidateRelease(release)]);
    expect(release.askedKeys).toContain(`${release.candidatePrefix}/manifest.json`);
    expect(release.askedKeys).not.toContain(release.claimedKey);
    expect(verification).toMatchObject({ status: "rejected", reason: refusal });
  });

  it.each([
    { kind: "picture", role: "imagery", sizeBytes: FOUNDRY_WEBP_MAX_BYTES },
    { kind: "model", role: "geometry", sizeBytes: FOUNDRY_GLB_MAX_BYTES },
  ] as const)("still fetches a picture or a model of exactly the limit: $kind", async ({ role, sizeBytes }) => {
    const release = await releaseWithClaimedSize(hall, role, sizeBytes);
    await expect(verifyRemoteCandidateRelease(release)).rejects.toMatchObject({ code: "CANDIDATE_SIZE_MISMATCH" });
    expect(release.askedKeys.at(-1)).toBe(release.claimedKey);
  });

  it.each([
    ["candidateManifestR2Key", "release-manifest.json"],
    ["candidateQaReportR2Key", "qa-report.json"],
  ])("refuses a record that sends a paper elsewhere, before anything is sent: %s", async (field, name) => {
    const storage = new MemoryImmutableStore();
    await writeFile(recordPath, JSON.stringify({ ...JSON.parse(record), [field]: `candidates/another-hall/${name}` }));
    const [upload] = await Promise.allSettled([
      uploadCandidateRelease({ preparedDirectory: hall.preparedDirectory, store: storage }),
    ]);
    expect(storage.putOrder).toEqual([]);
    expect(upload).toMatchObject({ status: "rejected", reason: { code: "PREPARATION_DIGEST_MISMATCH" } });
  });
});
