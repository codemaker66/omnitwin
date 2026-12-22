import { createHash } from "node:crypto";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { describe, expect, it } from "vitest";
import {
  keyFingerprint,
  movePrivateUploads,
  r2Store,
  runMove,
  type BucketReach,
  type BucketSettings,
  type ListedObject,
  type MoveObjectStore,
  type R2Answer,
  type R2Client,
  type R2Command,
} from "../scripts/move-private-uploads.js";

// ---------------------------------------------------------------------------
// Private uploads written to the public bucket before #134 move to the private
// bucket with their keys unchanged: copied, checked, and only then deleted
// from the public bucket. The buckets are fakes that hold bytes in memory and
// can be told to fail one step for one key; the R2 store runs on a fake S3
// client that answers the real SDK command objects. Nothing touches a network.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-000000000001";
const ENQUIRY_FILE = `private/venues/${VENUE}/enquiries/00000000-0000-4000-8000-000000000002/00000000-0000-4000-8000-000000000003.pdf`;
const LOADOUT_PHOTO = `private/venues/${VENUE}/loadouts/00000000-0000-4000-8000-000000000004/00000000-0000-4000-8000-000000000005.jpg`;
const LATE_UPLOAD = `private/venues/${VENUE}/enquiries/00000000-0000-4000-8000-000000000007/00000000-0000-4000-8000-000000000008.pdf`;
const MARKETING = "public/marketing/hero/00000000-0000-4000-8000-000000000006.jpg";
const SPLAT = "splats/trades-hall/grand-hall/0_0.sog";
const EVERY_KEY = [ENQUIRY_FILE, LOADOUT_PHOTO, MARKETING, SPLAT].sort();
const ANY_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/iu;

/** The account's storage host, which a storage error's message can carry. */
const HOST = "fake-account.r2.cloudflarestorage.com";

function sha8(key: string): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 8);
}

/** An error shaped as the S3 client throws them, with a name and an HTTP status. */
function s3Error(name: string, status: number, message = name): Error {
  return Object.assign(new Error(message), { name, $metadata: { httpStatusCode: status } });
}

type Step = "size" | "read" | "write" | "remove";

class FakeBucket implements MoveObjectStore {
  readonly objects = new Map<string, { body: Uint8Array; contentType: string | undefined }>();
  readonly failing = new Map<string, Step>();
  /** A write that stores fewer bytes than it was given, as a broken copy would. */
  readonly truncating = new Set<string>();
  /** Objects that land just after the first listing, as an upload through a
   *  link signed before the run would. */
  readonly arrivals: (readonly [string, string])[] = [];
  /** The listing (counted from 0) from which list() rejects with listError. */
  failListFrom = Number.POSITIVE_INFINITY;
  listError: Error = new Error("R2 answered 500 on list");
  /** What a failing step throws. Its message names the key and the host, as a
   *  storage error's can, so printing a message would print both. */
  stepError = (key: string, step: Step): Error =>
    s3Error("InternalError", 500, `We encountered an internal error on ${step} at https://${HOST}/bucket/${key}`);
  reachable: BucketReach = "ok";
  /** When set, reach() rejects with it instead of answering. */
  reachError: Error | null = null;
  writes = 0;
  listings = 0;

  constructor(entries: readonly (readonly [string, string, string?])[] = []) {
    for (const [key, text, contentType] of entries) {
      this.objects.set(key, { body: new TextEncoder().encode(text), contentType });
    }
  }

  private check(key: string, step: Step): void {
    if (this.failing.get(key) === step) throw this.stepError(key, step);
  }

  list(prefix: string): Promise<readonly ListedObject[]> {
    const listing = this.listings;
    this.listings += 1;
    if (listing >= this.failListFrom) return Promise.reject(this.listError);
    const listed = [...this.objects].filter(([key]) => key.startsWith(prefix))
      .map(([key, { body }]) => ({ key, size: body.byteLength }));
    if (listing === 0) {
      for (const [key, text] of this.arrivals) this.objects.set(key, { body: new TextEncoder().encode(text), contentType: undefined });
    }
    return Promise.resolve(listed);
  }

  size(key: string): Promise<number | null> {
    this.check(key, "size");
    return Promise.resolve(this.objects.get(key)?.body.byteLength ?? null);
  }

