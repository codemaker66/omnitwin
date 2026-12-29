// Style corpus: runs in every page of the browser cases, before the app. Several times a second it looks whether the page holds an element that no page
// before it held (its tag, classes, marks and all that stands above it), and if so hands the whole page, as markup, to a collector on this machine.
// It changes nothing in the page and asks for nothing. Its clock is a worker's own, so that a case that stops the page's clock does not stop it.
(() => {
  if (window.__styleCorpus !== undefined || window.top !== window) return;
  window.__styleCorpus = 1;
  const Socket = window.WebSocket, sent = new Set(), waiting = [];
  let line = null, dirty = true, asked = new Map(), n = 0;
  const open = () => {
    try { line = new Socket("ws://127.0.0.1:__PORT__/"); } catch { line = null; return; }
    line.onopen = () => { for (const m of waiting.splice(0)) line.send(m); };
    line.onmessage = (e) => { const { want, id } = JSON.parse(e.data); const page = asked.get(id); asked.delete(id); if (want && page !== undefined) say({ kind: "page", id, page }); };
    line.onclose = () => { line = null; };
  };
  const say = (o) => { const m = JSON.stringify(o); if (line !== null && line.readyState === 1) line.send(m); else { if (waiting.length < 40) waiting.push(m); if (line === null) open(); } };
  const VOLATILE = /^(style|d|points|x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|width|height|transform|href|src|srcset|value|title|alt|content|viewBox|offset|for|xlink:href|aria-label|aria-valuenow|aria-valuetext|datetime|poster|integrity|nonce)$/;
  const hash = (s, h = 5381) => { for (let i = 0; i < s.length; i += 1) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h; };
  const own = (el) => { let s = el.localName; const names = el.getAttributeNames(); for (const a of names) { if (VOLATILE.test(a)) { s += `[${a}]`; continue; } s += `[${a}=${(el.getAttribute(a) ?? "").replace(/\d+/g, "#").slice(0, 200)}]`; }
    if ("checked" in el && el.checked) s += ":checked"; if ("disabled" in el && el.disabled) s += ":disabled"; if ("value" in el && el.value === "") s += ":empty"; if ("open" in el && el.open === true) s += ":open"; return s; };
  const paths = () => {
    const seen = new Set();
    const walk = (el, above) => {
      const h = hash(own(el), above); let i = 0; const kids = el.children, last = kids.length - 1; let before = 0;
      for (const kid of kids) { if (kid.localName === "script") { i += 1; continue; } const place = (i === 0 ? 1 : 0) + (i === last ? 2 : 0); const k = walk(kid, hash(`${place}|${before}`, h)); before = hash(`${kid.localName}.${kid.getAttribute("class") ?? ""}`); seen.add(k); i += 1; }
      seen.add(h); return h;
    };
    walk(document.documentElement, 1); return seen;
  };
  const markup = () => {
    const copy = document.documentElement.cloneNode(true), from = [...document.documentElement.querySelectorAll("input,select,textarea,dialog,details,option,[popover]")], to = [...copy.querySelectorAll("input,select,textarea,dialog,details,option,[popover]")];
    from.forEach((el, i) => { const t = to[i]; if (t === undefined) return; if ("checked" in el) { if (el.checked) t.setAttribute("checked", ""); else t.removeAttribute("checked"); } if (el.localName === "input" || el.localName === "textarea") { t.removeAttribute("value"); if (el.value !== "") { if (el.localName === "input") t.setAttribute("value", "x"); else t.textContent = "x"; } }
      if (el.localName === "option") { if (el.selected) t.setAttribute("selected", ""); else t.removeAttribute("selected"); } try { if (el.matches(":modal")) t.setAttribute("data-corpus-modal", ""); if (el.hasAttribute("popover") && el.matches(":popover-open")) t.setAttribute("data-corpus-popover", ""); } catch { /* an older browser */ } });
    for (const s of copy.querySelectorAll("script,noscript,template,link,style")) s.remove();
    for (const p of copy.querySelectorAll("[d]")) p.setAttribute("d", "");
    return copy.outerHTML;
  };
  const sheets = () => {
    const out = [];
    for (const s of document.styleSheets) { const at = s.ownerNode; const media = s.media?.mediaText ?? ""; if (at instanceof HTMLLinkElement) { out.push({ file: at.href.split("/").pop().split("?")[0], from: new URL(at.href).origin === location.origin ? "" : at.href, media, off: s.disabled }); continue; }
      let css = ""; try { css = [...s.cssRules].map((r) => r.cssText).join("\n"); } catch { css = ""; } out.push({ css, media, off: s.disabled }); }
    for (const s of document.adoptedStyleSheets ?? []) out.push({ css: [...s.cssRules].map((r) => r.cssText).join("\n"), media: "", off: s.disabled, adopted: true });
    return out;
  };
  const look = () => {
    if (!dirty || document.body === null) return; dirty = false;
    const all = [...paths()], fresh = all.filter((h) => !sent.has(h)); if (fresh.length === 0) return;
    for (const h of fresh) sent.add(h);
    n += 1; const id = `${String(Math.round(performance.timeOrigin))}-${String(n)}`, m = (q) => matchMedia(q).matches;
    asked.set(id, { where: location.pathname + location.search, wide: innerWidth, tall: innerHeight, less: m("(prefers-reduced-motion: reduce)"), print: m("print"), coarse: m("(pointer: coarse)"), hover: m("(hover: hover)"), dark: m("(prefers-color-scheme: dark)"), forced: m("(forced-colors: active)"), sheets: sheets(), html: markup() });
    if (asked.size > 12) asked.delete(asked.keys().next().value);
    say({ kind: "paths", id, paths: fresh });
  };
  const start = () => { new MutationObserver(() => { dirty = true; }).observe(document, { subtree: true, childList: true, attributes: true });
    addEventListener("change", () => { dirty = true; }, true); addEventListener("input", () => { dirty = true; }, true); addEventListener("resize", () => { dirty = true; });
    const clock = new Worker(URL.createObjectURL(new Blob(["setInterval(() => postMessage(0), 150)"], { type: "text/javascript" }))); clock.onmessage = () => { try { look(); } catch (e) { say({ kind: "error", what: String(e), where: location.pathname }); } }; };
  open(); start();
})();
