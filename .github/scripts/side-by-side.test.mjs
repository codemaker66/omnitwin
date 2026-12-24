import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import test from 'node:test';
import { runTasks, tasksOf } from './side-by-side.mjs';

test('one command that fails fails the whole, after every other command has run', async (t) => {
  t.mock.method(console, 'log', () => undefined);
  const ran = [];
  const start = ({ name }) => { ran.push(name); return Promise.resolve({ code: name === 'b' ? 1 : 0, said: '' }); };
  assert.equal(await runTasks([{ name: 'a' }, { name: 'b' }, { name: 'c' }], { atOnce: 2, what: 'Failed', start }), false);
  assert.deepEqual(ran, ['a', 'b', 'c']);
  assert.equal(await runTasks([{ name: 'a' }, { name: 'c' }], { atOnce: 4, what: 'Failed', start }), true);
});

test('what a command said is printed whether it passed or not, and its exit code decides', () => {
  const script = join(import.meta.dirname, 'side-by-side.mjs');
  const runOf = (...commands) => spawnSync(process.execPath, [script, ...commands], { encoding: 'utf8' });
  const passed = runOf('node --version', 'node --help');
  assert.equal(passed.status, 0, passed.stderr);
  assert.ok(passed.stdout.includes(process.version) && passed.stdout.includes('Usage: node'));
  const failed = runOf('node --version', 'node --no-such-option', 'no-such-program-here');
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /^FAILED after \d+ s: node --no-such-option$/mu);
  assert.match(failed.stdout, /^::error::Failed: .*no-such-program-here/mu);
  assert.ok(failed.stdout.includes(process.version), 'the command that passed ran all the same');
});

test('a command that a shell would read, and no command at all, are refused', () => {
  assert.throws(() => tasksOf([]), /no command/u);
  for (const command of ['', 'a && b', 'a "b c"', 'a  b', 'a;b', 'a $B', 'a > b', ' a']) assert.throws(() => tasksOf([command]), /not a plain command/u, command);
  assert.deepEqual(tasksOf(['pnpm -r --filter !@omnitwin/api run test'])[0].command, ['pnpm', '-r', '--filter', '!@omnitwin/api', 'run', 'test']);
});
