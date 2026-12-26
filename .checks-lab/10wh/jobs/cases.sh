#!/usr/bin/env bash
# The browser cases that open the front door, on this change, as CI plays them: on the app built for them (e2e/vite.built.config.ts) and served as files. Its own case five times over, and once on the development server;
# and that case without the change, where it has to fail.
source "$(dirname "$0")/../lab.sh"
timed chromium_in || exit 1
cd "$TENX_TREE/packages/web" || exit 1
export CI=true; began=$(date +%s); left() { [ $(( $(date +%s) - began )) -lt "$1" ]; }
failed=0
# As ci.yml's browser job builds it. Its warm-up is for the planner's drawing alone, which no case here opens.
for_cases() { pnpm exec vite build --config e2e/vite.built.config.ts --mode development > "$LAB/logs/for-cases.log" 2>&1 || { tail -30 "$LAB/logs/for-cases.log"; return 1; }; }
timed for_cases || exit 1
page=node_modules/.cache/built-for-cases/index.html; cp $page "$LAB/results/built-for-cases.html"
echo "THE BUILT PAGE $(wc -c < $page) bytes"; grep -nE '<script type="module"|rel="stylesheet"|rel="modulepreload"|vv-front-door-template|data-srcset|heroPreload = |RoomsHomePage-' $page | cut -c1-420
pnpm exec playwright test --list --update-snapshots=none --reporter=json > "$LAB/results/full-inventory.json"; echo "INVENTORY $(sha256sum "$LAB/results/full-inventory.json" | cut -c1-64) $(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));let n=0;const walk=(s)=>{for(const x of s.specs??[]){n+=x.tests.length;if(x.file.includes("front-door-first-screen"))console.log("CASE",x.id,x.file,JSON.stringify(x.title));}for(const c of s.suites??[])walk(c);};j.suites.forEach(walk);console.log("cases",n)' "$LAB/results/full-inventory.json")"
go() { local name=$1; shift; E2E_WEB_SERVER=${SERVER-built} xvfb-run --auto-servernum pnpm exec playwright test --retries=0 --reporter=list "$@" > "$LAB/logs/$name.log" 2>&1; local s=$?; grep -E "✓|✘|^ +[0-9]+ (passed|failed|skipped|flaky)|Error:|Expected|Received" "$LAB/logs/$name.log" | cut -c1-220 | head -90; return $s; }
timed go own front-door-first-screen --repeat-each=5 || { failed=1; sed 's/\x1b\[[0-9;]*m//g' "$LAB/logs/own.log" | awk '/^  2\) /{exit} /^    [-+] |^    @@|Error:/' | cut -c1-200 | head -150; }
SERVER="" timed go own-on-the-development-server front-door-first-screen || failed=1
# Each of the small rules by itself: taken away, something has to go red.
spoil() { local file=$1 rule=$2 what=$3; shift 3; cp "$file" "$LAB/keep"; sed -i -E "$rule" "$file"; cmp -s "$file" "$LAB/keep" && echo "SPOILT $what: NOTHING WAS TAKEN AWAY"; "$@" > "$LAB/logs/spoilt.log" 2>&1 && echo "SPOILT $what: STAYED GREEN" || echo "SPOILT $what: red, as it has to be: $(sed 's/\x1b\[[0-9;]*m//g' "$LAB/logs/spoilt.log" | grep -m2 -E 'Error:|faded|bare' | tr -s ' ' | tr '\n' ';' | cut -c1-240)"; cp "$LAB/keep" "$file"; }
timed spoil src/lib/front-door-block.ts '/own\.style\.transition = "none"/d' "a link lights up a second time" pnpm exec playwright test front-door-first-screen --retries=0 --reporter=list
timed spoil src/lib/front-door-block.ts '/keepLit\(ownLit, /d' "the link under a resting mouse goes out and lights up again" pnpm exec playwright test front-door-first-screen --retries=0 --reporter=list
timed spoil src/lib/front-door-block.ts '/photograph\.before\(shown\);/d' "the photograph on the screen goes before the page's own can be drawn" pnpm exec playwright test front-door-first-screen --retries=0 --reporter=list
timed spoil src/pages/front-door/standing.css '/:has\(/s/ animation: none;//' "the message is held back" pnpm exec vitest run src/pages/__tests__/front-door-first-screen.test.tsx
timed go others front-door-responsive navigation enquiry-letter public-acquisition-visual-performance || failed=1
# The check of the live site, its case of the front door alone, played on this machine: neither address is the live one.
PROD_SMOKE=1 SMOKE_BASE_URL=http://localhost:5173 SMOKE_API_URL=http://localhost:3001 timed go smoke production-smoke -g "the front door stands" || failed=1
timed go hardening sspp-hardening -g "showcase|public room|landing|CTA" || failed=1
timed go audits accessibility-route-audit button-action-audit -g "public rooms home|previous landing|landing|front door|fresh" || failed=1
# What CI's Build job asks of the built site.
timed site_build built && cp -r "$LAB/build/built" dist && REQUIRE_WEB_DIST=1 pnpm exec vitest run twin-chunk-budget public-copy-sweep hud-chunk-isolation > "$LAB/logs/built.log" 2>&1 || failed=1
grep -E "✗|×|FAIL|Test Files|Tests |AssertionError|skipped" "$LAB/logs/built.log" | cut -c1-220 | head -20; rm -rf dist
# The build twice more, each time with one half of the files' order gone: the case over the built pages has to say so.
unordered() { local f=$1 rule=$2 what=$3; cp $f "$LAB/keep-order"; sed -i -E "$rule" $f; cmp -s $f "$LAB/keep-order" && echo "SPOILT $what: NOTHING WAS TAKEN AWAY"
  timed site_build spoilt && cp -r "$LAB/build/spoilt" dist && { REQUIRE_WEB_DIST=1 pnpm exec vitest run public-copy-sweep > "$LAB/logs/spoilt-order.log" 2>&1; sed 's/\x1b\[[0-9;]*m//g' "$LAB/logs/spoilt-order.log" | grep -E "^ *(×|FAIL) " | cut -c1-200 | grep -m1 "photograph of the hall last"; } \
    && echo "SPOILT $what: red, as it has to be" || { echo "SPOILT $what: STAYED GREEN, or red for another reason"; failed=1; }
  cp "$LAB/keep-order" $f; rm -rf dist; git diff --quiet -- $f || echo "SPOILT: THE FILE IS NOT AS IT WAS"; }
