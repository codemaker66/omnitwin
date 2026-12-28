#!/usr/bin/env bash
# The whole app with its made-up venue, held up for the walk, and taken down after it.
set -u
bash .claude/skills/verify/whole-app.sh --hold > "$LAB_OUT/whole-app.txt" 2>&1 & app=$!
for _ in $(seq 1 120); do grep -q "The app is at" "$LAB_OUT/whole-app.txt" && break; kill -0 $app 2>/dev/null || break; sleep 5; done
grep -q "The app is at" "$LAB_OUT/whole-app.txt" || { tail -20 "$LAB_OUT/whole-app.txt"; exit 1; }
node .checks-lab/home-walk.mjs; said=$?
kill -INT $app 2>/dev/null; sleep 3; kill $app 2>/dev/null
exit $said
