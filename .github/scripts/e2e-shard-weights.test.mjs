import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { balancedShares, costOfShares, measuredTimes } from './e2e-shard-weights.mjs';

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
    // A few cases added or removed later move each cut by a few cases, never a shard's worth.
    const grown = sizesFor(shares, sum(shares) + 7);
    grown.forEach((size, index) => assert.ok(Math.abs(size - shares[index]) <= 8, JSON.stringify({ shares, grown })));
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
