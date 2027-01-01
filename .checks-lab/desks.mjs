// node .checks-lab/desks.mjs <list of scenes>   opens each desk on the site before and after, with the same answers and at the same hour, and says what is different:
// the page's own text and structure, the picture to the pixel, and, for each style rule that is not the same in both sites, whether it meets anything on the page and
// whether that looks any different with the mouse on it, with the keyboard on it, pressed, in less motion and on paper. Every button of a desk is pressed once, each
// time on the page opened anew. Nothing is asked of any machine but this one.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import { constants, inflateSync } from 'node:zlib';
import { scenes } from './scenes.mjs';

const root = process.cwd();
const { chromium } = createRequire(join(root, 'packages/web/package.json'))('@playwright/test');
const WEB = 'http://127.0.0.1:5183', API = 'http://127.0.0.1:3183';
// DESKS_BEFORE and DESKS_AFTER can name one and the same site: then the look holds a version against itself and shows what differs by itself.
const SITES = { before: process.env.DESKS_BEFORE ?? '/tmp/site-before', after: process.env.DESKS_AFTER ?? '/tmp/site-after' }, SIDES = ['before', 'after'];
const ITSELF = SITES.before === SITES.after;
const OUT = join(process.env.LAB_OUT ?? '/tmp', 'desks', process.env.DESKS_NAME ?? (process.argv[2] ?? 'all').replace(/[^a-z0-9]+/giu, '-')); mkdirSync(OUT, { recursive: true });
const manifest = await (await fetch('http://127.0.0.1:3184/journeys/manifest')).json();
const filled = JSON.parse(readFileSync('/tmp/look-filled.json', 'utf8'));
const LIMIT = Date.now() + Number(process.env.DESKS_SECONDS ?? 1800) * 1000;
const say = (line) => { console.log(line); };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.ts': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };
const short = (text) => createHash('sha1').update(text).digest('hex').slice(0, 12);

const browser = await chromium.launch();

// ---- the style rules that are not the same in both sites
const own = (side) => readdirSync(join(SITES[side], 'assets')).filter((name) => name.endsWith('.css')).sort().map((name) => ({ name: name.replace(/-[\w-]{8}\.css$/u, ''), text: readFileSync(join(SITES[side], 'assets', name), 'utf8') }));
const bench = await (await browser.newContext()).newPage();
const ruleDiff = (one, two) => bench.evaluate(([before, after]) => {
  const list = (sheets) => {
    const out = [];
    const walk = (from, where, sheet) => {
      for (const rule of from) {
        if (rule instanceof CSSStyleRule) {
          out.push({ sheet, where: where.join(' | '), selector: rule.selectorText, css: rule.style.cssText });
          if (rule.cssRules?.length > 0) walk(rule.cssRules, [...where, rule.selectorText], sheet);
        } else if (rule.cssRules !== undefined && !(rule instanceof CSSKeyframesRule)) walk(rule.cssRules, [...where, rule.cssText.slice(0, rule.cssText.indexOf('{')).trim()], sheet);
        else out.push({ sheet, where: where.join(' | '), selector: null, css: rule.cssText });
      }
    };
    for (const { name, text } of sheets) { const sheet = new CSSStyleSheet(); sheet.replaceSync(text); walk(sheet.cssRules, [], name); }
    return out;
  };
  const key = (rule) => JSON.stringify([rule.sheet, rule.where, rule.selector, rule.css]);
  const a = list(before), b = list(after);
  const count = (all) => { const m = new Map(); for (const rule of all) m.set(key(rule), (m.get(key(rule)) ?? 0) + 1); return m; };
  const ca = count(a), cb = count(b);
  const only = (all, other) => { const left = new Map(other); return all.filter((rule) => { const k = key(rule), n = left.get(k) ?? 0; if (n > 0) { left.set(k, n - 1); return false; } return true; }); };
  const gone = only(a, cb), came = only(b, ca);
  const keep = (all, other) => { const left = new Map(other); return all.map(key).filter((k) => { const n = left.get(k) ?? 0; if (n > 0) { left.set(k, n - 1); return true; } return false; }); };
  const inOrder = JSON.stringify(keep(a, cb)) === JSON.stringify(keep(b, ca));
  return { before: a.length, after: b.length, gone, came, inOrder };
}, [one, two]);
const rules = await ruleDiff(own('before'), own('after'));
// What of a rule can be asked of a page: its selector without what only a hand, the keyboard or a painted part makes true.
const askable = (selector) => selector === null ? [] : selector.split(/,(?![^(]*\))/u).map((one) => one.trim().replace(/::?(?:before|after|placeholder|marker|backdrop|selection|first-letter|first-line|-webkit-[\w-]+|-moz-[\w-]+|file-selector-button)(?:\([^)]*\))?/gu, '')
  .replace(/:(?:hover|focus-visible|focus-within|focus|active|visited|target)(?![\w-])/gu, '').replace(/:not\(\s*\)/gu, '').replace(/([>+~\s])$/u, '$1*').trim() || '*');
