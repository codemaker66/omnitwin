import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FOUNDRY_INTAKE_ADMISSION_CAPABILITIES,
  FOUNDRY_INTAKE_ADMISSION_REVIEW_V0,
  FoundryIntakeAdmissionResultPayloadSchema,
  FoundryIntakeAdmissionReviewPayloadSchema,
  computeFoundryIntakeAdmissionResultSha256,
  finalizeFoundryIntakeAdmissionReview,
} from "@omnitwin/types";
import { domainSeparatedSha256, toCanonicalJson } from "../canonical-json.js";
import { compareCanonicalStrings } from "../canonical-order.js";
import { sha256Bytes } from "../hash.js";
import {
  inspectUniversalIntake,
  type FoundryUniversalIntakeFile,
  type FoundryUniversalIntakeReceipt,
} from "../intake-receipt.js";
import {
  FoundryIntakeStagingIndexV0Schema,
  stageUniversalIntakeDraft,
  type FoundryIntakeStagingIndexV0,
  verifyUniversalIntakeStage,
} from "../intake-staging.js";

/**
 * The real file system, with two places where a test can act as somebody else on
 * the same disk. Both do nothing unless a test sets them.
 */
const disk = vi.hoisted(() => ({
  renameTargets: [] as string[],
  afterRename: null as ((target: string) => Promise<void>) | null,
  afterOpen: null as ((path: string) => Promise<void>) | null,
}));

vi.mock("node:fs/promises", async () => {
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  return {
    ...actual,
    rename: async (...args: Parameters<typeof actual.rename>): Promise<void> => {
      const target = String(args[1]);
      disk.renameTargets.push(target);
      await actual.rename(...args);
      await disk.afterRename?.(target);
    },
    open: async (...args: Parameters<typeof actual.open>) => {
      const handle = await actual.open(...args);
      await disk.afterOpen?.(String(args[0]));
      return handle;
    },
  };
});

const cleanup: string[] = [];
const FIXED_TIME = new Date("2026-07-13T12:34:56.000Z");
const STAGING_DIGEST_DOMAIN = "VENVIEWER_FOUNDRY_INTAKE_STAGING_INDEX_V0";

