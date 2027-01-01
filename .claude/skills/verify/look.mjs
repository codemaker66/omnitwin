// Opens one page of the running app (whole-app.sh --hold) as a named person, on a computer and on a phone, and says
// what went wrong on it: errors, refused requests, a page wider than the screen. It saves a picture of each.
//
//   node .claude/skills/verify/look.mjs manager /dashboard
//   node .claude/skills/verify/look.mjs guest /plan
//   node .claude/skills/verify/look.mjs manager /diary --do steps.mjs
//
// The people are the made-up staff of the journeys' seed: admin, manager, staff, sales, hallkeeper, client; `guest` is
// somebody not signed in. steps.mjs exports a default async function ({ page, size }) that presses and types as they
// would, and throws when something is not as it should be; the pictures are taken after it, once the page is at rest.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const { chromium, devices } = createRequire(join(root, 'packages/web/package.json'))('@playwright/test');
const WEB = 'http://127.0.0.1:5183';

const [who, typed, flag, file] = process.argv.slice(2);
// Git Bash on Windows hands "/dashboard" over as a folder of its own ("C:/Program Files/Git/dashboard").
const bashRoot = process.platform === 'win32' && /^[a-z]:\//iu.test(typed ?? '') ? spawnSync('cygpath', ['-m', '/'], { encoding: 'utf8' }).stdout?.trim() : undefined;
const path = bashRoot && typed.startsWith(bashRoot) ? `/${typed.slice(bashRoot.length).replace(/^\//u, '')}` : typed;
if (who === undefined || !path?.startsWith('/') || (flag !== undefined && (flag !== '--do' || file === undefined))) {
  console.log('Usage: node .claude/skills/verify/look.mjs <person or guest> </path> [--do <steps.mjs>]');
  process.exit(2);
}
const manifest = await fetch('http://127.0.0.1:3184/journeys/manifest').then((answer) => answer.json()).catch(() => null);
if (manifest === null) { console.log('The app is not running. Start it first: bash .claude/skills/verify/whole-app.sh --hold'); process.exit(2); }
const person = manifest.people[who];
if (who !== 'guest' && person === undefined) { console.log(`Nobody is called ${who}. There are: guest, ${Object.keys(manifest.people).join(', ')}`); process.exit(2); }
const steps = file === undefined ? null : (await import(pathToFileURL(resolve(file)).href)).default;

const pictures = join(root, 'packages/web/test-results/look');
mkdirSync(pictures, { recursive: true });

/** Waits until nothing has been asked for and nothing has changed on the page for half a second. Answers what it still waits for after ten. */
async function atRest(page, open) {
  const until = Date.now() + 10_000;
  while (Date.now() < until) {
    const still = await page.evaluate(() => new Promise((done) => {
      const watch = new MutationObserver(() => { end(false); }), timer = setTimeout(() => { end(true); }, 500);
      const end = (answer) => { watch.disconnect(); clearTimeout(timer); done(answer); };
      watch.observe(document, { childList: true, characterData: true, subtree: true });
    })).catch(() => false); // It went on to another address meanwhile.
    if (still && open.size === 0) return [];
  }
  return [...open].map((asked) => `${asked.method()} ${asked.url()}`);
}

const sizes = { computer: { viewport: { width: 1440, height: 900 } }, phone: devices['iPhone 13'] };
const browser = await chromium.launch();

/** Looks once at one size. Answers what it saw, and for how many seconds the app takes no more requests from this person. */
async function look(size, { defaultBrowserType: _engine, ...options }) {
  const context = await browser.newContext({ ...options, timezoneId: 'Europe/London', serviceWorkers: 'block' });
  if (person !== undefined) {
    // The development build's own test sign-in, as the journeys plant it (e2e/journeys/support/stack.ts).
    await context.addInitScript((user) => {
      Object.defineProperty(window, '__OMNITWIN_E2E__', { value: true });
      Object.defineProperty(window, '__OMNITWIN_E2E_LIVE__', { value: true });
      Object.defineProperty(window, '__OMNITWIN_SEED_USER__', { value: user });
    }, { id: person.id, email: person.email, name: person.name, role: person.role, platformRole: 'none', venueId: person.venueId });
  }
  const page = await context.newPage();
  const wrong = [], open = new Set();
  let waiting = [], pause = 0;
  // A live channel stays open for good, so it is no reason to wait.
  page.on('request', (asked) => { if (!['eventsource', 'websocket'].includes(asked.resourceType())) open.add(asked); });
  for (const end of ['requestfinished', 'requestfailed']) page.on(end, (asked) => { open.delete(asked); });
  page.on('pageerror', (error) => wrong.push(`error on the page: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error') wrong.push(`console: ${message.text()}`); });
  page.on('response', (answer) => {
    if (answer.status() >= 400) wrong.push(`${answer.status()} from ${answer.request().method()} ${answer.url()}`);
    if (answer.status() === 429) pause = Math.max(pause, Number(answer.headers()['retry-after'] ?? 60) + 1);
  });
  try {
    await page.goto(WEB + path, { waitUntil: 'load' });
    waiting = await atRest(page, open);
    if (steps !== null) { await steps({ page, size }); waiting = await atRest(page, open); }
  } catch (error) { wrong.push(`the walk stopped: ${error.message}`); }
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 0) wrong.push(`the page is ${wide} px wider than the screen`);
  const picture = join(pictures, `${who}-${path.replace(/[^a-z0-9]+/giu, '-').replace(/^-|-$/gu, '') || 'home'}-${size}.png`);
  await page.screenshot({ path: picture, fullPage: true });
  const seen = [`${size}: ${page.url()} "${await page.title()}"`, `  picture: ${picture}`];
  if (waiting.length > 0) seen.push(`  still waiting after ten seconds for ${waiting.join(', ')}`);
  seen.push(...(wrong.length === 0 ? ['  nothing went wrong'] : [...new Set(wrong)].map((line) => `  ${line}`)));
  await context.close();
  return { seen, bad: wrong.length, pause };
}

let bad = 0;
for (const [size, device] of Object.entries(sizes)) {
  let result = await look(size, device);
  // The app takes only so many requests a minute from one person (packages/api/src/middleware/rate-limits.ts), and looks
  // one after another use them up. That is no fault of the page, so it is looked at again once the minute is over.
  if (result.pause > 0) {
    console.log(`${size}: the app takes no more requests from this person for ${result.pause} s; ${steps === null ? 'looking again after that' : 'the walk may have stopped half way, so start it again after that'}`);
    if (steps === null) { await new Promise((done) => { setTimeout(done, result.pause * 1000); }); result = await look(size, device); }
  }
  for (const line of result.seen) console.log(line);
  bad += result.bad;
}
await browser.close();
process.exit(bad === 0 ? 0 : 1);
