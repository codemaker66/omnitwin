import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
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

// What every sheet loads: the shared viewer (a module) and the shared layout and viewer stylesheets.
const HEAD = `<link rel="stylesheet" href="/posters/layout.css" />
<link rel="stylesheet" href="/posters/viewer.css" />
<script type="module" src="/posters/viewer.js"></script>`;

function images(dir, code) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${code}.jpg`), jpeg(1200, 1699));
  writeFileSync(join(dir, `${code}_480.jpg`), jpeg(480, 680));
  writeFileSync(join(dir, `${code}_800.jpg`), jpeg(800, 1133));
  writeFileSync(join(dir, `${code}_full.jpg`), jpeg(2376, 3364));
  writeFileSync(join(dir, `${code}_outside.jpg`), jpeg(1200, 1699));
  writeFileSync(join(dir, `${code}_outside_full.jpg`), jpeg(2376, 3364));
}

// The combined sheet: its filter script, its pills with their counts, its links to the two sheets with theirs.
function combined({ head = `${HEAD}\n<script src="./sheet.js" defer></script>`, weddings = 2, all = 1, pill = 1 } = {}) {
  return `<!doctype html>${head}
<a class="dl-sheet" href="/posters-weddings/">Weddings Sheet (${weddings})</a>
<a class="dl-sheet" href="/posters-corporate-tours/">Corporate &amp; Tours Sheet (1)</a>
<button type="button" class="filter-pill is-active" data-filter="all" aria-pressed="true">All <span class="pill-count">${all}</span></button>
<button type="button" class="filter-pill" data-filter="weddings" aria-pressed="false">Weddings <span class="pill-count">${pill}</span></button>
<section class="section" data-section="weddings">
${card('GW01', { base: '/posters-weddings/images' })}
</section>\n`;
}

function site({ codes = ['GW01', 'GW02'], outside = [], listing, html, both, extra } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'poster-sheets-'));
  const page = join(root, 'posters-weddings');
  mkdirSync(join(page, 'images'), { recursive: true });
  mkdirSync(join(root, 'posters'), { recursive: true });
  for (const name of ['viewer.js', 'viewer.css', 'layout.css', 'sheet.js']) writeFileSync(join(root, 'posters', name), '/* shared */\n');
  writeFileSync(join(root, 'posters', 'index.html'), both ?? combined({ weddings: codes.length }));
  for (const code of new Set(codes)) images(join(page, 'images'), code);
  const body = codes.map((code) => card(code, { outside: outside.includes(code) })).join('\n');
  writeFileSync(join(page, 'index.html'), html ?? `<!doctype html>${HEAD}\n${body}\n`);
  const corporate = join(root, 'posters-corporate-tours');
  images(join(corporate, 'images'), 'GC01');
  writeFileSync(join(corporate, 'index.html'), `<!doctype html>${HEAD}\n${card('GC01')}\n`);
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
  assert.deepEqual(check(site({ outside: ['GW02'] })), ['posters-weddings (2, 1 outside the Hall)', 'posters-corporate-tours (1)', 'posters (1)']);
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
  const offsite = `${HEAD}${card('GW01', { src: 'https://example.com/a.jpg' })}`;
  assert.throws(() => check(site({ codes: ['GW01'], html: offsite })), /is not on this site/);
  assert.throws(() => check(site({ html: card('GW01') })), /must load the shared viewer/);
  assert.throws(() => check(site({ extra: (root) => unlinkSync(join(root, 'posters', 'viewer.css')) })), /shared \/posters\/viewer\.css is missing/);
});

// The faults the pre-release review of 4 Dec 2026 got past the first version of this check (MINOR 4).
const page = (codes, headWith) => `<!doctype html>${headWith}\n${codes.map((code) => card(code)).join('\n')}\n`;
const without = (line) => HEAD.split('\n').filter((tag) => !tag.includes(line)).join('\n');

test('a page without the viewer script, or with it only in a comment or not as a module, is refused', () => {
  assert.throws(() => check(site({ html: page(['GW01', 'GW02'], without('viewer.js')) })), /posters-weddings: the page must load the shared viewer/);
  const commented = HEAD.replace('<script type="module" src="/posters/viewer.js"></script>', '<!-- <script type="module" src="/posters/viewer.js"></script> -->');
  assert.throws(() => check(site({ html: page(['GW01', 'GW02'], commented) })), /must load the shared viewer/);
  const classic = HEAD.replace('<script type="module" ', '<script ');
  assert.throws(() => check(site({ html: page(['GW01', 'GW02'], classic) })), /must load the shared viewer \(\/posters\/viewer\.js, as a module\)/);
  // attribute order and quoting do not matter to a sound page
  const reordered = HEAD.replace('<script type="module" src="/posters/viewer.js">', "<script src='/posters/viewer.js' type=module>");
  assert.equal(check(site({ html: page(['GW01', 'GW02'], reordered) }))[0], 'posters-weddings (2)');
});

test('a page without the layout or the viewer stylesheet is refused', () => {
  assert.throws(() => check(site({ html: page(['GW01', 'GW02'], without('layout.css')) })), /must load the shared \/posters\/layout\.css/);
  assert.throws(() => check(site({ html: page(['GW01', 'GW02'], without('viewer.css')) })), /must load the shared \/posters\/viewer\.css/);
  const notStyle = HEAD.replace('<link rel="stylesheet" href="/posters/viewer.css" />', '<link rel="preload" href="/posters/viewer.css" />');
  assert.throws(() => check(site({ html: page(['GW01', 'GW02'], notStyle) })), /must load the shared \/posters\/viewer\.css/);
});

test('/posters/ without its filter script, or with counts that are not its cards, is refused', () => {
  assert.throws(() => check(site({ both: combined({ head: HEAD }) })), /posters: the page must load its filter \(sheet\.js\)/);
  assert.throws(() => check(site({ extra: (root) => unlinkSync(join(root, 'posters', 'sheet.js')) })), /its filter, sheet\.js, is missing/);
  assert.throws(() => check(site({ both: combined({ pill: 3 }) })), /the weddings pill says 3 posters; the page has 1/);
  assert.throws(() => check(site({ both: combined({ all: 2 }) })), /the all pill says 2 posters; the page has 1/);
  assert.throws(() => check(site({ both: combined({ weddings: 5 }) })), /its link to \/posters-weddings\/ says 5 posters; that page has 2/);
});

test('a card is found and counted whatever the order of its attributes', () => {
  // A card whose class is not its first attribute was not counted, so its missing full-size file shipped.
  const hidden = card('GW02').replace('<article class="poster-card" data-code="GW02"', '<article data-x="1" class="poster-card" data-code="GW02"')
    .replace('./images/GW02_full.jpg?v=2', './images/GW01_full.jpg?v=2');
  assert.throws(() => check(site({ html: `<!doctype html>${HEAD}\n${card('GW01')}\n${hidden}\n` })), /GW02: the full-size file \.\/images\/GW01_full\.jpg\?v=2 is another poster's/);
  const gone = card('GW02').replace('<article class="poster-card" data-code="GW02"', '<article data-x="1" class="poster-card extra" data-code="GW02"');
  const missing = site({ html: `<!doctype html>${HEAD}\n${card('GW01')}\n${gone}\n`, extra: (_, p) => unlinkSync(join(p, 'images', 'GW02_full.jpg')) });
  assert.throws(() => check(missing), /GW02: missing or empty image \.\/images\/GW02_full\.jpg/);
  const counted = card('GW02').replace('<article class="poster-card" data-code="GW02"', "<article data-code='GW02' data-x=\"a > b\" class='poster-card'");
  assert.equal(check(site({ html: `<!doctype html>${HEAD}\n${card('GW01')}\n${counted}\n` }))[0], 'posters-weddings (2)');
  const notArticle = card('GW02').replace('<article class="poster-card"', '<div class="poster-card"').replace('</article>', '</div>');
  assert.throws(() => check(site({ html: `<!doctype html>${HEAD}\n${card('GW01')}\n${notArticle}\n` })), /a poster card must be an <article>/);
});

test("a view outside the Hall that names another poster's file is refused", () => {
  const swap = (from, to) => (_, p) => {
    const path = join(p, 'index.html');
    writeFileSync(path, readFileSync(path, 'utf8').replace(from, to));
  };
  const full = site({ outside: ['GW01', 'GW02'], extra: swap('data-outside="./images/GW01_outside_full.jpg"', 'data-outside="./images/GW02_outside_full.jpg"') });
  assert.throws(() => check(full), /GW01: data-outside \.\/images\/GW02_outside_full\.jpg is another poster's/);
  const thumb = site({ outside: ['GW01', 'GW02'], extra: swap('data-outside-thumb="./images/GW01_outside.jpg"', 'data-outside-thumb="./images/GW02_outside.jpg"') });
  assert.throws(() => check(thumb), /GW01: data-outside-thumb \.\/images\/GW02_outside\.jpg is not GW01_outside\.jpg/);
  const small = site({ outside: ['GW01'], extra: (_, p) => writeFileSync(join(p, 'images', 'GW01_outside.jpg'), jpeg(800, 1133)) });
  assert.throws(() => check(small), /thumbnail must be 1200 x 1699/);
});

test('a missing page folder is refused, for each of the three', () => {
  for (const name of ['posters-weddings', 'posters-corporate-tours', 'posters']) {
    const root = site({ extra: (r) => rmSync(join(r, name), { recursive: true, force: true }) });
    assert.throws(() => check(root), new RegExp(`${name}: the page's folder is missing`));
  }
});

test('the frame header is read from a real progressive JPEG', () => {
  const publicRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../public');
  assert.deepEqual(jpegSize(join(publicRoot, 'posters-weddings', 'images', 'FW01_480.jpg')), { width: 480, height: 680 });
});
