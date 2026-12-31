import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { WORKFLOWS, readWorkflow, workflowNames, workflowText } from './workflow-steps.mjs';

// The Python tests of the older tools run in CI, and what pip installs for any test is a version somebody chose: a package that
// brings out a new release overnight must not turn somebody else's change red in the morning.

const CONSTRAINTS = '.github/python-packages.txt';
const INSTALL = /\bpip3? install\b(.*)$/gmu;
const chosen = readFileSync(join(WORKFLOWS, '../..', CONSTRAINTS), 'utf8').split(/\r?\n/u).filter((line) => line.trim() !== '' && !line.startsWith('#'));

/** The packages that a workflow's steps ask pip for, and how each step was told their versions. */
function pipInstalls(name) {
  const found = [];
  for (const [id, job] of readWorkflow(workflowText(name)).jobs) {
    for (const step of job.steps) {
      for (const [, words] of (step.run ?? '').matchAll(INSTALL)) {
        const list = words.trim().split(/\s+/u), at = list.indexOf('-c');
        found.push({ where: `${name}, ${id}`, constraints: at === -1 ? null : list[at + 1], packages: at === -1 ? list : [...list.slice(0, at), ...list.slice(at + 2)] });
      }
    }
  }
  return found;
}

test('every package that a workflow installs with pip is at a version somebody chose, and none is kept that nobody installs', () => {
  const versions = new Map(chosen.map((line) => {
    const pinned = /^([A-Za-z0-9-]+)==\d+(?:\.\d+)+$/u.exec(line);
    assert.notEqual(pinned, null, `not one package at one version: ${line}`);
    return [pinned[1], line];
  }));
  assert.equal(versions.size, chosen.length);
  const installs = workflowNames().flatMap(pipInstalls);
  assert(installs.length > 0, 'no pip install was read');
  for (const { where, constraints, packages } of installs) {
    assert.equal(constraints, CONSTRAINTS, where);
    for (const name of packages) assert(versions.has(name), `${where}: ${name} has no version in ${CONSTRAINTS}`);
  }
  const asked = new Set(installs.flatMap(({ packages }) => packages));
  // Comes with pye57, which asks for any version of it.
  assert.deepEqual([...versions.keys()].filter((name) => !asked.has(name)), ['pyquaternion']);
});

test('the decoder\'s tests and the furniture\'s run in the survey tools job, each of them whole', () => {
  const job = readWorkflow(workflowText('ci.yml')).jobs.get('survey-tools');
  const suites = [["Tests of the decoder of the scanner's recordings", 'tools/xgrids-xbag', 'python3 -X utf8 -m unittest discover -s tests -p "test_*.py"'],
    ["Tests of the furniture's lighting", 'tools/furniture-lighting', 'python3 -X utf8 -m unittest discover -p "test_*.py"']];
  for (const [name, folder, run] of suites) {
    const step = job.step(name);
    assert.deepEqual([step.folder, step.run, step.condition], [folder, run, "steps.scope.outputs.run == 'true'"], name);
  }
  // Without pycolmap the decoder's cases that use COLMAP skip themselves, and the step would still be green.
  assert.match(job.step('Python deps').run, / opencv-python-headless pycolmap$/u);
});
