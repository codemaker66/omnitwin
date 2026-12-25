import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FOUNDRY_INTAKE_ADMISSION_CAPABILITIES,
  FOUNDRY_INTAKE_ADMISSION_REVIEW_V0,
  FOUNDRY_INTAKE_EXCLUSION_REASONS,
  FoundryIntakeAdmissionResultV0Schema,
  FoundryIntakeAdmissionReviewPayloadSchema,
  finalizeFoundryIntakeAdmissionReview,
  type FoundryIntakeAdmissionReviewPayload,
} from "@omnitwin/types";
import { FoundryIntegrityError } from "../errors.js";
import { receiptSaysXbin } from "../intake-admission-rules.js";
import { admitUniversalIntakeReceipt } from "../intake-admission.js";
import { inspectUniversalIntake, type FoundryUniversalIntakeReceipt } from "../intake-receipt.js";

type FoundryIntakeExclusionReason = (typeof FOUNDRY_INTAKE_EXCLUSION_REASONS)[number];

const cleanup: string[] = [];
const REVIEWED_AT = "2026-07-13T12:00:00.000Z";

afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function receiptFixture(
  extraFiles: ReadonlyArray<readonly [name: string, contents: Uint8Array]> = [],
): Promise<FoundryUniversalIntakeReceipt> {
  const root = await mkdtemp(join(tmpdir(), "foundry-admission-"));
  cleanup.push(root);
  const files = new Map<string, Uint8Array | string>([
    ["capture.e57", Buffer.from("ASTM-E57\0fixture", "ascii")],
    ["model.xbin", Buffer.from("XBAGfixture", "ascii")],
    ["view.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xd9])],
    ...extraFiles,
  ]);
  for (const [name, contents] of files) {
    const path = join(root, name);
    await writeFile(path, contents);
    await utimes(path, new Date(REVIEWED_AT), new Date(REVIEWED_AT));
  }
  return inspectUniversalIntake(root);
}

const TWO_EXACT_COPIES = [
  ["copy-a.e57", Buffer.from("ASTM-E57\0the same scan", "ascii")],
  ["copy-b.e57", Buffer.from("ASTM-E57\0the same scan", "ascii")],
] as const;

/** The code and the sentence of the refusal, or null when nothing is refused. */
function refusalOf(admit: () => unknown): { code: string; message: string } | null {
  try {
    admit();
    return null;
  } catch (error: unknown) {
    if (!(error instanceof FoundryIntegrityError)) throw error;
    return { code: error.code, message: error.message };
  }
}

function admittedAsset(
  receipt: FoundryUniversalIntakeReceipt,
  path: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const file = receipt.files.find((candidate) => candidate.path === path);
  if (file === undefined) throw new Error(`missing fixture file: ${path}`);
  const inputType = file.detection.candidates[0]?.inputType;
  if (inputType === undefined) throw new Error(`fixture has no detected type: ${path}`);
  return {
    id: path.replaceAll(".", "-"),
    sourceRootId: "drop-root",
    relativePath: path,
    inputType,
    mediaType: "application/octet-stream",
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
      restrictions: ["Rights review is required before processing."],
    },
    provenanceClass: "captured",
    evidenceKinds: [],
    inspection: {
      geometryValue: "unknown",
      appearanceValue: "unknown",
      calibrationValue: "unknown",
      scaleValue: "unknown",
      metadataKeys: [],
      decisiveNextTest: "Run the approved format-aware read-only inspector.",
    },
    notes: [],
    ...overrides,
  };
}

