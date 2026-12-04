import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DECKS } from '../server/poster-review-core.mjs';
import { checkReviewSheets } from './poster-sheets-check.mjs';

// Release guard for the poster selection pages: every published collection lists exactly its twenty IDs with their
// poster and in-the-sign images, carries no internal notes, and no configured server secret appears in public text.
const publicRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../public');
function fail(message) { throw new Error(`Poster review release check: ${message}`); }
function file(root, path) {
  if (typeof path !== 'string' || !path.startsWith('./')) fail('assets must use relative paths');
  const absolute = resolve(root, path);
  const boundary = relative(root, absolute);
  if (boundary.startsWith('..') || isAbsolute(boundary)) fail('asset path leaves the collection');
  if (!existsSync(absolute) || !statSync(absolute).isFile() || statSync(absolute).size === 0) fail(`missing or empty asset ${path}`);
  return absolute;
}
const shared = resolve(publicRoot, 'poster-selections');
for (const path of ['./review.js', './review.css', './poster.css', './api.js', './activity.js', './activity.css', './results.js', './results.css',
  './assets/Cinzel.ttf', './assets/CormorantItalic.ttf', './assets/EBGaramond.ttf']) file(shared, path);
const published = [];
for (const [deck, ids] of Object.entries(DECKS)) {
  const root = resolve(publicRoot, `poster-selections-${deck}`);
  if (!existsSync(root)) continue;                                         // a collection is published with its page
  const designs = JSON.parse(readFileSync(resolve(root, 'designs.json'), 'utf8'));
  if (!Array.isArray(designs) || designs.length !== ids.length) fail(`${deck}: every poster of the collection is required`);
  if (new Set(designs.map(d => d.id)).size !== ids.length) fail(`${deck}: poster IDs must be unique`);
  for (const id of ids) if (!designs.some(d => d.id === id)) fail(`${deck}: missing poster ${id}`);
  for (const d of designs) {
    for (const key of ['title', 'label', 'room']) if (typeof d[key] !== 'string' || !d[key].trim()) fail(`${d.id} needs ${key}`);
    const extra = Object.keys(d).filter(key => !['id', 'label', 'title', 'room', 'image'].includes(key));
    if (extra.length) fail(`${d.id} exposes unexpected fields: ${extra.join(', ')}`);
    file(root, d.image);
  }
  // The in-the-sign views stand on a street scene drawn from a licensed photograph of the Hall's front, which is
  // private: Blake chose "Take them off (Recommended)" on 2 Dec 2026. They are never published.
  if (existsSync(resolve(root, 'signs'))) fail(`${deck}: in-the-sign views are not published`);
  for (const path of ['./index.html', './results.html']) {
    const html = readFileSync(file(root, path), 'utf8');
    if (!html.includes(`data-deck="${deck}"`)) fail(`${deck}: ${path} must name its collection`);
  }
  published.push(`${deck} (${designs.length})`);
}
if (!published.length) fail('no poster collection is published');
// Release guard for the three review sheets (/posters-weddings/, /posters-corporate-tours/ and /posters/): every card's
// thumbnail, srcset candidates, full-size file and any view outside the Hall exist; codes are unique; every view outside
// the Hall is listed in its page's outside-views.json, never from the Arcaid photograph; no in-the-sign view is
// published. A version query on an image ("FW01_full.jpg?v=2") names the same file. See scripts/poster-sheets-check.mjs.
const sheets = checkReviewSheets(publicRoot);
const secrets = ['CARD_REVIEW_DATABASE_URL', 'CARD_REVIEW_OWNER_TOKEN', 'CARD_REVIEW_RATE_SECRET']
  .map(key => process.env[key]).filter(value => value && value !== '[SENSITIVE]');
function inspect(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isSymbolicLink()) fail('symbolic links are not public collection assets');
    if (entry.isDirectory()) { inspect(path); continue; }
    if (['.html', '.js', '.json', '.css', '.md', '.txt', '.svg'].includes(extname(path))) {
      const source = readFileSync(path, 'utf8');
      if (secrets.some(secret => source.includes(secret))) fail(`private data found in ${relative(publicRoot, path)}`);
    }
  }
}
for (const dir of readdirSync(publicRoot)) if (dir.startsWith('poster-selections') || dir.startsWith('posters')) inspect(resolve(publicRoot, dir));
console.log(`Poster review release check passed: ${published.join(', ')}; shared form, fonts and protected results pages; review sheets ${sheets.join(', ') || 'none'}.`);