  read(key: string): Promise<{ body: Uint8Array; contentType: string | undefined }> {
    this.check(key, "read");
    const object = this.objects.get(key);
    if (object === undefined) return Promise.reject(new Error("no such key"));
    return Promise.resolve(object);
  }

  write(key: string, body: Uint8Array, contentType: string | undefined): Promise<void> {
    this.check(key, "write");
    this.writes += 1;
    this.objects.set(key, { body: this.truncating.has(key) ? body.slice(1) : body, contentType });
    return Promise.resolve();
  }

  remove(key: string): Promise<void> {
    this.check(key, "remove");
    this.objects.delete(key);
    return Promise.resolve();
  }

  reach(): Promise<BucketReach> {
    return this.reachError === null ? Promise.resolve(this.reachable) : Promise.reject(this.reachError);
  }

  text(key: string): string | undefined {
    const object = this.objects.get(key);
    return object === undefined ? undefined : new TextDecoder().decode(object.body);
  }
}

function publicBucket(): FakeBucket {
  return new FakeBucket([
    [ENQUIRY_FILE, "the client's floor plan", "application/pdf"],
    [LOADOUT_PHOTO, "the dinner reset", "image/jpeg"],
    [MARKETING, "the hero image", "image/jpeg"],
    [SPLAT, "tile bytes"],
  ]);
}

describe("moving private uploads out of the public bucket", () => {
  it("writes nothing without --apply, and says what it would move", async () => {
    const source = publicBucket();
    const destination = new FakeBucket();

    const report = await movePrivateUploads(source, destination, { apply: false });

    expect(report).toEqual({ found: 2, copied: 2, alreadyMoved: 0, removed: 0, failed: [], remaining: 2 });
    expect(destination.writes).toBe(0);
    expect([...source.objects.keys()].sort()).toEqual(EVERY_KEY);
  });

  it("moves each private object under the same key and type, and leaves every other prefix", async () => {
    const source = publicBucket();
    const destination = new FakeBucket();

    const report = await movePrivateUploads(source, destination, { apply: true });

    expect(report).toEqual({ found: 2, copied: 2, alreadyMoved: 0, removed: 2, failed: [], remaining: 0 });
    expect(destination.text(ENQUIRY_FILE)).toBe("the client's floor plan");
    expect(destination.objects.get(ENQUIRY_FILE)?.contentType).toBe("application/pdf");
    expect(destination.text(LOADOUT_PHOTO)).toBe("the dinner reset");
    expect([...source.objects.keys()].sort()).toEqual([MARKETING, SPLAT].sort());
    expect([...destination.objects.keys()].sort()).toEqual([ENQUIRY_FILE, LOADOUT_PHOTO].sort());
  });

  it("keeps the original when its copy fails, is short, or cannot be read, and moves the rest", async () => {
    for (const [fault, reason] of [
      ["write", "InternalError (HTTP 500)"],
      ["truncate", "the copy is not the original's size"],
      ["read", "InternalError (HTTP 500)"],
    ] as const) {
      const source = publicBucket();
      const destination = new FakeBucket();
      if (fault === "write") destination.failing.set(ENQUIRY_FILE, "write");
      if (fault === "truncate") destination.truncating.add(ENQUIRY_FILE);
      if (fault === "read") source.failing.set(ENQUIRY_FILE, "read");

      const report = await movePrivateUploads(source, destination, { apply: true });

      expect(report.found).toBe(2);
      expect(report.removed).toBe(1);
      expect(report.failed).toEqual([{ key: ENQUIRY_FILE, reason }]);
      expect(report.remaining).toBe(1);
      expect(source.text(ENQUIRY_FILE)).toBe("the client's floor plan");
      expect(source.objects.has(LOADOUT_PHOTO)).toBe(false);
      expect(destination.text(LOADOUT_PHOTO)).toBe("the dinner reset");
    }
  });

  it("resumes a run that stopped part-way without copying again", async () => {
    const source = publicBucket();
    const destination = new FakeBucket();
    source.failing.set(LOADOUT_PHOTO, "remove");

    const first = await movePrivateUploads(source, destination, { apply: true });
    expect(first.failed.map(({ key }) => key)).toEqual([LOADOUT_PHOTO]);
    expect(first.remaining).toBe(1);
    expect(source.objects.has(LOADOUT_PHOTO)).toBe(true);
    expect(destination.text(LOADOUT_PHOTO)).toBe("the dinner reset");

    source.failing.clear();
    const writesBefore = destination.writes;
    const second = await movePrivateUploads(source, destination, { apply: true });

    expect(second).toEqual({ found: 1, copied: 0, alreadyMoved: 1, removed: 1, failed: [], remaining: 0 });
    expect(destination.writes).toBe(writesBefore);
    expect(source.objects.has(LOADOUT_PHOTO)).toBe(false);
  });

  it("replaces a partial copy already in the private bucket", async () => {
    const source = publicBucket();
    const destination = new FakeBucket([[ENQUIRY_FILE, "the client's"]]);

    const report = await movePrivateUploads(source, destination, { apply: true });

    expect(report).toEqual({ found: 2, copied: 2, alreadyMoved: 0, removed: 2, failed: [], remaining: 0 });
    expect(destination.text(ENQUIRY_FILE)).toBe("the client's floor plan");
  });

  it("counts an object that lands during the run as remaining", async () => {
    const source = publicBucket();
    source.arrivals.push([LATE_UPLOAD, "a late floor plan"]);

    const report = await movePrivateUploads(source, new FakeBucket(), { apply: true });

    expect(report).toEqual({ found: 2, copied: 2, alreadyMoved: 0, removed: 2, failed: [], remaining: 1 });
    expect(source.objects.has(LATE_UPLOAD)).toBe(true);
  });

  it("reports remaining as unknown when the closing listing fails", async () => {
    const source = publicBucket();
    source.failListFrom = 1;

    const report = await movePrivateUploads(source, new FakeBucket(), { apply: true });

    expect(report.removed).toBe(2);
    expect(report.remaining).toBeNull();
  });
});

