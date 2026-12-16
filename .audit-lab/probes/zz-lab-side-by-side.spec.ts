import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "@playwright/test";

// ---------------------------------------------------------------------------
// Lab probe, never committed: today's still beside each look's, from the same camera, one picture per moment.
// It reads the stills the chain's earlier steps left in $LAB_OUT/stills and draws them side by side, each under
// its name, in a blank page's canvas. PROBE_KIND is "line" or "tape".
// Writes $LAB_OUT/stills/side-by-side/<kind>-<moment>.png.
// ---------------------------------------------------------------------------

test.describe.configure({ retries: 0 });

const ROOT = process.env["LAB_OUT"] ?? path.join(process.cwd(), "lab-out");
const KIND = process.env["PROBE_KIND"] ?? "line";
const STILLS = path.join(ROOT, "stills");

const LOOKS: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  line: [["today", "today"], ["under-the-tool-bar", "under the tool bar"], ["where-notices-show", "where the room's notes show"]],
  tape: [["today", "today"], ["blue-with-dark-edge", "blue, dark edge"], ["ivory-with-dark-edge", "ivory, dark edge"], ["copper-with-dark-edge", "copper, dark edge"]],
};
const MOMENTS: Readonly<Record<string, readonly string[]>> = {
  line: ["1280", "1440", "1680", "1920", "390"].flatMap((width) => ["taken-up", "first-point", "tape-laid", "with-other-notices"].map((step) => `${width}-${step}`)),
  tape: ["grand-hall", "grand-hall-floor", "grand-hall-cloths", "saloon-surveyed", "saloon-surveyed-floor", "saloon-plain", "saloon-plain-floor"],
};

test("lab probe: today beside each look", async ({ page }) => {
  test.setTimeout(300_000);
  const looks = LOOKS[KIND] ?? [];
  const moments = MOMENTS[KIND] ?? [];
  const target = path.join(STILLS, "side-by-side");
  mkdirSync(target, { recursive: true });
  await page.setContent("<!doctype html><title>side by side</title><body style=\"margin:0;background:#0b0a09\"></body>");
  for (const moment of moments) {
    const panels = looks
      .map(([look, label]) => ({ label, file: path.join(STILLS, `${KIND}-${look}-${moment}.png`) }))
      .filter((panel) => existsSync(panel.file))
      .map((panel) => ({ label: panel.label, data: readFileSync(panel.file).toString("base64") }));
    if (panels.length < 2) continue;
    // Whole frames are halved so three or four fit side by side; crops keep their pixels as they were seen.
    const scale = KIND === "line" || !moment.includes("-floor") && !moment.includes("-cloths") ? 0.5 : 1;
    const png = await page.evaluate(async ({ all, factor }) => {
      const images = await Promise.all(all.map(async (panel) => {
        const image = new Image();
        image.src = `data:image/png;base64,${panel.data}`;
        await image.decode();
        return { label: panel.label, image };
      }));
      const gap = 16; const head = 34;
      const width = images.reduce((sum, { image }) => sum + Math.round(image.width * factor), 0) + gap * (images.length + 1);
      const height = Math.max(...images.map(({ image }) => Math.round(image.height * factor))) + head + gap;
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      const context = canvas.getContext("2d");
      if (context === null) return "";
      context.fillStyle = "#0b0a09"; context.fillRect(0, 0, width, height);
      context.imageSmoothingEnabled = factor !== 1;
      let x = gap;
      for (const { label, image } of images) {
        const w = Math.round(image.width * factor); const h = Math.round(image.height * factor);
        context.fillStyle = "#f4efe6"; context.font = "500 15px Inter, system-ui, sans-serif";
        context.fillText(label, x, 23);
        context.drawImage(image, x, head, w, h);
        x += w + gap;
      }
      return canvas.toDataURL("image/png").slice("data:image/png;base64,".length);
    }, { all: panels, factor: scale });
    if (png !== "") writeFileSync(path.join(target, `${KIND}-${moment}.png`), Buffer.from(png, "base64"));
  }
});
