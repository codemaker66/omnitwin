// The real building through the old and the new passes: every number that reaches the graphics card, at rest and while it is turned.
// The public tour's own model is opened in both sites. In each, what the page hands to the card is written down: the lists that say which corners make a triangle (kind, length, every
// number), the corners themselves (every byte), and for each thing drawn in a frame its list, from where to where, whether its back is drawn, the planes that cut it and where it
// stands. Then both are turned by the same pointer, step by step by the same clock, and each frame is written down again. Nothing may differ.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SIDES, browser, open, out, pixels, realTour, rest, say } from './site.mjs';

const OUT = out('model'), tour = realTour(), wrong = [], began = Date.now(), took = () => `${Math.round((Date.now() - began) / 1000)} s`;
const fail = (line) => { wrong.push(line); say(`  WRONG: ${line}`); };

// ---- what is in the file itself
const text = JSON.parse(tour.model.subarray(20, 20 + tour.model.readUInt32LE(12)).toString('utf8')), count = (list) => JSON.stringify(list.reduce((all, one) => ({ ...all, [one]: (all[one] ?? 0) + 1 }), {}));
const pieces = text.meshes.flatMap((mesh) => mesh.primitives);
say(`the model: ${tour.model.length} bytes, ${text.nodes.length} nodes, ${text.meshes.length} meshes with ${pieces.length} pieces; kinds of piece ${count(pieces.map((one) => one.mode ?? 4))} (4 = triangles); kind of number in their lists ${count(pieces.map((one) => text.accessors[one.indices]?.componentType ?? 'no list'))} (5123 = 16 bits)`);
say(`its nodes: ${text.nodes.filter((one) => one.matrix !== undefined).length} with a matrix of their own, ${text.nodes.filter((one) => one.rotation !== undefined).length} turned, ${text.nodes.filter((one) => one.scale !== undefined).length} scaled, ${text.nodes.filter((one) => one.children !== undefined).length} with children; ${pieces.reduce((all, one) => all + text.accessors[one.indices].count / 3, 0)} triangles; most corners in one piece ${Math.max(...pieces.map((one) => text.accessors[one.attributes.POSITION].count))}`);

