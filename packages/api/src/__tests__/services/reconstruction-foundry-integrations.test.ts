import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { Readable } from "node:stream";
import {
  dssePreAuthenticationEncoding,
  type CandidateGetResult,
  type CandidateObjectStore,
} from "@omnitwin/reconstruction-foundry";
import {
  RECONSTRUCTION_RELEASE_SCHEMA_VERSION,
  ReconstructionReleaseAttestationMetadataSchema,
  ReconstructionReleaseManifestSchema,
  ReconstructionReleaseReviewSchema,
  computeReconstructionReleaseDigest,
  computeReconstructionReleaseReviewDigest,
  type ReconstructionReleaseAttestationMetadata,
  type ReconstructionReleaseReviewMaterial,
} from "@omnitwin/types";
import { describe, expect, it, vi } from "vitest";
import {
  buildReconstructionReleaseSigningPayload,
  callFoundryProvider,
  ReconstructionFoundryEvidenceError,
  ReconstructionFoundryProviderError,
} from "../../services/reconstruction-foundry.js";
import {
  attestationVerifier,
  mapWithConcurrency,
  trustedKeys,
} from "../../services/reconstruction-foundry-integrations.js";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const SHA_C = "c".repeat(64);
const SHA_D = "d".repeat(64);
const RELEASE_ID = "10000000-0000-4000-8000-000000000001";
const REVIEW_ID = "10000000-0000-4000-8000-000000000002";
const ACTOR_ID = "10000000-0000-4000-8000-000000000003";
const ATTESTATION_ID = "10000000-0000-4000-8000-000000000004";

const KEY_A = { id: "key-a", ...generateKeyPairSync("ed25519") };
const KEY_B = { id: "key-b", ...generateKeyPairSync("ed25519") };

/** What the operator is told when a stored signature no longer holds. */
const NO_LONGER_VERIFIES =
  "The stored detached attestation no longer verifies against the current trusted-key set.";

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