unordered src/lib/home-route-preload-plugin.ts 's/^( *)filesInOrder\(html\),$/\1html,/' "the build puts nothing in order"
unordered index.html 's/<!-- home-route-preload -->//; s/^( *)(<meta name="description")/\1<!-- home-route-preload -->\2/' "the photograph is asked for first"
# The rest of the two audits that this change edits, as far as the time goes.
rest() { left 960 || { echo "NO TIME for the rest of the audits"; return 0; }; E2E_WEB_SERVER=built timeout 330 xvfb-run --auto-servernum pnpm exec playwright test --retries=0 --reporter=list accessibility-route-audit button-action-audit --grep-invert "public rooms home|previous landing|landing|front door|fresh" > "$LAB/logs/rest.log" 2>&1; local s=$?; grep -E "✘|^ +[0-9]+ (passed|failed|skipped|flaky)|Error:" "$LAB/logs/rest.log" | cut -c1-220 | head -40; echo "the rest of the audits: $(grep -c '✓' "$LAB/logs/rest.log") passed, status $s (124 = the time ran out)"; [ $s = 0 ] || [ $s = 124 ]; }
timed rest || failed=1
[ $failed = 0 ] && echo "CASES all passed" || echo "CASES FAILED"
git -C "$TENX_TREE" apply -R --whitespace=nowarn "$LAB/source.patch" || exit 1
timed for_cases || exit 1
timed go without front-door-first-screen && { echo "WITHOUT THE CHANGE IT PASSED: it proves nothing"; failed=1; } || echo "without the change its case fails, as it has to"
cp -r test-results "$LAB/results/" 2>/dev/null
exit $failed