// ---- the watcher, in the page before anything else
const watch = () => {
  const proto = WebGL2RenderingContext.prototype, lists = new WeakMap(), listOf = new Map(), nameOf = new WeakMap(), valuesOf = new Map();
  const seen = { frames: [], drawn: 0, index: [], corners: [], later: 0, outside: 0 }; window.__card = seen;
  let setup = null, program = null, culling = false, face = 1029, frame = null, manual = false, queue = [], next = 1e6, clock = 0;
  const hash = (numbers) => { let h = 2166136261; for (let i = 0; i < numbers.length; i += 1) { h ^= numbers[i]; h = Math.imul(h, 16777619); } return h >>> 0; };
  const bits = (values) => hash(new Uint8Array(Float32Array.from(values).buffer)).toString(36);
  const wrap = (name, before) => { const own = proto[name]; proto[name] = function (...given) { const answer = own.apply(this, given); before.call(this, answer, ...given); return answer; }; };
  wrap('bindVertexArray', (_, one) => { setup = one; });
  wrap('useProgram', (_, one) => { program = one; });
  wrap('enable', (_, what) => { if (what === 2884) culling = true; });
  wrap('disable', (_, what) => { if (what === 2884) culling = false; });
  wrap('cullFace', (_, which) => { face = which; });
  wrap('bindBuffer', function (_, target, buffer) { if (target === 34963) listOf.set(setup, buffer); });
  wrap('bufferData', function (_, target, data) {
    if (typeof data !== 'object' || data === null) return;
    if (target === 34963) { const one = { kind: data.constructor.name, length: data.length, hash: hash(data).toString(36) }; lists.set(listOf.get(setup), one); seen.index.push(one); }
    else if (target === 34962) seen.corners.push(`${data.constructor.name} ${data.length} ${hash(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)).toString(36)}`);
  });
  wrap('bufferSubData', () => { seen.later += 1; });
  wrap('getUniformLocation', (place, _, name) => { if (place !== null) nameOf.set(place, name); });
  const value = (place, values) => { const name = nameOf.get(place) ?? ''; if (/^(clippingPlanes|modelViewMatrix|projectionMatrix)/u.test(name)) { if (!valuesOf.has(program)) valuesOf.set(program, {}); valuesOf.get(program)[name.split('[')[0]] = Float32Array.from(values); } };
  wrap('uniform4fv', (_, place, values) => { value(place, values); });
  wrap('uniformMatrix4fv', (_, place, __, values) => { value(place, values); });
  const drew = (mode, from, many, type) => {
    const held = valuesOf.get(program) ?? {}, list = type === undefined ? null : lists.get(listOf.get(setup)), one = [mode, type === undefined ? from : from / (type === 5125 ? 4 : type === 5123 ? 2 : 1), many, list?.hash ?? '-', culling ? face : 'both sides', held.clippingPlanes === undefined ? '-' : bits(held.clippingPlanes), held.modelViewMatrix === undefined ? '-' : bits(held.modelViewMatrix), held.projectionMatrix === undefined ? '-' : bits(held.projectionMatrix)];
    if (frame === null) { seen.outside += 1; return; }
    frame.draws.push(one); if (held.clippingPlanes !== undefined) frame.planes[bits(held.clippingPlanes)] = [...held.clippingPlanes];
  };
  wrap('drawElements', (_, mode, many, type, from) => { drew(mode, from, many, type); });
  wrap('drawElementsInstanced', (_, mode, many, type, from) => { drew(mode, from, many, type); });
  wrap('drawArrays', (_, mode, from, many) => { drew(mode, from, many); });
  wrap('drawArraysInstanced', (_, mode, from, many) => { drew(mode, from, many); });
  // Each turn of the page's clock is one frame. Once it is held, the clock goes on only when it is told to, a sixtieth of a second each time.
  const ask = window.requestAnimationFrame.bind(window), forget = window.cancelAnimationFrame.bind(window);
  const turn = (work, at) => { const outer = frame; frame = { draws: [], planes: {} }; try { work(at); } finally { if (frame.draws.length > 0) { seen.drawn += 1; seen.frames.push(frame); if (seen.frames.length > 3) seen.frames.shift(); } frame = outer; } };
  window.requestAnimationFrame = (work) => { if (!manual) return ask((at) => { turn(work, at); }); next += 1; queue.push([next, work]); return next; };
  window.cancelAnimationFrame = (id) => { queue = queue.filter(([one]) => one !== id); forget(id); };
  // What works by the time of day (a dot that grows under the pointer) goes by the same held clock.
  const time = performance.now.bind(performance); performance.now = () => (manual ? clock : time());
  seen.hold = () => { if (manual) return; clock = time(); manual = true; Element.prototype.releasePointerCapture = () => undefined; Element.prototype.setPointerCapture = () => undefined; };
  seen.step = () => { const now = queue; queue = []; clock += 1000 / 60; const before = seen.drawn; for (const [, work] of now) turn(work, clock); return seen.drawn > before ? seen.frames.at(-1) : null; };
  seen.whole = (one) => hash(new TextEncoder().encode(JSON.stringify(one.draws))).toString(36);
};

