import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkReviewSheets, jpegSize } from './poster-sheets-check.mjs';

// The review sheets' release guard catches what it says it catches. Each case builds a small public folder: JPEG
// headers stand in for the images (the guard reads only their frame header).
function jpeg(width, height) {
  const sof = Buffer.from([0xff, 0xc2, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03,
    0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]), sof, Buffer.from([0xff, 0xd9])]);
}

// `base` is "./images" on a sheet's own page, "/posters-weddings/images" on the combined page.
function card(code, { outside = false, src, base = './images' } = {}) {
  const thumb = src ?? `${base}/${code}.jpg?v=2`;
  const views = outside ? ` data-outside="${base}/${code}_outside_full.jpg" data-outside-thumb="${base}/${code}_outside.jpg"` : '';
  return `<article class="poster-card" data-code="${code}" data-title="T" data-origin="O" data-full="${base}/${code}_full.jpg?v=2"${views}>
  <button type="button" class="poster-frame" aria-label="View ${code} full size">
    <img src="${thumb}" srcset="${base}/${code}_480.jpg 480w, ${base}/${code}_800.jpg 800w, ${thumb} 1200w" sizes="100vw" alt="${code}" width="1200" height="1699" loading="lazy" decoding="async" />
  </button>
</article>`;
}

function site({ codes = ['GW01', 'GW02'], outside = [], listing, html, extra } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'poster-sheets-'));
  const page = join(root, 'posters-weddings');
  mkdirSync(join(page, 'images'), { recursive: true });
  mkdirSync(join(root, 'posters'), { recursive: true });
  for (const name of ['viewer.js', 'viewer.css', 'layout.css']) writeFileSync(join(root, 'posters', name), '/* shared */\n');
  writeFileSync(join(root, 'posters', 'index.html'),
    `<!doctype html><script type="module" src="/posters/viewer.js"></script>\n${card('GW01', { base: '/posters-weddings/images' })}\n`);
  for (const code of new Set(codes)) {
    writeFileSync(join(page, 'images', `${code}.jpg`), jpeg(1200, 1699));
    writeFileSync(join(page, 'images', `${code}_480.jpg`), jpeg(480, 680));
    writeFileSync(join(page, 'images', `${code}_800.jpg`), jpeg(800, 1133));
    writeFileSync(join(page, 'images', `${code}_full.jpg`), jpeg(2376, 3364));
    writeFileSync(join(page, 'images', `${code}_outside.jpg`), jpeg(1200, 1699));
    writeFileSync(join(page, 'images', `${code}_outside_full.jpg`), jpeg(2376, 3364));
  }
  const body = codes.map((code) => card(code, { outside: outside.includes(code) })).join('\n');
  writeFileSync(join(page, 'index.html'), html ?? `<!doctype html><script type="module" src="/posters/viewer.js"></script>\n${body}\n`);
  const record = listing ?? (outside.length
    ? { stage: 'SH3', source: "Arcaid's 2009 photograph of the Hall's front", permission: 'Published with the photographer’s permission', posters: outside }
    : null);
  if (record) writeFileSync(join(page, 'outside-views.json'), JSON.stringify(record));
  if (extra) extra(root, page);
  return root;
}

