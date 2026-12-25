// What stands on the paper when somebody prints from a phone at once, a little later and when all is there; and whole pages to look at: phone, computer, paper at 300 dots an inch.
//   node print.mjs <old port> <new port> looks|proof|<moments in ms, comma between>
import { createRequire } from "node:module"; import fs from "node:fs"; const LAB = process.env.TENX_HOME, TREE = process.env.TENX_TREE; const [oldPort, newPort, what] = process.argv.slice(2);
const { chromium } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test"); const spki = fs.readFileSync(`${LAB}/bench/cert/spki.txt`, "utf8");
const browser = await chromium.launch({ channel: "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", `--ignore-certificate-errors-spki-list=${spki}`] });
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }; const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const at = (port) => `https://site.localhost:${port}/trades-house-media/leaflet.html`; const which = [["old", oldPort], ["new", newPort]];
/** Everything loaded and, on a phone, the large pictures in. */
const all = (page) => page.waitForFunction(() => document.readyState === "complete" && !document.documentElement.classList.contains("small-pictures") && [...document.images].every((i) => i.complete), undefined, { polling: 100, timeout: 120_000 });
const boxes = () => [...document.querySelectorAll(".sheet *")].map((e) => { const b = e.getBoundingClientRect(); return `${e.tagName} ${e.getAttribute("alt") ?? ""} ${[b.x, b.y, b.width, b.height].map((n) => n.toFixed(2)).join(" ")}`; }).filter((x) => !x.startsWith("PICTURE") && !x.startsWith("SOURCE"));
if (what === "looks") {
  for (const [name, options, media] of [["phone-first", PHONE, "screen"], ["phone", PHONE, "screen"], ["phone-turned", { ...PHONE, viewport: { width: 844, height: 390 } }, "screen"], ["tablet", { ...PHONE, viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2 }, "screen"], ["office", { viewport: { width: 1440, height: 900 } }, "screen"], ["office2x", { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }, "screen"], ["paper", { viewport: { width: 1123, height: 794 }, deviceScaleFactor: 3.125 }, "print"]]) {
    const seen = [];
    for (const [v, port] of which) {
      const page = await browser.newPage(options); if (media === "print") await page.emulateMedia({ media });
      // The first sight of a phone: the large pictures never come.
      if (name === "phone-first" && v === "new") await page.route(/assets\/leaflet\/.*-(?:320|288|480|1120|820|780|960)\.webp$/u, () => undefined);
      await page.goto(at(port), { waitUntil: "load" }); if (name !== "phone-first") await all(page); await wait(1000);
      // On a phone the page measures the window while its own sheets still stick out of it, so one opening in some comes out larger than the next, today as well. For a fair look both are fitted again until they rest.
      const fit = []; for (let k = 0; k < 12; k += 1) { fit.push(await page.evaluate(() => document.querySelector(".sheet").style.transform)); await page.evaluate(() => { window.dispatchEvent(new Event("resize")); }); await wait(150); } console.log("FIT", name, v, [...new Set(fit)].join(" then "));
      seen.push(await page.evaluate(boxes));
      await page.screenshot({ path: `${LAB}/results/look-${name}-${v}.png`, fullPage: true }); await page.close();
    }
    const differ = seen[0].map((x, i) => [x, seen[1][i]]).filter(([a, b]) => a !== b); console.log("BOXES", name, seen[0].length, seen[1].length, "differ:", differ.length, JSON.stringify(differ.slice(0, 3)));
  }
} else if (what === "proof") {
  // The same page printed from a computer, the old one and the new one, everything there.
  for (const [v, port] of which) { const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); await page.goto(at(port), { waitUntil: "load" }); await all(page); await wait(1000); const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true }); fs.writeFileSync(`${LAB}/results/proof-${v}.pdf`, pdf); console.log("PROOF", v, Math.round(pdf.length / 1000), "kB"); await page.close(); }
} else for (const moment of what.split(",")) for (const [v, port] of which) {
  const page = await browser.newPage(PHONE); let asked = 0; page.on("request", () => { asked += 1; });
  await page.goto(at(port), { waitUntil: "commit" }); if (moment === "all") await all(page); else await wait(Number(moment)); const before = asked;
  const state = await page.evaluate(() => { const r = performance.getEntriesByType("resource").filter((e) => e.responseEnd > 0 && /assets/u.test(e.name)); return `${r.length} pictures there, small ones drawn: ${document.documentElement.classList.contains("small-pictures")}`; });
  const began = Date.now(); const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true }); fs.writeFileSync(`${LAB}/results/print-${moment}-${v}.pdf`, pdf);
  console.log("PRINT", moment, v, `| ${state} | asked for ${asked - before} more | ${Date.now() - began} ms | ${Math.round(pdf.length / 1000)} kB`); await page.close();
}
await browser.close();
