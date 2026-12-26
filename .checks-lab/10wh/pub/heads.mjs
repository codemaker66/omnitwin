// The built page with its files named in another order. One build, three documents: nothing but index.html differs.
//   node heads.mjs <built site> <folder for the others>
//   now      as the build writes it: the page's own files, the photograph, the site's sheets, the app
//   sheet    the sheets named as preloads in front of all that
//   behind   the sheets named as preloads first; and the photograph's script stands behind the app's scripts, in front of the sheets themselves
import { cpSync, readFileSync, writeFileSync } from "node:fs";
const [dist, out] = process.argv.slice(2), html = readFileSync(`${dist}/index.html`, "utf8");
const one = (what, pattern) => { const all = [...html.matchAll(pattern)]; if (all.length !== 1) throw new Error(`${what}: ${all.length} places in the page`); return all[0][0]; };
const sheets = html.match(/<link rel="stylesheet"[^>]*>/gu) ?? [];
if (sheets.length === 0) throw new Error("no sheets");
const page = one("the page's files", /<script>\s*if \(location\.pathname === "\/"\) \{\s*var modules/gu);
const photo = one("the photograph", /<script>(?:(?!<\/script>)[\s\S])*heroPreload(?:(?!<\/script>)[\s\S])*<\/script>/gu);
const files = one("the app", /<link rel="stylesheet"[^>]*>(?:\s*<link rel="stylesheet"[^>]*>)*\s*<script type="module"[^>]* src="[^"]*"[^>]*><\/script>(?:\s*<link rel="modulepreload"[^>]*>)*/gu);
const first = sheets.map((s) => s.replace('rel="stylesheet"', 'rel="preload" as="style"')).join("\n    ");
const scripts = files.replace(/<link rel="stylesheet"[^>]*>\s*/gu, "");
const made = {
  now: html,
  sheet: html.replace(page, () => `${first}\n    ${page}`),
  behind: html.replace(photo, "").replace(page, () => `${first}\n    ${page}`).replace(files, () => [scripts, photo, ...sheets].join("\n    ")),
};
for (const [name, text] of Object.entries(made)) { cpSync(dist, `${out}/${name}`, { recursive: true }); writeFileSync(`${out}/${name}/index.html`, text); }
const where = (text) => [["sheet named", /<link rel="(?:stylesheet|preload" as="style)"[^>]*href/u], ["page's files", /var modules = /u], ["photograph", /heroPreload = /u], ["app", /<script type="module"/u], ["sheet itself", /<link rel="stylesheet"/u]].map(([n, p]) => `${n} ${Buffer.byteLength(text.slice(0, text.search(p)))}`).join(", ");
for (const [name, text] of Object.entries(made)) console.log(`head | ${name} | byte of ${where(text)}, of ${Buffer.byteLength(text)}`);