function signingPayload() {
  const release = manifest();
  return buildReconstructionReleaseSigningPayload({
    release: {
      id: RELEASE_ID,
      venueSlug: release.venueSlug,
      releaseKind: release.releaseKind,
      releaseDigest: release.releaseDigest,
      sourceManifestSha256: release.sourceManifestSha256,
      releaseManifestSha256: SHA_D,
    },
    qaReportDigest: SHA_C,
    review: publicReview(),
  });
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function spkiDer(publicKey: KeyObject): Buffer {
  return publicKey.export({ format: "der", type: "spki" });
}

/** The trusted set as the server reads it from its settings. */
function trusting(...keys: readonly (typeof KEY_A)[]) {
  const trusted = trustedKeys(JSON.stringify(Object.fromEntries(
    keys.map((key) => [key.id, spkiDer(key.publicKey).toString("base64")]),
  )));
  if (trusted === null) throw new Error("The trusted set was expected to be read");
  return trusted;
}

/** The bytes in storage of a release signed with this key. */
function envelopeSignedWith(key: typeof KEY_A): Buffer {
  const payload = signingPayload();
  const bytes = Buffer.from(payload.payloadUtf8, "utf8");
  const signature = sign(
    null,
    dssePreAuthenticationEncoding(payload.payloadType, bytes),
    key.privateKey,
  );
  return Buffer.from(JSON.stringify({
    payloadType: payload.payloadType,
    payload: payload.payloadBase64,
    signatures: [{ keyid: key.id, sig: signature.toString("base64") }],
  }), "utf8");
}

/** The record of a release signed with key A, whose stored bytes had this digest. */
function signedWithKeyA(envelopeSha256: string): ReconstructionReleaseAttestationMetadata {
  const release = manifest();
  return ReconstructionReleaseAttestationMetadataSchema.parse({
    id: ATTESTATION_ID,
    releaseId: RELEASE_ID,
    releaseDigest: release.releaseDigest,
    qaReportDigest: SHA_C,
    reviewId: REVIEW_ID,
    reviewDigest: publicReview().reviewDigest,
    format: "dsse_in_toto_v1",
    algorithm: "ed25519",
    keyId: KEY_A.id,
    publicKeyFingerprint: sha256(spkiDer(KEY_A.publicKey)),
    statementSha256: signingPayload().payloadSha256,
    envelopeSha256,
    r2Key: `candidates/trades-hall/${release.releaseDigest}/attestations/${envelopeSha256}.dsse.json`,
    verifiedAt: "2026-07-11T08:20:00.000Z",
    verifiedBy: ACTOR_ID,
  });
}

/** A private store in memory that answers every key with the one thing it holds. */
function storeAnswering(answer: () => Promise<CandidateGetResult>) {
  const get = vi.fn<CandidateObjectStore["get"]>(answer);
  const store: CandidateObjectStore = {
    get,
    putIfAbsent: () => Promise.reject(new Error("Checking a stored signature writes nothing")),
  };
  return { store, get };
}

function storeHolding(bytes: Buffer, announced: number | null = bytes.byteLength) {
  return storeAnswering(() => Promise.resolve({
    contentLength: announced,
    body: Readable.from([bytes]),
  }));
}

/**
 * Checks a stored signature the way publishing and promoting do, and gives back
 * what the operator is refused with and the reason underneath it.
 */
async function refusalOf(
  store: CandidateObjectStore,
  trusted: ReturnType<typeof trusting>,
  metadata: ReconstructionReleaseAttestationMetadata,
): Promise<{ readonly told: unknown; readonly reason: unknown }> {
  const verifier = attestationVerifier(store, trusted);
  let reason: unknown;
  return callFoundryProvider(
    "Current attestation trust verification",
    NO_LONGER_VERIFIES,
    () => verifier.reverifyStoredAttestation({ signingPayload: signingPayload(), metadata })
      .catch((error: unknown) => {
        reason = error;
        throw error;
      }),
  ).then(
    () => { throw new Error("The stored signature was expected to be refused"); },
    (told: unknown) => ({ told, reason }),
  );
}

describe("checking a stored signature again", () => {
  it("still accepts a release signed with a key we trust", async () => {
    const envelope = envelopeSignedWith(KEY_A);
    const verifier = attestationVerifier(storeHolding(envelope).store, trusting(KEY_A, KEY_B));
    await expect(callFoundryProvider(
      "Current attestation trust verification",
      NO_LONGER_VERIFIES,
      () => verifier.reverifyStoredAttestation({
        signingPayload: signingPayload(),
        metadata: signedWithKeyA(sha256(envelope)),
      }),
    )).resolves.toBeUndefined();
  });

  it.each([
    ["taken out of the set", trusting(KEY_B)],
    ["replaced under the same name", trusting({ ...KEY_B, id: KEY_A.id })],
  ])("says a key we no longer trust is a conflict, and asks storage nothing: %s", async (_, trusted) => {
    const envelope = envelopeSignedWith(KEY_A);
    const { store, get } = storeHolding(envelope);
    const { told, reason } = await refusalOf(store, trusted, signedWithKeyA(sha256(envelope)));
    expect(told).toBeInstanceOf(ReconstructionFoundryEvidenceError);
    expect(told).toHaveProperty("message", NO_LONGER_VERIFIES);
    expect(reason).toHaveProperty("code", "ATTESTATION_KEY_UNTRUSTED");
    expect(get).not.toHaveBeenCalled();
  });

  it("says a stored signature that has changed is a conflict", async () => {
    const envelope = envelopeSignedWith(KEY_A);
    const altered = Buffer.from(envelope);
    altered.writeUInt8(altered.readUInt8(altered.byteLength - 1) ^ 1, altered.byteLength - 1);
    const notJson = Buffer.from("this is no signature", "utf8");
    const noEnvelope = Buffer.from(JSON.stringify({ signed: true }), "utf8");
    const byAnotherKey = envelopeSignedWith(KEY_B);
    const tooLarge = Buffer.alloc(4 * 1024 * 1024 + 1, " ");
    const changed = [
      {
        what: "one byte altered",
        store: storeHolding(altered).store,
        recorded: sha256(envelope),
        code: "PRIVATE_OBJECT_DIGEST_MISMATCH",
      },
      {
        what: "not JSON",
        store: storeHolding(notJson).store,
        recorded: sha256(notJson),
        code: "STORED_ATTESTATION_INVALID",
      },
      {
        what: "JSON that is no envelope",
        store: storeHolding(noEnvelope).store,
        recorded: sha256(noEnvelope),
        code: "STORED_ATTESTATION_INVALID",
      },
      {
        what: "signed by another key than the one recorded",
        store: storeHolding(byAnotherKey).store,
        recorded: sha256(byAnotherKey),
        code: "STORED_ATTESTATION_MISMATCH",
      },
      {
        what: "larger than a signature can be",
        store: storeHolding(tooLarge).store,
        recorded: sha256(tooLarge),
        code: "PRIVATE_OBJECT_SIZE_MISMATCH",
      },
      {
        what: "larger than a signature can be, and not announced",
        store: storeHolding(tooLarge, null).store,
        recorded: sha256(tooLarge),
        code: "PRIVATE_OBJECT_SIZE_MISMATCH",
      },
    ];
    for (const { what, store, recorded, code } of changed) {
      const { told, reason } = await refusalOf(
        store,
        trusting(KEY_A, KEY_B),
        signedWithKeyA(recorded),
      );
      expect.soft(told, what).toBeInstanceOf(ReconstructionFoundryEvidenceError);
      expect.soft(told, what).toHaveProperty("message", NO_LONGER_VERIFIES);
      expect.soft(reason, what).toHaveProperty("code", code);
      if (code === "STORED_ATTESTATION_INVALID") {
        expect.soft(reason, what).toHaveProperty("cause", expect.any(Error));
      }
    }
  });

  it("closes a private file whose size is wrong", async () => {
    const envelope = envelopeSignedWith(KEY_A);
    const discard = vi.fn();
    const { store } = storeAnswering(() => Promise.resolve({
      contentLength: 4 * 1024 * 1024 + 1,
      body: Readable.from([envelope]),
      discard,
    }));
    const { told, reason } = await refusalOf(store, trusting(KEY_A), signedWithKeyA(sha256(envelope)));
    expect(told).toBeInstanceOf(ReconstructionFoundryEvidenceError);
    expect(reason).toHaveProperty("code", "PRIVATE_OBJECT_SIZE_MISMATCH");
    expect(discard).toHaveBeenCalledOnce();
  });

  it("still says storage is unavailable when it is", async () => {
    const envelope = envelopeSignedWith(KEY_A);
    const metadata = signedWithKeyA(sha256(envelope));
    const outage = new Error("connect ETIMEDOUT");
    const lostConnection = new Error("read ECONNRESET");
    const failing = [
      { store: storeAnswering(() => Promise.reject(outage)).store, cause: outage },
      {
        store: storeAnswering(() => Promise.resolve({
          contentLength: envelope.byteLength,
          body: Readable.from((function* () {
            yield envelope.subarray(0, Math.floor(envelope.byteLength / 2));
            throw lostConnection;
          })()),
        })).store,
        cause: lostConnection,
      },
    ];
    for (const { store, cause } of failing) {
      const { told } = await refusalOf(store, trusting(KEY_A), metadata);
      expect(told, cause.message).toBeInstanceOf(ReconstructionFoundryProviderError);
      expect(told).toHaveProperty("cause", cause);
    }
  });
});

/** Work under way that finishes, or fails, when the test says so. */
function heldWork() {
  let finish!: (result: string) => void;
  let fail!: (error: Error) => void;
  const done = new Promise<string>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  return { done, finish, fail };
}

/** Lets everything that can go on without the held work go on. */
function everythingElseHasRun(): Promise<void> {
  return new Promise((resolve) => { setImmediate(resolve); });
}

describe("copying the files of a release a few at a time", () => {
  it("starts no further file after one has failed, and answers when the others are done", async () => {
    const values = Array.from({ length: 12 }, (_, index) => index);
    const held = new Map(values.slice(1, 6).map((value) => [value, heldWork()]));
    const firstFailure = new Error("The first file failed to copy");
    const taken: number[] = [];
    let settled = false;
    const outcome = mapWithConcurrency(values, 6, (value) => {
      taken.push(value);
      if (value === 0) return Promise.reject(firstFailure);
      return held.get(value)?.done ?? Promise.resolve("copied");
    }).then(
      () => { throw new Error("The copy was expected to fail"); },
      (error: unknown) => error,
    ).finally(() => { settled = true; });

    await everythingElseHasRun();
    expect.soft(settled, "answered before the copies under way were done").toBe(false);

    held.get(1)?.finish("copied");
    held.get(2)?.fail(new Error("Another file failed to copy, later"));
    held.get(3)?.finish("copied");
    held.get(4)?.finish("copied");
    await everythingElseHasRun();
    expect.soft(settled, "answered with one copy still under way").toBe(false);

    held.get(5)?.finish("copied");
    expect.soft(await outcome).toBe(firstFailure);
    await everythingElseHasRun();
    expect.soft(taken).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("throws the one failure there is, whichever file it was", async () => {
    const failure = new Error("The fourth file failed to copy");
    await expect(mapWithConcurrency([0, 1, 2, 3, 4, 5], 6, (value) =>
      value === 3 ? Promise.reject(failure) : Promise.resolve("copied"),
    )).rejects.toBe(failure);
  });

  it("keeps the results in order when none fails", async () => {
    const values = [0, 1, 2, 3, 4, 5];
    const held = values.map(() => heldWork());
    const finished: number[] = [];
    const results = mapWithConcurrency(values, 6, async (value) => {
      const result = await held[value]?.done;
      finished.push(value);
      return result;
    });
    for (const value of [...values].reverse()) held[value]?.finish(`file ${String(value)}`);
    await expect(results).resolves.toEqual(["file 0", "file 1", "file 2", "file 3", "file 4", "file 5"]);
    expect(finished).toEqual([5, 4, 3, 2, 1, 0]);
  });
});
