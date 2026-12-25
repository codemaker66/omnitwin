/** Put in before the page's own scripts. Counts and times. Draw calls are counted and not sent on, so that the processor time is the page's own and not a software drawing's. */
export function pageSide({ noDraw, hardware }) {
  const lab = { raf: 0, frames: [], timers: 0, draws: 0, triangles: 0, moves: 0, noDraw, made: {}, gone: {}, long: [], refs: [], bytes: { Buffer: 0, Texture: 0, Renderbuffer: 0 }, says: [] };
  window.__lab = lab; lab.now = {};
  // Each pass of a frame: how often, draw calls, triangles, milliseconds.
  window.__pass = (name, run) => { const d = lab.draws, n = lab.triangles, t = performance.now(); try { return run(); } finally { const p = (lab.now[name] ??= [0, 0, 0, 0]); p[0] += 1; p[1] += lab.draws - d; p[2] += Math.round(lab.triangles - n); p[3] += performance.now() - t; } };
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) => raf((stamp) => { lab.raf += 1; const t = performance.now(), d = lab.draws; lab.now = {}; try { callback(stamp); } finally { if (lab.frames.length < 20000) lab.frames.push([Math.round(t * 10) / 10, Math.round((performance.now() - t) * 100) / 100, lab.draws - d, lab.draws > d ? lab.now : null]); lab.now = {}; } });
  const later = window.setTimeout.bind(window);
  window.setTimeout = (callback, ms, ...rest) => later(typeof callback === "function" ? (...a) => { lab.timers += 1; callback(...a); } : callback, ms, ...rest);
  const every = window.setInterval.bind(window);
  window.setInterval = (callback, ms, ...rest) => every(typeof callback === "function" ? (...a) => { lab.timers += 1; callback(...a); } : callback, ms, ...rest);
  window.addEventListener("pointermove", () => { lab.moves += 1; }, { capture: true, passive: true });
  try { new PerformanceObserver((list) => { for (const e of list.getEntries()) lab.long.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: "longtask", buffered: true }); } catch { /* not here */ }
  const gl = globalThis.WebGL2RenderingContext?.prototype; if (!gl) return;
  if (hardware) {
    // The planner turns its better pictures off when the browser draws in software. This machine has no graphics card: it is told it has one, so that the code of a real visitor runs.
    const ask = gl.getParameter; gl.getParameter = function (what) { return what === 37446 ? "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)" : what === 37445 ? "Google Inc. (NVIDIA)" : ask.call(this, what); };
  }
  const real = {}; for (const [name, at] of [["drawArrays", 2], ["drawElements", 1], ["drawArraysInstanced", 2], ["drawElementsInstanced", 1], ["drawRangeElements", 3]]) { real[name] = gl[name]; const many = name === "drawArraysInstanced" ? 3 : name === "drawElementsInstanced" ? 4 : -1; gl[name] = function (...a) { lab.draws += 1; lab.triangles += a[at] / 3 * (many < 0 ? 1 : a[many]); return lab.noDraw ? undefined : real[name].apply(this, a); }; }
  for (const name of ["clear", "clearBufferfv", "clearBufferfi", "clearBufferiv", "clearBufferuiv", "blitFramebuffer", "generateMipmap"]) { const send = gl[name]; gl[name] = function (...a) { return lab.noDraw ? undefined : send.apply(this, a); }; }
  for (const what of ["Texture", "Buffer", "Program", "Shader", "Framebuffer", "Renderbuffer", "VertexArray"]) {
    const make = gl[`create${what}`], kill = gl[`delete${what}`];
    gl[`create${what}`] = function (...a) { lab.made[what] = (lab.made[what] ?? 0) + 1; return make.apply(this, a); };
    gl[`delete${what}`] = function (...a) { if (a[0]) { lab.gone[what] = (lab.gone[what] ?? 0) + 1; } return kill.apply(this, a); };
  }
  const context = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...a) { const got = context.call(this, kind, ...a); if (got !== null && kind !== "2d" && !lab.refs.some(([, r]) => r.deref() === got)) lab.refs.push([kind, new WeakRef(got)]); return got; };
  lab.contexts = () => lab.refs.filter(([, r]) => { const g = r.deref(); return g !== undefined && !(g.isContextLost?.()); }).length;

  // The planner's own insides, read through the two lines that the server opened.
  const inside = () => window.__studio.__in;
  lab.ready = () => { const s = window.__studio, busy = document.getElementById("busy"); return !!s && !!busy && busy.hidden && !!inside().grand.ready && inside().grand.t >= 1; };
  lab.state = () => ({ ...inside().state(), chosen: inside().state().chosen.length, weather: undefined, items: inside().grand.layout?.length ?? 0, linked: inside().grand.linked, info: { ...inside().gfx.gl.info.memory, programs: inside().gfx.gl.info.programs?.length }, scene: (() => { let n = 0; inside().scene.traverse(() => { n += 1; }); return n; })() });
  lab.quiet = () => { const s = inside().state(); return !s.waiting; };
  const client = (v) => { const { cam, project } = inside(); const box = document.getElementById("stage").getBoundingClientRect(); const p = v.clone().project(cam); return { x: box.left + box.width * (1 + p.x) / 2, y: box.top + box.height * (1 - p.y) / 2, ok: typeof project === "function" }; };
  /** Where a piece can be pressed: a point of it that the planner's own hit test answers with this piece. */
  lab.where = (i) => {
    const { grand, V, setRay, hit } = inside(); const item = grand.layout[i]; const top = item.category === "table" ? .98 : .5;
    for (const [u, up] of [[0, top], [0, .9], [.12, top], [-.12, top], [0, .3]]) {
      const at = client(V(item.x + u, grand.floor + (item.y ?? 0) + item.height * item.scale * up, item.z)); if (!(at.x > 0 && at.y > 0 && at.x < innerWidth && at.y < innerHeight)) continue;
      if (document.elementFromPoint(at.x, at.y)?.id !== "stage") continue;
      setRay({ clientX: at.x, clientY: at.y }); const got = hit(); if (got === i || (got !== null && typeof got === "object" && got.seat !== undefined && got.index === i)) return { x: at.x, y: at.y }; // a lamp or a curtain has no seat
    }
    return null;
  };
  /** The point on the screen to let go at, so that the piece held at `from` ends dx, dz metres away. */
  lab.away = (i, from, dx, dz) => { const { grand, V, setRay, onPlane } = inside(); const item = grand.layout[i]; const size = item.height * item.scale; const height = (item.y ?? 0) + Math.max(.015, Math.min(size * .956, item.category === "chair" ? size * .53 : .88)); setRay({ clientX: from.x, clientY: from.y }); const p = onPlane(height); return client(V(p.x + dx, height, p.z + dz)); };
  /** A piece that can be pressed and has room to stand 16 cm away: the one nearest the middle of the view. */
  lab.movable = async (kind) => {
    const { obstruction } = await import("/placement.js"); const layout = inside().grand.layout; const best = [];
    for (let i = 0; i < layout.length; i += 1) { if (kind && layout[i].category !== kind) continue; const at = lab.where(i); if (at === null) continue; best.push([Math.hypot(at.x - innerWidth / 2, at.y - innerHeight / 2), i, at]); }
    best.sort((a, b) => a[0] - b[0]);
    for (const [, i, at] of best.slice(0, 60)) for (const [dx, dz] of [[0, -.16], [0, .16], [.16, 0], [-.16, 0]]) if (!obstruction(layout, i, { ...layout[i], x: layout[i].x + dx, z: layout[i].z + dz })) return { i, at, dx, dz, pressable: best.length };
    return null;
  };
  lab.half = () => { const layout = inside().grand.layout; const ids = layout.flatMap((p, i) => (p.x < 0 ? [i] : [])); const grip = ids.map((i) => [i, lab.where(i)]).filter(([, at]) => at !== null).sort((a, b) => Math.hypot(a[1].x - innerWidth / 2, a[1].y - innerHeight / 2) - Math.hypot(b[1].x - innerWidth / 2, b[1].y - innerHeight / 2))[0]; if (!grip) return null; inside().select(grip[0], ids); return { i: grip[0], at: grip[1], dx: 0, dz: -.16, chosen: inside().state().chosen.length }; };
  lab.place = (i) => { const p = inside().grand.layout[i]; return [Math.round(p.x * 1000) / 1000, Math.round(p.z * 1000) / 1000]; };
  /** A bare place on the floor (the way in front of the main doors is always kept clear) and the far corner of the pieces. */
  lab.floor = () => { const { V, grand, setRay, hit } = inside(); for (let z = 4.9; z > .7; z -= .3) for (const x of [0, .6, -.6, 1, -1]) { const at = client(V(x, grand.floor + .025, z)); if (document.elementFromPoint(at.x, at.y)?.id !== "stage") continue; setRay({ clientX: at.x, clientY: at.y }); if (hit() === -1) return { from: at, to: client(V(-9.9, grand.floor + .025, -4.9)) }; } return null; };
}
/** Put in after the counters, only where memory is weighed (it makes every upload slower): the bytes of shapes, pictures and drawing targets, worked out from what the page asks for. */
export function weighGL() {
  const lab = window.__lab; lab.bytes = { Buffer: 0, Texture: 0, Renderbuffer: 0 }; const gl = globalThis.WebGL2RenderingContext?.prototype; if (!gl) return;
  const sizes = new WeakMap();
  for (const what of ["Buffer", "Texture", "Renderbuffer"]) { const kill = gl[`delete${what}`]; gl[`delete${what}`] = function (...a) { const had = a[0] ? sizes.get(a[0]) : 0; if (had) { lab.bytes[what] -= had; sizes.delete(a[0]); } return kill.apply(this, a); }; }
  const each = { 0x8229: 1, 0x822b: 2, 0x8051: 3, 0x8c41: 4, 0x8058: 4, 0x8c43: 4, 0x881a: 8, 0x8814: 16, 0x822d: 2, 0x822e: 4, 0x822f: 4, 0x8230: 8, 0x8c3a: 4, 0x8c3d: 4, 0x81a5: 2, 0x81a6: 4, 0x8cac: 4, 0x88f0: 4, 0x8cad: 8 };
  const put = (kind, thing, bytes, add) => { if (!thing) return; const had = sizes.get(thing) ?? 0; const now = add ? had + bytes : bytes; lab.bytes[kind] += now - had; sizes.set(thing, now); };
  const bound = (c, target) => c.getParameter({ 0x0de1: 0x8069, 0x806f: 0x806a, 0x8513: 0x8514, 0x8c1a: 0x8c1d }[target >= 0x8515 && target <= 0x851a ? 0x8513 : target] ?? 0x8069);
  const wrap = (name, note) => { const send = gl[name]; gl[name] = function (...a) { try { note(this, a); } catch { /* only a count */ } return send.apply(this, a); }; };
  const buffer = { 0x8892: 0x8894, 0x8893: 0x8895, 0x8a11: 0x8a28, 0x88eb: 0x88ed, 0x88ec: 0x88ef };
  wrap("bufferData", (c, a) => put("Buffer", c.getParameter(buffer[a[0]] ?? 0x8894), typeof a[1] === "number" ? a[1] : a[4] ? a[4] * (a[1].BYTES_PER_ELEMENT ?? 1) : a[1]?.byteLength ?? 0));
  const chain = (levels, w, h, d, b) => { let n = 0; for (let l = 0; l < levels; l += 1) n += Math.max(1, w >> l) * Math.max(1, h >> l) * d * b; return n; };
  wrap("texStorage2D", (c, a) => put("Texture", bound(c, a[0]), chain(a[1], a[3], a[4], a[0] === 0x8513 ? 6 : 1, each[a[2]] ?? 4)));
  wrap("texStorage3D", (c, a) => put("Texture", bound(c, a[0]), chain(a[1], a[3], a[4], a[5], each[a[2]] ?? 4)));
  wrap("texImage2D", (c, a) => { const big = a.length >= 9; const s = a.at(-1); const w = big ? a[3] : s?.naturalWidth ?? s?.videoWidth ?? s?.width ?? 0, h = big ? a[4] : s?.naturalHeight ?? s?.videoHeight ?? s?.height ?? 0; put("Texture", bound(c, a[0]), w * h * (each[a[2]] ?? 4), a[1] > 0 || (a[0] > 0x8515 && a[0] <= 0x851a)); });
  wrap("renderbufferStorage", (c, a) => put("Renderbuffer", c.getParameter(0x8ca7), a[2] * a[3] * (each[a[1]] ?? 4)));
  wrap("renderbufferStorageMultisample", (c, a) => put("Renderbuffer", c.getParameter(0x8ca7), Math.max(1, a[1]) * a[3] * a[4] * (each[a[2]] ?? 4)));
}
