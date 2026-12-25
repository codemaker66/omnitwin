// Plants one fault at a time in a copy of tested-before.mjs and says whether its tests notice. Eight at a time.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
const WT = process.argv[2], OUT = process.argv[3];
const source = readFileSync(join(WT, '.github/scripts/tested-before.mjs'), 'utf8').replaceAll('\r\n', '\n');
const faults = {
  'second attempt of this run': ["if (attempt !== 1) return no(", "if (attempt < 1) return no("],
  'another branch of master runs': ["run.head_branch === branch && run.conclusion", "run.conclusion"],
  'no run passed': ["if (passed.length === 0) return no(", "if (passed.length < 0) return no("],
  'always whole ignored': ["if (what !== null) return no(", "if (what === undefined) return no("],
  'counted from the oldest': ["const since = passed[0].head_sha", "const since = passed.at(-1).head_sha"],
  'own whole run, any age': ["passed.filter(recent)", "passed"],
  'own whole run not looked at': ["if (leftOut(await github.jobs(run.id)) === null) {", "if (leftOut(await github.jobs(run.id)) !== undefined) {"],
  'own whole run not needed': ["if (ownWhole === null) return no(", "if (ownWhole === undefined) return no("],
  'only the newest looked at for whole': ["passed.filter(recent)", "passed.filter(recent).slice(0, 1)"],
  'merged or not': ["pull.merged_at !== null && ", ""],
  'any commit of a pull': ["pull.merge_commit_sha === sha\n    && ", ""],
  'any base': ["pull.base.ref === branch && ", ""],
  'two pulls': ["if (brought.length !== 1) return no(", "if (brought.length < 1) return no("],
  'a fork': ["if (pull.head.repo?.full_name !== repository) return no(", "if (pull.head.repo?.full_name === null) return no("],
  'a run of a fork': ["run.head_repository?.full_name !== repository", "false"],
  'the oldest run': ["const [run] = newestFirst(await github.runs({ event: 'pull_request'", "const [run] = (await github.runs({ event: 'pull_request'"],
  'another workflow': ["run.path !== WORKFLOW || run.event", "run.event"],
  'a push run': ["run.event !== 'pull_request' || ", ""],
  'another commit': ["run.head_sha !== pull.head.sha\n    || ", ""],
  'a red run': ["run.status !== 'completed' || run.conclusion !== 'success'", "run.status !== 'completed'"],
  'a run at attempt two': ["if (run.run_attempt !== 1) return no(", "if (run.run_attempt < 1) return no("],
  'an old run': ["if (!recent(run)) return no(", "if (recent(run) === null) return no("],
  'a run from the future': ["return age >= 0 && age <=", "return age <="],
  'a gap in the jobs': ["if (gap !== null) return no(", "if (gap === undefined) return no("],
  'the card owed': [" && checkout.asksForTheCard(since, sha))", " && false)"],
  'the card always asked': [" && checkout.asksForTheCard(since, sha))", ")"],
  'no tree': ["if (trees.length !== 1) return no(", "if (trees.length > 1) return no("],
  'two trees': ["if (trees.length !== 1) return no(", "if (trees.length < 1) return no("],
  'another tree': ["if (trees[0] !== tree) return no(", "if (trees[0] === '') return no("],
  'a tree from any job': ["jobs.filter(({ name }) => name === SCOPE).flatMap", "jobs.flatMap"],
  'a tree of a skipped step': ["(conclusion === 'success' ? /^This", "(conclusion !== 'failure' ? /^This"],
  'a tree inside other words': ["/^This run tests the tree ([0-9a-f]{40})$/u", "/This run tests the tree ([0-9a-f]{40})/u"],
  'any skipped job is fine': ["conclusion !== 'success' && !(name === CARD && conclusion === 'skipped')", "conclusion !== 'success' && conclusion !== 'skipped'"],
  'a red card is fine': ["!(name === CARD && conclusion === 'skipped')", "name !== CARD"],
  'Test not looked at': ["if (!jobs.some(({ name, conclusion }) => name === 'Test' && conclusion === 'success')) return", "if (jobs === null) return"],
  'a short list of jobs': [" || answer.total_count !== answer.jobs.length", ""],
  'a folder by its beginning only': ["name.endsWith('/') ? path.startsWith(name) : path === name", "path.startsWith(name)"],
  'checks folder left off': ["Object.freeze(['.github/', 'scripts/'])", "Object.freeze(['.github/'])"],
  'the store of the machines left off': ["'packages/web/scripts/stage-e2e-captures.mjs'", ""],
  'the lock file left off': ["'package.json', 'pnpm-lock.yaml', ", "'package.json', "],
  'not fetched': ["catch { git('fetch', '--no-tags', '--depth=1', 'origin', commit); }", "catch { /* not there */ }"],
  'an error is a yes': ["answer = { run: null, why: `it could not be told", "answer = { run: 1, why: `it could not be told"],
  'an error fails the job': ["  } catch (error) {\n    // Not being able", "  } catch (error) {\n    throw error;\n    // Not being able"],
  'the answer turned round': ["tested_before=${answer.run !== null}", "tested_before=${answer.run === null}"],
};
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
const names = Object.keys(faults); let next = 0; const lines = [];
async function worker() {
  while (next < names.length) {
    const index = next++, name = names[index], [from, to] = faults[name];
    if (source.split(from).length !== 2) { lines.push(`BAD PLANT ${name}: ${source.split(from).length - 1} places`); continue; }
    const root = join(OUT, String(index)); mkdirSync(join(root, '.github'), { recursive: true });
    for (const folder of ['scripts', 'gpu', 'workflows']) cpSync(join(WT, '.github', folder), join(root, '.github', folder), { recursive: true });
    writeFileSync(join(root, '.github/scripts/tested-before.mjs'), source.replace(from, () => to));
    // The tree-of-the-repository look is answered by the real worktree.
    const test = join(root, '.github/scripts/tested-before.test.mjs');
    writeFileSync(test, readFileSync(test, 'utf8').replace("cwd: join(HERE, '..', '..'), encoding", `cwd: ${JSON.stringify(WT)}, encoding`));
    const { code, out } = await new Promise((done) => execFile(process.execPath, ['--test', test], { cwd: root, maxBuffer: 1 << 26 }, (error, stdout) => done({ code: error?.code ?? 0, out: stdout })));
    const caught = [...out.matchAll(/^not ok \d+ - (.*)$/gmu)].map(([, words]) => words.slice(0, 60));
    lines.push(code === 0 ? `NOT CAUGHT  ${name}` : `caught      ${name}  <- ${caught.join(' | ')}`);
    rmSync(root, { recursive: true, force: true });
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
console.log(lines.sort().join('\n')); const caughtAll = lines.filter((l) => l.startsWith('caught')).length; console.log(`${caughtAll} of ${names.length} caught`); process.exitCode = caughtAll === names.length ? 0 : 1;
rmSync(OUT, { recursive: true, force: true });