/** Opens the building and waits until it is there and nothing more is drawn. */
async function arrive(side, mode, size, code) {
  const at = await open(side, tour, `/tour?mode=${mode}`, size, { still: true, before: watch, code });
  let drawn = -1, quiet = 0; const until = Date.now() + 240_000;
  while (quiet < 6 && Date.now() < until) {
    await at.page.waitForTimeout(500);
    const now = await at.page.evaluate(() => [window.__card.drawn, window.__card.frames.at(-1)?.draws.length ?? 0]);
    quiet = now[0] === drawn && now[1] > 100 ? quiet + 1 : 0; drawn = now[0];
  }
  await rest(at);
  const seen = await at.page.evaluate(() => { const { index, corners, later, outside, frames } = window.__card, last = frames.at(-1) ?? { draws: [], planes: {} }; return { index, corners, later, outside, ...last }; });
  return { at, seen, shot: await at.page.screenshot({ caret: 'hide' }), there: quiet >= 6 };
}
/** One pull of the pointer, from and to in parts of the picture, in twelve steps, then ten more turns of the clock. Each frame is kept as one number, the last one whole. */
const pull = (at, from, to) => at.page.evaluate(([a, b]) => {
  const surface = [...document.querySelectorAll('canvas')].sort((x, y) => y.width * y.height - x.width * x.height)[0], box = surface.getBoundingClientRect(), all = [];
  const give = (name, [x, y], buttons) => { surface.dispatchEvent(new PointerEvent(name, { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: name === 'pointermove' ? -1 : 0, buttons, clientX: box.x + x * box.width, clientY: box.y + y * box.height, bubbles: true, cancelable: true })); };
  const step = () => { const one = window.__card.step(); all.push(one === null ? 'nothing drawn' : window.__card.whole(one)); return one; };
  let last = null; window.__card.hold(); give('pointerdown', a, 1);
  for (let k = 1; k <= 12; k += 1) { give('pointermove', [a[0] + ((b[0] - a[0]) * k) / 12, a[1] + ((b[1] - a[1]) * k) / 12], 1); last = step() ?? last; }
  give('pointerup', b, 0); for (let k = 0; k < 10; k += 1) last = step() ?? last;
  return { all, last };
}, [from, to]);

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function compare(a, b, where) {
  const found = [];
  for (const [what, x, y] of [['the lists of corners', a.index, b.index], ['the corners', a.corners, b.corners], ['what is drawn', a.draws, b.draws], ['the planes', a.planes, b.planes]]) {
    if (x === undefined || same(x, y)) continue;
    const [p, q] = [x, y].map((one) => (Array.isArray(one) ? one : Object.entries(one))), k = p.findIndex((one, i) => !same(one, q[i]));
    found.push(`${what}: ${p.length} before, ${q.length} after, ${p.filter((one, i) => !same(one, q[i])).length} not the same, the first as number ${k}: ${JSON.stringify(p[k])?.slice(0, 200)} -> ${JSON.stringify(q[k])?.slice(0, 200)}`);
  }
  return found.map((line) => `${where}: ${line}`);
}
const PULLS = [[[0.72, 0.5], [0.3, 0.66], 'to the side and low'], [[0.3, 0.4], [0.66, 0.24], 'back and lower still'], [[0.5, 0.3], [0.58, 0.72], 'up, to look from above']];
const inWords = (seen) => { const triangles = seen.draws.filter((one) => one[0] === 4), both = triangles.filter((one) => one[4] === 'both sides'); return `${seen.index.length} lists with ${seen.index.reduce((all, one) => all + one.length / 3, 0)} triangles (${count(seen.index.map((one) => one.kind))}), ${seen.corners.length} sets of corners, ${seen.draws.length} things drawn, ${both.length} of them from both sides with ${both.reduce((all, one) => all + one[2] / 3, 0)} triangles, planes ${Object.values(seen.planes).map((one) => `[${one.map((n) => n.toFixed(3)).join(' ')}]`).join(' ').slice(0, 200) || 'none'}`; };

/** Both sites, or one against what is kept of the other: at rest, then each pull. Gives back what differs. */
const kept = {};
async function look(mode, name, size, pulls, code) {
  const sides = code === undefined ? SIDES : ['after'], both = await Promise.all(sides.map((side) => arrive(side, mode, size, code))), found = [], after = both.at(-1), key = `${mode} ${name}`;
  for (const one of both) { if (!one.there) found.push(`${one.at.side}: the building did not come to rest`); for (const line of one.at.wrong) found.push(`${one.at.side}: ${line}`); }
  if (code === undefined) kept[key] = { seen: both[0].seen, shot: both[0].shot, pulls: [] };
  const before = kept[key];
  found.push(...compare(before.seen, after.seen, 'at rest')); const first = await pixels(before.shot, after.shot); if (first !== null) found.push(`at rest: the picture: ${first.text}`);
  if (code === undefined) { say(`${key}, at rest, before: ${inWords(before.seen)}`); say(`${key}, at rest, after:  ${inWords(after.seen)}`); if (before.seen.later + after.seen.later > 0) say(`  handed over later once more: ${before.seen.later} before, ${after.seen.later} after`); for (const one of both) writeFileSync(join(OUT, `${key}-rest-${one.at.side}.png`.replaceAll(' ', '-')), one.shot); }
  let k = 0;
  for (const [from, to, how] of pulls) {
    const turned = await Promise.all(both.map(async (one) => ({ ...(await pull(one.at, from, to)), shot: await one.at.page.screenshot({ caret: 'hide' }) })));
    if (code === undefined) before.pulls[k] = turned[0];
    const [a, b] = [before.pulls[k], turned.at(-1)], differ = a.all.filter((one, i) => one !== b.all[i]).length, picture = await pixels(a.shot, b.shot);
    if (differ > 0 || a.all.length !== b.all.length) found.push(`pulled ${how}: ${differ} of ${a.all.length} frames are not the same`);
    found.push(...compare(a.last ?? { draws: [], planes: {} }, b.last ?? { draws: [], planes: {} }, `pulled ${how}`)); if (picture !== null) found.push(`pulled ${how}: the picture: ${picture.text}`);
    if (code === undefined) { say(`${key}, pulled ${how}: ${a.all.length} frames, ${new Set(a.all).size} different ones, ${a.all.filter((one) => one === 'nothing drawn').length} empty; ${b.last?.draws.length} things drawn at the end, planes ${Object.values(b.last?.planes ?? {}).map((one) => `[${one.map((n) => n.toFixed(3)).join(' ')}]`).join(' ').slice(0, 200)} | ${took()}`); writeFileSync(join(OUT, `${key}-pull-${k + 1}-after.png`.replaceAll(' ', '-')), b.shot); if (picture !== null) writeFileSync(join(OUT, `${key}-pull-${k + 1}-before.png`.replaceAll(' ', '-')), a.shot); }
    k += 1;
  }
  const planted = after.at.changed, asked = [...new Set(after.at.asked)].sort().join(', ');
  await Promise.all(both.map((one) => one.at.context.close()));
  return { found, planted, asked };
}

