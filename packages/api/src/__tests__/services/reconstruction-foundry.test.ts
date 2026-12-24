import {
  RECONSTRUCTION_QA_CHECK_KEYS,
  RECONSTRUCTION_QA_SCHEMA_VERSION,
  RECONSTRUCTION_RELEASE_SCHEMA_VERSION,
  ReconstructionQaReportSchema,
  ReconstructionReleaseAttestationMetadataSchema,
  ReconstructionReleaseChannelSchema,
  ReconstructionReleaseManifestSchema,
  ReconstructionReleasePublicationSchema,
  ReconstructionReleaseReviewSchema,
  computeReconstructionQaReportDigest,
  computeReconstructionReleaseDigest,
  computeReconstructionReleaseReviewDigest,
  type ReconstructionQaReportMaterial,
  type ReconstructionReleaseReviewMaterial,
} from "@omnitwin/types";
import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { Database } from "../../db/client.js";
import {
  reconstructionReleaseAttestations,
  reconstructionReleaseChannels,
  reconstructionReleasePublications,
  reconstructionReleaseQaRuns,
  reconstructionReleaseReviews,
  reconstructionReleases,
} from "../../db/schema.js";
import {
  buildReconstructionReleaseSigningPayload,
  buildActiveReconstructionReleaseDescriptor,
  currentReconstructionPublication,
  deriveReconstructionReleaseState,
  planReconstructionChannelTransition,
  reconstructionVisualEvidenceExistsInManifest,
  ReconstructionFoundryEligibilityError,
  ReconstructionFoundryRevisionConflictError,
  ReconstructionFoundryService,
} from "../../services/reconstruction-foundry.js";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const SHA_C = "c".repeat(64);
const SHA_D = "d".repeat(64);
const RELEASE_ID = "10000000-0000-4000-8000-000000000001";
const REVIEW_ID = "10000000-0000-4000-8000-000000000002";
const ACTOR_ID = "10000000-0000-4000-8000-000000000003";
const ATTESTATION_ID = "10000000-0000-4000-8000-000000000004";
const PUBLICATION_ID = "10000000-0000-4000-8000-000000000005";
const OTHER_RELEASE_ID = "10000000-0000-4000-8000-000000000006";
const OTHER_PUBLICATION_ID = "10000000-0000-4000-8000-000000000007";
const EVENT_ID = "10000000-0000-4000-8000-000000000008";
const QA_RUN_ID = "10000000-0000-4000-8000-000000000009";
const CHANNEL_ID = "10000000-0000-4000-8000-00000000000a";
const OTHER_ACTOR_ID = "10000000-0000-4000-8000-00000000000b";

function manifest() {
  const files = [
    {
      path: "manifest.json",
      sha256: SHA_A,
      sizeBytes: 512,
      mimeType: "application/json",
      role: "manifest" as const,
    },
    {
      path: "tiles/scan_000/equirect_512.webp",
      sha256: SHA_B,
      sizeBytes: 1024,
      mimeType: "image/webp",
      role: "imagery" as const,
    },
  ];
  return ReconstructionReleaseManifestSchema.parse({
    schemaVersion: RECONSTRUCTION_RELEASE_SCHEMA_VERSION,
    releaseKind: "venue_twin_v1",
    venueSlug: "trades-hall",
    releaseDigest: computeReconstructionReleaseDigest(files),
    sourceManifestSha256: SHA_A,
    files,
    fileCount: files.length,
    totalBytes: 1536,
    generatedAt: "2026-07-11T08:00:00.000Z",
  });
}

