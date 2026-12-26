// Notes in the tour's case "looking around" how long each of its two waits before the drag takes, and which files were on their way meanwhile: node waits.mjs <web folder>
import fs from "node:fs"; const at = `${process.argv[2]}/e2e/twin-performance.spec.ts`; const s = fs.readFileSync(at, "utf8").replaceAll("\r\n", "\n"); const begins = s.indexOf('test("looking around the pano holds its frame pacing"'); const from = `  await openTour(page, \`/tour?node=\${ENTRY_ID}\`);\n  await page.waitForLoadState("networkidle");\n`; const i = s.indexOf(from, begins); if (begins < 0 || i < 0 || i - begins > 300) throw new Error("the case reads differently now");
fs.writeFileSync(at, `${s.slice(0, i)}  const opened = Date.now(); const files = new Map<object, [string, number, number | null]>();
  page.on("request", (r) => { files.set(r, [r.url().split("/").slice(-2).join("/").slice(-60), Date.now() - opened, null]); });
  for (const over of ["requestfinished", "requestfailed"] as const) page.on(over as "requestfinished", (r) => { const f = files.get(r); if (f) f[2] = Date.now() - opened; });
  await openTour(page, \`/tour?node=\${ENTRY_ID}\`); const standing = Date.now() - opened;
  await page.waitForLoadState("networkidle"); const quiet = Date.now() - opened;
  await testInfo.attach("waits.json", { body: JSON.stringify({ standing, quiet, files: [...files.values()].filter((f) => f[2] === null || f[2] > standing - 1000) }), contentType: "application/json" });
${s.slice(i + from.length)}`);