afterEach(async () => {
  disk.renameTargets = [];
  disk.afterRename = null;
  disk.afterOpen = null;
  await Promise.all(cleanup.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

function jsonBytes(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function withStagingDigest(
  index: FoundryIntakeStagingIndexV0,
): FoundryIntakeStagingIndexV0 {
  const { stagingSha256: _stagingSha256, ...payload } = index;
  return {
    ...payload,
    stagingSha256: domainSeparatedSha256(
      STAGING_DIGEST_DOMAIN,
      toCanonicalJson(payload),
    ),
  };
}

function replaceIndexedFile(
  index: FoundryIntakeStagingIndexV0,
  path: string,
  bytes: Buffer,
): FoundryIntakeStagingIndexV0 {
  let replaced = false;
  const files = index.files.map((file) => {
    if (file.path !== path) return file;
    replaced = true;
    return {
      ...file,
      sizeBytes: bytes.length,
      sha256: sha256Bytes(bytes),
    };
  });
  if (!replaced) throw new Error(`missing indexed fixture path: ${path}`);
  return withStagingDigest({
    ...index,
    files,
    totalBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
  });
}

async function writeStageIndex(
  output: string,
  index: FoundryIntakeStagingIndexV0,
): Promise<void> {
  await writeFile(join(output, "staging-index.json"), jsonBytes(index));
}

async function createDirectoryAlias(target: string, path: string): Promise<void> {
  await symlink(target, path, process.platform === "win32" ? "junction" : "dir");
}

interface StagingFixture {
  readonly workspace: string;
  readonly source: string;
  readonly output: string;
  readonly receipt: FoundryUniversalIntakeReceipt;
  readonly review: ReturnType<typeof finalizeFoundryIntakeAdmissionReview>;
}

function admittedE57Asset(file: FoundryUniversalIntakeFile, id: string): Record<string, unknown> {
  return {
    id,
    sourceRootId: "staged-drop",
    relativePath: file.path,
    inputType: "generic_e57",
    mediaType: "model/e57",
    sizeBytes: file.sizeBytes,
    sha256: `sha256:${file.sha256}`,
    immutable: true,
    captureState: "raw_capture",
    accessState: "direct",
    capturedAt: null,
    coordinateFrameId: null,
    calibrationAssetIds: [],
    parentAssetIds: [],
    rights: {
      basis: "unknown",
      commercialUse: "unknown",
      modelTrainingUse: "unknown",
      redistribution: "unknown",
      termsReviewedAt: null,
      termsReference: null,
      restrictions: ["Rights remain unreviewed."],
    },
    provenanceClass: "captured",
    evidenceKinds: [],
    inspection: {
      geometryValue: "unknown",
      appearanceValue: "unknown",
      calibrationValue: "unknown",
      scaleValue: "unknown",
      metadataKeys: [],
      decisiveNextTest: "Run a bounded E57 metadata inspection.",
    },
    notes: [],
  };
}

function admitE57(file: FoundryUniversalIntakeFile, id: string): Record<string, unknown> {
  return {
    action: "admit",
    path: file.path,
    classification: {
      method: "accepted_detector_candidate",
      rationale: "ASTM E57 signature accepted for draft local staging.",
      evidenceReferences: ["intake-receipt:bounded-signature"],
    },
    asset: admittedE57Asset(file, id),
  };
}

async function reviewedDelivery(
  contents: Readonly<Record<string, Buffer>>,
  decide: (file: FoundryUniversalIntakeFile, index: number) => Record<string, unknown>,
): Promise<StagingFixture> {
  const workspace = await mkdtemp(join(tmpdir(), "foundry-staging-"));
  cleanup.push(workspace);
  const source = join(workspace, "source-drop");
  const output = join(workspace, "staged-draft");
  await mkdir(source);
  for (const [name, bytes] of Object.entries(contents)) {
    await writeFile(join(source, name), bytes);
    await utimes(join(source, name), FIXED_TIME, FIXED_TIME);
  }
  const receipt = await inspectUniversalIntake(source);
  const payload = FoundryIntakeAdmissionReviewPayloadSchema.parse({
    schemaVersion: FOUNDRY_INTAKE_ADMISSION_REVIEW_V0,
    receiptSha256: receipt.receiptSha256,
    projectId: "staging-fixture",
    reviewedAt: FIXED_TIME.toISOString(),
    reviewedBy: "operator-fixture",
    sourceRoot: {
      id: "staged-drop",
      kind: "local_directory",
      displayName: "Verified local stage",
      locationRedacted: "FOUNDRY_STAGE/[redacted]",
      caseSensitivity: "insensitive",
      readOnly: true,
    },
    coordinateFrames: [],
    transforms: [],
    decisions: receipt.files.map(decide),
    provenanceEdges: [],
    generatedRegions: [],
    legalReviewState: "requires_review",
    sourceMutationPermitted: false,
    authority: "none",
    capabilities: FOUNDRY_INTAKE_ADMISSION_CAPABILITIES,
  });
  return {
    workspace,
    source,
    output,
    receipt,
    review: finalizeFoundryIntakeAdmissionReview(payload),
  };
}

/** One admitted scan and one picture that is left out. */
async function stagingFixture(): Promise<StagingFixture> {
  return reviewedDelivery(
    {
      "capture.e57": Buffer.from("ASTM-E57\0stage-fixture", "ascii"),
      "view.jpg": Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    },
    (file) =>
      file.path === "capture.e57"
        ? admitE57(file, "capture-e57")
        : {
            action: "exclude",
            path: file.path,
            reason: "provenance_unknown",
            rationale: "Image class and rights require operator review before admission.",
          },
  );
}

/** Scans under the given names, each with its own contents and every one admitted. */
async function admittedScansFixture(names: readonly string[]): Promise<StagingFixture> {
  return reviewedDelivery(
    Object.fromEntries(
      names.map((name) => [name, Buffer.from(`ASTM-E57\0${name}`, "ascii")] as const),
    ),
    (file, index) => admitE57(file, `scan-${String(index)}`),
  );
}

/**
 * How often a function handed to `Array.prototype.some` is called while `run`
 * works. Replaced by hand: a spy records its calls in arrays of its own.
 */
async function countSomeCalls(run: () => Promise<unknown>): Promise<number> {
  const original = Object.getOwnPropertyDescriptor(Array.prototype, "some");
  if (original === undefined) throw new Error("Array.prototype.some is missing");
  const originalSome = original.value as (
    this: readonly unknown[],
    predicate: (value: unknown, index: number, array: readonly unknown[]) => unknown,
  ) => boolean;
  let calls = 0;
  Object.defineProperty(Array.prototype, "some", {
    ...original,
    value: function countingSome(
      this: readonly unknown[],
      predicate: (value: unknown, index: number, array: readonly unknown[]) => unknown,
      thisArgument?: unknown,
    ): boolean {
      return originalSome.call(this, (value, index, array) => {
        calls += 1;
        return predicate.call(thisArgument, value, index, array);
      });
    },
  });
  try {
    await run();
  } finally {
    Object.defineProperty(Array.prototype, "some", original);
  }
  return calls;
}

describe("universal intake local staging", () => {
  it("rehashes, copies, indexes, promotes, and re-verifies an admitted subset", async () => {
    const fixture = await stagingFixture();
    const sourceBefore = await readFile(join(fixture.source, "capture.e57"));

    const staged = await stageUniversalIntakeDraft({
      sourcePath: fixture.source,
      outputDirectory: fixture.output,
      receipt: fixture.receipt,
      review: fixture.review,
    });

    expect(staged.outputDirectory).toBe(fixture.output);
    expect(staged.index.stagedAssetCount).toBe(1);
    expect(staged.index.files.map((file) => file.path)).toEqual([
      "evidence/admission-result.json",
      "evidence/admission-review.json",
      "evidence/exclusions.json",
      "evidence/intake-receipt.json",
      "manifest/foundry-ingest-manifest-v0.json",
      "source/capture.e57",
    ]);
    expect(staged.index.capabilities).toEqual({
      localStaging: "completed_verified",
      jobPlanning: "not_authorized",
      execution: "not_authorized",
      modelTraining: "not_authorized",
      signing: "not_authorized",
      publication: "not_authorized",
      promotion: "not_authorized",
    });
    expect(await readFile(join(fixture.output, "source", "capture.e57"))).toEqual(sourceBefore);
    expect(await readFile(join(fixture.source, "capture.e57"))).toEqual(sourceBefore);
    expect(await verifyUniversalIntakeStage(fixture.output)).toEqual(staged.index);
    expect(
      FoundryIntakeStagingIndexV0Schema.safeParse(
        JSON.parse((await readFile(join(fixture.output, "staging-index.json"))).toString("utf8")),
      ).success,
    ).toBe(true);
  });

  it("keeps the finished copy when something else is written beside it", async () => {
    const fixture = await stagingFixture();
    const sourceBytes = await readFile(join(fixture.source, "capture.e57"));
    disk.afterRename = async (target) => {
      await writeFile(join(target, "note.txt"), "left by somebody else");
    };

    const staged = await stageUniversalIntakeDraft({
      sourcePath: fixture.source,
      outputDirectory: fixture.output,
      receipt: fixture.receipt,
      review: fixture.review,
    });

    expect(disk.renameTargets).toEqual([fixture.output]);
    expect(staged.outputDirectory).toBe(fixture.output);
    expect(await readFile(join(fixture.output, "source", "capture.e57"))).toEqual(sourceBytes);
    expect(await readFile(join(fixture.output, "note.txt"), "utf8")).toBe("left by somebody else");
  });

  it("puts nothing in place when the copy is not right", async () => {
    const fixture = await stagingFixture();
    disk.afterOpen = async (path) => {
      if (basename(path) !== "staging-index.json") return;
      await writeFile(join(dirname(path), "stranger.txt"), "not part of the delivery");
    };

    await expect(
      stageUniversalIntakeDraft({
        sourcePath: fixture.source,
        outputDirectory: fixture.output,
        receipt: fixture.receipt,
        review: fixture.review,
      }),
    ).rejects.toThrow("Staged output file set does not match its exact index");

    expect(disk.renameTargets).toEqual([]);
    // Neither the output folder nor a .partial- folder is left beside the source.
    expect(await readdir(fixture.workspace)).toEqual([basename(fixture.source)]);
  });

  it("copies a delivery whose names begin with capitals and small letters", async () => {
    const names = ["DJI_0001.e57", "calibration.e57", "scan-1.e57", "scan_2.e57"];
    const fixture = await admittedScansFixture(names);

    const staged = await stageUniversalIntakeDraft({
      sourcePath: fixture.source,
      outputDirectory: fixture.output,
      receipt: fixture.receipt,
      review: fixture.review,
    });

    expect(await verifyUniversalIntakeStage(fixture.output)).toEqual(staged.index);
    const paths = staged.index.files.map((file) => file.path);
    expect(paths).toEqual([...paths].sort());
    expect(paths.filter((path) => path.startsWith("source/"))).toEqual(
      names.map((name) => `source/${name}`),
    );
  });

  it("checks twice the files with about twice the comparisons", async () => {
    const comparisonsFor = async (fileCount: number): Promise<number> => {
      const fixture = await admittedScansFixture(
        Array.from({ length: fileCount }, (_, index) => `scan-${String(index).padStart(3, "0")}.e57`),
      );
      await stageUniversalIntakeDraft({
        sourcePath: fixture.source,
        outputDirectory: fixture.output,
        receipt: fixture.receipt,
        review: fixture.review,
      });
      return countSomeCalls(() => verifyUniversalIntakeStage(fixture.output));
    };

    const forForty = await comparisonsFor(40);
    const forEighty = await comparisonsFor(80);

    expect(forForty).toBeGreaterThan(0);
    expect(forEighty / forForty).toBeLessThan(2.5);
  });

  it("rejects source-byte drift even when size and mtime are restored", async () => {
    const fixture = await stagingFixture();
    const original = await readFile(join(fixture.source, "capture.e57"));
    const changed = Buffer.from(original);
    changed[changed.length - 1] = changed[changed.length - 1] === 0x65 ? 0x66 : 0x65;
    await writeFile(join(fixture.source, "capture.e57"), changed);
    await utimes(join(fixture.source, "capture.e57"), FIXED_TIME, FIXED_TIME);

    await expect(
      stageUniversalIntakeDraft({
        sourcePath: fixture.source,
        outputDirectory: fixture.output,
        receipt: fixture.receipt,
        review: fixture.review,
      }),
    ).rejects.toThrow("Source bytes or tree changed after the reviewed intake receipt");
  });

  it("refuses output overlap and an existing output directory", async () => {
    const fixture = await stagingFixture();
    await expect(
      stageUniversalIntakeDraft({
        sourcePath: fixture.source,
        outputDirectory: join(fixture.source, "stage"),
        receipt: fixture.receipt,
        review: fixture.review,
      }),
    ).rejects.toThrow("Staging output must not overlap the source directory");

    await mkdir(fixture.output);
    await expect(
      stageUniversalIntakeDraft({
        sourcePath: fixture.source,
        outputDirectory: fixture.output,
        receipt: fixture.receipt,
        review: fixture.review,
      }),
    ).rejects.toThrow("Staging output already exists");
  });

  it("rejects source, destination, and verification aliases at the stage boundary", async () => {
    const fixture = await stagingFixture();
    const sourceAlias = join(fixture.workspace, "source-alias");
    await createDirectoryAlias(fixture.source, sourceAlias);

    await expect(
      stageUniversalIntakeDraft({
        sourcePath: sourceAlias,
        outputDirectory: fixture.output,
        receipt: fixture.receipt,
        review: fixture.review,
      }),
    ).rejects.toThrow("Staging source cannot be a symbolic link");
    await expect(
      stageUniversalIntakeDraft({
        sourcePath: fixture.source,
        outputDirectory: join(sourceAlias, "stage"),
        receipt: fixture.receipt,
        review: fixture.review,
      }),
    ).rejects.toThrow("Staging output must not overlap the source directory");

    await stageUniversalIntakeDraft({
      sourcePath: fixture.source,
      outputDirectory: fixture.output,
      receipt: fixture.receipt,
      review: fixture.review,
    });
    const outputAlias = join(fixture.workspace, "stage-alias");
    await createDirectoryAlias(fixture.output, outputAlias);
    await expect(verifyUniversalIntakeStage(outputAlias)).rejects.toThrow(
      "Staged output root must be a regular directory",
    );
  });

  it("binds every staging role to its canonical artifact path", async () => {
    const fixture = await stagingFixture();
    const staged = await stageUniversalIntakeDraft({
      sourcePath: fixture.source,
      outputDirectory: fixture.output,
      receipt: fixture.receipt,
      review: fixture.review,
    });
    const files = staged.index.files.map((file) => {
      if (file.path === "evidence/intake-receipt.json") {
        return { ...file, role: "admission_review" as const };
      }
      if (file.path === "evidence/admission-review.json") {
        return { ...file, role: "intake_receipt" as const };
      }
      return file;
    });
    const forged = withStagingDigest({ ...staged.index, files });

    expect(FoundryIntakeStagingIndexV0Schema.safeParse(forged).success).toBe(false);
  });

  it("rejects an indexed staged source outside the admitted manifest", async () => {
    const fixture = await stagingFixture();
    const staged = await stageUniversalIntakeDraft({
      sourcePath: fixture.source,
      outputDirectory: fixture.output,
      receipt: fixture.receipt,
      review: fixture.review,
    });
    const extraBytes = Buffer.from("not-admitted", "utf8");
    await writeFile(join(fixture.output, "source", "extra.bin"), extraBytes);
    const files = [
      ...staged.index.files,
      {
        path: "source/extra.bin",
        role: "staged_source" as const,
        sizeBytes: extraBytes.length,
        sha256: sha256Bytes(extraBytes),
      },
    ].sort((left, right) => compareCanonicalStrings(left.path, right.path));
    const forged = withStagingDigest({
      ...staged.index,
      stagedAssetCount: staged.index.stagedAssetCount + 1,
      indexedFileCount: staged.index.indexedFileCount + 1,
      totalBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
      files,
    });
    expect(FoundryIntakeStagingIndexV0Schema.safeParse(forged).success).toBe(true);
    await writeStageIndex(fixture.output, forged);

    await expect(verifyUniversalIntakeStage(fixture.output)).rejects.toThrow(
      "Staged source ledger does not exactly match the admitted manifest asset set",
    );
  });

  it("rejects a staged source under another name, though the count is right", async () => {
    const fixture = await stagingFixture();
    const staged = await stageUniversalIntakeDraft({
      sourcePath: fixture.source,
      outputDirectory: fixture.output,
      receipt: fixture.receipt,
      review: fixture.review,
    });
    const kept = staged.index.files.find((file) => file.role === "staged_source");
    if (kept === undefined) throw new Error("the stage holds no source");
    await rename(join(fixture.output, kept.path), join(fixture.output, "source", "stranger.bin"));
    const forged = withStagingDigest({
      ...staged.index,
      files: staged.index.files
        .map((file) => file === kept ? { ...file, path: "source/stranger.bin" } : file)
        .sort((left, right) => compareCanonicalStrings(left.path, right.path)),
    });
    expect(FoundryIntakeStagingIndexV0Schema.safeParse(forged).success).toBe(true);
    await writeStageIndex(fixture.output, forged);

    await expect(verifyUniversalIntakeStage(fixture.output)).rejects.toThrow(
      "Staged source ledger does not exactly match the admitted manifest asset set",
    );
  });

  it("rejects an exclusion ledger that diverges from the admission result", async () => {
    const fixture = await stagingFixture();
    const staged = await stageUniversalIntakeDraft({
      sourcePath: fixture.source,
      outputDirectory: fixture.output,
      receipt: fixture.receipt,
      review: fixture.review,
    });
    const exclusionsBytes = jsonBytes([]);
    await writeFile(join(fixture.output, "evidence", "exclusions.json"), exclusionsBytes);
    const forged = replaceIndexedFile(
      staged.index,
      "evidence/exclusions.json",
      exclusionsBytes,
    );
    await writeStageIndex(fixture.output, forged);

    await expect(verifyUniversalIntakeStage(fixture.output)).rejects.toThrow(
      "Staged exclusion ledger does not match the deterministic admission result",
    );
  });

  it("rejects self-digested result evidence not reproduced by receipt and review", async () => {
    const fixture = await stagingFixture();
    const staged = await stageUniversalIntakeDraft({
      sourcePath: fixture.source,
      outputDirectory: fixture.output,
      receipt: fixture.receipt,
      review: fixture.review,
    });
    const originalResult = JSON.parse(
      (await readFile(join(fixture.output, "evidence", "admission-result.json"))).toString("utf8"),
    ) as Record<string, unknown>;
    const { resultSha256: _resultSha256, ...originalPayload } = originalResult;
    const payload = FoundryIntakeAdmissionResultPayloadSchema.parse({
      ...originalPayload,
      exclusions: (originalPayload.exclusions as Array<Record<string, unknown>>).map(
        (exclusion) => ({ ...exclusion, rationale: "forged but self-digested rationale" }),
      ),
    });
    const forgedResult = {
      ...payload,
      resultSha256: computeFoundryIntakeAdmissionResultSha256(payload),
    };
    const resultBytes = jsonBytes(forgedResult);
    const exclusionsBytes = jsonBytes(forgedResult.exclusions);
    await Promise.all([
      writeFile(join(fixture.output, "evidence", "admission-result.json"), resultBytes),
      writeFile(join(fixture.output, "evidence", "exclusions.json"), exclusionsBytes),
    ]);
    let forgedIndex = replaceIndexedFile(
      { ...staged.index, resultSha256: forgedResult.resultSha256 },
      "evidence/admission-result.json",
      resultBytes,
    );
    forgedIndex = replaceIndexedFile(
      forgedIndex,
      "evidence/exclusions.json",
      exclusionsBytes,
    );
    await writeStageIndex(fixture.output, forgedIndex);

    await expect(verifyUniversalIntakeStage(fixture.output)).rejects.toThrow(
      "Staged admission evidence does not bind one receipt, review, result, and manifest",
    );
  });

  it("detects staged-source tampering", async () => {
    const fixture = await stagingFixture();
    await stageUniversalIntakeDraft({
      sourcePath: fixture.source,
      outputDirectory: fixture.output,
      receipt: fixture.receipt,
      review: fixture.review,
    });
    await writeFile(join(fixture.output, "source", "capture.e57"), "tampered");

    await expect(verifyUniversalIntakeStage(fixture.output)).rejects.toThrow(
      "Staged output file does not match its index",
    );
  });

  it("rejects an outside hardlink alias to any staged file", async () => {
    const fixture = await stagingFixture();
    await stageUniversalIntakeDraft({
      sourcePath: fixture.source,
      outputDirectory: fixture.output,
      receipt: fixture.receipt,
      review: fixture.review,
    });
    await link(
      join(fixture.output, "source", "capture.e57"),
      join(fixture.workspace, "outside-stage-alias.e57"),
    );

    await expect(verifyUniversalIntakeStage(fixture.output)).rejects.toThrow(
      "Staged output file must be one private regular file with no hardlink alias",
    );
  });

  it("rejects an outside hardlink alias to the staging index", async () => {
    const fixture = await stagingFixture();
    await stageUniversalIntakeDraft({
      sourcePath: fixture.source,
      outputDirectory: fixture.output,
      receipt: fixture.receipt,
      review: fixture.review,
    });
    await link(
      join(fixture.output, "staging-index.json"),
      join(fixture.workspace, "outside-index-alias.json"),
    );

    await expect(verifyUniversalIntakeStage(fixture.output)).rejects.toThrow(
      "Staging index must be one private regular file with no hardlink alias",
    );
  });
});
