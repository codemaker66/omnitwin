// The tour's plan button, before and after. Every element of the page with its words, its place and every computed value, at nine sizes, at rest, under the pointer, pressed and
// with the keyboard on it, also with strong contrast and with less motion; a picture of each; then what the button does. Only the lines of BY_DESIGN may differ.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SIDES, SITES, bench, browser, ended, madeUpTour, open, out, pixels, rest, say } from './site.mjs';

const OUT = out('hud'), tour = madeUpTour(), wrong = [], fail = (line) => { wrong.push(line); if (planting) return; say(`  WRONG: ${line}`); }, began = Date.now(), took = () => `${Math.round((Date.now() - began) / 1000)} s`;
let planting = false, who = 'between';
// A dot that is off by one step of 255 is a hair: it is kept apart, and one and the same form is opened twice to see whether it shows such hairs beside itself.
const hairs = { between: [], 'the old form beside itself': [], 'the new form beside itself': [] };
const WALK = '/tour?node=scan_028', QUICK = '.vv-twin-quick, .vv-twin-quick *', BUTTON = '.vv-twin-quick-chip';
const SIZES = [[320, 640, true], [360, 740, true], [390, 844, true], [480, 800, true], [481, 800, false], [700, 900, false], [701, 900, false], [844, 390, true], [1440, 900, false]];
// The strip held several buttons once: it stacked them, spaced them, and on a phone scrolled from one to the next.
// Only these very values may take each other's place: a strip that cut nothing off any more, say, would be told.
const BY_DESIGN = {
  'vv-twin-quick': [
    'flex-direction: column -> row', 'align-items: center -> normal', 'align-items: flex-start -> normal', 'row-gap: 8px -> normal', 'column-gap: 8px -> normal',
    'overflow-x: auto -> hidden', 'overflow-inline: auto -> hidden', 'scroll-snap-type: x -> none', 'scrollbar-width: none -> thin',
  ],
  'vv-twin-quick-chip': ['scroll-snap-align: start -> none'],
};
const MEDIA = [['as it is', {}], ['strong contrast', { forcedColors: 'active' }], ['less motion', { reducedMotion: 'reduce' }]];
const STATES = [['at rest', []], ['pointer on it', ['hover']], ['pressed', ['hover', 'active']], ['keyboard on it', ['focus', 'focus-visible']]];

