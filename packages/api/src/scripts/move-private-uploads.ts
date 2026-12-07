// ---------------------------------------------------------------------------
// Move private uploads out of the public bucket (T-668), once, after #134.
//
// Until #134, every upload went to R2_BUCKET_NAME, the bucket r2.dev serves to
// anyone holding a key. Uploads first reached it on 11 November 2026
// (0bdb996a); before that every presigned PUT failed. #134 writes and reads
// `private/…` keys only in the PRIVATE_UPLOADS_R2_* bucket, so a private
// upload written to the public bucket before the split stays readable on
// r2.dev, and the API's signed link to it points at a missing object, until it
// moves to the private bucket with its key unchanged. This script moves them.
//
// For each object under `private/` in the public bucket it copies the object
// to the private bucket (same key, same content type), checks the copy's size,
// and only then deletes the original. An object already in the private bucket
// at the same size is not copied again, so a run that stops part-way resumes.
// A length that is not known never counts as a match. A failure keeps the
// original and is listed. `public/` and every other prefix are never touched.
//
// Before listing anything, dry run included, it checks that the private bucket
// answers to the PRIVATE_UPLOADS_R2_* token (a bucket made with a jurisdiction,
// or a token not scoped to it, fails every write), and says whether the public
// R2_* token opens it too; if it does, or that cannot be told, it says how to
// replace that token after the move. After the moves it lists `private/` in
// the public bucket again: an upload link signed by the previous release stays
// valid for ten minutes, so an object can land after the first listing. If any
// remain, an --apply run exits 1 and says how many failed and how many arrived
// during the run. Arrivals need another run once fifteen minutes have passed
// after the previous release has stopped serving (the ten-minute links, plus
// margin for a large upload on a slow line); failures need their cause fixed.
//
// It never prints a full key, because a key still in the public bucket is a
// working public link and this output may be pasted into the public repo. A
// key that failed prints as a fingerprint: its path words and file extension,
// every other segment as `*`, and the first 8 hex digits of the key's SHA-256,
// e.g. `private/venues/*/enquiries/*/*.pdf #1a2b3c4d`. Its reason is either the
// script's own fixed text or the error's name, system code (such as ENOTFOUND)
// and HTTP status, never an error message, which can carry a key or the
// account's host. It never prints a setting's value either. Settings come from
// the process environment, as on Railway, so the values are never typed or
// stored:
//
//   railway run --service @omnitwin/api --environment production -- \
//     pnpm --filter @omnitwin/api exec tsx src/scripts/move-private-uploads.ts [--apply]
//
// Without --apply it writes nothing and reports what it would do.
//
// Exit codes:
//   0 = a dry run in which nothing failed, or an --apply run that left nothing
//       under `private/` in the public bucket
//   1 = any of: a setting missing or invalid (the same bucket named as public
//       and private included); the private bucket not reachable with its
//       token; a key that failed, in a dry run or with --apply; the closing
//       listing failed, so what is left is not known; with --apply, objects
//       still under `private/` (failed or arrived during the run); any other
//       error, printed as "Move failed"
// The public-token line never changes the exit code.
// ---------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { z } from "zod";

export const PRIVATE_KEY_PREFIX = "private/";

/** A failure the script found itself. Its message is fixed text, safe to print. */
class MoveError extends Error {
  override name = "MoveError";
}

/** One object in a listing. `size` is null when the listing gave no length. */
export interface ListedObject {
  readonly key: string;
  readonly size: number | null;
}

/** Whether a bucket answers to a token: "refused" is HTTP 401 or 403, "missing" is 404. */
export type BucketReach = "ok" | "refused" | "missing";

/** The few bucket operations the move needs, so a fake can stand in. */
export interface MoveObjectStore {
  /** Every key under the prefix, with its listed size. */
  list(prefix: string): Promise<readonly ListedObject[]>;
  /** The object's size, or null when there is no such object. Rejects when
   *  the object exists but its length is not known. */
  size(key: string): Promise<number | null>;
  read(key: string): Promise<{ readonly body: Uint8Array; readonly contentType: string | undefined }>;
  write(key: string, body: Uint8Array, contentType: string | undefined): Promise<void>;
  remove(key: string): Promise<void>;
  /** Whether the store's own bucket answers to its token. */
  reach(): Promise<BucketReach>;
}

