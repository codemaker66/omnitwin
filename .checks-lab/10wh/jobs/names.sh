#!/usr/bin/env bash
# Two releases of the same code give every file the same name, and only the page itself differs, by the release it names. A build without any release beside them, to say which files the setting alone renames.
source "$(dirname "$0")/../lab.sh"
one() { (cd "$TENX_TREE/packages/web" && node "$LAB/bench/build-site.mjs" --out="$LAB/build/$1" ${2:+--release=$2} > "$LAB/logs/$1.log" 2>&1) || { tail -20 "$LAB/logs/$1.log"; return 1; }; }
timed one first 4b1c0de || exit 1; timed one second 5d2e1f7 || exit 1; timed one none || exit 1
cd "$LAB/build" || exit 1; failed=0
for v in first second none; do (cd $v && find . -type f | sort | xargs sha256sum) > "$LAB/results/$v.txt"; done
diff "$LAB/results/first.txt" "$LAB/results/second.txt" > "$LAB/logs/two.log"; grep -q '/assets/' "$LAB/logs/two.log" && { echo "TWO RELEASES: files of the app differ"; head -20 "$LAB/logs/two.log"; failed=1; } || echo "TWO RELEASES: not one of $(grep -c '/assets/' "$LAB/results/first.txt") files under assets differs, by name or by content; what differs: $(grep '^>' "$LAB/logs/two.log" | awk '{ print $3 }' | tr '\n' ' ')"
diff first/index.html second/index.html
echo "NO RELEASE beside a release, files of another name: $(diff <(cd first && find assets -type f | sort) <(cd none && find assets -type f | sort) | grep '^>' | sed 's/> assets\///; s/-[A-Za-z0-9_-]\{8\}\././' | tr '\n' ' ')"
node -e 'const fs = require("fs"); for (const v of ["first", "none"]) { const h = fs.readFileSync(v + "/index.html", "utf8"); const own = JSON.parse(/var modules = (\[[^\]]*\])/u.exec(h)[1]), app = [...h.matchAll(/(?:<script type="module"[^>]* src|<link rel="modulepreload"[^>]* href|<link rel="stylesheet"[^>]* href)="([^"]+)"/gu)].map((m) => m[1]); const kb = (l) => (l.reduce((a, p) => a + require("zlib").brotliCompressSync(fs.readFileSync(v + p)).length, 0) / 1000).toFixed(1); console.log(`"/" ${v}: the app ${app.length} files ${kb(app)} kB, the page ${own.length} files ${kb(own)} kB: ${[...app, ...own].map((p) => p.split("/").pop()).join(" ")}`); }'
exit $failed
