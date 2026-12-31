import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// How CI has done in the last days, from GitHub's own record of its runs: how long a change waits
// for its checks, which jobs take the time, and which failures were not the change's fault.
//
//   node .github/scripts/ci-health.mjs                 the last 7 days
//   node .github/scripts/ci-health.mjs --days 21       longer
//   node .github/scripts/ci-health.mjs --json out.json the numbers as well, to compare two weeks
//
// It only reads. It takes GITHUB_TOKEN, or asks the GitHub CLI for its sign-in, and never prints it.
// The skill ci-health says how to act on what it shows.

const TARGET_MINUTES = 5;
const minutes = (from, to) => (Date.parse(to) - Date.parse(from)) / 60_000;

/** The value below which `share` of the list lies (nearest rank), or null for an empty list. */
export function percentile(values, share) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)];
}

/** Jobs that ran, without the ones a condition skipped or a cancelled run never started. */
const ranJobs = (attempt) => attempt.jobs.filter((job) => job.conclusion !== 'skipped' && job.started && job.completed);

/** How long someone waited: from the run's creation to the end of its last job. */
export function waitOf(attempt) {
  const jobs = ranJobs(attempt);
  return jobs.length === 0 ? null : Math.max(...jobs.map((job) => minutes(attempt.created, job.completed)));
}

/**
 * Whether a run of master rested on the one its pull request had: the landing put the very files there that had been tested, so
 * the security audit alone ran again, between the scope job and the closing one. A landing of records alone leaves that out too.
 */
export const restedOnAnother = (attempt) => attempt.event === 'push' && attempt.attempt === 1 && attempt.conclusion === 'success'
  && ranJobs(attempt).length === 3 && ranJobs(attempt).some((job) => job.name === 'Security Audit');

/** A matrix's jobs under one name, so that a new shard count does not split a job's history. */
export const jobKind = (name) => name.replace(/\s*\(\d+\/\d+\)$/u, '').replace(/ \d+\/\d+\)$/u, ')');

/**
 * What the attempts say. An attempt is one try of one run:
 * `{ id, attempt, event, sha, conclusion, created, jobs: [{ name, conclusion, created, started, completed }] }`.
 * Waits count green first tries alone: a red run ends early, and a second try has no waiting of its own.
 */
export function summarise(attempts) {
  const green = attempts.filter((run) => run.attempt === 1 && run.conclusion === 'success' && ranJobs(run).length > 3);
  const waits = {};
  for (const event of ['pull_request', 'push']) {
    const list = green.filter((run) => run.event === event).map(waitOf);
    waits[event] = { runs: list.length, half: percentile(list, 0.5), nineInTen: percentile(list, 0.9) };
  }
  const kinds = new Map();
  let machine = 0;
  for (const run of attempts) {
    for (const job of ranJobs(run)) {
      const ran = minutes(job.started, job.completed);
      machine += ran;
      const kind = kinds.get(jobKind(job.name)) ?? { ran: [], waited: [], last: 0, machine: 0 };
      kind.machine += ran;
      if (job.conclusion === 'success') { kind.ran.push(ran); kind.waited.push(minutes(job.created, job.started)); }
      kinds.set(jobKind(job.name), kind);
    }
  }
  // The job that ends last before the closing ones is what a faster CI has to shorten.
  for (const run of green) {
    const last = ranJobs(run).filter((job) => !/^(Test|Browser release gate|Test \(API required suites\))$/u.test(job.name))
      .sort((a, b) => Date.parse(b.completed) - Date.parse(a.completed))[0];
    if (last !== undefined) kinds.get(jobKind(last.name)).last += 1;
  }
  const jobs = [...kinds].map(([name, kind]) => ({
    name, machine: kind.machine, share: machine === 0 ? 0 : kind.machine / machine, last: kind.last,
    half: percentile(kind.ran, 0.5), nineInTen: percentile(kind.ran, 0.9), queuedNineInTen: percentile(kind.waited, 0.9),
  })).sort((a, b) => b.machine - a.machine);
  return { waits, machine, greenRuns: green.length, rested: attempts.filter(restedOnAnother).length, attempts: attempts.length, jobs, flaky: flakyJobs(attempts) };
}

/** Jobs that failed and passed on one commit, for one event: the commit did not change, so it was not the commit. */
export function flakyJobs(attempts) {
  const seen = new Map();
  for (const run of attempts) {
    for (const job of ranJobs(run)) {
      const key = `${run.event} ${run.sha} ${job.name}`;
      const one = seen.get(key) ?? { name: job.name, passed: false, failures: [] };
      if (job.conclusion === 'success') one.passed = true;
      if (job.conclusion === 'failure' || job.conclusion === 'timed_out') one.failures.push({ run: run.id, attempt: run.attempt, at: job.completed });
      seen.set(key, one);
    }
  }
  const byName = new Map();
  for (const one of seen.values()) if (one.passed && one.failures.length > 0) byName.set(one.name, [...(byName.get(one.name) ?? []), ...one.failures]);
  return [...byName].map(([name, failures]) => ({ name, failures })).sort((a, b) => b.failures.length - a.failures.length);
}

