#!/usr/bin/env bash
# The browser cases that open the front door, on this change; its own case five times over; and that case without the change, where it has to fail.
source "$(dirname "$0")/../lab.sh"
timed chromium_in || exit 1
cd "$TENX_TREE/packages/web" || exit 1
export CI=true E2E_WARM_UP=1
failed=0
pnpm exec playwright test --list --update-snapshots=none --reporter=json > "$LAB/results/full-inventory.json"; echo "INVENTORY $(sha256sum "$LAB/results/full-inventory.json" | cut -c1-64) $(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));let n=0;const walk=(s)=>{for(const x of s.specs??[]){n+=x.tests.length;if(x.file.includes("front-door-first-screen"))console.log("CASE",x.id,x.file,JSON.stringify(x.title));}for(const c of s.suites??[])walk(c);};j.suites.forEach(walk);console.log("cases",n)' "$LAB/results/full-inventory.json")"
go() { local name=$1; shift; pnpm exec playwright test --retries=0 --reporter=list "$@" > "$LAB/logs/$name.log" 2>&1; local s=$?; grep -E "✓|✘|^ +[0-9]+ (passed|failed|skipped|flaky)|Error:|Expected|Received" "$LAB/logs/$name.log" | cut -c1-220 | head -90; return $s; }
timed go own front-door-first-screen --repeat-each=5 || failed=1
timed go others front-door-responsive navigation enquiry-letter public-acquisition-visual-performance || failed=1
timed go hardening sspp-hardening -g "showcase|public room|landing|CTA" || failed=1
timed go audits accessibility-route-audit button-action-audit -g "public rooms home|previous landing|landing|front door|fresh" || failed=1
# What CI's Build job asks of the built site.
timed site_build built && cp -r "$LAB/build/built" dist && REQUIRE_WEB_DIST=1 pnpm exec vitest run twin-chunk-budget public-copy-sweep hud-chunk-isolation > "$LAB/logs/built.log" 2>&1 || failed=1
grep -E "✗|×|FAIL|Test Files|Tests |AssertionError|skipped" "$LAB/logs/built.log" | cut -c1-220 | head -20; rm -rf dist
[ $failed = 0 ] && echo "CASES all passed" || echo "CASES FAILED"
git -C "$TENX_TREE" apply -R --whitespace=nowarn "$LAB/source.patch" || exit 1
timed go without front-door-first-screen && { echo "WITHOUT THE CHANGE IT PASSED: it proves nothing"; failed=1; } || echo "without the change its case fails, as it has to"
cp -r test-results "$LAB/results/" 2>/dev/null
exit $failed
