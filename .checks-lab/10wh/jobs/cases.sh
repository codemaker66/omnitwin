#!/usr/bin/env bash
# The browser cases that open the front door, on this change; its own case five times over; and that case without the change, where it has to fail.
source "$(dirname "$0")/../lab.sh"
timed chromium_in || exit 1
cd "$TENX_TREE/packages/web" || exit 1
export CI=true E2E_WARM_UP=1
failed=0
pnpm exec playwright test --list --update-snapshots=none --reporter=json > "$LAB/results/full-inventory.json"; echo "INVENTORY $(sha256sum "$LAB/results/full-inventory.json" | cut -c1-64) $(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));let n=0;const walk=(s)=>{for(const x of s.specs??[]){n+=x.tests.length;if(x.file.includes("front-door-first-screen"))console.log("CASE",x.id,x.file,JSON.stringify(x.title));}for(const c of s.suites??[])walk(c);};j.suites.forEach(walk);console.log("cases",n)' "$LAB/results/full-inventory.json")"
go() { local name=$1; shift; pnpm exec playwright test --retries=0 --reporter=list "$@" > "$LAB/logs/$name.log" 2>&1; local s=$?; grep -E "✓|✘|^ +[0-9]+ (passed|failed|skipped|flaky)|Error:|Expected|Received" "$LAB/logs/$name.log" | cut -c1-220 | head -90; return $s; }
timed go own front-door-first-screen --repeat-each=5 || { failed=1; sed 's/\x1b\[[0-9;]*m//g' "$LAB/logs/own.log" | awk '/^  2\) /{exit} /^    [-+] |^    @@|Error:/' | cut -c1-200 | head -150; }
# Each of the two small rules by itself: taken away, something has to go red.
spoil() { local file=$1 rule=$2 what=$3; shift 3; cp "$file" "$LAB/keep"; sed -i -E "$rule" "$file"; cmp -s "$file" "$LAB/keep" && echo "SPOILT $what: NOTHING WAS TAKEN AWAY"; "$@" > "$LAB/logs/spoilt.log" 2>&1 && echo "SPOILT $what: STAYED GREEN" || echo "SPOILT $what: red, as it has to be: $(sed 's/\x1b\[[0-9;]*m//g' "$LAB/logs/spoilt.log" | grep -m2 -E 'Error:|faded' | tr -s ' ' | tr '\n' ';' | cut -c1-240)"; cp "$LAB/keep" "$file"; }
timed spoil src/lib/front-door-block.ts '/own\.style\.transition = "none"/d' "a link lights up a second time" pnpm exec playwright test front-door-first-screen --retries=0 --reporter=list
timed spoil src/pages/front-door/standing.css '/:has\(/s/ animation: none;//' "the message is held back" pnpm exec vitest run src/pages/__tests__/front-door-first-screen.test.tsx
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
