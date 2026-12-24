import assert from 'node:assert/strict';
import { test } from 'node:test';
import { slowFiles } from './api-shard-times.mjs';

const file = (name, seconds, root = '/home/runner/work/app/app') => ({ name: `${root}/packages/api/${name}`, startTime: 1000, endTime: 1000 + seconds * 1000 });

test('the files that take more than a moment are written down, slowest first', () => {
  assert.deepEqual(slowFiles([
    { testResults: [file('src/__tests__/quick.test.ts', 1.2), file('src/__tests__/slow.test.ts', 40.4)] },
    { testResults: [file('src/routes/middling.test.ts', 9.6)] },
  ]), { 'src/__tests__/slow.test.ts': 40, 'src/routes/middling.test.ts': 10 });
  assert.deepEqual(Object.keys(slowFiles([{ testResults: [file('src/b.test.ts', 5), file('src/a.test.ts', 5)] }])), ['src/a.test.ts', 'src/b.test.ts'],
    'files that take as long as each other stand in the order of their names');
});

test('a file that several reports hold counts at its mean, whichever system wrote the report', () => {
  const windows = { name: 'D:\\work\\packages\\api\\src\\__tests__\\one.test.ts', startTime: 0, endTime: 20_000 };
  assert.deepEqual(slowFiles([{ testResults: [file('src/__tests__/one.test.ts', 10)] }, { testResults: [windows] }]), { 'src/__tests__/one.test.ts': 15 });
});

test('a report that cannot be right is refused, not written down', () => {
  assert.throws(() => slowFiles([]), /hold no test file/u);
  assert.throws(() => slowFiles([{ suites: [] }]), /not a Vitest JSON report/u);
  assert.throws(() => slowFiles([{ testResults: [{ name: '/x/packages/web/src/a.test.ts', startTime: 0, endTime: 1 }] }]), /no time for/u);
  assert.throws(() => slowFiles([{ testResults: [{ ...file('src/a.test.ts', 1), endTime: undefined }] }]), /no time for/u);
  assert.throws(() => slowFiles([{ testResults: [file('src/a.test.ts', -1)] }]), /no time for/u);
});
