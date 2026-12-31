import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { inspectUniversalIntakeWithSourceFactsV5 } from "../intake-receipt.js";
import {
  FoundrySourceReadinessMapV5Schema,
  compileFoundrySourceReadinessMapV5,
} from "../source-readiness-v5.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

const MODIFIED_AT = new Date("2026-01-02T03:04:05.000Z");

/** The folder's name and the files' times are part of the receipt, so both are fixed. */
async function delivery(files: Readonly<Record<string, Buffer>>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "foundry-source-readiness-v5-"));
  roots.push(root);
  const drop = join(root, "drop");
  await mkdir(drop);
  for (const [name, bytes] of Object.entries(files)) {
    const path = join(drop, name);
    await writeFile(path, bytes);
    await utimes(path, MODIFIED_AT, MODIFIED_AT);
  }
  return drop;
}

function jpegFixture(): Buffer {
  return Buffer.from([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x02, 0x00, 0x03, 0x01, 0x01, 0x11, 0x00,
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    0x01, 0x02, 0xff, 0x00, 0x03, 0xff, 0xd0, 0x04,
    0xff, 0xd9,
  ]);
}

/** A quarter of the files, as nearly as whole pairs allow, are pairs of the same bytes. */
function deliveryWithPairs(fileCount: number): {
  readonly files: Readonly<Record<string, Buffer>>;
  readonly pairedPaths: readonly string[];
} {
  const pairedCount = 2 * Math.floor(fileCount / 8);
  const files: Record<string, Buffer> = {};
  const pairedPaths: string[] = [];
  for (let index = 0; index < fileCount; index += 1) {
    const path = `note-${String(index).padStart(4, "0")}.txt`;
    const content = index < pairedCount ? `pair ${String(Math.floor(index / 2))}` : `alone ${String(index)}`;
    files[path] = Buffer.from(content, "ascii");
    if (index < pairedCount) pairedPaths.push(path);
  }
  return { files, pairedPaths };
}

const SEARCHING_METHODS = ["filter", "some", "find", "findIndex", "every"] as const;
type ArrayCallback = (this: unknown, ...values: unknown[]) => unknown;
type SearchingMethod = (this: unknown[], callback: ArrayCallback, thisArg?: unknown) => unknown;

/** How often the functions handed to the searching methods of arrays are called while it runs. */
function countSearchCalls(action: () => void): number {
  let calls = 0;
  const originals = SEARCHING_METHODS.map((name) => {
    const descriptor = Object.getOwnPropertyDescriptor(Array.prototype, name);
    if (descriptor === undefined) throw new Error(`Array.prototype.${name} is missing`);
    return { name, descriptor, method: descriptor.value as SearchingMethod };
  });
  try {
    for (const { name, descriptor, method } of originals) {
      const counting: SearchingMethod = function (callback, thisArg) {
        const counted: ArrayCallback = function (...values) {
          calls += 1;
          return callback.apply(this, values);
        };
        return method.call(this, counted, thisArg);
      };
      Object.defineProperty(Array.prototype, name, { ...descriptor, value: counting });
    }
    action();
  } finally {
    for (const { name, descriptor } of originals) Object.defineProperty(Array.prototype, name, descriptor);
  }
  return calls;
}

