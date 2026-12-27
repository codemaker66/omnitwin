#!/usr/bin/env bash
# The project's own checks on the finished change (hosted.sh ... --head=<branch>). First, side by side and in some two minutes, what no machine had looked at yet: the counts of the
# browser cases, this change's own suites, the web's types and lint of the files that changed. If one of them is red the job ends there, so that its log can be read at once.
source "$(dirname "$0")/../lab.sh"
timed change_alone || exit 1
bare() { env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD "$@"; }
early() {
  local web="$GITHUB_WORKSPACE/packages/web" base name bad=0; local -a changed; declare -A pids
  base=$(cat "$LAB/base.txt"); mapfile -t changed < <(cd "$web" && git diff --relative --name-only --diff-filter=d "$base" HEAD -- src e2e | grep -E '\.(ts|tsx)$')
  echo "EARLY lint of: ${changed[*]}"
  one() { local n=$1 t; shift; t=$(date +%s); (cd "$web" && bare "$@") > "$LAB/logs/early-$n.log" 2>&1; local s=$?; echo "EARLY $n: exit $s after $(( $(date +%s) - t )) s"; return $s; }
  one counts node --test ../../.github/gpu/reconcile-browser.test.mjs || bad=1
  one suites pnpm exec vitest run --maxWorkers=2 src/pages/__tests__/front-door-first-screen.test.tsx src/__tests__/first-file-fails.test.tsx src/__tests__/planner-boot-prefetch.test.ts \
    src/__tests__/public-copy-sweep.test.ts src/__tests__/client-surface-contrast.test.ts src/pages/__tests__/RoomsHomePage.test.tsx src/lib/__tests__/route-documents.test.tsx src/__tests__/bundle-splitting.test.ts src/lib/__tests__/home-route-preload-plugin.test.ts src/lib/__tests__/shared-chunk.test.ts src/components/__tests__/PerfOverlayMount.test.tsx src/observability/__tests__/page-release.test.ts & pids[suites]=$!
  one types pnpm typecheck & pids[types]=$!
  one lint pnpm exec eslint "${changed[@]}" & pids[lint]=$!
  for name in suites types lint; do wait "${pids[$name]}" || bad=1; done
  # This change's own unit test once more with one fault planted: the photograph's plain address in the document, where Firefox reads ahead. It has to be red, and by that test.
  planted() { # what file rule test-file the test that has to say so
    local what=$1 f=$2 rule=$3 t=$4 by=$5 s; (cd "$web" && cp "$f" "$LAB/keep-file" && sed -i -E "$rule" "$f" && { cmp -s "$f" "$LAB/keep-file" && echo "PLANTED: NOTHING WAS TAKEN AWAY ($what)"; \
      bare pnpm exec vitest run --maxWorkers=2 "$t" > "$LAB/logs/planted.log" 2>&1; s=$?; cp "$LAB/keep-file" "$f"; git diff --quiet -- "$f" || echo "PLANTED: THE FILE IS NOT AS IT WAS ($f)"; [ $s -ne 0 ] && sed 's/\x1b\[[0-9;]*m//g' "$LAB/logs/planted.log" | grep -E "^ *(×|FAIL) " | grep -q "$by"; }) \
      && echo "PLANTED, $what: red, as it has to be" || { echo "PLANTED, $what: NOT RED, or for another reason"; sed 's/\x1b\[[0-9;]*m//g' "$LAB/logs/planted.log" | grep -E "^ *(×|FAIL) |Tests " | head -5; bad=1; }
  }
  planted "the photograph on the screen goes at once" src/lib/front-door-block.ts '/photograph\.before\(shown\);/d' src/pages/__tests__/front-door-first-screen.test.tsx "keeps the photograph on the screen"
  planted "a photograph that comes late is not waited for" src/lib/front-door-block.ts 's/photograph\.addEventListener\("load", gone, \{ once: true \}\)/gone()/' src/pages/__tests__/front-door-first-screen.test.tsx "own has come: nothing of it is there yet"
  planted "the photograph on the screen goes though the page's own never comes" src/lib/front-door-block.ts 's/photograph\.complete && photograph\.naturalWidth > 0/photograph.complete/' src/pages/__tests__/front-door-first-screen.test.tsx "own has failed"
  planted "a photograph that is not whole yet counts as there" src/lib/front-door-block.ts 's/photograph\.complete && photograph\.naturalWidth > 0/photograph.naturalWidth > 0/' src/pages/__tests__/front-door-first-screen.test.tsx "own has come: its size is known, but not all"
  planted "decode() is asked again" src/lib/front-door-block.ts 's/^( *)const gone = .*$/&\n\1void photograph.decode().then(gone);/' src/pages/__tests__/front-door-first-screen.test.tsx "never calls decode"
  planted "the page asks for its typefaces as it takes over" src/lib/front-door-block.ts '/^  keepType\(page, standing\);/d' src/pages/__tests__/front-door-first-screen.test.tsx "until the site's faces have come"
  planted "the type changes before the typefaces are there" src/lib/front-door-block.ts 's/void Promise\.allSettled\(.*\)\.then\(\(\) => \{ (page\.style\.removeProperty\(type\);) \}\);/\1/' src/pages/__tests__/front-door-first-screen.test.tsx "until the site's faces have come"
  planted "a weight that the page uses is not waited for" src/lib/front-door-block.ts 's/face\.style === "normal"/& \&\& face.weight !== "600"/' src/pages/__tests__/front-door-first-screen.test.tsx "until the site's faces have come"
  planted "one typeface that cannot be had holds back the others" src/lib/front-door-block.ts 's/Promise\.allSettled/Promise.all/' src/pages/__tests__/front-door-first-screen.test.tsx "lets go of it where a face cannot be had"
  planted "the file of a typeface that a later rule replaces is fetched as well" src/lib/front-door-block.ts 's/faces\.set\(face\.weight, face\)/faces.set(String(faces.size), face)/' src/pages/__tests__/front-door-first-screen.test.tsx "fetches no file that its words do not use"
  planted "somebody who has the typefaces waits for them" src/lib/front-door-block.ts 's/standing\.classList\.contains\("has-faces"\) \|\| //' src/pages/__tests__/front-door-first-screen.test.tsx "nothing to wait for"
  planted "the page's photograph may be drawn after the words" src/pages/RoomsHomePage.tsx 's/decoding="sync"/decoding="async"/' src/pages/__tests__/front-door-first-screen.test.tsx "asks for both photographs to be drawn in the same frame"
  (cd "$web" && f=src/lib/front-door-block-plugin.ts && cp $f "$LAB/keep-plugin" && sed -i -E '/ data-\$1=|has no address|\["srcset", "src"\]/d' $f && { cmp -s $f "$LAB/keep-plugin" && echo "PLANTED: NOTHING WAS TAKEN AWAY"; \
    bare pnpm exec vitest run --maxWorkers=2 src/pages/__tests__/front-door-first-screen.test.tsx > "$LAB/logs/planted.log" 2>&1; s=$?; cp "$LAB/keep-plugin" $f; git diff --quiet -- $f || echo "PLANTED: THE FILE IS NOT AS IT WAS"; \
    sed 's/\x1b\[[0-9;]*m//g' "$LAB/logs/planted.log" | grep -E "^ *(×|FAIL) |AssertionError|Tests " | cut -c1-240 | head -12; [ $s -ne 0 ] && grep -q "names nothing in the document" "$LAB/logs/planted.log"; }) \
    && echo "PLANTED, the photograph's address where a browser reads ahead: red, as it has to be" || { echo "PLANTED: NOT RED, or for another reason"; bad=1; }
  grep -E "Test Files|Tests |^# (pass|fail)" "$LAB"/logs/early-*.log | sed 's/^.*early-/  /'
  [ $bad = 0 ] && return 0
  for name in counts suites types lint; do echo "==== $name"; sed 's/\x1b\[[0-9;]*m//g' "$LAB/logs/early-$name.log" | tail -150 | cut -c1-400; done
  return 1
}
timed early || { echo "CHECKS FAILED in the first minutes"; exit 1; }
failed=0
# Without the lab's own database address in the environment: the project's tests must see what they see in CI.
CHECK_SECONDS=${CHECK_SECONDS:-900} timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD bash scripts/check.sh || failed=1
[ $failed -eq 0 ] && echo "CHECKS all passed (read the notes of check.sh above: they say what it left to CI)" || echo "CHECKS FAILED"
exit $failed