for (const [mode, name, size, pulls] of [['dollhouse', '960x640', { width: 960, height: 640 }, PULLS], ['plan', '960x640', { width: 960, height: 640 }, PULLS.slice(0, 1)], ['dollhouse', '390x844', { width: 390, height: 844, touch: true }, []], ['dollhouse', '1440x900', { width: 1440, height: 900 }, []]]) {
  const { found, asked } = await look(mode, name, size, pulls); for (const line of found) fail(`${mode}, ${name}: ${line}`);
  say(`## ${mode}, ${name}: ${found.length === 0 ? 'every number and every dot the same' : `${found.length} differences`} | asked for, beside the site: ${asked} | ${took()}`);
}

say('\n## Mistakes put into the new site by hand: each has to be noticed');
const missed = [];
const PLANTS = [
  ['the two parts of a piece in the other order', { find: 'setIndex\\(\\[\\.\\.\\.(\\w+), \\.\\.\\.(\\w+)\\]\\)', put: 'setIndex([...$2, ...$1])' }],
  // A built script writes another number behind a name that is there twice, so the names are read loosely. The first four below are mistakes that the tests of these files do not notice, neither the old ones nor the new ones.
  ['the torn pieces measured without their own scale', { find: '([\\w$]+)\\.fromBufferAttribute\\(([\\w$]+), ([\\w$]+)\\)\\.applyMatrix4\\((toShellFrame[\\w$]*)\\)', put: '$1.fromBufferAttribute($2, $3)' }],
  ['two corners of a triangle change places', { find: '(open[\\w$]*)\\.push\\(([\\w$]+), ([\\w$]+), ([\\w$]+)\\)', put: '$1.push($2, $4, $3)' }],
  ['the corner points are read one further on', { find: '([\\w$]+)\\[([\\w$]+) \\* 3\\] = x;', put: '$1[$2 * 3] = y;' }],
  ['the picture on a piece is never looked at', { find: '([\\w$]+) !== (?:undefined|void 0) && "map" in [\\w$]+ && [\\w$]+\\.map instanceof [\\w$]+ \\? [\\w$]+\\.map : null', put: 'null' }],
  ['the loose bits measured without their own scale', { find: '([\\w$]+)\\.fromBufferAttribute\\(([\\w$]+), ([\\w$]+)\\)\\.applyMatrix4\\(([\\w$]+)\\.toShellFrame\\)', put: '$1.fromBufferAttribute($2, $3)' }],
  ['no floating crumbs are taken out', { find: 'maxIslandRemovalFraction: 0\\.12', put: 'maxIslandRemovalFraction: 0' }],
  ['a ceiling drawn from below only', { find: 'capMaterial\\.side = [\\w$]+', put: 'capMaterial.side = 0' }],
  ['the planes are copied, so that nothing moves them', { find: '\\.clippingPlanes = \\[\\.\\.\\.planes\\]', put: '.clippingPlanes = planes.map((one) => one.clone())' }],
];
for (let k = 0; k < PLANTS.length; k += 2) await Promise.all(PLANTS.slice(k, k + 2).map(async ([what, code]) => {
  const { found, planted } = await look('dollhouse', '960x640', { width: 960, height: 640 }, PULLS.slice(0, 1), code), right = planted > 0 && found.length > 0;
  say(`${right ? 'NOTICED' : 'NOT NOTICED'}: ${what} | planted ${planted} time(s) | ${found.slice(0, 3).join(' | ').slice(0, 700)} | ${took()}`); if (!right) missed.push(what);
}));
say(`\n# ${wrong.length} things wrong, ${missed.length} planted mistakes missed | ${took()}`);
await browser.close(); process.exit(wrong.length === 0 && missed.length === 0 ? 0 : 1);
