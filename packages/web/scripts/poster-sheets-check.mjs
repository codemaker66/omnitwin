import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

// Release guard for the three poster review sheets: /posters-weddings/, /posters-corporate-tours/ and /posters/ (the
// combined sheet, whose cards point into the other two folders). Run by scripts/verify-poster-review.mjs; its faults are
// proved in scripts/poster-sheets-check.test.mjs.
//
// - Every card names a code, a thumbnail (`<img src="` first, so the cards stay greppable), every srcset candidate and
//   a full-size file, and every one of them exists. A candidate's width descriptor is the file's own width, and the
//   full-size files are the 2376 x 3364 the sheets' footer promises.
// - No two cards on a page share a code: people quote the codes when they answer.
// - A card with a view outside the Hall names both files (data-outside, data-outside-thumb), and is listed in its
//   page's outside-views.json, which says where the views come from ("source") and on what permission they are
//   published ("permission"), both non-empty, and may name their "stage". The listing carries nothing else, no local
//   path, and no poster without a view on the page.
// - No in-the-sign views folder (signs/) is published.
// - All three pages are there, and each loads the shared viewer (a module script) and the shared layout and viewer
//   stylesheets; /posters/ also loads its filter (sheet.js), whose pills and header links state counts that match the
//   cards. Commented-out markup counts for nothing.
// - Every file a card names is its own: the thumbnail is <code>.jpg, its variants <code>_<width>.jpg, the full file
//   <code>_full.jpg, and a view outside the Hall <code>_outside_full.jpg with <code>_outside.jpg (1200 x 1699) beside it.
// The cards are found by their class whatever the order of their attributes (the viewer finds them by class too), and an
// attribute may be quoted either way. A version query on an image ("FW01_full.jpg?v=2", so that a browser fetches a
// replaced image afresh) names the same file: the check strips it before looking. (Hardened after the pre-release review
// of 4 Dec 2026, which got broken pages past the first version.)
export const SHEET_PAGES = ['posters-weddings', 'posters-corporate-tours', 'posters'];
const FULL = [2376, 3364];
const THUMB = [1200, 1699];
// A start tag, with quoted attribute values that may hold ">".
const TAG = (name) => new RegExp(`<(${name})\\b((?:[^>"']|"[^"]*"|'[^']*')*)>`, 'gi');
const LISTING_KEYS = ['permission', 'posters', 'source', 'stage'];
const LOCAL_PATH = /[A-Za-z]:[\\/]|file:|\\\\|\/Users\/|\/home\//;

function fail(message) {
  throw new Error(`Poster review release check: ${message}`);
}

// The width and height in a JPEG's frame header, read from its first kilobytes.
export function jpegSize(path) {
  const fd = openSync(path, 'r');
  try {
    const head = Buffer.alloc(Math.min(statSync(path).size, 256 * 1024));
    readSync(fd, head, 0, head.length, 0);
    if (head[0] !== 0xff || head[1] !== 0xd8) return null;
    let i = 2;
    while (i + 9 < head.length) {
      if (head[i] !== 0xff) { i += 1; continue; }
      const marker = head[i + 1];
      if (marker === 0xff) { i += 1; continue; }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { i += 2; continue; }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: head.readUInt16BE(i + 7), height: head.readUInt16BE(i + 5) };
      }
      i += 2 + head.readUInt16BE(i + 2);
    }
    return null;
  } finally {
    closeSync(fd);
  }
}

function attribute(tag, name) {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, 'i').exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
}