function publicReview() {
  const release = manifest();
  const material: ReconstructionReleaseReviewMaterial = {
    releaseId: RELEASE_ID,
    releaseDigest: release.releaseDigest,
    qaReportDigest: SHA_C,
    decision: "approved",
    targetExposure: "public",
    visualEvidence: [{
      label: "Fixed camera comparison",
      objectKey: "tiles/scan_000/equirect_512.webp",
      sha256: SHA_B,
    }],
    transformArtifactRef: { artifactId: "e57-to-three-v1", artifactDigest: SHA_C },
    sceneAuthorityMapRef: { artifactId: "scene-authority-v1", artifactDigest: SHA_D },
    note: "Exact fixed-camera evidence and authority references were reviewed.",
    idempotencyKey: "review:trades-hall:one",
    id: REVIEW_ID,
    reviewerUserId: ACTOR_ID,
    reviewerAuthority: "platform_admin",
    reviewedAt: "2026-07-11T08:10:00.000Z",
  };
  return ReconstructionReleaseReviewSchema.parse({
    ...material,
    reviewDigest: computeReconstructionReleaseReviewDigest(material),
  });
}

function verifiedAttestation() {
  const release = manifest();
  const review = publicReview();
  return ReconstructionReleaseAttestationMetadataSchema.parse({
    id: ATTESTATION_ID,
    releaseId: RELEASE_ID,
    releaseDigest: release.releaseDigest,
    qaReportDigest: SHA_C,
    reviewId: REVIEW_ID,
    reviewDigest: review.reviewDigest,
    format: "dsse_in_toto_v1",
    algorithm: "ed25519",
    keyId: "trusted-key",
    publicKeyFingerprint: SHA_A,
    statementSha256: SHA_B,
    envelopeSha256: SHA_C,
    r2Key: `candidates/trades-hall/${release.releaseDigest}/attestations/${SHA_C}.dsse.json`,
    verifiedAt: "2026-07-11T08:20:00.000Z",
    verifiedBy: ACTOR_ID,
  });
}

function publishedRelease() {
  const release = manifest();
  const review = publicReview();
  const prefix = `releases/sha256/${release.releaseDigest.slice(0, 2)}/${release.releaseDigest}`;
  return ReconstructionReleasePublicationSchema.parse({
    id: PUBLICATION_ID,
    releaseId: RELEASE_ID,
    releaseDigest: release.releaseDigest,
    qaReportDigest: SHA_C,
    reviewId: REVIEW_ID,
    reviewDigest: review.reviewDigest,
    attestationId: ATTESTATION_ID,
    attestationEnvelopeSha256: SHA_C,
    idempotencyKey: "publish:trades-hall:one",
    note: "Verified immutable public publication for this exact evidence epoch.",
    candidateR2Prefix: `candidates/trades-hall/${release.releaseDigest}`,
    publicR2Prefix: prefix,
    publicManifestR2Key: `${prefix}/manifest.json`,
    publicManifestUrl: `https://twin.venviewer.com/${prefix}/manifest.json`,
    manifestSha256: SHA_A,
    fileCount: release.fileCount,
    totalBytes: release.totalBytes,
    publishedBy: ACTOR_ID,
    publishedAt: "2026-07-11T08:21:00.000Z",
    verifiedAt: "2026-07-11T08:22:00.000Z",
  });
}

function qaReport() {
  const release = manifest();
  const material: ReconstructionQaReportMaterial = {
    schemaVersion: RECONSTRUCTION_QA_SCHEMA_VERSION,
    releaseDigest: release.releaseDigest,
    sourceManifestSha256: release.sourceManifestSha256,
    qaProfileVersion: "twin-qa.v1",
    qaProfileDigest: SHA_D,
    outcome: "passed",
    checks: RECONSTRUCTION_QA_CHECK_KEYS.map((checkKey) => ({
      checkKey,
      status: "passed",
      messageKey: `foundry.${checkKey}.passed`,
      evidence: [{ label: `${checkKey} evidence`, sha256: SHA_D }],
    })),
  };
  return ReconstructionQaReportSchema.parse({
    ...material,
    reportDigest: computeReconstructionQaReportDigest(material),
  });
}

