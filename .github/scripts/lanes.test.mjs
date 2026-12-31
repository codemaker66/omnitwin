import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { answerOf, databasesNamed, lanesOf, mergedReport, readArguments, runInLane, runLanes, shardsOfJob } from './lanes.mjs';

const IMAGE = `mirror.gcr.io/library/postgres:16@sha256:${'a'.repeat(64)}`;
const WORDS = ['--lanes', '4', '--job', '1/1', '--image', IMAGE, '--databases-from', 'VENVIEWER_', '--port', '55477', '--minutes', '1', '--logs', 'logs'];
const at = (name, port = 55477) => `postgresql://postgres:postgres@127.0.0.1:${port}/${name}`;

test('the lanes of all the jobs together run every shard once', () => {
  assert.deepEqual(shardsOfJob('1/1', 4), ['1/4', '2/4', '3/4', '4/4']);
  assert.deepEqual(shardsOfJob('2/3', 4), ['2/12', '5/12', '8/12', '11/12']);
  const all = [1, 2, 3].flatMap((job) => shardsOfJob(`${job}/3`, 5));
  assert.deepEqual(all.sort((one, other) => parseInt(one, 10) - parseInt(other, 10)), Array.from({ length: 15 }, (_, index) => `${index + 1}/15`));
  for (const job of ['3/2', '0/2', '1', '1/2/3', 'a/b', undefined]) assert.throws(() => shardsOfJob(job, 4), /--job/u, String(job));
});

test('each lane is told its own shard, and a command given with --beside has a lane for itself', () => {
  const options = readArguments([...WORDS, '--beside', 'pnpm run test:event-access-db', '--', 'pnpm', 'run', 'test', '--shard={shard}', '--outputFile=report-{lane}.json']);
  const lanes = lanesOf(options);
  assert.deepEqual(lanes.map((lane) => lane.name), ['lane-1', 'lane-2', 'lane-3', 'lane-4', 'lane-5']);
  assert.deepEqual(lanes[1].command, ['pnpm', 'run', 'test', '--shard=2/4', '--outputFile=report-2.json']);
  assert.deepEqual(lanes[4].command, ['pnpm', 'run', 'test:event-access-db']);
});

test('the databases are the ones the environment names, each once, and nothing else in it counts', () => {
  assert.deepEqual(databasesNamed({ VENVIEWER_B_TEST_DATABASE_URL: at('venviewer_b_test'), VENVIEWER_A_TEST_DATABASE_URL: at('omnitwin_a_ci'),
    VENVIEWER_C_TEST_DATABASE_URL: at('venviewer_b_test'), VENVIEWER_LEVEL: 'high', DATABASE_URL: 'postgresql://somewhere.example/real' }, 'VENVIEWER_', 55477), ['omnitwin_a_ci', 'venviewer_b_test']);
  assert.throws(() => databasesNamed({}, 'VENVIEWER_', 55477), /no variable/u);
});

test('an address that is not a disposable database at the lanes\' own port is refused, and never repeated', () => {
  for (const address of [at('venviewer_a_test', 5432), at('venviewer'), at('venviewer_a_test').replace('127.0.0.1', 'db.example.com'), `${at('venviewer_a_test')}?host=db.example.com`,
    at('venviewer_a_test').replace('postgres:postgres', 'owner:secret'), at('a_test; DROP DATABASE b_test'), ''])
    assert.throws(() => databasesNamed({ VENVIEWER_A_TEST_DATABASE_URL: address }, 'VENVIEWER_', 55477),
      (error) => error.message.includes('VENVIEWER_A_TEST_DATABASE_URL') && (address === '' || !error.message.includes(address)), address);
});

test('the reports of the lanes become one: every file, the counts added up, and a failure stays one', () => {
  const report = (name, success, failed) => ({ success, numTotalTests: 2, numFailedTests: failed, startTime: 5, testResults: [{ name, assertionResults: [] }] });
  assert.deepEqual(mergedReport([report('a', true, 0), report('b', true, 0)]), { success: true, numTotalTests: 4, numFailedTests: 0,
    testResults: [{ name: 'a', assertionResults: [] }, { name: 'b', assertionResults: [] }] });
  assert.equal(mergedReport([report('a', false, 1), report('b', true, 0)]).success, false);
  assert.throws(() => mergedReport([report('a', true, 0), report('a', true, 0)]), /two lanes ran a/u);
  assert.throws(() => mergedReport([{ success: true }]), /not a Vitest JSON report/u);
  assert.throws(() => mergedReport([]), /no report/u);
});