describe("a key that stays public prints as a fingerprint", () => {
  it("keeps the path words and extension, stars every id and the file name, and adds a short hash", () => {
    expect(keyFingerprint(ENQUIRY_FILE)).toBe(`private/venues/*/enquiries/*/*.pdf #${sha8(ENQUIRY_FILE)}`);
    expect(keyFingerprint(LOADOUT_PHOTO)).toBe(`private/venues/*/loadouts/*/*.jpg #${sha8(LOADOUT_PHOTO)}`);
  });

  it("stars a file name or a segment that is not a UUID as well", () => {
    const named = "private/venues/Trades_Hall/notes/floor plan (final).pdf";
    expect(keyFingerprint(named)).toBe(`private/venues/*/notes/*.pdf #${sha8(named)}`);
    expect(keyFingerprint("private/no-extension")).toBe(`private/* #${sha8("private/no-extension")}`);
  });
});

// ---------------------------------------------------------------------------
// The R2 store, on a fake S3 client
// ---------------------------------------------------------------------------

class FakeR2 implements R2Client {
  readonly objects = new Map<string, { body: Uint8Array; contentType: string | undefined }>();
  readonly sent: R2Command[] = [];
  pageSize = 1000;
  /** A truncated page that leaves out its continuation token. */
  withholdToken = false;
  bucketError: Error | null = null;
  /** Keys a listing names without a Size. */
  readonly listedWithoutSize = new Set<string>();
  /** Keys a HeadObject answers 200 for without a ContentLength. */
  readonly headWithoutLength = new Set<string>();

  constructor(entries: readonly (readonly [string, string])[] = []) {
    for (const [key, text] of entries) this.objects.set(key, { body: new TextEncoder().encode(text), contentType: undefined });
  }

  send(command: R2Command): Promise<R2Answer> {
    this.sent.push(command);
    // A throw inside answer() becomes a rejection, as the SDK's would be.
    return Promise.resolve().then(() => this.answer(command));
  }

  sentOf(name: string): R2Command[] {
    return this.sent.filter((command) => command.constructor.name === name);
  }

