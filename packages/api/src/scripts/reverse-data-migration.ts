import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool as NeonPool } from "@neondatabase/serverless";
import { Pool as PgPool } from "pg";
import { z } from "zod";
import { isLocalDatabaseUrl } from "../db/client.js";
import { startedWithThisFile } from "../lib/operator-script.js";

// ---------------------------------------------------------------------------
// OPERATOR-RUN: reverse one data migration, in one transaction (T-773).
//
// The migrations are forward-only: the migrator applies what the journal has
// and the ledger lacks, and nothing undoes a file. A migration that rewrites
// rows (0110's shaped rooms) can carry a reverse beside it, at
// drizzle/reverse/<tag>.sql: the guarded mirror of the forward file, never
// journaled, pinned by the forward file's test to the same literals. This runs
// one of them.
//
//   - It runs only a reverse whose forward migration is in this build's
//     journal AND recorded in the database's ledger, with the forward file's
//     own checksum: there is nothing to reverse on a database the forward file
//     never ran on, and another file at that time is not this one's to undo.
//   - With no --apply it is a dry run: the reverse runs inside a transaction
//     that is rolled back, and the notices it raises say what it would do to
//     each row. A dry run is still a write that is rolled back: it locks the
//     rows it would change (FOR NO KEY UPDATE, at most 5 s to take them) until
//     the rollback. --apply commits the same transaction.
//   - Against production, --apply runs only with Blake's explicit yes, given
//     for that run; the dry run needs none.
//   - Either way it must name its target: --host must equal the host
//     DATABASE_URL connects to, because shape checks alone cannot tell
//     production from a clone; a URL that names another host in its query
//     (host= or hostaddr=) is refused. The URL comes from the environment only
//     (no .env file is read: the API package's .env names the production
//     database) and is never printed.
//   - It leaves the forward migration's row in the ledger, and nothing removes
//     it: every deployment and commit that carries the forward file then finds
//     nothing pending, so a redeploy or a CI or Deploy re-run never runs it
//     again (docs/engineering/room-floors.md, Rolling R2 back). To store the
//     forward data again, ship a new guarded migration.
//
// In the API's container (the service's own DATABASE_URL):
//   node --conditions=omnitwin-dist dist/scripts/reverse-data-migration.js <tag> --host <host>
//   node --conditions=omnitwin-dist dist/scripts/reverse-data-migration.js <tag> --host <host> --apply
// ---------------------------------------------------------------------------

const HERE = fileURLToPath(new URL(".", import.meta.url));
const API_ROOT = resolve(HERE, "../../");
export const MIGRATIONS_FOLDER = resolve(API_ROOT, "drizzle");
export const REVERSE_FOLDER = resolve(MIGRATIONS_FOLDER, "reverse");

const TAG_PATTERN = /^\d{4}_[a-z0-9_]+$/u;

/** The ledger drizzle's migrator keeps: one row per applied file, `created_at` its journal `when`. */
const DRIZZLE_LEDGER = "drizzle.__drizzle_migrations";
/** A schema-qualified table name, each part plain or double-quoted lower-case. */
const LEDGER_PATTERN = /^(?:[a-z_][a-z0-9_]*|"[a-z_][a-z0-9_]*")\.(?:[a-z_][a-z0-9_]*|"[a-z_][a-z0-9_]*")$/u;

const JournalSchema = z.object({
  entries: z.array(z.object({ tag: z.string().regex(TAG_PATTERN), when: z.number().int().positive() }).loose()),
}).loose();

/** A refusal the operator can act on; its message names no secret. */
export class ReverseRefused extends Error {}

type NoticeListener = (notice: { readonly message?: string }) => void;

/** One connection: the reverse and its BEGIN and COMMIT or ROLLBACK must share it. */
export interface ReverseClient {
  query(text: string, values?: unknown[]): Promise<{ readonly rows: readonly unknown[] }>;
  on(event: "notice", listener: NoticeListener): unknown;
  removeListener(event: "notice", listener: NoticeListener): unknown;
}

export interface ReverseOutcome {
  readonly tag: string;
  /** True when the transaction was committed; false for a dry run, which rolled back. */
  readonly applied: boolean;
  /** What the reverse said about each row, in order. */
  readonly notices: readonly string[];
}

/** The forward migration's journal `when`, or a refusal when this build does not carry it. */
async function forwardWhen(tag: string, migrationsFolder: string): Promise<number> {
  const journal = JournalSchema.parse(JSON.parse(await readFile(resolve(migrationsFolder, "meta/_journal.json"), "utf8")));
  const entry = journal.entries.find((candidate) => candidate.tag === tag);
  if (entry === undefined) throw new ReverseRefused(`${tag} is not in this build's migration journal`);
  return entry.when;
}

