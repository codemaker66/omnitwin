import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import ShardWeightsReporter, { balancedShares, costOfShares, measuredTimes, sharesByTime, timesTable } from './e2e-shard-weights.mjs';

/** The repository's own table of times. */
const TIMES = new URL('./e2e-shard-times.json', import.meta.url);
const singles = (costs) => costs.map((cost) => ({ tests: 1, cost }));
const sum = (values) => values.reduce((total, value) => total + value, 0);

/** The lowest possible cost of the costliest run, by trying every way to cut. */
function bestByTrying(groups, count) {
  let best = Infinity;
  const cut = (start, runs, worst) => {
    if (runs === 1) { best = Math.min(best, Math.max(worst, sum(groups.slice(start).map((group) => group.cost)))); return; }
    for (let end = start + 1; end <= groups.length - (runs - 1); end++)
      cut(end, runs - 1, Math.max(worst, sum(groups.slice(start, end).map((group) => group.cost))));
  };
  cut(0, count, 0);
  return best;
}

/** A small generator, so the cases are the same on every run. */
function sequence(seed) {
  let state = seed;
  return () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; };
}

test('shares follow time, not count: the slow cases get shards of their own', () => {
  assert.deepEqual(balancedShares(singles([5, 1, 1, 1, 5, 1, 1, 1]), 2), [4, 4]);
  assert.deepEqual(balancedShares(singles([9, 1, 1, 1, 1, 1, 1, 1, 1, 1]), 2), [1, 9]);
  assert.deepEqual(balancedShares(singles([1, 1, 1, 1, 8, 8, 1, 1, 1, 1]), 4), [4, 1, 1, 4]);
  // Equal costs come out as equal counts, and one shard takes everything.
  assert.deepEqual(balancedShares(singles(Array(12).fill(3)), 4), [3, 3, 3, 3]);
  assert.deepEqual(balancedShares(singles([4, 2, 7]), 1), [3]);
  // As many shards as groups: one each, whatever they cost.
  assert.deepEqual(balancedShares(singles([4, 0, 7]), 3), [1, 1, 1]);
});

test('the costliest shard is as cheap as any cut can make it, and the cut uses every case once', () => {
  const next = sequence(20261212);
  for (let round = 0; round < 300; round++) {
    const size = 2 + Math.floor(next() * 9);
    const count = 1 + Math.floor(next() * Math.min(size, 5));
    const groups = Array.from({ length: size }, () => ({ tests: 1 + Math.floor(next() * 4), cost: next() < 0.2 ? 0 : Math.floor(next() * 90) }));
    const shares = balancedShares(groups, count);
    assert.equal(shares.length, count);
    assert.equal(sum(shares), sum(groups.map((group) => group.tests)));
    assert.ok(shares.every((share) => Number.isInteger(share) && share >= 1), JSON.stringify(shares));
    const costs = costOfShares(groups, shares);
    assert.equal(sum(costs), sum(groups.map((group) => group.cost)));
    assert.equal(Math.max(...costs), bestByTrying(groups, count), JSON.stringify({ groups, count, shares }));
  }
});

test('a group is never split: every cut falls between two groups', () => {
  const groups = [{ tests: 3, cost: 10 }, { tests: 1, cost: 10 }, { tests: 5, cost: 10 }, { tests: 2, cost: 10 }];
  assert.deepEqual(balancedShares(groups, 2), [4, 7]);
  assert.deepEqual(balancedShares(groups, 4), [3, 1, 5, 2]);
  const next = sequence(7);
  for (let round = 0; round < 100; round++) {
    const many = Array.from({ length: 12 }, () => ({ tests: 1 + Math.floor(next() * 6), cost: Math.floor(next() * 50) }));
    const starts = new Set();
    let position = 0;
    for (const group of many) { starts.add(position); position += group.tests; }
    let boundary = 0;
    for (const share of balancedShares(many, 5)) { assert.ok(starts.has(boundary)); boundary += share; }
  }
});