  private answer(command: R2Command): R2Answer {
    if (command instanceof ListObjectsV2Command) {
      if (this.bucketError !== null) throw this.bucketError;
      const keys = [...this.objects.keys()].filter((key) => key.startsWith(command.input.Prefix ?? "")).sort();
      const start = Number((command.input.ContinuationToken ?? "token-0").slice("token-".length));
      const end = start + this.pageSize;
      const truncated = end < keys.length;
      return {
        Contents: keys.slice(start, end).map((key) => ({
          Key: key,
          Size: this.listedWithoutSize.has(key) ? undefined : this.objects.get(key)?.body.byteLength,
        })),
        IsTruncated: truncated,
        NextContinuationToken: truncated && !this.withholdToken ? `token-${String(end)}` : undefined,
      };
    }
    if (command instanceof HeadObjectCommand) {
      const key = command.input.Key ?? "";
      const object = this.objects.get(key);
      if (object === undefined) throw s3Error("NotFound", 404);
      return this.headWithoutLength.has(key) ? {} : { ContentLength: object.body.byteLength };
    }
    if (command instanceof GetObjectCommand) {
      const object = this.objects.get(command.input.Key ?? "");
      if (object === undefined) throw s3Error("NoSuchKey", 404);
      return { Body: { transformToByteArray: () => Promise.resolve(object.body) }, ContentType: object.contentType };
    }
    if (command instanceof PutObjectCommand) {
      const body = command.input.Body;
      if (!(body instanceof Uint8Array)) throw new Error("the fake stores bytes only");
      this.objects.set(command.input.Key ?? "", { body, contentType: command.input.ContentType });
      return {};
    }
    if (command instanceof DeleteObjectCommand) {
      this.objects.delete(command.input.Key ?? "");
      return {};
    }
    return {};
  }
}

