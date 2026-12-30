import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FOUNDRY_GUIDED_ADMISSION_DRAFT_V0,
  compileGuidedAdmissionDraft,
  inspectUniversalIntake,
  type FoundryGuidedAdmissionDraft,
  type FoundryUniversalIntakeReceipt,
} from "@omnitwin/reconstruction-foundry";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LocalReferenceVerificationControllerV0,
  type LocalReferenceVerificationPublicV0,
} from "../local-reference-verification.js";
import {
  captureReferenceVerificationSourceIdentityV0,
  type ReferenceVerificationSourceIdentityV0,
} from "../reference-verification-bridge.js";
import { REFERENCE_INTEGRITY_VERIFY_JOB_KIND_V0 } from "../reference-verification-job.js";
import {
  LOCAL_FOUNDRY_DEFAULT_SESSION_TTL_MS,
  startLocalFoundryApp,
  type LocalFoundryAppHandle,
  type LocalFoundryPublicState,
} from "../local-app.js";

interface HttpResult {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

interface VerificationFixture {
  readonly root: string;
  readonly source: string;
  readonly privateStateRoot: string;
  readonly startupIdentity: ReferenceVerificationSourceIdentityV0;
  readonly receipt: FoundryUniversalIntakeReceipt;
  readonly admission: FoundryGuidedAdmissionDraft;
}

interface Deferred {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
}

const temporaryDirectories: string[] = [];
const openApps: LocalFoundryAppHandle[] = [];
const openControllers: LocalReferenceVerificationControllerV0[] = [];

function deferred(): Deferred {
  let resolvePromise: (() => void) | undefined;
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve;
  });
  return { promise, resolve: () => resolvePromise?.() };
}

afterEach(async () => {
  await Promise.all(openControllers.splice(0).map(async (controller) => {
    try {
      await controller.shutdown();
    } catch {
      // The individual test asserts any deliberate failure before cleanup.
    }
  }));
  await Promise.all(openApps.splice(0).map(async (app) => {
    if (app.getPhase() !== "stopped") await app.stop();
  }));
  await Promise.all(temporaryDirectories.splice(0).map(async (directory) => {
    await rm(directory, { recursive: true, force: true });
  }));
});

function admissionFor(receipt: FoundryUniversalIntakeReceipt): FoundryGuidedAdmissionDraft {
  return compileGuidedAdmissionDraft(receipt, {
    schemaVersion: FOUNDRY_GUIDED_ADMISSION_DRAFT_V0,
    receiptSha256: receipt.receiptSha256,
    projectId: "local-reference-verification-test",
    reviewedAt: "2026-07-13T18:00:00.000Z",
    reviewedBy: "verification-test",
    sourceMedia: "local",
    caseSensitivity: "insensitive",
    decisions: receipt.files.map((file) => ({
      action: "admit" as const,
      path: file.path,
      inputType: "obj" as const,
      role: "official_export" as const,
      formatDecision: "accept_detector" as const,
      formatEvidencePaths: [],
      parentPaths: [],
      evidenceKinds: [],
    })),
  });
}

async function makeVerificationFixture(
  options: { readonly singleFileSource?: boolean; readonly bytes?: number } = {},
): Promise<VerificationFixture> {
  const root = await mkdtemp(join(tmpdir(), "foundry-reference-local-"));
  temporaryDirectories.push(root);
  const privateStateRoot = join(root, "private-state");
  await mkdir(privateStateRoot, { mode: 0o700 });
  const fileBytes = options.bytes ?? 64;
  const content = Buffer.alloc(fileBytes, 0x20);
  Buffer.from("# local reference fixture\nv 0 0 0\n", "utf8").copy(content);
  const source = options.singleFileSource === true
    ? join(root, "capture.obj")
    : join(root, "capture-source");
  if (options.singleFileSource !== true) await mkdir(source);
  const filePath = options.singleFileSource === true ? source : join(source, "capture.obj");
  await writeFile(filePath, content);
  const startupIdentity = await captureReferenceVerificationSourceIdentityV0(source);
  const receipt = await inspectUniversalIntake(source);
  return {
    root,
    source,
    privateStateRoot,
    startupIdentity,
    receipt,
    admission: admissionFor(receipt),
  };
}

function tokenFor(app: LocalFoundryAppHandle): string {
  const token = new URL(app.url).searchParams.get("token");
  if (token === null) throw new Error("test app URL has no token");
  return token;
}

