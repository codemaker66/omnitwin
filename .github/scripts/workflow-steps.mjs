import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// For the tests that hold a workflow to what it says: reads its jobs and steps as they are written, and runs a step's own
// script as Actions would. It reads the plain form that every workflow here is written in (one key on a line, two spaces for
// each level) and is no YAML reader: a job or a step that it cannot find is an error, never an empty answer.

export const WORKFLOWS = join(dirname(fileURLToPath(import.meta.url)), '..', 'workflows');
export const workflowNames = () => readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/u.test(name)).sort();
export const workflowText = (name) => readFileSync(join(WORKFLOWS, name), 'utf8').replaceAll('\r\n', '\n');

const isComment = (line) => /^\s*#/u.test(line);

/** The lines under `key:` in a block, without its comments, up to the next line that stands no deeper than the key. */
function under(lines, key, depth) {
  const start = lines.findIndex((line) => line.replace(/\s+#.*$/u, '') === `${' '.repeat(depth)}${key}:`);
  if (start === -1) return null;
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() !== '' && !isComment(line) && !line.startsWith(' '.repeat(depth + 1))) break;
    if (!isComment(line) && line.trim() !== '') body.push(line);
  }
  return body;
}

/**
 * The plain keys of a block with their values, as written: `contents: read` is { contents: 'read' }. A key that stands twice in
 * its block is refused, as GitHub refuses the whole workflow for it, and then no check starts at all.
 */
function pairs(lines) {
  if (lines === null) return null;
  const depth = /^ */u.exec(lines[0] ?? '')[0].length;
  const keys = lines.filter((line) => /^ */u.exec(line)[0].length === depth).map((line) => line.trim().split(':', 1)[0]);
  assert.deepEqual(keys, [...new Set(keys)], 'a key stands twice in one block');
  return Object.fromEntries(lines.map((line) => { const at = line.indexOf(': '); return at === -1 ? [line.trim(), ''] : [line.slice(0, at).trim(), line.slice(at + 2).trim()]; }));
}

const valueOf = (lines, key, depth) => {
  const start = `${' '.repeat(depth)}${key}: `;
  return lines.find((line) => line.startsWith(start))?.slice(start.length).trim() ?? null;
};

/** One step: its keys, its settings, and its script exactly as the shell receives it. */
function stepOf(lines) {
  const own = [`        ${lines[0].slice(8)}`, ...lines.slice(1)];
  const at = own.findIndex((line) => line === '        run: |');
  let run = valueOf(own, 'run', 8);
  if (at !== -1) {
    const end = own.findIndex((line, index) => index > at && line !== '' && !line.startsWith('          '));
    run = `${own.slice(at + 1, end === -1 ? own.length : end).map((line) => line.slice(10)).join('\n').trimEnd()}\n`;
  }
  return { name: valueOf(own, 'name', 8), id: valueOf(own, 'id', 8), condition: valueOf(own, 'if', 8), uses: valueOf(own, 'uses', 8), run,
    folder: valueOf(own, 'working-directory', 8), env: pairs(under(own, 'env', 8)) ?? {}, with: pairs(under(own, 'with', 8)) ?? {} };
}

/** A workflow as written: what holds for the whole of it, and each job with its steps. */
export function readWorkflow(text) {
  const lines = text.split('\n'), jobs = new Map();
  let job = null;
  for (const line of lines.slice(lines.indexOf('jobs:') + 1)) {
    const name = /^ {2}([\w-]+):$/u.exec(line)?.[1];
    if (name !== undefined) { job = { lines: [] }; jobs.set(name, job); } else job?.lines.push(line);
  }
  assert(jobs.size > 0, 'no job was read');
  for (const one of jobs.values()) {
    const start = one.lines.indexOf('    steps:');
    const steps = [];
    for (const line of start === -1 ? [] : one.lines.slice(start + 1)) {
      if (line.startsWith('      - ')) steps.push([line]); else if (!isComment(line) || line.startsWith('          ')) steps.at(-1)?.push(line);
    }
    Object.assign(one, { name: valueOf(one.lines, 'name', 4), condition: valueOf(one.lines, 'if', 4), needs: valueOf(one.lines, 'needs', 4),
      permissions: pairs(under(one.lines, 'permissions', 4)), outputs: pairs(under(one.lines, 'outputs', 4)) ?? {}, steps: steps.map(stepOf) });
    one.step = (wanted) => {
      const found = one.steps.filter((step) => step.name === wanted);
      assert.equal(found.length, 1, `one step named "${wanted}" is expected, and there are ${found.length}`);
      return found[0];
    };
  }
  return { permissions: pairs(under(lines, 'permissions', 0)), concurrency: pairs(under(lines, 'concurrency', 0)), jobs };
}

function usableBash() {
  for (const candidate of [process.env.BASH_EXE, 'bash'].filter(Boolean)) {
    const probe = spawnSync(candidate, ['-c', 'echo ok'], { encoding: 'utf8' });
    if (probe.status === 0 && probe.stdout.trim() === 'ok') return candidate;
  }
  return null;
}

/** A machine without bash, or without a program that a step uses, can skip the step's cases; a CI runner cannot. */
export function canRunSteps(t, ...programs) {
  const bash = usableBash();
  const missing = bash === null ? ['bash'] : programs.filter((name) => spawnSync(bash, ['-c', `command -v ${name}`]).status !== 0);
  if (missing.length === 0) return true;
  assert.equal(process.env.GITHUB_ACTIONS, undefined, `${missing.join(', ')} is required on a CI runner`);
  t.skip(`this machine has no ${missing.join(', ')}`);
  return false;
}

/**
 * Runs a step's script in a folder of its own, as Actions does (`bash -e`). `programs` are bash scripts that stand in for
 * programs of the same name, such as gh or curl. Gives what the step printed, its outputs, its summary and what `keep`, a
 * file it may have left in its folder, holds.
 */
export function runStep(step, { env = {}, programs = {}, files = {}, keep = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'workflow-step-'));
  try {
    const work = join(root, 'work'), bin = join(root, 'bin');
    for (const folder of [work, bin]) mkdirSync(folder);
    for (const [name, body] of Object.entries(programs)) { writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`); chmodSync(join(bin, name), 0o755); }
    for (const [name, body] of Object.entries(files)) { mkdirSync(dirname(join(work, name)), { recursive: true }); writeFileSync(join(work, name), body); }
    const said = Object.fromEntries(['GITHUB_OUTPUT', 'GITHUB_STEP_SUMMARY', 'GITHUB_ENV'].map((name) => [name, join(root, name)]));
    for (const file of Object.values(said)) writeFileSync(file, '');
    const { status, stdout, stderr } = spawnSync(usableBash(), ['-e', '-c', step.run], { cwd: work, encoding: 'utf8', timeout: 60_000,
      env: { ...process.env, ...env, ...said, PATH: `${bin}${delimiter}${process.env.PATH ?? process.env.Path}` } });
    const outputs = Object.fromEntries(readFileSync(said.GITHUB_OUTPUT, 'utf8').split('\n').filter(Boolean).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
    const kept = keep !== null && existsSync(join(work, keep)) ? readFileSync(join(work, keep), 'utf8') : null;
    return { status, stdout, stderr, outputs, summary: readFileSync(said.GITHUB_STEP_SUMMARY, 'utf8'), kept };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
