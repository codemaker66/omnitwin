// The chooser and the full-size viewer of the three poster review sheets, /posters/, /posters-weddings/ and
// /posters-corporate-tours/ (4 December 2026). It replaces each page's own lightbox.
//
// The owner, 4 Dec 2026: "i want each of our images to have an image of what it would look like outside the trade's
// hall, i want it so if we click the image a slick interface animates with the choice to enlarge the image or to show
// outside the hall."
//
// - A card whose poster also has a view outside the Hall (data-outside, data-outside-thumb) opens a choice panel over
//   the sheet: Enlarge, or Outside the Hall, each as its own preview (a sheet from the foot on a phone). The owner,
//   4 Dec 2026: "i want the ui for that selection to be way more slick". Any other card opens the viewer at once.
// - The viewer flies the poster up from its card and back into it, pages through the cards in page order (on /posters/
//   only those the filter shows), switches Poster | Outside the Hall in the same frame, zooms (double-tap or
//   double-click, pinch, ctrl+wheel, + and -), pans, swipes, and downloads the full image of what it shows.
// - The address names what is open (#GW03, #GW03-outside): a link opens it, and a phone's back gesture closes it.
// - It shows the thumbnail the card has already loaded at once and crossfades to the full image when that has decoded.
import { activity } from "/poster-selections/activity.js";

