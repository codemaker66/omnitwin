#!/usr/bin/env bash
# Proof of the verify skill: its command, from a fresh clone, in each way a person can start and stop it.
set -uo pipefail
PART=$1; ROOT=$PWD; OUT=$ROOT/lab-out; mkdir -p "$OUT"; rc=0
say() { echo "LAB $*"; }
want() { # <label> <expected exit> <got>
  say "$1: exit $3 (want $2)"; [ "$2" = "$3" ] || { rc=1; say "  NOT AS WANTED"; }
}
S=.claude/skills/verify/whole-app.sh
left() { # what a run may not leave behind
  local n; n=$(docker ps -aq --filter name=venviewer-app- | wc -l); say "$1: containers left $n, ports answering: $(for p in 3183 3184 5183 55477; do (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null && echo -n "$p "; done)"
  [ "$n" = 0 ] || rc=1; for p in 3183 3184 5183 55477; do if (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null; then rc=1; say "  port $p still answers"; fi; done
}
case $PART in
check)
  CHECK_SECONDS=1200 bash scripts/check.sh > "$OUT/check.log" 2>&1; want "check.sh" 0 $?; tail -15 "$OUT/check.log" | sed 's/^/LAB /'
  node --test --test-concurrency=4 .github/scripts/*.test.mjs .github/gpu/*.test.mjs > "$OUT/tooling.log" 2>&1; want "tooling tests" 0 $?; grep -E "^# (tests|pass|fail|skipped)|^not ok" "$OUT/tooling.log" | sed 's/^/LAB /'
  # The weekly look on real runs, read only, and the renewing of the browser shares as its skill says.
  node .github/scripts/ci-health.mjs --help > "$OUT/health-help.txt" 2>&1; say "ci-health --help: exit $?"; head -20 "$OUT/health-help.txt" | sed 's/^/LAB   /';;
browser-look)
  # Every page is looked at once it is at rest, before a walk and after it.
  setsid bash $S --hold > "$OUT/hold.log" 2>&1 & held=$!
  for i in $(seq 1 300); do grep -q "The app is at" "$OUT/hold.log" && break; kill -0 $held 2>/dev/null || break; sleep 1; done; say "up after $i s"
  look() { local label=$1; shift; s=$SECONDS; node .claude/skills/verify/look.mjs "$@" > "$OUT/look.log" 2>&1; local code=$?; want "$label" 0 $code; say "in $((SECONDS - s)) s"; sed 's/^/LAB   /' "$OUT/look.log"; mkdir -p "$OUT/pictures/$label"; mv packages/web/test-results/look/*.png "$OUT/pictures/$label/"; }
  look desk manager /dashboard; look plan guest /plan; look walk manager /dashboard --do .checks-lab/steps.mjs; look diary manager /diary; look board manager /hallkeeper/today; look front guest /
  kill -INT -- -$held; for i in $(seq 1 60); do kill -0 $held 2>/dev/null || break; sleep 1; done; wait $held; say "stopped as Ctrl-C does, exit $? after $i s"; left "after Ctrl-C";;
browser-whole-app)
  s=$SECONDS; bash $S > "$OUT/all.log" 2>&1; want "every journey, with Docker" 0 $?; say "in $((SECONDS - s)) s"; grep -aE "passed|failed|skipped|flaky|report" "$OUT/all.log" | sed 's/^/LAB   /'; left "after it"
  # Left up, looked at, a second start refused, then stopped as Ctrl-C stops it.
  setsid bash $S --hold > "$OUT/hold.log" 2>&1 & held=$!
  for i in $(seq 1 300); do grep -q "The app is at" "$OUT/hold.log" && break; kill -0 $held 2>/dev/null || break; sleep 1; done; say "up after $i s"
  bash $S > "$OUT/second.log" 2>&1; want "a second start while the first is up" 3 $?; tail -2 "$OUT/second.log" | sed 's/^/LAB   /'
  node .claude/skills/verify/look.mjs manager /dashboard > "$OUT/look-desk.log" 2>&1; want "look at the desk as the manager" 0 $?; tail -6 "$OUT/look-desk.log" | sed 's/^/LAB   /'
  node .claude/skills/verify/look.mjs guest /plan > "$OUT/look-plan.log" 2>&1; say "look at the planner as a guest: exit $?"; tail -6 "$OUT/look-plan.log" | sed 's/^/LAB   /'
  mkdir -p "$OUT/pictures/before-the-walk"; cp packages/web/test-results/look/*.png "$OUT/pictures/before-the-walk/"
  node .claude/skills/verify/look.mjs manager /dashboard --do .checks-lab/steps.mjs > "$OUT/look-walk.log" 2>&1; want "a walk from the desk to the Diary" 0 $?; tail -6 "$OUT/look-walk.log" | sed 's/^/LAB   /'
  node .claude/skills/verify/look.mjs nobody /dashboard > "$OUT/look-nobody.log" 2>&1; want "a name nobody has" 2 $?; tail -1 "$OUT/look-nobody.log" | sed 's/^/LAB   /'
  cp packages/web/test-results/look/*.png "$OUT/pictures/" 2>/dev/null; ls "$OUT/pictures" | sed 's/^/LAB   picture /'
  kill -INT -- -$held; for i in $(seq 1 60); do kill -0 $held 2>/dev/null || break; sleep 1; done; kill -0 $held 2>/dev/null && { rc=1; say "still running a minute after Ctrl-C"; }; wait $held; say "stopped as Ctrl-C does, exit $? after $i s"; left "after Ctrl-C"
  node .claude/skills/verify/look.mjs manager /dashboard > "$OUT/look-down.log" 2>&1; want "a look with nothing running" 2 $?; tail -1 "$OUT/look-down.log" | sed 's/^/LAB   /'
  # A run that was killed leaves its database: the next start says so and touches nothing; then, taken away as it says, it starts.
  setsid bash $S --hold > "$OUT/killed.log" 2>&1 & held=$!
  for i in $(seq 1 300); do grep -q "The app is at" "$OUT/killed.log" && break; kill -0 $held 2>/dev/null || break; sleep 1; done; kill -KILL -- -$held; wait $held 2>/dev/null; sleep 2
  bash $S job-16 > "$OUT/after-kill.log" 2>&1; want "a start after a run was killed" 3 $?; tail -1 "$OUT/after-kill.log" | cut -c1-240 | sed 's/^/LAB   /'
  $(grep -oE "docker rm -f venviewer-app-[0-9]+" "$OUT/after-kill.log") > /dev/null; s=$SECONDS; bash $S job-16 > "$OUT/one.log" 2>&1; want "one journey, once the old database is away" 0 $?; say "in $((SECONDS - s)) s"; grep -aE "passed|failed" "$OUT/one.log" | sed 's/^/LAB   /'; left "after one"
  # Without Docker: the PostgreSQL that is installed.
  mkdir -p /tmp/no-docker; printf '#!/bin/sh\nexit 1\n' > /tmp/no-docker/docker; chmod +x /tmp/no-docker/docker
  s=$SECONDS; PATH=/tmp/no-docker:$PATH bash $S job-16 > "$OUT/installed.log" 2>&1; want "one journey, without Docker" 0 $?; say "in $((SECONDS - s)) s"; grep -aE "passed|failed" "$OUT/installed.log" | sed 's/^/LAB   /'; left "after it, without Docker"
  git status --short | grep -v "lab-out" | sed 's/^/LAB left changed: /';;
esac
say "part $PART ends with $rc"; exit $rc
