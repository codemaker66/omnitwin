import type { Hash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  classifyUniversalIntakeProbe,
  inspectUniversalIntakeWithSourceFactsV5,
} from "../intake-receipt.js";
import { SourceFactsStreamDigest } from "../source-facts-stream-digest.js";
import { createUniversalSourceFactsV2StreamCollector } from "../source-facts-v2.js";
import { createUniversalSourceFactsV3StreamCollector } from "../source-facts-v3.js";
import { createUniversalSourceFactsV4StreamCollector } from "../source-facts-v4.js";
import {
  createUniversalSourceFactsV5StreamCollector,
  type UniversalSourceFactsV5ReceiptFileIdentity as AloneIdentity,
} from "../source-facts-v5.js";
import { createUniversalSourceFactsStreamCollector } from "../source-facts.js";

/** What goes through SHA-256, and what a test wants to happen on the way. */
const sha256Meter = vi.hoisted(() => ({
  bytes: 0,
  finishedDigests: 0,
  beforeUpdate: null as ((byteLength: number) => void) | null,
  afterDigest: null as ((finishedDigests: number) => void) | null,
}));

vi.mock("node:crypto", async () => {
  const actual = await vi.importActual<typeof import("node:crypto")>("node:crypto");
  const createHash: typeof actual.createHash = (algorithm, options) => {
    const hash = actual.createHash(algorithm, options);
    if (algorithm !== "sha256") return hash;
    // Node's own digest object, with its two methods watched.
    const update = hash.update.bind(hash) as (data: string | NodeJS.ArrayBufferView, encoding?: BufferEncoding) => Hash;
    const digest = hash.digest.bind(hash) as (encoding?: BufferEncoding) => string;
    return Object.assign(hash, {
      update(data: string | NodeJS.ArrayBufferView, encoding?: BufferEncoding): Hash {
        const byteLength = typeof data === "string" ? Buffer.byteLength(data, encoding) : data.byteLength;
        sha256Meter.beforeUpdate?.(byteLength);
        sha256Meter.bytes += byteLength;
        return typeof data === "string" ? update(data, encoding) : update(data);
      },
      digest(encoding?: BufferEncoding): string {
        const value = digest(encoding);
        sha256Meter.finishedDigests += 1;
        sha256Meter.afterDigest?.(sha256Meter.finishedDigests);
        return value;
      },
    });
  };
  return { ...actual, createHash };
});

const KIB = 1024;
const MIB = 1024 * KIB;
const LONG_AGO = new Date("2026-01-02T03:04:05.000Z");
const roots: string[] = [];

afterEach(async () => {
  sha256Meter.beforeUpdate = null;
  sha256Meter.afterDigest = null;
  await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

function resetMeter(): void {
  sha256Meter.bytes = 0;
  sha256Meter.finishedDigests = 0;
}

async function realSha256(bytes: Uint8Array): Promise<string> {
  const actual = await vi.importActual<typeof import("node:crypto")>("node:crypto");
  return actual.createHash("sha256").update(bytes).digest("hex");
}

function patternedBytes(length: number, seed: number): Buffer {
  const bytes = Buffer.alloc(length);
  for (let offset = 0; offset < length; offset += 1) bytes[offset] = (offset * 31 + (offset >>> 8) + seed) & 0xff;
  return bytes;
}

/** A file of no known format, last written long ago, so that writing to it again always shows. */
async function oldFile(bytes: Buffer): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "foundry-source-facts-read-once-"));
  roots.push(root);
  const path = join(root, "scan-block.unknownformat");
  await writeFile(path, bytes);
  await utimes(path, LONG_AGO, LONG_AGO);
  return path;
}

describe("Source Facts digests", () => {
  it("runs a large file through the digest three times, not seven", async () => {
    const bytes = patternedBytes(3 * MIB, 7);
    const path = await oldFile(bytes);
    resetMeter();
    const inspected = await inspectUniversalIntakeWithSourceFactsV5(path);

    expect(sha256Meter.bytes).toBeGreaterThanOrEqual(2 * bytes.length);
    expect(sha256Meter.bytes).toBeLessThanOrEqual(3 * bytes.length + 256 * KIB);
    expect(inspected.sourceFacts).toMatchObject({
      state: "available",
      summary: { receiptFileCount: 1, untargetedFileCount: 1 },
    });
    expect(inspected.receipt.files.map((file) => file.sha256)).toEqual([await realSha256(bytes)]);
  });
});

/** Versions 1 to 3 refuse an identity that carries the first bytes; versions 4 and 5 need them. */
function withoutMagic({ magicHex: _magicHex, ...identity }: AloneIdentity): Omit<AloneIdentity, "magicHex"> {
  return identity;
}

