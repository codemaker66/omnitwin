// Put into the live page before its own scripts run: the planner's files are asked for in one of several ways, everything else stays the site's.
(() => {
  const POLICY = "@POLICY@", WEIGHTS = @WEIGHTS@, PHOTO = "/images/venue/ladder/trades-hall-exterior-portrait-768.webp";
  window.__fill = { asked: 0, first: 0, last: 0, stopped: 0, stoppedAt: 0 };
  if (POLICY === "as-is") return;
  const [way, stops, photo] = POLICY.split("+");
  const all = Object.keys(WEIGHTS), kb = /^w(\d+)$/u.exec(way);
  const order = kb === null ? all : [...all].sort((a, b) => WEIGHTS[a] - WEIGHTS[b]);
  const room = kb === null ? Infinity : Number(kb[1]), most = way === "four" ? 4 : kb === null ? Infinity : 24;
  let left = [...order]; const coming = new Map();
  const weight = () => [...coming.keys()].reduce((sum, file) => sum + WEIGHTS[file], 0);
  function ask(file) {
    const link = document.createElement("link"); link.rel = "prefetch"; link.crossOrigin = ""; link.href = new URL(file, document.baseURI).href;
    link.setAttribute("fetchpriority", "low"); coming.set(file, link); window.__fill.asked += 1;
    link.onload = link.onerror = () => { coming.delete(file); window.__fill.last = performance.now(); more(); };
    document.head.appendChild(link);
  }
  function more() { while (left.length > 0 && coming.size < most && (coming.size === 0 || weight() + WEIGHTS[left[0]] <= room)) ask(left.shift()); }
  let begun = false;
  const mine = () => { if (begun || way === "none") return; begun = true; window.__fill.first = performance.now(); more(); };
  Object.defineProperty(window, "__vvPlannerPrefetch", { configurable: true, get: () => mine, set: () => undefined });
  const onAbout = (event) => event.target instanceof Element && event.target.closest('a[href="/fresh"]') !== null;
  document.addEventListener("click", (event) => {
    if (stops !== "stop" || !onAbout(event)) return;
    left = []; window.__fill.stopped = coming.size; window.__fill.stoppedAt = performance.now();
    for (const link of coming.values()) { link.onload = link.onerror = null; link.remove(); }
    coming.clear();
  }, { capture: true, passive: true });
  if (photo === "photo") document.addEventListener("pointerdown", (event) => {
    if (!onAbout(event)) return; const picture = new Image(); picture.setAttribute("fetchpriority", "high"); picture.src = PHOTO;
  }, { capture: true, passive: true });
})();
