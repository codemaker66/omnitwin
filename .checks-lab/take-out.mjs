// take-out.mjs <n>: takes the n-th piece of the mend out and names the test file that must be red. "list" gives the numbers.
import { readFileSync, writeFileSync } from "node:fs";
const HTML = "index.html", FIRST = "src/__tests__/first-file-fails.test.tsx";
const all = [
  ["a file asked for ahead is freed", "if (part instanceof HTMLLinkElement && /preload$/.test(part.rel)) free(part.href);", ""],
  ["the first script is freed too", "free(part.src);", ""],
  ["each file once", " || freed[address]) return;", ") return;"],
  ["only in Safari", "if (!apple || !address", "if (!address"],
  ["never for a plain style sheet", "/preload$/.test(part.rel)", "true"],
  ["the question is called off", ".catch(function () {});\n          question.abort();", ".catch(function () {});"],
  ["one reload a minute", "(last > 0 && Date.now() - last < 60000)", "false"],
  ["no question when offline", "navigator.onLine === false || ", ""],
  ["no reload where nothing is kept", "catch (_e) { last = Date.now(); }", "catch (_e) { last = 0; }"],
  ["no reload where the server refuses", "if (!answer.ok) throw new Error(String(answer.status));", ""],
  ["five seconds for the answer", "limit = setTimeout(function () { question.abort(); }, 5000);", ""],
  ["waits until the page is read", "if (document.readyState === \"loading\") addEventListener(\"DOMContentLoaded\", reopen); else reopen();", "reopen();"],
  ["answered for once", "part.type !== \"module\" || failed) return;", "part.type !== \"module\") return;"],
  ["nothing once the app runs", "if (!opening()) return;\n          try", "try"],
  ["not somebody else's script", "part.type !== \"module\" || failed", "failed"],
  ["the recovery screen's words", "then try again.</p>", "and try again.</p>"],
  ["the guard is set", "sessionStorage.setItem(RELOADED, String(Date.now()));", ""],
  ["past every cache", "cache: \"no-store\", ", ""],
  ["hears what does not rise", "        }, true);\n", "        }, false);\n"],
  ["stands before the first link", "    <script>\n      // The page's own watch", "    <link rel=\"icon\" href=\"/favicon.svg\" />\n    <script>\n      // The page's own watch"],
  ["the small question", "        later(12, look);\n", ""],
  ["the offer", "        later(25, function () { say(\"slow\", \"<p>This is taking longer than usual.</p>\"); });\n", ""],
  ["a failure keeps its own words", "if (opening() && !failed) then();", "if (opening()) then();"],
  ["no question once the app runs", "if (opening() && !failed) then();", "if (!failed) then();"],
  ["the press stops waiting first", "failed = true; stop(); location", "failed = true; location"],
  ["and reloads past the cache", "location.reload(true)", "location.reload()"],
  ["the words take the opening's place", "if (kind === \"failed\") place.textContent = \"\";", ""],
  ["the same words in every browser", " || isChunkLoadError(error) ? \"network\"", " ? \"network\"", "src/route-error-boundary.tsx", "src/__tests__/route-error-boundary.test.tsx"],
];
const which = process.argv[2];
if (which === "list") { console.log(all.map((_, i) => i).join(" ")); process.exit(0); }
const [name, from, to, file = HTML, test = FIRST] = all[Number(which)];
const text = readFileSync(file, "utf8").replaceAll("\r\n", "\n"), parts = text.split(from);
if (parts.length !== 2) { console.log(`${name}: found ${parts.length - 1} times`); process.exit(1); }
writeFileSync(file, parts.join(to));
console.log([file, test, name].join("|"));