const tokens = (value) => (value || '').split(/\s+/).filter(Boolean);
const stem = (path) => path.replace(/[?#].*$/, '').replace(/^.*\//, '').replace(/\.[^.]*$/, '');
const folder = (path) => path.replace(/[?#].*$/, '').replace(/[^/]*$/, '');

// The page as the browser builds it: what is inside an HTML comment is not there.
const uncommented = (html) => html.replace(/<!--[\s\S]*?-->/g, '');

// Whether the page has a <tag> whose `attr` is `url`, with every attribute in `need` (a token of it, for rel).
function loads(html, tag, attr, url, need = {}) {
  return [...html.matchAll(TAG(tag))].some(([whole]) => attribute(whole, attr) === url
    && Object.entries(need).every(([key, value]) => tokens(attribute(whole, key)).includes(value)));
}

// A card's image: relative to its page, or (on /posters/) absolute from the public root; never outside the public root.
function asset(publicRoot, pageRoot, page, code, path) {
  if (typeof path !== 'string' || !path) fail(`${page} ${code}: an image path is empty`);
  if (/^[a-z]+:|^\/\//i.test(path)) fail(`${page} ${code}: ${path} is not on this site`);
  const bare = path.replace(/[?#].*$/, '');
  const absolute = bare.startsWith('/') ? resolve(publicRoot, `.${bare}`) : resolve(pageRoot, bare);
  const boundary = relative(publicRoot, absolute);
  if (boundary.startsWith('..') || isAbsolute(boundary)) fail(`${page} ${code}: ${path} leaves the public folder`);
  if (!existsSync(absolute) || !statSync(absolute).isFile() || statSync(absolute).size === 0) fail(`${page} ${code}: missing or empty image ${path}`);
  return absolute;
}

function cardsOf(html, page) {
  const cards = [];
  for (const m of html.matchAll(TAG('[a-z][\\w-]*'))) {
    if (!tokens(attribute(m[0], 'class')).includes('poster-card')) continue;
    if (m[1].toLowerCase() !== 'article') fail(`${page}: a poster card must be an <article> (found <${m[1]}>)`);
    const from = m.index + m[0].length;
    const close = html.indexOf('</article>', from);
    const body = close < 0 ? '' : html.slice(from, close);
    if (close < 0 || /<article\b/i.test(body)) fail(`${page}: every poster card needs a closing tag`);
    const frame = [...body.matchAll(TAG('[a-z][\\w-]*'))].some(([tag]) => tokens(attribute(tag, 'class')).includes('poster-frame'));
    const img = /<img\s(?:[^>"']|"[^"]*"|'[^']*')*>/i.exec(body);
    cards.push({
      at: m.index,
      code: attribute(m[0], 'data-code'),
      full: attribute(m[0], 'data-full'),
      outside: attribute(m[0], 'data-outside'),
      outsideThumb: attribute(m[0], 'data-outside-thumb'),
      frame,
      img: img ? img[0] : '',
    });
  }
  if (!cards.length) fail(`${page}: the page has no poster cards`);
  return cards;
}

// /posters/: its filter script, its pills' counts and its links' counts are what the page holds.
function checkCombined(publicRoot, pageRoot, html, cards) {
  const script = resolve(pageRoot, 'sheet.js');
  const filter = [...html.matchAll(TAG('script'))].map(([tag]) => attribute(tag, 'src')).filter(Boolean).some((src) => {
    const bare = src.replace(/[?#].*$/, '');
    return (bare.startsWith('/') ? resolve(publicRoot, `.${bare}`) : resolve(pageRoot, bare)) === script;
  });
  if (!filter) fail('posters: the page must load its filter (sheet.js)');
  if (!existsSync(script) || statSync(script).size === 0) fail('posters: its filter, sheet.js, is missing');
  // Each card's collection is the section it stands in.
  const sections = [...html.matchAll(TAG('section'))].map((m) => ({ at: m.index, name: attribute(m[0], 'data-section') }));
  const count = new Map();
  for (const card of cards) {
    const section = sections.filter((s) => s.at < card.at).pop();
    if (!section || !section.name) fail(`posters ${card.code}: every card stands in a collection (data-section)`);
    count.set(section.name, (count.get(section.name) || 0) + 1);
  }
  const pills = [...html.matchAll(/<button\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/button>/gi)]
    .map(([, attrs, body]) => ({ filter: attribute(` ${attrs}`, 'data-filter'), body }))
    .filter((pill) => pill.filter);
  if (!pills.some((pill) => pill.filter === 'all')) fail('posters: the filter needs its "all" pill');
  for (const name of count.keys()) {
    if (!pills.some((pill) => pill.filter === name)) fail(`posters: the ${name} collection has no filter pill`);
  }
  for (const pill of pills) {
    const want = pill.filter === 'all' ? cards.length : count.get(pill.filter);
    if (want === undefined) fail(`posters: the ${pill.filter} pill has no collection`);
    const shown = /class="pill-count"[^>]*>\s*(\d+)\s*</.exec(pill.body);
    if (shown && Number(shown[1]) !== want) fail(`posters: the ${pill.filter} pill says ${shown[1]} posters; the page has ${want}`);
  }
  return [...html.matchAll(/<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>([^<]*)<\/a>/gi)]
    .map(([, attrs, text]) => ({ href: attribute(` ${attrs}`, 'href'), shown: /\((\d+)\)\s*$/.exec(text.trim()) }))
    .filter((link) => link.shown && /^\/posters-[a-z-]+\/$/.test(link.href || ''))
    .map((link) => ({ page: link.href.slice(1, -1), count: Number(link.shown[1]) }));
}

function checkListing(pageRoot, page, outsideCodes) {
  const listingPath = resolve(pageRoot, 'outside-views.json');
  if (!outsideCodes.length && !existsSync(listingPath)) return;
  if (!existsSync(listingPath)) fail(`${page}: cards with a view outside the Hall need outside-views.json`);
  const text = readFileSync(listingPath, 'utf8');
  let listing;
  try {
    listing = JSON.parse(text);
  } catch {
    fail(`${page}: outside-views.json is not valid JSON`);
  }
  if (listing === null || typeof listing !== 'object' || Array.isArray(listing)) fail(`${page}: outside-views.json must be an object`);
  const extra = Object.keys(listing).filter((key) => !LISTING_KEYS.includes(key));
  if (extra.length) fail(`${page}: outside-views.json holds only stage, source, permission and posters (not ${extra.join(', ')})`);
  for (const key of ['source', 'permission']) {
    if (typeof listing[key] !== 'string' || !listing[key].trim()) fail(`${page}: outside-views.json needs its ${key}`);
  }
  if ('stage' in listing && (typeof listing.stage !== 'string' || !listing.stage.trim())) fail(`${page}: outside-views.json's stage must be a name`);
  if (LOCAL_PATH.test(text)) fail(`${page}: outside-views.json must not carry a local path`);
  if (!Array.isArray(listing.posters)) fail(`${page}: outside-views.json must list its posters`);
  for (const code of outsideCodes) {
    if (!listing.posters.includes(code)) fail(`${page}: ${code} shows a view outside the Hall that outside-views.json does not list`);
  }
  for (const code of listing.posters) {
    if (!outsideCodes.includes(code)) fail(`${page}: outside-views.json lists ${code}, which has no view outside the Hall on the page`);
  }
}

export function checkReviewSheets(publicRoot) {
  const summaries = [];
  const counts = new Map();
  let promised = [];
  for (const page of SHEET_PAGES) {
    const pageRoot = resolve(publicRoot, page);
    if (!existsSync(pageRoot)) fail(`${page}: the page's folder is missing`);
    const index = resolve(pageRoot, 'index.html');
    if (!existsSync(index)) fail(`${page}: index.html is missing`);
    const html = uncommented(readFileSync(index, 'utf8'));
    if (!loads(html, 'script', 'src', '/posters/viewer.js', { type: 'module' })) fail(`${page}: the page must load the shared viewer (/posters/viewer.js, as a module)`);
    for (const sheet of ['layout.css', 'viewer.css']) {
      if (!loads(html, 'link', 'href', `/posters/${sheet}`, { rel: 'stylesheet' })) fail(`${page}: the page must load the shared /posters/${sheet}`);
    }
    const cards = cardsOf(html, page);
    const seen = new Set();
    for (const card of cards) {
      const code = card.code;
      if (!code) fail(`${page}: a poster card has no code`);
      if (seen.has(code)) fail(`${page}: poster codes must be unique (${code} is used twice)`);
      seen.add(code);
      if (!card.frame) fail(`${page} ${code}: the card needs its poster button (.poster-frame)`);
      if (!card.full) fail(`${page} ${code}: the card needs a full-size file (data-full)`);
      const src = /^<img\s+src="([^"]+)"/.exec(card.img);
      if (!src) fail(`${page} ${code}: the card's thumbnail needs <img src="…"> with src first`);
      asset(publicRoot, pageRoot, page, code, src[1]);
      if (stem(src[1]) !== code) fail(`${page} ${code}: the thumbnail ${src[1]} is another poster's (${code}.jpg)`);
      const fullPath = asset(publicRoot, pageRoot, page, code, card.full);
      if (stem(card.full) !== `${code}_full`) fail(`${page} ${code}: the full-size file ${card.full} is another poster's (${code}_full.jpg)`);
      const full = jpegSize(fullPath);
      if (!full || full.width !== FULL[0] || full.height !== FULL[1]) fail(`${page} ${code}: the full-size file must be ${FULL[0]} x ${FULL[1]}`);
      const srcset = attribute(card.img, 'srcset');
      if (srcset !== null) {
        if (!attribute(card.img, 'sizes')) fail(`${page} ${code}: a srcset needs its sizes`);
        const candidates = srcset.split(',').map((entry) => entry.trim()).filter(Boolean);
        if (!candidates.length) fail(`${page} ${code}: the srcset is empty`);
        for (const candidate of candidates) {
          const m = /^(\S+)\s+(\d+)w$/.exec(candidate);
          if (!m) fail(`${page} ${code}: srcset candidate "${candidate}" needs a width descriptor`);
          if (stem(m[1]) !== code && stem(m[1]) !== `${code}_${m[2]}`) fail(`${page} ${code}: srcset candidate ${m[1]} is another poster's`);
          const size = jpegSize(asset(publicRoot, pageRoot, page, code, m[1]));
          if (!size || size.width !== Number(m[2])) fail(`${page} ${code}: ${m[1]} is not ${m[2]} pixels wide`);
        }
      }
      if (Boolean(card.outside) !== Boolean(card.outsideThumb)) fail(`${page} ${code}: a view outside the Hall needs both data-outside and data-outside-thumb`);
      if (card.outside) {
        if (stem(card.outside) !== `${code}_outside_full`) fail(`${page} ${code}: data-outside ${card.outside} is another poster's (${code}_outside_full.jpg)`);
        if (stem(card.outsideThumb) !== `${code}_outside` || folder(card.outsideThumb) !== folder(card.outside)) {
          fail(`${page} ${code}: data-outside-thumb ${card.outsideThumb} is not ${code}_outside.jpg beside its full view`);
        }
        const view = jpegSize(asset(publicRoot, pageRoot, page, code, card.outside));
        if (!view || view.width !== FULL[0] || view.height !== FULL[1]) fail(`${page} ${code}: the full view outside the Hall must be ${FULL[0]} x ${FULL[1]}`);
        const thumb = jpegSize(asset(publicRoot, pageRoot, page, code, card.outsideThumb));
        if (!thumb || thumb.width !== THUMB[0] || thumb.height !== THUMB[1]) fail(`${page} ${code}: the view outside the Hall's thumbnail must be ${THUMB[0]} x ${THUMB[1]}`);
      }
    }
    if (page === 'posters') promised = checkCombined(publicRoot, pageRoot, html, cards);
    const outsideCodes = cards.filter((card) => card.outside).map((card) => card.code);
    checkListing(pageRoot, page, outsideCodes);
    if (existsSync(resolve(pageRoot, 'signs'))) fail(`${page}: in-the-sign views are not published`);
    counts.set(page, cards.length);
    summaries.push(`${page} (${cards.length}${outsideCodes.length ? `, ${outsideCodes.length} outside the Hall` : ''})`);
  }
  for (const { page, count } of promised) {
    if (counts.has(page) && counts.get(page) !== count) fail(`posters: its link to /${page}/ says ${count} posters; that page has ${counts.get(page)}`);
  }
  for (const shared of ['viewer.js', 'viewer.css', 'layout.css']) {
    const path = resolve(publicRoot, 'posters', shared);
    if (!existsSync(path) || statSync(path).size === 0) fail(`the shared /posters/${shared} is missing`);
  }
  return summaries;
}
