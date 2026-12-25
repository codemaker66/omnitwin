#!/usr/bin/env bash
# Two small programs around the sign-in check of the finished code, each with a stand-in for the provider and no way out of this machine:
# what a request's error report carries of the half-minute looks, and how long somebody presses until they are in once a question died or the provider is well again.
source "$(dirname "$0")/../lab.sh"
timed second_tree before before.patch || { tail -30 "$LAB"/logs/install-before.log "$LAB"/logs/types-before.log; exit 1; }
cd "$GITHUB_WORKSPACE" && pnpm --filter @omnitwin/types build > "$LAB/logs/types.log" 2>&1; cd packages/api || exit 1
failed=0
echo "TRAIL the finished code"; node --import tsx "$LAB/trail.mjs" | tee "$LAB/logs/trail.log" || failed=1
grep -q "after the looks: 0 entries" "$LAB/logs/trail.log" || { echo "TRAIL NOT EMPTY"; failed=1; }
# Without the scope of their own, to see that this program notices.
cp src/middleware/sign-in-ready.ts "$LAB/logs/kept.ts"; sed -i 's/void inOwnScope(look)/void look()/' src/middleware/sign-in-ready.ts; git diff --stat -- src/middleware/sign-in-ready.ts
echo "TRAIL without the scope of their own"; node --import tsx "$LAB/trail.mjs" || failed=1
cp "$LAB/logs/kept.ts" src/middleware/sign-in-ready.ts
echo "WELL AGAIN after"; TREE=after timeout 400 node --import tsx "$LAB/well-again.mjs" 1234 || failed=1
echo "WELL AGAIN before"; (cd "$TREES/before/packages/api" && TREE=before timeout 400 node --import tsx "$LAB/well-again.mjs" 1234) || failed=1
exit $failed
