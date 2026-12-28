#!/usr/bin/env bash
# The bridge's parts of a page in real Safari, on this Mac or on an iPhone in Apple's simulator. For a hosted runner only.
#   bash run.sh mac|iphone <seconds at the most>
set -euo pipefail
cd "$(dirname "$0")"
where="$1"; seconds="${2:-200}"; newest="${3:-99}"; work="${RUNNER_TEMP:?for a hosted runner only}/bridge-safari"; mkdir -p "$work"
node --version; sw_vers; /usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" /Applications/Safari.app/Contents/Info.plist || true

if [ "$where" = mac ]; then
  export OPEN_WITH="open -a Safari"
else
  udid="$(xcrun simctl list devices available -j | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8")).devices;
    const v = (k) => k.match(/iOS-(\d+)-(\d+)/)?.slice(1).map(Number) ?? [0, 0];
    const best = Object.keys(d).filter((k) => /iOS-/.test(k) && v(k)[0] <= Number(process.argv[1]) && d[k].some((x) => /iPhone/.test(x.name))).sort((a, b) => v(b)[0] - v(a)[0] || v(b)[1] - v(a)[1])[0];
    const phone = d[best].find((x) => /iPhone/.test(x.name)); console.error(best, phone.name); console.log(phone.udid);' "$newest")"
  xcrun simctl boot "$udid"; xcrun simctl bootstatus "$udid" -b
  export OPEN_WITH="xcrun simctl openurl $udid"
fi
code=0
node serve.mjs "safari-$where" "$seconds" "$work" || code=$?
if [ "$where" = mac ]; then screencapture -x "$work/screen.png" || true; else xcrun simctl io "$udid" screenshot "$work/screen.png" || true; fi
exit "$code"