/** The checksums the migrator may have written for the forward file: of its bytes as they are here, or with plain line endings. */
async function forwardHashes(tag: string, migrationsFolder: string): Promise<ReadonlySet<string>> {
  let text: string;
  try {
    text = await readFile(resolve(migrationsFolder, `${tag}.sql`), "utf8");
  } catch {
    throw new ReverseRefused(`${tag} has no migration file in this build`);
  }
  return new Set([text, text.replace(/\r\n?/gu, "\n")].map((version) => createHash("sha256").update(version).digest("hex")));
}

async function reverseText(tag: string, reverseFolder: string): Promise<string> {
  try {
    return await readFile(resolve(reverseFolder, `${tag}.sql`), "utf8");
  } catch {
    throw new ReverseRefused(`${tag} has no reverse file`);
  }
}

/**
 * Runs the reverse of `tag` on `client` in one transaction: committed with
 * `apply`, rolled back without. Refuses before writing anything when the tag is
 * unknown, has no reverse, or was never applied to this database, or when the
 * ledger holds another file's checksum at its time. A reverse that raises (a row it
 * does not recognise) is rolled back and rethrown.
 */
export async function runReverse(
  client: ReverseClient,
  tag: string,
  options: {
    readonly apply: boolean;
    readonly migrationsFolder?: string;
    readonly reverseFolder?: string;
    /** The migrator's ledger, schema-qualified; the default is drizzle's own. A test names a ledger of its own. */
    readonly ledger?: string;
  },
): Promise<ReverseOutcome> {
  if (!TAG_PATTERN.test(tag)) throw new ReverseRefused("A migration tag looks like 0110_trades_hall_drawn_floors");
  const ledger = options.ledger ?? DRIZZLE_LEDGER;
  if (!LEDGER_PATTERN.test(ledger)) throw new ReverseRefused("The ledger must be a schema-qualified table name");
  const migrationsFolder = options.migrationsFolder ?? MIGRATIONS_FOLDER;
  const when = await forwardWhen(tag, migrationsFolder);
  const hashes = await forwardHashes(tag, migrationsFolder);
  const text = await reverseText(tag, options.reverseFolder ?? REVERSE_FOLDER);
  const found = await client.query("SELECT to_regclass($1) IS NOT NULL AS present", [ledger]);
  const present = (found.rows[0] as { readonly present?: unknown } | undefined)?.present === true;
  // The name is checked against LEDGER_PATTERN above; a table name cannot be a query parameter.
  const recorded = present
    ? (await client.query(`SELECT hash FROM ${ledger} WHERE created_at = $1`, [when])).rows
    : [];
  if (recorded.length === 0) throw new ReverseRefused(`${tag} was never applied to this database; there is nothing to reverse`);
  if (!recorded.every((row) => hashes.has(String((row as { readonly hash?: unknown }).hash)))) {
    throw new ReverseRefused(`This database's ledger holds another file at ${tag}'s time; nothing was reversed`);
  }

  const notices: string[] = [];
  const listen: NoticeListener = (notice) => { notices.push(notice.message ?? ""); };
  client.on("notice", listen);
  try {
    await client.query("BEGIN");
    try {
      await client.query(text);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
    await client.query(options.apply ? "COMMIT" : "ROLLBACK");
  } finally {
    client.removeListener("notice", listen);
  }
  return { tag, applied: options.apply, notices };
}

export interface ReverseArguments {
  readonly tag: string;
  readonly apply: boolean;
  readonly host: string;
}

/** `<tag> --host <host> [--apply]`; refuses anything else. */
export function parseArguments(argv: readonly string[]): ReverseArguments {
  const hostIndex = argv.indexOf("--host");
  const host = hostIndex === -1 ? undefined : argv[hostIndex + 1];
  const known = new Set(["--host", "--apply"]);
  const unknown = argv.find((value, index) => value.startsWith("--") && !known.has(value) && index !== hostIndex + 1);
  if (unknown !== undefined) throw new ReverseRefused(`Unknown option ${unknown}`);
  const positional = argv.filter((value, index) => !value.startsWith("--") && (hostIndex === -1 || index !== hostIndex + 1));
  const [tag] = positional;
  if (tag === undefined || positional.length !== 1) throw new ReverseRefused("Name one migration tag to reverse");
  if (host === undefined || host.startsWith("--") || host.trim() === "") {
    throw new ReverseRefused("--host must name the database host this runs against");
  }
  return { tag, apply: argv.includes("--apply"), host };
}

/**
 * The database URL an operator's run may use: DATABASE_URL, present and a URL,
 * whose host is the one --host names, with no host= or hostaddr= in its query
 * (the driver would connect there instead). Refuses otherwise, before any
 * connection; the refusal never repeats the URL.
 */
export function checkTarget(databaseUrl: string | undefined, host: string): string {
  if (databaseUrl === undefined || databaseUrl.trim() === "") throw new ReverseRefused("DATABASE_URL is required");
  let url: URL;
  try { url = new URL(databaseUrl); } catch { throw new ReverseRefused("DATABASE_URL is not a URL"); }
  if (url.searchParams.has("host") || url.searchParams.has("hostaddr")) {
    throw new ReverseRefused("DATABASE_URL names a host in its query; nothing was run");
  }
  if (url.hostname !== host) throw new ReverseRefused("--host does not name DATABASE_URL's host; nothing was run");
  return databaseUrl;
}

export interface OperatorRun {
  readonly tag: string;
  readonly apply: boolean;
  readonly databaseUrl: string;
}

/** What an operator's command line and environment ask for, checked: the tag, whether to commit, and the target. */
export function operatorRun(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): OperatorRun {
  const args = parseArguments(argv);
  return { tag: args.tag, apply: args.apply, databaseUrl: checkTarget(env["DATABASE_URL"], args.host) };
}

/** One connection for an operator's run, and how to give it back. */
export interface OperatorConnection {
  readonly client: ReverseClient;
  release(): Promise<void>;
}

/** Where an operator's run reports: its record on success, one bounded line on failure. */
export interface OperatorOutput {
  log(line: string): void;
  error(line: string): void;
}

/** What a failed run may say: a refusal and the reverse's own named conflict (23514) carry no secret; anything else is not echoed. */
function operatorFailure(error: unknown): { readonly status: "failed"; readonly reason: string; readonly code?: string } {
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as { readonly code: unknown }).code) : undefined;
  const reason = error instanceof ReverseRefused || (code === "23514" && error instanceof Error)
    ? error.message
    : "The reverse failed; no commit was reported";
  return { status: "failed", reason, ...(code === undefined ? {} : { code }) };
}