const changed = [], probes = [], met = new Map();
/** Takes the rules in that are not the same on both sides; answers how many selectors are new to ask. */
function takeIn(diff) {
  let fresh = 0;
  for (const rule of [...diff.gone.map((one) => ({ ...one, side: 'gone' })), ...diff.came.map((one) => ({ ...one, side: 'new' }))]) {
    changed.push(rule);
    for (const probe of askable(rule.selector)) if (!met.has(probe)) { met.set(probe, { states: 0, most: 0, where: new Set(), asked: 0, different: [] }); probes.push(probe); fresh += 1; }
  }
  return fresh;
}
takeIn(rules);
say(`style rules: ${rules.before} before, ${rules.after} after; ${rules.gone.length} are not in the new site as they were, ${rules.came.length} of its own are not in the old one; the rest stand in the same order: ${rules.inOrder}; ${probes.length} selectors to ask`);
writeFileSync(join(OUT, 'rules.json'), JSON.stringify({ changed, probes }, null, 1));
for (const rule of changed.filter((one) => one.selector === null)) say(`  without a selector, ${rule.side}: ${rule.sheet}: ${rule.where} ${rule.css.replace(/\s+/gu, ' ').slice(0, 160)}`);
// A variable that goes: does anything in the new site still read it?
const names = new Set(rules.gone.flatMap((rule) => [...rule.css.matchAll(/(--[\w-]+)\s*:/gu)].map((one) => one[1])));
for (const rule of rules.came) for (const [, name] of rule.css.matchAll(/(--[\w-]+)\s*:/gu)) names.delete(name);
if (names.size > 0) { const all = readdirSync(join(SITES.after, 'assets')).filter((name) => /\.(?:css|js)$/u.test(name)).map((name) => readFileSync(join(SITES.after, 'assets', name), 'utf8')).join('\n');
  for (const name of names) say(`  variable ${name} goes; read in the new site: ${all.split(`var(${name}`).length - 1} times; named at all: ${all.split(new RegExp(`${name}(?![\\w-])`, 'u')).length - 1}`); }

// ---- one page of one side
const DYNAMIC = { plain: [], mouse: ['hover'], keyboard: ['focus', 'focus-visible', 'focus-within'], pressed: ['hover', 'active'] };
function answersOf() {
  const kept = new Map();
  return async (route, asked, seen) => {
    const key = `${asked.method()} ${asked.url()}`, n = (seen.get(key) ?? 0) + 1; seen.set(key, n);
    const name = `${key} #${n}`;
    if (!kept.has(name)) kept.set(name, (async () => {
      for (let tries = 0; ; tries += 1) {
        const answer = await route.fetch({ maxRedirects: 0 });
        if (answer.status() === 429 && tries < 3) { await new Promise((done) => { setTimeout(done, (Number(answer.headers()['retry-after'] ?? 30) + 1) * 1000); }); continue; }
        return { status: answer.status(), headers: answer.headers(), body: await answer.body() };
      }
    })());
    return kept.get(name);
  };
}
async function open(side, scene, size, answer, plant) {
  const phone = size === 'phone';
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, ...(phone ? { deviceScaleFactor: 2, isMobile: true, hasTouch: true } : {}), timezoneId: 'Europe/London', locale: 'en-GB', serviceWorkers: 'block' });
  await context.addInitScript((person) => {
    Object.defineProperty(window, '__OMNITWIN_E2E__', { value: true });
    if (person !== null) Object.defineProperty(window, '__OMNITWIN_SEED_USER__', { value: person });
    if (person !== null) { try { localStorage.setItem(`venviewer:diary-welcome-seen:${person.id}`, '1'); } catch { /* a blank page has no storage */ } }
    window.print = () => undefined;
    let made = 0; try { Object.defineProperty(window.crypto, 'randomUUID', { value: () => { made += 1; return `00000000-0000-4000-8000-${String(made).padStart(12, '0')}`; } }); } catch { /* a page that is not safe has none */ }
    let seed = 7; Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  }, scene.who === undefined ? null : { id: scene.who.id, email: scene.who.email, name: scene.who.name, role: scene.who.role, platformRole: scene.platform ?? 'none', venueId: scene.who.venueId });
  const page = await context.newPage();
  page.on('dialog', (dialog) => { dialog.dismiss().catch(() => undefined); });
  const wrong = [], pending = new Set(), seen = new Map(), asks = [], hour = new Date(scene.clock ?? Date.parse(manifest.today.anchoredAt) + 60_000);
  const atTheHour = (words) => words.replace(/"serverNowMs":\d+(?:\.\d+)?/gu, `"serverNowMs":${hour.getTime()}`);
  page.on('pageerror', (error) => wrong.push(`error: ${error.message.slice(0, 200)}`));
  page.on('console', (message) => { if (message.type() === 'error') wrong.push(`console: ${message.text().slice(0, 200)}`); });
  await page.route('**/*', async (route) => {
    const asked = route.request(), url = new URL(asked.url());
    try {
      if (url.origin === WEB) {
        const path = decodeURIComponent(url.pathname), file = join(SITES[side], path);
        if (path !== '/' && existsSync(file) && statSync(file).isFile()) {
          let body = readFileSync(file);
          if (plant !== undefined && path.endsWith('.css')) body = Buffer.concat([body, Buffer.from(plant)]);
          await route.fulfill({ status: 200, contentType: TYPES[extname(file)] ?? 'application/octet-stream', body }); return;
        }
        if (asked.isNavigationRequest()) { await route.fulfill({ status: 200, contentType: TYPES['.html'], body: readFileSync(join(SITES[side], 'index.html')) }); return; }
        await route.fulfill({ status: 404, body: '' }); return;
      }
      if (url.origin === API) {
        if (asked.resourceType() === 'eventsource') { await route.abort(); return; }
        pending.add(asked); asks.push(`${asked.method()} ${url.pathname}${url.search}`);
        const kept = await answer(route, asked, seen);
        // The page sets its clock by the server's own (serverNowMs): both stand at the hour of this look.
        const body = /json/u.test(kept.headers['content-type'] ?? '') ? atTheHour(kept.body.toString('utf8')) : kept.body;
        await route.fulfill({ status: kept.status, headers: kept.headers, body }); return;
      }
      asks.push(`elsewhere ${url.host}`); await route.abort();
    } catch { await route.abort().catch(() => undefined); } finally { pending.delete(asked); }
  });
  // ... and so does what comes over the open line
  await page.routeWebSocket(/^wss?:\/\/127\.0\.0\.1:3183\//u, (line) => { const server = line.connectToServer(); server.onMessage((words) => { line.send(typeof words === 'string' ? atTheHour(words) : words); }); });
  await page.clock.setFixedTime(hour);
  const at = { side, page, context, wrong, pending, asks };
  await page.goto(WEB + scene.path, { waitUntil: 'load', timeout: 60_000 }).catch((error) => { wrong.push(`did not open: ${error.message.slice(0, 120)}`); });
  await rest(at);
  return at;
}
/** Until nothing has been asked for and nothing has changed for 350 ms, at most twelve seconds; then every movement is brought to its end. */
async function rest(at) {
  const until = Date.now() + 12_000;
  while (Date.now() < until) {
    const still = await at.page.evaluate(() => new Promise((done) => {
      const watch = new MutationObserver(() => { end(false); }), timer = setTimeout(() => { end(true); }, 350);
      const end = (answer) => { watch.disconnect(); clearTimeout(timer); done(answer); };
      watch.observe(document, { childList: true, characterData: true, attributes: true, subtree: true });
    })).catch(() => false);
    if (still && at.pending.size === 0) break;
  }
  await ended(at.page);
  await at.page.evaluate(async () => {
    const places = () => [window.scrollX, window.scrollY, ...[...document.querySelectorAll('*')].filter((one) => one.scrollTop !== 0 || one.scrollLeft !== 0).map((one) => `${one.scrollLeft},${one.scrollTop}`)].join(' ');
    for (let before = places(), calm = 0, tries = 0; calm < 5 && tries < 80; tries += 1) { await new Promise((done) => { setTimeout(done, 50); }); const now = places(); calm = now === before ? calm + 1 : 0; before = now; }
  }).catch(() => undefined);
}
const ended = (page) => page.evaluate(async () => {
  await Promise.race([document.fonts.ready, new Promise((done) => { setTimeout(done, 3000); })]);
  for (const one of document.getAnimations()) { try { if (one.effect?.getComputedTiming().endTime === Infinity) { one.pause(); one.currentTime = 0; } else one.finish(); } catch { /* it has no end to go to */ } }
}).catch(() => undefined);

