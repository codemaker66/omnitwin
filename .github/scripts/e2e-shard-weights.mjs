import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { BROWSER_POLICY } from '../gpu/reconcile-browser.mjs';

// How CI's browser shards are made to take about the same time.
//
// Playwright puts the cases in one order and cuts that order into shards by count, so shards
// of equal size can differ fourfold in running time. PWTEST_SHARD_WEIGHTS, which Playwright
// 1.59's runner reads, sets each shard's share of the count instead. The E2E job in
// .github/workflows/ci.yml sets it, and this file works out the shares from measured times.
//
// It is a Playwright reporter, so that it is handed the cases in the order, and in the
// groups, that Playwright itself cuts into shards:
//
//   cd packages/web
//   { cat ../../.github/gpu/gpu-tests.txt; echo; cat ../../.github/gpu/built-site-tests.txt; } > /tmp/not-cpu-tests.txt
//   E2E_SHARD_RESULTS=<folder> pnpm exec playwright test --list \
//     --test-list-invert=/tmp/not-cpu-tests.txt \
//     --reporter=../../.github/scripts/e2e-shard-weights.mjs
//
// The joined list leaves out what the shards leave out: the GPU worker's cases and the
// built-site job's (T-965), as the E2E job joins them.
//
// <folder> holds the shard results of one CI run or of several, as
// `gh run download <run> --pattern 'playwright-results-*' --dir <folder>/<run>` leaves them:
// a results.json for each shard. A case's time is its mean over the runs that hold it, since
// one runner is slower than the next and a shard cut on a single run's times took half as
// long again on the next. A case with no measured time, such as a new one, counts as the
// median case. The number of shards is the browser gate's own (BROWSER_POLICY.cpuShards).
//
// Nothing here decides what runs. The browser release gate requires every CPU case from the
// shards, each once, whatever the shares are; shares that have gone stale only make the
// shards uneven again.

/**
 * Cuts groups, in order, into `count` runs of neighbours so that the costliest run costs as
 * little as possible, and among such cuts the runs are as even as they can be. A group is
 * never split. `groups` lists `{ tests, cost }`; the answer is the number of tests in each run.
 */
export function balancedShares(groups, count) {
  if (!Number.isInteger(count) || count < 1) throw new Error('the number of shards must be a whole number, one or more');
  if (!Array.isArray(groups) || groups.length < count) throw new Error('fewer groups than shards');
  for (const group of groups) {
    if (!Number.isInteger(group?.tests) || group.tests < 1 || !Number.isFinite(group.cost) || group.cost < 0)
      throw new Error('every group needs a count of tests and a cost');
  }
  const size = groups.length;
  const costBefore = [0];
  for (const group of groups) costBefore.push(costBefore.at(-1) + group.cost);
  const span = (from, to) => costBefore[to] - costBefore[from];
  // plan(score) fills best[k][i]: the lowest score for the first i groups in k runs, where a
  // run's score comes from its cost and a plan's score from combine(earlier runs, last run).
  const plan = (combine, allowed) => {
    const best = Array.from({ length: count + 1 }, () => new Array(size + 1).fill(Infinity));
    const cutAt = Array.from({ length: count + 1 }, () => new Array(size + 1).fill(-1));
    best[0][0] = 0;
    for (let runs = 1; runs <= count; runs++) {
      for (let end = runs; end <= size - (count - runs); end++) {
        for (let start = runs - 1; start < end; start++) {
          const last = span(start, end);
          if (best[runs - 1][start] === Infinity || !allowed(last)) continue;
          const score = combine(best[runs - 1][start], last);
          if (score < best[runs][end]) { best[runs][end] = score; cutAt[runs][end] = start; }
        }
      }
    }
    return { score: best[count][size], cutAt };
  };
  const ceiling = plan((earlier, last) => Math.max(earlier, last), () => true).score;
  const { cutAt } = plan((earlier, last) => earlier + last * last, (last) => last <= ceiling);
  const shares = [];
  for (let runs = count, end = size; runs >= 1; runs--) {
    const start = cutAt[runs][end];
    shares.unshift(groups.slice(start, end).reduce((sum, group) => sum + group.tests, 0));
    end = start;
  }
  return shares;
}