const read = (at) => at.page.evaluate((quick) => {
  const names = [...getComputedStyle(document.documentElement)].sort(), tidy = (text) => text.replace(/\/assets\/([\w.-]+?)-[\w-]{8}(\.\w+)/gu, '/assets/$1$2').replace(/blob:[^"')\s]+/gu, 'blob:');
  const hash = (text) => { let h = 5381; for (let i = 0; i < text.length; i += 1) h = Math.imul(h, 33) ^ text.charCodeAt(i); return String(h >>> 0); };
  return [...document.querySelectorAll('html, body, body *')].filter((one) => !['CANVAS', 'SCRIPT', 'STYLE', 'LINK'].includes(one.tagName)).map((one) => {
    const box = one.getBoundingClientRect(), styles = [null, '::before', '::after'].map((part) => { const style = getComputedStyle(one, part); return names.map((name) => tidy(`${name}: ${style.getPropertyValue(name)}`)); });
    return {
      name: `${one.tagName.toLowerCase()}.${(one.getAttribute('class') ?? '').split(' ')[0]}`, attributes: tidy([...one.attributes].map((a) => `${a.name}="${a.value}"`).sort().join(' ')),
      words: [...one.childNodes].filter((node) => node.nodeType === 3).map((node) => node.data).join('|'), place: [box.x, box.y, box.width, box.height].map((n) => n.toFixed(2)).join(' '),
      style: one.matches(quick) ? styles : hash(styles.flat().join('\n')),
    };
  });
}, QUICK);
const designed = new Map();
function compare(a, b, label, at) {
  const found = [];
  if (a.length !== b.length) found.push(`${a.length} elements before and ${b.length} after`);
  for (let i = 0; i < Math.min(a.length, b.length) && found.length < 12; i += 1) {
    for (const key of ['name', 'attributes', 'words', 'place']) if (a[i][key] !== b[i][key]) found.push(`${a[i].name}, ${key}: ${a[i][key].slice(0, 160)} -> ${b[i][key].slice(0, 160)}`);
    if (typeof a[i].style === 'string' || typeof b[i].style === 'string') { if (a[i].style !== b[i].style) found.push(`${a[i].name}: its computed style`); continue; }
    a[i].style.forEach((lines, part) => lines.forEach((line, k) => {
      const other = b[i].style[part][k]; if (line === other) return;
      const change = `${line} -> ${(other ?? '-').slice(line.indexOf(':') + 2)}`, what = `${a[i].name}${['', '::before', '::after'][part]} ${change}`;
      if (part === 0 && (BY_DESIGN[a[i].name.split('.')[1]] ?? []).includes(change)) designed.set(what, [...(designed.get(what) ?? []), at]); else found.push(what);
    }));
  }
  for (const line of found) fail(`${label}: ${line}`);
  return found.length;
}
async function forced(at, states) {
  if (at.cdp === undefined) {   // the button is looked up once: asked for anew it gets another number, and the state forced on the old one would stay
    at.cdp = await at.context.newCDPSession(at.page); await at.cdp.send('DOM.enable'); await at.cdp.send('CSS.enable');
    const { root } = await at.cdp.send('DOM.getDocument', { depth: 0 }); at.button = (await at.cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: BUTTON })).nodeId;
    if (at.button === 0) throw new Error(`no button on the page ${at.side}`);
  }
  await at.cdp.send('CSS.forcePseudoState', { nodeId: at.button, forcedPseudoClasses: states });
  await ended(at);
}
async function arrived(at) {
  await at.page.getByTestId('twin-node-label').waitFor({ state: 'visible', timeout: 60_000 });
  await at.page.waitForFunction(() => document.querySelectorAll('[data-testid="twin-load-shimmer"]').length === 0, null, { timeout: 60_000 });
  await rest(at);
}
/** What lies under the strip, point by point, and the order in which the keyboard meets the page. */
const under = (at) => at.page.evaluate((button) => {
  const rail = document.querySelector(button)?.parentElement; if (!rail) return ['no strip'];
  const box = rail.getBoundingClientRect(), all = [];
  for (let y = 0; y < 5; y += 1) for (let x = 0; x < 13; x += 1) { const hit = document.elementFromPoint(box.x + ((x + 0.5) * box.width) / 13, box.y + ((y + 0.5) * box.height) / 5); all.push(hit?.closest(button) ? 'button' : `${hit?.tagName.toLowerCase() ?? '-'}.${hit?.getAttribute('class')?.split(' ')[0] ?? ''}`); }
  return all;
}, BUTTON);
async function order(at) {
  const met = [];
  for (let k = 0; k < 60; k += 1) {
    await at.page.keyboard.press('Tab');
    const now = await at.page.evaluate(() => { const one = document.activeElement; return one === null || one === document.body ? 'the page' : `${one.tagName.toLowerCase()} ${one.getAttribute('data-testid') ?? ''} "${(one.getAttribute('aria-label') ?? one.textContent ?? '').trim().slice(0, 50)}"`; });
    if (met.includes(now) && k > 0) break; met.push(now);
  }
  return met;
}
const label = (at) => at.page.evaluate(() => { const one = document.querySelector('.vv-twin-quick-label'), strip = document.querySelector('.vv-twin-quick'); return one === null ? null : { needs: one.scrollWidth, has: one.clientWidth, strip: `${strip.scrollWidth} of ${strip.clientWidth}` }; });
const entrance = () => { window.__entrance = []; new MutationObserver(() => { for (const one of document.querySelectorAll('.vv-twin-quick-chip')) if (!one.hasAttribute('data-seen-arriving')) { one.setAttribute('data-seen-arriving', ''); window.__entrance.push(one.getAnimations().map((a) => ({ name: a.animationName, timing: a.effect.getTiming(), frames: a.effect.getKeyframes() }))); } }).observe(document, { childList: true, subtree: true }); };