// ---- what a page is, in words that can be compared
const readPage = (page) => page.evaluate((asked) => {
  const tidy = (text) => text.replace(/blob:[^"')\s]+/gu, 'blob:').replace(/\/assets\/([\w.-]+?)-[\w-]{8}(\.\w+)/gu, '/assets/$1$2');
  const html = document.documentElement;
  const body = document.body.cloneNode(true), written = [...document.querySelectorAll('style')].map((one) => one.textContent ?? '').join('\n');
  for (const one of body.querySelectorAll('style')) one.textContent = '';
  const met = new Map(), numbered = (words) => words.replace(/:r[0-9a-z]+:/gu, (one) => { if (!met.has(one)) met.set(one, `:${met.size}:`); return met.get(one); });
  const text = numbered(tidy([...html.attributes].map((one) => `${one.name}="${one.value}"`).join(' ') + body.outerHTML));
  return { text, written, matches: asked.map((selector) => { try { return document.querySelectorAll(selector).length; } catch { return -1; } }), address: location.pathname + location.search, title: document.title, wide: html.scrollWidth - html.clientWidth, elements: document.querySelectorAll('*').length };
}, probes);
/** Every computed value of the first elements that the selector meets and of what they hold, with their painted parts. */
const values = (page, selector, full) => page.evaluate(([asked, whole]) => {
  const firsts = [...document.querySelectorAll(asked)].slice(0, 4), all = [];
  for (const first of firsts) { all.push(first); all.push(...[...first.querySelectorAll('*')].slice(0, 25)); }
  const names = [...getComputedStyle(document.documentElement)].filter((name) => !name.startsWith('--')).sort();
  return [...new Set(all)].flatMap((element, k) => [null, '::before', '::after', ...(element.matches('input, textarea') ? ['::placeholder'] : []), ...(element.matches('li, summary') ? ['::marker'] : [])].map((part) => {
    const style = getComputedStyle(element, part), box = element.getBoundingClientRect();
    const words = names.map((name) => `${name}: ${style.getPropertyValue(name).replace(/:r[0-9a-z]+:/gu, ':r:')}`);
    const name = `${k} <${element.tagName.toLowerCase()} class="${element.getAttribute('class') ?? ''}">${part ?? ''} at ${box.x.toFixed(1)},${box.y.toFixed(1)} ${box.width.toFixed(1)}x${box.height.toFixed(1)}`;
    if (whole) return [name, words];
    let h = 5381; for (const word of words.join('\n')) h = Math.imul(h, 33) ^ word.charCodeAt(0);
    return [name, h >>> 0];
  }));
}, [selector, full]);
async function forced(at, selector, states) {
  at.cdp ??= await at.context.newCDPSession(at.page);
  await at.cdp.send('DOM.enable'); await at.cdp.send('CSS.enable');
  const { root: top } = await at.cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeIds } = await at.cdp.send('DOM.querySelectorAll', { nodeId: top.nodeId, selector });
  for (const nodeId of nodeIds.slice(0, 4)) await at.cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: states });
  await ended(at.page);
}
const asked = new Set();
/** A rule that is not the same in both sites meets something here: does it look any different? */
async function deep(pair, k, label, size) {
  const probe = probes[k], found = met.get(probe);
  for (const medium of [{ reducedMotion: 'no-preference', media: 'screen', name: 'screen' }, { reducedMotion: 'reduce', media: 'screen', name: 'less motion' }, { reducedMotion: 'no-preference', media: 'print', name: 'paper' }]) {
    await Promise.all(pair.map((at) => at.page.emulateMedia({ media: medium.media, reducedMotion: medium.reducedMotion })));
    for (const [state, states] of Object.entries(DYNAMIC)) {
      const both = await Promise.all(pair.map(async (at) => { await forced(at, probe, states); return values(at.page, probe, false); }));
      found.asked += 1;
      if (JSON.stringify(both[0]) !== JSON.stringify(both[1])) {
        const [a, b] = await Promise.all(pair.map((at) => values(at.page, probe, true)));
        const what = [];
        for (let i = 0; i < Math.max(a.length, b.length) && what.length < 6; i += 1) {
          if (a[i]?.[0] !== b[i]?.[0]) what.push(`${a[i]?.[0] ?? '-'} | ${b[i]?.[0] ?? '-'}`);
          const differ = (a[i]?.[1] ?? []).filter((word, j) => word !== b[i]?.[1]?.[j]).map((word) => { const name = word.slice(0, word.indexOf(':')); return `${word} -> ${(b[i]?.[1].find((other) => other.startsWith(`${name}:`)) ?? '-').slice(name.length + 2)}`; });
          if (differ.length > 0) what.push(`${a[i][0]}: ${differ.slice(0, 8).join('; ')}`);
        }
        const line = `${label} ${size}, ${medium.name}, ${state}: ${what.join(' || ')}`;
        found.different.push(line); say(`  LOOKS DIFFERENT where "${probe}" meets: ${line.slice(0, 900)}`);
      }
    }
    await Promise.all(pair.map((at) => forced(at, probe, [])));
  }
  await Promise.all(pair.map((at) => at.page.emulateMedia({ media: null, reducedMotion: null })));
  await Promise.all(pair.map((at) => ended(at.page)));
}
const writtenSeen = new Set();
const tally = { states: 0, text: 0, pictures: 0, hairs: 0, asks: 0, often: 0, wrong: 0, unopened: 0, sheets: 0, otherSheets: 0 };
const small = async (png) => Buffer.from(await bench.evaluate(async (data) => {
  const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob()), half = Math.min(1, 900 / image.width, 2400 / image.height);
  const canvas = new OffscreenCanvas(Math.round(image.width * half), Math.round(image.height * half)); canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.6 })).arrayBuffer()); let text = ''; for (const one of bytes) text += String.fromCharCode(one); return btoa(text);
}, png.toString('base64')), 'base64');
async function pixels(a, b) {
  return bench.evaluate(async ([one, two]) => {
    const read = async (data) => { const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob()); const canvas = new OffscreenCanvas(image.width, image.height), pen = canvas.getContext('2d'); pen.drawImage(image, 0, 0); return pen.getImageData(0, 0, image.width, image.height); };
    const [x, y] = [await read(one), await read(two)];
    if (x.width !== y.width || x.height !== y.height) return `sizes ${x.width}x${x.height} and ${y.width}x${y.height}`;
    let n = 0, most = 0, box = [1e9, 1e9, 0, 0];
    for (let i = 0; i < x.data.length; i += 4) { const d = Math.max(Math.abs(x.data[i] - y.data[i]), Math.abs(x.data[i + 1] - y.data[i + 1]), Math.abs(x.data[i + 2] - y.data[i + 2])); if (d > 0) { n += 1; most = Math.max(most, d); const p = i / 4, px = p % x.width, py = Math.floor(p / x.width); box = [Math.min(box[0], px), Math.min(box[1], py), Math.max(box[2], px), Math.max(box[3], py)]; } }
    return `${n} pixels, at most ${most} of 255, in ${box.join(',')}`;
  }, [a.toString('base64'), b.toString('base64')]);
}
/** Compares both sides as they stand now. */
async function compare(pair, label, size, { keep = true, whole = false, quiet = false } = {}) {
  let [a, b] = await Promise.all(pair.map((at) => readPage(at.page)));
  if (a.written !== b.written && !writtenSeen.has(short(a.written + b.written))) {
    writtenSeen.add(short(a.written + b.written));
    const diff = await ruleDiff([{ name: 'in the page', text: a.written }], [{ name: 'in the page', text: b.written }]), fresh = takeIn(diff);
    say(`  ${label} ${size}: the styles written into the page differ in ${diff.gone.length} rules that go and ${diff.came.length} that come: ${[...diff.gone, ...diff.came].map((one) => `${one.where} ${one.selector ?? ''}`).slice(0, 12).join('; ')}; ${fresh} selectors more to ask`);
  }
  if (a.matches.length !== probes.length || b.matches.length !== probes.length) [a, b] = await Promise.all(pair.map((at) => readPage(at.page)));
  const [pa, pb] = await Promise.all(pair.map((at) => at.page.screenshot({ fullPage: whole, caret: 'hide', animations: 'allow' }).catch(() => Buffer.from(''))));
  const found = []; tally.states += 1;
  if (a.text !== b.text) { tally.text += 1; let i = 0; while (i < a.text.length && a.text[i] === b.text[i]) i += 1; found.push(`the page is not the same from letter ${i} of ${a.text.length} / ${b.text.length}: «${a.text.slice(Math.max(0, i - 90), i + 130)}» and «${b.text.slice(Math.max(0, i - 90), i + 130)}»`); }
  if (!pa.equals(pb)) { const how = await pixels(pa, pb).catch((error) => error.message); if (/, at most 1 of 255,/u.test(String(how))) { tally.hairs += 1; say(`  A HAIR in ${label} ${size}: ${how}`); } else if (!String(how).startsWith('0 pixels')) { tally.pictures += 1; found.push(`the picture: ${how}`); } }
  if (a.address !== b.address || a.title !== b.title || a.wide !== b.wide) found.push(`address, title or width: ${a.address} "${a.title}" ${a.wide} and ${b.address} "${b.title}" ${b.wide}`);
  const [qa, qb] = pair.map((at) => [...at.asks].sort().join('\n'));
  if (qa !== qb) {
    const other = new Set(qb.split('\n')), first = new Set(qa.split('\n')), one = [...first].filter((ask) => !other.has(ask)), two = [...other].filter((ask) => !first.has(ask));
    if (one.length + two.length > 0) { tally.asks += 1; found.push(`asks: only before ${one.join(', ') || '-'}; only after ${two.join(', ') || '-'}`); }
    else { tally.often += 1; const times = (all, ask) => all.split('\n').filter((each) => each === ask).length; say(`  ASKED MORE OFTEN in ${label} ${size}: ${[...first].filter((ask) => times(qa, ask) !== times(qb, ask)).map((ask) => `${times(qa, ask)} and ${times(qb, ask)} times ${ask}`).join(', ').slice(0, 400)}`); }
  }
  const [wa, wb] = pair.map((at) => [...new Set(at.wrong)].sort().join(' / '));
  if (wa !== wb) { tally.wrong += 1; found.push(`errors: before «${wa.slice(0, 300)}» after «${wb.slice(0, 300)}»`); }
  const hit = [];
  for (const [k, n] of a.matches.entries()) {
    if (n !== b.matches[k]) found.push(`"${probes[k]}" meets ${n} and ${b.matches[k]}`);
    if (n > 0) { const one = met.get(probes[k]); one.states += 1; one.most = Math.max(one.most, n); one.where.add(label.split(' > ')[0]); hit.push(k); }
  }
  const name = `${label.replace(/[^\w]+/gu, '-').slice(0, 90)}-${size}`;
  if (found.length > 0) { writeFileSync(join(OUT, `${name}.before.png`), pa); writeFileSync(join(OUT, `${name}.after.png`), pb); }
  else if (keep) writeFileSync(join(OUT, `${name}.jpg`), await small(pa).catch(() => pa));
  if (!quiet || found.length > 0) say(`${found.length === 0 ? 'same     ' : 'DIFFERENT'} ${label} ${size}: ${a.elements} elements, ${a.address}${hit.length > 0 ? `; ${hit.length} of the changed rules meet something` : ''}${wa !== '' ? `; on both: ${wa.slice(0, 160)}` : ''}${found.length > 0 ? `\n    ${found.join('\n    ').slice(0, 1800)}` : ''}`);
  for (const k of hit) { const key = `${probes[k]} ${label.split(' > ')[0]} ${size}`; if (!asked.has(key)) { asked.add(key); await deep(pair, k, label, size); } }
  return found.length;
}

