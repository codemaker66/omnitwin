import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readShardReceipts, RECEIPT_FILE, requiredSuitesAcrossShards, verdictLine } from './api-required-suites.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'api-required-suites.mjs');
const expected = { runId: '48903715857', runAttempt: '2', commitSha: 'a'.repeat(40) };
const required = Array.from({ length: 11 }, (_, index) => `src/__tests__/suite-${index + 1}-postgres.test.ts`);

/** Four shards that between them ran every required suite once: suite n ran in shard (n mod 4) + 1. */
function receipts(shards = 4) {
  return Array.from({ length: shards }, (_, index) => ({ schemaVersion: 1, shard: { index: index + 1, count: shards },
    runId: expected.runId, runAttempt: '1', commitSha: expected.commitSha, required: [...required],
    ranInFull: required.filter((_, position) => position % shards === index), shortfalls: [] }));
}
const check = (list, shards = list.length) => requiredSuitesAcrossShards({ receipts: list, shards, expected });
function refused(title, mutate, pattern, shards = 4) {
  test(title, () => { const list = receipts(shards); mutate(list); assert.throws(() => check(list, shards), pattern); });
}

test('every required suite ran in full in exactly one shard', () => {
  assert.deepEqual(check(receipts()), { required: 11, shards: [3, 3, 3, 2] });
  assert.deepEqual(check(receipts(1)), { required: 11, shards: [11] });
  // A shard may hold no required suite at all, as long as the others hold them all.
  const uneven = receipts();
  uneven[0].ranInFull.push(...uneven[3].ranInFull.splice(0));
  assert.deepEqual(check(uneven), { required: 11, shards: [5, 3, 3, 0] });
  // A shard that passed in an earlier attempt of this run keeps its receipt.
  const rerun = receipts();
  rerun[2].runAttempt = '2';
  assert.deepEqual(check(rerun).shards, [3, 3, 3, 2]);
});

refused('a required suite that no shard ran is named', (list) => list[1].ranInFull.pop(),
  /: 1 required PostgreSQL suite\(s\) ran in no shard: src\/__tests__\/suite-10-postgres\.test\.ts$/u);
refused('a suite two shards both claim is refused', (list) => list[2].ranInFull.push(list[0].ranInFull[0]),
  /suite-1-postgres\.test\.ts ran in shard 1 and in shard 3$/u);
refused('a suite one shard lists twice is refused', (list) => list[0].ranInFull.push(list[0].ranInFull[0]), /shard 1: the list of suites that ran is malformed/u);
refused('a shard that reports a shortfall is refused', (list) => list[3].shortfalls.push({ file: required[3], reason: 'did not run 2 of 2 tests (skipped)' }),
  /shard 4: 1 required suite\(s\) did not run in full/u);
refused('a suite that is not on the required list is refused', (list) => list[0].ranInFull.push('src/__tests__/other.test.ts'), /shard 1: src\/__tests__\/other\.test\.ts is not a required suite/u);
refused('a missing receipt is refused', (list) => list.pop(), /4 shard receipts required/u);
refused('an extra receipt is refused', (list) => list.push(structuredClone(list[0])), /4 shard receipts required/u);
refused('a receipt in another shard\'s place is refused', (list) => list.reverse(), /shard 1: the receipt is for another shard/u);
refused('a receipt for another number of shards is refused', (list) => { list[0].shard.count = 5; }, /shard 1: the receipt is for another shard or another number of shards/u);
refused('a receipt from another run is refused', (list) => { list[1].runId = '48903715858'; }, /shard 2: the receipt is from another run or commit/u);
refused('a receipt from another commit is refused', (list) => { list[1].commitSha = 'b'.repeat(40); }, /shard 2: the receipt is from another run or commit/u);
refused('a receipt from a later attempt is refused', (list) => { list[1].runAttempt = '3'; }, /shard 2: the receipt is from a later attempt/u);
refused('a receipt with no attempt is refused', (list) => { list[1].runAttempt = null; }, /shard 2: the receipt is from a later attempt/u);
refused('shards that disagree about the required list are refused', (list) => list[3].required.pop(), /shard 4: names other required suites than shard 1 does/u);
refused('an empty required list proves nothing', (list) => { for (const receipt of list) { receipt.required = []; receipt.ranInFull = []; } },
  /shard 1: the list of required suites is empty or malformed/u);
