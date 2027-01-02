// What hud.mjs and model.mjs share: a browser, the two built sites answered from their folders, the made-up or the real tour, and the comparison of two pictures.
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
const { chromium } = createRequire(join(process.cwd(), 'packages/web/package.json'))('@playwright/test');
export const WEB = 'http://127.0.0.1:5183', SITES = { before: '/tmp/site-before', after: '/tmp/site-after' }, SIDES = ['before', 'after'];
export const out = (name) => { const folder = join(process.env.LAB_OUT ?? '/tmp', name); mkdirSync(folder, { recursive: true }); return folder; };
export const say = (line) => { console.log(line); };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.ts': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };
export const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=gl', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-lcd-text', '--disable-font-subpixel-positioning', '--force-color-profile=srgb'] });
export const bench = await (await browser.newContext()).newPage();

/** The project's own made-up tour: five viewpoints on two storeys, one 1x1 picture for every tile, a model with nothing in it. */
export function madeUpTour() {
  const { tile, manifest } = JSON.parse(readFileSync(join(import.meta.dirname, 'tour.json'), 'utf8'));
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{}] })), chunk = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]), head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + chunk.length, 8); head.writeUInt32LE(chunk.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  return { manifest: Buffer.from(JSON.stringify(manifest)), model: Buffer.concat([head, chunk]), tile: Buffer.from(tile, 'base64') };
}
/** The public tour of the hall: its list of viewpoints and its model as any visitor gets them. Its panoramas are not asked for: one 1x1 picture stands for each. */
export const realTour = () => ({ manifest: readFileSync('/tmp/capture/manifest.json'), model: readFileSync('/tmp/capture/mesh/dollhouse.glb'), tile: madeUpTour().tile });

/**
 * Opens an address on one side. `style` is put behind every style sheet; `code` is { find, put }, a change in the built scripts. Nothing but the site's own folder and the tour answers.
 */
export async function open(side, tour, address, { width, height, scale = 1, touch = false }, { forced = false, still = false, style, code, before } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, isMobile: touch, hasTouch: touch, timezoneId: 'Europe/London', locale: 'en-GB', serviceWorkers: 'block', forcedColors: forced ? 'active' : 'none', reducedMotion: still ? 'reduce' : 'no-preference' });
  await context.addInitScript(() => {
    Object.defineProperty(window, '__OMNITWIN_E2E__', { value: true });
    try { localStorage.setItem('vv-twin-coach-seen', '1'); } catch { /* a blank page has no storage */ }
    let seed = 7; Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  });
  if (before !== undefined) await context.addInitScript(before);
  const page = await context.newPage(), at = { side, page, context, wrong: [], pending: new Set(), asked: [], files: new Map(), changed: 0 };
  page.on('pageerror', (error) => at.wrong.push(`error: ${error.message.slice(0, 200)}`));
  page.on('console', (message) => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) at.wrong.push(`console: ${message.text().slice(0, 200)}`); });
  await page.route('**/*', async (route) => {
    const asked = route.request(), url = new URL(asked.url()), give = (body, contentType) => route.fulfill({ status: 200, contentType, body, headers: { 'access-control-allow-origin': '*' } });
    at.pending.add(asked);
    try {
      if (url.origin !== WEB) { if (!['data:', 'blob:'].includes(url.protocol)) at.asked.push(`elsewhere: ${asked.method()} ${url.host}${url.pathname}`); await route.abort(); return; }
      const path = decodeURIComponent(url.pathname);
      if (path.startsWith('/twin/trades-hall/')) { const what = path.endsWith('/manifest.json') ? ['manifest', 'application/json'] : path.endsWith('.glb') ? ['model', 'model/gltf-binary'] : ['tile', 'image/webp']; at.asked.push(`tour: ${what[0]}`); await give(tour[what[0]], what[1]); return; }
      const file = join(SITES[side], path);
      if (path !== '/' && existsSync(file) && statSync(file).isFile()) {
        let body = readFileSync(file);
        if (style !== undefined && path.endsWith('.css')) body = Buffer.concat([body, Buffer.from(style)]);
        at.files.set(path, body.length);
        if (code !== undefined && path.endsWith('.js')) { const text = body.toString('utf8'), found = text.match(new RegExp(code.find, 'gu')) ?? []; if (found.length > 0) { at.changed += found.length; body = Buffer.from(text.replace(new RegExp(code.find, 'gu'), code.put)); } }
        await give(body, TYPES[extname(file)] ?? 'application/octet-stream'); return;
      }
      if (asked.isNavigationRequest()) { await give(readFileSync(join(SITES[side], 'index.html')), TYPES['.html']); return; }
      at.asked.push(`not there: ${path}`); await route.fulfill({ status: 404, body: '' });
    } catch { await route.abort().catch(() => undefined); } finally { at.pending.delete(asked); }
  });
  await page.goto(WEB + address, { waitUntil: 'load', timeout: 90_000 });
  return at;
}
/** Until nothing is asked for and nothing in the page has changed for 350 ms, at most fifteen seconds; then every movement is brought to its end. */
export async function rest(at) {
  const until = Date.now() + 15_000;
  while (Date.now() < until) {
    const still = await at.page.evaluate(() => new Promise((done) => {
      const end = (answer) => { watch.disconnect(); clearTimeout(timer); done(answer); }, watch = new MutationObserver(() => { end(false); }), timer = setTimeout(() => { end(true); }, 350);
      watch.observe(document, { childList: true, characterData: true, attributes: true, subtree: true });
    })).catch(() => false);
    if (still && at.pending.size === 0) break;
  }
  await ended(at);
}
export const ended = (at) => at.page.evaluate(async () => {
  await Promise.race([document.fonts.ready, new Promise((done) => { setTimeout(done, 3000); })]);
  for (const one of document.getAnimations()) { try { if (one.effect?.getComputedTiming().endTime === Infinity) { one.pause(); one.currentTime = 0; } else one.finish(); } catch { /* it has no end to go to */ } }
}).catch(() => undefined);
/** How many dots of two pictures differ, by how much at most, and where. Null when none does. */
export async function pixels(a, b) {
  if (a.equals(b)) return null;
  return bench.evaluate(async ([one, two]) => {
    const read = async (data) => { const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob()), canvas = new OffscreenCanvas(image.width, image.height), pen = canvas.getContext('2d'); pen.drawImage(image, 0, 0); return pen.getImageData(0, 0, image.width, image.height); };
    const [x, y] = [await read(one), await read(two)];
    if (x.width !== y.width || x.height !== y.height) return { n: -1, text: `sizes ${x.width}x${x.height} and ${y.width}x${y.height}` };
    let n = 0, most = 0, box = [1e9, 1e9, 0, 0];
    for (let i = 0; i < x.data.length; i += 4) { const d = Math.max(Math.abs(x.data[i] - y.data[i]), Math.abs(x.data[i + 1] - y.data[i + 1]), Math.abs(x.data[i + 2] - y.data[i + 2])); if (d > 0) { n += 1; most = Math.max(most, d); const p = i / 4, px = p % x.width, py = Math.floor(p / x.width); box = [Math.min(box[0], px), Math.min(box[1], py), Math.max(box[2], px), Math.max(box[3], py)]; } }
    return n === 0 ? null : { n, most, box, text: `${n} of ${x.width * x.height} dots, at most ${most} of 255, in ${box.join(',')}` };
  }, [a.toString('base64'), b.toString('base64')]);
}
