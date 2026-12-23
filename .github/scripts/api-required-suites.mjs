import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// CI runs the API's test files in shards, one job each, so no one job's report holds every
// PostgreSQL suite that must run. Each shard checks the required suites in its own report
// (packages/api/src/scripts/check-required-postgres-suites.ts with --shard) and uploads what
// it found as a receipt. This file is the other half: it reads every shard's receipt and
// passes only when each required suite ran every test in exactly one shard.
//
// It fails closed. A receipt that is missing, is for another shard, run or commit, lists a
// suite that did not run in full, or disagrees with the others about which suites are
// required is refused, and so is a required suite that no shard ran or that two shards ran.
//
// The receipts are taken from the newest attempt of each shard's job that left an artifact
// in this run. A shard that succeeds always leaves one: its upload fails without files. GitHub
// lets a failed job be run again by itself, and the shards that passed are not run again.
// Where the later attempt is handed their receipts, those stand, as their job results do.
// Where it is not (the receipts are kept seven days, and GitHub does not promise an earlier
// attempt's artifacts to a later one), this check refuses, and running every job again makes
// each receipt anew.
export const RECEIPT_FILE = 'required-suites.json';
const ARTIFACT = /^api-vitest-report-([1-9]\d*)-([1-9]\d*)-shard-([1-9]\d*)$/u;
const WHOLE_NUMBER = /^[1-9]\d*$/u;
const COMMIT = /^[0-9a-f]{40}$/u;

const requireThat = (condition, message) => { if (!condition) throw new Error(message); };
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const requireKnownRun = (expected) => requireThat(object(expected) && WHOLE_NUMBER.test(expected.runId ?? '')
  && WHOLE_NUMBER.test(expected.runAttempt ?? '') && COMMIT.test(expected.commitSha ?? ''), 'the hosted run is not known');
const distinctNames = (value) => Array.isArray(value) && value.every((entry) => typeof entry === 'string' && entry !== '')
  && new Set(value).size === value.length;

/**
 * Requires every required suite to have run in full in exactly one shard.
 * `receipts` holds one receipt per shard, in shard order; `expected` is this run:
 * `{ runId, runAttempt, commitSha }`, as text. Returns the count of suites per shard.
 */
export function requiredSuitesAcrossShards({ receipts, shards, expected }) {
  requireThat(Number.isInteger(shards) && shards >= 1, 'the number of shards must be a whole number, one or more');
  requireKnownRun(expected);
  requireThat(Array.isArray(receipts) && receipts.length === shards, `${shards} shard receipts required`);
  let required = null;
  const ranIn = new Map();
  const perShard = [];
  for (let index = 1; index <= shards; index++) {
    const receipt = receipts[index - 1], label = `shard ${index}`;
    requireThat(object(receipt) && receipt.schemaVersion === 1, `${label}: no receipt this check can read`);
    requireThat(object(receipt.shard) && receipt.shard.index === index && receipt.shard.count === shards,
      `${label}: the receipt is for another shard or another number of shards`);
    requireThat(receipt.runId === expected.runId && receipt.commitSha === expected.commitSha,
      `${label}: the receipt is from another run or commit`);
    requireThat(typeof receipt.runAttempt === 'string' && WHOLE_NUMBER.test(receipt.runAttempt)
      && Number(receipt.runAttempt) <= Number(expected.runAttempt), `${label}: the receipt is from a later attempt than this one`);
    requireThat(distinctNames(receipt.required) && receipt.required.length > 0, `${label}: the list of required suites is empty or malformed`);
    requireThat(distinctNames(receipt.ranInFull), `${label}: the list of suites that ran is malformed`);
    requireThat(Array.isArray(receipt.shortfalls), `${label}: the list of shortfalls is malformed`);
    requireThat(receipt.shortfalls.length === 0, `${label}: ${receipt.shortfalls.length} required suite(s) did not run in full`);
    if (required === null) required = receipt.required;
    else requireThat(JSON.stringify(receipt.required) === JSON.stringify(required), `${label}: names other required suites than shard 1 does`);
    for (const file of receipt.ranInFull) {
      requireThat(required.includes(file), `${label}: ${file} is not a required suite`);
      requireThat(!ranIn.has(file), `${file} ran in shard ${ranIn.get(file)} and in ${label}`);
      ranIn.set(file, index);
    }
    perShard.push(receipt.ranInFull.length);
  }
  const unrun = required.filter((file) => !ranIn.has(file));
  requireThat(unrun.length === 0, `${unrun.length} required PostgreSQL suite(s) ran in no shard: ${unrun.join(', ')}`);
  return { required: required.length, shards: perShard };
}

