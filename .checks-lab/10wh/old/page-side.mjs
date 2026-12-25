/** Put in before the page's own scripts. Counts and times; draws nothing on the graphics card while `noDraw` is set, so that the clock sees our scripts alone. */
export function pageSide({ noDraw }) {
  const lab = { commits: 0, sceneCommits: 0, rendered: 0, counting: false, names: {}, raf: 0, rafMs: 0, frames: 0, drawCalls: 0, moves: 0, noDraw, timers: 0, made: {}, gone: {}, refs: [], posts: [], long: [] };
  window.__lab = lab;
  const weigh = (fiber) => {
    // Every component that ran in this commit: React marks it (flag 1); a child list that was kept is not entered.
    for (let one = fiber; one !== null; one = one.sibling) {
      const before = one.alternate;
      if ((one.flags & 1) !== 0 && (one.tag === 0 || one.tag === 1 || one.tag === 11 || one.tag === 14 || one.tag === 15)) {
        lab.rendered += 1;
        const type = one.tag === 11 ? one.type?.render : one.tag === 14 ? one.type?.type : one.type;
        const name = type?.displayName ?? type?.name ?? "?";
        lab.names[name] = (lab.names[name] ?? 0) + 1;
      }
      if (one.child !== null && (before === null || before.child !== one.child)) weigh(one.child);
    }
  };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { isDisabled: false, supportsFiber: true, renderers: new Map(),
    inject(renderer) { const id = this.renderers.size + 1; this.renderers.set(id, renderer); return id; },
    onCommitFiberRoot(_id, root) {
      const box = root?.containerInfo;
      const scene = box && typeof box.getState === "function" && box.getState().scene;
      if (scene) { if (window.__r3f !== box) { window.__r3f = box; lab.refs.push(["scene", new WeakRef(scene)]); } lab.sceneCommits += 1; } else lab.commits += 1;
      if (lab.counting && root.current?.child) weigh(root.current.child);
    },
    onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, checkDCE() {} };
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) => raf((stamp) => { lab.raf += 1; const t = performance.now(); try { callback(stamp); } finally { lab.rafMs += performance.now() - t; } });
  const later = window.setTimeout.bind(window);
  window.setTimeout = (callback, ms, ...rest) => later(typeof callback === "function" ? (...a) => { lab.timers += 1; callback(...a); } : callback, ms, ...rest);
  const every = window.setInterval.bind(window);
  window.setInterval = (callback, ms, ...rest) => every(typeof callback === "function" ? (...a) => { lab.timers += 1; callback(...a); } : callback, ms, ...rest);
  window.addEventListener("pointermove", () => { lab.moves += 1; }, { capture: true, passive: true });
  try { new PerformanceObserver((list) => { for (const e of list.getEntries()) lab.long.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: "longtask", buffered: true }); } catch { /* not here */ }
  const post = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET");
    const row = { url: url.replace(/^https?:\/\/[^/]+/u, ""), method, sent: typeof init?.body === "string" ? init.body.length : 0, from: performance.now() };
    lab.posts.push(row);
    const answer = await post(input, init);
    row.status = answer.status; row.to = performance.now();
    return answer;
  };
  const tally = (proto, make, kill, name) => {
    if (proto === undefined) return;
    const m = proto[make]; if (typeof m === "function") proto[make] = function (...a) { lab.made[name] = (lab.made[name] ?? 0) + 1; return m.apply(this, a); };
    const k = kill === null ? undefined : proto[kill]; if (typeof k === "function") proto[kill] = function (...a) { if (a[0] !== null) lab.gone[name] = (lab.gone[name] ?? 0) + 1; return k.apply(this, a); };
  };
  const mute = (proto, names) => { for (const name of names) { const real = proto?.[name]; if (typeof real === "function") proto[name] = function (...a) { lab.drawCalls += 1; if (!lab.noDraw) return real.apply(this, a); return undefined; }; } };
  const gl = globalThis.WebGL2RenderingContext?.prototype;
  if (gl) {
    for (const what of ["Texture", "Buffer", "Program", "Shader", "Framebuffer", "Renderbuffer", "VertexArray"]) tally(gl, `create${what}`, `delete${what}`, what);
    mute(gl, ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "drawRangeElements"]);
  }
  mute(globalThis.GPURenderPassEncoder?.prototype, ["draw", "drawIndexed", "drawIndirect", "drawIndexedIndirect"]);
  for (const what of ["Texture", "Buffer"]) {
    const proto = globalThis.GPUDevice?.prototype; if (proto === undefined) continue;
    tally(proto, `create${what}`, null, `gpu${what}`);
    const own = globalThis[`GPU${what}`]?.prototype; const kill = own?.destroy;
    if (typeof kill === "function") own.destroy = function (...a) { lab.gone[`gpu${what}`] = (lab.gone[`gpu${what}`] ?? 0) + 1; return kill.apply(this, a); };
  }
  const ask = globalThis.GPUAdapter?.prototype?.requestDevice;
  if (typeof ask === "function") globalThis.GPUAdapter.prototype.requestDevice = async function (...a) { const device = await ask.apply(this, a); lab.made.device = (lab.made.device ?? 0) + 1; lab.refs.push(["device", new WeakRef(device)]); return device; };
  const context = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...a) {
    const got = context.call(this, kind, ...a);
    if (got !== null && kind !== "2d" && !lab.refs.some(([, ref]) => ref.deref() === got)) { lab.made[kind] = (lab.made[kind] ?? 0) + 1; lab.refs.push([kind, new WeakRef(got)]); }
    return got;
  };
  lab.alive = () => { const n = {}; for (const [kind, ref] of lab.refs) { const got = ref.deref(); if (got !== undefined && !(typeof got.isContextLost === "function" && got.isContextLost())) n[kind] = (n[kind] ?? 0) + 1; } return n; };
  /** Where a piece stands on the screen now, and in the room. */
  lab.where = (id, up = 0.74) => {
    const state = window.__r3f?.getState(); const root = state?.scene.getObjectByName(`furniture-${id}`); if (!root) return null;
    let mesh = null; root.traverse((node) => { if (mesh === null && node.isMesh) mesh = node; }); if (mesh === null) return null;
    mesh.updateWorldMatrix(true, false);
    const at = mesh.getWorldPosition(state.camera.position.clone()); at.y = up;
    const spot = at.clone().project(state.camera); const rect = state.gl.domElement.getBoundingClientRect();
    const x = rect.left + (spot.x * 0.5 + 0.5) * rect.width; const y = rect.top + (-spot.y * 0.5 + 0.5) * rect.height;
    const hit = document.elementFromPoint(x, y);
    return { x, y, room: [Math.round(at.x * 1000) / 1000, Math.round(at.z * 1000) / 1000], open: hit !== null && (hit === state.gl.domElement || hit.contains(state.gl.domElement)), hit: hit === null ? null : `${hit.tagName}.${String(hit.className).slice(0, 40)}` };
  };
  lab.pieces = () => window.__r3f?.getState().scene.getObjectByName("placed-furniture")?.children.filter((c) => c.name.startsWith("furniture-")).length ?? null;
  lab.graphics = () => { const i = window.__r3f?.getState().gl.info; return i === undefined ? null : { calls: i.render?.drawCalls ?? i.render?.calls, triangles: i.render?.triangles, geometries: i.memory?.geometries, textures: i.memory?.textures, backend: window.__r3f.getState().gl.backend?.constructor?.name, webgl: window.__r3f.getState().gl.backend?.isWebGLBackend === true }; };
}