function check(root) {
  try {
    return checkReviewSheets(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('a sound sheet passes, with version queries and views outside the Hall', () => {
  assert.deepEqual(check(site({ outside: ['GW02'] })), ['posters-weddings (2, 1 outside the Hall)', 'posters (1)']);
});

test('the published sheets pass', () => {
  const publicRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../public');
  const summaries = checkReviewSheets(publicRoot);
  assert.ok(summaries.some((line) => line.startsWith('posters-weddings')));
  assert.ok(summaries.some((line) => line.startsWith('posters (')));
});

test('a missing srcset candidate is caught', () => {
  const root = site({ extra: (_, page) => unlinkSync(join(page, 'images', 'GW01_800.jpg')) });
  assert.throws(() => check(root), /GW01: missing or empty image \.\/images\/GW01_800\.jpg/);
});

test('a missing full-size file and a missing view outside the Hall are caught', () => {
  const full = site({ extra: (_, page) => unlinkSync(join(page, 'images', 'GW02_full.jpg')) });
  assert.throws(() => check(full), /GW02: missing or empty image \.\/images\/GW02_full\.jpg/);
  const view = site({ outside: ['GW01'], extra: (_, page) => unlinkSync(join(page, 'images', 'GW01_outside.jpg')) });
  assert.throws(() => check(view), /GW01: missing or empty image \.\/images\/GW01_outside\.jpg/);
});

test('a repeated code is caught', () => {
  assert.throws(() => check(site({ codes: ['GW01', 'GW02', 'GW01'] })), /poster codes must be unique \(GW01/);
});

const listed = (extra) => ({ source: 'Arcaid, 2009', permission: 'With permission', posters: ['GW01'], ...extra });

test('a view outside the Hall that the listing does not name is caught', () => {
  const root = site({ outside: ['GW01', 'GW02'], listing: listed({}) });
  assert.throws(() => check(root), /GW02 shows a view outside the Hall that outside-views\.json does not list/);
  const unlisted = site({ outside: ['GW01'], extra: (_, page) => unlinkSync(join(page, 'outside-views.json')) });
  assert.throws(() => check(unlisted), /need outside-views\.json/);
  assert.throws(() => check(site({ listing: listed({}) })), /lists GW01, which has no view outside the Hall/);
});

test('a listing without its source or permission, with a local path or a stray field is refused', () => {
  assert.equal(check(site({ outside: ['GW01'], listing: listed({}) }))[0], 'posters-weddings (2, 1 outside the Hall)');
  assert.throws(() => check(site({ outside: ['GW01'], listing: listed({ source: ' ' }) })), /needs its source/);
  assert.throws(() => check(site({ outside: ['GW01'], listing: listed({ permission: undefined }) })), /needs its permission/);
  assert.throws(() => check(site({ outside: ['GW01'], listing: listed({ source: 'D:/th assets/gh_facade.JPG' }) })), /local path/);
  assert.throws(() => check(site({ outside: ['GW01'], listing: listed({ made: 'today' }) })), /only stage, source, permission and posters \(not made\)/);
});

test('a variant whose width is not its descriptor is caught', () => {
  const root = site({ extra: (_, page) => writeFileSync(join(page, 'images', 'GW01_480.jpg'), jpeg(500, 708)) });
  assert.throws(() => check(root), /GW01_480\.jpg is not 480 pixels wide/);
});

test('a full-size file smaller than the footer promises is caught', () => {
  const root = site({ extra: (_, page) => writeFileSync(join(page, 'images', 'GW01_full.jpg'), jpeg(1200, 1699)) });
  assert.throws(() => check(root), /full-size file must be 2376 x 3364/);
});

test('an in-the-sign views folder, an off-site image and a page without the viewer are refused', () => {
  assert.throws(() => check(site({ extra: (_, page) => mkdirSync(join(page, 'signs')) })), /in-the-sign views are not published/);
  const offsite = `<script type="module" src="/posters/viewer.js"></script>${card('GW01', { src: 'https://example.com/a.jpg' })}`;
  assert.throws(() => check(site({ html: offsite })), /is not on this site/);
  assert.throws(() => check(site({ html: card('GW01') })), /must load the shared viewer/);
  assert.throws(() => check(site({ extra: (root) => unlinkSync(join(root, 'posters', 'viewer.css')) })), /shared \/posters\/viewer\.css is missing/);
});

test('the frame header is read from a real progressive JPEG', () => {
  const publicRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../public');
  assert.deepEqual(jpegSize(join(publicRoot, 'posters-weddings', 'images', 'FW01_480.jpg')), { width: 480, height: 680 });
});