/**
 * The one line a passing check prints. The workflow step requires this line as well as the
 * exit code, so that a start which checked nothing cannot read as a pass.
 */
export function verdictLine({ required, shards }) {
  return `All ${required} required PostgreSQL suites ran every test, each in exactly one of ${shards.length} shards (${shards.join(', ')}).`;
}

/**
 * Reads the receipt of each shard from the folders `actions/download-artifact` leaves under
 * `root`, one per artifact, named api-vitest-report-<run>-<attempt>-shard-<n>. For a shard
 * with folders from several attempts, the newest attempt is the one read.
 */
export function readShardReceipts(root, shards, expected) {
  requireThat(Number.isInteger(shards) && shards >= 1, 'the number of shards must be a whole number, one or more');
  requireKnownRun(expected);
  const newest = new Map();
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const match = ARTIFACT.exec(entry.name);
    requireThat(entry.isDirectory() && match !== null, `unexpected entry among the shard artifacts: ${entry.name}`);
    const [, runId, attempt, shard] = match;
    requireThat(runId === expected.runId, `${entry.name} is from another run`);
    requireThat(Number(shard) <= shards, `${entry.name} is for a shard beyond the ${shards} this run has`);
    requireThat(Number(attempt) <= Number(expected.runAttempt), `${entry.name} is from a later attempt than this one`);
    const known = newest.get(Number(shard));
    if (known === undefined || Number(attempt) > known.attempt) newest.set(Number(shard), { attempt: Number(attempt), name: entry.name });
  }
  const receipts = [];
  for (let index = 1; index <= shards; index++) {
    const found = newest.get(index);
    requireThat(found !== undefined, `shard ${index}: no artifact from this run`);
    let receipt;
    try { receipt = JSON.parse(readFileSync(resolve(root, found.name, RECEIPT_FILE), 'utf8')); }
    catch (error) { throw new Error(`shard ${index}: ${found.name} holds no readable ${RECEIPT_FILE} (${error.message})`); }
    requireThat(object(receipt) && receipt.runAttempt === String(found.attempt), `shard ${index}: the receipt in ${found.name} names another attempt`);
    receipts.push(receipt);
  }
  return receipts;
}

function options(argv) {
  const values = new Map();
  requireThat(argv.length % 2 === 0, 'options require values');
  for (let index = 0; index < argv.length; index += 2) {
    requireThat(argv[index].startsWith('--') && !values.has(argv[index]), 'invalid or duplicate option');
    values.set(argv[index], argv[index + 1]);
  }
  return values;
}

function main() {
  const values = options(process.argv.slice(2));
  const root = values.get('--artifacts-root'), shardsText = values.get('--shards');
  requireThat(values.size === 2 && typeof root === 'string' && root !== '' && WHOLE_NUMBER.test(shardsText ?? ''),
    'expected --artifacts-root <folder> and --shards <number>');
  const shards = Number(shardsText);
  const expected = { runId: process.env.GITHUB_RUN_ID, runAttempt: process.env.GITHUB_RUN_ATTEMPT, commitSha: process.env.GITHUB_SHA };
  const result = requiredSuitesAcrossShards({ receipts: readShardReceipts(resolve(root), shards, expected), shards, expected });
  process.stdout.write(`${verdictLine(result)}\n`);
}

/**
 * Whether node was started with this file. Node names the main module by its real path, so
 * a start through a linked folder must be compared by real path too: taken for an import, the
 * file would check nothing and still exit 0.
 */
function startedWithThisFile() {
  const entry = process.argv[1];
  if (!entry) return false;
  if (import.meta.url === pathToFileURL(resolve(entry)).href) return true;
  try { return import.meta.url === pathToFileURL(realpathSync(resolve(entry))).href; } catch { return false; }
}

if (startedWithThisFile()) {
  try { main(); } catch (error) {
    process.stderr.write(`Required PostgreSQL suites across the API shards: ${error.message}\n`);
    process.exitCode = 1;
  }
}
