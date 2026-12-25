// Runs in the page before its first script: what happens between the press of Send and the picture's request, on the page's own clock.
(() => {
  const at = () => Math.round(performance.now());
  const lab = { press: 0, frozen: false, marks: [], gl: {}, slow: [], tasks: [], frames: 0 };
  window.__lab = lab;
  const counting = () => lab.press > 0 && !lab.frozen;
  const proto = WebGL2RenderingContext.prototype;
  for (const name of Object.getOwnPropertyNames(proto)) {
    const own = Object.getOwnPropertyDescriptor(proto, name);
    if (own === undefined || typeof own.value !== "function" || own.writable !== true) continue;
    const was = own.value;
    proto[name] = function (...given) {
      if (!counting()) return was.apply(this, given);
      const from = performance.now();
      try { return was.apply(this, given); } finally {
        const took = performance.now() - from;
        const kept = (lab.gl[name] ??= { n: 0, ms: 0 }); kept.n += 1; kept.ms += took;
        if (took > 40) lab.slow.push([name, Math.round(from - lab.press), Math.round(took)]);
        if (name === "readPixels" || name === "getBufferSubData") lab.marks.push([name, at()]);
      }
    };
  }
  const draw = HTMLCanvasElement.prototype.toDataURL;
  HTMLCanvasElement.prototype.toDataURL = function (...given) {
    const from = at(); const out = draw.apply(this, given); if (counting()) lab.marks.push([`toDataURL ${at() - from} ms`, at()]); return out;
  };
  const ask = window.fetch;
  window.fetch = function (input, ...rest) {
    const url = typeof input === "string" ? input : (input.url ?? String(input));
    const which = /objects\/batch|thumbnail/u.exec(url)?.[0];
    if (which === undefined) return ask.call(this, input, ...rest);
    lab.marks.push([`${which} asked`, at()]);
    if (which === "thumbnail") lab.frozen = true;
    const answer = ask.call(this, input, ...rest);
    void answer.then(() => { lab.marks.push([`${which} answered`, at()]); }, () => undefined);
    return answer;
  };
  const frame = window.requestAnimationFrame;
  window.requestAnimationFrame = (run) => frame.call(window, (now) => { if (counting()) lab.frames += 1; run(now); });
  addEventListener("click", (event) => {
    if (lab.press === 0 && event.target instanceof Element && event.target.closest('[aria-label="Send to Events Team"]') !== null) lab.press = at();
  }, true);
  new PerformanceObserver((list) => {
    for (const one of list.getEntries()) if (lab.press > 0 && one.startTime + one.duration > lab.press) lab.tasks.push([Math.round(one.startTime - lab.press), Math.round(one.duration)]);
  }).observe({ type: "longtask" });
})();