const tally = { elements: 0, looks: 0, pictures: 0 }, moved = new Map();
async function size([width, height, touch], plant, sides = SIDES) {
  const name = `${width}x${height}`, main = who === 'between', pair = await Promise.all(sides.map((side) => open(side, tour, WALK, { width, height, touch }, { before: entrance, ...(side === 'after' ? plant : undefined) })));
  await Promise.all(pair.map(arrived));
  const noticed = new Set();
  if (plant === undefined) {
    const [a, b] = await Promise.all(pair.map(async (at) => JSON.stringify({ arriving: await at.page.evaluate(() => window.__entrance), under: await under(at), label: await label(at), spoken: await at.page.locator('body').ariaSnapshot() })));
    if (a !== b) { const [x, y] = [JSON.parse(a), JSON.parse(b)]; for (const key of Object.keys(x)) if (JSON.stringify(x[key]) !== JSON.stringify(y[key])) fail(`${name}, ${key}: ${JSON.stringify(x[key]).slice(0, 500)} -> ${JSON.stringify(y[key]).slice(0, 500)}`); }
    const one = JSON.parse(b); if (main) say(`${name}: arrives ${one.arriving.length} time(s) with ${one.arriving.map((all) => all.map((a) => `${a.name} ${a.timing.duration} ms after ${a.timing.delay}`).join(', ') || 'no movement').join(' | ')}; under its strip: ${[...new Set(one.under)].map((what) => `${what} ${one.under.filter((other) => other === what).length}`).join(', ')} of ${one.under.length} points; its words need ${one.label?.needs} and have ${one.label?.has}; the strip holds ${one.label?.strip}`);
  }
  await Promise.all(pair.map((at) => at.page.addStyleTag({ content: 'canvas{visibility:hidden!important}' })));
  const icon = await pair[1].page.evaluate((button) => { const box = document.querySelector(`${button} svg`)?.getBoundingClientRect(); return box === undefined ? null : [Math.floor(box.x), Math.floor(box.y), Math.ceil(box.right), Math.ceil(box.bottom)]; }, BUTTON);
  for (const [medium, media] of MEDIA) {
    await Promise.all(pair.map(async (at) => { await at.page.emulateMedia({ forcedColors: media.forcedColors ?? 'none', reducedMotion: media.reducedMotion ?? 'no-preference' }); await rest(at); }));
    let plain = null;
    for (const [state, states] of STATES) {
      const [a, b] = await Promise.all(pair.map(async (at) => { await forced(at, states); return { page: await read(at), shot: await at.page.screenshot({ caret: 'hide' }) }; }));
      const where = `${name}, ${medium}, ${state}`, before = wrong.length, diff = await pixels(a.shot, b.shot);
      compare(a.page, b.page, where, `${name}${medium === 'as it is' ? '' : `, ${medium}`}`);
      if (diff !== null && diff.most === 1) { if (!planting) hairs[who].push({ n: diff.n, where, text: diff.text, inside: icon !== null && diff.box[0] >= icon[0] && diff.box[1] >= icon[1] && diff.box[2] <= icon[2] && diff.box[3] <= icon[3] }); }
      else if (diff !== null) fail(`${where}: the picture: ${diff.text}`);
      if (wrong.length > before) noticed.add(`${medium}, ${state}`);
      const button = JSON.stringify(b.page.find((one) => one.name === 'button.vv-twin-quick-chip')?.style); plain ??= button;
      if (main && states.length > 0 && button !== plain) moved.set(`${medium}, ${state}`, (moved.get(`${medium}, ${state}`) ?? 0) + 1);   // a state that changes nothing was perhaps never forced
      if (main) { tally.elements += a.page.length; tally.looks += 1; if (diff === null) tally.pictures += 1; }
      if (main && plant === undefined && (diff !== null || (medium !== 'less motion' && state !== 'pressed' && [320, 390, 1440].includes(width)))) { writeFileSync(join(OUT, `${name}-${medium}-${state}-after.png`.replaceAll(' ', '-')), b.shot); if (diff !== null) writeFileSync(join(OUT, `${name}-${medium}-${state}-before.png`.replaceAll(' ', '-')), a.shot); }
    }
  }
  for (const at of pair) for (const line of at.wrong) fail(`${name}, ${at.side}: ${line}`);
  const fetched = pair.map((at) => [at.files.size, [...at.files.values()].reduce((all, one) => all + one, 0)]), [asksA, asksB] = pair.map((at) => [...new Set(at.asked)].sort().join(', '));
  if (plant === undefined) { if (fetched[1][0] > fetched[0][0] || fetched[1][1] > fetched[0][1]) fail(`${name}: the page fetches more than before: ${JSON.stringify(fetched)}`); if (asksA !== asksB) fail(`${name}: asked for ${asksA} before and ${asksB} after`); if (main && width === 1440) say(`opening the tour fetches ${fetched[0][0]} files with ${fetched[0][1]} bytes before, ${fetched[1][0]} with ${fetched[1][1]} after; beside the site: ${asksB}`); }
  const changed = pair.map((at) => at.changed);
  await Promise.all(pair.map((at) => at.context.close()));
  return { noticed, changed };
}