export interface MoveReport {
  /** Objects under `private/` in the public bucket when the run began. */
  readonly found: number;
  /** Copied to the private bucket (or, without --apply, would be). */
  readonly copied: number;
  /** Already in the private bucket at the same size, so not copied again. */
  readonly alreadyMoved: number;
  /** Originals deleted from the public bucket (none without --apply). */
  readonly removed: number;
  /** Keys left in the public bucket because a step failed, and why: the
   *  script's own fixed text, or the error's name, code and HTTP status. */
  readonly failed: readonly { readonly key: string; readonly reason: string }[];
  /** Objects under `private/` in the public bucket when the run ended: the
   *  failed keys and any that landed during the run. Null when that closing
   *  listing failed, so what remains is not known. */
  readonly remaining: number | null;
}

async function listPrivate(store: MoveObjectStore): Promise<readonly ListedObject[]> {
  return (await store.list(PRIVATE_KEY_PREFIX)).filter(({ key }) => key.startsWith(PRIVATE_KEY_PREFIX));
}

export async function movePrivateUploads(
  source: MoveObjectStore,
  destination: MoveObjectStore,
  options: { readonly apply: boolean },
): Promise<MoveReport> {
  const objects = await listPrivate(source);
  let copied = 0;
  let alreadyMoved = 0;
  let removed = 0;
  const failed: { key: string; reason: string }[] = [];

  for (const { key, size } of objects) {
    // Without a listed length there is nothing to check a copy against.
    if (size === null) {
      failed.push({ key, reason: "listed without a size" });
      continue;
    }
    try {
      const existing = await destination.size(key);
      if (existing === size) {
        alreadyMoved += 1;
      } else {
        if (options.apply) {
          const { body, contentType } = await source.read(key);
          if (body.byteLength !== size) throw new MoveError("read a different size than listed");
          await destination.write(key, body, contentType);
          if ((await destination.size(key)) !== size) throw new MoveError("the copy is not the original's size");
        }
        copied += 1;
      }
      if (options.apply) {
        await source.remove(key);
        removed += 1;
      }
    } catch (error: unknown) {
      failed.push({ key, reason: describeFailure(error) });
    }
  }

  // An upload link signed before the run can still land an object after the
  // first listing, so count what is there now rather than trust the loop.
  let remaining: number | null;
  try {
    remaining = (await listPrivate(source)).length;
  } catch {
    remaining = null;
  }

  return { found: objects.length, copied, alreadyMoved, removed, failed, remaining };
}

// ---------------------------------------------------------------------------
// Printing a key that stays public
// ---------------------------------------------------------------------------

const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** A path word such as `venues` or `competitor-watch`: lowercase letters only. */
const PATH_WORD = /^[a-z]+(?:-[a-z]+)*$/u;
const FILE_EXTENSION = /^\.[a-z0-9]{1,8}$/iu;

/** A key's shape and a short hash of it, never the key: its path words and
 *  file extension stay, every other segment (UUIDs included) and the file
 *  name become `*`, then `#` and the first 8 hex digits of its SHA-256. */
export function keyFingerprint(key: string): string {
  const segments = key.split("/");
  const shape = segments.map((segment, index) => {
    if (index === segments.length - 1) {
      const dot = segment.lastIndexOf(".");
      const extension = dot > 0 ? segment.slice(dot) : "";
      return FILE_EXTENSION.test(extension) ? `*${extension}` : "*";
    }
    return !UUID_SEGMENT.test(segment) && PATH_WORD.test(segment) ? segment : "*";
  }).join("/");
  const digest = createHash("sha256").update(key).digest("hex").slice(0, 8);
  return `${shape} #${digest}`;
}

/** The HTTP status an S3 client error carries, if any. */
function httpStatusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("$metadata" in error)) return undefined;
  const metadata = error.$metadata;
  if (typeof metadata !== "object" || metadata === null || !("httpStatusCode" in metadata)) return undefined;
  return typeof metadata.httpStatusCode === "number" ? metadata.httpStatusCode : undefined;
}

/** A Node system error code such as ENOTFOUND or ECONNRESET: a fixed
 *  identifier, so safe to print where the message (with the host) is not. */
const SYSTEM_ERROR_CODE = /^E[A-Z0-9_]{1,31}$/u;

function systemErrorCodeOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  return typeof error.code === "string" && SYSTEM_ERROR_CODE.test(error.code) ? error.code : undefined;
}

/** What went wrong, safe to print: the script's own fixed text, or a storage
 *  error's name with its system code and HTTP status. Never a storage error's
 *  message, which can carry a key or the account's host. */
function describeFailure(error: unknown): string {
  if (error instanceof MoveError) return error.message;
  const name = error instanceof Error ? error.name : "unknown error";
  const details: string[] = [];
  const code = systemErrorCodeOf(error);
  if (code !== undefined) details.push(code);
  const status = httpStatusOf(error);
  if (status !== undefined) details.push(`HTTP ${String(status)}`);
  return details.length === 0 ? name : `${name} (${details.join(", ")})`;
}

