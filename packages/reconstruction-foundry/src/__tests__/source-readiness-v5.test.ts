import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { inspectUniversalIntakeWithSourceFactsV5 } from "../intake-receipt.js";
import { compileFoundrySourceReadinessMapV5 } from "../source-readiness-v5.js";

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
});