for (const one of SIZES) { const before = wrong.length; await size(one); say(`## ${one[0]}x${one[1]}${one[2] ? ', a phone' : ''}: ${wrong.length - before} wrong | ${took()}`); }

say(`\nthe button changed when its state was forced: ${[...moved].map(([state, n]) => `${state} ${n}`).join(', ')}, of ${SIZES.length} sizes each`);
for (const state of ['pointer on it', 'pressed', 'keyboard on it']) if ((moved.get(`as it is, ${state}`) ?? 0) !== SIZES.length) fail(`"${state}" changed nothing on the button at some size: was it forced at all?`);
say('\n## One and the same form opened twice: what differs by itself');
for (const [name, side] of [['the old form beside itself', 'before'], ['the new form beside itself', 'after']]) { who = name; for (const one of SIZES) await size(one, undefined, [side, side]); }
who = 'between';
for (const [name, all] of Object.entries(hairs)) say(`${name}: ${all.length} of ${SIZES.length * MEDIA.length * STATES.length} pictures have dots that are off by one step of 255, at most ${Math.max(0, ...all.map((one) => one.n))} dots; in ${all.filter((one) => one.inside).length} of them every such dot lies in the button's small drawing`);
for (const [name, all] of Object.entries(hairs)) for (const one of all.filter((each) => !each.inside)) say(`  ${name}, outside the small drawing: ${one.where}: ${one.text}`);
if (hairs.between.length > 0 && Object.entries(hairs).every(([name, all]) => name === 'between' || all.length === 0)) fail('hairs between the two forms, and none of either form beside itself');
if (hairs.between.some((one) => !one.inside)) fail('a hair between the two forms outside the small drawing');
say(took());
say('\n## What the button does');
for (const [width, height, touch] of [[1440, 900, false], [390, 844, true]]) {
  const orders = await Promise.all(SIDES.map(async (side) => { const at = await open(side, tour, WALK, { width, height, touch }); await arrived(at); const met = await order(at); await at.context.close(); return met; }));
  if (JSON.stringify(orders[0]) !== JSON.stringify(orders[1])) fail(`${width}: the keyboard's way: ${orders[0].join(' / ')} -> ${orders[1].join(' / ')}`);
  say(`${width}: the keyboard meets ${orders[1].length} places, the button as number ${orders[1].findIndex((one) => one.includes('twin-quick-plan')) + 1}`);
  for (const how of [touch ? 'finger' : 'mouse', 'Enter', 'Space']) {
    const ends = await Promise.all(SIDES.map(async (side) => {
      const at = await open(side, tour, WALK, { width, height, touch }); await arrived(at);
      const button = at.page.getByTestId('twin-quick-plan');
      if (how === 'mouse') await button.click(); else if (how === 'finger') await button.tap(); else { for (let k = 0; k < 60 && !(await button.evaluate((one) => one === document.activeElement)); k += 1) await at.page.keyboard.press('Tab'); await at.page.keyboard.press(how); }
      await at.page.waitForURL(/mode=plan/u, { timeout: 20_000 }).catch(() => undefined); await rest(at);
      await at.page.addStyleTag({ content: 'canvas{visibility:hidden!important}' });
      const end = { address: await at.page.evaluate(() => location.pathname + location.search), strips: await at.page.locator('.vv-twin-quick').count(), chosen: await at.page.locator('[role=radio][aria-checked=true]').allInnerTexts(), focus: await at.page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName), page: await read(at), shot: await at.page.screenshot({ caret: 'hide' }), wrong: at.wrong };
      await at.context.close(); return end;
    }));
    const [a, b] = ends, say2 = (one) => `${one.address}, ${one.strips} strips, chosen ${one.chosen.join(',')}, focus on ${one.focus}`;
    if (say2(a) !== say2(b)) fail(`${width}, ${how}: ${say2(a)} -> ${say2(b)}`);
    if (!/mode=plan/u.test(b.address) || b.strips !== 0) fail(`${width}, ${how}: the button did not lead to the plan: ${say2(b)}`);
    compare(a.page, b.page, `${width}, after ${how}`, `${width}, the plan`);
    const diff = await pixels(a.shot, b.shot); if (diff !== null) fail(`${width}, after ${how}: the picture: ${diff.text}`);
    for (const one of ends) for (const line of one.wrong) fail(`${width}, after ${how}: ${line}`);
    say(`${width}, ${how}: ${say2(b)} | ${took()}`);
  }
}
for (const mode of ['dollhouse', 'plan']) for (const [width, height, touch] of [[1440, 900, false], [390, 844, true]]) {
  const both = await Promise.all(SIDES.map(async (side) => { const at = await open(side, tour, `/tour?node=scan_028&mode=${mode}`, { width, height, touch }); await rest(at); await at.page.addStyleTag({ content: 'canvas{visibility:hidden!important}' }); const one = { page: await read(at), shot: await at.page.screenshot({ caret: 'hide' }), strips: await at.page.locator('.vv-twin-quick').count() }; await at.context.close(); return one; }));
  compare(both[0].page, both[1].page, `${width}, opened in ${mode}`, mode); const diff = await pixels(both[0].shot, both[1].shot); if (diff !== null) fail(`${width}, opened in ${mode}: the picture: ${diff.text}`);
  say(`${width}, opened in ${mode}: ${both[1].page.length} elements, ${both[1].strips} strips of the button`);
}

