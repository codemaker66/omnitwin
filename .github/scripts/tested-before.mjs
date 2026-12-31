import { execFileSync } from 'node:child_process';
import { appendFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { decideFromGit as gpuScopeFromGit } from '../gpu/gpu-scope.mjs';
import { changesBetween } from './record-only-scope.mjs';

// A pull request's run tests the commit that GitHub makes by joining it with master. When nothing else lands in between, the
// landing puts exactly those files on master, and master's own run then did the same work on the same bytes a second time: for 9 of
// the 14 landings of 23 and 24 December 2026. This file answers one question for CI's change scope job on a push to the default
// branch: has the tree that is there now been tested already, whole, by the run of the pull request that brought it?
//
// A yes leaves out every job but the security audit, which asks about the world and not about the tree, and names the run that
// it rests on. It takes all of these, and anything that is not plainly so is a no:
//
//   - The tree is the same one. Each pull request's run says which tree it tests in the name of a step of its scope job, where
//     GitHub's list of its jobs has it, and the checkout of master is held against that.
//   - The run was whole and green: the newest for the pull request's last commit, its first attempt, begun within 24 hours, on a
//     branch of this repository. No job was left out but the graphics card's, and that only where neither the pull request nor
//     what is new on master asks for it.
//   - Nothing that landed since a run of master last passed changes the checks, the database, how the product is put live, what
//     is installed, or the survey tools and what their tests read (ALWAYS_WHOLE). It is counted from that run, not from the
//     previous landing, whose own run may have been cancelled.
//   - Master has had a whole run of its own in the last 24 hours. So the first landing of a day is always tested again.
//   - Nobody asked for this run a second time: whoever presses "Re-run" gets a whole one.
//
// GitHub not answering, or answering something else than expected, is a no as well: every job runs, as before this file existed.
/** How old a run may be to rest on, and how long master may go without a whole run of its own. */
export const HOURS = 24;
const [CARD, SCOPE] = ['GPU performance (required)', 'Change scope'];
const WORKFLOW = '.github/workflows/ci.yml';

/** Landings that always get master's whole run. A name that ends in a slash is a folder with everything under it. */
export const ALWAYS_WHOLE = Object.freeze({
  'the checks themselves': Object.freeze(['.github/', 'scripts/']),
  'the database': Object.freeze(['packages/api/drizzle/']),
  'how the product is put live': Object.freeze(['Dockerfile', '.dockerignore', '.railway/', 'packages/web/vercel.json',
    'packages/api/src/scripts/migrate-before-deploy.ts', 'packages/api/src/scripts/verify-migration-tail-readiness.ts']),
  // Every other run starts from what master's last whole run left in GitHub's cache: pull requests cannot read one another's.
  'what the machines install or keep': Object.freeze(['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
    'packages/web/src/data/generated/trades-hall-splat-bundles.ts', 'packages/web/e2e/support/capture-fixture-cache.ts',
    'packages/web/scripts/stage-e2e-captures.mjs']),
  // Their tests run only when one of these changed since master's last green run. A run that left them out would count as green too.
  'the survey tools or what their tests read': Object.freeze(['tools/surveyed-rooms/', 'tools/grand-hall-survey/', 'tools/xgrids-xbag/', 'tools/furniture-lighting/',
    'packages/web/src/components/surveyed-room/survey-record.ts',
    'packages/web/src/components/grand-hall/hall-atlas.ts', 'packages/web/src/components/grand-hall/hall-floor.ts',
    'packages/web/src/components/grand-hall/hall-site.ts', 'packages/web/src/components/grand-hall/hall-spec.ts',
    'packages/web/src/components/grand-hall/hall-survey-files.ts', 'packages/web/src/data/grand-hall-furniture-lighting-probe.ts',
    'packages/web/src/data/grand-hall-furniture-reflection-source.ts', 'packages/web/src/assets/experiments/']),
});

/** What in ALWAYS_WHOLE a path belongs to, or null. */
export function alwaysWhole(path) {
  for (const [what, names] of Object.entries(ALWAYS_WHOLE)) {
    if (names.some((name) => (name.endsWith('/') ? path.startsWith(name) : path === name))) return what;
  }
  return null;
}

/** Why a finished run did not test everything, or null. The one job it may have left out is the graphics card's. */
export function leftOut(jobs) {
  if (!jobs.some(({ name, conclusion }) => name === 'Test' && conclusion === 'success')) return 'its required Test did not pass';
  const other = jobs.find(({ name, conclusion }) => conclusion !== 'success' && !(name === CARD && conclusion === 'skipped'));
  return other === undefined ? null : `its job "${other.name}" was ${other.conclusion ?? 'not finished'}`;
}

/** The trees a run says it tested: its scope job has a step for that, named after the tree. */
export const treesNamed = (jobs) => jobs.filter(({ name }) => name === SCOPE).flatMap(({ steps }) => steps)
  .flatMap(({ name, conclusion }) => (conclusion === 'success' ? /^This run tests the tree ([0-9a-f]{40})$/u.exec(name)?.[1] ?? [] : []));

const newestFirst = (runs) => [...runs].sort((one, other) => other.run_number - one.run_number);

/**
 * Asks whether `landing` ({ repository, branch, sha, attempt }) has been tested already. `github` asks GitHub and `checkout` asks
 * the commit that is checked out; whatever either throws is for the caller to take as a no. Answers { run, why }: the number of the
 * run that tested it, or null.
 */
export async function testedBefore(landing, { github, checkout, now = Date.now() }) {
  const { repository, branch, sha, attempt } = landing;
  const no = (why) => ({ run: null, why });
  const recent = (run) => { const age = now - Date.parse(run.created_at); return age >= 0 && age <= HOURS * 3_600_000; };
  if (attempt !== 1) return no('this run was asked for a second time, so it is a whole one');

  const passed = newestFirst(await github.runs({ event: 'push', branch, status: 'success' }))
    .filter((run) => run.path === WORKFLOW && run.head_branch === branch && run.conclusion === 'success');
  if (passed.length === 0) return no(`no run of ${branch} is known to have passed`);
  const since = passed[0].head_sha;
  for (const path of checkout.changedSince(since, sha)) {
    const what = alwaysWhole(path);
    if (what !== null) return no(`${path} is new since run ${passed[0].id}, and a landing that changes ${what} always gets a whole run`);
  }

  let ownWhole = null;
  for (const run of passed.filter(recent)) {
    if (leftOut(await github.jobs(run.id)) === null) { ownWhole = run.id; break; }
  }
  if (ownWhole === null) return no(`${branch} has had no whole run of its own in ${HOURS} hours: this is it`);

  const brought = (await github.pullsOf(sha)).filter((pull) => pull.merged_at !== null && pull.merge_commit_sha === sha
    && pull.base.ref === branch && pull.base.repo.full_name === repository);
  if (brought.length !== 1) return no('it was not brought by exactly one pull request');
  const [pull] = brought;
  if (pull.head.repo?.full_name !== repository) return no(`pull request ${pull.number} came from another repository`);

  const [run] = newestFirst(await github.runs({ event: 'pull_request', head_sha: pull.head.sha }));
  const named = `pull request ${pull.number}'s last run`;
  if (run === undefined) return no(`${named} was not found`);
  if (run.path !== WORKFLOW || run.event !== 'pull_request' || run.head_sha !== pull.head.sha
    || run.head_repository?.full_name !== repository) return no(`${named} (${run.id}) is not one of this workflow on that pull request`);
  if (run.status !== 'completed' || run.conclusion !== 'success') return no(`${named} (${run.id}) is ${run.conclusion ?? run.status}`);
  if (run.run_attempt !== 1) return no(`${named} (${run.id}) passed only at attempt ${run.run_attempt}`);
  if (!recent(run)) return no(`${named} (${run.id}) is older than ${HOURS} hours`);

  const jobs = await github.jobs(run.id);
  const gap = leftOut(jobs);
  if (gap !== null) return no(`${named} (${run.id}) was not whole: ${gap}`);
  if (jobs.find(({ name }) => name === CARD)?.conclusion !== 'success' && checkout.asksForTheCard(since, sha))
    return no(`it asks for the graphics card, which ${named} (${run.id}) did not use`);

  const tree = checkout.treeOf(sha);
  const trees = treesNamed(jobs);
  if (trees.length !== 1) return no(`${named} (${run.id}) names ${trees.length === 0 ? 'no tree' : 'more than one tree'}`);
  if (trees[0] !== tree) return no(`${named} (${run.id}) tested another tree, ${trees[0]}: something else landed in between`);
  return { run: run.id, why: `${named} (${run.id}) tested this very tree, ${tree}, whole and at its first attempt; ${branch}'s own last whole run is ${ownWhole}` };
}

/** GitHub, asked through its own command, which the hosted machines carry. */
export function gitHub(repository, ask = (path) => execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 60_000 })) {
  return {
    runs: (query) => JSON.parse(ask(`repos/${repository}/actions/workflows/ci.yml/runs?${new URLSearchParams({ ...query, per_page: '30' })}`)).workflow_runs,
    jobs: (run) => {
      const answer = JSON.parse(ask(`repos/${repository}/actions/runs/${run}/jobs?filter=latest&per_page=100`));
      // A list that one page does not hold has not been read to its end.
      if (!Array.isArray(answer.jobs) || answer.total_count !== answer.jobs.length) throw new Error(`the jobs of run ${run} were not read whole`);
      return answer.jobs;
    },
    pullsOf: (sha) => JSON.parse(ask(`repos/${repository}/commits/${sha}/pulls`)),
  };
}