function sendRequest(
  app: LocalFoundryAppHandle,
  input: {
    readonly method?: string;
    readonly path: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
  },
): Promise<HttpResult> {
  return new Promise((resolveResult, rejectResult) => {
    const request = httpRequest({
      hostname: app.host,
      port: app.port,
      method: input.method ?? "GET",
      path: input.path,
      headers: input.headers,
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
      });
      response.on("end", () => {
        resolveResult({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
    });
    request.on("error", rejectResult);
    if (input.body !== undefined) request.write(input.body);
    request.end();
  });
}

interface HeldPost {
  readonly finish: () => Promise<HttpResult>;
}

/**
 * Opens a POST and keeps its body back. It resolves once the app has begun to
 * answer: the app's go-ahead for the body leaves in the same step in which its
 * route runs up to the wait for that body.
 */
function openHeldPost(
  app: LocalFoundryAppHandle,
  path: string,
  value: unknown,
): Promise<HeldPost> {
  const body = JSON.stringify(value);
  return new Promise((resolveHeld, rejectHeld) => {
    const request = httpRequest({
      hostname: app.host,
      port: app.port,
      method: "POST",
      path: `${path}?token=${encodeURIComponent(tokenFor(app))}`,
      headers: {
        Origin: app.origin,
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(body)),
        Expect: "100-continue",
      },
    });
    const answered = new Promise<HttpResult>((resolveResult, rejectResult) => {
      request.on("error", (error) => {
        rejectHeld(error);
        rejectResult(error);
      });
      request.on("response", (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
        });
        response.on("end", () => {
          resolveResult({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      });
    });
    answered.catch(() => undefined);
    request.on("continue", () => {
      resolveHeld({
        finish: () => {
          request.end(body);
          return answered;
        },
      });
    });
    request.flushHeaders();
  });
}

async function readPublicState(
  app: LocalFoundryAppHandle,
): Promise<{ readonly text: string; readonly state: LocalFoundryPublicState }> {
  const response = await sendRequest(app, {
    path: `/api/state?token=${encodeURIComponent(tokenFor(app))}`,
  });
  expect(response.status, response.body).toBe(200);
  return { text: response.body, state: JSON.parse(response.body) as LocalFoundryPublicState };
}

function expectNothingPrivateWhileStopping(
  current: { readonly text: string; readonly state: LocalFoundryPublicState },
  receipt: FoundryUniversalIntakeReceipt,
): void {
  expect(current.state.phase).toBe("stopping");
  for (const field of [
    "receipt",
    "sourceFacts",
    "sourceReadiness",
    "operatorEvidenceChecklist",
    "safeFailure",
  ]) {
    expect(current.state).not.toHaveProperty(field);
  }
  expect(current.state.guidedWorkflow).toEqual({
    maximumFiles: 500,
    admissionDraft: "not_built",
    admissionReviewSha256: null,
    admissionResultSha256: null,
    planPreview: "not_built",
    planPreviewSha256: null,
  });
  expect(current.text).not.toContain("capture.obj");
  expect(current.text).not.toContain(receipt.receiptSha256);
}

const PLAN_CHOICES = {
  hdAppearance: "captured_only",
  includeSemanticInference: false,
  buildOperationalMesh: false,
  buildNeuralRepresentation: false,
} as const;

function postJson(
  app: LocalFoundryAppHandle,
  path: string,
  value: unknown,
  origin = app.origin,
): Promise<HttpResult> {
  const body = JSON.stringify(value);
  return sendRequest(app, {
    method: "POST",
    path: `${path}?token=${encodeURIComponent(tokenFor(app))}`,
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      "Content-Length": String(Buffer.byteLength(body)),
    },
    body,
  });
}

async function waitForReady(app: LocalFoundryAppHandle): Promise<FoundryUniversalIntakeReceipt> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const response = await sendRequest(app, {
      path: `/api/state?token=${encodeURIComponent(tokenFor(app))}`,
    });
    expect(response.status).toBe(200);
    const state = JSON.parse(response.body) as LocalFoundryPublicState;
    if (state.phase === "ready" && state.receipt !== undefined) return state.receipt;
    if (state.phase === "failed") throw new Error("fixture intake failed");
    await new Promise((resolveWait) => setTimeout(resolveWait, 10));
  }
  throw new Error("local app did not become ready");
}

function admissionBody(receipt: FoundryUniversalIntakeReceipt): Record<string, unknown> {
  return {
    receiptSha256: receipt.receiptSha256,
    projectId: "local-reference-http-test",
    reviewedBy: "verification-test",
    sourceMedia: "local",
    caseSensitivity: "insensitive",
    decisions: receipt.files.map((file) => ({
      action: "admit",
      path: file.path,
      inputType: "obj",
      role: "official_export",
      formatDecision: "accept_detector",
      formatEvidencePaths: [],
      parentPaths: [],
      evidenceKinds: [],
    })),
  };
}

function parseJson(response: HttpResult): unknown {
  return JSON.parse(response.body) as unknown;
}

/** Starts a check on the controller and reads its status until it has finished. */
async function finishCheck(
  controller: LocalReferenceVerificationControllerV0,
  fixture: VerificationFixture,
): Promise<LocalReferenceVerificationPublicV0> {
  let current = await controller.start(fixture.admission.result.resultSha256, "1".repeat(32));
  const deadline = Date.now() + 5_000;
  while (current.phase === "checking" && Date.now() < deadline) {
    current = await controller.status(current.jobId, current.revision, current.run);
  }
  expect(current.phase).toBe("finished");
  return current;
}