test('a command line that does not say everything, or says it wrongly, starts nothing', () => {
  const change = (name, value) => WORDS.map((word, index) => (WORDS[index - 1] === name ? value : word));
  assert.equal(readArguments([...WORDS, '--', 'pnpm']).lanes, 4);
  for (const [words, why] of [[WORDS, /after --/u], [[...WORDS, '--'], /after --/u], [[...WORDS, '--shard', '1', '--', 'pnpm'], /unknown option --shard/u],
    [[...WORDS, '--lanes', '2', '--', 'pnpm'], /--lanes needs one value/u], [[...WORDS, '--beside', '--', 'pnpm'], /--beside/u],
    [[...change('--lanes', '0'), '--', 'pnpm'], /--lanes/u], [[...change('--port', '80'), '--', 'pnpm'], /--port/u], [[...change('--minutes', '0'), '--', 'pnpm'], /--minutes/u],
    [[...change('--image', 'postgres:16'), '--', 'pnpm'], /digest/u], [[...WORDS, '--merge-reports', 'report.json', '--', 'pnpm'], /--merge-reports/u]])
    assert.throws(() => readArguments(words), why);
});

/** Runs lanes with stand-ins for Docker and for root: each lane's command is really started, on this machine's own network. */
async function ranLanes(t, words, { docker = () => '', inLane = (pid, command, options) => runInLane(pid, command, { ...options, enter: () => [] }) } = {}) {
  const logs = mkdtempSync(join(tmpdir(), 'lanes-')), printed = [], asked = [];
  t.after(() => { rmSync(logs, { recursive: true, force: true }); });
  t.mock.method(console, 'log', (line) => { printed.push(line); });
  let failure = null, code = null;
  const pids = new Map();
  try {
    code = await runLanes(readArguments([...WORDS.slice(0, -1), logs, ...words(logs)]), { VENVIEWER_A_TEST_DATABASE_URL: at('venviewer_a_test') }, { inLane, wait: async () => {},
      docker: async (...args) => {
        asked.push(args.join(' '));
        if (args.includes('{{.State.Pid}}')) { pids.set(args.at(-1), String(9_000 + pids.size)); return pids.get(args.at(-1)); }
        return docker(...args);
      } });
  } catch (error) { failure = error; } finally { t.mock.restoreAll(); }
  return { code, failure, asked, printed: printed.join('\n'), logs };
}
const lane = (program) => ['--', process.execPath, '-e', program, '{shard}', '{lane}'];
const [SHARD, LANE] = ['process.argv[1]', 'process.argv[2]'];

test('the step passes when every lane does, and shows what each of them said', async (t) => {
  const { code, printed, asked } = await ranLanes(t, () => lane(`console.log("this is", ${SHARD})`));
  assert.equal(code, 0);
  for (const shard of ['1/4', '2/4', '3/4', '4/4']) assert.ok(printed.includes(`this is ${shard}`), shard);
  assert.equal(asked.filter((line) => line.startsWith('run ') && line.includes('--network none')).length, 4, 'no lane can reach another');
  assert.equal(asked.filter((line) => line.startsWith('run ') && line.includes(' --init ')).length, 4, 'a first process in front of each PostgreSQL (T-989)');
  assert.equal(asked.filter((line) => line.startsWith('run ') && line.includes(' --sysctl net.ipv4.ip_local_reserved_ports=55477 ')).length, 4, 'nobody who connects is handed the port (T-1104)');
  assert.equal(asked.filter((line) => line.includes('CREATE DATABASE venviewer_a_test')).length, 4);
  assert.equal(asked.filter((line) => line.startsWith('rm --force --volumes lane-')).length, 4, 'nothing is left behind');
});

for (const [what, program, says] of [
  ['one lane fails', `if (${LANE} === "3") { console.log("the reason"); process.exitCode = 1; }`, /Shard 3\/4: FAILED \(exit 1\)[^]*Shard 3\/4, which failed:\nthe reason/u],
  ['a signal ends one lane', `if (${LANE} === "2") process.kill(process.pid, "SIGKILL")`, /Shard 2\/4: FAILED/u],
]) test(`the step fails when ${what}, after the others have ended`, async (t) => {
  const { code, printed, asked } = await ranLanes(t, () => lane(program));
  assert.equal(code, 1);
  assert.match(printed, says);
  assert.equal(printed.match(/Shard \d\/4: passed/gu)?.length, 3);
  assert.equal(asked.filter((line) => line.startsWith('rm --force --volumes lane-')).length, 4);
});

test('the step fails when a command given with --beside does, or cannot start at all', async (t) => {
  assert.equal((await ranLanes(t, () => ['--beside', 'node --no-such-option', ...lane('')])).code, 1);
  assert.equal((await ranLanes(t, () => ['--beside', 'no-such-program-here', ...lane('')])).code, 1);
});

