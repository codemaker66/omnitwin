import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// A workflow that reads one of this repository's secrets (the production database's address above all) runs only the
// actions named below, each fixed to the exact commit it was reviewed at. A version tag can be moved by whoever controls
// the action's repository: the next run, the nightly clean-up's included, would then run their code with that secret at
// hand. The version stands beside the commit in a comment, so that a person can read it and an update tool can move both.
// Such a workflow starts from nothing that another run has left, so it restores no shared cache. And each of its jobs
// that reads a secret takes it from an environment, which says who may use it: only master (scheduled-jobs), or a release
// that the owner has approved (production).

const WORKFLOWS = join(dirname(fileURLToPath(import.meta.url)), '..', 'workflows');

/** What a workflow with a secret may run: what these bring along is known. An action of this repository's own (./…) is not
 *  among them, because nothing here looks inside it. */
const KNOWN = ['actions/checkout', 'actions/setup-node', 'pnpm/action-setup'];

/** A workflow's lines without its comments. One with an expression stays: inside a script GitHub fills that in as well. */
const linesOf = (text) => text.split(/\r?\n/u).map((line) => (/^\s*#(?!.*\$\{\{)/u.test(line) ? '' : line));

/** What a workflow says for a key, wherever it stands: on a line of its own or between { and }. */
const valuesOf = (lines, key) => lines.flatMap((line, index) => [...line.matchAll(new RegExp(`(?:^\\s*(?:-\\s*)?|[{,]\\s*)['"]?${key}['"]?\\s*:\\s*['"]?([^\\s#'",}]*)`, 'gu'))]
  .map((match) => ({ line: index + 1, value: match[1] })));

/** A secret read by its name, which GitHub takes in capitals or not. A step or a job may be called secrets as well. */
const NAMED = /(?<![\w.-])secrets(?:\.([a-z0-9_]+)|\[\s*(['"])([a-z0-9_]+)\2\s*\])/giu;

/**
 * The secrets a workflow reads, by name (secrets.NAME, secrets['NAME']) or in any other way, which may be all of them
 * (toJSON(secrets), secrets[matrix.key], secrets: inherit), and each thing it uses that is not a known action fixed to a
 * commit.
 */
function loose(text) {
  const lines = linesOf(text);
  const body = lines.join('\n');
  const named = [...body.matchAll(NAMED)].map((match) => (match[1] ?? match[3]).toUpperCase());
  const rest = body.replace(NAMED, '');
  const all = /\$\{\{(?:(?!\}\}).)*(?<![\w.-])secrets\b/isu.test(rest) || /\bsecrets['"]?\s*:\s*inherit\b/iu.test(rest) ? ['every secret'] : [];
  const secrets = [...new Set([...named, ...all])].filter((name) => name !== 'GITHUB_TOKEN');
  const uses = valuesOf(lines, 'uses').map(({ line, value }) => ({ line, action: value }));
  const fixed = (action) => KNOWN.includes(action.split('@')[0]) && /^[^@]+@[0-9a-f]{40}$/u.test(action);
  return { secrets, uses: uses.length, loose: uses.filter(({ action }) => !fixed(action)) };
}

/** Each way in which a workflow starts from what another run has left. actions/setup-node does so unless it is told not to. */
function shared(text) {
  const lines = linesOf(text);
  const caches = valuesOf(lines, 'cache').filter(({ value }) => value !== 'false').map(({ line }) => `line ${line}: ${lines[line - 1].trim()}`);
  const set = valuesOf(lines, 'uses').filter(({ value }) => value.startsWith('actions/setup-node@')).length;
  const told = valuesOf(lines, 'package-manager-cache').filter(({ value }) => value === 'false').length;
  return set > told ? [...caches, 'actions/setup-node without package-manager-cache: false'] : caches;
}

/** The environments a secret may stand in. Their rules are set on GitHub, under Settings, Environments. */
const ENVIRONMENTS = ['production', 'scheduled-jobs'];

/** What a workflow says outside its jobs, and each job (any line two spaces in begins one) with the environment it names in
 *  plain words (null: none). */
function placesOf(text) {
  const outside = [];
  const jobs = [];
  let within = false;
  for (const line of linesOf(text)) {
    if (/^\S/u.test(line)) within = /^jobs:\s*(?:#.*)?$/u.test(line);
    const name = within ? /^ {2}['"]?([^\s:'"]+)/u.exec(line)?.[1] : undefined;
    if (name !== undefined) jobs.push({ name, lines: [line] });
    else (within && jobs.length > 0 ? jobs.at(-1).lines : outside).push(line);
  }
  const word = /^['"]?([\w-]+)['"]?\s*(?:#.*)?$/u;
  return { outside: outside.join('\n'), jobs: jobs.map(({ name, lines }) => {
    const at = lines.findIndex((line) => /^ {4}environment:/u.test(line));
    const own = at === -1 ? [] : lines.slice(at + 1);
    const end = own.findIndex((line) => /^ {0,4}\S/u.test(line));
    const short = at === -1 ? '' : lines[at].slice('    environment:'.length).trim();
    const long = (end === -1 ? own : own.slice(0, end)).map((line) => /^ {6}name:\s*(.+)$/u.exec(line)?.[1]).find((one) => one !== undefined);
    return { name, text: lines.join('\n'), environment: word.exec(short === '' ? long ?? '' : short)?.[1] ?? null };
  }) };
}

/** Each secret that a workflow reads without an environment to say who may use it. */
function unplaced(text) {
  const { outside, jobs } = placesOf(text);
  // An alias (*name) stands for lines written elsewhere, which may read one, and this test does not follow it.
  const alias = loose(text).secrets.length > 0 ? /^(?:[^\n#]*[:[,{-]\s*|\s*)\*([\w-]+)\s*(?:[,}\]#].*)?$/mu.exec(linesOf(text).join('\n'))?.[1] : undefined;
  return [
    ...(alias === undefined ? [] : [`*${alias} stands for lines written elsewhere: write them out here`]),
    ...loose(outside).secrets.map((secret) => `${secret} is read outside the jobs`),
    ...jobs.filter((job) => !ENVIRONMENTS.includes(job.environment))
      .flatMap((job) => loose(job.text).secrets.map((secret) => `${secret} is read by the job ${job.name}, which names ${job.environment ?? 'no environment'}`)),
  ];
}

const files = readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/u.test(name));
const holding = files.map((name) => ({ name, text: readFileSync(join(WORKFLOWS, name), 'utf8') }))
  .map((one) => ({ ...one, ...loose(one.text) })).filter((one) => one.secrets.length > 0);

test('the workflows that read the production database address are among those checked', () => {
  const withDatabase = holding.filter((one) => one.secrets.includes('DATABASE_URL')).map((one) => one.name);
  for (const name of ['cleanup.yml', 'deploy.yml']) assert.ok(withDatabase.includes(name), `${name} reads the database address and is not checked`);
  assert.ok(holding.filter((one) => one.secrets.includes('DATABASE_URL')).every((one) => one.uses > 0));
});

for (const { name, text, secrets, loose: unpinned } of holding) {
  test(`${name} (${secrets.join(', ')}) runs only known actions, each fixed to a commit`, () => {
    assert.deepEqual(unpinned.map(({ line, action }) => `${name}:${line} ${action}`), [], `a workflow that reads a secret runs only ${KNOWN.join(', ')}, each at a whole commit. `
      + 'Before another one joins them, read what it runs and what it restores');
  });
  test(`${name} takes ${secrets.join(', ')} from an environment`, () => {
    assert.deepEqual(unplaced(text), [], `a job that reads a secret names the environment it stands in: ${ENVIRONMENTS.join(' or ')}`);
  });
  test(`${name} restores no shared cache`, () => {
    assert.deepEqual(shared(text), [], 'a job that holds a secret starts from nothing that another run has left');
  });
}

test('tells a tag and a short commit from a whole one, and leaves alone a workflow without a secret', () => {
  const workflow = (action, env = '${{ secrets.SOME_KEY }}') => `jobs:\n  one:\n    steps:\n      - uses: ${action}\n        env:\n          KEY: ${env}\n`;
  const whole = 'a'.repeat(40);
  for (const action of ['actions/checkout@v4', 'actions/checkout@main', 'actions/checkout@1234567', 'actions/checkout']) assert.equal(loose(workflow(action)).loose.length, 1, action);
  for (const action of [`actions/checkout@${whole} # v4.1.0`, `"actions/checkout@${whole}"`]) assert.equal(loose(workflow(action)).loose.length, 0, action);
  // One that nobody has read, one of our own that hides what it uses, a cache by another name, an image.
  for (const action of [`a/b@${whole}`, `actions/checkout/sub@${whole}`, './.github/actions/own', `actions/cache/restore@${whole}`, `docker://alpine@sha256:${'b'.repeat(64)}`]) {
    assert.equal(loose(workflow(action)).loose.length, 1, action);
  }
  // The other ways to write a step.
  for (const step of ['- { uses: a/b@v1 }', '- { name: x, uses: a/b@v1 }', '- "uses": a/b@v1', "- 'uses' : 'a/b@v1'"]) {
    assert.deepEqual(loose(`jobs:\n  one:\n    steps:\n      ${step}\n`).loose, [{ line: 4, action: 'a/b@v1' }], step);
  }
  assert.deepEqual(loose(workflow('a/b@v4', '${{ secrets.GITHUB_TOKEN }}')).secrets, []);
  assert.deepEqual(loose(workflow('a/b@v4', "${{ secrets['SOME_KEY'] }}")).secrets, ['SOME_KEY']);
  assert.deepEqual(loose(workflow('a/b@v4', '${{ toJSON(secrets) }}')).secrets, ['every secret']);
  assert.deepEqual(loose('jobs:\n  one:\n    uses: a/b/.github/workflows/c.yml@v1\n    secrets: inherit\n'), { secrets: ['every secret'], uses: 1,
    loose: [{ line: 3, action: 'a/b/.github/workflows/c.yml@v1' }] });
  assert.deepEqual(loose('# the secrets.OLD_KEY this file used to read\njobs: {}\n').secrets, []);
  // GitHub does not mind capitals, takes a name that only the run knows, and fills in an expression in a script's comment.
  assert.deepEqual(loose(workflow('a/b@v4', '${{ Secrets.some_key }}')).secrets, ['SOME_KEY']);
  assert.deepEqual(loose(workflow('a/b@v4', '${{ secrets.github_token }}')).secrets, []);
  assert.deepEqual(loose(workflow('a/b@v4', '${{ secrets[matrix.key] }}')).secrets, ['every secret']);
  assert.deepEqual(loose(workflow('a/b@v4', "${{ secrets[format('{0}_KEY', 'SOME')] }}")).secrets, ['every secret']);
  assert.deepEqual(loose('jobs:\n  one: { uses: ./c.yml, secrets: inherit }\n').secrets, ['every secret']);
  assert.deepEqual(loose('jobs:\n  one:\n    steps:\n      - run: |\n          # ${{ secrets.SOME_KEY }}\n').secrets, ['SOME_KEY']);
  // What a step or a job of that name found is no secret.
  for (const said of ['steps.secrets.outputs.ok', 'needs.check-secrets.outputs.ok', 'needs.secrets.result']) assert.deepEqual(loose(workflow('a/b@v4', `\${{ ${said} }}`)).secrets, [], said);
});

test('finds a cache that other runs fill, also the one that the set-up of Node.js brings by itself', () => {
  const steps = (...lines) => `jobs:\n  one:\n    steps:\n${lines.map((line) => `      ${line}\n`).join('')}`;
  const node = `- uses: actions/setup-node@${'a'.repeat(40)} # v5.0.0`;
  assert.deepEqual(shared(steps(node, '  with:', '    node-version: 22', '    package-manager-cache: false')), []);
  assert.equal(shared(steps(node, '  with:', '    node-version: 22')).length, 1);
  assert.equal(shared(steps(node, '  with:', '    # package-manager-cache: false')).length, 1);
  assert.equal(shared(steps(node, '  with:', '    package-manager-cache: true')).length, 1);
  assert.equal(shared(steps(node, '  with:', '    package-manager-cache: false', node)).length, 1);
  assert.deepEqual(shared(steps(node, '  with:', '    package-manager-cache: false', '    cache: pnpm')), ['line 7: cache: pnpm']);
  assert.equal(shared(steps(`- { uses: actions/setup-node@${'a'.repeat(40)}, with: { package-manager-cache: false, cache: pnpm } }`)).length, 1);
  assert.deepEqual(shared(steps(`- { uses: actions/setup-node@${'a'.repeat(40)}, with: { node-version: 22, package-manager-cache: false } }`)), []);
  assert.deepEqual(shared(steps('- uses: pnpm/action-setup@v6', '  with:', '    cache: false')), []);
  assert.equal(shared(steps('- uses: pnpm/action-setup@v6', '  with:', '    cache: true')).length, 1);
  assert.deepEqual(shared(steps('- run: echo the cache: is not used')), []);
});

test('finds a secret that no environment holds, however the job says it', () => {
  const read = '    steps:\n      - env:\n          KEY: ${{ secrets.SOME_KEY }}\n        run: echo\n';
  const named = (environment, rest = read) => unplaced(`on: push\njobs:\n  one:\n    runs-on: x\n${environment}${rest}`);
  assert.deepEqual(named(''), ['SOME_KEY is read by the job one, which names no environment']);
  assert.deepEqual(named('    environment: scheduled-jobs\n'), []);
  assert.deepEqual(named("    environment: 'production' # approved by the owner\n"), []);
  assert.deepEqual(named('    environment:\n      name: scheduled-jobs\n      deployment: false\n'), []);
  assert.deepEqual(named('    environment:\n      # why\n      deployment: false\n      name: "scheduled-jobs"\n'), []);
  // One that GitHub would make by itself, with no rule; one that only the run decides; one in a comment, on a step, or of another job.
  assert.deepEqual(named('    environment: preview\n'), ['SOME_KEY is read by the job one, which names preview']);
  assert.equal(named('    environment: ${{ inputs.where }}\n').length, 1);
  assert.equal(named('    environment:\n      name: ${{ inputs.where }}\n').length, 1);
  assert.equal(named('    # environment: scheduled-jobs\n').length, 1);
  assert.equal(named('', `${read}        environment: scheduled-jobs\n`).length, 1);
  assert.equal(named('    env:\n      name: scheduled-jobs\n').length, 1);
  assert.equal(named('', `${read}  two:\n    environment: scheduled-jobs\n    steps: []\n`).length, 1);
  assert.equal(named('    environment: scheduled-jobs\n', `    steps: []\n  two:\n${read}`).length, 1);
  // Outside the jobs, before or after them, and handed on whole to another workflow.
  const quiet = 'jobs:\n  one:\n    environment: scheduled-jobs\n    steps: []\n';
  assert.deepEqual(unplaced(`env:\n  KEY: \${{ secrets.SOME_KEY }}\n${quiet}`), ['SOME_KEY is read outside the jobs']);
  assert.deepEqual(unplaced(`${quiet}env:\n  KEY: \${{ secrets.SOME_KEY }}\n`), ['SOME_KEY is read outside the jobs']);
  assert.equal(unplaced('jobs:\n  one:\n    uses: ./.github/workflows/c.yml\n    secrets: inherit\n').length, 1);
  // Jobs written in other ways that GitHub reads: a name in quotes or with an anchor, a job on one line, another indent.
  const placed = '  one:\n    environment: scheduled-jobs\n    steps: []\n';
  for (const two of ['  "two":', "  'two':", '  two: &two', '  two.b:']) assert.equal(unplaced(`jobs:\n${placed}${two}\n${read}`).length, 1, two);
  assert.equal(unplaced(`jobs:\n${placed}  two: { runs-on: x, env: { KEY: "\${{ secrets.SOME_KEY }}" }, steps: [] }\n`).length, 1);
  assert.equal(unplaced(`jobs:\n    one:\n${read}`).length, 1);
  // An alias brings the secret in from another job.
  const anchored = 'jobs:\n  one:\n    environment: scheduled-jobs\n    env: &keys\n      KEY: ${{ secrets.SOME_KEY }}\n    steps: []\n  two:\n';
  for (const use of ['    env: *keys\n', '    env:\n      <<: *keys\n', '    env: { <<: *keys }\n', '    steps:\n      - *keys\n']) {
    assert.deepEqual(unplaced(`${anchored}${use}`), ['*keys stands for lines written elsewhere: write them out here'], use);
  }
  assert.deepEqual(unplaced(`on:\n  schedule:\n    - cron: "23 1 * * *"\n${anchored.replace('  two:\n', '')}`), []);
  // The run's own token is no secret of ours, and a job that reads nothing needs no environment.
  assert.deepEqual(named('', '    env:\n      T: ${{ secrets.GITHUB_TOKEN }}\n    steps: []\n'), []);
  assert.deepEqual(named('', '    steps: []\n'), []);
});