function releaseRow(): typeof reconstructionReleases.$inferSelect {
  const release = manifest();
  const candidatePrefix = `candidates/trades-hall/${release.releaseDigest}`;
  return {
    id: RELEASE_ID,
    venueSlug: release.venueSlug,
    releaseKind: release.releaseKind,
    releaseDigest: release.releaseDigest,
    sourceManifestSha256: release.sourceManifestSha256,
    releaseManifestSha256: SHA_D,
    candidateBucket: "private-candidates",
    candidatePrefix,
    releaseManifestKey: `${candidatePrefix}/release-manifest.json`,
    fileCount: release.fileCount,
    totalBytes: release.totalBytes,
    manifestJson: release,
    idempotencyKey: "register:trades-hall:one",
    requestDigest: SHA_A,
    createdBy: ACTOR_ID,
    createdAt: new Date("2026-07-11T08:05:00.000Z"),
  };
}

function qaRunRow(): typeof reconstructionReleaseQaRuns.$inferSelect {
  const release = manifest();
  const report = qaReport();
  return {
    id: QA_RUN_ID,
    releaseId: RELEASE_ID,
    venueSlug: release.venueSlug,
    releaseKind: release.releaseKind,
    qaProfileVersion: report.qaProfileVersion,
    qaProfileDigest: report.qaProfileDigest,
    outcome: "passed",
    // The digest publicReview() names, which every later row repeats.
    reportDigest: SHA_C,
    reportKey: `candidates/trades-hall/${release.releaseDigest}/qa-report.json`,
    reportJson: report,
    createdAt: new Date("2026-07-11T08:06:00.000Z"),
  };
}

function reviewRow(): typeof reconstructionReleaseReviews.$inferSelect {
  const release = manifest();
  const review = publicReview();
  return {
    id: review.id,
    releaseId: review.releaseId,
    qaRunId: QA_RUN_ID,
    venueSlug: release.venueSlug,
    releaseKind: release.releaseKind,
    reviewerUserId: review.reviewerUserId,
    reviewerAuthority: "platform_admin",
    decision: review.decision,
    targetExposure: review.targetExposure,
    releaseDigest: review.releaseDigest,
    releaseManifestSha256: SHA_D,
    qaReportDigest: review.qaReportDigest,
    visualEvidence: review.visualEvidence,
    transformArtifactRefs: review.transformArtifactRef === null ? [] : [review.transformArtifactRef],
    sceneAuthorityRefs: review.sceneAuthorityMapRef === null ? [] : [review.sceneAuthorityMapRef],
    note: review.note,
    idempotencyKey: review.idempotencyKey,
    requestDigest: review.reviewDigest,
    reviewSequence: 1,
    supersedesReviewId: null,
    reviewedAt: new Date(review.reviewedAt),
  };
}

function attestationRow(): typeof reconstructionReleaseAttestations.$inferSelect {
  const release = manifest();
  const attestation = verifiedAttestation();
  return {
    id: attestation.id,
    releaseId: attestation.releaseId,
    venueSlug: release.venueSlug,
    releaseKind: release.releaseKind,
    attestationType: "in_toto_dsse_ed25519",
    releaseDigest: attestation.releaseDigest,
    qaReportDigest: attestation.qaReportDigest,
    reviewId: attestation.reviewId,
    reviewDigest: attestation.reviewDigest,
    keyId: attestation.keyId,
    publicKeyFingerprint: attestation.publicKeyFingerprint,
    statementSha256: attestation.statementSha256,
    envelopeSha256: attestation.envelopeSha256,
    r2Key: attestation.r2Key,
    idempotencyKey: "attest:trades-hall:one",
    requestDigest: SHA_A,
    verifiedBy: attestation.verifiedBy,
    verifiedAt: new Date(attestation.verifiedAt),
  };
}