/** Builds a draft through the app, checks its files and reads the status until the check has finished. */
async function finishCheckThroughApp(
  app: LocalFoundryAppHandle,
  receipt: FoundryUniversalIntakeReceipt,
): Promise<LocalReferenceVerificationPublicV0> {
  const admissionResponse = await postJson(app, "/api/admission-draft", admissionBody(receipt));
  expect(admissionResponse.status, admissionResponse.body).toBe(201);
  const admission = parseJson(admissionResponse) as { readonly resultSha256: string };
  const started = await postJson(app, "/api/reference-verification/start", {
    admissionResultSha256: admission.resultSha256,
    requestId: "1".repeat(32),
  });
  expect(started.status, started.body).toBe(202);
  let current = parseJson(started) as LocalReferenceVerificationPublicV0;
  const deadline = Date.now() + 5_000;
  while (current.phase === "checking" && Date.now() < deadline) {
    const status = await postJson(app, "/api/reference-verification/status", {
      jobId: current.jobId,
      revision: current.revision,
      run: current.run,
    });
    expect(status.status, status.body).toBe(200);
    current = parseJson(status) as LocalReferenceVerificationPublicV0;
  }
  expect(current.phase).toBe("finished");
  return current;
}

/** Another folder, with a file of the same name in it, where the scans used to be. */
async function putAnotherFolderInPlace(source: string): Promise<void> {
  await mkdir(source);
  await writeFile(join(source, "capture.obj"), "# another delivery\nv 1 1 1\n");
}

function expectSanitizedVerificationBody(text: string, fixture: VerificationFixture): void {
  const parsed = JSON.parse(text) as Record<string, unknown>;
  expect(Object.keys(parsed).sort()).toEqual([
    "bytesChecked",
    "cost",
    "filesChecked",
    "jobId",
    "localOnly",
    "message",
    "outcome",
    "phase",
    "reconstructionPerformed",
    "reportReady",
    "resumeBehavior",
    "revision",
    "run",
    "totalBytes",
    "totalFiles",
    "uploaded",
  ]);
  for (const forbidden of [
    fixture.source,
    fixture.privateStateRoot,
    "capture.obj",
    "canonicalSourcePath",
    "authenticationHmacSha256",
    "keyId",
    "checkpointEnvelope",
    "completedFiles",
    "relativePath",
  ]) {
    expect(text).not.toContain(forbidden);
    expect(text).not.toContain(forbidden.replaceAll("\\", "\\\\"));
  }
}

