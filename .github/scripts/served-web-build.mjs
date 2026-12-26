import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GitHubReader, REPOSITORY, answered } from '../gpu/hosted-gate.mjs';

// Names the web build that venviewer.com serves, for the browser half of the production receipt, and refuses when the commit the
// receipt is for is not in it. Pages of the last release look much like the next one's: a pass and its photographs taken while
// Vercel was still building used to stand in the evidence of a commit that nobody had looked at. A later release that holds the
// commit counts, as it does for the API in the receipt's other half, and is named: it may go live while the receipt is at work.
//
// Vercel tells GitHub of each production deployment and of its state, and the newest one that succeeded is the one that is
// served. This needs no secret of Vercel's. What it cannot see is a person putting an older deployment back by hand in Vercel:
// that makes no new deployment at GitHub.
//
//   node .github/scripts/served-web-build.mjs --commit <sha> --wait-minutes <0 to 20> --output <file.json>

const COMMIT = /^[0-9a-f]{40}$/u;
/** States after which a deployment does not go live any more. */
const OVER = new Set(['failure', 'error', 'inactive']);
const BETWEEN_LOOKS_MS = 15_000;
/** One question to GitHub, its repeats included. */
const READ_WINDOW_MS = 60_000;

/**
 * What the pages of `commit` are worth now. `builds` are the web's production deployments, newest first, each { id, sha, state,
 * at }; `state` is null while Vercel has said nothing. "same": they are served. "wait": its deployment is still to come or on
 * its way. "other": another build is served and nothing more is coming. "none": no deployment is known to have succeeded.
 */
export function judge(builds, commit) {
  const at = builds.findIndex((build) => build.state === 'success');
  const served = at === -1 ? null : builds[at];
  if (served?.sha === commit) return { verdict: 'same', served };
  const own = builds.filter((build) => build.sha === commit);
  const newer = (at === -1 ? builds : builds.slice(0, at)).filter((build) => build.sha === commit);
  // A deployment that is not listed at all has not been made yet, or is long past: only the time tells them apart.
  if (own.length === 0 || newer.some((build) => !OVER.has(build.state))) return { verdict: 'wait', served };
  return { verdict: served === null ? 'none' : 'other', served };
}

/** The web's last production deployments as GitHub lists them. A state is read for each until one that succeeded is found. */
export async function webBuilds(get) {
  const listed = await get(`/repos/${REPOSITORY}/deployments?environment=Production&per_page=30`);
  if (!Array.isArray(listed)) throw new Error('GitHub gave no list of deployments');
  // Other deployments go by the same name, such as the step that migrates the database: only Vercel's own are the web's.
  const builds = listed.filter((one) => one.creator?.login === 'vercel[bot]' && Number.isSafeInteger(one.id) && COMMIT.test(one.sha))
    .map((one) => ({ id: one.id, sha: one.sha, state: undefined, at: one.created_at }));
  for (const build of builds) {
    const statuses = await get(`/repos/${REPOSITORY}/deployments/${build.id}/statuses?per_page=1`);
    if (!Array.isArray(statuses)) throw new Error('GitHub gave no states of a deployment');
    build.state = statuses[0]?.state ?? null;
    if (build.state === 'success') break;
  }
  return builds;
}

/** Whether the build that is served is a later one that has `commit` in it. The second page of a comparison holds no files. */
async function holds(served, commit, get) {
  const answer = await get(`/repos/${REPOSITORY}/compare/${commit}...${served}?per_page=1&page=2`);
  if (!['ahead', 'behind', 'diverged', 'identical'].includes(answer?.status)) throw new Error('GitHub gave no comparison');
  return answer.status === 'ahead' && answer.merge_base_commit?.sha === commit;
}

/** Looks until the commit is served, in its own build or in a later one that holds it ("later"), nothing more can come, or the time is up. */
export async function servedWebBuild({ commit, waitMinutes }, { api, now = Date.now, sleep = (ms) => new Promise((done) => { setTimeout(done, ms); }), note = () => {} }) {
  const until = now() + waitMinutes * 60_000;
  const later = new Map(); // by the commit that is served: it is asked once for each, however long the wait is
  for (let told = false; ; told = true) {
    const get = (path) => answered(() => api.get(path), { until: now() + READ_WINDOW_MS, now, sleep, note });
    const answer = judge(await webBuilds(get), commit), other = answer.verdict === 'same' ? undefined : answer.served?.sha;
    if (other !== undefined && !later.has(other)) later.set(other, await holds(other, commit, get));
    if (later.get(other) === true) answer.verdict = 'later';
    if (answer.verdict !== 'wait' || now() >= until) return { commit, ...answer, readAt: new Date(now()).toISOString() };
    if (!told) note(`The web's build of ${commit} is not served yet. Looking again until ${new Date(until).toISOString()}.`);
    await sleep(Math.min(BETWEEN_LOOKS_MS, Math.max(1, until - now())));
  }
}

/** The one line that the receipt keeps. */
export function inWords({ verdict, served, commit }) {
  const build = served === null ? '' : `\`${served.sha}\` (Vercel's deployment ${served.id}, made ${served.at})`;
  const byHand = 'That somebody has put an older build back by hand in Vercel does not show there';
  if (verdict === 'same') return `- the web build these pages are from, by GitHub's list of deployments: ${build}, the commit this receipt is for. ${byHand}`;
  if (verdict === 'later') return `- the web serves a later release, by GitHub's list of deployments: ${build}, which holds \`${commit}\`, the commit this receipt is for. ${byHand}`;
  if (served === null) return `- the web build is not known: no production deployment of the web is known to have succeeded, so nothing here can be said of \`${commit}\``;
  return `- the web serves another build, by GitHub's list of deployments: ${build}, not \`${commit}\`, the commit this receipt is for. ${byHand}`;
}

/** Minutes are read as people write them: 08 is eight. */
export function minutes(text) {
  if (!/^0*\d{1,2}$/u.test(text) || Number(text) > 20) throw new Error('--wait-minutes must be 0 to 20');
  return Number(text);
}

async function main(argv, env) {
  const values = Object.fromEntries(Array.from({ length: Math.ceil(argv.length / 2) }, (_, index) => argv.slice(index * 2, index * 2 + 2)));
  const { '--commit': commit, '--wait-minutes': wait, '--output': output } = values;
  if (argv.length !== 6 || !COMMIT.test(commit) || wait === undefined || !output) throw new Error('expected --commit and a full commit, --wait-minutes and --output');
  const answer = await servedWebBuild({ commit, waitMinutes: minutes(wait) }, { api: new GitHubReader(env.GH_TOKEN), note: (line) => { process.stderr.write(`${line}\n`); } });
  mkdirSync(dirname(resolve(output)), { recursive: true });
  writeFileSync(output, `${JSON.stringify(answer, null, 2)}\n`);
  process.stdout.write(`${inWords(answer)}\n`);
  if (!['same', 'later'].includes(answer.verdict)) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2), process.env).catch((error) => {
    process.stdout.write(`- which web build is served could not be told: ${error.message}\n`);
    process.exitCode = 1;
  });
}