function reviewPayload(
  receipt: FoundryUniversalIntakeReceipt,
  admittedPath = "capture.e57",
  assetOverrides: Record<string, unknown> = {},
  exclusionReasons: ReadonlyMap<string, FoundryIntakeExclusionReason> = new Map(),
): FoundryIntakeAdmissionReviewPayload {
  const decisions = receipt.files.map((file) =>
    file.path === admittedPath
      ? {
          action: "admit" as const,
          path: file.path,
          classification: {
            method: "accepted_detector_candidate" as const,
            rationale: "The operator accepts the bounded signature candidate for draft admission.",
            evidenceReferences: ["intake-receipt:bounded-signature"],
          },
          asset: admittedAsset(receipt, file.path, assetOverrides),
        }
      : {
          action: "exclude" as const,
          path: file.path,
          reason: exclusionReasons.get(file.path) ?? ("operator_rejected" as const),
          rationale: "This file remains outside the draft manifest pending separate review.",
        },
  );
  return FoundryIntakeAdmissionReviewPayloadSchema.parse({
    schemaVersion: FOUNDRY_INTAKE_ADMISSION_REVIEW_V0,
    receiptSha256: receipt.receiptSha256,
    projectId: "admission-fixture",
    reviewedAt: REVIEWED_AT,
    reviewedBy: "operator-fixture",
    sourceRoot: {
      id: "drop-root",
      kind: "local_directory",
      displayName: "Operator drop",
      locationRedacted: "LOCAL_DROP/[redacted]",
      caseSensitivity: "insensitive",
      readOnly: true,
    },
    coordinateFrames: [],
    transforms: [],
    decisions,
    provenanceEdges: [],
    generatedRegions: [],
    legalReviewState: "requires_review",
    sourceMutationPermitted: false,
    authority: "none",
    capabilities: FOUNDRY_INTAKE_ADMISSION_CAPABILITIES,
  });
}