function publicationRow(): typeof reconstructionReleasePublications.$inferSelect {
  const release = manifest();
  const publication = publishedRelease();
  return {
    id: publication.id,
    releaseId: publication.releaseId,
    venueSlug: release.venueSlug,
    releaseKind: release.releaseKind,
    releaseDigest: publication.releaseDigest,
    qaReportDigest: publication.qaReportDigest,
    reviewId: publication.reviewId,
    reviewDigest: publication.reviewDigest,
    attestationId: publication.attestationId,
    attestationEnvelopeSha256: publication.attestationEnvelopeSha256,
    idempotencyKey: publication.idempotencyKey,
    requestDigest: SHA_A,
    note: publication.note,
    candidatePrefix: publication.candidateR2Prefix,
    releaseBucket: "public-releases",
    releasePrefix: publication.publicR2Prefix,
    publicManifestKey: publication.publicManifestR2Key,
    publicBaseUrl: "https://twin.venviewer.com",
    manifestUrl: publication.publicManifestUrl,
    manifestSha256: publication.manifestSha256,
    verificationDigest: SHA_D,
    objectCount: publication.fileCount,
    totalBytes: publication.totalBytes,
    publishedBy: publication.publishedBy,
    publishedAt: new Date(publication.publishedAt),
    verifiedAt: new Date(publication.verifiedAt),
  };
}

/** The production pointer another operator put in place a moment before. */
function otherOperatorsChannelRow(): typeof reconstructionReleaseChannels.$inferSelect {
  const release = manifest();
  return {
    id: CHANNEL_ID,
    venueSlug: release.venueSlug,
    releaseKind: release.releaseKind,
    channel: "production",
    activeReleaseId: OTHER_RELEASE_ID,
    activeReleaseDigest: SHA_D,
    activePublicationId: OTHER_PUBLICATION_ID,
    revision: 1,
    updatedBy: OTHER_ACTOR_ID,
    updatedAt: new Date("2026-07-11T08:29:59.000Z"),
  };
}

interface StandInRead extends Promise<readonly object[]> {
  readonly where: () => StandInRead;
  readonly orderBy: () => StandInRead;
  readonly limit: () => StandInRead;
}

function standInRead(rows: readonly object[]): StandInRead {
  const read: StandInRead = Object.assign(Promise.resolve(rows), {
    where: () => read,
    orderBy: () => read,
    limit: () => read,
  });
  return read;
}

/**
 * A stand-in for the database, holding one published release and no production
 * channel. Its transaction loses the race: another operator's channel is in
 * place by the time it fails with the given error.
 */
function databaseLosingTheRace(failure: Error): Database {
  const rowsOf = new Map<object, readonly object[]>([
    [reconstructionReleases, [releaseRow()]],
    [reconstructionReleaseQaRuns, [qaRunRow()]],
    [reconstructionReleaseReviews, [reviewRow()]],
    [reconstructionReleaseAttestations, [attestationRow()]],
    [reconstructionReleasePublications, [publicationRow()]],
    [reconstructionReleaseChannels, []],
  ]);
  const standIn = {
    select: () => ({
      from: (table: object) => {
        const rows = rowsOf.get(table);
        if (rows === undefined) throw new Error("The stand-in holds no rows for this table");
        return standInRead(rows);
      },
    }),
    transaction: () => {
      rowsOf.set(reconstructionReleaseChannels, [otherOperatorsChannelRow()]);
      return Promise.reject(failure);
    },
  };
  return standIn as never as Database;
}

/** What drizzle throws when PostgreSQL refuses the new channel's row with this code. */
function refusedChannelInsert(code: string): DrizzleQueryError {
  return new DrizzleQueryError(
    "insert into reconstruction_release_channels",
    [],
    Object.assign(new Error("PostgreSQL refused the row"), { code }),
  );
}