refused('another schema is refused', (list) => { list[0].schemaVersion = 2; }, /shard 1: no receipt this check can read/u);
refused('something that is not a receipt is refused', (list) => { list[2] = null; }, /shard 3: no receipt this check can read/u);
refused('a receipt with no list of shortfalls is refused', (list) => { delete list[0].shortfalls; }, /shard 1: the list of shortfalls is malformed/u);

test('a run or a number of shards that is not known is refused before any receipt is read', () => {
  assert.throws(() => requiredSuitesAcrossShards({ receipts: receipts(), shards: 4, expected: { ...expected, commitSha: undefined } }), /the hosted run is not known/u);
  assert.throws(() => requiredSuitesAcrossShards({ receipts: receipts(), shards: 4, expected: { ...expected, runId: '' } }), /the hosted run is not known/u);
  assert.throws(() => requiredSuitesAcrossShards({ receipts: [], shards: 0, expected }), /number of shards/u);
  assert.throws(() => requiredSuitesAcrossShards({ receipts: receipts(), shards: '4', expected }), /number of shards/u);
});

// ---------------------------------------------------------------------------------------------
// The artifacts as actions/download-artifact leaves them
// ---------------------------------------------------------------------------------------------

function artifacts(t, layout) {
  const root = mkdtempSync(join(tmpdir(), 'api-required-suites-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, receipt] of Object.entries(layout)) {
    mkdirSync(join(root, name), { recursive: true });
    if (receipt !== null) writeFileSync(join(root, name, RECEIPT_FILE), typeof receipt === 'string' ? receipt : JSON.stringify(receipt));
  }
  return root;
}
const artifact = (shard, attempt = 1, run = expected.runId) => `api-vitest-report-${run}-${attempt}-shard-${shard}`;
function firstAttempt() {
  return Object.fromEntries(receipts().map((receipt, index) => [artifact(index + 1), receipt]));
}

test('the receipts are read from each shard\'s artifact, the newest attempt first', (t) => {
  const layout = firstAttempt();
  assert.deepEqual(readShardReceipts(artifacts(t, layout), 4, expected), receipts());
  // Shard 3 failed in attempt 1 and was run again by itself: its second receipt is the one read.
  const failed = receipts()[2]; failed.shortfalls = [{ file: required[2], reason: 'ran no tests' }]; failed.ranInFull = [];
  const again = { ...receipts()[2], runAttempt: '2' };
  const root = artifacts(t, { ...layout, [artifact(3)]: failed, [artifact(3, 2)]: again });
  const read = readShardReceipts(root, 4, expected);
  assert.deepEqual(read[2], again);
  assert.deepEqual(requiredSuitesAcrossShards({ receipts: read, shards: 4, expected }).shards, [3, 3, 3, 2]);
});

test('an artifact that is missing, foreign, unreadable or mislabelled is refused', (t) => {
  const without = firstAttempt(); delete without[artifact(2)];
  assert.throws(() => readShardReceipts(artifacts(t, without), 4, expected), /shard 2: no artifact from this run/u);
  assert.throws(() => readShardReceipts(artifacts(t, { ...firstAttempt(), [artifact(5)]: receipts()[0] }), 4, expected), /is for a shard beyond the 4 this run has/u);
  assert.throws(() => readShardReceipts(artifacts(t, { ...firstAttempt(), [artifact(1, 1, '1')]: receipts()[0] }), 4, expected), /is from another run/u);
  assert.throws(() => readShardReceipts(artifacts(t, { ...firstAttempt(), [artifact(1, 3)]: receipts()[0] }), 4, expected), /is from a later attempt than this one/u);
  assert.throws(() => readShardReceipts(artifacts(t, { ...firstAttempt(), 'playwright-results-1-1-shard-1': receipts()[0] }), 4, expected), /unexpected entry among the shard artifacts/u);
  assert.throws(() => readShardReceipts(artifacts(t, { ...firstAttempt(), [artifact(4)]: null }), 4, expected), /shard 4: .* holds no readable required-suites\.json/u);
  assert.throws(() => readShardReceipts(artifacts(t, { ...firstAttempt(), [artifact(4)]: '{ not json' }), 4, expected), /shard 4: .* holds no readable required-suites\.json/u);
  // A receipt copied into a newer attempt's folder still says which attempt wrote it.
  assert.throws(() => readShardReceipts(artifacts(t, { ...firstAttempt(), [artifact(4, 2)]: receipts()[3] }), 4, expected), /shard 4: the receipt in .* names another attempt/u);
  assert.throws(() => readShardReceipts(artifacts(t, firstAttempt()), 4, { ...expected, runId: undefined }), /the hosted run is not known/u);
});

function run(args, env, script = SCRIPT) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8',
    env: { ...process.env, GITHUB_RUN_ID: expected.runId, GITHUB_RUN_ATTEMPT: expected.runAttempt, GITHUB_SHA: expected.commitSha, ...env } });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('the command passes on a complete set of receipts and fails on anything else', (t) => {
  const root = artifacts(t, firstAttempt());
  assert.deepEqual(run(['--artifacts-root', root, '--shards', '4']),
    { status: 0, stdout: 'All 11 required PostgreSQL suites ran every test, each in exactly one of 4 shards (3, 3, 3, 2).\n', stderr: '' });
  assert.equal(verdictLine({ required: 11, shards: [3, 3, 3, 2] }), 'All 11 required PostgreSQL suites ran every test, each in exactly one of 4 shards (3, 3, 3, 2).');
  // The same receipts read as five shards, or as three, are not a complete set.
  assert.equal(run(['--artifacts-root', root, '--shards', '5']).status, 1);
  const three = run(['--artifacts-root', root, '--shards', '3']);
  assert.deepEqual({ status: three.status, stdout: three.stdout }, { status: 1, stdout: '' });
  assert.match(three.stderr, /^Required PostgreSQL suites across the API shards: .* is for a shard beyond the 3 this run has\n$/u);
  // Another commit, no run, no folder, and a command line that is not the one form.
  assert.equal(run(['--artifacts-root', root, '--shards', '4'], { GITHUB_SHA: 'b'.repeat(40) }).status, 1);
  assert.match(run(['--artifacts-root', root, '--shards', '4'], { GITHUB_RUN_ID: '' }).stderr, /the hosted run is not known/u);
  assert.equal(run(['--artifacts-root', join(root, 'absent'), '--shards', '4']).status, 1);
  for (const bad of [[], ['--artifacts-root', root], ['--shards', '4'], ['--artifacts-root', root, '--shards', '0'],
    ['--artifacts-root', root, '--shards', 'four'], ['--artifacts-root', root, '--shards', '4', '--extra', 'x'], ['--artifacts-root', root, '--shards']]) {
    const refusedRun = run(bad);
    assert.deepEqual({ status: refusedRun.status, stdout: refusedRun.stdout }, { status: 1, stdout: '' }, JSON.stringify(bad));
  }
});

test('started through a linked folder, the command still checks: it never exits 0 having checked nothing', (t) => {
  const root = artifacts(t, firstAttempt());
  const links = mkdtempSync(join(tmpdir(), 'api-required-suites-link-'));
  t.after(() => rmSync(links, { recursive: true, force: true }));
  // A junction needs no privilege on Windows; elsewhere the type is ignored and this is a symlink.
  const linked = join(links, 'scripts');
  symlinkSync(dirname(SCRIPT), linked, 'junction');
  const throughLink = join(linked, basename(SCRIPT));
  assert.deepEqual(run(['--artifacts-root', root, '--shards', '4'], {}, throughLink),
    { status: 0, stdout: 'All 11 required PostgreSQL suites ran every test, each in exactly one of 4 shards (3, 3, 3, 2).\n', stderr: '' });
  const nothingToRead = run(['--artifacts-root', join(root, 'absent'), '--shards', '4'], {}, throughLink);
  assert.deepEqual({ status: nothingToRead.status, stdout: nothingToRead.stdout }, { status: 1, stdout: '' });
  assert.match(nothingToRead.stderr, /^Required PostgreSQL suites across the API shards: /u);
});
