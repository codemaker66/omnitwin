// One browser with the capture cases' launch options, on no server and no network: it draws what a planner page draws
// first (2D canvases, small and large, and a WebGL frame), waits for the frames, and closes. A measurement's helper,
// and the candidate fix: does it leave the machine's shader cache ready for the first capture case?
import { chromium } from "@playwright/test";
const began = Date.now();
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=gl", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.setContent("<!doctype html><body style='margin:0'></body>");
const said = await page.evaluate(async () => {
  const at = performance.now();
  const frames = () => new Promise((done) => { requestAnimationFrame(() => { requestAnimationFrame(done); }); });
  for (const size of [1, 64, 512, 1440]) {
    const canvas = document.createElement("canvas");
    canvas.width = size; canvas.height = size;
    document.body.append(canvas);
    const c = canvas.getContext("2d");
    c.fillStyle = "#e5c07b"; c.fillRect(0, 0, size, size);
    c.font = "16px sans-serif"; c.fillText("warm", 2, 14);
    c.beginPath(); c.arc(size / 2, size / 2, size / 3, 0, Math.PI * 2); c.stroke();
    c.drawImage(canvas, 0, 0, size / 2, size / 2);
    c.getImageData(0, 0, 1, 1);
  }
  const gl = document.createElement("canvas").getContext("webgl2");
  if (gl !== null) { gl.clearColor(0.2, 0.3, 0.4, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.finish(); }
  await frames(); await frames();
  return Math.round(performance.now() - at);
});
await browser.close();
console.log(`WARMSHADERS drew in ${String(said)} ms, whole ${String(Date.now() - began)} ms`);
process.exit(0);
