// The join of two changes that both write into index.html, looked at in what the build made.
//   node facts.mjs <join, release one> <join, release two> <the join without the first screen, release one> <join with one rule of the standing screen changed>
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
const [one, two, alone, restyled] = process.argv.slice(2); let bad = 0;
const read = (dir, file = "index.html") => readFileSync(join(dir, file), "utf8"), files = (dir) => readdirSync(join(dir, "assets")).sort();
const right = (what, ok, more = "") => { if (!ok) bad += 1; console.log(`${ok ? "RIGHT" : "WRONG"} ${what}${more === "" ? "" : `: ${more}`}`); };
const count = (text, part) => text.split(part).length - 1;
const BLOCK = /[^\n]*\n[ \t]*<!-- front-door-block -->[\s\S]*?<!-- \/front-door-block -->\n/u; // with the one line of comment above it
/** Names without the mark of their contents, so that two builds can be compared. */
const plain = (text) => text.replace(/-[\w-]{8}\.(js|css)\b/gu, ".$1");
const html = read(one), was = read(alone);
right("the first screen stands in the page once", count(html, "<!-- front-door-block -->") === 1 && count(html, 'id="vv-front-door-template"') === 1 && count(html, ">Grand Hall</h1>") === 1);
right("the release's name stands in the page once", count(html, '<meta name="venviewer-release" content="release-one">') === 1);
right("the release's name stands in no script", files(one).filter((f) => f.endsWith(".js") && read(join(one, "assets"), f).includes("release-one")).length === 0);
right("the page has one script to start with", count(html, '<script type="module"') === 1);
const sheets = [...html.matchAll(/<link rel="stylesheet"[^>]*href="\/([^"]+)"/gu)].map(([, f]) => f);
console.log("     its style sheets, in order: " + sheets.map((f) => `${plain(f)} (${count(read(one, f), "@font-face")} faces)`).join(", "));
const named = (text) => [...plain(text).matchAll(/\/assets\/[^"'\s]+/gu)].map(([name]) => name), mine = named(html.replace(BLOCK, "").replace(/<link rel="preload" as="style"[^>]*>/gu, "")), theirs = named(was);
right("without the first screen the page names the files it named, the lists of files ahead included", mine.length > 5 && [...mine].sort().join() === [...theirs].sort().join(), `${mine.length} names, were ${theirs.length}; only here: ${mine.filter((n) => !theirs.includes(n)).join(" ") || "none"}; only there: ${theirs.filter((n) => !mine.includes(n)).join(" ") || "none"}`);
const entryAt = html.indexOf('<script type="module"'), wasAt = was.indexOf('<script type="module"');
const ahead = [...html.matchAll(/<link rel="preload" as="style"[^>]*href="\/([^"]+)"/gu)].map(([, f]) => f);
right("every style sheet is named in front of the app's first script, in the order it had, and stands where the build puts it", sheets.length > 0 && ahead.join() === sheets.join() && html.lastIndexOf('<link rel="preload" as="style"') < entryAt && html.indexOf('<link rel="stylesheet"') > entryAt && sheets.map(plain).join() === [...was.matchAll(/<link rel="stylesheet"[^>]*href="\/([^"]+)"/gu)].map(([, f]) => plain(f)).join(), `${sheets.length} sheet(s); without this change ${was.indexOf('<link rel="stylesheet"') > wasAt ? "behind it" : "in front of it"}, and named ahead ${count(was, '<link rel="preload" as="style"')} times`);
right("the photograph is asked for behind the page's own files", html.indexOf("RoomsHomePage-") > 0 && html.indexOf("heroPreload") > html.lastIndexOf('"/assets/RoomsHomePage-') && html.indexOf("heroPreload") > entryAt);
const titled = readdirSync(join(one, "route-documents"));
right(`none of the ${titled.length} titled copies has the first screen, each has the release`, titled.length > 5 && titled.every((f) => { const t = read(join(one, "route-documents"), f); return !/vv-front-door|<template|rooms__/u.test(t) && t.includes('content="release-one"'); }));
const same = (a, b) => { const x = files(a), y = files(b); return [x.filter((f) => !y.includes(f)), y.filter((f) => !x.includes(f)), x.length]; };
const release = same(one, two); right("a release that changed no code gives no file another name", release[0].length === 0 && release[1].length === 0, `${release[0].length} of ${release[2]} files renamed`);
right("and the page is the same but for the release's name", html === read(two).replaceAll("release-two", "release-one"));
const rule = same(one, restyled); right("a rule changed in the standing screen gives no file another name, and is in the page", rule[0].length === 0 && rule[1].length === 0 && read(restyled) !== html, `${rule[0].length} of ${rule[2]} files renamed`);
const mineOnly = same(one, alone); console.log(`     files that this change gives another name: ${mineOnly[0].map(plain).join(", ") || "none"}; gone: ${mineOnly[1].map(plain).filter((f) => !mineOnly[0].map(plain).includes(f)).join(", ") || "none"}`);
console.log(bad === 0 ? "FACTS all right" : `FACTS WRONG: ${bad}`); process.exit(bad === 0 ? 0 : 1);
