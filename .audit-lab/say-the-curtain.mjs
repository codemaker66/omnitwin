// Makes a copy of the show's case that says, without changing what it does, where the curtain is as Present is ready and as the press begins.
import { readFileSync, writeFileSync } from "node:fs";
const [from, to] = process.argv.slice(2);
let text = readFileSync(from, "utf8").replace(/\r\n/g, "\n");
const put = (a, b) => { if (text.split(a).length !== 2) { console.error("not once:", a); process.exit(1); } text = text.replace(a, () => b); };
const say = (when) => `    console.log("CURTAIN ${when} " + await page.evaluate(() => JSON.stringify({ at: Math.round(performance.now()), shell: document.querySelector('[data-testid="cockpit-shell"]')?.getAttribute("data-threshold") ?? "none", curtain: document.querySelector('[data-testid="planner-threshold"]')?.getAttribute("data-revealing") ?? "gone", liftedBy: document.querySelector("[data-lift-cause]")?.getAttribute("data-lift-cause") ?? "not said" })));\n`;
put(`    await expect(present).toBeEnabled({ timeout: 90_000 });\n`, `    await expect(present).toBeEnabled({ timeout: 90_000 });\n${say("as Present is ready")}`);
put(`    await doubleClick(page, present, async () => {\n`, `${say("as the press begins")}    await doubleClick(page, present, async () => {\n`);
writeFileSync(to, text);
