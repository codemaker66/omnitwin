import assert from 'node:assert/strict';
import test from 'node:test';
import { databasesNamed, lanesOf, mergedReport, readArguments, shardsOfJob } from './lanes.mjs';

const IMAGE = `mirror.gcr.io/library/postgres:16@sha256:${'a'.repeat(64)}`;
const WORDS = ['--lanes', '4', '--job', '1/1', '--image', IMAGE, '--databases-from', 'VENVIEWER_', '--port', '55477', '--logs', 'logs'];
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
    [[...change('--lanes', '0'), '--', 'pnpm'], /--lanes/u], [[...change('--port', '80'), '--', 'pnpm'], /--port/u],
    [[...change('--image', 'postgres:16'), '--', 'pnpm'], /digest/u], [[...WORDS, '--merge-reports', 'report.json', '--', 'pnpm'], /--merge-reports/u]])
    assert.throws(() => readArguments(words), why);
});