describe("the R2 store", () => {
  it("pages through a truncated listing until the last page", async () => {
    const keys = [1, 2, 3, 4, 5].map((n) => `private/venues/${VENUE}/venue-files/00000000-0000-4000-8000-00000000010${String(n)}.pdf`);
    const client = new FakeR2([...keys.map((key) => [key, "bytes"] as const), [MARKETING, "the hero image"]]);
    client.pageSize = 2;

    const listed = await r2Store(client, "public").list("private/");

    expect(listed).toEqual(keys.map((key) => ({ key, size: 5 })));
    const pages = client.sent.filter((command): command is ListObjectsV2Command => command instanceof ListObjectsV2Command);
    expect(pages.map((page) => page.input.ContinuationToken)).toEqual([undefined, "token-2", "token-4"]);
    expect(pages.map((page) => page.input.Bucket)).toEqual(["public", "public", "public"]);
  });

  it("refuses a truncated listing that gives no continuation token, rather than undercount", async () => {
    const client = new FakeR2([[ENQUIRY_FILE, "a"], [LOADOUT_PHOTO, "b"]]);
    client.pageSize = 1;
    client.withholdToken = true;

    await expect(r2Store(client, "public").list("private/")).rejects.toThrow(/no continuation token/u);
  });

  it("answers null for a missing object and rejects an object without a length, never reading it as 0", async () => {
    const client = new FakeR2([[ENQUIRY_FILE, "the client's floor plan"]]);
    client.headWithoutLength.add(ENQUIRY_FILE);
    const store = r2Store(client, "private");

    expect(await store.size(LOADOUT_PHOTO)).toBeNull();
    await expect(store.size(ENQUIRY_FILE)).rejects.toThrow(/without a length/u);
  });

  it("keeps an original listed without a size, even beside a copy that has no length either", async () => {
    const publicR2 = new FakeR2([[ENQUIRY_FILE, "the client's floor plan"]]);
    publicR2.listedWithoutSize.add(ENQUIRY_FILE);
    const privateR2 = new FakeR2([[ENQUIRY_FILE, "some other bytes"]]);
    privateR2.headWithoutLength.add(ENQUIRY_FILE);

    const report = await movePrivateUploads(r2Store(publicR2, "public"), r2Store(privateR2, "private"), { apply: true });

    expect(report).toEqual({
      found: 1, copied: 0, alreadyMoved: 0, removed: 0,
      failed: [{ key: ENQUIRY_FILE, reason: "listed without a size" }],
      remaining: 1,
    });
    expect(publicR2.objects.has(ENQUIRY_FILE)).toBe(true);
    expect(publicR2.sentOf("DeleteObjectCommand")).toEqual([]);
    expect(privateR2.sentOf("PutObjectCommand")).toEqual([]);
  });

  it("keeps an empty original when the private bucket's copy answers without a length", async () => {
    const publicR2 = new FakeR2([[ENQUIRY_FILE, ""]]);
    const privateR2 = new FakeR2([[ENQUIRY_FILE, "some other bytes"]]);
    privateR2.headWithoutLength.add(ENQUIRY_FILE);

    const report = await movePrivateUploads(r2Store(publicR2, "public"), r2Store(privateR2, "private"), { apply: true });

    expect(report.alreadyMoved).toBe(0);
    expect(report.failed).toEqual([{ key: ENQUIRY_FILE, reason: "the object answered without a length" }]);
    expect(publicR2.objects.has(ENQUIRY_FILE)).toBe(true);
    expect(publicR2.sentOf("DeleteObjectCommand")).toEqual([]);
  });

  it("keeps the original when the copy answers without a length after the write", async () => {
    const publicR2 = new FakeR2([[ENQUIRY_FILE, "the client's floor plan"]]);
    const privateR2 = new FakeR2();
    privateR2.headWithoutLength.add(ENQUIRY_FILE);

    const report = await movePrivateUploads(r2Store(publicR2, "public"), r2Store(privateR2, "private"), { apply: true });

    expect(privateR2.sentOf("PutObjectCommand")).toHaveLength(1);
    expect(report.failed).toEqual([{ key: ENQUIRY_FILE, reason: "the object answered without a length" }]);
    expect(publicR2.objects.has(ENQUIRY_FILE)).toBe(true);
    expect(publicR2.sentOf("DeleteObjectCommand")).toEqual([]);
  });

  it("says whether its bucket answers: ok, refused on 401 or 403, missing on 404", async () => {
    for (const [error, reach] of [
      [null, "ok"],
      [s3Error("Unauthorized", 401), "refused"],
      [s3Error("Forbidden", 403), "refused"],
      [s3Error("NotFound", 404), "missing"],
    ] as const) {
      const client = new FakeR2();
      client.bucketError = error;
      expect(await r2Store(client, "private").reach()).toBe(reach);
      const probes = client.sent.filter((command): command is ListObjectsV2Command => command instanceof ListObjectsV2Command);
      expect(probes.map((command) => command.input.MaxKeys)).toEqual([1]);
    }
    const failing = new FakeR2();
    failing.bucketError = s3Error("InternalError", 500);
    await expect(r2Store(failing, "private").reach()).rejects.toThrow(/InternalError/u);
  });
});

// ---------------------------------------------------------------------------
// The command line, with the stores injected
// ---------------------------------------------------------------------------

const SETTINGS = {
  R2_ACCOUNT_ID: "fake-public-account",
  R2_ACCESS_KEY_ID: "fake-public-key-id",
  R2_SECRET_ACCESS_KEY: "fake-public-secret-7c1e",
  R2_BUCKET_NAME: "fake-public-bucket",
  PRIVATE_UPLOADS_R2_ACCOUNT_ID: "fake-private-account",
  PRIVATE_UPLOADS_R2_ACCESS_KEY_ID: "fake-private-key-id",
  PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY: "fake-private-secret-3a9d",
  PRIVATE_UPLOADS_R2_BUCKET: "fake-private-bucket",
} as const;

const UNREACHABLE_HINT = "check the bucket name, that its Location is Automatic with no jurisdiction, and the token's scope.";
const REPLACE_PUBLIC_TOKEN = "After the move, replace R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY with an Object Read & Write " +
  "token scoped to the public bucket only (update developer .env files and any CI secret that holds it), " +
  "then run this dry run again until it says no.";
const FIX_FAILURES = "Each failed key is still in the public bucket: fix the cause its line above names, " +
  "then run this again with --apply.";
const WAIT_FOR_ARRIVALS = "Objects arrive during a run through upload links the previous release signed, valid for ten " +
  "minutes: run this again with --apply once fifteen minutes have passed after the previous release has stopped serving.";