test('among cuts with the same costliest shard, the others are as even as they can be', () => {
  // 10 must stand alone; the six 2s then split 3 and 3, not 5 and 1.
  assert.deepEqual(balancedShares(singles([10, 2, 2, 2, 2, 2, 2]), 3), [1, 3, 3]);
});

test('a group belongs to the shard that holds its first test, as in Playwright', () => {
  const groups = [{ tests: 4, cost: 1 }, { tests: 4, cost: 2 }, { tests: 4, cost: 4 }];
  // Shares that cut inside a group: the group stays whole, with the shard its first test falls in.
  assert.deepEqual(costOfShares(groups, [6, 6]), [3, 4]);
  assert.deepEqual(costOfShares(groups, [3, 9]), [1, 6]);
  assert.deepEqual(costOfShares(groups, [1, 1, 10]), [1, 0, 6]);
  assert.deepEqual(costOfShares(groups, [12]), [7]);
});

test('shares given to Playwright as weights come back as the same shard sizes', () => {
  // Playwright 1.59's own arithmetic (lib/runner/testGroups.js, filterForShard).
  const sizesFor = (weights, total) => {
    const totalWeight = sum(weights);
    const sizes = weights.map((weight) => Math.floor(weight * total / totalWeight));
    const remainder = total - sum(sizes);
    for (let index = 0; index < remainder; index++) sizes[index % sizes.length]++;
    return sizes;
  };
  const next = sequence(445);
  for (let round = 0; round < 200; round++) {
    const shares = Array.from({ length: 8 }, () => 1 + Math.floor(next() * 120));
    assert.deepEqual(sizesFor(shares, sum(shares)), shares);
  }
});

test('the table of times: a file\'s usual case, and by its own name each case that is far from it', () => {
  const cases = [...[1.04, 1.1, 9.96, 6.19].map((seconds, index) => ({ file: 'b.spec.ts', title: `case ${index}`, seconds })),
    { file: 'a.spec.ts', title: 'in a group \u203a only one', seconds: 0.004 }];
  assert.deepEqual(timesTable(cases), { 'a.spec.ts': 0, 'b.spec.ts': 6.2, 'b.spec.ts \u203a case 0': 1, 'b.spec.ts \u203a case 1': 1.1 });
  // 3.8 seconds from the usual one: counted as usual. The order is the same whatever order the cases come in.
  assert.equal(JSON.stringify(timesTable([...cases].reverse())), JSON.stringify(timesTable(cases)));
});

test('the shares follow the table: a case\'s own time, else its file\'s usual, and a new file counts as the middle one', () => {
  const table = { 'a.spec.ts': 1, 'b.spec.ts': 2, 'b.spec.ts \u203a slow': 30, 'c.spec.ts': 5 };
  const one = (file, title = 'x') => [{ file, title }];
  const together = [{ file: 'b.spec.ts', title: 'quick' }, { file: 'b.spec.ts', title: 'slow' }];
  assert.deepEqual(sharesByTime([one('a.spec.ts'), together, one('new.spec.ts'), one('c.spec.ts')], table, 3), { shares: [1, 2, 2], costs: [1, 32, 7] });
  for (const wrong of ['3', null, -1, NaN]) assert.throws(() => sharesByTime([one('a.spec.ts')], { 'a.spec.ts': wrong }, 1), /a\.spec\.ts needs a number of seconds/u);
  // Without a time every cut costs the same, and the first one found gave the last shard nearly every case.
  for (const none of [{}, { 'a.spec.ts': 0, 'c.spec.ts': 0 }])
    assert.throws(() => sharesByTime([one('a.spec.ts'), together, one('c.spec.ts')], none, 2), /no case has a time above zero/u);
});