// ---------------------------------------------------------------------------
// R2, through the S3 API
// ---------------------------------------------------------------------------

/** The S3 commands the R2 store sends. */
export type R2Command =
  | ListObjectsV2Command
  | HeadObjectCommand
  | GetObjectCommand
  | PutObjectCommand
  | DeleteObjectCommand;

/** The parts of an S3 answer the R2 store reads; each command's output fits it. */
export interface R2Answer {
  readonly Contents?: readonly { readonly Key?: string; readonly Size?: number }[];
  readonly IsTruncated?: boolean;
  readonly NextContinuationToken?: string;
  readonly ContentLength?: number;
  readonly ContentType?: string;
  readonly Body?: { transformToByteArray(): Promise<Uint8Array> };
}

/** The one S3Client method the R2 store uses, so a fake can stand in. */
export interface R2Client {
  send(command: R2Command): Promise<R2Answer>;
}

export function r2Store(client: R2Client, bucket: string): MoveObjectStore {
  return {
    async list(prefix) {
      const objects: ListedObject[] = [];
      let token: string | undefined;
      do {
        const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
        for (const object of page.Contents ?? []) {
          if (object.Key !== undefined) objects.push({ key: object.Key, size: object.Size ?? null });
        }
        if (page.IsTruncated === true) {
          // Stopping here would undercount, and the closing check relies on the count.
          if (page.NextContinuationToken === undefined) throw new MoveError("a truncated listing gave no continuation token");
          token = page.NextContinuationToken;
        } else {
          token = undefined;
        }
      } while (token !== undefined);
      return objects;
    },
    async size(key) {
      let head: R2Answer;
      try {
        head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      } catch (error: unknown) {
        if (httpStatusOf(error) === 404) return null;
        throw error;
      }
      if (head.ContentLength === undefined) throw new MoveError("the object answered without a length");
      return head.ContentLength;
    },
    async read(key) {
      const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (object.Body === undefined) throw new MoveError("the object answered without a body");
      return { body: await object.Body.transformToByteArray(), contentType: object.ContentType };
    },
    async write(key, body, contentType) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
    async reach() {
      try {
        // A one-key listing, not HeadBucket: listing objects is a right an
        // Object Read & Write token scoped to the bucket holds, whereas
        // HeadBucket is a bucket-level call such a token may be refused.
        await client.send(new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 }));
        return "ok";
      } catch (error: unknown) {
        const status = httpStatusOf(error);
        if (status === 401 || status === 403) return "refused";
        if (status === 404) return "missing";
        throw error;
      }
    },
  };
}

/** A bucket and the token that opens it. */
export interface BucketSettings {
  readonly accountId: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly name: string;
}

function r2Client(bucket: BucketSettings): S3Client {
  return new S3Client({
    region: "auto",
    endpoint: `https://${bucket.accountId}.r2.cloudflarestorage.com`,
    forcePathStyle: true,
    maxAttempts: 3,
    requestChecksumCalculation: "WHEN_REQUIRED",
    credentials: { accessKeyId: bucket.accessKeyId, secretAccessKey: bucket.secretAccessKey },
  });
}

// ---------------------------------------------------------------------------
// The command line
// ---------------------------------------------------------------------------

const SettingsSchema = z.object({
  R2_ACCOUNT_ID: z.string().min(1),
  R2_ACCESS_KEY_ID: z.string().min(1),
  R2_SECRET_ACCESS_KEY: z.string().min(1),
  R2_BUCKET_NAME: z.string().min(1),
  PRIVATE_UPLOADS_R2_ACCOUNT_ID: z.string().min(1),
  PRIVATE_UPLOADS_R2_ACCESS_KEY_ID: z.string().min(1),
  PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY: z.string().min(1),
  PRIVATE_UPLOADS_R2_BUCKET: z.string().min(1),
}).refine((settings) => settings.R2_BUCKET_NAME !== settings.PRIVATE_UPLOADS_R2_BUCKET, {
  message: "R2_BUCKET_NAME and PRIVATE_UPLOADS_R2_BUCKET name the same bucket",
});

const REPLACE_PUBLIC_TOKEN = "After the move, replace R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY with an Object Read & Write " +
  "token scoped to the public bucket only (update developer .env files and any CI secret that holds it), " +
  "then run this dry run again until it says no.";

const FIX_FAILURES = "Each failed key is still in the public bucket: fix the cause its line above names, " +
  "then run this again with --apply.";

const WAIT_FOR_ARRIVALS = "Objects arrive during a run through upload links the previous release signed, valid for ten " +
  "minutes: run this again with --apply once fifteen minutes have passed after the previous release has stopped serving.";

