import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GitHubReader, REPOSITORY, answered } from '../gpu/hosted-gate.mjs';

// Names the web build that venviewer.com serves, for the browser half of the production receipt, and refuses when the commit the
// receipt is for is not in it. Pages of the last release look much like the next one's: a pass and its photographs taken while
// Vercel was still building used to stand in the evidence of a commit that nobody had looked at. A later release that holds the
// commit counts, as it does for the API in the receipt's other half, and is named: it may go live while the receipt is at work.
//
// Vercel tells GitHub of its production builds in two places: GitHub's list of deployments, where a build is entered as it goes
// live, and the status "Vercel" on the commit, from its start on. The list now and then lacks one that went live (two of sixty
// landings up to 26 December 2026), so a landing that it lacks is known by its status. The newest build that succeeded is the one
// that is served. Where the two do not agree on a newer one, or neither knows it, nobody here can tell which is served, and that
// is what is said. This needs no secret of Vercel's. What it cannot see is a person putting an older deployment back by hand in
// Vercel: that tells GitHub nothing.
//
//   node .github/scripts/served-web-build.mjs --commit <sha> --wait-minutes <0 to 20> --output <file.json>
//   node .github/scripts/served-web-build.mjs --newest --output <file.json>       the build that is served, whichever it is

const COMMIT = /^[0-9a-f]{40}$/u;
/** States after which a deployment does not go live any more. */
const OVER = new Set(['failure', 'error', 'inactive']);
const BETWEEN_LOOKS_MS = 15_000;
/** One question to GitHub, its repeats included. */
const READ_WINDOW_MS = 60_000;
/** Vercel's two words come seconds apart: before they are said to disagree, they are read again for this long. */
const AGREE_WITHIN_MS = 60_000;
/** Vercel speaks within seconds of a landing. One that nothing is known of after this long is not known. */
const SPEAKS_WITHIN_MS = 5 * 60_000;

/**
 * What the pages of `commit` are worth now. `builds` are the web's production builds, newest first, each { id, sha, state, at };
 * `id` is null for one that is not in the list of deployments, `state` is null while Vercel has said nothing, and "unclear" where
 * its two words do not agree. "same": they are served. "wait": its build is still to come or on its way. "other": another build
 * is served and nothing more is coming. "none": no build is known to have succeeded. "unclear": a newer build may be served,
 * and nobody can tell. Without a commit the question is only which build is served.
 */
export function judge(builds, commit) {
  const at = builds.findIndex((build) => build.state === 'success');
  const served = at === -1 ? null : builds[at];
  const since = at === -1 ? builds : builds.slice(0, at);
  const doubt = since.find((build) => build.state === 'unclear');
  if (doubt !== undefined) return { verdict: 'unclear', served, doubt };
  if (served !== null && (commit === null || served.sha === commit)) return { verdict: 'same', served };
  if (commit === null) return { verdict: 'none', served };
  const own = builds.filter((build) => build.sha === commit);
  const newer = since.filter((build) => build.sha === commit);
  // A deployment that is not listed at all has not been made yet, or is long past: only the time tells them apart.
  if (own.length === 0 || newer.some((build) => !OVER.has(build.state))) return { verdict: 'wait', served };
  return { verdict: served === null ? 'none' : 'other', served };
}

/** What Vercel's status on a commit says last, and when it said so. */
async function saidOnCommit(sha, get) {
  const statuses = await get(`/repos/${REPOSITORY}/commits/${sha}/statuses?per_page=100`);
  if (!Array.isArray(statuses)) throw new Error('GitHub gave no statuses of a commit');
  const last = statuses.find((one) => one.context === 'Vercel' && one.creator?.login === 'vercel[bot]');
  return { state: last?.state ?? null, at: last?.created_at ?? null };
}

/** One state from the two that Vercel gave of one build. */
function together(listed, said) {
  // A build whose place another one took is over, though its own commit still says that it went well.
  if (listed === 'inactive' || said === null) return listed;
  if ((listed === 'success') !== (said === 'success')) return 'unclear';
  return OVER.has(said) ? said : listed;
}

/** The commits that landed on master one after another, newest first, without what a merge brought with it. */
function* landings(commits) {
  const bySha = new Map(commits.map((one) => [one.sha, one]));
  for (let one = commits[0]; one !== undefined; one = bySha.get(one.parents?.[0]?.sha)) yield one;
}

/** The web's last production builds, newest first. A state is read for each until one that succeeded is found. */
export async function webBuilds(get, now = Date.now()) {
  const listed = await get(`/repos/${REPOSITORY}/deployments?environment=Production&per_page=30`);
  if (!Array.isArray(listed)) throw new Error('GitHub gave no list of deployments');
  // Other deployments go by the same name, such as the step that migrates the database: only Vercel's own are the web's.
  const builds = listed.filter((one) => one.creator?.login === 'vercel[bot]' && Number.isSafeInteger(one.id) && COMMIT.test(one.sha))
    .map((one) => ({ id: one.id, sha: one.sha, state: undefined, at: one.created_at }));
  const known = new Set(builds.map((build) => build.sha)), asked = new Set();
  let served;
  for (const build of builds) {
    const statuses = await get(`/repos/${REPOSITORY}/deployments/${build.id}/statuses?per_page=1`);
    if (!Array.isArray(statuses)) throw new Error('GitHub gave no states of a deployment');
    build.state = statuses[0]?.state ?? null;
    // The status on a commit is of its last build only: an earlier one of the same commit is not held against it.
    if (build.state !== 'inactive' && !asked.has(build.sha)) build.state = together(build.state, (await saidOnCommit(build.sha, get)).state);
    asked.add(build.sha);
    if (build.state === 'success') { served = build; break; }
  }
  const landed = await get(`/repos/${REPOSITORY}/commits?sha=master&per_page=30`);
  if (!Array.isArray(landed)) throw new Error('GitHub gave no list of commits');
  for (const { sha, commit } of landings(landed)) {
    // What landed before the build that is served is no newer than it.
    if (sha === served?.sha) break;
    if (known.has(sha) || !COMMIT.test(sha)) continue;
    const said = await saidOnCommit(sha, get);
    const state = said.state ?? (now - Date.parse(commit?.committer?.date) < SPEAKS_WITHIN_MS ? null : 'unclear');
    // One that is not over yet comes after every build that went live, whenever it was begun.
    const ended = state === 'success' || OVER.has(state);
    builds.push({ id: null, sha, state, at: ended ? said.at : new Date(now).toISOString() });
  }
  return builds.sort((one, other) => Date.parse(other.at) - Date.parse(one.at));
}

