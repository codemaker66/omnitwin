import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Every PostgreSQL a workflow starts beside its tests has a small first process in front of it (--init). Without it
// PostgreSQL is its container's first process and is handed every process whose parent has gone, a health probe's
// among them. One that ends with a code other than 0 or 1 is taken for a crash of PostgreSQL's own: it ends every
// session and recovers, in the middle of the tests. ci.yml's own are started by lanes.mjs, whose test asks it of them.

const WORKFLOWS = join(dirname(fileURLToPath(import.meta.url)), '..', 'workflows');

/** Each PostgreSQL service of a workflow, by the line of its image, and whether its options hold --init. */
function databaseServices(text) {
  const lines = text.split(/\r?\n/u).map((line) => (/^\s*#/u.test(line) ? '' : line));
  const indent = (line) => line.length - line.trimStart().length;
  return lines.flatMap((line, at) => {
    if (!/^\s*image\s*:\s*['"]?\S*postg/iu.test(line)) return [];
    // The service is the run of lines around its image that stand at least as far in.
    const depth = indent(line);
    const outside = (other) => other.trim() !== '' && indent(other) < depth;
    let from = at;
    while (from > 0 && !outside(lines[from - 1])) from -= 1;
    let to = at;
    while (to + 1 < lines.length && !outside(lines[to + 1])) to += 1;
    const own = lines.slice(from, to + 1);
    const options = own.findIndex((other) => indent(other) === depth && /^options\s*:/u.test(other.trim()));
    if (options === -1) return [{ line: at + 1, init: false }];
    const after = own.slice(options + 1);
    const end = after.findIndex((other) => other.trim() !== '' && indent(other) <= depth);
    const words = [own[options].replace(/^\s*options\s*:/u, ''), ...(end === -1 ? after : after.slice(0, end))].join(' ');
    return [{ line: at + 1, init: /(?:^|[\s'"])--init(?:[\s'"]|$)/u.test(words) }];
  });
}

const files = readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/u.test(name));
const found = files.map((name) => ({ name, services: databaseServices(readFileSync(join(WORKFLOWS, name), 'utf8')) })).filter((one) => one.services.length > 0);

test('the workflows that start a PostgreSQL are among those checked', () => {
  const names = found.map((one) => one.name);
  assert.ok(names.includes('journeys.yml'), 'journeys.yml starts a PostgreSQL and is not checked');
  assert.match(readFileSync(join(WORKFLOWS, 'ci.yml'), 'utf8'), /^\s*node \.github\/scripts\/lanes\.mjs /mu, 'ci.yml starts its PostgreSQL in another way, which is not checked');
});

for (const { name, services } of found) {
  test(`${name}: every PostgreSQL it starts has a first process of its own in front of it`, () => {
    assert.deepEqual(services.filter((one) => !one.init).map((one) => `${name}:${one.line} has no --init`), []);
  });
}

test('tells a service with --init from one without it, wherever its options stand', () => {
  const service = (options, image = 'mirror.gcr.io/library/postgres:16') => `jobs:\n  one:\n    services:\n      db:\n        image: ${image}\n        env:\n          POSTGRES_DB: a\n${options}    steps:\n      - run: echo --init\n`;
  const init = (text) => databaseServices(text).map((one) => one.init);
  assert.deepEqual(init(service('        options: >-\n          --init\n          --health-cmd "pg_isready"\n')), [true]);
  assert.deepEqual(init(service('        options: --health-retries 20 --init\n')), [true]);
  assert.deepEqual(init(service('        options: "--init"\n')), [true]);
  assert.deepEqual(init(`jobs:\n  one:\n    services:\n      db:\n        options: --init\n        image: postgres:16\n`), [true]);
  assert.deepEqual(init(service('')), [false]);
  assert.deepEqual(init(service('        options: >-\n          --health-cmd "pg_isready"\n')), [false]);
  assert.deepEqual(init(service('        # --init\n        options: >-\n          --health-cmd "x --initial"\n')), [false]);
  assert.deepEqual(init(service('', 'postgis/postgis:16')), [false]);
  assert.deepEqual(init(service('', 'redis:7')), []);
});
