import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { WORKFLOWS, readWorkflow, workflowNames, workflowText } from './workflow-steps.mjs';

// The root's own install compiles the shared types (postinstall in package.json), so a job that has installed has them. A
// step of its own after that starts pnpm and the compiler a second time and writes the same files again. What is looked for
// is a command that names @omnitwin/types: `pnpm build` in the Build job compiles them again with everything else, and may.

const INSTALL = /\bpnpm (?:install|i)\b(?!.*--ignore-scripts)/u;
const BUILD_TYPES = /\bpnpm\b.*@omnitwin\/types\b.*\bbuild\b/u;

/** The names of the steps of a job that build the shared types, and name them, after its install has built them. */
function buildsTypesAgain(job) {
  const from = job.steps.findIndex((step) => INSTALL.test(step.run ?? ''));
  return from === -1 ? [] : job.steps.slice(from).filter((step) => BUILD_TYPES.test(step.run ?? '')).map((step) => step.name);
}

const manifest = (path) => JSON.parse(readFileSync(join(WORKFLOWS, '../..', path), 'utf8'));

test('an install compiles the shared types with the settings of their own build', () => {
  assert.equal(manifest('packages/types/package.json').scripts.build, 'tsc --project tsconfig.build.json');
  assert(manifest('package.json').scripts.postinstall.split(' && ')
    .includes('node ./packages/types/node_modules/typescript/bin/tsc --project packages/types/tsconfig.build.json'));
});

test('no job has a step for building the shared types again after its install', () => {
  let installs = 0;
  for (const name of workflowNames()) {
    for (const [id, job] of readWorkflow(workflowText(name)).jobs) {
      if (job.steps.some((step) => INSTALL.test(step.run ?? ''))) installs += 1;
      assert.deepEqual(buildsTypesAgain(job), [], `${name}, ${id}`);
    }
  }
  assert(installs > 0, 'no job that installs was read');
});

test('such a step is found by the name @omnitwin/types, and the only build of a job is not one', () => {
  const step = (run) => ({ name: run, run });
  const again = (...runs) => buildsTypesAgain({ steps: runs.map(step) });
  const install = 'pnpm install --frozen-lockfile';
  for (const build of ['pnpm --filter @omnitwin/types build', 'pnpm -F @omnitwin/types run build', 'pnpm --filter "@omnitwin/types" build'])
    assert.deepEqual(again(install, build), [build]);
  assert.deepEqual(again(`${install} --ignore-scripts`, 'pnpm --filter @omnitwin/types build'), []);
  assert.deepEqual(again(install, 'pnpm --filter @omnitwin/web build', 'pnpm --filter @omnitwin/types test'), []);
  assert.deepEqual(again('pnpm --filter @omnitwin/types build'), []);
});
