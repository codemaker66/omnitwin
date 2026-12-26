// How long somebody who has never been here waits for the sign-in form of the live site, visit after visit, and what is still
// unanswered when it takes long. It only reads: no request that writes leaves the browser, nothing is typed, nobody signs in.
//   node signin.mjs <out> <visits> [<engine>]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
const engines = createRequire(join(process.cwd(), "package.json"))("@playwright/test");
const [out, visits = "40", engine = "chromium"] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const SITE = "https://venviewer.com", LONG = 8_000, LIMIT = 75_000;
const live = readFileSync(new URL("./live.mjs", import.meta.url), "utf8");
const readOnly = live.slice(live.indexOf("function readOnly()"), live.indexOf("async function visitor"));
const browser = await engines[engine].launch(); const rows = [];
/** When each part of the form first stood in its place, and what each was, as somebody could have seen it. */
function firsts() {
  const seen = {}; Object.defineProperty(window, "__firsts", { value: seen });
  const note = (name, element) => { if (element !== null && element !== undefined && seen[name] === undefined) seen[name] = { at: Math.round(performance.now()), what: `${element.tagName.toLowerCase()}.${String(element.className).split(" ").slice(0, 2).join(".")}`, box: (({ width, height }) => `${Math.round(width)}x${Math.round(height)}`)(element.getBoundingClientRect()), words: (element.innerText ?? "").replaceAll(/\s+/gu, " ").slice(0, 60) }; };
  const look = () => {
    const place = document.querySelector(".auth-page__form-shell"); if (place === null) return;
    note("place", place);
    const waits = place.querySelector(".auth-page__loading, .sign-in-wait"); note("waits", waits);
    if (seen.waits !== undefined && waits === null) note("noWords", place);
    note("host", place.querySelector("[data-clerk-component]")); note("root", place.querySelector(".cl-rootBox"));
    note("form", [...place.querySelectorAll("*")].find((element) => !element.matches("[data-clerk-component], .cl-rootBox") && element.closest(".auth-page__loading, .sign-in-wait") === null));
    note("field", place.querySelector("input[name=identifier]"));
  };
  new MutationObserver(look).observe(document, { childList: true, subtree: true });
}
const short = (address) => { const { host, pathname } = new URL(address); return `${host}${pathname}`.slice(0, 90); };
for (let visit = 1; visit <= Number(visits); visit += 1) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", timezoneId: "Europe/London", serviceWorkers: "block" });
  await context.addInitScript(`(${readOnly})()`); await context.addInitScript(firsts);
  const page = await context.newPage(); const asked = new Map(); const said = []; const errors = [];
  const zero = Date.now(), at = () => Date.now() - zero;
  page.on("request", (request) => { asked.set(request, { what: `${request.method()} ${short(request.url())}`, sent: at() }); });
  page.on("response", (answer) => { const row = asked.get(answer.request()); if (row) { row.status = answer.status(); row.began = at(); } });
  page.on("requestfinished", (request) => { const row = asked.get(request); if (row) row.ended = at(); });
  page.on("requestfailed", (request) => { const row = asked.get(request); if (row) { row.ended = at(); row.failed = request.failure()?.errorText ?? "?"; } });
  page.on("console", (message) => { if (message.type() === "error" || message.type() === "warning") said.push(`${at()} ${message.text().slice(0, 200)}`); });
  page.on("pageerror", (error) => { errors.push(`${at()} ${error.message.slice(0, 200)}`); });
  const field = page.locator("input[name=identifier]");
  const state = () => page.evaluate(() => ({
    words: (document.querySelector(".auth-page__form-shell")?.innerText ?? document.body.innerText).replaceAll(/\s+/gu, " ").slice(0, 120),
    clerk: window.Clerk === undefined ? "no script" : `${window.Clerk.status ?? "?"}, loaded ${String(window.Clerk.loaded)}, client ${window.Clerk.client === undefined ? "none" : "there"}`,
    form: window.__internal_ClerkUICtor === undefined ? "no form script" : "form script there", refused: window.__refused,
  })).catch((error) => ({ words: String(error).slice(0, 100) }));
  const waiting = () => [...asked.values()].filter((row) => row.ended === undefined).map((row) => `${row.what} sent ${row.sent}${row.began === undefined ? "" : ` began ${row.began} (${row.status})`}`);
  let shown = null, late = null;
  try {
    await page.goto(`${SITE}/login`, { waitUntil: "commit", timeout: 30_000 });
    shown = await field.waitFor({ timeout: LONG }).then(at, () => null);
    if (shown === null) {
      late = { at: at(), ...(await state()), waiting: waiting() };
      console.log(`visit ${visit}: no form after ${late.at} ms: "${late.words}"; ${late.clerk}; ${late.form}; still unanswered: ${late.waiting.join(" | ") || "nothing"}`);
      shown = await field.waitFor({ timeout: LIMIT - LONG }).then(at, () => null);
      const end = await state(); console.log(`  ${shown === null ? `never in ${LIMIT} ms` : `came at ${shown} ms`}: "${end.words}"; ${end.clerk}; ${waiting().join(" | ") || "nothing unanswered"}`);
      await page.screenshot({ path: join(out, `late-${visit}.png`) }).catch(() => undefined);
    }
  } catch (error) { console.log(`visit ${visit}: ${String(error).slice(0, 200)}`); }
  const slowest = [...asked.values()].filter((row) => row.ended !== undefined).sort((a, b) => (b.ended - b.sent) - (a.ended - a.sent)).slice(0, 3).map((row) => `${row.what} ${row.ended - row.sent} ms${row.failed ? ` ${row.failed}` : ""}`);
  const parts = await page.evaluate(() => window.__firsts).catch(() => ({}));
  rows.push({ visit, shown, late, slowest, said, errors, parts, refused: (await state()).refused ?? [], asked: late === null ? asked.size : [...asked.values()] });
  await context.close();
}
await browser.close();
const times = rows.map((row) => row.shown ?? Infinity).sort((a, b) => a - b), part = (share) => times[Math.min(times.length - 1, Math.ceil(times.length * share) - 1)];
console.log(`${engine}: ${rows.length} visits, the form after ${part(0.5)} ms (half), ${part(0.9)} (90 of 100), ${times.at(-1)} (the longest); ${rows.filter((row) => row.shown === null || row.shown > LONG).length} took more than ${LONG} ms`);
// The order in which the form's parts come, and how long nothing at all stands there: from the last words to the first part.
const each = (name) => rows.map((row) => row.parts?.[name]?.at).filter((time) => time !== undefined).sort((a, b) => a - b), of = (list, share) => list.length === 0 ? "-" : list[Math.min(list.length - 1, Math.ceil(list.length * share) - 1)];
console.log(`  first seen (half / 90 of 100 / longest, ms from the page's start): ${["place", "waits", "noWords", "host", "root", "form", "field"].map((name) => `${name} ${of(each(name), 0.5)} / ${of(each(name), 0.9)} / ${of(each(name), 1)} (${each(name).length})`).join("; ")}`);
const empty = rows.filter((row) => row.parts?.noWords !== undefined && row.parts?.form !== undefined).map((row) => row.parts.form.at - row.parts.noWords.at).sort((a, b) => a - b);
console.log(`  nothing in the place, neither words nor form: ${of(empty, 0.5)} ms (half), ${of(empty, 0.9)} (90 of 100), ${of(empty, 1)} (longest), of ${empty.length} visits; from the first part to the field: ${((gaps) => `${of(gaps, 0.5)} / ${of(gaps, 0.9)} / ${of(gaps, 1)} ms`)(rows.filter((row) => row.parts?.field !== undefined && row.parts?.form !== undefined).map((row) => row.parts.field.at - row.parts.form.at).sort((a, b) => a - b))}`);
console.log(`  the first part was: ${[...new Set(rows.map((row) => row.parts?.form === undefined ? "none" : `${row.parts.form.what} ${row.parts.form.box} "${row.parts.form.words}"`))].slice(0, 6).join(" | ")}`);
for (const row of rows.filter(({ said: words, errors: thrown }) => words.length + thrown.length > 0).slice(0, 8)) console.log(`  visit ${row.visit} said: ${[...row.said, ...row.errors].slice(0, 4).join(" || ")}`);
console.log(`  kept back: ${[...new Set(rows.flatMap((row) => row.refused))].slice(0, 6).join(", ") || "nothing"}`);
console.log(`  slowest requests of the five longest visits: ${[...rows].sort((a, b) => (b.shown ?? 1e9) - (a.shown ?? 1e9)).slice(0, 5).map((row) => `[${row.visit}: ${row.shown}] ${row.slowest.join("; ")}`).join(" ### ")}`);
writeFileSync(join(out, `signin-${engine}.json`), JSON.stringify(rows, null, 1));