// ---- pressing
const CONTROLS = 'button, summary, [role="button"], [role="tab"], [role="switch"], [role="menuitem"], [role="option"], [role="checkbox"], [role="radio"], input[type="checkbox"], input[type="radio"]';
const controls = (page) => page.evaluate((selector) => [...document.querySelectorAll(selector)].map((element, i) => {
  const box = element.getBoundingClientRect(), style = getComputedStyle(element);
  return { i, kind: `${element.tagName.toLowerCase()}.${(element.getAttribute('class') ?? '').trim().split(/\s+/u).slice(0, 3).join('.')}`, text: ((element.innerText || element.getAttribute('aria-label') || element.getAttribute('title') || element.getAttribute('name')) ?? '').replace(/\s+/gu, ' ').trim().slice(0, 46),
    shown: box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.pointerEvents !== 'none', off: element.disabled === true || element.getAttribute('aria-disabled') === 'true' };
}), CONTROLS);
async function press(at, i, phone) {
  const one = at.page.locator(CONTROLS).nth(i);
  try { await one.scrollIntoViewIfNeeded({ timeout: 1500 }); if (phone) await one.tap({ timeout: 1500 }); else await one.click({ timeout: 1500 }); } catch { await one.dispatchEvent('click').catch(() => undefined); }
  await rest(at);
}
/** The one that carries these words, the shortest first. */
async function pressWords(at, words, phone) {
  const all = (await controls(at.page)).filter((one) => one.shown && new RegExp(words, 'iu').test(one.text)).sort((x, y) => x.text.length - y.text.length);
  if (all[0] === undefined) { at.wrong.push(`nothing to press says ${words}`); return; }
  await press(at, all[0].i, phone);
}

