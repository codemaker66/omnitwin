// What stands on the page when a go has ended, for visit.mjs --after: also where nothing may be painted yet, so the picture is taken with a time limit.
import { writeFileSync } from "node:fs";
import { RESULTS } from "../bench/home.mjs";
export default async function facts(page, cdp, row) {
  const told = await page.evaluate(() => ({ opening: document.getElementById("vv-bootstrap") !== null, state: document.readyState, sheet: document.querySelector('link[rel="stylesheet"]')?.sheet != null, alert: [...document.querySelectorAll('[role="alert"]')].map((a) => a.innerText.replace(/\s+/gu, " ").trim()).join(" | "), hall: document.querySelector("#vv-front-door") !== null, app: document.querySelector("#root")?.childElementCount > 0 && document.getElementById("vv-bootstrap") === null, since: Math.round(performance.now()) }));
  const picture = await Promise.race([cdp.send("Page.captureScreenshot", { format: "png" }).then((p) => p.data), new Promise((done) => { setTimeout(() => { done(null); }, 4000); })]).catch(() => null);
  const name = process.argv.find((a) => a.startsWith("--label="))?.slice(8), go = process.argv.find((a) => a.startsWith("--go="))?.slice(5);
  if (picture !== null) writeFileSync(`${RESULTS}/end-${name}-${go}.png`, Buffer.from(picture, "base64"));
  return { ...told, painted: row.firstPaint ?? null, picture: picture !== null };
}
