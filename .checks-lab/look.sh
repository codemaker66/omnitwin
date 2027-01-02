#!/usr/bin/env bash
# look.sh <hud|model> : opens both sites, before and after, in a browser that draws as CI's does.
set -uo pipefail
for name in $(env | grep -oE '^VENVIEWER_[A-Z0-9_]+' || true); do unset "$name"; done
for site in before after; do [ -e "/tmp/site-$site/index.html" ] || { echo "the site $site was not built"; exit 1; }; done
pnpm --filter @omnitwin/web exec playwright install chromium > /tmp/browser.log 2>&1 || { tail -5 /tmp/browser.log; exit 1; }
if [ "$1" = model ]; then
  mkdir -p /tmp/capture/mesh
  for file in manifest.json mesh/dollhouse.glb; do curl --silent --show-error --fail --retry 4 --max-time 120 -o "/tmp/capture/$file" "https://twin.venviewer.com/trades-hall/$file" || { echo "the public tour's $file did not come"; exit 1; }; done
  ls -l /tmp/capture /tmp/capture/mesh | awk 'NF > 5 { print $5, $9 }'; sha256sum /tmp/capture/manifest.json /tmp/capture/mesh/dollhouse.glb | cut -c1-16,65-
fi
xvfb-run --auto-servernum node ".checks-lab/$1.mjs"; code=$?
echo "the look ended with $code after $SECONDS s"; exit "$code"
