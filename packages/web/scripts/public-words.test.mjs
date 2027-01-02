import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspectPublicText, privateIn } from './public-words.mjs';

const NOTHING_KNOWN = {};

test('a secret is found by its shape where the machine does not know it, and is never repeated', () => {
  for (const [text, found] of [
    ['const db = "postgres://reviews:made-up-word@db.example.test/reviews"', 'the address of a database with its password'],
    ['postgresql://reviews:made-up-word@db.example.test:5432/reviews', 'the address of a database with its password'],
    ["headers: { Authorization: 'Bearer made.up-token_0123456789' }", 'a token for signing in'],
    ['CARD_REVIEW_OWNER_TOKEN=made-up', 'a setting of the review server'],
    ['{"CARD_REVIEW_RATE_SECRET": "made-up"}', 'a setting of the review server'],
  ]) {
    assert.equal(privateIn(text, NOTHING_KNOWN), found, text);
  }
});

test('what a page says about its server without a secret is left alone', () => {
  for (const text of [
    'headers: { Authorization: `Bearer ${token}` }',
    'The answers are kept in a postgres database: ask the office.',
    'postgres://db.example.test/reviews',
    'Set CARD_REVIEW_OWNER_TOKEN before the page is opened.',
    'Bearer of the cup',
  ]) {
    assert.equal(privateIn(text, NOTHING_KNOWN), null, text);
  }
});

test('a secret that the machine knows is found in any shape, and a hidden one is not looked for', () => {
  assert.equal(privateIn('so it says kingfisher here', { CARD_REVIEW_OWNER_TOKEN: 'kingfisher' }), 'a secret of this machine');
  assert.equal(privateIn('so it says [SENSITIVE] here', { CARD_REVIEW_OWNER_TOKEN: '[SENSITIVE]' }), null);
});

for (const script of ['verify-card-review.mjs', 'verify-poster-review.mjs']) {
  test(`${script} stops where a published page holds a secret`, () => {
    // Words that stand in every page, as the secret of this machine.
    const run = spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url))], {
      encoding: 'utf8', env: { ...process.env, CARD_REVIEW_OWNER_TOKEN: '<html' },
    });
    assert.equal(run.status, 1, run.stdout);
    assert.match(run.stderr, /review release check: private data found in .+\.html: a secret of this machine/u);
  });
}

test('every public text under a folder is read, and only its name and what was found are said', () => {
  const folder = mkdtempSync(join(tmpdir(), 'public-words-'));
  const fail = (message) => { throw new Error(message); };
  try {
    mkdirSync(join(folder, 'deep', 'er'), { recursive: true });
    writeFileSync(join(folder, 'index.html'), '<p>Nothing here</p>');
    writeFileSync(join(folder, 'picture.jpg'), 'Bearer 0123456789abcdef01');
    inspectPublicText(folder, folder, fail);
    writeFileSync(join(folder, 'deep', 'er', 'review.js'), "const key = 'Bearer 0123456789abcdef01';");
    assert.throws(() => inspectPublicText(folder, folder, fail), (error) => {
      assert.match(error.message, /^private data found in deep[\\/]er[\\/]review\.js: a token for signing in$/u);
      return true;
    });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
