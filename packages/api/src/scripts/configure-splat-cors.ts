import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { GetBucketCorsCommand, PutBucketCorsCommand, S3Client, type CORSRule } from "@aws-sdk/client-s3";
import { operatorArguments, startedWithThisFile } from "../lib/operator-script.js";

// ---------------------------------------------------------------------------
// Allow the web app to fetch splat tiles from R2.
//
// An R2 public bucket serves its objects to anyone, but it does NOT send CORS
// headers unless a policy says to. Splats are fetched as ArrayBuffers, which is
// a CORS-governed request, so without this every tile returns 200 to the
// network and is then discarded by the browser — the room renders nothing and
// honestly reports every part as failed.
//
// Read-only, idempotent and scoped: GET/HEAD from the app's own origins. It
// never opens the bucket for writes and never allows credentials.
//
//   pnpm --filter @omnitwin/api exec tsx src/scripts/configure-splat-cors.ts [--apply [--replace]]
//
// Without --apply it prints the current and proposed policies and changes
// nothing. --apply replaces the bucket's whole policy, and stops when that
// would take away a method the bucket allows today, unless --replace is given.
// ---------------------------------------------------------------------------

/**
 * Origins allowed to read tiles.
 *
 * Vercel preview deployments each get their own hostname, so the wildcard
 * covers them; production and local development are named explicitly.
 */
const ALLOWED_ORIGINS = [
  "https://venviewer.com",
  "https://www.venviewer.com",
  "https://*.vercel.app",
  "http://localhost:5173",
  "http://localhost:5174",
  "http://localhost:5192",
] as const;

interface R2Config {
  readonly accountId: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly bucket: string;
}

/** Reads R2 settings from packages/api/.env without echoing secrets. */
function readR2Config(envPath: string): R2Config | string {
  if (!existsSync(envPath)) return `No env file at ${envPath}`;
  const values = new Map<string, string>();
  for (const rawLine of readFileSync(envPath, "utf8").split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    values.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim().replace(/^"|"$/g, ""));
  }
  const required = [
    "R2_ACCOUNT_ID",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_BUCKET_NAME",
  ] as const;
  const missing = required.filter((key) => (values.get(key) ?? "").length === 0);
  if (missing.length > 0) return `Missing in ${envPath}: ${missing.join(", ")}`;
  return {
    accountId: values.get("R2_ACCOUNT_ID") ?? "",
    accessKeyId: values.get("R2_ACCESS_KEY_ID") ?? "",
    secretAccessKey: values.get("R2_SECRET_ACCESS_KEY") ?? "",
    bucket: values.get("R2_BUCKET_NAME") ?? "",
  };
}

/** Reading tiles only: this policy never lets a browser write to the bucket. */
export const TILE_READING_RULES: CORSRule[] = [
  {
    AllowedOrigins: [...ALLOWED_ORIGINS],
    AllowedMethods: ["GET", "HEAD"],
    AllowedHeaders: ["*"],
    ExposeHeaders: ["Content-Length", "Content-Type"],
    MaxAgeSeconds: 86400,
  },
];

/** The methods `current` allows and `proposed` would not, each once, in order. */
export function methodsLost(current: readonly CORSRule[], proposed: readonly CORSRule[]): string[] {
  const kept = new Set(proposed.flatMap((rule) => rule.AllowedMethods ?? []));
  return [...new Set(current.flatMap((rule) => rule.AllowedMethods ?? []))].filter((method) => !kept.has(method)).sort();
}

export type PolicyClient = Pick<S3Client, "send">;

/** The bucket's own policy; none at all is an empty list, and any other failure is thrown. */
async function readPolicy(s3: PolicyClient, bucket: string): Promise<readonly CORSRule[]> {
  try {
    return (await s3.send(new GetBucketCorsCommand({ Bucket: bucket }))).CORSRules ?? [];
  } catch (error) {
    if (error instanceof Error && error.name === "NoSuchCORSConfiguration") return [];
    throw error;
  }
}

const because = (error: unknown): string => error instanceof Error ? error.message : "unknown failure";

/** Whether the bucket itself turned the request down, so that nothing was set. A server's error or no answer does not say so. */
function refused(error: unknown): boolean {
  const status = error instanceof Error && "$metadata" in error
    ? (error.$metadata as { readonly httpStatusCode?: number } | undefined)?.httpStatusCode
    : undefined;
  return status !== undefined && status >= 400 && status < 500;
}

/**
 * Shows the bucket's policy and the proposed one, and sets it with --apply. The
 * new policy replaces the whole of the old one, and the same bucket takes the
 * files people upload in their browser, which needs PUT: so it refuses to take
 * away a method the bucket allows today unless --replace says that is meant.
 */
export async function configureTileReading(
  s3: PolicyClient,
  bucket: string,
  options: { readonly apply: boolean; readonly replace: boolean },
  say: (words: string) => void,
): Promise<number> {
  const current = await readPolicy(s3, bucket);
  say(`bucket ${bucket}\ncurrent CORS: ${current.length === 0 ? "none" : JSON.stringify(current, null, 2)}\n`);
  const lost = methodsLost(current, TILE_READING_RULES);
  if (!options.apply) {
    say(`proposed: ${JSON.stringify(TILE_READING_RULES, null, 2)}\n`);
    if (lost.length > 0) say(`This would take away ${lost.join(", ")}, which the bucket allows today; --apply refuses that without --replace.`);
    say("Nothing was changed. Run it again with --apply to set it.");
    return 0;
  }
  if (lost.length > 0 && !options.replace) {
    say(`Nothing was changed. The bucket allows ${lost.join(", ")} today and this policy does not: files people upload in their browser would stop arriving. Add --replace if that is meant.`);
    return 1;
  }
  const look = "run this again without --apply to see what stands.";
  try {
    await s3.send(new PutBucketCorsCommand({ Bucket: bucket, CORSConfiguration: { CORSRules: TILE_READING_RULES } }));
  } catch (error) {
    if (refused(error)) throw error;
    say(`The new policy was sent and nobody can say whether it was set (${because(error)}): ${look}`);
    return 1;
  }
  let now: readonly CORSRule[];
  try {
    now = await readPolicy(s3, bucket);
  } catch (error) {
    say(`applied, but it could not be read back (${because(error)}): ${look}`);
    return 0;
  }
  say(`applied. now: ${JSON.stringify(now, null, 2)}`);
  return 0;
}

const USAGE = "Usage: tsx src/scripts/configure-splat-cors.ts [--apply [--replace]]";

async function main(argv: readonly string[]): Promise<number> {
  const say = (words: string): void => { process.stdout.write(`${words}\n`); };
  if (argv.some((arg) => arg !== "--apply" && arg !== "--replace")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const config = readR2Config(join(process.cwd(), ".env"));
  if (typeof config === "string") {
    process.stderr.write(`${config}\n`);
    return 1;
  }
  const s3 = new S3Client({
    region: "auto",
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  return configureTileReading(s3, config.bucket, { apply: argv.includes("--apply"), replace: argv.includes("--replace") }, say);
}

if (startedWithThisFile(process.argv[1], import.meta.url)) {
  main(operatorArguments(process.argv)).then((code) => { process.exitCode = code; }, (error: unknown) => {
    process.stderr.write(`The bucket's policy could not be read or set: ${because(error)}\n`);
    process.exitCode = 1;
  });
}