describe("universal intake admission", () => {
  it("binds an all-path review to a deterministic, non-authoritative draft manifest", async () => {
    const receipt = await receiptFixture();
    const review = finalizeFoundryIntakeAdmissionReview(reviewPayload(receipt));

    const first = admitUniversalIntakeReceipt(receipt, review);
    const second = admitUniversalIntakeReceipt(receipt, review);

    expect(second).toEqual(first);
    expect(first.receiptSha256).toBe(receipt.receiptSha256);
    expect(first.reviewSha256).toBe(review.reviewSha256);
    expect(first.manifest.assets.map((asset) => asset.relativePath)).toEqual(["capture.e57"]);
    expect(first.exclusions.map((decision) => decision.path)).toEqual(["model.xbin", "view.jpg"]);
    expect(first.manifest.legalReviewState).toBe("requires_review");
    expect(first.manifest.sourceMutationPermitted).toBe(false);
    expect(first.authority).toBe("none");
    expect(first.capabilities).toEqual(FOUNDRY_INTAKE_ADMISSION_CAPABILITIES);
    expect(first.manifestSha256).toMatch(/^sha256:[a-f0-9]{64}$/u);
    expect(first.resultSha256).toMatch(/^sha256:[a-f0-9]{64}$/u);
  });

  it("rejects a review bound to another receipt", async () => {
    const receipt = await receiptFixture();
    const payload = reviewPayload(receipt);
    const review = finalizeFoundryIntakeAdmissionReview({
      ...payload,
      receiptSha256: "0".repeat(64),
    });

    expect(() => admitUniversalIntakeReceipt(receipt, review)).toThrow(
      "Admission review does not bind the supplied intake receipt",
    );
  });

  it("rejects byte identity drift even when the review is internally self-consistent", async () => {
    const receipt = await receiptFixture();
    const file = receipt.files.find((candidate) => candidate.path === "capture.e57");
    if (file === undefined) throw new Error("missing capture fixture");
    const review = finalizeFoundryIntakeAdmissionReview(
      reviewPayload(receipt, "capture.e57", { sizeBytes: file.sizeBytes + 1 }),
    );

    expect(() => admitUniversalIntakeReceipt(receipt, review)).toThrow(
      "Admitted asset bytes do not match the receipt",
    );
  });

  it("requires an explicit evidence-backed override for a non-candidate type", async () => {
    const receipt = await receiptFixture();
    const mismatched = finalizeFoundryIntakeAdmissionReview(
      reviewPayload(receipt, "capture.e57", { inputType: "obj" }),
    );
    expect(() => admitUniversalIntakeReceipt(receipt, mismatched)).toThrow(
      "Selected input type was not a detector candidate",
    );

    const payload = reviewPayload(receipt, "capture.e57", { inputType: "obj" });
    const decisions = payload.decisions.map((decision) =>
      decision.action === "admit"
        ? {
            ...decision,
            classification: {
              method: "operator_override" as const,
              rationale: "A separate parser report identifies this payload as OBJ.",
              evidenceReferences: ["parser-report:sha256:fixture"],
            },
          }
        : decision,
    );
    const overridden = finalizeFoundryIntakeAdmissionReview({ ...payload, decisions });
    expect(admitUniversalIntakeReceipt(receipt, overridden).manifest.assets[0]?.inputType).toBe(
      "obj",
    );
  });

  it("keeps XGRIDS raw payloads technically blocked", async () => {
    const receipt = await receiptFixture();
    const direct = finalizeFoundryIntakeAdmissionReview(reviewPayload(receipt, "model.xbin"));
    expect(() => admitUniversalIntakeReceipt(receipt, direct)).toThrow(
      "Proprietary raw payload must remain metadata-only or technically blocked",
    );

    const blocked = finalizeFoundryIntakeAdmissionReview(
      reviewPayload(receipt, "model.xbin", {
        captureState: "reference",
        accessState: "blocked_technical",
      }),
    );
    expect(admitUniversalIntakeReceipt(receipt, blocked).manifest.assets[0]).toMatchObject({
      inputType: "xgrids_xbin",
      accessState: "blocked_technical",
    });
  });

  it.each([
    { says: "its first bytes and its name", path: "model.xbin", accessState: "direct" },
    { says: "its first bytes and its name", path: "model.xbin", accessState: "metadata_only" },
    { says: "its first bytes", path: "renamed.ply", accessState: "direct" },
    { says: "its first bytes", path: "renamed.ply", accessState: "metadata_only" },
    { says: "its name", path: "other.xbin", accessState: "direct" },
    { says: "its name", path: "other.xbin", accessState: "metadata_only" },
  ])(
    "does not let an override hide a raw XGRIDS file: $path by $says, $accessState",
    async ({ path, accessState }) => {
      const receipt = await receiptFixture([
        ["other.xbin", Buffer.from("not the magic", "ascii")],
        ["renamed.ply", Buffer.from("XBAGfixture", "ascii")],
      ]);
      const payload = reviewPayload(receipt, path, {
        inputType: "obj",
        captureState: "reference",
        accessState,
      });
      const review = finalizeFoundryIntakeAdmissionReview({
        ...payload,
        decisions: payload.decisions.map((decision) =>
          decision.action === "admit"
            ? {
                ...decision,
                classification: {
                  method: "operator_override" as const,
                  rationale: "A separate parser report identifies this payload as OBJ.",
                  evidenceReferences: ["parser-report:sha256:fixture"],
                },
              }
            : decision,
        ),
      });

      expect(refusalOf(() => admitUniversalIntakeReceipt(receipt, review))).toEqual({
        code: "INTAKE_ADMISSION_XBIN_CANNOT_BE_RELABELLED",
        message: `Raw XGRIDS payload cannot be admitted as another format: ${path}`,
      });
    },
  );

  it("does not let the detector's second guess hide a raw XGRIDS file", async () => {
    const receipt = await receiptFixture([["renamed.ply", Buffer.from("XBAGfixture", "ascii")]]);
    const review = finalizeFoundryIntakeAdmissionReview(
      reviewPayload(receipt, "renamed.ply", { inputType: "ply_point_cloud" }),
    );

    expect(refusalOf(() => admitUniversalIntakeReceipt(receipt, review))).toEqual({
      code: "INTAKE_ADMISSION_XBIN_CANNOT_BE_RELABELLED",
      message: "Raw XGRIDS payload cannot be admitted as another format: renamed.ply",
    });
  });

  // Today's detector goes by the same bytes and the same name, so a whole receipt
  // cannot show that each sign is enough by itself.
  it.each([
    { sign: "the detector", path: "payload.dat", magicHex: "00", detected: true },
    { sign: "the first bytes", path: "payload.dat", magicHex: "5842414700", detected: false },
    { sign: "the name", path: "PAYLOAD.XBIN", magicHex: "00", detected: false },
  ])("knows a raw XGRIDS file by $sign alone", async ({ path, magicHex, detected }) => {
    const receipt = await receiptFixture();
    const [xbin, other] = ["model.xbin", "capture.e57"].map((name) =>
      receipt.files.find((file) => file.path === name),
    );
    if (xbin === undefined || other === undefined) throw new Error("missing fixture file");

    expect(receiptSaysXbin(xbin)).toBe(true);
    expect(receiptSaysXbin(other)).toBe(false);
    expect(
      receiptSaysXbin({
        path,
        detection: detected ? xbin.detection : other.detection,
        inspection: { ...other.inspection, magicHex },
      }),
    ).toBe(true);
  });

  it("refuses an exclusion as a duplicate when no other file is the same", async () => {
    const receipt = await receiptFixture();
    const review = finalizeFoundryIntakeAdmissionReview(
      reviewPayload(receipt, "capture.e57", {}, new Map([["view.jpg", "duplicate_content"]])),
    );

    expect(refusalOf(() => admitUniversalIntakeReceipt(receipt, review))).toEqual({
      code: "INTAKE_ADMISSION_FALSE_DUPLICATE_EXCLUSION",
      message:
        "Excluded as a duplicate, but this receipt records no exact copy of it: view.jpg",
    });
  });

  it("refuses it when no copy is kept either", async () => {
    const receipt = await receiptFixture(TWO_EXACT_COPIES);
    const review = finalizeFoundryIntakeAdmissionReview(
      reviewPayload(
        receipt,
        "capture.e57",
        {},
        new Map([
          ["copy-a.e57", "duplicate_content"],
          ["copy-b.e57", "operator_rejected"],
        ]),
      ),
    );

    expect(refusalOf(() => admitUniversalIntakeReceipt(receipt, review))).toEqual({
      code: "INTAKE_ADMISSION_DUPLICATE_SOURCE_NOT_ADMITTED",
      message: "Excluded as a duplicate, but no exact copy of it is admitted: copy-a.e57",
    });
  });

  it("accepts it when a copy is kept", async () => {
    const receipt = await receiptFixture(TWO_EXACT_COPIES);
    const review = finalizeFoundryIntakeAdmissionReview(
      reviewPayload(receipt, "copy-b.e57", {}, new Map([["copy-a.e57", "duplicate_content"]])),
    );

    const result = admitUniversalIntakeReceipt(receipt, review);

    expect(result.manifest.assets.map((asset) => asset.relativePath)).toEqual(["copy-b.e57"]);
    expect(result.exclusions).toContainEqual(
      expect.objectContaining({ path: "copy-a.e57", reason: "duplicate_content" }),
    );
  });

  it("detects review and result tampering", async () => {
    const receipt = await receiptFixture();
    const review = finalizeFoundryIntakeAdmissionReview(reviewPayload(receipt));
    expect(
      FoundryIntakeAdmissionReviewPayloadSchema.safeParse({
        ...review,
        reviewSha256: undefined,
      }).success,
    ).toBe(false);
    expect(() => admitUniversalIntakeReceipt(receipt, { ...review, reviewedBy: "tampered" })).toThrow(
      "Intake admission review is invalid",
    );
    const result = admitUniversalIntakeReceipt(receipt, review);
    expect(
      FoundryIntakeAdmissionResultV0Schema.safeParse({
        ...result,
        manifestSha256: `sha256:${"f".repeat(64)}`,
      }).success,
    ).toBe(false);
  });
});