const ENQUIRY_FINGERPRINT = `private/venues/*/enquiries/*/*.pdf #${sha8(ENQUIRY_FILE)}`;

interface Cli {
  readonly source: FakeBucket;
  readonly destination: FakeBucket;
  /** The private bucket as the public token sees it. */
  readonly probe: FakeBucket;
  readonly opened: BucketSettings[];
  readonly out: string[];
  readonly err: string[];
  /** Everything printed, both streams. */
  printed(): string;
  run(argv?: readonly string[], env?: Readonly<Record<string, string | undefined>>): Promise<number>;
}

function cli(source = publicBucket(), destination = new FakeBucket()): Cli {
  const probe = new FakeBucket();
  probe.reachable = "refused";
  const opened: BucketSettings[] = [];
  const out: string[] = [];
  const err: string[] = [];
  return {
    source, destination, probe, opened, out, err,
    printed: () => [...out, ...err].join("\n"),
    run: (argv = [], env = SETTINGS) => runMove({
      argv,
      env,
      openStore: (bucket) => {
        opened.push(bucket);
        if (bucket.name === env.R2_BUCKET_NAME) return source;
        return bucket.accessKeyId === env.PRIVATE_UPLOADS_R2_ACCESS_KEY_ID ? destination : probe;
      },
      log: (line) => { out.push(line); },
      error: (line) => { err.push(line); },
    }),
  };
}

