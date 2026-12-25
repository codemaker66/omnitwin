//   node look.mjs --before=<checkout> --after=<checkout> --db=<database> --deal=<opportunity>
import { createRequire } from "node:module";
import { args, HOME, sleep, start } from "./server.mjs";
const { chromium } = createRequire(`${args.after}/packages/web/package.json`)("@playwright/test");
const DEVICES = { desktop: { viewport: { width: 1440, height: 900 } }, phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } };
const WORDS = "Rang at ten: the piper comes at seven, and two of the top table need a step-free way in.";
const browser = await chromium.launch({ args: ["--ignore-certificate-errors"] });
let failed = 0;
const say = (...all) => { console.log(all.join(" | ")); };
for (const [version, web, port] of [["before", 5621, 3641], ["after", 5631, 3642]]) {
  const site = `https://site.localhost:${web}`;
  const s = await start(version, args[version], port, { web: site });
  for (const [device, page_] of Object.entries(DEVICES)) {
    const context = await browser.newContext({ ...page_, ignoreHTTPSErrors: true });
    await context.exposeFunction("__madeUpToken", () => s.token(7));
    const page = await context.newPage(); const answers = [];
    page.on("response", (r) => { if (r.status() >= 400 && r.url().includes("api.localhost")) answers.push(`${r.status()} ${new URL(r.url()).pathname}`); });
    const shot = (name) => page.screenshot({ path: `${HOME}/results/${name}-${version}-${device}.png` });
    try {
      // Arriving while the sign-in service refuses, ten minutes after anybody was here.
      await s.tell({ mood: "refusing", travel: 601_000 });
      await page.goto(`${site}/dashboard?view=pipeline&opportunity=${args.deal}`);
      await page.getByRole("heading", { name: "Connection unavailable" }).waitFor({ timeout: 30_000 });
      say("arriving", version, device, await page.getByRole("alert").first().innerText(), `answers: ${[...new Set(answers)].join(", ")}`);
      await shot("arriving");
      await s.tell({ mood: "well" });
      const at = performance.now();
      await page.getByRole("button", { name: "Check my access" }).click();
      const note = page.getByLabel("Add a note");
      await note.waitFor({ timeout: 30_000 });
      say("...well again, one press", version, device, `the desk is there after ${Math.round(performance.now() - at)} ms`);

      // In the middle of a note.
      await note.scrollIntoViewIfNeeded(); await note.fill(`${WORDS} (${version}, ${device})`);
      await s.tell({ mood: "refusing", travel: 601_000 }); answers.length = 0;
      await page.getByRole("button", { name: "Add the note" }).click();
      const told = page.locator("form.pl-note-form ~ [role=alert], form.pl-note-form + [role=alert]").first();
      await told.waitFor({ timeout: 40_000 });
      say("in the middle of a note", version, device, `"${await told.innerText()}"`, `answers: ${[...new Set(answers)].join(", ")}`, `words still in the box: ${await note.inputValue() === `${WORDS} (${version}, ${device})`}`);
      await told.scrollIntoViewIfNeeded(); await shot("note");
      await s.tell({ mood: "well" }); await sleep(300);
      await page.getByRole("button", { name: "Add the note" }).click();
      await page.waitForFunction(() => document.querySelector(".pl-note-form textarea")?.value === "", null, { timeout: 30_000 });
      const kept = await page.locator(".enq-timeline q", { hasText: `(${version}, ${device})` }).count();
      say("...well again, the same press", version, device, `the note stands ${kept} time(s) in the timeline`);
      await shot("note-kept");
    } catch (error) {
      failed += 1; say("DID NOT GO AS EXPECTED", version, device, String(error).slice(0, 600)); await shot("unexpected").catch(() => undefined);
    }
    await context.close();
  }
  await s.stop();
}
await browser.close();
process.exit(failed === 0 ? 0 : 1);