say('\n## The style sheets and the files');
const sheets = (side) => readdirSync(join(SITES[side], 'assets')).filter((name) => name.endsWith('.css')).map((name) => readFileSync(join(SITES[side], 'assets', name), 'utf8').replace(/\/assets\/([\w.-]+?)-[\w-]{8}(\.\w+)/gu, '/assets/$1$2'));
const rules = (side) => bench.evaluate((texts) => {
  const all = [], walk = (list, inside) => { for (const rule of list) { if (rule.cssRules !== undefined && !(rule instanceof CSSStyleRule) && !(rule instanceof CSSKeyframesRule)) walk(rule.cssRules, [...inside, rule.conditionText ?? rule.name ?? rule.cssText.split('{')[0].trim()]); else all.push([...inside, rule.cssText].join(' > ')); } };
  for (const text of texts) { const sheet = new CSSStyleSheet(); sheet.replaceSync(text); walk(sheet.cssRules, []); } return all;
}, sheets(side));
const [were, are] = [await rules('before'), await rules('after')], left = [...are], gone = were.filter((rule) => { const k = left.indexOf(rule); if (k < 0) return true; left.splice(k, 1); return false; });
say(`${were.length} rules before, ${are.length} after; ${gone.length} only before, ${left.length} only after`);
for (const [what, list] of [['only before', gone], ['only after', left]]) for (const rule of list) { say(`  ${what}: ${rule.slice(0, 400)}`); if (!rule.includes('vv-twin-quick')) fail(`a rule of something else, ${what}: ${rule.slice(0, 200)}`); }
const files = (side) => { const all = new Map(), walk = (folder) => { for (const one of readdirSync(join(SITES[side], folder), { withFileTypes: true })) { const path = `${folder}/${one.name}`; if (one.isDirectory()) walk(path); else { const name = path.replace(/-[\w-]{8}(\.\w+)$/u, '$1'); all.set(name, [...(all.get(name) ?? []), statSync(join(SITES[side], path)).size]); } } }; walk(''); return all; };
const [had, has] = [files('before'), files('after')], sum = (all) => [...all.values()].flat().reduce((x, y) => x + y, 0);
say(`${[...had.values()].flat().length} files with ${sum(had)} bytes before, ${[...has.values()].flat().length} with ${sum(has)} after`);
for (const name of new Set([...had.keys(), ...has.keys()])) { const [a, b] = [had, has].map((all) => JSON.stringify([...(all.get(name) ?? [])].sort())); if (a !== b) say(`  ${name}: ${a} -> ${b}`); }

