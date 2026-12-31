import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GitHubReader, REPOSITORY, answered } from './hosted-gate.mjs';

// The commit a push is compared with, when CI decides whether the graphics card and the survey tools' tests have to run: the
// newest commit of the branch, older than the push, whose run was green. (A landing whose tree its pull request had tested whole
// rests on that run and ends green too. tested-before.mjs lets it only after it has looked at everything new since the last green one.)
//
// It used to be the head before the push. But a new push cancels the run of the one before it, and a run can fail. A change to
// the tour whose run was cancelled was then followed by a change to a document, compared with the tour's commit, and nobody ever
// asked for the card: on 22 December 2026 a run of master ended green in that way.
//
// Every green run compared with the green run before it leaves nothing out between two of them. What a run was cancelled over, or
// failed on, is still in the comparison of the next one, until one is green.
//
// One commit is chosen, once, by the first job of the run ("--choose"), and handed to every job that needs it: a second choice
// could find a run that ended in between. The browser release gate, which decides for itself whether the card was owed, does not
// take that commit on trust: it asks GitHub whether the commit is an ancestor of this one and its run was green ("--confirm").
//
// An older green commit than need be only makes the comparison wider. No commit at all (nothing green yet, GitHub does not
// answer, refuses, or answers something else) asks for everything.
const WORKFLOW = '.github/workflows/ci.yml';
const COMMIT = /^[0-9a-f]{40}$/u;
/** Green runs that are tried before it is given up: on a branch that only ever moves forward the first one is it. */
export const CANDIDATES = 5;
/** All reads of one question together. A read that GitHub does not answer is made again within it. */
export const WINDOW_MS = 45_000;
/** The same for the gate's own question, which is asked for longer. Were it the only one to get no answer, the gate would say that
 *  the card is needed where the scope job has said that it is not, and the run would fail for that and nothing else. */
export const CONFIRM_WINDOW_MS = 4 * 60_000;

const none = (why) => ({ commit: '', why });
const runsOf = (query) => `/repos/${REPOSITORY}/actions/workflows/ci.yml/runs?${new URLSearchParams({ event: 'push', status: 'success', ...query })}`;

/** The green runs of pushes to `branch` in GitHub's answer, newest first. Each is asked for all that the question asked. */
function greenRuns(answer, branch) {
  if (!Array.isArray(answer?.workflow_runs)) throw new Error('GitHub gave no list of runs');
  // GitHub may write a branch behind the path ("ci.yml@master").
  return answer.workflow_runs.filter((run) => run.event === 'push' && run.head_branch === branch && String(run.path).split('@')[0] === WORKFLOW
    && run.status === 'completed' && run.conclusion === 'success' && Number.isSafeInteger(run.run_number) && COMMIT.test(run.head_sha))
    .sort((one, other) => other.run_number - one.run_number);
}

/** Whether `commit` comes before `head` in its history. The second page of a comparison holds no files, so it stays small. */
async function isAncestor(commit, head, get) {
  const answer = await get(`/repos/${REPOSITORY}/compare/${commit}...${head}?per_page=1&page=2`);
  if (!['ahead', 'behind', 'diverged', 'identical'].includes(answer?.status)) throw new Error('GitHub gave no comparison');
  return answer.status === 'ahead' && answer.merge_base_commit?.sha === commit;
}

function asked(branch, head) {
  if (typeof branch !== 'string' || branch.length === 0 || !COMMIT.test(head)) throw new Error('a branch and a full commit are needed');
}

/** The newest green ancestor of `head` on `branch`, or none. */
export async function chooseLastGreen({ branch, head }, get) {
  asked(branch, head);
  const commits = [...new Set(greenRuns(await get(runsOf({ branch, per_page: 20 })), branch).map((run) => run.head_sha))].filter((commit) => commit !== head);
  for (const commit of commits.slice(0, CANDIDATES)) {
    // A run that is started again looks from an older commit: newer ones, green or not, are no part of its history.
    if (await isAncestor(commit, head, get)) return { commit, why: `the last run of ${branch} before this commit that was green tested ${commit}` };
  }
  return none(commits.length === 0 ? `no green run of ${branch} is known` : `none of the last ${Math.min(commits.length, CANDIDATES)} green runs of ${branch} is of a commit before this one`);
}

/** The same `commit`, once GitHub itself says that it comes before `head` and that its own run on `branch` was green; or none. */
export async function confirmLastGreen({ branch, head, commit }, get) {
  asked(branch, head);
  if (commit === '') return none('no green commit was chosen');
  if (!COMMIT.test(commit)) return none('what was chosen is no commit');
  if (!greenRuns(await get(runsOf({ branch, head_sha: commit, per_page: 5 })), branch).some((run) => run.head_sha === commit))
    return none(`${commit} has no green run on ${branch}`);
  return await isAncestor(commit, head, get) ? { commit, why: `${commit} comes before this commit, and its run on ${branch} was green` } : none(`${commit} does not come before this commit`);
}

/** Answers either question and never fails: a question that cannot be answered has no commit for its answer. */
export async function lastGreen(question, { api, now = Date.now, sleep, note = () => {} }) {
  const confirming = Object.hasOwn(question, 'commit');
  const until = now() + (confirming ? CONFIRM_WINDOW_MS : WINDOW_MS);
  const get = (path) => answered(() => api.get(path), { until, now, note, ...(sleep === undefined ? {} : { sleep }) });
  try { return await (confirming ? confirmLastGreen : chooseLastGreen)(question, get); }
  catch (error) { return none(`it could not be told: ${error.message}`); }
}

async function main([mode, commit, ...rest], env) {
  const confirming = mode === '--confirm' && typeof commit === 'string';
  if (rest.length > 0 || !(confirming || (mode === '--choose' && commit === undefined))) throw new Error('expected --choose, or --confirm and the commit that was chosen');
  // The answer alone goes to standard output, for the step that asked. The job's log gets the reason.
  const note = (line) => { process.stderr.write(`${line}\n`); };
  const question = { branch: env.GITHUB_REF_NAME, head: env.GITHUB_SHA, ...(confirming ? { commit } : {}) };
  const answer = env.GITHUB_EVENT_NAME !== 'push' || env.GITHUB_REPOSITORY !== REPOSITORY ? none('this is no push to this repository')
    : await lastGreen(question, { api: new GitHubReader(env.GH_TOKEN), note });
  note(answer.commit === '' ? `Compared with nothing, so everything is asked for: ${answer.why}.` : `Compared with ${answer.commit}: ${answer.why}.`);
  process.stdout.write(`${answer.commit}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2), process.env).catch((error) => { process.stderr.write(`Last green commit: ${error.message}\n`); process.exitCode = 1; });
}