describe("running the move from the command line", () => {
  it("without --apply writes nothing, says what it would move, and exits 0", async () => {
    const run = cli();

    expect(await run.run()).toBe(0);

    expect(run.destination.writes).toBe(0);
    expect([...run.source.objects.keys()].sort()).toEqual(EVERY_KEY);
    expect(run.out).toEqual([
      "Public token opens the private bucket: no",
      "Dry run (nothing written; add --apply to move): 2 private objects in the public bucket; 2 to copy, " +
        "0 already in the private bucket, 0 removed from the public bucket, 0 failed.",
      "Left under private/ in the public bucket: 2.",
    ]);
    expect(run.err).toEqual([]);
  });

  it("with --apply moves every private object and exits 0 when none remain", async () => {
    const run = cli();

    expect(await run.run(["--apply"])).toBe(0);

    expect(run.destination.text(ENQUIRY_FILE)).toBe("the client's floor plan");
    expect(run.destination.text(LOADOUT_PHOTO)).toBe("the dinner reset");
    expect([...run.source.objects.keys()].sort()).toEqual([MARKETING, SPLAT].sort());
    expect(run.out.slice(1)).toEqual([
      "Moved: 2 private objects in the public bucket; 2 copied, 0 already in the private bucket, " +
        "2 removed from the public bucket, 0 failed.",
      "Left under private/ in the public bucket: 0.",
    ]);
    expect(run.err).toEqual([]);
  });

  it("opens each bucket with its own token, and asks whether the public token opens the private bucket", async () => {
    const run = cli();
    run.probe.reachable = "ok";

    expect(await run.run()).toBe(0);

    expect(run.opened).toEqual([
      {
        accountId: SETTINGS.R2_ACCOUNT_ID, accessKeyId: SETTINGS.R2_ACCESS_KEY_ID,
        secretAccessKey: SETTINGS.R2_SECRET_ACCESS_KEY, name: SETTINGS.R2_BUCKET_NAME,
      },
      {
        accountId: SETTINGS.PRIVATE_UPLOADS_R2_ACCOUNT_ID, accessKeyId: SETTINGS.PRIVATE_UPLOADS_R2_ACCESS_KEY_ID,
        secretAccessKey: SETTINGS.PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY, name: SETTINGS.PRIVATE_UPLOADS_R2_BUCKET,
      },
      {
        accountId: SETTINGS.PRIVATE_UPLOADS_R2_ACCOUNT_ID, accessKeyId: SETTINGS.R2_ACCESS_KEY_ID,
        secretAccessKey: SETTINGS.R2_SECRET_ACCESS_KEY, name: SETTINGS.PRIVATE_UPLOADS_R2_BUCKET,
      },
    ]);
    expect(run.out[0]).toBe("Public token opens the private bucket: yes");
    expect(run.err).toEqual([REPLACE_PUBLIC_TOKEN]);
  });

  it("says it could not tell, with the error's name and status, and how to replace the token, without changing the exit code", async () => {
    const run = cli();
    run.probe.reachError = s3Error("InternalError", 500, `We encountered an internal error at https://${HOST}/`);

    expect(await run.run()).toBe(0);

    expect(run.out[0]).toBe("Public token opens the private bucket: could not tell (InternalError (HTTP 500))");
    expect(run.out.slice(1)).toEqual([
      "Dry run (nothing written; add --apply to move): 2 private objects in the public bucket; 2 to copy, " +
        "0 already in the private bucket, 0 removed from the public bucket, 0 failed.",
      "Left under private/ in the public bucket: 2.",
    ]);
    expect(run.err).toEqual([REPLACE_PUBLIC_TOKEN]);
    expect(run.printed()).not.toContain(HOST);
  });

  it("refuses missing or empty settings by name, never printing a value", async () => {
    const run = cli();
    const env = { ...SETTINGS, R2_BUCKET_NAME: undefined, PRIVATE_UPLOADS_R2_ACCESS_KEY_ID: "" };

    expect(await run.run(["--apply"], env)).toBe(1);

    expect(run.err).toEqual(["Missing or invalid settings: R2_BUCKET_NAME, PRIVATE_UPLOADS_R2_ACCESS_KEY_ID"]);
    for (const value of Object.values(SETTINGS)) expect(run.printed()).not.toContain(value);
    expect(run.opened).toEqual([]);
  });

  it("refuses the same bucket as both public and private", async () => {
    const run = cli();
    const env = { ...SETTINGS, PRIVATE_UPLOADS_R2_BUCKET: SETTINGS.R2_BUCKET_NAME };

    expect(await run.run(["--apply"], env)).toBe(1);

    expect(run.err).toEqual(["Missing or invalid settings: R2_BUCKET_NAME and PRIVATE_UPLOADS_R2_BUCKET name the same bucket"]);
    for (const value of Object.values(SETTINGS)) expect(run.printed()).not.toContain(value);
    expect(run.opened).toEqual([]);
  });

  it("stops before listing or copying when the private bucket refuses the token or is missing", async () => {
    for (const reach of ["refused", "missing"] as const) {
      for (const argv of [[], ["--apply"]]) {
        const run = cli();
        run.destination.reachable = reach;

        expect(await run.run(argv)).toBe(1);

        expect(run.err).toEqual([`The private bucket cannot be reached with PRIVATE_UPLOADS_R2_* (${reach}): ${UNREACHABLE_HINT}`]);
        expect(run.out).toEqual([]);
        expect(run.source.listings).toBe(0);
        expect(run.destination.writes).toBe(0);
        expect([...run.source.objects.keys()].sort()).toEqual(EVERY_KEY);
        for (const value of Object.values(SETTINGS)) expect(run.printed()).not.toContain(value);
      }
    }
  });

  it("exits 1 with --apply when an object lands during the run, then moves it on the next run", async () => {
    const source = publicBucket();
    source.arrivals.push([LATE_UPLOAD, "a late floor plan"]);
    const destination = new FakeBucket();
    const first = cli(source, destination);

    expect(await first.run(["--apply"])).toBe(1);

    expect(first.out).toContain("Left under private/ in the public bucket: 1.");
    expect(first.err).toEqual([
      "Still in the public bucket: 0 failed (see the lines above), 1 arrived during the run.",
      WAIT_FOR_ARRIVALS,
    ]);
    expect(source.objects.has(LATE_UPLOAD)).toBe(true);
    expect(first.printed()).not.toMatch(ANY_UUID);

    const second = cli(source, destination);
    expect(await second.run(["--apply"])).toBe(0);
    expect(second.out).toContain("Left under private/ in the public bucket: 0.");
    expect(destination.text(LATE_UPLOAD)).toBe("a late floor plan");
  });

  it("prints a key that stays in the public bucket only as a fingerprint, and points at its line rather than the wait", async () => {
    const run = cli();
    run.destination.failing.set(ENQUIRY_FILE, "write");

    expect(await run.run(["--apply"])).toBe(1);

    expect(run.err).toEqual([
      `Kept in the public bucket: ${ENQUIRY_FINGERPRINT} (InternalError (HTTP 500))`,
      "Still in the public bucket: 1 failed (see the lines above), 0 arrived during the run.",
      FIX_FAILURES,
    ]);
    expect(run.printed()).not.toContain(ENQUIRY_FILE);
    expect(run.printed()).not.toMatch(ANY_UUID);
    expect(run.printed()).not.toContain(HOST);
    expect(run.source.text(ENQUIRY_FILE)).toBe("the client's floor plan");
  });

  it("splits what remains into failed keys and arrivals, and advises each", async () => {
    const source = publicBucket();
    source.arrivals.push([LATE_UPLOAD, "a late floor plan"]);
    const run = cli(source);
    run.destination.failing.set(ENQUIRY_FILE, "write");

    expect(await run.run(["--apply"])).toBe(1);

    expect(run.out.slice(1)).toEqual([
      "Moved: 2 private objects in the public bucket; 1 copied, 0 already in the private bucket, " +
        "1 removed from the public bucket, 1 failed.",
      "Left under private/ in the public bucket: 2.",
    ]);
    expect(run.err).toEqual([
      `Kept in the public bucket: ${ENQUIRY_FINGERPRINT} (InternalError (HTTP 500))`,
      "Still in the public bucket: 1 failed (see the lines above), 1 arrived during the run.",
      FIX_FAILURES,
      WAIT_FOR_ARRIVALS,
    ]);
  });

  it("exits 1 from a dry run in which a key fails, printing only its fingerprint", async () => {
    const run = cli();
    run.destination.failing.set(ENQUIRY_FILE, "size");

    expect(await run.run()).toBe(1);

    expect(run.out).toEqual([
      "Public token opens the private bucket: no",
      "Dry run (nothing written; add --apply to move): 2 private objects in the public bucket; 1 to copy, " +
        "0 already in the private bucket, 0 removed from the public bucket, 1 failed.",
      "Left under private/ in the public bucket: 2.",
    ]);
    expect(run.err).toEqual([`Kept in the public bucket: ${ENQUIRY_FINGERPRINT} (InternalError (HTTP 500))`]);
    expect(run.printed()).not.toContain(ENQUIRY_FILE);
    expect(run.printed()).not.toMatch(ANY_UUID);
    expect(run.printed()).not.toContain(HOST);
    expect(run.destination.writes).toBe(0);
  });

  it("prints a storage error by name and code, never its message with the host and key", async () => {
    const run = cli();
    run.destination.failing.set(ENQUIRY_FILE, "write");
    run.destination.stepError = (key) =>
      Object.assign(new Error(`getaddrinfo ENOTFOUND ${HOST} writing ${key}`), { code: "ENOTFOUND" });

    expect(await run.run(["--apply"])).toBe(1);

    expect(run.err[0]).toBe(`Kept in the public bucket: ${ENQUIRY_FINGERPRINT} (Error (ENOTFOUND))`);
    expect(run.printed()).not.toContain(HOST);
    expect(run.printed()).not.toContain(ENQUIRY_FILE);
    expect(run.printed()).not.toMatch(ANY_UUID);
  });

  it("exits 1 when the closing listing fails, saying what is left is not known", async () => {
    const source = publicBucket();
    source.failListFrom = 1;
    const run = cli(source);

    expect(await run.run(["--apply"])).toBe(1);

    expect(run.err).toEqual([
      "Left under private/ in the public bucket: not known, because the closing listing failed; " +
        "0 failed (see the lines above). Run this again with --apply.",
    ]);
  });

  it("names a failure and its HTTP status, never its message, when the public bucket refuses outright", async () => {
    const source = publicBucket();
    source.failListFrom = 0;
    source.listError = s3Error("AccessDenied", 403);
    source.listError.message = `Access denied to ${SETTINGS.R2_BUCKET_NAME}/${ENQUIRY_FILE}`;
    const run = cli(source);

    expect(await run.run(["--apply"])).toBe(1);

    expect(run.err).toEqual(["Move failed: AccessDenied (HTTP 403)"]);
    expect(run.printed()).not.toContain(ENQUIRY_FILE);
    expect(run.printed()).not.toContain(SETTINGS.R2_BUCKET_NAME);
  });
});
