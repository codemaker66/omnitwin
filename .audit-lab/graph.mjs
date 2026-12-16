// Which source files of the web app can be reached from what the app loads? esbuild resolves the module graph from
// the app's entry and its four workers (packages stay outside), and every .ts, .tsx and .css file under src that no
// entry reaches, tests aside, is listed. Writes $LAB_OUT/graph/<label>.json. Run from the repository root.
//   node .audit-lab/graph.mjs <label>
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const label = process.argv[2];
const root = process.cwd();
const web = path.join(root, "packages/web");
const pnpmDir = path.join(root, "node_modules/.pnpm");
const esbuildDir = fs.readdirSync(pnpmDir).filter((d) => /^esbuild@\d/.test(d)).sort().pop();
if (esbuildDir === undefined) { console.log("no esbuild under node_modules/.pnpm"); process.exit(5); }
const esbuild = createRequire(path.join(pnpmDir, esbuildDir, "node_modules/esbuild/package.json"))("esbuild");
console.log(`esbuild ${esbuild.version} (${esbuildDir})`);
const entries = ["src/main.tsx",
  "src/components/grand-hall/hall-detail.worker.ts", "src/components/meshes/crafted/crafted-texture.worker.ts",
  "src/lib/native-cpu-sort-worker.ts", "src/lib/native-splat-worker.ts"].map((e) => path.join(web, e));
const suffix = { name: "suffix", setup(b) {
  b.onResolve({ filter: /\?(url|raw|inline|worker)$/ }, (a) => {
    const bare = a.path.replace(/\?.*$/, "");
    if (!bare.startsWith(".")) return { path: a.path, external: true };
    return { path: path.resolve(a.resolveDir, bare), namespace: "asset" };
  });
  b.onLoad({ filter: /.*/, namespace: "asset" }, (a) => ({ contents: `export default ${JSON.stringify(a.path)}`, loader: "js" }));
  b.onResolve({ filter: /^(virtual:|\/)/ }, (a) => (a.kind === "entry-point" ? undefined : { path: a.path, external: true }));
  b.onResolve({ filter: /^@omnitwin\// }, (a) => ({ path: a.path, external: true }));
} };
const result = await esbuild.build({ entryPoints: entries, bundle: true, metafile: true, write: false, outdir: "x", format: "esm", splitting: true,
  platform: "browser", packages: "external", plugins: [suffix], logLevel: "error", jsx: "automatic", absWorkingDir: web,
  loader: { ".css": "css", ".svg": "dataurl", ".png": "empty", ".jpg": "empty", ".webp": "empty", ".woff2": "empty", ".json": "json", ".html": "text", ".glsl": "text", ".wasm": "empty" },
  external: ["*.woff2", "*.woff", "*.png", "*.jpg", "*.webp", "*.svg", "*.mp4", "*.avif"] });
const rel = (p) => { const s = p.replace(/^asset:/, "").split("\\").join("/"); return path.isAbsolute(s) ? path.relative(web, s).split(path.sep).join("/") : s; };
const reached = [...new Set(Object.keys(result.metafile.inputs).map(rel))].filter((p) => p.startsWith("src/")).sort();
const all = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx|css)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) all.push(path.relative(web, p).split(path.sep).join("/"));
  }
})(path.join(web, "src"));
const isTest = (p) => /__tests__|\.test\.|\.spec\.|test-utils|\/testing\/|\/test\//.test(p);
const reachedSet = new Set(reached);
const unreached = all.filter((p) => !reachedSet.has(p) && !isTest(p)).sort();
fs.mkdirSync(path.join(process.env.LAB_OUT, "graph"), { recursive: true });
fs.writeFileSync(path.join(process.env.LAB_OUT, "graph", `${label}.json`), JSON.stringify({ label, sources: all.filter((p) => !isTest(p)).length, reached, unreached }, null, 1));
console.log(`${label}: source files ${String(all.filter((p) => !isTest(p)).length)}, reached ${String(reached.length)}, not reached ${String(unreached.length)}`);