const A1 = 841 / 594; // the sheet's height over its width
const GAP = 32; // between neighbouring slides
const MAX_ZOOM = 6;
const FULL_WIDTH = 2376; // the full-size files' width: a double-tap zooms to about their own pixels
const EASE = "cubic-bezier(0.22, 0.8, 0.24, 1)";
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const icon = (paths) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;
const ICONS = {
  enlarge: icon('<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>'),
  outside: icon('<path d="M5 21V11a7 7 0 0 1 14 0v10"/><path d="M9.5 21v-7.5a2.5 2.5 0 0 1 5 0V21"/><path d="M3 21h18"/>'),
  poster: icon('<rect x="6" y="3" width="12" height="18"/><path d="M9 7h6"/>'),
  previous: icon('<path d="M15 5l-7 7 7 7"/>'),
  next: icon('<path d="M9 5l7 7-7 7"/>'),
  close: icon('<path d="M6 6l12 12M18 6L6 18"/>'),
  download: icon('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
};

const page = document.querySelector(".sheet");
const infos = Array.from(document.querySelectorAll(".poster-card")).map((card) => {
  const d = card.dataset;
  return {
    card,
    button: card.querySelector(".poster-frame"),
    img: card.querySelector(".poster-frame img"),
    code: d.code || "",
    title: d.title || "",
    full: d.full || "",
    outside: d.outside || "",
    outsideThumb: d.outsideThumb || d.outside || "",
  };
});
const byCode = new Map(infos.map((info) => [info.code, info]));

if (page && infos.length) init();

function init() {
  // ------------------------------------------------------------------------------------------------ helpers ----------
  const html = document.documentElement;
  const gutterHolds = typeof CSS !== "undefined" && CSS.supports && CSS.supports("scrollbar-gutter: stable");
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const plainUrl = () => location.pathname + location.search;
  const visibleInfos = () => infos.filter((info) => !info.card.closest("[hidden]"));
  const warm = (url) => {
    if (!url) return;
    const img = new Image();
    img.decoding = "async";
    img.src = url;
  };
  const onScreen = (r) => r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  const mostlyOnScreen = (r) =>
    r.width > 0 && Math.min(r.bottom, innerHeight) - Math.max(r.top, 0) > r.height * 0.6 && r.left >= -1 && r.right <= innerWidth + 1;
  const hashFor = (info, shows) => `#${encodeURIComponent(info.code)}${shows === "outside" ? "-outside" : ""}`;
  const fromHash = () => {
    const m = /^#(.+?)(-outside)?$/.exec(location.hash);
    if (!m) return null;
    let code;
    try {
      code = decodeURIComponent(m[1]);
    } catch {
      return null;
    }
    const info = byCode.get(code);
    return info ? { info, mode: m[2] ? "outside" : "poster" } : null;
  };

  // iOS applies :active only where a touch listener exists: this gives the cards their press on a phone.
  document.addEventListener("touchstart", () => {}, { passive: true });

  // ------------------------------------------------------------------------------------------------ chooser ----------
  // A card with a view outside the Hall opens a choice panel over the sheet: Enlarge, or Outside the Hall, each shown as
  // its own A1 preview. A floating panel on a desktop or a tablet; a sheet that rises from the foot on a phone, and is
  // drawn down to close. The chosen preview is where the viewer's flight begins, so the picture leaves the panel for
  // the full-screen view and the panel fades beneath it.
  const SPRING = "cubic-bezier(0.2, 0.9, 0.3, 1.15)";
  const phoneSheet = window.matchMedia("(max-width: 599.98px), (max-height: 499.98px) and (max-width: 959.98px)");
  const chooser = document.createElement("div");
  chooser.className = "pc";
  chooser.hidden = true;
  chooser.innerHTML = `
    <div class="pc-backdrop"></div>
    <div class="pc-panel" id="pc-chooser" role="dialog" aria-modal="true" aria-labelledby="pc-heading" tabindex="-1">
      <div class="pc-grab" aria-hidden="true"></div>
      <h2 class="pc-head" id="pc-heading"><span class="pc-code"></span><span class="pc-title"></span></h2>
      <button type="button" class="pc-close" aria-label="Close">${ICONS.close}</button>
      <div class="pc-opts">
        <button type="button" class="pc-opt" data-mode="poster">
          <span class="pc-pic"><img alt="" decoding="async" draggable="false" /></span>
          <span class="pc-name">${ICONS.enlarge}<span>Enlarge</span></span>
          <span class="pc-sub">See every detail</span>
        </button>
        <button type="button" class="pc-opt" data-mode="outside">
          <span class="pc-pic"><img alt="" decoding="async" draggable="false" /><span class="pc-wait" aria-hidden="true"></span></span>
          <span class="pc-name">${ICONS.outside}<span>Outside the Hall</span></span>
          <span class="pc-sub">In the sign at the Hall’s front door</span>
        </button>
      </div>
    </div>`;
  document.body.append(chooser);
  const pcBackdrop = chooser.querySelector(".pc-backdrop");
  const panel = chooser.querySelector(".pc-panel");
  const pcHead = chooser.querySelector(".pc-head");
  const pcCode = chooser.querySelector(".pc-code");
  const pcTitle = chooser.querySelector(".pc-title");
  const pcClose = chooser.querySelector(".pc-close");
  const options = Array.from(chooser.querySelectorAll(".pc-opt"));
  const [posterPic, outsidePic] = options.map((option) => option.querySelector(".pc-pic"));
  const [posterImg, outsideImg] = [posterPic, outsidePic].map((pic) => pic.querySelector("img"));
  const outsideWait = outsidePic.querySelector(".pc-wait");
  const ring = [options[0], options[1], pcClose]; // the arrows' order
  let choosing = null;
  let chooserAt = 0;
  let chooserAnims = [];
  let chooserToken = 0;
  // The second press of a double-click or a double-tap lands on the panel as it rises in: it chooses nothing.
  const CHOOSER_GUARD = 400;

  const stopChooserAnims = () => {
    for (const a of chooserAnims) a.cancel();
    chooserAnims = [];
  };

  function showOutsidePreview(url, token) {
    outsidePic.classList.remove("is-ready", "is-missing");
    outsideImg.removeAttribute("src");
    activity(outsideWait, "", true); // the house's particle indicator, inside a named button
    if (!url) {
      outsidePic.classList.add("is-missing");
      return;
    }
    outsideImg.src = url;
    // The indicator moves only while the work does: once the preview is in, it fades and is taken away.
    const settle = (outcome) => {
      if (token !== chooserToken) return;
      outsidePic.classList.add(outcome);
      setTimeout(() => {
        if (token === chooserToken) activity(outsideWait, "", false);
      }, 360);
    };
    const ready = () => settle("is-ready");
    const failed = () => settle("is-missing");
    if (outsideImg.decode) outsideImg.decode().then(ready, () => (outsideImg.complete && outsideImg.naturalWidth ? ready() : failed()));
    else if (outsideImg.complete && outsideImg.naturalWidth) ready();
    else {
      outsideImg.onload = ready;
      outsideImg.onerror = failed;
    }
  }

  function openChooser(info) {
    if (choosing || state.open) return;
    stopChooserAnims();
    const token = ++chooserToken;
    choosing = info;
    chooserAt = performance.now();
    ensureActivityStyles();
    pcCode.textContent = info.code;
    pcTitle.textContent = info.title;
    posterImg.src = thumbOf(info);
    showOutsidePreview(info.outsideThumb, token);
    options[0].setAttribute("aria-label", `Enlarge ${info.code}`);
    options[1].setAttribute("aria-label", `Outside the Hall, ${info.code}`);
    for (const option of options) option.classList.remove("is-flying");
    chooser.classList.toggle("is-sheet", phoneSheet.matches);
    panel.style.transform = "";
    pcBackdrop.style.opacity = "";
    lockPage();
    chooser.hidden = false;
    options[0].focus({ preventScroll: true });

    const calm = reduceMotion.matches;
    const run = (el, frames, opts) => chooserAnims.push(el.animate(frames, { fill: "backwards", ...opts }));
    run(pcBackdrop, [{ opacity: 0 }, { opacity: 1 }], { duration: calm ? 160 : 320, easing: "ease-out" });
    if (calm) run(panel, [{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
    else {
      const away = phoneSheet.matches ? "translateY(100%)" : "translateY(16px) scale(0.94)";
      run(panel, [{ transform: away }, { transform: "none" }], { duration: phoneSheet.matches ? 440 : 380, easing: SPRING });
      run(panel, [{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
      run(pcHead, [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 320, delay: 60, easing: "ease-out" });
      options.forEach((option, i) =>
        run(option, [{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], {
          duration: 420,
          delay: 110 + i * 60,
          easing: SPRING,
        }),
      );
    }
  }

  // `handoff`: the viewer is opening from a preview. The page stays locked for it, and the panel fades beneath the
  // flight; otherwise the panel leaves, the page unlocks and focus returns to the card.
  function closeChooser({ handoff = false, instant = false } = {}) {
    const info = choosing;
    if (!info) return;
    choosing = null;
    endChooserDrag();
    const token = chooserToken;
    const current = (el) => getComputedStyle(el).transform;
    const fromPanel = panel.style.transform || current(panel);
    const fromBackdrop = getComputedStyle(pcBackdrop).opacity;
    stopChooserAnims();
    panel.style.transform = "";
    pcBackdrop.style.opacity = "";
    const hide = () => {
      if (token !== chooserToken || choosing) return;
      stopChooserAnims();
      chooser.hidden = true;
      activity(outsideWait, "", false);
      outsideImg.removeAttribute("src");
      posterImg.removeAttribute("src");
    };
    if (!handoff) {
      unlockPage();
      if (info.button && !info.card.closest("[hidden]")) info.button.focus({ preventScroll: true });
    }
    if (instant) {
      hide();
      return;
    }
    const calm = reduceMotion.matches;
    const out = (el, frames, opts) => {
      const a = el.animate(frames, { fill: "forwards", ...opts });
      chooserAnims.push(a);
      return a;
    };
    let last;
    if (handoff) {
      out(panel, [{ opacity: 1 }, { opacity: 0 }], { duration: calm ? 120 : 240, easing: "ease-out" });
      last = out(pcBackdrop, [{ opacity: fromBackdrop }, { opacity: 0 }], { duration: calm ? 160 : 460, easing: "ease-in-out" });
    } else if (calm) {
      out(panel, [{ opacity: 1 }, { opacity: 0 }], { duration: 120 });
      last = out(pcBackdrop, [{ opacity: fromBackdrop }, { opacity: 0 }], { duration: 140 });
    } else if (chooser.classList.contains("is-sheet")) {
      out(panel, [{ transform: fromPanel }, { transform: "translateY(100%)" }], { duration: 300, easing: "cubic-bezier(0.4, 0, 0.9, 0.6)" });
      last = out(pcBackdrop, [{ opacity: fromBackdrop }, { opacity: 0 }], { duration: 300, easing: "ease-in" });
    } else {
      out(panel, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(10px) scale(0.97)" }], { duration: 200, easing: "cubic-bezier(0.4, 0, 1, 1)" });
      last = out(pcBackdrop, [{ opacity: fromBackdrop }, { opacity: 0 }], { duration: 240, easing: "ease-in" });
    }
    last.finished.then(hide, () => {});
  }

  function choose(option) {
    const info = choosing;
    if (!info) return;
    const from = option.querySelector(".pc-pic").getBoundingClientRect();
    option.classList.add("is-flying"); // the flight carries the picture: its copy in the tile stands aside
    closeChooser({ handoff: true });
    openViewer(info, option.dataset.mode, { from, radius: 14 });
  }

  const guarded = (event) => event.detail > 1 || (event.detail > 0 && performance.now() - chooserAt < CHOOSER_GUARD);

  chooser.addEventListener("click", (event) => {
    if (!choosing) return;
    // A keyboard's Enter or Space reports no clicks (detail 0); a pointer's second click, or a press as the panel
    // opens, is the tail of the double-click that opened it. A drag of the sheet is not a press either.
    if (guarded(event) || drag.swallowClick) {
      drag.swallowClick = false;
      return;
    }
    const option = event.target.closest(".pc-opt");
    if (option) choose(option);
    else if (event.target.closest(".pc-close") || !panel.contains(event.target)) closeChooser();
  });

  // A press on the backdrop leaves focus where it is (it would otherwise fall to the body, out of the panel's keys).
  pcBackdrop.addEventListener("mousedown", (event) => event.preventDefault());

  // On the document, not the panel: Escape and the arrows work wherever focus has gone.
  document.addEventListener("keydown", (event) => {
    if (!choosing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeChooser();
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Tab") {
      // Focus stays in the panel: close, Enlarge, Outside the Hall, and round again.
      const order = [pcClose, options[0], options[1]];
      const at = order.indexOf(document.activeElement);
      event.preventDefault();
      order[(at + (event.shiftKey ? -1 : 1) + order.length) % order.length].focus();
      return;
    }
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (step) {
      event.preventDefault();
      const at = ring.indexOf(document.activeElement);
      ring[(at + step + ring.length) % ring.length].focus();
    }
  });

  document.addEventListener("focusin", (event) => {
    if (choosing && !panel.contains(event.target)) options[0].focus({ preventScroll: true });
  });

  phoneSheet.addEventListener?.("change", () => {
    if (choosing) chooser.classList.toggle("is-sheet", phoneSheet.matches);
  });

  // ---- a phone's sheet is drawn down to close
  const drag = { id: null, y: 0, dy: 0, t: 0, v: 0, moving: false, swallowClick: false };

  panel.addEventListener("pointerdown", (event) => {
    if (!choosing || !chooser.classList.contains("is-sheet") || drag.id !== null) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    drag.id = event.pointerId;
    drag.y = event.clientY;
    drag.dy = 0;
    drag.t = event.timeStamp;
    drag.v = 0;
    drag.moving = false;
    drag.swallowClick = false;
  });

  panel.addEventListener("pointermove", (event) => {
    if (event.pointerId !== drag.id) return;
    const dy = Math.max(0, event.clientY - drag.y);
    if (!drag.moving) {
      if (event.clientY - drag.y < 8) return;
      drag.moving = true;
      stopChooserAnims();
      try {
        panel.setPointerCapture(event.pointerId);
      } catch {}
      for (const option of options) option.classList.add("is-held");
    }
    const dt = Math.max(1, event.timeStamp - drag.t);
    drag.v = 0.7 * ((dy - drag.dy) / dt) + 0.3 * drag.v;
    drag.t = event.timeStamp;
    drag.dy = dy;
    panel.style.transform = `translateY(${dy}px)`;
    pcBackdrop.style.opacity = String(clamp(1 - dy / (panel.offsetHeight * 1.2), 0, 1));
  });

  function endChooserDrag() {
    drag.id = null;
    drag.moving = false;
    for (const option of options) option.classList.remove("is-held");
  }

  const dragEnds = (event) => {
    if (event.pointerId !== drag.id) return;
    const moved = drag.moving;
    const { dy, v } = drag;
    endChooserDrag();
    if (!moved) return;
    drag.swallowClick = true;
    setTimeout(() => (drag.swallowClick = false), 60);
    if (event.type !== "pointercancel" && (dy > Math.min(110, panel.offsetHeight * 0.3) || v > 0.55)) {
      closeChooser();
      return;
    }
    // Not far enough: the sheet springs back.
    const from = panel.style.transform;
    panel.style.transform = "";
    const back = pcBackdrop.style.opacity;
    pcBackdrop.style.opacity = "";
    chooserAnims.push(panel.animate([{ transform: from }, { transform: "none" }], { duration: 320, easing: SPRING }));
    chooserAnims.push(pcBackdrop.animate([{ opacity: back || 1 }, { opacity: 1 }], { duration: 240, easing: "ease-out" }));
  };
  panel.addEventListener("pointerup", dragEnds);
  panel.addEventListener("pointercancel", dragEnds);

  // ------------------------------------------------------------------------------------------------ viewer -----------
  const viewer = document.createElement("div");
  viewer.className = "pv";
  viewer.hidden = true;
  viewer.setAttribute("role", "dialog");
  viewer.setAttribute("aria-modal", "true");
  viewer.setAttribute("aria-labelledby", "pv-heading");
  viewer.innerHTML = `
    <div class="pv-backdrop"></div>
    <div class="pv-bar pv-bar--top"></div>
    <div class="pv-bar pv-bar--bottom"></div>
    <p class="pv-head" id="pv-heading"><span class="pv-counter" aria-hidden="true"></span><span class="pv-sr pv-count-words"></span><span class="pv-code"></span><span class="pv-title"></span></p>
    <div class="pv-tools">
      <div class="pv-modes" role="group" aria-label="Show">
        <button type="button" class="pv-mode" data-mode="poster" aria-pressed="true">${ICONS.poster}<span>Poster</span></button>
        <button type="button" class="pv-mode" data-mode="outside" aria-pressed="false">${ICONS.outside}<span>Outside<span class="pv-mode-more"> the Hall</span></span></button>
      </div>
      <div class="pv-nav">
        <button type="button" class="pv-btn pv-prev" aria-label="Previous poster">${ICONS.previous}<span class="pv-label">Previous</span></button>
        <button type="button" class="pv-btn pv-next" aria-label="Next poster"><span class="pv-label">Next</span>${ICONS.next}</button>
      </div>
      <a class="pv-btn pv-dl" href="#">${ICONS.download}<span class="pv-label">Download A1 JPG</span></a>
    </div>
    <button type="button" class="pv-btn pv-close" aria-label="Close viewer">${ICONS.close}<span class="pv-label">Close</span></button>
    <div class="pv-stage"><div class="pv-track"></div><p class="pv-status" role="status" hidden></p></div>
    <p class="pv-sr pv-live" aria-live="polite"></p>`;
  document.body.append(viewer);

  const $ = (selector) => viewer.querySelector(selector);
  const backdrop = $(".pv-backdrop");
  const stage = $(".pv-stage");
  const track = $(".pv-track");
  const status = $(".pv-status");
  const live = $(".pv-live");
  const counterEl = $(".pv-counter");
  const countWords = $(".pv-count-words");
  const codeEl = $(".pv-code");
  const titleEl = $(".pv-title");
  const modes = $(".pv-modes");
  const modeButtons = Array.from(viewer.querySelectorAll(".pv-mode"));
  const prevBtn = $(".pv-prev");
  const nextBtn = $(".pv-next");
  const download = $(".pv-dl");
  const downloadLabel = download.querySelector(".pv-label");
  const closeBtn = $(".pv-close");
  const chrome = [backdrop, ...viewer.querySelectorAll(".pv-bar"), $(".pv-head"), $(".pv-tools"), closeBtn];

  function makeSlide() {
    const slide = document.createElement("div");
    slide.className = "pv-slide";
    const layer = (kind) =>
      `<div class="pv-layer pv-layer--${kind}"><img class="pv-lo" alt="" draggable="false" decoding="async">` +
      `<img class="pv-hi" alt="" draggable="false" decoding="async"></div>`;
    slide.innerHTML = `<div class="pv-frame" role="img"><div class="pv-zoom">${layer("poster")}${layer("outside")}</div></div>`;
    track.append(slide);
    const [posterLo, posterHi, outsideLo, outsideHi] = slide.querySelectorAll("img");
    const blank = (lo, hi) => ({ lo, hi, url: "", ready: false, failed: false, promise: null });
    return {
      slide,
      frame: slide.querySelector(".pv-frame"),
      zoom: slide.querySelector(".pv-zoom"),
      info: null,
      poster: blank(posterLo, posterHi),
      outside: blank(outsideLo, outsideHi),
    };
  }
  const slots = [makeSlide(), makeSlide(), makeSlide()]; // previous, current, next

  const state = {
    open: false,
    closing: false,
    list: [],
    index: 0,
    mode: "poster", // what was asked for; a card without an outside view still shows its poster
    pushed: false,
    skipPop: false,
    calmUntil: 0, // the stage takes no input before this (performance.now()): the fly-in, and a double-click's tail
    geo: null,
    nav: null,
    anims: [],
  };
  const zoom = { s: 1, x: 0, y: 0 };

  const current = () => slots[1];
  const shows = (slot) => (state.mode === "outside" && slot.info && slot.info.outside ? "outside" : "poster");

  // --------------------------------------------------------------------------------------- images and loading --------
  function setSrc(img, url) {
    if (!url) img.removeAttribute("src");
    else if (img.getAttribute("src") !== url) img.src = url;
  }

  function clearLayer(layer) {
    layer.url = "";
    layer.ready = false;
    layer.failed = false;
    layer.promise = null;
    layer.lo.removeAttribute("src");
    layer.hi.removeAttribute("src");
    layer.hi.classList.remove("is-ready");
  }

  function thumbOf(info) {
    const img = info.img;
    if (!img) return "";
    return img.complete && img.naturalWidth > 0 ? img.currentSrc || img.src : img.src;
  }

  // Sets a layer's full image; with `decode` it is decoded off the main thread and faded in over the thumbnail.
  function loadHi(layer, url, { decode = false } = {}) {
    if (layer.url !== url) {
      layer.url = url;
      layer.ready = false;
      layer.failed = false;
      layer.promise = null;
      layer.hi.classList.remove("is-ready");
      setSrc(layer.hi, url);
    }
    if (decode && url && !layer.ready && !layer.failed && !layer.promise) {
      const want = url;
      const settle = (ok) => {
        if (layer.url !== want) return;
        layer.promise = null;
        if (ok) {
          layer.ready = true;
          layer.hi.classList.add("is-ready");
        } else {
          layer.failed = true;
        }
        refreshStatus();
      };
      layer.promise = layer.hi.decode().then(
        () => settle(true),
        () => settle(layer.hi.complete && layer.hi.naturalWidth > 0),
      );
    }
    return layer.promise || Promise.resolve();
  }

  function fill(slot, index) {
    const info = state.list[index];
    slot.info = info;
    slot.zoom.style.transform = "";
    slot.zoom.classList.remove("is-easing", "is-moving");
    slot.frame.style.transform = "";
    setSrc(slot.poster.lo, thumbOf(info));
    loadHi(slot.poster, info.full);
    if (info.outside && (state.mode === "outside" || slot === current())) {
      setSrc(slot.outside.lo, info.outsideThumb);
      loadHi(slot.outside, info.outside);
    } else {
      clearLayer(slot.outside);
    }
    slot.slide.dataset.show = shows(slot);
  }

  function fillAll() {
    const n = state.list.length;
    fill(slots[1], state.index);
    fill(slots[0], (state.index - 1 + n) % n);
    fill(slots[2], (state.index + 1) % n);
  }

  function applyShow(slot) {
    if (!slot.info) return;
    const which = shows(slot);
    slot.slide.dataset.show = which;
    if (which === "outside") {
      setSrc(slot.outside.lo, slot.info.outsideThumb);
      loadHi(slot.outside, slot.info.outside, { decode: true });
    }
  }

  // The current poster first, then its neighbours, so that a swipe lands on a sharp image.
  function loadCurrent() {
    const slot = current();
    const info = slot.info;
    if (!info) return;
    const first =
      shows(slot) === "outside" ? loadHi(slot.outside, info.outside, { decode: true }) : loadHi(slot.poster, info.full, { decode: true });
    if (info.outside && shows(slot) === "poster") {
      setSrc(slot.outside.lo, info.outsideThumb);
      loadHi(slot.outside, info.outside); // fetched now, ready for the switch
    }
    refreshStatus();
    first.then(() => {
      if (!state.open || current() !== slot) return;
      loadHi(slot.poster, info.full, { decode: true });
      for (const near of [slots[0], slots[2]]) {
        if (!near.info) continue;
        loadHi(near.poster, near.info.full, { decode: true });
        if (shows(near) === "outside") loadHi(near.outside, near.info.outside, { decode: true });
      }
    });
  }

  let statusTimer = 0;
  let statusKind = "";
  let activityStyles = false;

  function refreshStatus() {
    if (!state.open || !current().info) return;
    const slot = current();
    const which = shows(slot);
    const layer = slot[which];
    let kind = "";
    if (layer.failed) kind = "failed";
    else if (!layer.ready) kind = which;
    if (kind === statusKind) return;
    statusKind = kind;
    clearTimeout(statusTimer);
    if (!kind) {
      status.hidden = true;
      status.replaceChildren();
      status.removeAttribute("aria-busy");
      return;
    }
    if (kind === "failed") {
      status.hidden = false;
      activity(status, "The full-size image did not load; this is the preview.", false);
      return;
    }
    // A cached image decodes within a few frames: only a real wait earns the indicator.
    statusTimer = setTimeout(() => {
      status.hidden = false;
      activity(status, kind === "outside" ? "Loading the view outside the Hall…" : "Loading the full A1 poster…", true);
    }, 350);
  }

  function ensureActivityStyles() {
    if (activityStyles) return;
    activityStyles = true;
    if (document.querySelector('link[href$="/poster-selections/activity.css"]')) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "/poster-selections/activity.css";
    document.head.append(link);
  }

  // ------------------------------------------------------------------------------------------------ geometry ---------
  function measure() {
    const r = stage.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(viewer).getPropertyValue("--pv-pad")) || 20;
    const fw = Math.max(60, Math.floor(Math.min(r.width - 2 * pad, (r.height - 2 * pad) / A1)));
    const fh = Math.round(fw * A1);
    state.geo = { w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2, fw, fh, step: r.width + GAP };
    stage.style.setProperty("--fw", `${fw}px`);
    stage.style.setProperty("--fh", `${fh}px`);
    place();
  }

  function place() {
    slots.forEach((slot, k) => {
      slot.slide.style.transform = `translate3d(${(k - 1) * state.geo.step}px, 0, 0)`;
    });
  }

  // The current frame's box as laid out, before any gesture moved it.
  function frameBox() {
    const g = state.geo;
    return { left: g.cx - g.fw / 2, top: g.cy - g.fh / 2, width: g.fw, height: g.fh };
  }

  function insideFrame(x, y) {
    const g = state.geo;
    return Math.abs(x - (g.cx + zoom.x)) <= (g.fw * zoom.s) / 2 && Math.abs(y - (g.cy + zoom.y)) <= (g.fh * zoom.s) / 2;
  }

  // ------------------------------------------------------------------------------------------------ chrome -----------
  function updateChrome() {
    const slot = current();
    const info = slot.info;
    const which = shows(slot);
    const outside = which === "outside";
    const n = state.list.length;
    counterEl.textContent = `${state.index + 1} / ${n}`;
    countWords.textContent = `Poster ${state.index + 1} of ${n}: `;
    codeEl.textContent = info.code;
    titleEl.textContent = info.title;
    modes.hidden = !info.outside;
    for (const button of modeButtons) button.setAttribute("aria-pressed", String(button.dataset.mode === which));
    download.href = outside ? info.outside : info.full;
    download.download = outside ? `Trades_Hall_${info.code}_outside_the_Hall.jpg` : `Trades_Hall_${info.code}_A1.jpg`;
    const label = outside ? "Download outside view" : "Download A1 JPG";
    downloadLabel.textContent = label;
    download.setAttribute("aria-label", label);
    prevBtn.disabled = nextBtn.disabled = n < 2;
    for (const s of slots) s.slide.setAttribute("aria-hidden", String(s !== slot));
    slot.frame.setAttribute("aria-label", `${info.code} — ${info.title}${outside ? " (outside the Hall)" : ""}`);
    viewer.dataset.show = which;
  }

  function say(text) {
    live.textContent = "";
    requestAnimationFrame(() => {
      live.textContent = text;
    });
  }

  function announce() {
    const info = current().info;
    say(`${info.code}, ${info.title}${shows(current()) === "outside" ? " Outside the Hall." : ""} ${state.index + 1} of ${state.list.length}.`);
  }

  function replaceHash() {
    if (!state.open || state.closing) return;
    history.replaceState(history.state, "", hashFor(current().info, shows(current())));
  }

  function setChromeDim(chromeAlpha, backdropAlpha) {
    viewer.style.setProperty("--pv-chrome", String(chromeAlpha));
    viewer.style.setProperty("--pv-backdrop", String(backdropAlpha));
  }

  // ------------------------------------------------------------------------------------------------ history scroll ---
  // Closing goes back in the history (the entry the viewer pushed). With the browser's own scroll restoration ("auto")
  // that traversal would put the sheet back where it was when the viewer opened, after the viewer had already scrolled
  // it to the poster shown last and started the flight there. So it is "manual" while the viewer is open, set before the
  // push so that the entry the close returns to carries it, and "auto" again once that return has landed: moving
  // between pages, and reloading, keep the browser's own behaviour.
  const canHoldScroll = "scrollRestoration" in history;

  function holdScroll() {
    if (canHoldScroll) history.scrollRestoration = "manual";
  }

  function releaseScroll() {
    if (!canHoldScroll) return;
    // after the popstate's own restore step, which reads the mode just after the event is handled
    setTimeout(() => {
      if (!state.open && !state.skipPop) history.scrollRestoration = "auto";
    }, 0);
  }

  // ------------------------------------------------------------------------------------------------ page lock --------
  function lockPage() {
    if (!gutterHolds) {
      const bar = innerWidth - html.clientWidth;
      if (bar > 0) html.style.paddingRight = `${bar}px`;
    }
    html.classList.add("pv-locked");
    page.inert = true;
  }

  function unlockPage() {
    html.classList.remove("pv-locked");
    html.style.paddingRight = "";
    page.inert = false;
  }

  function cancelAnims() {
    for (const a of state.anims) a.cancel();
    state.anims = [];
  }

  // ------------------------------------------------------------------------------------------------ open -------------
  // `from`: where the flight begins when it is not the card's own poster (a preview in the chooser), and `radius` the
  // corners it has there.
  function openViewer(info, mode = "poster", { push = true, animate = true, from: origin = null, radius = 0 } = {}) {
    if (!info) return;
    if (state.open) {
      jumpTo(info, mode);
      return;
    }
    if (choosing) closeChooser({ handoff: true, instant: true });
    const visible = visibleInfos();
    state.list = visible.includes(info) ? visible : infos.slice();
    state.index = state.list.indexOf(info);
    state.mode = mode === "outside" && info.outside ? "outside" : "poster";
    state.open = true;
    state.closing = false;
    ensureActivityStyles();
    lockPage();
    // The view asked for is there from the first frame: an outside view chosen in the panel flies as itself, not as the
    // poster turning into it.
    viewer.classList.add("is-opening");
    requestAnimationFrame(() => requestAnimationFrame(() => viewer.classList.remove("is-opening")));
    viewer.hidden = false;
    setChromeDim(1, 1);
    measure();
    resetZoom();
    fillAll();
    updateChrome();
    statusKind = "";
    status.hidden = true;

    const from = origin || (info.img ? info.img.getBoundingClientRect() : null);
    let entrance;
    if (animate && !reduceMotion.matches && from && onScreen(from)) entrance = flyIn(info, from, radius);
    else {
      entrance = reduceMotion.matches ? 140 : 200;
      state.anims.push(viewer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: entrance, easing: "ease-out" }));
    }
    // A double-click or double-tap opens with its first press: its second must not close or zoom what it opened.
    state.calmUntil = performance.now() + Math.max(entrance + 150, 500);
    endGesture();
    lastTap = null;

    closeBtn.focus({ preventScroll: true });
    holdScroll();
    if (push) history.pushState(history.state, "", hashFor(info, shows(current())));
    else replaceHash(); // a link may name a view the poster has not got (#FW02-outside): the address says what is shown
    state.pushed = push;
    loadCurrent();
  }

  function flyIn(info, from, radius = 0) {
    const slot = current();
    const to = frameBox();
    const scale = from.width / to.width;
    info.card.classList.add("is-flying");
    viewer.classList.add("is-flying");
    const start = { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${scale})` };
    const end = { transform: "none" };
    if (radius) {
      // A preview's rounded corners square off as it lands (in the frame's own pixels, before its scale).
      start.clipPath = `inset(0 round ${(radius / scale).toFixed(2)}px)`;
      end.clipPath = "inset(0 round 0px)";
    }
    const flight = slot.frame.animate([start, end], { duration: 460, easing: EASE });
    state.anims.push(flight);
    for (const part of chrome) {
      const isBackdrop = part === backdrop;
      state.anims.push(
        part.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: isBackdrop ? 340 : 240,
          delay: isBackdrop ? 0 : 170,
          easing: "ease-out",
          fill: "backwards",
        }),
      );
    }
    const land = () => {
      info.card.classList.remove("is-flying");
      if (!state.closing) viewer.classList.remove("is-flying");
    };
    flight.finished.then(land, land);
    return 460;
  }

  // Moves an open viewer to another card without animation (a link or the history named it).
  function jumpTo(info, mode) {
    finishNav();
    resetZoom();
    if (!state.list.includes(info)) state.list = infos.slice();
    state.index = state.list.indexOf(info);
    state.mode = mode === "outside" && info.outside ? "outside" : "poster";
    fillAll();
    updateChrome();
    replaceHash();
    loadCurrent();
    announce();
  }

  // ------------------------------------------------------------------------------------------------ close ------------
  function closeViewer({ fromHistory = false } = {}) {
    if (!state.open || state.closing) return;
    state.closing = true;
    endGesture();
    finishNav();
    // Freeze whatever is in flight where it is, then fly home from there.
    const slot = current();
    const dragged = slot.frame.style.transform || "none";
    cancelAnims();
    resetZoom();
    clearTimeout(statusTimer);
    status.hidden = true;

    if (!fromHistory) {
      if (state.pushed) {
        state.skipPop = true;
        history.back();
      } else {
        history.replaceState(history.state, "", plainUrl());
      }
    }
    state.pushed = false;

    const info = slot.info;
    say("");
    // A Back of the browser's own closes from its popstate, and the traversal's scroll restore comes just after that
    // event: the sheet is measured, and scrolled to the poster, a frame later. (Mostly there is nothing to undo: the
    // entry carries "manual" since the viewer opened; but a viewer reopened by Forward stands on another entry.)
    if (fromHistory) requestAnimationFrame(() => flyHome(slot, info, dragged));
    else flyHome(slot, info, dragged);
  }

  function flyHome(slot, info, dragged) {
    if (!state.closing) return;
    // The sheet behind follows the viewer: closing lands on the poster you were looking at.
    let to = info.img ? info.img.getBoundingClientRect() : null;
    if (to && to.width > 0 && !mostlyOnScreen(to)) {
      info.card.scrollIntoView({ block: "center", inline: "nearest" });
      to = info.img.getBoundingClientRect();
    }
    const done = () => finishClose(info);
    if (!reduceMotion.matches && to && onScreen(to)) {
      info.card.classList.add("is-flying");
      viewer.classList.add("is-flying");
      slot.slide.dataset.show = "poster"; // an outside view turns back into the poster as it lands
      const box = frameBox();
      const scale = to.width / box.width;
      const flight = slot.frame.animate(
        [{ transform: dragged }, { transform: `translate(${to.left - box.left}px, ${to.top - box.top}px) scale(${scale})` }],
        { duration: 400, easing: EASE, fill: "forwards" },
      );
      state.anims.push(flight);
      const fromBackdrop = parseFloat(getComputedStyle(backdrop).opacity) || 1;
      state.anims.push(backdrop.animate([{ opacity: fromBackdrop }, { opacity: 0 }], { duration: 380, easing: "ease-out", fill: "forwards" }));
      for (const part of chrome) {
        if (part !== backdrop) state.anims.push(part.animate([{ opacity: 0 }], { duration: 180, easing: "ease-out", fill: "forwards" }));
      }
      flight.finished.then(done, done);
    } else {
      const fade = viewer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reduceMotion.matches ? 120 : 160, fill: "forwards" });
      state.anims.push(fade);
      fade.finished.then(done, done);
    }
  }

  function finishClose(info) {
    if (!state.closing) return;
    cancelAnims();
    viewer.hidden = true;
    viewer.classList.remove("is-panning", "is-settling", "is-flying", "is-dismissing");
    delete viewer.dataset.zoomed;
    setChromeDim(1, 1);
    track.style.transform = "";
    for (const slot of slots) {
      slot.frame.style.transform = "";
      slot.info = null;
      clearLayer(slot.poster);
      clearLayer(slot.outside);
    }
    info.card.classList.remove("is-flying");
    unlockPage();
    state.open = false;
    state.closing = false;
    statusKind = "";
    live.textContent = "";
    releaseScroll();
    if (info.button && !info.card.closest("[hidden]")) {
      info.button.focus({ preventScroll: true });
      return;
    }
    // The poster is in a collection the filter hides (/posters/, opened by a link): focus goes to the filter that is
    // on, or else to the first poster in view, and the page shows it.
    const fallback =
      document.querySelector('.filter-pill[aria-pressed="true"]') ||
      (visibleInfos()[0] && visibleInfos()[0].button) ||
      null;
    if (fallback) fallback.focus();
  }

  // ------------------------------------------------------------------------------------------------ navigation -------
  function go(delta, fromX = 0) {
    if (!state.open || state.closing) return;
    const n = state.list.length;
    if (n < 2) {
      settleTrack(fromX);
      return;
    }
    finishNav();
    resetZoom();
    state.index = (state.index + delta + n) % n;
    if (reduceMotion.matches) {
      rotate(delta);
      state.anims.push(current().slide.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: "ease-out" }));
      return;
    }
    const target = -delta * state.geo.step;
    track.style.transform = `translate3d(${target}px, 0, 0)`;
    const duration = Math.round(clamp(Math.abs(target - fromX) * 0.42, 200, 420));
    const anim = track.animate([{ transform: `translate3d(${fromX}px, 0, 0)` }, { transform: `translate3d(${target}px, 0, 0)` }], {
      duration,
      easing: EASE,
    });
    state.nav = { anim, delta };
    showHeading(slots[1 + delta]);
    anim.finished.then(
      () => {
        if (state.nav && state.nav.anim === anim) commitNav();
      },
      () => {},
    );
  }

  // The heading changes as the slide starts, not when it lands.
  function showHeading(slot) {
    counterEl.textContent = `${state.index + 1} / ${state.list.length}`;
    countWords.textContent = `Poster ${state.index + 1} of ${state.list.length}: `;
    codeEl.textContent = slot.info.code;
    titleEl.textContent = slot.info.title;
  }

  function finishNav() {
    if (!state.nav) return;
    state.nav.anim.cancel();
    commitNav();
  }

  function commitNav() {
    const { delta } = state.nav;
    state.nav = null;
    rotate(delta);
  }

  function rotate(delta) {
    const n = state.list.length;
    if (delta > 0) slots.push(slots.shift());
    else slots.unshift(slots.pop());
    track.style.transform = "";
    place();
    fill(delta > 0 ? slots[2] : slots[0], (state.index + delta + n) % n);
    for (const slot of slots) slot.slide.dataset.show = shows(slot);
    updateChrome();
    replaceHash();
    loadCurrent();
    announce();
  }

  function settleTrack(fromX) {
    track.style.transform = "";
    if (!fromX || reduceMotion.matches) return;
    state.anims.push(
      track.animate([{ transform: `translate3d(${fromX}px, 0, 0)` }, { transform: "translate3d(0, 0, 0)" }], { duration: 260, easing: EASE }),
    );
  }

  function setMode(mode) {
    const slot = current();
    if (!slot.info || (mode === "outside" && !slot.info.outside)) return;
    if (state.mode === mode && shows(slot) === mode) return;
    state.mode = mode;
    for (const s of slots) applyShow(s);
    updateChrome();
    replaceHash();
    loadCurrent();
    say(mode === "outside" ? "Outside the Hall" : "Poster");
  }

  // ------------------------------------------------------------------------------------------------ zoom -------------
  function applyZoom(animate = false) {
    const el = current().zoom;
    el.classList.toggle("is-easing", animate && !reduceMotion.matches);
    el.style.transform = zoom.s === 1 && zoom.x === 0 && zoom.y === 0 ? "" : `translate3d(${zoom.x}px, ${zoom.y}px, 0) scale(${zoom.s})`;
    if (zoom.s > 1.001) viewer.dataset.zoomed = "";
    else delete viewer.dataset.zoomed;
  }

  function clampZoom() {
    const g = state.geo;
    zoom.s = clamp(zoom.s, 1, MAX_ZOOM);
    if (zoom.s <= 1.001) {
      zoom.s = 1;
      zoom.x = 0;
      zoom.y = 0;
      return;
    }
    const mx = Math.max(0, (g.fw * zoom.s - g.w) / 2);
    const my = Math.max(0, (g.fh * zoom.s - g.h) / 2);
    zoom.x = clamp(zoom.x, -mx, mx);
    zoom.y = clamp(zoom.y, -my, my);
  }

  function zoomTo(scale, clientX, clientY, animate) {
    const g = state.geo;
    const px = clientX - g.cx;
    const py = clientY - g.cy;
    const k = scale / zoom.s;
    zoom.x = px - (px - zoom.x) * k;
    zoom.y = py - (py - zoom.y) * k;
    zoom.s = scale;
    clampZoom();
    applyZoom(animate);
  }

  function resetZoom(animate = false) {
    zoom.s = 1;
    zoom.x = 0;
    zoom.y = 0;
    if (state.geo) applyZoom(animate);
  }

  // A double-tap zooms to about the full file's own pixels on this screen: between 2x and 4x.
  function detailScale() {
    const slot = current();
    const hi = slot[shows(slot)].hi;
    const width = hi.naturalWidth || FULL_WIDTH;
    return clamp(width / (state.geo.fw * (window.devicePixelRatio || 1)), 2, 4);
  }

  function toggleZoom(clientX, clientY) {
    if (zoom.s > 1.001) resetZoom(true);
    else zoomTo(detailScale(), clientX, clientY, true);
  }

  // ------------------------------------------------------------------------------------------------ gestures ---------
  const pointers = new Map();
  let gesture = null;
  let lastTap = null;
  let lastPointerType = "mouse";

  function endGesture() {
    gesture = null;
    pointers.clear();
    viewer.classList.remove("is-panning");
    current().zoom.classList.remove("is-moving");
  }

  function velocity(samples) {
    if (samples.length < 2) return { x: 0, y: 0 };
    const last = samples[samples.length - 1];
    const first = samples.find((s) => last[2] - s[2] <= 100) || samples[0];
    const dt = Math.max(1, last[2] - first[2]);
    return { x: (last[0] - first[0]) / dt, y: (last[1] - first[1]) / dt };
  }

  function dismissAt(dx, dy) {
    const g = state.geo;
    const d = Math.max(0, dy);
    const k = Math.min(1, d / (g.h * 0.55));
    const s = 1 - k * 0.24;
    // the frame scales about its own centre (its transform origin is its corner, for the flight)
    const tx = dx * 0.35 + ((1 - s) * g.fw) / 2;
    const ty = d + ((1 - s) * g.fh) / 2;
    viewer.classList.add("is-dismissing");
    current().frame.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${s})`;
    setChromeDim(Math.max(0, 1 - k * 2.2), 1 - k * 0.7);
  }

  function settleDismiss() {
    const frame = current().frame;
    const from = frame.style.transform || "none";
    frame.style.transform = "";
    viewer.classList.add("is-settling");
    setChromeDim(1, 1);
    if (!reduceMotion.matches) state.anims.push(frame.animate([{ transform: from }, { transform: "none" }], { duration: 260, easing: EASE }));
    setTimeout(() => viewer.classList.remove("is-settling", "is-dismissing"), 280);
  }

  function beginPinch() {
    if (gesture && gesture.kind === "swipe") {
      const m = /translate3d\((-?[\d.]+)px/.exec(track.style.transform);
      settleTrack(m ? parseFloat(m[1]) : 0);
    }
    if (gesture && gesture.kind === "dismiss") settleDismiss();
    const [a, b] = [...pointers.values()];
    const g = state.geo;
    gesture = {
      kind: "pinch",
      d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      mx0: (a.x + b.x) / 2 - g.cx,
      my0: (a.y + b.y) / 2 - g.cy,
      s0: zoom.s,
      x0: zoom.x,
      y0: zoom.y,
    };
    current().zoom.classList.add("is-moving");
    current().zoom.classList.remove("is-easing");
  }

  function movePinch() {
    const [a, b] = [...pointers.values()];
    const g = state.geo;
    const p = gesture;
    const s = clamp((p.s0 * (Math.hypot(a.x - b.x, a.y - b.y) || 1)) / p.d0, 0.7, MAX_ZOOM * 1.25);
    const mx = (a.x + b.x) / 2 - g.cx;
    const my = (a.y + b.y) / 2 - g.cy;
    // the point that was under the fingers stays under them
    zoom.x = mx - ((p.mx0 - p.x0) * s) / p.s0;
    zoom.y = my - ((p.my0 - p.y0) * s) / p.s0;
    zoom.s = s;
    applyZoom(false);
  }

  function endPinch() {
    gesture = null;
    current().zoom.classList.remove("is-moving");
    clampZoom();
    applyZoom(true);
  }

  stage.addEventListener("pointerdown", (event) => {
    if (!state.open || state.closing) return;
    lastPointerType = event.pointerType;
    if (performance.now() < state.calmUntil) return; // the tail of the double-click or double-tap that opened it
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (event.pointerType === "mouse") event.preventDefault(); // no text selection or image drag
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {
      /* the pointer has already gone */
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      beginPinch();
      return;
    }
    if (pointers.size > 2) return;
    finishNav();
    gesture = {
      kind: "pending",
      id: event.pointerId,
      type: event.pointerType,
      x0: event.clientX,
      y0: event.clientY,
      zx: zoom.x,
      zy: zoom.y,
      onFrame: insideFrame(event.clientX, event.clientY),
      samples: [[event.clientX, event.clientY, event.timeStamp]],
    };
  });

  stage.addEventListener("pointermove", (event) => {
    const p = pointers.get(event.pointerId);
    if (!p || !state.open) return;
    p.x = event.clientX;
    p.y = event.clientY;
    if (gesture && gesture.kind === "pinch") {
      if (pointers.size >= 2) movePinch();
      return;
    }
    if (!gesture || gesture.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x0;
    const dy = event.clientY - gesture.y0;
    gesture.samples.push([event.clientX, event.clientY, event.timeStamp]);
    if (gesture.samples.length > 8) gesture.samples.shift();
    if (gesture.kind === "pending") {
      if (Math.hypot(dx, dy) < 8) return;
      if (zoom.s > 1.001) gesture.kind = "pan";
      else if (gesture.type === "mouse") gesture.kind = "none";
      else if (Math.abs(dx) > Math.abs(dy)) gesture.kind = "swipe";
      else if (dy > 0) gesture.kind = "dismiss";
      else gesture.kind = "none";
      if (gesture.kind === "pan") {
        viewer.classList.add("is-panning");
        current().zoom.classList.add("is-moving");
        current().zoom.classList.remove("is-easing");
      }
    }
    if (gesture.kind === "pan") {
      zoom.x = gesture.zx + dx;
      zoom.y = gesture.zy + dy;
      clampZoom();
      applyZoom(false);
    } else if (gesture.kind === "swipe") {
      const x = state.list.length < 2 ? dx * 0.25 : dx;
      track.style.transform = `translate3d(${x}px, 0, 0)`;
    } else if (gesture.kind === "dismiss") {
      dismissAt(dx, dy);
    }
  });

  function pointerEnds(event) {
    if (!pointers.delete(event.pointerId)) return;
    if (gesture && gesture.kind === "pinch") {
      if (pointers.size < 2) endPinch();
      return;
    }
    if (!gesture || gesture.id !== event.pointerId) return;
    const g = gesture;
    gesture = null;
    const dx = event.clientX - g.x0;
    const dy = event.clientY - g.y0;
    const v = velocity(g.samples);
    viewer.classList.remove("is-panning");
    current().zoom.classList.remove("is-moving");
    if (event.type === "pointercancel") {
      if (g.kind === "swipe") settleTrack(dx);
      if (g.kind === "dismiss") settleDismiss();
      return;
    }
    if (g.kind === "pending") {
      tap(event, g);
    } else if (g.kind === "swipe") {
      const far = Math.abs(dx) > state.geo.w * 0.18;
      const flick = Math.abs(v.x) > 0.45 && Math.abs(dx) > 24;
      if (state.list.length > 1 && (far || flick)) go(dx < 0 ? 1 : -1, dx);
      else settleTrack(dx);
    } else if (g.kind === "dismiss") {
      if (dy > state.geo.h * 0.16 || (v.y > 0.55 && dy > 32)) closeViewer();
      else settleDismiss();
    }
  }
  stage.addEventListener("pointerup", pointerEnds);
  stage.addEventListener("pointercancel", pointerEnds);

  function tap(event, g) {
    if (g.type === "mouse") {
      if (!g.onFrame && zoom.s <= 1.001) closeViewer(); // a click beside the poster; a double-click zooms
      return;
    }
    const now = event.timeStamp;
    if (lastTap && now - lastTap.t < 320 && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 40) {
      lastTap = null;
      toggleZoom(event.clientX, event.clientY);
      return;
    }
    lastTap = { t: now, x: event.clientX, y: event.clientY };
    if (!g.onFrame && zoom.s <= 1.001) closeViewer(); // a tap beside the poster
  }

  stage.addEventListener("dblclick", (event) => {
    if (!state.open || state.closing || lastPointerType !== "mouse") return; // a touch double-tap is handled above
    if (performance.now() < state.calmUntil) return;
    if (insideFrame(event.clientX, event.clientY) || zoom.s > 1.001) toggleZoom(event.clientX, event.clientY);
  });

  stage.addEventListener(
    "wheel",
    (event) => {
      if (!state.open) return;
      event.preventDefault();
      if (event.ctrlKey) {
        const dy = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
        zoomTo(clamp(zoom.s * Math.exp(-clamp(dy, -60, 60) * 0.01), 1, MAX_ZOOM), event.clientX, event.clientY, false);
      } else if (zoom.s > 1.001) {
        zoom.x -= event.deltaX;
        zoom.y -= event.deltaY;
        clampZoom();
        applyZoom(false);
      }
    },
    { passive: false },
  );

  // Safari on a Mac reports a trackpad pinch as gesture events, not as ctrl+wheel.
  if ("ongesturestart" in window && !("ontouchstart" in window)) {
    let start = 1;
    stage.addEventListener("gesturestart", (event) => {
      event.preventDefault();
      start = zoom.s;
    });
    stage.addEventListener("gesturechange", (event) => {
      event.preventDefault();
      zoomTo(clamp(start * event.scale, 1, MAX_ZOOM), event.clientX, event.clientY, false);
    });
    stage.addEventListener("gestureend", (event) => event.preventDefault());
  }
  // Nothing behind the viewer scrolls or zooms while it is open.
  viewer.addEventListener("touchmove", (event) => event.preventDefault(), { passive: false });
  viewer.addEventListener("gesturestart", (event) => event.preventDefault());

  // ------------------------------------------------------------------------------------------------ buttons, keys -----
  prevBtn.addEventListener("click", () => go(-1));
  nextBtn.addEventListener("click", () => go(1));
  closeBtn.addEventListener("click", () => closeViewer());
  for (const button of modeButtons) button.addEventListener("click", () => setMode(button.dataset.mode));

  function trapFocus(event) {
    const items = Array.from(viewer.querySelectorAll("button, a[href]")).filter(
      (el) => !el.disabled && !el.closest("[hidden]") && el.getClientRects().length > 0,
    );
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const at = document.activeElement;
    if (event.shiftKey && (at === first || !viewer.contains(at))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (at === last || !viewer.contains(at))) {
      event.preventDefault();
      first.focus();
    }
  }

  document.addEventListener("keydown", (event) => {
    if (!state.open || state.closing) return;
    if (event.key === "Tab") {
      trapFocus(event);
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return; // the browser's own shortcuts
    const g = state.geo;
    switch (event.key) {
      case "Escape":
        event.preventDefault();
        if (zoom.s > 1.001) resetZoom(true);
        else closeViewer();
        break;
      case "ArrowLeft":
        event.preventDefault();
        go(-1);
        break;
      case "ArrowRight":
        event.preventDefault();
        go(1);
        break;
      case "o":
      case "O":
        if (current().info && current().info.outside) {
          event.preventDefault();
          setMode(shows(current()) === "outside" ? "poster" : "outside");
        }
        break;
      case "+":
      case "=":
        event.preventDefault();
        zoomTo(clamp(zoom.s * 1.5, 1, MAX_ZOOM), g.cx, g.cy, true);
        break;
      case "-":
      case "_":
        event.preventDefault();
        zoomTo(clamp(zoom.s / 1.5, 1, MAX_ZOOM), g.cx, g.cy, true);
        break;
      case "0":
        event.preventDefault();
        resetZoom(true);
        break;
      default:
    }
  });

  document.addEventListener("focusin", (event) => {
    if (state.open && !state.closing && !viewer.contains(event.target)) closeBtn.focus({ preventScroll: true });
  });

  let resizeFrame = 0;
  window.addEventListener("resize", () => {
    if (!state.open) return;
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      if (!state.open || state.closing) return;
      finishNav();
      measure();
      clampZoom();
      applyZoom(false);
    });
  });

  window.addEventListener("popstate", () => {
    if (state.skipPop) {
      state.skipPop = false;
      if (!state.open) releaseScroll(); // the viewer finished closing before its own Back landed
      if (!state.open || state.closing) return;
    }
    if (state.closing) return; // the viewer is already on its way back to its card
    const target = fromHash();
    if (!target) {
      if (state.open) closeViewer({ fromHistory: true });
      return;
    }
    if (state.open) jumpTo(target.info, target.mode);
    else openViewer(target.info, target.mode, { push: false });
  });

  // ------------------------------------------------------------------------------------------------ the cards --------
  for (const info of infos) {
    if (!info.button) continue;
    if (info.outside) {
      info.button.setAttribute("aria-label", `View ${info.code}: enlarge it, or see it outside the Hall`);
      info.button.setAttribute("aria-haspopup", "dialog");
    }
    info.button.addEventListener("click", () => (info.outside ? openChooser(info) : openViewer(info, "poster")));
  }

  const linked = fromHash();
  if (linked) openViewer(linked.info, linked.mode, { push: false, animate: false });
}