test('the reports are joined into one, and a lane that wrote none fails the step though it ended well', async (t) => {
  const words = (program) => (logs) => ['--merge-reports', join(logs, 'report-{lane}.json'), ...lane(program(JSON.stringify(logs)))];
  const write = (logs) => `require("node:fs").writeFileSync(require("node:path").join(${logs}, "report-" + ${LANE} + ".json"), JSON.stringify({ success: true, numTotalTests: 2, testResults: [{ name: ${SHARD} }] }))`;
  const joined = await ranLanes(t, words(write));
  assert.equal(joined.code, 0, joined.printed);
  assert.deepEqual(JSON.parse(readFileSync(join(joined.logs, 'report.json'), 'utf8')), { success: true, numTotalTests: 8, testResults: [{ name: '1/4' }, { name: '2/4' }, { name: '3/4' }, { name: '4/4' }] });
  const short = await ranLanes(t, words((logs) => `if (${LANE} !== "4") ${write(logs)}`));
  assert.equal(short.code, 1);
  assert.match(short.printed, /::error::No report from .*report-4\.json/u);
  assert.equal(existsSync(join(short.logs, 'report.json')), false);
});

test('an image that does not come is asked for three times, and a lane whose PostgreSQL never starts stops the step', async (t) => {
  const pulls = (asked) => asked.filter((line) => line.startsWith('pull')).length;
  let refused = 0;
  const late = await ranLanes(t, () => lane(''), { docker: (name) => { if (name === 'pull' && refused < 2) { refused += 1; throw new Error('the mirror hung up'); } return ''; } });
  assert.deepEqual([late.code, pulls(late.asked)], [0, 3]);
  const never = await ranLanes(t, () => lane(''), { docker: (name) => { if (name === 'pull') throw new Error('the mirror hung up'); return ''; } });
  assert.match(String(never.failure), /the mirror hung up/u);
  assert.equal(pulls(never.asked), 3);
  const broken = await ranLanes(t, () => lane(''), { docker: (...args) => { if (args[0] === 'run' && args.includes('lane-2')) throw new Error('no room for another'); return ''; } });
  assert.match(String(broken.failure), /no room for another/u);
  assert.equal(broken.asked.filter((line) => line.startsWith('rm ')).length, 4, 'the lanes that did start are removed');
});

test('a lane whose PostgreSQL never answers is asked for a minute and a half, and then the step says how it stands and what it said', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  let asked = 0;
  const { failure, asked: questions } = await ranLanes(t, () => lane(''), { docker: (...args) => {
    if (!args.includes('lane-2')) return '';
    if (args[0] === 'exec') { asked += 1; t.mock.timers.tick(30_000); throw new Error('no response'); }
    if (args[0] === 'inspect') return '{"Status":"running"}';
    return args[0] === 'logs' ? 'could not bind IPv4 address "0.0.0.0": Address already in use' : '';
  } });
  assert.equal(asked, 4);
  assert.equal(failure.message, 'lane-2: PostgreSQL did not answer. {"Status":"running"}\ncould not bind IPv4 address "0.0.0.0": Address already in use');
  assert.equal(questions.filter((line) => line.startsWith('rm --force --volumes lane-')).length, 4);
});

test('of a log both streams are read, of any other answer the first alone', () => {
  const answer = { stdout: 'ready for start up.\n', stderr: 'could not bind IPv4 address\n' };
  assert.equal(answerOf('logs', answer), 'ready for start up.\ncould not bind IPv4 address');
  assert.equal(answerOf('inspect', answer), 'ready for start up.');
});

test('a lane has this environment, and the file it travelled in is gone', async (t) => {
  const logs = mkdtempSync(join(tmpdir(), 'lane-'));
  t.after(() => { rmSync(logs, { recursive: true, force: true }); });
  process.env.LANE_WORD = 'as it was';
  t.after(() => { delete process.env.LANE_WORD; });
  const log = join(logs, 'lane-1.log');
  assert.equal(await runInLane('41', [process.execPath, '-e', 'console.log(process.env.LANE_WORD);process.exitCode=5'], { log, minutes: 1, enter: () => [] }), 5);
  assert.equal(readFileSync(log, 'utf8'), 'as it was\n');
  assert.equal(existsSync(join(logs, 'environment-41.json')), false);
  assert.equal(await runInLane('42', ['anything'], { log, minutes: 1, enter: () => ['no-such-program-here'] }), 127, 'nothing to enter the network with');
});