describe("still digests by itself when a collector is used alone", () => {
  it.each([
    {
      version: 1,
      code: "SOURCE_FACTS_SHA256_MISMATCH",
      collector: () => {
        const collector = createUniversalSourceFactsStreamCollector("notes.txt");
        return {
          observe: collector.observe.bind(collector),
          finalize: (identity: AloneIdentity): unknown => collector.finalize(withoutMagic(identity)),
        };
      },
    },
    {
      version: 2,
      code: "SOURCE_FACTS_V2_SHA256_MISMATCH",
      collector: () => {
        const collector = createUniversalSourceFactsV2StreamCollector("notes.txt");
        return {
          observe: collector.observe.bind(collector),
          finalize: (identity: AloneIdentity): unknown => collector.finalize(withoutMagic(identity)),
        };
      },
    },
    {
      version: 3,
      code: "SOURCE_FACTS_V3_SHA256_MISMATCH",
      collector: () => {
        const collector = createUniversalSourceFactsV3StreamCollector("notes.txt");
        return {
          observe: collector.observe.bind(collector),
          finalize: (identity: AloneIdentity): unknown => collector.finalize(withoutMagic(identity)),
        };
      },
    },
    {
      version: 4,
      code: "SOURCE_FACTS_V4_SHA256_MISMATCH",
      collector: () => createUniversalSourceFactsV4StreamCollector("notes.txt"),
    },
    {
      version: 5,
      code: "SOURCE_FACTS_V5_SHA256_MISMATCH",
      collector: () => createUniversalSourceFactsV5StreamCollector("notes.txt"),
    },
  ])("version $version", async ({ code, collector }) => {
    const bytes = patternedBytes(3_000, 11);
    const magicHex = bytes.subarray(0, 128).toString("hex");
    const identity: AloneIdentity = {
      path: "notes.txt",
      sizeBytes: bytes.length,
      sha256: await realSha256(bytes),
      detection: classifyUniversalIntakeProbe({ relativePath: "notes.txt", magicHex, boundedHeaderText: null }),
      magicHex,
    };
    const fed = (): ReturnType<typeof collector> => {
      const alone = collector();
      alone.observe(bytes.subarray(0, 1_000), 0);
      alone.observe(bytes.subarray(1_000, 1_001), 1_000);
      alone.observe(bytes.subarray(1_001), 1_001);
      return alone;
    };

    expect(fed().finalize(identity)).toMatchObject({ kind: "untargeted", source: { sha256: identity.sha256 } });
    expect(() => fed().finalize({ ...identity, sha256: "0".repeat(64) })).toThrowError(
      expect.objectContaining({ name: "FoundryIntegrityError", code }),
    );
  });
});

describe("still refuses a file that changes between the readings", () => {
  it.each([
    {
      // hash.ts looks at the open file again after its digest, so the receipt's reading itself refuses.
      moment: "as the receipt's reading ends",
      finishedDigests: 1,
      code: "SOURCE_CHANGED_DURING_HASH",
    },
    {
      // The second digest is the receipt's own. By then every look at the file is over.
      moment: "once the receipt is made",
      finishedDigests: 2,
      code: "SOURCE_FACTS_V5_BYTE_BINDING_MISMATCH",
    },
  ])("$moment", async ({ finishedDigests, code }) => {
    const path = await oldFile(patternedBytes(3 * MIB, 7));
    const others = patternedBytes(3 * MIB, 8);
    let replaced = 0;
    sha256Meter.afterDigest = (finished) => {
      if (finished !== finishedDigests) return;
      writeFileSync(path, others);
      replaced += 1;
    };
    resetMeter();

    await expect(inspectUniversalIntakeWithSourceFactsV5(path)).rejects.toMatchObject({
      name: "FoundryIntegrityError",
      code,
    });
    expect(replaced).toBe(1);
  });

  it("after half of the facts' reading", async () => {
    // hash.ts reads 8 MiB at a time, so this file is two chunks in each reading.
    const half = 8 * MIB;
    const path = await oldFile(patternedBytes(2 * half, 7));
    const others = patternedBytes(2 * half, 8);
    let replaced = 0;
    sha256Meter.beforeUpdate = (byteLength) => {
      if (byteLength !== half || sha256Meter.finishedDigests === 0 || replaced > 0) return;
      writeFileSync(path, others);
      replaced += 1;
    };
    resetMeter();

    await expect(inspectUniversalIntakeWithSourceFactsV5(path)).rejects.toMatchObject({
      name: "FoundryIntegrityError",
      code: "SOURCE_CHANGED_DURING_HASH",
    });
    expect(replaced).toBe(1);
  });
});

describe("Source Facts stream digest", () => {
  function expectNoncontiguous(action: () => void): void {
    expect(action).toThrowError(expect.objectContaining({
      name: "FoundryIntegrityError",
      code: "SOURCE_FACTS_DIGEST_NONCONTIGUOUS",
    }));
  }

  it("counts each byte once and never skips one", async () => {
    const bytes = patternedBytes(300, 5);
    const first = bytes.subarray(0, 100);
    const second = bytes.subarray(100);
    const digest = new SourceFactsStreamDigest();

    digest.update(first, 0);
    digest.update(first, 0);
    digest.update(bytes.subarray(40, 60), 40);
    expectNoncontiguous(() => { digest.update(second, 101); });
    expectNoncontiguous(() => { digest.update(bytes.subarray(50, 150), 50); });
    digest.update(second, 100);
    digest.update(second, 100);

    const expected = await realSha256(bytes);
    expect(digest.hex()).toBe(expected);
    expect(digest.hex()).toBe(expected);
    expectNoncontiguous(() => { digest.update(Buffer.from([1]), 300); });
    expectNoncontiguous(() => { digest.update(first, 0); });
    expect(digest.hex()).toBe(expected);
  });

  it("is the digest of nothing when no byte was handed in", async () => {
    const digest = new SourceFactsStreamDigest();
    digest.update(Buffer.alloc(0), 0);
    expect(digest.hex()).toBe(await realSha256(Buffer.alloc(0)));
  });
});
