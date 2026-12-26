// node first-lines.mjs <built index.html> sheet|all: another ORDER of the same files in a COPY of the built document, to see what the order alone does. A trial, not the change.
//   sheet: the site's style sheet is asked for in front of its two big scripts.   all: that, and the page's own small files (and two small sheets) in front of the photograph of the hall.
import { readFileSync, writeFileSync } from "node:fs";
const [file, what] = process.argv.slice(2); let html = readFileSync(file, "utf8");
const only = (list, name) => { if (list.length !== 1) throw new Error(`one ${name} expected, found ${list.length}`); return list[0]; };
const move = (piece, before) => { const rest = html.replace(piece, () => ""), at = rest.indexOf(before); if (at < 0) throw new Error("no place for it"); html = `${rest.slice(0, at)}${piece}\n${rest.slice(at)}`; };
const sheet = only([...html.matchAll(/<link rel="stylesheet"[^>]*href="\/assets\/index-[^>]*>/gu)].map((m) => m[0]), "sheet");
const entry = only([...html.matchAll(/<script type="module"[^>]*src="\/assets\/index-[^>]*><\/script>/gu)].map((m) => m[0]), "entry");
move(sheet, entry);
if (what === "all") {
  const plain = [...html.matchAll(/<script>[\s\S]*?<\/script>/gu)].map((m) => m[0]);
  move(only(plain.filter((s) => s.includes("RoomsHomePage-") && s.includes("modulepreload")), "list of the page's files"), only(plain.filter((s) => s.includes("heroPreload")), "photograph's line"));
}
writeFileSync(file, html);
const at = (x) => html.indexOf(x);
console.log(`${what}: the page's files at ${at("RoomsHomePage-")}, the photograph at ${at("heroPreload")}, the sheet at ${at(sheet)}, the entry at ${at(entry)}`);
