// Asks tested-before.mjs's question about the last landings on master with GitHub's real answers and the run's own token, each as
// at the moment of its landing: runs of master begun later are hidden. No run of December names its tree yet, so each is asked
// twice: as it is (must be a no), and with the tree added that its run did test, which git makes anew by the same join.
import { execFileSync } from 'node:child_process';
import { checkoutAt, gitHub, testedBefore } from '../.github/scripts/tested-before.mjs';
const clone = process.argv[2], repository = process.env.GITHUB_REPOSITORY, git = (...args) => execFileSync('git', args, { cwd: clone, encoding: 'utf8' }).trim();
const real = gitHub(repository), checkout = checkoutAt(clone);
const landings = JSON.parse(execFileSync('gh', ['api', `repos/${repository}/actions/workflows/ci.yml/runs?event=push&branch=master&per_page=16`], { encoding: 'utf8' })).workflow_runs;
let yes = 0, wrong = 0;
for (const push of landings) {
  const landed = Date.parse(push.created_at), sha = push.head_sha;
  git('fetch', '-q', '--no-tags', '--depth=2', 'origin', sha);
  const parent = git('rev-parse', `${sha}^`);
  const then = { ...real, runs: (query) => real.runs(query).filter((run) => query.event !== 'push' || (Date.parse(run.created_at) < landed && Date.parse(run.updated_at) < landed + 20_000)) };
  const ask = (github) => testedBefore({ repository, branch: 'master', sha, attempt: 1 }, { github, checkout, now: landed + 20_000 }).catch((error) => ({ run: null, why: `ERROR ${error.message}` }));
  const asItIs = await ask(then);
  // The parent was on master when the pull request's run began: then that run tested this landing's tree.
  const parentRun = landings.find((run) => run.head_sha === parent);
  const named = { ...then, jobs: (run) => real.jobs(run).map((job) => {
    if (job.name !== 'Change scope' || parentRun === undefined || Date.parse(job.started_at) < Date.parse(parentRun.created_at)) return job;
    return { ...job, steps: [...job.steps, { name: `This run tests the tree ${git('rev-parse', `${sha}^{tree}`)}`, conclusion: 'success' }] };
  }) };
  const withTree = await ask(named);
  if (asItIs.run !== null || /ERROR/u.test(asItIs.why + withTree.why)) wrong += 1;
  if (withTree.run !== null) yes += 1;
  console.log(`${sha.slice(0, 9)} ${push.created_at}\n  as it is:  ${asItIs.run ?? 'no'}: ${asItIs.why}\n  tree named: ${withTree.run ?? 'no'}: ${withTree.why}`);
}
console.log(`${landings.length} landings, ${yes} would rest on their pull request's run, ${wrong} wrong`);
process.exitCode = wrong === 0 && yes > 0 ? 0 : 1;
