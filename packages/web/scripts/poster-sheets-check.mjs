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
// - No in-the-sign views folder (signs/) is published, and every sheet loads the shared viewer.
// A version query on an image ("FW01_full.jpg?v=2", so that a browser fetches a replaced image afresh) names the same
// file: the check strips it before looking.
export const SHEET_PAGES = ['posters-weddings', 'posters-corporate-tours', 'posters'];
const FULL = [2376, 3364];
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
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? m[1] : null;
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
  const starts = html.split('<article class="poster-card"').length - 1;
  const cards = [...html.matchAll(/<article class="poster-card"([^>]*)>([\s\S]*?)<\/article>/g)].map(([, open, body]) => {
    const img = /<img\s[^>]*>/.exec(body);
    return {
      code: attribute(open, 'data-code'),
      full: attribute(open, 'data-full'),
      outside: attribute(open, 'data-outside'),
      outsideThumb: attribute(open, 'data-outside-thumb'),
      img: img ? img[0] : '',
    };
  });
  if (!cards.length || cards.length !== starts) fail(`${page}: every poster card needs a closing tag`);
  return cards;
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
  for (const page of SHEET_PAGES) {
    const pageRoot = resolve(publicRoot, page);
    if (!existsSync(pageRoot)) continue;
    const index = resolve(pageRoot, 'index.html');
    if (!existsSync(index)) fail(`${page}: index.html is missing`);
    const html = readFileSync(index, 'utf8');
    if (!html.includes('src="/posters/viewer.js"')) fail(`${page}: the page must load the shared viewer (/posters/viewer.js)`);
    const cards = cardsOf(html, page);
    const seen = new Set();
    for (const card of cards) {
      const code = card.code;
      if (!code) fail(`${page}: a poster card has no code`);
      if (seen.has(code)) fail(`${page}: poster codes must be unique (${code} is used twice)`);
      seen.add(code);
      if (!card.full) fail(`${page} ${code}: the card needs a full-size file (data-full)`);
      const src = /^<img\s+src="([^"]+)"/.exec(card.img);
      if (!src) fail(`${page} ${code}: the card's thumbnail needs <img src="…"> with src first`);
      asset(publicRoot, pageRoot, page, code, src[1]);
      const full = jpegSize(asset(publicRoot, pageRoot, page, code, card.full));
      if (!full || full.width !== FULL[0] || full.height !== FULL[1]) fail(`${page} ${code}: the full-size file must be ${FULL[0]} x ${FULL[1]}`);
      const srcset = attribute(card.img, 'srcset');
      if (srcset !== null) {
        if (!attribute(card.img, 'sizes')) fail(`${page} ${code}: a srcset needs its sizes`);
        const candidates = srcset.split(',').map((entry) => entry.trim()).filter(Boolean);
        if (!candidates.length) fail(`${page} ${code}: the srcset is empty`);
        for (const candidate of candidates) {
          const m = /^(\S+)\s+(\d+)w$/.exec(candidate);
          if (!m) fail(`${page} ${code}: srcset candidate "${candidate}" needs a width descriptor`);
          const size = jpegSize(asset(publicRoot, pageRoot, page, code, m[1]));
          if (!size || size.width !== Number(m[2])) fail(`${page} ${code}: ${m[1]} is not ${m[2]} pixels wide`);
        }
      }
      if (Boolean(card.outside) !== Boolean(card.outsideThumb)) fail(`${page} ${code}: a view outside the Hall needs both data-outside and data-outside-thumb`);
      if (card.outside) {
        const view = jpegSize(asset(publicRoot, pageRoot, page, code, card.outside));
        if (!view || view.width !== FULL[0] || view.height !== FULL[1]) fail(`${page} ${code}: the full view outside the Hall must be ${FULL[0]} x ${FULL[1]}`);
        asset(publicRoot, pageRoot, page, code, card.outsideThumb);
      }
    }
    const outsideCodes = cards.filter((card) => card.outside).map((card) => card.code);
    checkListing(pageRoot, page, outsideCodes);
    if (existsSync(resolve(pageRoot, 'signs'))) fail(`${page}: in-the-sign views are not published`);
    summaries.push(`${page} (${cards.length}${outsideCodes.length ? `, ${outsideCodes.length} outside the Hall` : ''})`);
  }
  if (summaries.length) {
    for (const shared of ['viewer.js', 'viewer.css', 'layout.css']) {
      const path = resolve(publicRoot, 'posters', shared);
      if (!existsSync(path) || statSync(path).size === 0) fail(`the shared /posters/${shared} is missing`);
    }
  }
  return summaries;
}
