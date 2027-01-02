import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const dockerfile = readFileSync(resolve(root, 'Dockerfile'), 'utf8');

// This checks the repository's current literal COPY grammar, not an emulation of
// a Docker engine. Fail on new options rather than silently ignoring their inputs.
function copiedBy(stage, beforeCommand, requiredPath) {
  const start = dockerfile.indexOf(` AS ${stage}`);
  assert(start >= 0, `Missing ${stage} stage`);
  const end = dockerfile.indexOf('\nFROM ', start);
  const body = dockerfile.slice(start, end === -1 ? undefined : end);
  const command = body.indexOf(beforeCommand);
  assert(command >= 0, `Missing ${beforeCommand}`);
  for (const line of body.slice(0, command).split(/\r?\n/)) {
    if (!line.startsWith('COPY ') || line.startsWith('COPY --from=')) continue;
    const args = line.slice(5).trim().split(/\s+/);
    assert(args.every(arg => !arg.startsWith('--') && !arg.includes('"')), 'Review new COPY grammar');
    const destination = args.pop();
    for (const source of args) {
      const sourcePath = resolve(root, source);
      assert(statSync(sourcePath), `COPY source must exist: ${source}`);
      const suffix = relative(sourcePath, resolve(root, requiredPath));
      if (statSync(sourcePath).isDirectory() && suffix !== '..' && !suffix.startsWith(`..${sep}`)) {
        const installedPath = resolve('/app', destination, suffix);
        if (installedPath === resolve('/app', requiredPath)) return true;
      }
    }
  }
  return false;
}

test('the Docker default satisfies the repository minimum within supported Node 22', () => {
  const minimum = /^>=(\d+\.\d+\.\d+)$/.exec(manifest.engines.node)?.[1];
  assert(minimum, 'Review a changed Node engine range explicitly');
  const pinned = /^ARG NODE_VERSION=(\d+\.\d+\.\d+)\s*$/m.exec(dockerfile)?.[1];
  assert(pinned, 'Keep an explicit reviewed Node patch version');
  const actualParts = pinned.split('.').map(Number);
  const minimumParts = minimum.split('.').map(Number);
  assert.equal(actualParts[0], 22, 'A new Node major requires separate qualification');
  const firstDifference = actualParts.map((value, index) => value - minimumParts[index]).find(value => value !== 0) ?? 0;
  assert(firstDifference >= 0, 'The Docker image cannot be older than the repository minimum');
  assert.equal([...dockerfile.matchAll(/^FROM node:\$\{NODE_VERSION\}-alpine AS /gm)].length, 3);
});

/** The program and its arguments, however the file writes them down. */
function startOf(name, text, pattern) {
  const written = pattern.exec(text)?.[1];
  assert(written, `${name} no longer says how the API is started in the way this test reads`);
  return written.startsWith('[') ? JSON.parse(written) : written.split(' ');
}

// Without --conditions=omnitwin-dist the foundry packages resolve to TypeScript source, and the API cannot start.
test('the image, Railway and the package\'s own script start the API with one command', () => {
  const railway = readFileSync(resolve(root, '.railway/railway.ts'), 'utf8');
  const api = readFileSync(resolve(root, 'packages/api/package.json'), 'utf8');
  const image = startOf('Dockerfile', dockerfile, /^CMD (\[.*\])\s*$/m);
  assert.deepEqual(image, ['node', '--conditions=omnitwin-dist', 'dist/index.js']);
  assert.deepEqual(startOf('.railway/railway.ts', railway, /^\s*start: "([^"]+)",\s*$/m), image);
  assert.deepEqual(startOf('packages/api/package.json', api, /^\s*"start": "([^"]+)",?\s*$/m), image);
  // The migrations before a release run in the same image, from the same packages.
  assert.deepEqual(startOf('.railway/railway.ts', railway, /^\s*preDeploy: "([^"]+)",\s*$/m).slice(0, 2), image.slice(0, 2));
});

test('every declared patch is copied before the dependency-stage frozen install', () => {
  for (const patch of Object.values(manifest.pnpm.patchedDependencies)) {
    assert(statSync(resolve(root, patch)).isFile());
    assert(copiedBy('deps', 'RUN pnpm install --frozen-lockfile', patch), `${patch} unavailable during install`);
  }
});

test('every declared patch remains available when building the production deploy closure', () => {
  for (const patch of Object.values(manifest.pnpm.patchedDependencies)) {
    assert(copiedBy('build', 'RUN pnpm --filter @omnitwin/api --prod deploy', patch), `${patch} unavailable during pnpm deploy`);
  }
});

test('the build starts without a note that something is already built', () => {
  // The packages are composite: with its .tsbuildinfo and without its dist, the compiler takes one for up to date and builds nothing.
  const ignored = readFileSync(resolve(root, '.dockerignore'), 'utf8').split(/\r?\n/);
  assert(ignored.includes('**/dist') && ignored.includes('**/*.tsbuildinfo'));
});