test('a case that is added does not hand one shard a whole file more, as shares written down did', () => {
  // Ten quick cases, then a file whose sixteen cases stay together, then more: cut in front of that file.
  const quick = (file, count) => Array.from({ length: count }, (_, index) => [{ file, title: `case ${index}` }]);
  const together = Array.from({ length: 16 }, (_, index) => ({ file: 'whole.spec.ts', title: `case ${index}` }));
  const table = { 'first.spec.ts': 8, 'whole.spec.ts': 4, 'last.spec.ts': 2 };
  const before = [...quick('first.spec.ts', 10), together, ...quick('last.spec.ts', 8)];
  assert.deepEqual(sharesByTime(before, table, 2), { shares: [10, 24], costs: [80, 80] });
  // One case more at the end. The old shares, dealt out over 35 cases as Playwright does, cut one case later.
  const after = [...before, ...quick('last.spec.ts', 1)];
  assert.deepEqual(costOfShares(after.map((group) => ({ tests: group.length, cost: group.reduce((all, { file }) => all + table[file], 0) })), [11, 24]), [144, 18]);
  assert.deepEqual(sharesByTime(after, table, 2), { shares: [10, 25], costs: [80, 82] });
});

test('the reporter leaves the shares to the steps that follow, by the times in the repository, and a failure is the listing\'s own', (t) => {
  // A stand-in for Playwright's package, which this job does not install: every case is a group of its own.
  const folder = mkdtempSync(join(tmpdir(), 'e2e-shard-weights-')), inside = join(folder, 'node_modules'), left = join(folder, 'env');
  const before = process.env.GITHUB_ENV, write = process.stdout.write, complain = process.stderr.write;
  t.after(() => {
    if (before === undefined) delete process.env.GITHUB_ENV; else process.env.GITHUB_ENV = before;
    process.stdout.write = write; process.stderr.write = complain;
    rmSync(folder, { recursive: true, force: true });
  });
  mkdirSync(join(inside, '@playwright', 'test'), { recursive: true });
  mkdirSync(join(inside, 'playwright', 'lib', 'runner'), { recursive: true });
  for (const name of ['@playwright/test', 'playwright']) writeFileSync(join(inside, name, 'package.json'), JSON.stringify({ name }));
  writeFileSync(join(inside, 'playwright', 'lib', 'runner', 'testGroups.js'), 'exports.createTestGroups = (project) => project.tests.map((test) => ({ tests: [test] }));');
  // The slowest case that the repository's own table names, and two of its file that it does not: nine cases for eight shards, so those two share one.
  const table = JSON.parse(readFileSync(TIMES, 'utf8'));
  const [[slowest]] = Object.entries(table).filter(([name]) => name.includes(' \u203a ')).sort(([, a], [, b]) => b - a);
  const [file, ...title] = slowest.split(' \u203a ');
  const one = (...own) => ({ id: own.join(' '), location: { file: join(folder, 'e2e', ...file.split('/')) }, titlePath: () => ['', 'chromium', file, ...own] });
  const tests = Array.from({ length: 9 }, (_, index) => (index === 3 || index === 4 ? one(`new ${index}`) : one(...title)));
  const reporter = (configFile) => {
    const made = new ShardWeightsReporter();
    made.onBegin({ configFile, rootDir: join(folder, 'e2e'), version: 'stand-in' }, { suites: [{ tests }] });
    return made;
  };
  process.env.GITHUB_ENV = left;
  let said = '';
  process.stdout.write = (words) => { said += words; return true; };
  assert.equal(reporter(join(folder, 'playwright.config.ts')).onEnd(), undefined);
  process.stdout.write = write;
  assert.equal(readFileSync(left, 'utf8'), 'PWTEST_SHARD_WEIGHTS=1:1:1:2:1:1:1:1\n');
  assert.match(said, /9 cases in 9 groups, by the times in e2e-shard-times\.json/u);
  // Playwright itself is not where it is looked for: told as the listing's failure, and nothing is left to the steps that follow.
  rmSync(left);
  process.stderr.write = (words) => { said += words; return true; };
  assert.deepEqual(reporter(join(tmpdir(), 'nowhere', 'playwright.config.ts')).onEnd(), { status: 'failed' });
  process.stderr.write = complain;
  assert.match(said, /Cannot find module/u);
  assert.throws(() => readFileSync(left), /ENOENT/u);
  // New times are asked for, and the folder holds none, or only other cases', or none above zero: a failure too, and the
  // repository keeps the times it has.
  const kept = readFileSync(TIMES, 'utf8'), results = join(folder, 'results'), asked = process.env.E2E_SHARD_RESULTS;
  t.after(() => {
    if (asked === undefined) delete process.env.E2E_SHARD_RESULTS; else process.env.E2E_SHARD_RESULTS = asked;
    if (readFileSync(TIMES, 'utf8') !== kept) writeFileSync(TIMES, kept);
  });
  mkdirSync(results);
  process.env.E2E_SHARD_RESULTS = results;
  const measured = (id, duration) => JSON.stringify({ suites: [{ specs: [{ id, tests: [{ results: [{ duration }] }] }] }] });
  for (const [found, why] of [[null, /no case of this suite was measured/u], [measured('another case', 900), /no case of this suite was measured/u],
    [measured('new 3', 0), /no case has a time above zero/u]]) {
    if (found !== null) writeFileSync(join(results, 'results.json'), found);
    said = '';
    process.stderr.write = (words) => { said += words; return true; };
    assert.deepEqual(reporter(join(folder, 'playwright.config.ts')).onEnd(), { status: 'failed' });
    process.stderr.write = complain;
    assert.match(said, why);
    assert.throws(() => readFileSync(left), /ENOENT/u);
    assert.equal(readFileSync(TIMES, 'utf8'), kept);
  }
});