export interface MoveRunOptions {
  /** The arguments after the script's path. */
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly openStore: (bucket: BucketSettings) => MoveObjectStore;
  readonly log: (line: string) => void;
  readonly error: (line: string) => void;
}

/** The whole run, from arguments and settings to an exit code. */
export async function runMove({ argv, env, openStore, log, error }: MoveRunOptions): Promise<number> {
  const apply = argv.includes("--apply");
  const parsed = SettingsSchema.safeParse(env);
  if (!parsed.success) {
    // Names only: a value is never printed.
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".") || issue.message))];
    error(`Missing or invalid settings: ${names.join(", ")}`);
    return 1;
  }
  const settings = parsed.data;

  try {
    const source = openStore({
      accountId: settings.R2_ACCOUNT_ID,
      accessKeyId: settings.R2_ACCESS_KEY_ID,
      secretAccessKey: settings.R2_SECRET_ACCESS_KEY,
      name: settings.R2_BUCKET_NAME,
    });
    const destination = openStore({
      accountId: settings.PRIVATE_UPLOADS_R2_ACCOUNT_ID,
      accessKeyId: settings.PRIVATE_UPLOADS_R2_ACCESS_KEY_ID,
      secretAccessKey: settings.PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY,
      name: settings.PRIVATE_UPLOADS_R2_BUCKET,
    });
    // The private bucket through the public bucket's token.
    const privateThroughPublicToken = openStore({
      accountId: settings.PRIVATE_UPLOADS_R2_ACCOUNT_ID,
      accessKeyId: settings.R2_ACCESS_KEY_ID,
      secretAccessKey: settings.R2_SECRET_ACCESS_KEY,
      name: settings.PRIVATE_UPLOADS_R2_BUCKET,
    });

    const reach = await destination.reach();
    if (reach !== "ok") {
      error(`The private bucket cannot be reached with PRIVATE_UPLOADS_R2_* (${reach}): check the bucket name, ` +
        "that its Location is Automatic with no jurisdiction, and the token's scope.");
      return 1;
    }

    // Informational only: it never changes the exit code.
    let publicTokenOpens: string;
    try {
      publicTokenOpens = (await privateThroughPublicToken.reach()) === "ok" ? "yes" : "no";
    } catch (probeError: unknown) {
      publicTokenOpens = `could not tell (${describeFailure(probeError)})`;
    }
    log(`Public token opens the private bucket: ${publicTokenOpens}`);
    if (publicTokenOpens !== "no") error(REPLACE_PUBLIC_TOKEN);

    const report = await movePrivateUploads(source, destination, { apply });
    const failedCount = report.failed.length;
    const mode = apply ? "Moved" : "Dry run (nothing written; add --apply to move)";
    log(`${mode}: ${String(report.found)} private objects in the public bucket; ` +
      `${String(report.copied)} ${apply ? "copied" : "to copy"}, ${String(report.alreadyMoved)} already in the private bucket, ` +
      `${String(report.removed)} removed from the public bucket, ${String(failedCount)} failed.`);
    for (const { key, reason } of report.failed) {
      error(`Kept in the public bucket: ${keyFingerprint(key)} (${reason})`);
    }

    if (report.remaining === null) {
      error(`Left under private/ in the public bucket: not known, because the closing listing failed; ` +
        `${String(failedCount)} failed (see the lines above). Run this again${apply ? " with --apply" : ""}.`);
      return 1;
    }
    log(`Left under private/ in the public bucket: ${String(report.remaining)}.`);
    if (apply && report.remaining > 0) {
      // Failed keys stay in the public bucket, so the rest arrived during the run.
      const arrived = Math.max(0, report.remaining - failedCount);
      error(`Still in the public bucket: ${String(failedCount)} failed (see the lines above), ` +
        `${String(arrived)} arrived during the run.`);
      if (failedCount > 0) error(FIX_FAILURES);
      if (arrived > 0) error(WAIT_FOR_ARRIVALS);
      return 1;
    }
    return failedCount === 0 ? 0 : 1;
  } catch (thrown: unknown) {
    error(`Move failed: ${describeFailure(thrown)}`);
    return 1;
  }
}

function main(): Promise<number> {
  return runMove({
    argv: process.argv.slice(2),
    env: process.env,
    openStore: (bucket) => r2Store(r2Client(bucket), bucket.name),
    // eslint-disable-next-line no-console
    log: (line) => { console.log(line); },
    // eslint-disable-next-line no-console
    error: (line) => { console.error(line); },
  });
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => { process.exit(code); },
    (error: unknown) => {
      // eslint-disable-next-line no-console
      console.error(`Move failed: ${describeFailure(error)}`);
      process.exit(1);
    },
  );
}