/** Promotes the published release as the venue's first, and gives back what that is refused with. */
async function refusalOfFirstPromotion(failure: Error): Promise<unknown> {
  const service = new ReconstructionFoundryService({
    db: databaseLosingTheRace(failure),
    attestationVerifier: {
      verifyAndStoreAttestation: () => Promise.reject(new Error("A promotion stores no attestation")),
      reverifyStoredAttestation: () => Promise.resolve(),
    },
  });
  return service.promoteRelease({
    targetReleaseId: RELEASE_ID,
    targetReleaseDigest: manifest().releaseDigest,
    targetPublicationId: PUBLICATION_ID,
    expectedRevision: 0,
    expectedActiveReleaseId: null,
    idempotencyKey: "promote:trades-hall:first",
    reason: "Promote the exact approved and verified publication to production.",
  }, ACTOR_ID).then(
    () => { throw new Error("The promotion was expected to be refused"); },
    (error: unknown) => error,
  );
}

function supersedingPublicReview() {
  const original = publicReview();
  const material: ReconstructionReleaseReviewMaterial = {
    releaseId: original.releaseId,
    releaseDigest: original.releaseDigest,
    qaReportDigest: original.qaReportDigest,
    decision: original.decision,
    targetExposure: original.targetExposure,
    visualEvidence: original.visualEvidence,
    transformArtifactRef: original.transformArtifactRef,
    sceneAuthorityMapRef: original.sceneAuthorityMapRef,
    note: "A newer exact public approval supersedes the previous evidence epoch.",
    idempotencyKey: "review:trades-hall:two",
    id: OTHER_RELEASE_ID,
    reviewerUserId: ACTOR_ID,
    reviewerAuthority: "platform_admin",
    reviewedAt: "2026-07-11T09:10:00.000Z",
  };
  return ReconstructionReleaseReviewSchema.parse({
    ...material,
    reviewDigest: computeReconstructionReleaseReviewDigest(material),
  });
}