// ---- what comes out of the printer
const inside = (pdf) => { const out = []; let at = 0; for (;;) { const from = pdf.indexOf('stream', at, 'latin1'); if (from < 0) break; let start = from + 6; if (pdf[start] === 13) start += 1; if (pdf[start] === 10) start += 1; const end = pdf.indexOf('endstream', start, 'latin1'); if (end < 0) break; const raw = pdf.subarray(start, end); let text; try { text = inflateSync(raw, { finishFlush: constants.Z_SYNC_FLUSH }).toString('latin1'); } catch { text = raw.toString('latin1'); } out.push(text); at = end + 9; } return out; };
async function printed(pair, label, plant) {
  await Promise.all(pair.map((at) => at.page.emulateMedia({ media: null, colorScheme: null, reducedMotion: null })));
  if (plant !== undefined) await pair[1].page.addStyleTag({ content: plant });
  const [one, two] = await Promise.all(pair.map((at) => at.page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true }))), [a, b] = [inside(one), inside(two)], pages = (pdf) => pdf.toString('latin1').split(/\/Type\s*\/Page(?!s)/u).length - 1;
  tally.sheets += 1;
  const k = a.findIndex((text, i) => text !== b[i]), same = k < 0 && a.length === b.length && pages(one) === pages(two);
  say(`${same ? 'same     ' : 'DIFFERENT'} ${label}, printed: ${pages(one)} and ${pages(two)} sheets of A4, ${a.length} and ${b.length} parts${same ? '' : `; the first that differs is ${k}: «${(a[k] ?? '').slice(0, 20_000).split('\n').find((line, i) => line !== (b[k] ?? '').split('\n')[i])?.slice(0, 160)}»`}`);
  if (!same) { tally.otherSheets += 1; const name = label.replace(/[^\w]+/gu, '-').slice(0, 90); writeFileSync(join(OUT, `${name}.before.pdf`), one); writeFileSync(join(OUT, `${name}.after.pdf`), two); }
  return same;
}