describe("local reference verification controller", () => {
  it("stops, restarts from byte zero, and rejects a delayed cancel from the older run", async () => {
    const fixture = await makeVerificationFixture({ singleFileSource: true, bytes: 8 * 1024 * 1024 });
    const firstRead = new Map<number, Deferred>();
    const releaseRead = new Map<number, Deferred>();
    const firstOffsets = new Map<number, number>();
    for (const attempt of [1, 2]) {
      firstRead.set(attempt, deferred());
      releaseRead.set(attempt, deferred());
    }
    const controller = await LocalReferenceVerificationControllerV0.create({
      source: fixture.source,
      trustedStartupSourceIdentity: fixture.startupIdentity,
      receipt: fixture.receipt,
      admissionDraft: fixture.admission,
      privateStateRoot: fixture.privateStateRoot,
      testHooks: {
        checkpointIntervalBytes: 64 * 1024,
        readBufferBytes: 64 * 1024,
        onMeasuredProgress: async (event) => {
          if (event.currentOffsetBytes > 0 && !firstOffsets.has(event.attempt)) {
            firstOffsets.set(event.attempt, event.currentOffsetBytes);
            firstRead.get(event.attempt)?.resolve();
            await releaseRead.get(event.attempt)?.promise;
          }
        },
      },
    });
    openControllers.push(controller);

    const started = await controller.start(
      fixture.admission.result.resultSha256,
      "1".repeat(32),
    );
    expect(started).toMatchObject({ phase: "checking", run: 1, resumeBehavior: "restarts_from_beginning" });
    await firstRead.get(1)?.promise;
    const cancelOne = controller.cancel(started.jobId, started.revision, started.run);
    releaseRead.get(1)?.resolve();
    const paused = await cancelOne;
    expect(paused).toMatchObject({ phase: "stopped_for_now", run: 1 });

    const resumed = await controller.resume(
      paused.jobId,
      paused.revision,
      paused.run,
      fixture.admission.result.resultSha256,
      "2".repeat(32),
    );
    expect(resumed).toMatchObject({ phase: "checking", run: 2, filesChecked: 0, bytesChecked: 0 });
    await firstRead.get(2)?.promise;
    await expect(controller.cancel(paused.jobId, paused.revision, paused.run))
      .rejects.toMatchObject({ code: "LOCAL_REFERENCE_RUN_STALE" });
    const stillRunning = await controller.status(resumed.jobId, resumed.revision, resumed.run);
    expect(stillRunning).toMatchObject({ phase: "checking", run: 2 });
    const cancelTwo = controller.cancel(stillRunning.jobId, stillRunning.revision, stillRunning.run);
    releaseRead.get(2)?.resolve();
    expect((await cancelTwo).phase).toBe("stopped_for_now");

    expect(firstOffsets.get(1)).toBe(64 * 1024);
    expect(firstOffsets.get(2)).toBe(64 * 1024);
  }, 20_000);

  it("does not claim shutdown when durable terminal confirmation fails", async () => {
    const fixture = await makeVerificationFixture({ singleFileSource: true });
    let failConfirmation = true;
    const controller = await LocalReferenceVerificationControllerV0.create({
      source: fixture.source,
      trustedStartupSourceIdentity: fixture.startupIdentity,
      receipt: fixture.receipt,
      admissionDraft: fixture.admission,
      privateStateRoot: fixture.privateStateRoot,
      testHooks: {
        beforeShutdownConfirmation: () => {
          if (failConfirmation) throw new Error("injected confirmation failure");
        },
      },
    });
    openControllers.push(controller);
    const started = await controller.start(
      fixture.admission.result.resultSha256,
      "f".repeat(32),
    );
    await expect(controller.shutdown()).rejects.toThrow("injected confirmation failure");
    failConfirmation = false;
    const current = await controller.current();
    expect(current?.jobId).toBe(started.jobId);
    await expect(controller.shutdown()).resolves.toBeUndefined();
  });

  it.each([
    ["nothing stands in their place", false],
    ["another folder stands in their place", true],
  ])("can be stopped after the scans are gone and %s", async (_place, replaced) => {
    const fixture = await makeVerificationFixture();
    const controller = await LocalReferenceVerificationControllerV0.create({
      source: fixture.source,
      trustedStartupSourceIdentity: fixture.startupIdentity,
      receipt: fixture.receipt,
      admissionDraft: fixture.admission,
      privateStateRoot: fixture.privateStateRoot,
    });
    openControllers.push(controller);
    await finishCheck(controller, fixture);

    await rename(fixture.source, `${fixture.source}-unplugged`);
    if (replaced) await putAnotherFolderInPlace(fixture.source);

    // Showing the check still needs the scans; knowing that it stopped does not.
    await expect(controller.current()).rejects.toThrow();
    await expect(controller.shutdown()).resolves.toBeUndefined();
    await expect(controller.current()).rejects.toMatchObject({
      code: "LOCAL_REFERENCE_CONTROLLER_CLOSED",
    });
  });

  // Windows does not let a folder be renamed while a file in it is open, so
  // this way of taking the scans away is not to be had there.
  it.skipIf(process.platform === "win32")("can be stopped after the scans are gone while they are being read", async () => {
    const fixture = await makeVerificationFixture({ bytes: 8 * 1024 * 1024 });
    const firstRead = deferred();
    const releaseRead = deferred();
    const controller = await LocalReferenceVerificationControllerV0.create({
      source: fixture.source,
      trustedStartupSourceIdentity: fixture.startupIdentity,
      receipt: fixture.receipt,
      admissionDraft: fixture.admission,
      privateStateRoot: fixture.privateStateRoot,
      testHooks: {
        checkpointIntervalBytes: 64 * 1024,
        readBufferBytes: 64 * 1024,
        onMeasuredProgress: async (event) => {
          if (event.currentOffsetBytes > 0) {
            firstRead.resolve();
            await releaseRead.promise;
          }
        },
      },
    });
    openControllers.push(controller);
    await controller.start(fixture.admission.result.resultSha256, "1".repeat(32));
    await firstRead.promise;

    await rename(fixture.source, `${fixture.source}-unplugged`);
    expect(controller.isActive()).toBe(true);
    const stopped = controller.shutdown();
    releaseRead.resolve();
    await expect(stopped).resolves.toBeUndefined();
    expect(controller.isActive()).toBe(false);
  }, 20_000);

  it.each([
    ["its final result", "outputs"],
    ["its newest state", "state"],
  ])("does not confirm a stop from a damaged record: %s", async (_record, folder) => {
    const fixture = await makeVerificationFixture();
    const controller = await LocalReferenceVerificationControllerV0.create({
      source: fixture.source,
      trustedStartupSourceIdentity: fixture.startupIdentity,
      receipt: fixture.receipt,
      admissionDraft: fixture.admission,
      privateStateRoot: fixture.privateStateRoot,
    });
    openControllers.push(controller);
    const finished = await finishCheck(controller, fixture);
    const records = join(
      fixture.privateStateRoot,
      REFERENCE_INTEGRITY_VERIFY_JOB_KIND_V0,
      finished.jobId,
      folder,
    );
    const name = folder === "outputs"
      ? "deterministic-result.json"
      : (await readdir(records)).sort().at(-1);
    if (name === undefined) throw new Error("the finished check left no state record");
    const recordPath = join(records, name);
    const intact = await readFile(recordPath);

    await writeFile(recordPath, Buffer.concat([intact, Buffer.from(" ")]));
    await expect(controller.shutdown()).rejects.toMatchObject({
      code: "REFERENCE_EVIDENCE_NOT_CANONICAL",
    });

    await writeFile(recordPath, intact);
    await expect(controller.shutdown()).resolves.toBeUndefined();
  });
});