const shown = (value) => (value === null ? '-' : value.toFixed(1));

export function report(summary, { days, repository }) {
  const { pull_request: change, push } = summary.waits;
  const lines = [`# CI in the last ${days} days`, '',
    `A change waits ${shown(change.half)} minutes for its checks half the time, and ${shown(change.nineInTen)} or less nine times in ten (${change.runs} green runs). The aim is under ${TARGET_MINUTES}: ${change.nineInTen !== null && change.nineInTen < TARGET_MINUTES ? 'met' : 'not met'}.`,
    `Master's own runs: ${shown(push.half)} and ${shown(push.nineInTen)} (${push.runs} green runs). Landings whose files had been tested already, and were not tested again: ${summary.rested}.`,
    `Machine time: ${Math.round(summary.machine)} minutes over ${summary.attempts} tries.`, '',
    '| Job | Runs for, half / nine in ten | Waits for a machine, nine in ten | Share of machine time | Ended last |', '| --- | --- | --- | --- | --- |'];
  for (const job of summary.jobs.filter((one) => one.share >= 0.005 || one.last > 0))
    lines.push(`| ${job.name} | ${shown(job.half)} / ${shown(job.nineInTen)} | ${shown(job.queuedNineInTen)} | ${(100 * job.share).toFixed(1)}% | ${job.last} of ${summary.greenRuns} |`);
  lines.push('', '## Failed, then passed on the same commit', '');
  if (summary.flaky.length === 0) lines.push('None.');
  for (const job of summary.flaky)
    lines.push(`- ${job.name}: ${job.failures.length} (${job.failures.slice(0, 5).map((one) => `https://github.com/${repository}/actions/runs/${one.run}/attempts/${one.attempt}`).join(' ')}${job.failures.length > 5 ? ' ...' : ''})`);
  return `${lines.join('\n')}\n`;
}

/** Runs `work` over `items`, a few at a time. */
async function inTurn(items, atOnce, work) {
  const left = [...items], done = [];
  await Promise.all(Array.from({ length: atOnce }, async () => { while (left.length > 0) done.push(await work(left.shift())); }));
  return done;
}

async function readAttempts({ days, repository, token, workflow }) {
  const get = async (path) => {
    for (let tries = 1; ; tries++) {
      const answer = await fetch(`https://api.github.com/repos/${repository}/${path}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20_000) }).catch((error) => ({ ok: false, status: error.name }));
      if (answer.ok) return answer.json();
      if (tries === 4) throw new Error(`GitHub answered ${answer.status} four times to ${path}`);
      await new Promise((done) => { setTimeout(done, 1000 * tries); });
    }
  };
  // A list of runs stops at a thousand, so it is asked for day by day.
  const dates = Array.from({ length: days + 1 }, (_, back) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10));
  const from = Date.now() - days * 86_400_000;
  const runs = (await inTurn(dates, 8, async (date) => {
    const found = [];
    for (let page = 1; ; page++) {
      const { workflow_runs: list } = await get(`actions/workflows/${workflow}/runs?created=${date}&per_page=100&page=${page}`);
      found.push(...list);
      if (list.length < 100) return found;
    }
  })).flat().filter((run) => run.status === 'completed' && Date.parse(run.created_at) >= from);
  const tries = runs.flatMap((run) => Array.from({ length: run.run_attempt }, (_, before) => ({ run, attempt: before + 1 })));
  return inTurn(tries, 24, async ({ run, attempt }) => {
    const { jobs } = await get(`actions/runs/${run.id}/attempts/${attempt}/jobs?per_page=100`);
    return { id: run.id, attempt, event: run.event, sha: run.head_sha, created: run.created_at,
      conclusion: attempt === run.run_attempt ? run.conclusion : 'failure',
      jobs: jobs.map((job) => ({ name: job.name, conclusion: job.conclusion, created: job.created_at, started: job.started_at, completed: job.completed_at })) };
  });
}

function option(name, otherwise) {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? otherwise : process.argv[at + 1];
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const unknown = process.argv.slice(2).find((word) => word.startsWith('-') && word !== '--days' && word !== '--json');
  if (unknown !== undefined) { console.error('Usage: node .github/scripts/ci-health.mjs [--days <1 to 60>] [--json <file>]'); process.exit(2); }
  const days = Number(option('days', '7'));
  if (!Number.isInteger(days) || days < 1 || days > 60) throw new Error('--days takes a whole number from 1 to 60');
  const gh = (...words) => execFileSync('gh', words, { encoding: 'utf8' }).trim();
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN ?? gh('auth', 'token');
  const repository = process.env.GITHUB_REPOSITORY ?? gh('repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner');
  const summary = summarise(await readAttempts({ days, repository, token, workflow: 'ci.yml' }));
  const file = option('json');
  if (file !== undefined) writeFileSync(file, `${JSON.stringify({ days, until: new Date().toISOString(), ...summary }, null, 2)}\n`);
  process.stdout.write(report(summary, { days, repository }));
}