test('what cannot be cut is refused', () => {
  assert.throws(() => balancedShares(singles([1, 2]), 3), /fewer groups than shards/u);
  assert.throws(() => balancedShares(singles([1, 2]), 0), /number of shards/u);
  assert.throws(() => balancedShares(singles([1, 2]), 1.5), /number of shards/u);
  assert.throws(() => balancedShares('groups', 1), /fewer groups than shards/u);
  for (const group of [{ tests: 0, cost: 1 }, { tests: 1.5, cost: 1 }, { tests: 1, cost: -1 }, { tests: 1, cost: NaN }, { tests: 1 }, null])
    assert.throws(() => balancedShares([group], 1), /every group needs a count of tests and a cost/u, JSON.stringify(group));
});

test('measured times are read from every shard\'s results: retries added together, and the mean over runs', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'e2e-shard-weights-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const results = (specs) => JSON.stringify({ suites: [{ title: 'a.spec.ts', specs: specs.slice(0, 1), suites: [{ title: 'inner', specs: specs.slice(1) }] }] });
  const spec = (id, durations) => ({ id, tests: [{ results: durations.map((duration) => ({ duration })) }] });
  mkdirSync(join(folder, 'playwright-results-1-1-shard-1', 'playwright-report'), { recursive: true });
  mkdirSync(join(folder, 'playwright-results-1-1-shard-2', 'playwright-report'), { recursive: true });
  writeFileSync(join(folder, 'playwright-results-1-1-shard-1', 'playwright-report', 'results.json'), results([spec('a', [1200]), spec('b', [300, 450])]));
  writeFileSync(join(folder, 'playwright-results-1-1-shard-2', 'playwright-report', 'results.json'), results([spec('c', [0]), spec('listed-only', [])]));
  // A listing has no results, and other files are not read.
  writeFileSync(join(folder, 'playwright-results-1-1-shard-2', 'playwright-report', 'inventory.json'), results([spec('d', [99])]));
  assert.deepEqual([...measuredTimes(folder)].sort(), [['a', 1200], ['b', 750], ['c', 0]]);
  // A second run of the same cases: each case's time is the mean of the two, and a case only one run holds keeps its own.
  mkdirSync(join(folder, 'later-run', 'playwright-results-2-1-shard-1', 'playwright-report'), { recursive: true });
  writeFileSync(join(folder, 'later-run', 'playwright-results-2-1-shard-1', 'playwright-report', 'results.json'), results([spec('a', [1800]), spec('b', [250]), spec('e', [40])]));
  assert.deepEqual([...measuredTimes(folder)].sort(), [['a', 1500], ['b', 500], ['c', 0], ['e', 40]]);
});
