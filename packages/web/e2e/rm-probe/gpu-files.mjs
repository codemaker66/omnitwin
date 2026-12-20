// Which files does the browser's GPU process have mapped, with its ordinary options and with the capture cases' ones?
// Linux only. Prints the large ones, and writes those that only the capture options map to the path given.
import fs from "node:fs";
import { chromium } from "@playwright/test";
const capture = ["--use-gl=angle", "--use-angle=gl", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
const mapped = async (args) => {
  const browser = await chromium.launch({ args });
  const page = await browser.newPage();
  await page.evaluate(() => { const gl = document.createElement("canvas").getContext("webgl2"); gl?.clear(gl.COLOR_BUFFER_BIT); gl?.finish(); });
  const files = new Map();
  for (const pid of fs.readdirSync("/proc").filter((name) => /^\d+$/u.test(name))) {
    let command = "";
    try { command = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8"); } catch { continue; }
    if (!command.includes("--type=gpu-process")) continue;
    for (const line of fs.readFileSync(`/proc/${pid}/maps`, "utf8").split("\n")) {
      const file = /\s(\/\S+)$/u.exec(line)?.[1];
      if (file !== undefined && fs.existsSync(file) && !file.startsWith("/dev")) files.set(file, fs.statSync(file).size);
    }
  }
  await browser.close();
  return files;
};
const plain = await mapped([]);
const captured = await mapped(capture);
const only = [...captured].filter(([file]) => !plain.has(file)).sort((a, b) => b[1] - a[1]);
console.log(`GPUFILES ordinary options map ${plain.size} files; the capture options map ${captured.size}; only the capture options: ${only.length}, ${(only.reduce((sum, [, size]) => sum + size, 0) / 1e6).toFixed(0)} MB`);
for (const [file, size] of only.slice(0, 10)) console.log(`GPUFILES   ${(size / 1e6).toFixed(1)} MB ${file}`);
fs.writeFileSync(process.argv[2], only.map(([file]) => file).join("\n"));
process.exit(0);
