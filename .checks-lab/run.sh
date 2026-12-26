#!/usr/bin/env bash
# T-1109: tests that look too soon, or that only a quick machine keeps green. Each of the three is met with the delay that it could not bear,
# made by hand: the old version has to be red and the new one green.
set -uo pipefail
ROOT=$PWD; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s); BASE=$(tr -d '[:space:]' < "$LAB/base.txt"); bad=0
since() { echo "$(( $(date +%s) - STARTED )) s"; }
git merge-base --is-ancestor "$BASE" HEAD || { echo "LAB wrong base"; exit 1; }
git update-ref refs/remotes/origin/master "$BASE"
python3 - > "$OUT/settings.sh" <<'PY'
import re, pathlib
text = pathlib.Path(".github/workflows/ci.yml").read_text()
at = text.index("      - name: Test (Vitest, API with its PostgreSQL suites, job"); step = text[at:text.index("\n      - name: ", at + 10)]
for k, v in re.findall(r"^          ([A-Z0-9_]+): (\S+)$", step, re.M): print(f"export {k}='{v}'")
PY
plain() { sed 's/\x1b\[[0-9;]*m//g' "$@"; }
# tell <what is tried> <what must come of it: green or red> <exit code> <log>...
tell() {
  local what=$1 want=$2 code=$3 got; shift 3; got=$([ "$code" = 0 ] && echo green || echo red)
  [ "$got" = "$want" ] || bad=1
  echo "LAB $([ "$got" = "$want" ] && echo 'as it must be' || echo 'NOT AS IT MUST BE'): $what: $got ($(plain "$@" | grep -aE '^ *Tests ' | tail -1 | tr -s ' ')) after $(since)"
  plain "$@" | grep -aE ' FAIL |AssertionError|Unexpected unstubbed|Hook timed out' | sort -u | cut -c1-230 | head -6 | sed 's/^/LAB     /'
}
TEST=packages/api/src/__tests__/jobs-two-process-postgres.test.ts; CHILD=packages/api/src/__tests__/fixtures/job-worker-child.ts
api() { # <name> <what> <green|red>
  bash -c "source '$OUT/settings.sh'; node .github/scripts/lanes.mjs --lanes 1 --job 1/1 --image \"\$POSTGRES_IMAGE\" --databases-from VENVIEWER_ --port 55476 --minutes 6 --logs '$OUT/lanes-$1' -- pnpm --filter @omnitwin/api run test ${TEST#packages/api/} --shard={shard}" > "$OUT/$1.log" 2>&1
  tell "$2" "$3" $? "$OUT/$1.log" $(ls "$OUT/lanes-$1"/* 2>/dev/null)
}
cp "$TEST" /tmp/new.test.ts; cp "$CHILD" /tmp/child.ts
api api-new "the two servers' suite as it is now" green
python3 - "$CHILD" <<'PY' || exit 1
import pathlib, sys
p = pathlib.Path(sys.argv[1]); s = p.read_text()
old = "    process.send(message, (error: Error | null) => {\n      if (error === null) resolve();\n      else reject(error);\n    });\n"
assert s.count(old) == 1
p.write_text(s.replace(old, "    setTimeout(() => { process.send?.(message, (error: Error | null) => {\n      if (error === null) resolve();\n      else reject(error);\n    }); }, \"alert\" in message ? 1_000 : 0);\n"))
PY
api api-new-late "the same, with every alert's word a second late" green
git show "$BASE:$TEST" > "$TEST"; api api-old-late "the suite as it was, with every alert's word a second late" red
cp /tmp/new.test.ts "$TEST"; cp /tmp/child.ts "$CHILD"

cd packages/web
SETUP=src/test/vitest-setup.ts; CONFIG=vitest.config.ts; HOME_PAGE=src/pages/RoomsHomePage.tsx; SHELL_PAGE=src/components/dashboard/DashboardLayout.tsx
for f in $SETUP $CONFIG $HOME_PAGE $SHELL_PAGE; do cp "$f" "/tmp/$(basename "$f").now"; done
back() { for f in $SETUP $CONFIG $HOME_PAGE $SHELL_PAGE; do cp "/tmp/$(basename "$f").now" "$f"; done; }
web() { local name=$1 what=$2 want=$3; shift 3; pnpm exec vitest run "$@" --maxWorkers=2 > "$OUT/$name.log" 2>&1; tell "$what" "$want" $? "$OUT/$name.log"; }
ROUTES="src/__tests__/front-door-routes.test.tsx src/__tests__/app-frame.test.tsx"; OPENING=src/components/shared/__tests__/PageOpening.test.tsx; GUARDED=src/components/auth/__tests__/GuardedPagePreload.test.tsx
web web-new "the page tests as they are now" green $ROUTES $OPENING $GUARDED
git show "$BASE:packages/web/$SETUP" > $SETUP; web web-no-answer "the question's own case, with the set-up of before" red $OPENING; back
printf '\nawait new Promise((resolve) => { setTimeout(resolve, 2_500); });\n' >> $HOME_PAGE
web web-slow-new "a front page that takes 2.5 s to come" green $ROUTES
git show "$BASE:packages/web/$SETUP" > $SETUP; web web-slow-old "the same, with the set-up of before" red $ROUTES; back
printf '\nconst slow = globalThis as unknown as { slowOnce?: boolean };\nif (slow.slowOnce !== true) { slow.slowOnce = true; await new Promise((resolve) => { setTimeout(resolve, 11_000); }); }\n' >> $SHELL_PAGE
web web-hook-new "a staff frame that takes 11 s to come" green $GUARDED
git show "$BASE:packages/web/$CONFIG" > $CONFIG; web web-hook-old "the same, with the settings of before" red $GUARDED; back
cd "$ROOT"; git diff --quiet HEAD -- packages || { echo "LAB something was not put back"; git diff --stat HEAD -- packages; bad=1; }
CHECK_SECONDS=$(( 22 * 60 - ($(date +%s) - STARTED) )) timeout $(( 23 * 60 - ($(date +%s) - STARTED) )) bash scripts/check.sh > "$OUT/check.log" 2>&1; code=$?; [ $code = 0 ] || bad=1
echo "LAB check.sh $code after $(since)"; plain "$OUT/check.log" | grep -E '^(-- |Note|check\.sh| *Tests |  - )' | cut -c1-200 | head -40 | sed 's/^/LAB   /'; [ $code = 0 ] || tail -40 "$OUT/check.log" | cut -c1-240 | sed 's/^/LAB   /'
echo "LAB done after $(since)"; exit $bad