/** The checkout: one commit deep, so the commit that it is compared with is fetched first. */
export function checkoutAt(cwd = process.cwd()) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }).trim();
  const have = (commit) => {
    if (!/^[0-9a-f]{40}$/u.test(commit)) throw new Error('not a commit');
    try { git('cat-file', '-e', `${commit}^{commit}`); } catch { git('fetch', '--no-tags', '--depth=1', 'origin', commit); }
  };
  return {
    treeOf: (commit) => git('rev-parse', `${commit}^{tree}`),
    changedSince: (base, head) => {
      have(base);
      const { changes, reason } = changesBetween(base, head, cwd);
      if (changes === undefined) throw new Error(reason);
      return changes.map(({ path }) => path);
    },
    asksForTheCard: (base, head) => { have(base); return gpuScopeFromGit(base, head, cwd).required; },
  };
}

async function main() {
  const { GITHUB_REPOSITORY: repository, GITHUB_REF_NAME: branch, GITHUB_SHA: sha, GITHUB_RUN_ATTEMPT: attempt } = process.env;
  let answer;
  try {
    answer = await testedBefore({ repository, branch, sha, attempt: Number(attempt) }, { github: gitHub(repository), checkout: checkoutAt() });
  } catch (error) {
    // Not being able to tell is a decision to run everything, not a failed job.
    answer = { run: null, why: `it could not be told: ${error.message.split('\n')[0]}` };
  }
  const words = answer.run === null ? `Every job runs: ${answer.why}.`
    : `Only the security audit runs: ${answer.why}. https://github.com/${repository}/actions/runs/${answer.run}`;
  process.stdout.write(`::notice title=Tested before::${words}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${words}\n`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `tested_before=${answer.run !== null}\nrun=${answer.run ?? ''}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
