import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { foldersOf, lintTasks, partsOf } from './lint-in-parts.mjs';

const ROOT = resolve(import.meta.dirname, '../..');

test('every file is in exactly one part, neighbours together, and each part has about its share', () => {
  const files = Array.from({ length: 200 }, (_, index) => ({ path: `f${index}`, size: 10 }));
  const parts = partsOf(files, [0.26, 0.35, 0.39]);
  assert.deepEqual(parts.map((part) => part.length), [52, 70, 78]);
  assert.deepEqual(parts.flat(), files.map((file) => file.path), 'all of them, once, in their order');
  assert.deepEqual(partsOf([{ path: 'a', size: 1 }], [0.5, 0.5]), [['a']], 'fewer files than parts');
  assert.deepEqual(partsOf([{ path: 'a', size: 0 }, { path: 'b', size: 3 }], [0.1, 0.9]).flat(), ['a', 'b'], 'an empty file is linted too');
});

test('the folders come from the package\'s own lint script, and a script this cannot read is refused', () => {
  assert.deepEqual(foldersOf('eslint src/'), ['src']);
  assert.deepEqual(foldersOf('node --max-old-space-size=8192 ./node_modules/eslint/bin/eslint.js src/ e2e/'), ['src', 'e2e']);
  // A command in front of ESLint would run on your own computer and be left out here, as one behind it would.
  for (const script of ['node scripts/check.mjs && eslint src/', 'node scripts/check.mjs && node ./node_modules/eslint/bin/eslint.js src/ e2e/', 'eslint src/ && node scripts/check.mjs', 'eslint src/ --fix', 'eslint "src/**/*.ts"', 'biome check src', 'eslint', undefined]) assert.throws(() => foldersOf(script), /lint script/u, script);
});

test('a full lint covers every package that has a lint script, and every file of the web app that can be linted', () => {
  const tasks = lintTasks(ROOT);
  const withLint = ['packages', 'tools'].flatMap((folder) => readdirSync(join(ROOT, folder)).map((name) => `${folder}/${name}`))
    .filter((folder) => existsSync(join(ROOT, folder, 'package.json')) && JSON.parse(readFileSync(join(ROOT, folder, 'package.json'), 'utf8')).scripts?.lint !== undefined);
  assert.deepEqual(tasks.filter(({ command }) => command[0] === 'pnpm' && command[1] === 'run').map(({ name }) => name).sort(), withLint.filter((folder) => folder !== 'packages/web').sort());
  const web = tasks.filter(({ name }) => name.startsWith('packages/web, part ')).flatMap(({ command }) => command.slice(command.indexOf('--no-warn-ignored') + 1));
  assert.equal(new Set(web).size, web.length, 'no file twice');
  for (const file of ['src/main.tsx', 'e2e/editor.spec.ts']) assert.ok(web.includes(file), file);
  const onDisk = ['src', 'e2e'].flatMap((folder) => readdirSync(join(ROOT, 'packages/web', folder), { recursive: true, encoding: 'utf8' })).filter((file) => /\.tsx?$/u.test(file));
  assert.equal(web.filter((file) => /\.tsx?$/u.test(file)).length, onDisk.length);
});
