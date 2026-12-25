import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { STOPPED, runWithin } from './within.mjs';

const node = (program) => [process.execPath, '-e', program];
const heard = async (minutes, command) => {
  const said = [], started = Date.now();
  const code = await runWithin(minutes, command, {}, (piece) => said.push(piece));
  return { code, said: Buffer.concat(said).toString('utf8'), took: Date.now() - started };
};

test('a command\'s own exit code is the answer, and everything it said is heard', async () => {
  assert.deepEqual((({ code, said }) => ({ code, said }))(await heard(1, node('console.log("out");console.error("err");process.exitCode=3'))), { code: 3, said: 'out\nerr\n' });
  assert.equal((await heard(1, node(''))).code, 0);
  assert.equal((await heard(1, node('process.kill(process.pid,"SIGKILL")'))).code, 1, 'ended by a signal, not by itself');
  const missing = await heard(1, ['no-such-program-here']);
  assert.equal(missing.code, 127);
  assert.match(missing.said, /no-such-program-here/u);
});

test('a command that hangs is stopped, with what it started, and what it had said is kept', { skip: process.platform === 'win32' && 'there are no process groups on Windows' }, async () => {
  // The child holds the output open and would go on for a minute.
  const { code, said, took } = await heard(0.02, node('console.log("before it hung");require("node:child_process").spawn(process.execPath,["-e","setTimeout(()=>{},60000)"],{stdio:"inherit"});setTimeout(()=>{},60000)'));
  assert.equal(code, STOPPED);
  assert.match(said, /^before it hung\n\nStopped: it had not ended after 0\.02 minutes\.\n$/u);
  assert.ok(took < 5_000, `everything it started was stopped too, not waited for (${took} ms)`);
});

test('on the command line it hands over the environment from the file, and leaves no copy of it', () => {
  const folder = mkdtempSync(join(tmpdir(), 'within-'));
  try {
    const file = join(folder, 'environment.json');
    writeFileSync(file, JSON.stringify({ ...process.env, LANE_WORD: 'handed over' }));
    const ran = spawnSync(process.execPath, [join(import.meta.dirname, 'within.mjs'), '1', file, ...node('console.log(process.env.LANE_WORD);process.exitCode=7')], { encoding: 'utf8' });
    assert.equal(ran.stdout, 'handed over\n');
    assert.equal(ran.status, 7);
    assert.equal(existsSync(file), false);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