/** The cost of each run of neighbours that `shares` cuts `groups` into, as Playwright would cut them. */
export function costOfShares(groups, shares) {
  const costs = shares.map(() => 0);
  let shard = 0, taken = 0, position = 0;
  for (const group of groups) {
    // A group goes to the shard that holds its first test.
    while (shard < shares.length - 1 && position >= taken + shares[shard]) { taken += shares[shard]; shard++; }
    costs[shard] += group.cost;
    position += group.tests;
  }
  return costs;
}

/**
 * Every case's measured time in milliseconds, by its id, from each results.json under
 * `folder`: the mean over the files that hold the case, one file being one shard of one run.
 */
export function measuredTimes(folder) {
  const measured = new Map();
  const visit = (directory, depth) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory() && depth < 4) visit(path, depth + 1);
      else if (entry.isFile() && entry.name === 'results.json') collect(JSON.parse(readFileSync(path, 'utf8')).suites ?? []);
    }
  };
  const collect = (suites) => {
    for (const suite of suites) {
      for (const spec of suite.specs ?? []) {
        const results = spec.tests?.[0]?.results ?? [];
        if (results.length === 0) continue;
        const known = measured.get(spec.id) ?? { total: 0, runs: 0 };
        known.total += results.reduce((sum, result) => sum + (result.duration ?? 0), 0);
        known.runs++;
        measured.set(spec.id, known);
      }
      collect(suite.suites ?? []);
    }
  };
  visit(folder, 0);
  return new Map([...measured].map(([id, { total, runs }]) => [id, total / runs]));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? 0 : sorted[Math.floor(sorted.length / 2)];
}

/** Playwright's own grouping of a project's cases, read from the copy the config resolves to. */
function playwrightGroups(config, suite, count) {
  const fromConfig = createRequire(config.configFile);
  const fromPlaywrightTest = createRequire(fromConfig.resolve('@playwright/test/package.json'));
  const file = join(dirname(fromPlaywrightTest.resolve('playwright/package.json')), 'lib', 'runner', 'testGroups.js');
  if (!existsSync(file)) throw new Error(`Playwright ${config.version} has no ${file}: this tool reads its grouping from there`);
  const { createTestGroups } = fromPlaywrightTest(file);
  return suite.suites.flatMap((project) => createTestGroups(project, count));
}

export default class ShardWeightsReporter {
  printsToStdio() { return true; }

  onBegin(config, suite) {
    this.config = config;
    this.suite = suite;
  }

  onEnd() {
    const folder = process.env.E2E_SHARD_RESULTS;
    if (!folder) throw new Error('set E2E_SHARD_RESULTS to the folder that holds a CI run\'s shard results');
    const count = BROWSER_POLICY.cpuShards;
    const times = measuredTimes(resolve(folder));
    const typical = median(times.values());
    let unmeasured = 0;
    const groups = playwrightGroups(this.config, this.suite, count).map((group) => ({ tests: group.tests.length,
      cost: group.tests.reduce((sum, test) => {
        if (!times.has(test.id)) unmeasured++;
        return sum + (times.get(test.id) ?? typical);
      }, 0) }));
    const cases = groups.reduce((sum, group) => sum + group.tests, 0);
    const shares = balancedShares(groups, count);
    const costs = costOfShares(groups, shares);
    const seconds = (cost) => `${Math.round(cost / 1000)} s`;
    const lines = [`${cases} cases in ${groups.length} groups; ${unmeasured} with no measured time count as the median, ${seconds(typical)}.`,
      `${count} shards; the slowest is predicted at ${seconds(Math.max(...costs))} of ${seconds(costs.reduce((sum, cost) => sum + cost, 0))} in all:`,
      ...shares.map((share, index) => `  shard ${index + 1}: ${String(share).padStart(4)} cases, ${seconds(costs[index])}`),
      `PWTEST_SHARD_WEIGHTS: "${shares.join(':')}"`];
    process.stdout.write(`${lines.join('\n')}\n`);
  }
}