describe("Reconstruction Foundry evidence gates", () => {
  it("builds one deterministic, timestamp-free in-toto payload from persisted evidence", () => {
    const release = manifest();
    const review = publicReview();
    const input = {
      release: {
        id: RELEASE_ID,
        venueSlug: release.venueSlug,
        releaseKind: release.releaseKind,
        releaseDigest: release.releaseDigest,
        sourceManifestSha256: release.sourceManifestSha256,
        releaseManifestSha256: SHA_D,
      },
      qaReportDigest: SHA_C,
      review,
    };
    const first = buildReconstructionReleaseSigningPayload(input);
    const second = buildReconstructionReleaseSigningPayload(input);
    expect(second).toEqual(first);
    expect(Buffer.from(first.payloadBase64, "base64").toString("utf8")).toBe(first.payloadUtf8);
    expect(first.payloadByteLength).toBe(Buffer.byteLength(first.payloadUtf8, "utf8"));
    expect(first.statement.predicate.reviewDigest).toBe(review.reviewDigest);
    expect("signedAt" in first).toBe(false);
    expect("statementCreatedAt" in first.statement.predicate).toBe(false);
  });

  it("rejects typed visual evidence that is absent or digest-mismatched in the manifest", () => {
    const release = manifest();
    const evidence = publicReview().visualEvidence;
    expect(reconstructionVisualEvidenceExistsInManifest(release, evidence)).toBe(true);
    expect(reconstructionVisualEvidenceExistsInManifest(release, [{
      ...evidence[0]!,
      sha256: SHA_D,
    }])).toBe(false);
    expect(reconstructionVisualEvidenceExistsInManifest(release, [{
      ...evidence[0]!,
      objectKey: "evidence/not-in-release.png",
    }])).toBe(false);
  });

  it("derives state only from the latest exact evidence epoch", () => {
    const review = publicReview();
    const attestation = verifiedAttestation();
    const publication = publishedRelease();
    const base = {
      qaOutcome: "passed" as const,
      latestReview: review,
      matchingAttestation: null,
      matchingPublication: null,
      productionChannel: null,
      releaseId: RELEASE_ID,
    };
    expect(deriveReconstructionReleaseState({ ...base, latestReview: null })).toBe("awaiting_review");
    expect(deriveReconstructionReleaseState(base)).toBe("awaiting_attestation");
    expect(deriveReconstructionReleaseState({
      ...base,
      matchingAttestation: attestation,
    })).toBe("ready_to_publish");
    expect(deriveReconstructionReleaseState({
      ...base,
      matchingAttestation: attestation,
      matchingPublication: publication,
    })).toBe("published");
  });

  it("treats a publication as current only for its exact review and attestation epoch", () => {
    const publication = publishedRelease();
    const review = publicReview();
    const attestation = verifiedAttestation();
    expect(currentReconstructionPublication(publication, review, attestation)).toEqual(publication);
    expect(currentReconstructionPublication(
      publication,
      supersedingPublicReview(),
      attestation,
    )).toBeNull();
    expect(currentReconstructionPublication(publication, review, {
      ...attestation,
      id: OTHER_PUBLICATION_ID,
    })).toBeNull();
  });

  it("plans initial promotion, rejects stale CAS, and returns exact idempotent retries", () => {
    const release = manifest();
    const request = {
      targetReleaseId: RELEASE_ID,
      targetReleaseDigest: release.releaseDigest,
      targetPublicationId: PUBLICATION_ID,
      expectedRevision: 0,
      expectedActiveReleaseId: null,
      idempotencyKey: "promote:trades-hall:one",
      reason: "Promote the exact approved and verified publication to production.",
    } as const;
    const target = {
      venueSlug: release.venueSlug,
      releaseKind: release.releaseKind,
      releaseId: RELEASE_ID,
      releaseDigest: release.releaseDigest,
      publicationId: PUBLICATION_ID,
    };
    const initial = planReconstructionChannelTransition({
      action: "promote",
      request,
      requestDigest: SHA_D,
      actorUserId: ACTOR_ID,
      target,
      targetEligible: true,
      currentChannel: null,
      idempotent: null,
      rollbackTargetWasActive: false,
      eventId: EVENT_ID,
      updatedAt: "2026-07-11T08:30:00.000Z",
    });
    expect(initial.kind).toBe("advance");
    if (initial.kind !== "advance") throw new Error("expected an advancing transition");
    expect(initial.channel.revision).toBe(1);
    expect(initial.event.fromReleaseId).toBeNull();
    expect(() => planReconstructionChannelTransition({
      action: "promote",
      request,
      requestDigest: SHA_D,
      actorUserId: ACTOR_ID,
      target,
      targetEligible: true,
      currentChannel: initial.channel,
      idempotent: null,
      rollbackTargetWasActive: false,
      eventId: EVENT_ID,
      updatedAt: "2026-07-11T08:31:00.000Z",
    })).toThrow(ReconstructionFoundryRevisionConflictError);
    const retry = planReconstructionChannelTransition({
      action: "promote",
      request,
      requestDigest: SHA_D,
      actorUserId: ACTOR_ID,
      target,
      targetEligible: false,
      currentChannel: initial.channel,
      idempotent: { event: initial.event, requestDigest: SHA_D },
      rollbackTargetWasActive: false,
      eventId: EVENT_ID,
      updatedAt: "2026-07-11T08:32:00.000Z",
    });
    expect(retry).toEqual({ kind: "idempotent", event: initial.event });
  });

  it("rejects rollback targets that were never active and revalidates eligibility", () => {
    const release = manifest();
    const current = ReconstructionReleaseChannelSchema.parse({
      venueSlug: release.venueSlug,
      releaseKind: release.releaseKind,
      channel: "production",
      activeReleaseId: OTHER_RELEASE_ID,
      activeReleaseDigest: SHA_D,
      activePublicationId: OTHER_PUBLICATION_ID,
      revision: 2,
      updatedBy: ACTOR_ID,
      updatedAt: "2026-07-11T09:00:00.000Z",
    });
    const request = {
      targetReleaseId: RELEASE_ID,
      targetReleaseDigest: release.releaseDigest,
      targetPublicationId: PUBLICATION_ID,
      expectedRevision: 2,
      expectedActiveReleaseId: OTHER_RELEASE_ID,
      idempotencyKey: "rollback:trades-hall:one",
      reason: "Roll back to the previously verified immutable release publication.",
    } as const;
    const base = {
      action: "rollback" as const,
      request,
      requestDigest: SHA_C,
      actorUserId: ACTOR_ID,
      target: {
        venueSlug: release.venueSlug,
        releaseKind: release.releaseKind,
        releaseId: RELEASE_ID,
        releaseDigest: release.releaseDigest,
        publicationId: PUBLICATION_ID,
      },
      currentChannel: current,
      idempotent: null,
      eventId: EVENT_ID,
      updatedAt: "2026-07-11T09:05:00.000Z",
    };
    expect(() => planReconstructionChannelTransition({
      ...base,
      targetEligible: true,
      rollbackTargetWasActive: false,
    })).toThrow(ReconstructionFoundryEligibilityError);
    expect(() => planReconstructionChannelTransition({
      ...base,
      targetEligible: false,
      rollbackTargetWasActive: true,
    })).toThrow(ReconstructionFoundryEligibilityError);
  });

  it("builds the public active descriptor only for an exact eligible pointer", () => {
    const release = manifest();
    const publication = publishedRelease();
    const channel = ReconstructionReleaseChannelSchema.parse({
      venueSlug: release.venueSlug,
      releaseKind: release.releaseKind,
      channel: "production",
      activeReleaseId: RELEASE_ID,
      activeReleaseDigest: release.releaseDigest,
      activePublicationId: PUBLICATION_ID,
      revision: 3,
      updatedBy: ACTOR_ID,
      updatedAt: "2026-07-11T09:20:00.000Z",
    });
    const input = {
      requestedVenueSlug: release.venueSlug,
      requestedReleaseKind: release.releaseKind,
      eligible: true,
      channel,
      release: {
        id: RELEASE_ID,
        venueSlug: release.venueSlug,
        releaseKind: release.releaseKind,
        releaseDigest: release.releaseDigest,
      },
      publication,
      publicBaseUrl: publication.publicManifestUrl.replace(/\/manifest\.json$/u, ""),
    };
    expect(buildActiveReconstructionReleaseDescriptor(input)).toMatchObject({
      releaseId: RELEASE_ID,
      publicationId: PUBLICATION_ID,
      channelRevision: 3,
    });
    expect(() => buildActiveReconstructionReleaseDescriptor({
      ...input,
      eligible: false,
    })).toThrow(ReconstructionFoundryEligibilityError);
    expect(() => buildActiveReconstructionReleaseDescriptor({
      ...input,
      channel: { ...channel, activePublicationId: OTHER_PUBLICATION_ID },
    })).toThrow(ReconstructionFoundryEligibilityError);
  });
});

describe("two operators promoting a venue's first release at once", () => {
  it("tells the second of two first promotions which release is live", async () => {
    const refusal = await refusalOfFirstPromotion(refusedChannelInsert("23505"));
    expect(refusal).toBeInstanceOf(ReconstructionFoundryRevisionConflictError);
    expect(refusal).toMatchObject({ currentRevision: 1, currentReleaseId: OTHER_RELEASE_ID });
  });

  it("passes a refusal of its own on as it was", async () => {
    const refusal = new ReconstructionFoundryEligibilityError("The publication is no longer eligible.");
    expect(await refusalOfFirstPromotion(refusal)).toBe(refusal);
  });

  it("passes any other database failure on as it was", async () => {
    const failure = refusedChannelInsert("23503");
    expect(await refusalOfFirstPromotion(failure)).toBe(failure);
  });
});