/**
 * The operator's command as the script runs it: reads the command line and
 * the target, connects, runs the reverse (committed only with --apply), gives
 * the connection back and reports. Returns the exit code. Nothing connects
 * before the target is checked, and a failure reports only a bounded line,
 * never the URL. Once the reverse has reported, what it did is said first: a
 * connection that then fails to close is reported as that, never as a reverse
 * that failed.
 */
export async function runOperator(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  connect: (databaseUrl: string) => Promise<OperatorConnection>,
  output: OperatorOutput,
): Promise<number> {
  let connection: OperatorConnection;
  let outcome: ReverseOutcome;
  try {
    const run = operatorRun(argv, env);
    connection = await connect(run.databaseUrl);
    try {
      outcome = await runReverse(connection.client, run.tag, { apply: run.apply });
    } catch (error: unknown) {
      // The reverse's own failure is what the operator needs; a connection
      // that also fails to close adds nothing to it.
      await connection.release().catch(() => undefined);
      throw error;
    }
  } catch (error: unknown) {
    output.error(JSON.stringify(operatorFailure(error)));
    return 1;
  }
  output.log(JSON.stringify({ status: outcome.applied ? "reversed" : "dry run, rolled back", ...outcome }, null, 2));
  try {
    await connection.release();
  } catch {
    const done = outcome.applied ? "The reverse was committed" : "The dry run was rolled back";
    output.error(JSON.stringify({ status: "failed", reason: `${done}; the connection did not close cleanly` }));
    return 1;
  }
  return 0;
}

/** The API's own drivers: pg for a local database, Neon's for a remote one. */
async function connectPool(databaseUrl: string): Promise<OperatorConnection> {
  const pool = isLocalDatabaseUrl(databaseUrl)
    ? new PgPool({ connectionString: databaseUrl, max: 1 })
    : new NeonPool({ connectionString: databaseUrl, max: 1 });
  try {
    const client = await pool.connect();
    return { client, release: async () => { client.release(); await pool.end(); } };
  } catch (error: unknown) {
    await pool.end();
    throw error;
  }
}

if (startedWithThisFile(process.argv[1], import.meta.url)) {
  void runOperator(process.argv.slice(2), process.env, connectPool, {
    // eslint-disable-next-line no-console -- the operator's record of what was reversed, or would be
    log: (line) => { console.log(line); },
    // eslint-disable-next-line no-console -- deliberately bounded operator error
    error: (line) => { console.error(line); },
  }).then((code) => { process.exitCode = code; });
}