describe("local reference verification HTTP boundary", () => {
  it("starts asynchronously, replays idempotently, recovers current state, and returns only allowlisted fields", async () => {
    const fixture = await makeVerificationFixture();
    const app = await startLocalFoundryApp({
      source: fixture.source,
      privateStateRoot: fixture.privateStateRoot,
    });
    openApps.push(app);
    const receipt = await waitForReady(app);
    const noCurrent = await postJson(app, "/api/reference-verification/current", {});
    expect(noCurrent.status).toBe(200);
    expect(parseJson(noCurrent)).toEqual({ current: null });

    const admissionResponse = await postJson(app, "/api/admission-draft", admissionBody(receipt));
    expect(admissionResponse.status, admissionResponse.body).toBe(201);
    const admission = parseJson(admissionResponse) as { readonly resultSha256: string };
    const requestId = "a".repeat(32);
    const startBody = { admissionResultSha256: admission.resultSha256, requestId };
    const first = await postJson(app, "/api/reference-verification/start", startBody);
    expect(first.status, first.body).toBe(202);
    expectSanitizedVerificationBody(first.body, fixture);
    let current = parseJson(first) as LocalReferenceVerificationPublicV0;

    const replay = await postJson(app, "/api/reference-verification/start", startBody);
    expect(replay.status, replay.body).toBe(202);
    expect((parseJson(replay) as LocalReferenceVerificationPublicV0).jobId).toBe(current.jobId);
    expectSanitizedVerificationBody(replay.body, fixture);

    const recovered = await postJson(app, "/api/reference-verification/current", {});
    expect(recovered.status, recovered.body).toBe(200);
    const recoveredCurrent = (parseJson(recovered) as {
      readonly current: LocalReferenceVerificationPublicV0;
    }).current;
    expect(recoveredCurrent.jobId).toBe(current.jobId);
    expectSanitizedVerificationBody(JSON.stringify(recoveredCurrent), fixture);

    const deadline = Date.now() + 5_000;
    while (current.phase === "checking" && Date.now() < deadline) {
      const status = await postJson(app, "/api/reference-verification/status", {
        jobId: current.jobId,
        revision: current.revision,
        run: current.run,
      });
      expect(status.status, status.body).toBe(200);
      expectSanitizedVerificationBody(status.body, fixture);
      current = parseJson(status) as LocalReferenceVerificationPublicV0;
    }
    expect(current).toMatchObject({
      phase: "finished",
      outcome: "all_approved_files_matched",
      reportReady: true,
      localOnly: true,
      uploaded: false,
      reconstructionPerformed: false,
      cost: { currency: "GBP", amount: "0.00" },
    });
    const recoveredFinished = await postJson(app, "/api/reference-verification/current", {});
    expect(recoveredFinished.status, recoveredFinished.body).toBe(200);
    const recoveredFinishedCurrent = (parseJson(recoveredFinished) as {
      readonly current: LocalReferenceVerificationPublicV0;
    }).current;
    expect(recoveredFinishedCurrent).toMatchObject({
      jobId: current.jobId,
      phase: "finished",
      outcome: "all_approved_files_matched",
      reportReady: true,
      filesChecked: current.totalFiles,
      bytesChecked: current.totalBytes,
    });
    expectSanitizedVerificationBody(JSON.stringify(recoveredFinishedCurrent), fixture);
    const report = await postJson(app, "/api/reference-verification/report", {
      jobId: current.jobId,
      revision: current.revision,
      run: current.run,
    });
    expect(report.status, report.body).toBe(200);
    expectSanitizedVerificationBody(report.body, fixture);

    const wrongOrigin = await postJson(
      app,
      "/api/reference-verification/current",
      {},
      "https://example.invalid",
    );
    expect(wrongOrigin.status).toBe(403);
    const extraField = await postJson(app, "/api/reference-verification/status", {
      jobId: current.jobId,
      revision: current.revision,
      run: current.run,
      source: fixture.source,
    });
    expect(extraField.status).toBe(400);
    expect(extraField.body).not.toContain(fixture.source);

    const stop = await postJson(app, "/api/stop", {});
    expect(stop.status, stop.body).toBe(202);
    expect(parseJson(stop)).toEqual({
      stopping: true,
      verificationStopped: true,
    });
  }, 20_000);

  it("stops a check for now and starts it again from the beginning, with the fields in any order", async () => {
    const fixture = await makeVerificationFixture({ bytes: 8 * 1024 * 1024 });
    const reading = [deferred(), deferred()];
    const app = await startLocalFoundryApp({
      source: fixture.source,
      privateStateRoot: fixture.privateStateRoot,
      referenceVerificationTestHooks: {
        checkpointIntervalBytes: 64 * 1024,
        readBufferBytes: 64 * 1024,
        onMeasuredProgress: (event) => {
          if (event.currentOffsetBytes > 0) reading[event.attempt - 1]?.resolve();
        },
      },
    });
    openApps.push(app);
    const receipt = await waitForReady(app);
    const admissionResponse = await postJson(app, "/api/admission-draft", admissionBody(receipt));
    expect(admissionResponse.status, admissionResponse.body).toBe(201);
    const { resultSha256 } = parseJson(admissionResponse) as { readonly resultSha256: string };
    const startedResponse = await postJson(app, "/api/reference-verification/start", {
      requestId: "a".repeat(32),
      admissionResultSha256: resultSha256,
    });
    expect(startedResponse.status, startedResponse.body).toBe(202);
    const started = parseJson(startedResponse) as LocalReferenceVerificationPublicV0;
    await reading[0]?.promise;

    const pausedResponse = await postJson(app, "/api/reference-verification/cancel", {
      run: started.run,
      revision: started.revision,
      jobId: started.jobId,
    });
    expect(pausedResponse.status, pausedResponse.body).toBe(200);
    const paused = parseJson(pausedResponse) as LocalReferenceVerificationPublicV0;
    expect(paused).toMatchObject({ jobId: started.jobId, phase: "stopped_for_now", run: 1 });

    // In the order in which the app's own page sends them.
    const resumedResponse = await postJson(app, "/api/reference-verification/resume", {
      jobId: paused.jobId,
      revision: paused.revision,
      run: paused.run,
      admissionResultSha256: resultSha256,
      requestId: "b".repeat(32),
    });
    expect(resumedResponse.status, resumedResponse.body).toBe(202);
    expect(parseJson(resumedResponse)).toMatchObject({
      jobId: started.jobId,
      phase: "checking",
      run: 2,
      filesChecked: 0,
      bytesChecked: 0,
    });
    await reading[1]?.promise;
  }, 20_000);

  it("waits for an active read to stop durably and rejects work queued behind the stop barrier", async () => {
    const fixture = await makeVerificationFixture({ bytes: 8 * 1024 * 1024 });
    const firstRead = deferred();
    const shutdownConfirmationEntered = deferred();
    const releaseShutdownConfirmation = deferred();
    let gated = false;
    const app = await startLocalFoundryApp({
      source: fixture.source,
      privateStateRoot: fixture.privateStateRoot,
      referenceVerificationTestHooks: {
        checkpointIntervalBytes: 64 * 1024,
        readBufferBytes: 64 * 1024,
        onMeasuredProgress: (event) => {
          if (!gated && event.currentOffsetBytes > 0) {
            gated = true;
            firstRead.resolve();
          }
        },
        beforeShutdownConfirmation: async () => {
          shutdownConfirmationEntered.resolve();
          await releaseShutdownConfirmation.promise;
        },
      },
    });
    openApps.push(app);
    const receipt = await waitForReady(app);
    const admissionResponse = await postJson(app, "/api/admission-draft", admissionBody(receipt));
    expect(admissionResponse.status).toBe(201);
    const admission = parseJson(admissionResponse) as { readonly resultSha256: string };
    const startedResponse = await postJson(app, "/api/reference-verification/start", {
      admissionResultSha256: admission.resultSha256,
      requestId: "d".repeat(32),
    });
    expect(startedResponse.status, startedResponse.body).toBe(202);
    const started = parseJson(startedResponse) as LocalReferenceVerificationPublicV0;
    expect(started.phase).toBe("checking");
    await firstRead.promise;

    const stopPromise = postJson(app, "/api/stop", {});
    const stoppingDeadline = Date.now() + 2_000;
    let sawStopping = false;
    while (Date.now() < stoppingDeadline) {
      const stateResponse = await sendRequest(app, {
        path: `/api/state?token=${encodeURIComponent(tokenFor(app))}`,
      });
      if (
        stateResponse.status === 200 &&
        (parseJson(stateResponse) as LocalFoundryPublicState).phase === "stopping"
      ) {
        sawStopping = true;
        break;
      }
      await new Promise((resolveWait) => setTimeout(resolveWait, 5));
    }
    expect(sawStopping).toBe(true);
    const queuedStart = await postJson(app, "/api/reference-verification/start", {
      admissionResultSha256: admission.resultSha256,
      requestId: "e".repeat(32),
    });
    expect(queuedStart.status).toBe(409);
    expect(queuedStart.body).toContain("preparing to stop safely");

    await shutdownConfirmationEntered.promise;
    const stoppedTooSoon = await Promise.race([
      stopPromise.then(() => true),
      new Promise<boolean>((resolveWait) => {
        setTimeout(() => {
          resolveWait(false);
        }, 20);
      }),
    ]);
    expect(stoppedTooSoon).toBe(false);
    releaseShutdownConfirmation.resolve();
    const stopped = await stopPromise;
    expect(stopped.status, stopped.body).toBe(202);
    expect(parseJson(stopped)).toEqual({
      stopping: true,
      verificationStopped: true,
    });

    const privateText = `${startedResponse.body}\n${queuedStart.body}\n${stopped.body}`;
    expect(privateText).not.toContain(fixture.source);
    expect(privateText).not.toContain(fixture.privateStateRoot);
  }, 20_000);

  it.each([
    ["the Stop button", "operator"],
    ["the program's own stop", "programmatic"],
  ] as const)("stops the session after the scans are gone, with %s", async (_way, reason) => {
    const fixture = await makeVerificationFixture();
    const app = await startLocalFoundryApp({
      source: fixture.source,
      privateStateRoot: fixture.privateStateRoot,
    });
    openApps.push(app);
    await finishCheckThroughApp(app, await waitForReady(app));

    await rename(fixture.source, `${fixture.source}-unplugged`);

    if (reason === "operator") {
      const stop = await postJson(app, "/api/stop", {});
      expect(stop.status, stop.body).toBe(202);
    } else {
      await expect(app.stop()).resolves.toBeUndefined();
    }
    await expect(app.closed).resolves.toEqual({ reason });
    expect(app.getPhase()).toBe("stopped");
  });

  it.each([
    ["the program's own stop", "programmatic"],
    ["the Stop button", "operator"],
  ] as const)("gives nothing private out while it stops, with %s", async (_way, reason) => {
    const fixture = await makeVerificationFixture();
    const confirming = deferred();
    const releaseConfirmation = deferred();
    const app = await startLocalFoundryApp({
      source: fixture.source,
      privateStateRoot: fixture.privateStateRoot,
      referenceVerificationTestHooks: {
        beforeShutdownConfirmation: async () => {
          confirming.resolve();
          await releaseConfirmation.promise;
        },
      },
    });
    openApps.push(app);
    const receipt = await waitForReady(app);
    await finishCheckThroughApp(app, receipt);
    const planRequest = {
      ...PLAN_CHOICES,
      admissionResultSha256: (await readPublicState(app)).state.guidedWorkflow.admissionResultSha256,
    };
    const planMade = await postJson(app, "/api/plan-preview", planRequest);
    expect(planMade.status, planMade.body).toBe(201);
    const before = await readPublicState(app);
    expect(before.text).toContain("capture.obj");
    const downloads = [
      ["/api/receipt", undefined],
      ["/api/source-facts", before.state.sourceFacts?.factsSha256],
      ["/api/source-readiness", before.state.sourceReadiness?.readinessSha256],
      ["/api/operator-evidence-checklist", before.state.operatorEvidenceChecklist?.checklistSha256],
      ["/api/admission-review", before.state.guidedWorkflow.admissionReviewSha256],
      ["/api/admission-result", before.state.guidedWorkflow.admissionResultSha256],
      ["/api/plan-dossier", before.state.guidedWorkflow.planPreviewSha256],
    ] as const;
    const askForEachDownload = async (): Promise<string[]> => {
      const answers: string[] = [];
      for (const [path, digest] of downloads) {
        const query = new URLSearchParams({ token: tokenFor(app) });
        if (digest !== undefined) query.set("digest", String(digest));
        const answer = await sendRequest(app, { path: `${path}?${query.toString()}` });
        answers.push(`${path} ${String(answer.status)}`);
      }
      return answers;
    };
    expect(await askForEachDownload()).toEqual(downloads.map(([path]) => `${path} 200`));
    const plan = await openHeldPost(app, "/api/plan-preview", planRequest);

    const stopped = reason === "operator" ? postJson(app, "/api/stop", {}) : app.stop();
    await confirming.promise;
    const during = await readPublicState(app);
    const downloadsDuring = await askForEachDownload();
    // A plan names the files too, and the draft it was asked for is still there under the button's stop.
    const planAnswer = await plan.finish();
    releaseConfirmation.resolve();
    await stopped;

    expectNothingPrivateWhileStopping(during, receipt);
    expect(downloadsDuring).toEqual(downloads.map(([path]) => `${path} 409`));
    expect(planAnswer.status, planAnswer.body).toBe(409);
    await expect(app.closed).resolves.toEqual({ reason });
  });

  it("gives everything back when the stop fails", async () => {
    const fixture = await makeVerificationFixture();
    let failConfirmation = true;
    const app = await startLocalFoundryApp({
      source: fixture.source,
      privateStateRoot: fixture.privateStateRoot,
      referenceVerificationTestHooks: {
        beforeShutdownConfirmation: () => {
          if (!failConfirmation) return;
          failConfirmation = false;
          throw new Error("injected confirmation failure");
        },
      },
    });
    openApps.push(app);
    const receipt = await waitForReady(app);
    await finishCheckThroughApp(app, receipt);
    const draft = (await readPublicState(app)).state.guidedWorkflow.admissionResultSha256;
    const plan = await postJson(app, "/api/plan-preview", {
      ...PLAN_CHOICES,
      admissionResultSha256: draft,
    });
    expect(plan.status, plan.body).toBe(201);
    const before = await readPublicState(app);
    expect(before.state.guidedWorkflow).toMatchObject({ admissionDraft: "ready", planPreview: "ready" });

    const failed = await postJson(app, "/api/stop", {});
    expect(failed.status).toBe(409);
    const after = await readPublicState(app);
    expect(after.state.phase).toBe("ready");
    expect(after.state.receipt).toEqual(receipt);
    expect(after.state.guidedWorkflow).toEqual(before.state.guidedWorkflow);
    expect(after.state).toEqual(before.state);

    const stopped = await postJson(app, "/api/stop", {});
    expect(stopped.status, stopped.body).toBe(202);
    await expect(app.closed).resolves.toEqual({ reason: "operator" });
  });

  it("refuses a draft and a plan that were asked for before the session began to end", async () => {
    const fixture = await makeVerificationFixture();
    let failConfirmation = true;
    const app = await startLocalFoundryApp({
      source: fixture.source,
      privateStateRoot: fixture.privateStateRoot,
      referenceVerificationTestHooks: {
        beforeShutdownConfirmation: () => {
          if (failConfirmation) throw new Error("injected confirmation failure");
        },
      },
    });
    openApps.push(app);
    const receipt = await waitForReady(app);
    await finishCheckThroughApp(app, receipt);
    const draft = await openHeldPost(app, "/api/admission-draft", admissionBody(receipt));
    const plan = await openHeldPost(app, "/api/plan-preview", {
      ...PLAN_CHOICES,
      admissionResultSha256: (await readPublicState(app)).state.guidedWorkflow.admissionResultSha256,
    });

    await expect(app.stop()).rejects.toThrow("injected confirmation failure");
    const [draftAnswer, planAnswer] = await Promise.all([draft.finish(), plan.finish()]);
    failConfirmation = false;

    expect(draftAnswer.status, draftAnswer.body).toBe(409);
    expect(parseJson(draftAnswer)).toEqual({
      error: "The local session is no longer ready for a new review draft.",
    });
    expect(planAnswer.status, planAnswer.body).toBe(409);
    expect(parseJson(planAnswer)).toEqual({
      error: "The review draft changed. Build a new plan preview from the current draft.",
    });
    await expect(app.closed).resolves.toEqual({ reason: "programmatic" });
  });

  it("refuses a plan for a draft that was replaced while the request was arriving", async () => {
    const fixture = await makeVerificationFixture();
    const app = await startLocalFoundryApp({
      source: fixture.source,
      privateStateRoot: fixture.privateStateRoot,
    });
    openApps.push(app);
    const receipt = await waitForReady(app);
    const first = await postJson(app, "/api/admission-draft", admissionBody(receipt));
    expect(first.status, first.body).toBe(201);
    const plan = await openHeldPost(app, "/api/plan-preview", {
      ...PLAN_CHOICES,
      admissionResultSha256: (parseJson(first) as { readonly resultSha256: string }).resultSha256,
    });
    const second = await postJson(app, "/api/admission-draft", {
      ...admissionBody(receipt),
      reviewedBy: "somebody-else",
    });
    expect(second.status, second.body).toBe(201);

    const answer = await plan.finish();
    expect(answer.status, answer.body).toBe(409);
    expect(parseJson(answer)).toEqual({
      error: "The review draft changed. Build a new plan preview from the current draft.",
    });
    expect((await readPublicState(app)).state.guidedWorkflow.planPreview).toBe("not_built");
  });

  it("keeps ending when a press of Stop fails after the session began to end", async () => {
    const fixture = await makeVerificationFixture();
    const firstConfirmation = deferred();
    const failFirstConfirmation = deferred();
    const secondConfirmation = deferred();
    const releaseSecondConfirmation = deferred();
    let confirmations = 0;
    const app = await startLocalFoundryApp({
      source: fixture.source,
      privateStateRoot: fixture.privateStateRoot,
      referenceVerificationTestHooks: {
        beforeShutdownConfirmation: async () => {
          confirmations += 1;
          if (confirmations === 1) {
            firstConfirmation.resolve();
            await failFirstConfirmation.promise;
            throw new Error("injected confirmation failure");
          }
          secondConfirmation.resolve();
          await releaseSecondConfirmation.promise;
        },
      },
    });
    openApps.push(app);
    const receipt = await waitForReady(app);
    await finishCheckThroughApp(app, receipt);

    const pressed = postJson(app, "/api/stop", {});
    await firstConfirmation.promise;
    const ended = app.stop();
    failFirstConfirmation.resolve();
    expect((await pressed).status).toBe(409);
    await secondConfirmation.promise;
    const during = await readPublicState(app);
    releaseSecondConfirmation.resolve();
    await ended;

    expectNothingPrivateWhileStopping(during, receipt);
    await expect(app.closed).resolves.toEqual({ reason: "programmatic" });
  });

  it("keeps trying by itself after its time is up, until the stop is confirmed", async () => {
    // The clock follows real time until the test moves it past the session's end.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    try {
      const fixture = await makeVerificationFixture();
      let confirmations = 0;
      const app = await startLocalFoundryApp({
        source: fixture.source,
        privateStateRoot: fixture.privateStateRoot,
        referenceVerificationTestHooks: {
          beforeShutdownConfirmation: () => {
            confirmations += 1;
            if (confirmations <= 2) throw new Error("injected confirmation failure");
          },
        },
      });
      openApps.push(app);
      await finishCheckThroughApp(app, await waitForReady(app));

      await vi.advanceTimersByTimeAsync(LOCAL_FOUNDRY_DEFAULT_SESSION_TTL_MS);

      await expect(app.closed).resolves.toEqual({ reason: "session_expired" });
      expect(confirmations).toBe(3);
      expect(app.getPhase()).toBe("stopped");
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails closed with path-free copy when the startup source object or admission digest is stale", async () => {
    const fixture = await makeVerificationFixture();
    const app = await startLocalFoundryApp({
      source: fixture.source,
      privateStateRoot: fixture.privateStateRoot,
    });
    openApps.push(app);
    const receipt = await waitForReady(app);
    const admissionResponse = await postJson(app, "/api/admission-draft", admissionBody(receipt));
    expect(admissionResponse.status).toBe(201);
    const admission = parseJson(admissionResponse) as { readonly resultSha256: string };

    const staleDigest = await postJson(app, "/api/reference-verification/start", {
      admissionResultSha256: `sha256:${"0".repeat(64)}`,
      requestId: "b".repeat(32),
    });
    expect(staleDigest.status).toBe(409);

    const moved = `${fixture.source}-moved`;
    await rename(fixture.source, moved);
    await mkdir(fixture.source);
    await writeFile(join(fixture.source, "capture.obj"), "# replacement\nv 1 1 1\n");
    const staleSource = await postJson(app, "/api/reference-verification/start", {
      admissionResultSha256: admission.resultSha256,
      requestId: "c".repeat(32),
    });
    expect(staleSource.status).toBe(409);
    expect(staleSource.body).toContain("source or review may have changed");
    expect(staleSource.body).not.toContain(fixture.source);
    expect(staleSource.body).not.toContain(fixture.privateStateRoot);
  });
});
