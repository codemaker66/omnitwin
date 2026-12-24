// Opens one page of the running app (whole-app.sh --hold) as a named person, on a computer and on a phone, and says
// what went wrong on it: errors, refused requests, a page wider than the screen. It saves a picture of each.
//
//   node .claude/skills/verify/look.mjs manager /dashboard
//   node .claude/skills/verify/look.mjs guest /plan
//   node .claude/skills/verify/look.mjs manager /diary --do steps.mjs
//
// The people are the made-up staff of the journeys' seed: admin, manager, staff, sales, hallkeeper, client; `guest` is
// somebody not signed in. steps.mjs exports a default async function ({ page, size }) that presses and types as they
// would, and throws when something is not as it should be; the pictures are taken after it.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const { chromium, devices } = createRequire(join(root, 'packages/web/package.json'))('@playwright/test');
const WEB = 'http://127.0.0.1:5183';

const [who, path, flag, file] = process.argv.slice(2);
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
const sizes = { computer: { viewport: { width: 1440, height: 900 } }, phone: devices['iPhone 13'] };
const browser = await chromium.launch();
let bad = 0;
for (const [size, device] of Object.entries(sizes)) {
  const { defaultBrowserType: _engine, ...options } = device;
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
  const wrong = [];
  page.on('pageerror', (error) => wrong.push(`error on the page: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error') wrong.push(`console: ${message.text()}`); });
  page.on('response', (answer) => { if (answer.status() >= 400) wrong.push(`${answer.status()} from ${answer.request().method()} ${answer.url()}`); });
  try {
    await page.goto(WEB + path, { waitUntil: 'load' });
    // Live channels never go quiet, so quiet is waited for only so long.
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
    if (steps !== null) await steps({ page, size });
  } catch (error) { wrong.push(`the walk stopped: ${error.message}`); }
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 0) wrong.push(`the page is ${wide} px wider than the screen`);
  const picture = join(pictures, `${who}-${path.replace(/[^a-z0-9]+/giu, '-').replace(/^-|-$/gu, '') || 'home'}-${size}.png`);
  await page.screenshot({ path: picture, fullPage: true });
  console.log(`${size}: ${page.url()} "${await page.title()}"\n  picture: ${picture}`);
  for (const line of [...new Set(wrong)]) console.log(`  ${line}`);
  if (wrong.length === 0) console.log('  nothing went wrong');
  bad += wrong.length;
  await context.close();
}
await browser.close();
process.exit(bad === 0 ? 0 : 1);
