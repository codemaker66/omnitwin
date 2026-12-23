import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// A workflow that reads one of this repository's secrets (the production database's address above all) runs only
// actions fixed to the exact commit it was reviewed at. A version tag can be moved by whoever controls the action's
// repository: the next run, the nightly clean-up's included, would then run their code with that secret at hand.
// The version stands beside the commit in a comment, so that a person can read it and an update tool can move both.

const WORKFLOWS = join(dirname(fileURLToPath(import.meta.url)), '..', 'workflows');

/**
 * The secrets a workflow reads, by name (secrets.NAME, secrets['NAME']) or all at once (toJSON(secrets), secrets: inherit),
 * and each action, reusable workflow or image it uses that is not fixed to a commit or a digest.
 */
function loose(text) {
  const lines = text.split(/\r?\n/u).map((line) => (/^\s*#/u.test(line) ? '' : line));
  const body = lines.join('\n');
  const named = [...body.matchAll(/\bsecrets(?:\.([A-Za-z0-9_]+)|\[\s*['"]([A-Za-z0-9_]+)['"]\s*\])/gu)].map((match) => match[1] ?? match[2]);
  const all = /\btoJSON\(\s*secrets\s*\)|^\s*secrets:\s*inherit\b/imu.test(body) ? ['every secret'] : [];
  const secrets = [...new Set([...named, ...all])].filter((name) => name !== 'GITHUB_TOKEN');
  const uses = lines.map((line, index) => ({ line: index + 1, action: /^\s*(?:-\s*)?uses\s*:\s*['"]?([^\s#'"]+)/u.exec(line)?.[1] }))
    .filter((one) => one.action !== undefined);
  // An action of this repository's own (./…) is the checked-out commit's.
  const fixed = (action) => action.startsWith('./') || /@[0-9a-f]{40}$/u.test(action) || /^docker:\/\/.+@sha256:[0-9a-f]{64}$/u.test(action);
  return { secrets, uses: uses.length, loose: uses.filter(({ action }) => !fixed(action)) };
}

const files = readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/u.test(name));
const holding = files.map((name) => ({ name, ...loose(readFileSync(join(WORKFLOWS, name), 'utf8')) })).filter((one) => one.secrets.length > 0);

test('the workflows that read the production database address are among those checked', () => {
  const withDatabase = holding.filter((one) => one.secrets.includes('DATABASE_URL')).map((one) => one.name);
  for (const name of ['cleanup.yml', 'deploy.yml']) assert.ok(withDatabase.includes(name), `${name} reads the database address and is not checked`);
  assert.ok(holding.filter((one) => one.secrets.includes('DATABASE_URL')).every((one) => one.uses > 0));
});

for (const { name, secrets, loose: unpinned } of holding) {
  test(`${name} (${secrets.join(', ')}) runs only actions fixed to a commit`, () => {
    assert.deepEqual(unpinned.map(({ line, action }) => `${name}:${line} ${action}`), []);
  });
}

test('tells a tag and a short commit from a whole one, and leaves alone a workflow without a secret', () => {
  const workflow = (action, env = '${{ secrets.SOME_KEY }}') => `jobs:\n  one:\n    steps:\n      - uses: ${action}\n        env:\n          KEY: ${env}\n`;
  assert.equal(loose(workflow('a/b@v4')).loose.length, 1);
  assert.equal(loose(workflow('a/b@main')).loose.length, 1);
  assert.equal(loose(workflow('a/b@1234567')).loose.length, 1);
  assert.equal(loose(workflow(`a/b@${'a'.repeat(40)} # v4.1.0`)).loose.length, 0);
  assert.equal(loose(workflow('./.github/actions/own')).loose.length, 0);
  assert.equal(loose(workflow(`"a/b@${'a'.repeat(40)}"`)).loose.length, 0);
  assert.equal(loose(workflow('docker://alpine:3')).loose.length, 1);
  assert.equal(loose(workflow(`docker://alpine@sha256:${'b'.repeat(64)}`)).loose.length, 0);
  assert.deepEqual(loose(workflow('a/b@v4', '${{ secrets.GITHUB_TOKEN }}')).secrets, []);
  assert.deepEqual(loose(workflow('a/b@v4', "${{ secrets['SOME_KEY'] }}")).secrets, ['SOME_KEY']);
  assert.deepEqual(loose(workflow('a/b@v4', '${{ toJSON(secrets) }}')).secrets, ['every secret']);
  assert.deepEqual(loose('jobs:\n  one:\n    uses: a/b/.github/workflows/c.yml@v1\n    secrets: inherit\n'), { secrets: ['every secret'], uses: 1,
    loose: [{ line: 3, action: 'a/b/.github/workflows/c.yml@v1' }] });
  assert.deepEqual(loose('# the secrets.OLD_KEY this file used to read\njobs: {}\n').secrets, []);
});