say('\n## What differs by design');
for (const [what, where] of [...designed].sort()) say(`  ${what} | ${[...new Set(where)].length} looks: ${[...new Set(where)].slice(0, 12).join('; ')}`);

say('\n## Five small differences put into the new site by hand: each has to be noticed');
const real = wrong.length, missed = []; planting = true;
for (const [what, one, plant, where] of [
  ['the button a dot narrower at its left', SIZES[8], { style: '.vv-twin-quick-chip{padding-left:13px}' }, 'as it is, at rest'],
  ['the keyboard ring one dot nearer', SIZES[2], { style: '.vv-twin-quick-chip:focus-visible{outline-offset:-3px}' }, 'as it is, keyboard on it'],
  ['the strip keeps its fade in strong contrast', SIZES[0], { style: '@media (forced-colors:active){.vv-twin-quick{mask-image:linear-gradient(90deg,#000,transparent)}}' }, 'strong contrast, at rest'],
  ['the strip on a phone cuts nothing off any more', SIZES[2], { style: '@media (max-width:480px){.vv-twin-quick{overflow:visible}}' }, 'as it is, at rest'],
  ['another word on the button', SIZES[4], { code: { find: '"See the plan"', put: '"See the plans"' } }, 'as it is, at rest'],
]) {
  const { noticed, changed } = await size(one, plant), right = noticed.has(where) && (plant.code === undefined || changed[1] > 0);
  say(`${right ? 'NOTICED' : 'NOT NOTICED'}: ${what} | ${[...noticed].join('; ').slice(0, 300)}${plant.code === undefined ? '' : ` | planted ${changed[1]} time(s)`}`); if (!right) missed.push(what);
}
say(`\n# ${tally.looks} looks at ${tally.elements} elements (the planted ones too); ${tally.pictures} pictures the same to the dot; ${real} things wrong; ${missed.length} planted differences missed | ${took()}`);
for (const line of wrong.slice(0, Math.min(real, 40))) say(`  ${line.slice(0, 600)}`);
await browser.close(); process.exit(real === 0 && missed.length === 0 ? 0 : 1);