/** Whether the build that is served is a later one that has `commit` in it. The second page of a comparison holds no files. */
async function holds(served, commit, get) {
  const answer = await get(`/repos/${REPOSITORY}/compare/${commit}...${served}?per_page=1&page=2`);
  if (!['ahead', 'behind', 'diverged', 'identical'].includes(answer?.status)) throw new Error('GitHub gave no comparison');
  return answer.status === 'ahead' && answer.merge_base_commit?.sha === commit;
}

/** Looks until the commit is served, in its own build or in a later one that holds it ("later"), nothing more can come, or the time is up. */
export async function servedWebBuild({ commit, waitMinutes }, { api, now = Date.now, sleep = (ms) => new Promise((done) => { setTimeout(done, ms); }), note = () => {} }) {
  const began = now(), long = began + waitMinutes * 60_000;
  const later = new Map(); // by the commit that is served: it is asked once for each, however long the wait is
  for (let told = false; ; told = true) {
    const get = (path) => answered(() => api.get(path), { until: now() + READ_WINDOW_MS, now, sleep, note });
    const answer = judge(await webBuilds(get, now()), commit), unclear = answer.verdict === 'unclear';
    const other = unclear || answer.verdict === 'same' ? undefined : answer.served?.sha;
    const until = unclear ? Math.max(long, began + AGREE_WITHIN_MS) : long;
    if (other !== undefined && !later.has(other)) later.set(other, await holds(other, commit, get));
    if (later.get(other) === true) answer.verdict = 'later';
    if ((answer.verdict !== 'wait' && !unclear) || now() >= until) return { commit, ...answer, readAt: new Date(now()).toISOString() };
    if (!told) note(`${unclear ? `It cannot be told yet whether the web's build of ${answer.doubt.sha} is served` : `The web's build of ${commit} is not served yet`}. Looking again until ${new Date(until).toISOString()}.`);
    await sleep(Math.min(BETWEEN_LOOKS_MS, Math.max(1, until - now())));
  }
}

/** The one line that the receipt keeps. */
export function inWords({ verdict, served, commit, doubt }) {
  const build = served === null ? '' : `\`${served.sha}\` (${served.id === null ? `Vercel's status on the commit, of ${served.at}; GitHub lists no deployment of it` : `Vercel's deployment ${served.id}, made ${served.at}`})`;
  const byHand = 'That somebody has put an older build back by hand in Vercel does not show there';
  if (verdict === 'unclear') return `- which web build is served cannot be told: ${doubt.id === null ? `Vercel has told GitHub nothing of \`${doubt.sha}\`` : `of \`${doubt.sha}\` GitHub's list of deployments and Vercel's status on the commit do not say the same`}. The last one that both know of is ${served === null ? 'none' : build}`;
  if (served === null) return `- the web build is not known: no production build of the web is known to have succeeded${commit === null ? '' : `, so nothing here can be said of \`${commit}\``}`;
  if (commit === null) return `- the web build that is served, by what Vercel tells GitHub: ${build}. ${byHand}`;
  if (verdict === 'same') return `- the web build these pages are from, by what Vercel tells GitHub: ${build}, the commit this receipt is for. ${byHand}`;
  if (verdict === 'later') return `- the web serves a later release, by what Vercel tells GitHub: ${build}, which holds \`${commit}\`, the commit this receipt is for. ${byHand}`;
  return `- the web serves another build, by what Vercel tells GitHub: ${build}, not \`${commit}\`, the commit this receipt is for. ${byHand}`;
}

/** Minutes are read as people write them: 08 is eight. */
export function minutes(text) {
  if (!/^0*\d{1,2}$/u.test(text) || Number(text) > 20) throw new Error('--wait-minutes must be 0 to 20');
  return Number(text);
}

/** What was asked for, and where the answer goes. */
export function asked(argv) {
  if (argv.length === 3 && argv[0] === '--newest' && argv[1] === '--output' && argv[2]) return { commit: null, waitMinutes: 0, output: argv[2] };
  const values = Object.fromEntries(Array.from({ length: Math.ceil(argv.length / 2) }, (_, index) => argv.slice(index * 2, index * 2 + 2)));
  const { '--commit': commit, '--wait-minutes': wait, '--output': output } = values;
  if (argv.length !== 6 || !COMMIT.test(commit) || wait === undefined || !output) throw new Error('expected --newest, or --commit and a full commit with --wait-minutes, and --output');
  return { commit, waitMinutes: minutes(wait), output };
}

async function main(argv, env) {
  const { output, ...question } = asked(argv);
  const answer = await servedWebBuild(question, { api: new GitHubReader(env.GH_TOKEN), note: (line) => { process.stderr.write(`${line}\n`); } });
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
