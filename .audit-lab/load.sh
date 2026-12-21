#!/usr/bin/env bash
# The load of the first step that saw the failures, kept from the hunt: two processes that each run one third of the web
# suite (the Diary board's file left out) again and again, and a third that runs the Diary board's file again and
# again. Source this from the repository root, then call load_start, do the work, then call load_stop.
LOAD_NOTES="${LAB_OUT:?LAB_OUT is not set}/notes/load"
LOAD_DIARY_FILE=src/pages/diary/__tests__/DiaryBoardPage.test.tsx
LOAD_PIDS=""

load_third() {
  local t="$1" rounds=0 failed=0
  cd packages/web || exit 3
  while [ ! -e "$LOAD_NOTES/stop" ]; do
    if npx vitest run --shard="$t/3" --exclude "$LOAD_DIARY_FILE" --exclude "**/zz-lab-*" > "$LOAD_NOTES/third-$t-last.txt" 2>&1; then :; else failed=$((failed+1)); fi
    rounds=$((rounds+1))
    echo "third $t: rounds finished $rounds, ended with failures $failed" > "$LOAD_NOTES/rounds-third-$t.txt"
  done
}

load_diary() {
  local rounds=0 failed=0
  cd packages/web || exit 3
  while [ ! -e "$LOAD_NOTES/stop" ]; do
    if npx vitest run "$LOAD_DIARY_FILE" > "$LOAD_NOTES/diary-last.txt" 2>&1; then :; else failed=$((failed+1)); fi
    rounds=$((rounds+1))
    echo "diary file: rounds finished $rounds, ended with failures $failed" > "$LOAD_NOTES/rounds-diary.txt"
  done
}

load_start() {
  mkdir -p "$LOAD_NOTES"
  rm -f "$LOAD_NOTES/stop" "$LOAD_NOTES"/rounds-*.txt
  setsid bash -c '. .audit-lab/load.sh; load_third 1' > /dev/null 2>&1 &
  LOAD_PIDS="$!"
  setsid bash -c '. .audit-lab/load.sh; load_third 2' > /dev/null 2>&1 &
  LOAD_PIDS="$LOAD_PIDS $!"
  setsid bash -c '. .audit-lab/load.sh; load_diary' > /dev/null 2>&1 &
  LOAD_PIDS="$LOAD_PIDS $!"
}

# Ends the three at once, rounds and all, and says how far each had got.
load_stop() {
  touch "$LOAD_NOTES/stop"
  for pid in $LOAD_PIDS; do kill -TERM -- "-$pid" 2> /dev/null || kill -TERM "$pid" 2> /dev/null; done
  sleep 3
  pkill -f "vitest run" 2> /dev/null || true
  echo "the load beside it: $(cat "$LOAD_NOTES"/rounds-*.txt 2> /dev/null | tr '\n' ';')"
}