describe("Source Readiness Map V5 of a whole delivery", () => {
  it("keeps the records of version 5 to the byte", async () => {
    const inspected = await inspectUniversalIntakeWithSourceFactsV5(await delivery({
      "photo.jpg": jpegFixture(),
      "triangle.obj": Buffer.from("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n", "ascii"),
      "poses.csv": Buffer.from("0.0,1,2,3,0,0,0,1\n0.1,1,2,4,0,0,0,1\n", "ascii"),
      "notes.txt": Buffer.from("North door measured twice.\n", "ascii"),
      "notes-copy.txt": Buffer.from("North door measured twice.\n", "ascii"),
    }));
    const readiness = compileFoundrySourceReadinessMapV5(inspected);

    expect(inspected.sourceFacts).toMatchObject({
      state: "available",
      summary: { receiptFileCount: 5, establishedCount: 3, untargetedFileCount: 2 },
    });
    expect({
      receiptSha256: inspected.receipt.receiptSha256,
      factsSha256: inspected.sourceFacts.factsSha256,
      readinessSha256: readiness.readinessSha256,
    }).toEqual({
      receiptSha256: "f69760b2788a276374e4c6dbdcdf96e758065db22d41688b78b03ab0de6dbff3",
      factsSha256: "77149af4ee52e26e78ce6ad50db63bb668a282aa69957cb96e458b299d652838",
      readinessSha256: "e1503cbeb31931f9a58d14eb5b668b377cd91ad88aaab683a11629b71b6810d4",
    });
  });

  it("accepts a picture whose name says it is a film", async () => {
    // One pixel. The receipt goes by the ending of the name, the facts by the bytes.
    const picture = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    const inspected = await inspectUniversalIntakeWithSourceFactsV5(await delivery({ "clip.mp4": picture }));
    expect(inspected.receipt.files[0]?.detection.candidates.map((candidate) => candidate.inputType)).toEqual([
      "video",
    ]);

    const readiness = compileFoundrySourceReadinessMapV5(inspected);
    expect(readiness).toMatchObject({
      state: "available",
      files: [{ path: "clip.mp4", inputType: "generic_image", format: "png", status: "facts_established" }],
    });
    expect(FoundrySourceReadinessMapV5Schema.parse(readiness)).toEqual(readiness);
  });

  it("finds exact copies with work that grows with the number of files", async () => {
    const searchCalls: number[] = [];
    // With 100 and 200 files, the calls made once for each file hide most of a comparison of all with all.
    for (const fileCount of [200, 400]) {
      const { files, pairedPaths } = deliveryWithPairs(fileCount);
      const inspected = await inspectUniversalIntakeWithSourceFactsV5(await delivery(files));
      const compiled: ReturnType<typeof compileFoundrySourceReadinessMapV5>[] = [];
      searchCalls.push(countSearchCalls(() => { compiled.push(compileFoundrySourceReadinessMapV5(inspected)); }));

      const readiness = compiled[0];
      if (readiness?.state !== "available") throw new Error("expected V5 readiness");
      expect(readiness.files.map((file) => [file.path, file.duplicate])).toEqual(
        inspected.receipt.files.map((file) => [
          file.path,
          pairedPaths.includes(file.path)
            ? { status: "exact_content_duplicate", groupSha256: file.sha256 }
            : { status: "unique", groupSha256: null },
        ]),
      );
    }
    const [callsFor200 = 0, callsFor400 = 0] = searchCalls;
    expect(callsFor200).toBeGreaterThan(0);
    expect(callsFor400 / callsFor200).toBeLessThan(2.5);
  });

  it("still refuses a map that denies a copy", async () => {
    const inspected = await inspectUniversalIntakeWithSourceFactsV5(await delivery({
      "first.txt": Buffer.from("the same", "ascii"),
      "other.txt": Buffer.from("not that", "ascii"),
      "second.txt": Buffer.from("the same", "ascii"),
      "third.txt": Buffer.from("the same", "ascii"),
    }));
    const readiness = compileFoundrySourceReadinessMapV5(inspected);
    expect(readiness.files.map((file) => file.duplicate.status)).toEqual([
      "exact_content_duplicate",
      "unique",
      "exact_content_duplicate",
      "exact_content_duplicate",
    ]);

    const denied = FoundrySourceReadinessMapV5Schema.safeParse({
      ...readiness,
      files: readiness.files.map((file) =>
        file.path === "second.txt" ? { ...file, duplicate: { status: "unique", groupSha256: null } } : file
      ),
    });
    expect(denied.error?.issues).toContainEqual(expect.objectContaining({
      path: ["files", 2, "duplicate"],
      message: "file duplicate status contradicts the complete readiness file set",
    }));
  });
});
