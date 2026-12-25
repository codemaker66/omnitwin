# Each piece of the change taken out or turned round, one at a time: the test that has to say so must go red. "plants.py list" only looks whether each stands once.
import re, subprocess, sys, json, os
FIRST, ROUTE, HEAD, ADDR = "src/__tests__/first-file-fails.test.tsx", "src/__tests__/route-error-boundary.test.tsx", "src/__tests__/vercel-cache-headers.test.ts", "src/__tests__/route-inventory.test.ts"
HTML, BOUND, HOST, FUNC = "index.html", "src/route-error-boundary.tsx", "vercel.json", "api/missing-file.js"
MEND = "          if (part instanceof HTMLLinkElement || part instanceof HTMLScriptElement) mend(part.href || part.src);\n"
PLANTS = [
  ("nothing is looked up", HTML, MEND, "", FIRST),
  ("links alone are looked up", HTML, MEND, MEND.replace(" || part instanceof HTMLScriptElement", ""), FIRST),
  ("scripts alone are looked up", HTML, MEND, MEND.replace("part instanceof HTMLLinkElement || ", ""), FIRST),
  ("a style sheet is not looked up", HTML, MEND, MEND.replace("part instanceof HTMLLinkElement ||", "(part instanceof HTMLLinkElement && /preload$/.test(part.rel)) ||"), FIRST),
  ("the look asks the network", HTML, 'cache: "only-if-cached", mode: "same-origin", ', "", FIRST),
  ("the look has no mode, which browsers refuse", HTML, ', mode: "same-origin"', "", FIRST),
  ("whole files are asked for anew too", HTML, "if (!kept.ok) return fetch(", "return fetch(", FIRST),
  ("asked for anew, but not past the store", HTML, '{ cache: "reload", signal: question.signal }', "{ signal: question.signal }", FIRST),
  ("not to its end", HTML, ".then(function (answer) { return answer.blob(); })", "", FIRST),
  ("without an end to the wait", HTML, 'var question = new AbortController(), limit = setTimeout(function () { question.abort(); }, 5000);\n          var done', "var question = new AbortController(), limit;\n          var done", FIRST),
  ("the page does not wait for it", HTML, "              return mended;\n", "", FIRST),
  ("the app cannot wait for it", HTML, "        window.__vvFilesMended = function () { return mended; };\n", "", FIRST),
  ("takes back whoever set out", HTML, '              if (leaving) throw new Error("on the way to another page");\n', "", FIRST),
  ("the site's sheet is not asked for again", HTML, 'if (part.rel === "stylesheet" && opening() && !part.dataset.again)', "if (false)", FIRST),
  ("the site's sheet without end", HTML, " && !part.dataset.again)", ")", FIRST),
  ("a page's sheet too", HTML, 'part.rel === "stylesheet" && opening() &&', 'part.rel === "stylesheet" &&', FIRST),
  ("the sheet does not wait for the mend", HTML, "mended.then(function () {\n            var sheet", "Promise.resolve().then(function () {\n            var sheet", FIRST),
  ("the app does not wait", BOUND, "  await window.__vvFilesMended?.();\n", "", ROUTE),
  ("a rule of the hosting is gone", HOST, '    {\n      "source": "/models/furniture/:slug/:version/(.*)",\n      "destination": "/api/missing-file"\n    },\n', "", HEAD),
  ("a rule of the hosting stands too early", HOST, '  "rewrites": [\n', '  "rewrites": [\n    {\n      "source": "/assets/(.*)",\n      "destination": "/api/missing-file"\n    },\n', HEAD),
  ("the answer may be kept", FUNC, "'no-store'", "'public, max-age=60'", HEAD),
  ("the answer says all is well", FUNC, "response.statusCode = 404;", "response.statusCode = 200;", HEAD),
]
def read(path): return open(path, "rb").read().decode("utf8").replace("\r\n", "\n")
bad = 0
for name, path, old, new, test in PLANTS:
    text = read(path); times = text.count(old)
    if times != 1: print(f"LAB plant '{name}': stands {times} times"); bad = 1; continue
    if len(sys.argv) > 1 and sys.argv[1] == "list": continue
    open(path, "wb").write(text.replace(old, new).encode("utf8"))
    try:
        got = subprocess.run(["pnpm", "exec", "vitest", "run", "--reporter=json", "--outputFile=/tmp/plant.json", test], capture_output=True, text=True, timeout=300)
        report = json.load(open("/tmp/plant.json")); red = [case["title"][:90] for file in report["testResults"] for case in file["assertionResults"] if case["status"] == "failed"]
        ok = got.returncode != 0 and len(red) > 0
        print(f"LAB plant '{name}': {'red, as it must be' if ok else 'NOT NOTICED'} ({len(red)}: {'; '.join(red)[:260]})"); bad |= not ok
    finally:
        open(path, "wb").write(text.encode("utf8"))
print(f"LAB {len(PLANTS)} plants, {'all noticed' if not bad else 'NOT all noticed'}" if len(sys.argv) < 2 else ("every plant stands once" if not bad else "look above"))
sys.exit(bad)