let failed = 0;
const wanted = (process.argv[2] ?? '').split((process.argv[2] ?? '').includes(';') ? ';' : ',').map((name) => name.trim()).filter((name) => name !== '');
const list = scenes({ manifest, filled, pressWords, rest });
for (const scene of list) {
  if (wanted.length > 0 && !wanted.some((name) => scene.name === name || scene.group === name)) continue;
  for (const size of scene.sizes ?? ['desk', 'phone']) {
    if (Date.now() > LIMIT) { say(`NO TIME LEFT for ${scene.name} ${size}`); continue; }
    const began = Date.now(), answer = answersOf(), phone = size === 'phone';
    try {
    const pair = await Promise.all(SIDES.map((side) => open(side, scene, size, answer)));
    await compare(pair, scene.name, size, { whole: true });
    let label = scene.name;
    for (const [name, step] of scene.steps ?? []) {
      await Promise.all(pair.map(async (at) => { await step(at, phone); await rest(at); })); label = `${label} > ${name}`;
      await compare(pair, label, size);
    }
    if (size === 'desk') for (const [width, height] of [[1100, 800], [820, 1180], [640, 900]]) {
      await Promise.all(pair.map(async (at) => { await at.page.setViewportSize({ width, height }); await rest(at); })); await compare(pair, `${label} > ${width} wide`, size, { quiet: true });
    } else { await Promise.all(pair.map(async (at) => { await at.page.setViewportSize({ width: 320, height: 640 }); await rest(at); })); await compare(pair, `${label} > 320 wide`, size, { quiet: true }); }
    // on paper, and in the dark
    for (const [name, medium] of [['on paper', { media: 'print' }], ['in the dark', { media: 'screen', colorScheme: 'dark' }]]) { await Promise.all(pair.map(async (at) => { await at.page.emulateMedia(medium); await rest(at); })); await compare(pair, `${label} > ${name}`, size, { quiet: true, whole: name === 'on paper' }); }
    if (size === 'desk') await printed(pair, scene.name);
    await Promise.all(pair.map((at) => at.context.close()));
    // every button once, each time on the page opened anew
    let pressed = 0, skipped = 0;
    if (scene.press !== 0 && process.env.DESKS_PRESS !== '0') {
      const fresh = await Promise.all(SIDES.map((side) => open(side, scene, size, answer)));
      for (const [, step] of scene.steps ?? []) await Promise.all(fresh.map(async (at) => { await step(at, phone); await rest(at); }));
      const all = (await controls(fresh[0].page)).filter((one) => one.shown && !one.off && !/sign out|log out|download|export/iu.test(one.text));
      await Promise.all(fresh.map((at) => at.context.close()));
      const perKind = new Map(), chosen = [];
      for (const one of all) { const n = perKind.get(one.kind) ?? 0; if (n < (scene.perKind ?? 4) && chosen.length < (scene.press ?? 26)) { perKind.set(one.kind, n + 1); chosen.push(one); } else skipped += 1; }
      for (const one of chosen) {
        if (Date.now() > LIMIT) { say(`NO TIME LEFT at "${one.text}" of ${label} ${size}`); break; }
        const two = await Promise.all(SIDES.map((side) => open(side, scene, size, answer)));
        for (const [, step] of scene.steps ?? []) await Promise.all(two.map(async (at) => { await step(at, phone); await rest(at); }));
        await Promise.all(two.map((at) => press(at, one.i, phone)));
        await compare(two, `${label} > press ${one.i} ${one.text || one.kind}`, size, { quiet: true }); pressed += 1;
        await Promise.all(two.map((at) => at.context.close()));
      }
      say(`  ${label} ${size}: ${pressed} pressed, ${skipped} more of a kind left out; ${all.slice(0, 40).map((one) => one.text || one.kind).join(' | ')}`.slice(0, 1500));
    }
    } catch (error) { failed += 1; say(`THE LOOK ITSELF WENT WRONG at ${scene.name} ${size}: ${String(error?.stack ?? error).slice(0, 700)}`); for (const context of browser.contexts().slice(1)) await context.close().catch(() => undefined); }
    say(`  ${scene.name} ${size}: ${((Date.now() - began) / 1000).toFixed(0)} s`);
  }
}
// ---- does this look notice a difference at all?
if (ITSELF) say('one version held against itself: what differs above differs by itself');
if (list.length > 0) {
  const scene = list.find((one) => one.name === (process.env.DESKS_CONTROL ?? 'stock')) ?? list[0], answer = answersOf(), before = { ...tally };
  const pair = [await open('before', scene, 'desk', answer), await open('after', scene, 'desk', answer, 'button{letter-spacing:.4px}')];
  const n = await compare(pair, 'CONTROL a hair more room between the letters of each button', 'desk'); Object.assign(tally, before);
  say(n > 0 ? 'the control was noticed, as it must be' : 'THE CONTROL WAS NOT NOTICED: nothing above counts'); const sheet = await printed(pair, 'CONTROL a hair more room between the letters on paper', 'body, body *{letter-spacing:.2px !important}'); Object.assign(tally, before);
  say(!sheet ? 'the control on paper was noticed, as it must be' : 'THE CONTROL ON PAPER WAS NOT NOTICED: no sheet above counts'); await Promise.all(pair.map((at) => at.context.close()));
}
const rows = [...met].map(([probe, one]) => ({ probe, states: one.states, most: one.most, where: [...one.where], asked: one.asked, different: one.different }));
writeFileSync(join(OUT, 'met.json'), JSON.stringify(rows, null, 1));
say(`== ${tally.states} states compared: ${tally.text} with another page, ${tally.pictures} with another picture, ${tally.hairs} with a picture that is off by one step of 255 somewhere, ${tally.asks} that ask something else, ${tally.often} that ask the same more or less often, ${tally.wrong} with other errors; ${tally.sheets} printed, ${tally.otherSheets} of them otherwise`);
say(`== ${rows.length} selectors of changed rules: ${rows.filter((one) => one.states === 0).length} meet nothing in any of them, ${rows.filter((one) => one.states > 0 && one.different.length === 0).length} meet something and nothing looks different, ${rows.filter((one) => one.different.length > 0).length} look different somewhere`);
for (const one of rows.filter((row) => row.states > 0)) say(`   "${one.probe}": ${one.states} states, at most ${one.most} at once, in ${one.where.join(', ')}; ${one.asked} looks, ${one.different.length} different`);
await browser.close();
if (failed > 0) say(`${failed} pages could not be looked at to the end`);
process.exit(failed > 0 ? 7 : 0);
