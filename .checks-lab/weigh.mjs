// The planner's files, as the live front page names them, and what each weighs on the way: writes weights.json (KB).
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const SITE = "https://venviewer.com"; const page = await (await fetch(`${SITE}/`)).text();
const script = page.slice(page.lastIndexOf("<script", page.indexOf("window.__vvPlannerPrefetch =")), page.indexOf("window.__vvPlannerPrefetch ="));
const list = (name) => JSON.parse(new RegExp(`${name} = (\\[[^\\]]*\\])`, "u").exec(script)[1]);
const files = [...list("modules"), ...list("styles")]; const out = {};
for (let i = 0; i < files.length; i += 10) {
  const some = files.slice(i, i + 10);
  const said = execFileSync("curl", ["-sS", "-Z", "-H", "Accept-Encoding: br", ...some.flatMap((f) => ["-o", process.platform === "win32" ? "NUL" : "/dev/null", `${SITE}${f}`]), "-w", "%{url_effective} %{size_download}\\n"], { encoding: "utf8" });
  for (const line of said.trim().split("\n")) { const [url, size] = line.split(" "); out[new URL(url).pathname] = Math.round(Number(size) / 100) / 10; }
}
const ordered = Object.fromEntries(files.map((f) => [f, out[f] ?? 1])); writeFileSync(process.argv[2], JSON.stringify(ordered));
const kb = Object.values(ordered); console.log(`LAB the planner's files: ${files.length}, ${Math.round(kb.reduce((a, b) => a + b, 0))} KB; heaviest ${Object.entries(ordered).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([f, w]) => `${f.split("/").pop().replace(/-[\w-]{8}\./u, ".")} ${Math.round(w)}`).join(", ")}`);
