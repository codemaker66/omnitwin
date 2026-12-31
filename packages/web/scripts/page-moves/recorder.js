// ---------------------------------------------------------------------------
// Runs inside the page being timed, before any of its own scripts, in every
// document of the tab (measure.mjs adds it). It times one move, from the press
// to the frame in which the new page's heading and main content are painted.
//
// - The clock starts at the pointerdown event's own time, the moment the
//   browser took the press in, not when a handler got round to it.
// - Each animation frame looks whether the wanted elements are really there to
//   see: a size, inside the window, opaque all the way up, not blurred and not
//   under something else. A page faded to a tenth or behind a curtain is not
//   there yet, nor is a heading whose words are still coming in.
// - The main content counts only beside the new page's heading. The address
//   changes before the page does, and a row of the page that is being left may
//   carry the very name that is waited for: on the way back from Clients that
//   stopped the clock after 0.06 seconds, and the list stood after 0.20.
// - The time is read right after that frame, once it is painted, and ahead of
//   whatever the page has put off until then: that work takes nothing from what
//   is there to see (on the Day Board it came to 30 to 90 ms of a slowed phone).
// - sessionStorage carries the clock over a whole-page load, on the page's
//   absolute time (performance.timeOrigin). Into a page that the browser has
//   kept and gives back as it was, too: that one runs none of its scripts
//   again, so the watch goes on at its `pageshow`, and the move says `kept`.
// - `timer` is how long a timer of 0 ms took that was set at the press. A few
//   dozen ms on a slowed phone, and no more: see `until` in measure.mjs.
// ---------------------------------------------------------------------------
(() => {
  const KEY = "page-moves";
  const absolute = (time) => performance.timeOrigin + time;

  /** Whether a heading's words stand: each may come in by itself, inside a heading that is there from the start. */
  function wordsStand(heading) {
    const words = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
    while (words.nextNode() !== null) {
      if (words.currentNode.data.trim() === "") continue;
      let opacity = 1;
      for (let node = words.currentNode.parentElement; node !== null && node !== heading; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity);
      if (opacity < 0.95) return false;
    }
    return true;
  }

  /** "seen", or the reason a person cannot see it. */
  function sight(element, within) {
    const box = element.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return "no size";
    const left = Math.max(box.left, 0);
    const right = Math.min(box.right, innerWidth);
    const top = Math.max(box.top, 0);
    const bottom = Math.min(box.bottom, innerHeight);
    if (right - left < 2 || bottom - top < 2) return "outside the window";
    if (getComputedStyle(element).visibility === "hidden") return "hidden";
    let opacity = 1;
    for (let node = element; node instanceof Element; node = node.parentElement) {
      const style = getComputedStyle(node);
      opacity *= Number(style.opacity);
      if (opacity < 0.95) return `opacity ${opacity.toFixed(2)}`;
      const blur = /blur\(([\d.]+)px\)/u.exec(style.filter);
      if (blur !== null && Number(blur[1]) > 0.5) return `blurred by ${blur[1]} px`;
    }
    if (/^H[1-6]$/u.test(element.tagName) && !wordsStand(element)) return "its words are still coming in";
    const onTop = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    // A photograph with the page's own words laid over it is there to see.
    const itsOwn = within !== undefined && element.closest(within)?.contains(onTop) === true;
    const clear = onTop !== null && (itsOwn || onTop === element || element.contains(onTop) || onTop.contains(element));
    return clear ? "seen" : `covered by ${onTop?.tagName ?? "nothing"}.${String(onTop?.className ?? "")}`;
  }
  function painted(want) {
    return [...document.querySelectorAll(want.sel)].some((element) => {
      if (want.text !== undefined && !(element.textContent ?? "").includes(want.text)) return false;
      if (want.loaded === true && !(element.complete && element.naturalWidth > 0)) return false;
      return want.offscreen === true || sight(element, want.within) === "seen";
    });
  }

  /** Brings the first of those that shows into the window, and says where it stands; null while there is none. */
  function bring(want) {
    const element = [...document.querySelectorAll(want.sel)].find((one) => (
      one.getBoundingClientRect().width > 0 && (want.text === undefined || (one.textContent ?? "").includes(want.text))));
    if (element === undefined) return null;
    element.scrollIntoViewIfNeeded(true);
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  }

  function read() {
    try { return JSON.parse(sessionStorage.getItem(KEY) ?? "null"); } catch { return null; }
  }
  const write = (move) => { sessionStorage.setItem(KEY, JSON.stringify(move)); };
  function afterThisFrame(run) {
    if (window.scheduler?.postTask !== undefined) {
      void window.scheduler.postTask(() => { run(performance.now()); }, { priority: "user-blocking" });
      return;
    }
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { run(performance.now()); };
    channel.port2.postMessage(null);
  }

  const longTasks = [];
  const note = (tasks) => { for (const task of tasks) longTasks.push([absolute(task.startTime), task.duration]); };
  let longTaskWatch = null;
  try {
    longTaskWatch = new PerformanceObserver((list) => { note(list.getEntries()); });
    longTaskWatch.observe({ type: "longtask", buffered: true });
  } catch { /* Not in every browser. */ }

  /** What the page fetched and how long it was busy, from the press on. */
  function account(move) {
    // The last of them have been noted, but nobody has been told of them yet.
    note(longTaskWatch?.takeRecords() ?? []);
    const since = (time) => Math.round(absolute(time) - move.pressed);
    return {
      files: performance.getEntriesByType("resource").map((entry) => ({
        name: entry.name.replace(/^https:\/\/[^/]+/u, (origin) => (origin.includes("api.") ? "API " : "")),
        from: since(entry.startTime), to: since(entry.responseEnd), kb: Math.round(entry.encodedBodySize / 102.4) / 10, cached: entry.transferSize === 0,
      })).filter((file) => file.to > 0),
      busy: longTasks.filter(([start, length]) => start + length > move.pressed).map(([start, length]) => [Math.round(start - move.pressed), Math.round(length)]),
    };
  }

  let watching = false;
  function watch() {
    if (watching) return;
    watching = true;
    function mark(name) {
      afterThisFrame((time) => {
        const move = read();
        if (move === null || move.marks[name] !== undefined) return;
        move.marks[name] = absolute(time) - move.pressed;
        if (move.marks.heading !== undefined && move.marks.main !== undefined) {
          move.total = Math.max(move.marks.heading, move.marks.main);
          Object.assign(move, account(move));
        }
        write(move);
      });
    }
    function frame() {
      const move = read();
      if (move === null || move.pressed === null || move.total !== undefined) {
        watching = false;
        return;
      }
      if (new RegExp(move.dest.path, "u").test(location.pathname + location.search + location.hash)) {
        if (move.marks.address === undefined) mark("address");
        const headed = painted(move.dest.heading);
        if (move.marks.heading === undefined && headed) mark("heading");
        if (move.marks.main === undefined && headed && painted(move.dest.main)) mark("main");
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function start(time) {
    const move = read();
    if (move === null || move.pressed !== null) return;
    move.pressed = absolute(time);
    write(move);
    watch();
    setTimeout(() => {
      const now = read();
      if (now !== null) write({ ...now, timer: Math.round(absolute(performance.now()) - now.pressed) });
    }, 0);
  }
  addEventListener("pointerdown", (event) => { start(event.timeStamp); }, { capture: true });

  window.pageMoves = {
    /** The next press starts the clock, and `dest` stops it. */
    arm(dest) { write({ dest, pressed: null, marks: {} }); },
    start,
    read,
    painted,
    bring,
    why: (want) => [...document.querySelectorAll(want.sel)].slice(0, 3)
      .map((element) => `${sight(element, want.within)}: "${(element.textContent ?? "").trim().slice(0, 30)}"`),
  };

  const underWay = () => {
    const move = read();
    return move !== null && move.pressed !== null && move.total === undefined ? move : null;
  };
  addEventListener("pageshow", (event) => {
    const move = event.persisted ? underWay() : null;
    if (move === null) return;
    write({ ...move, kept: true });
    watch();
  });
  if (underWay() !== null) watch();
})();
