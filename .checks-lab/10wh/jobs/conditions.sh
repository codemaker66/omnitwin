#!/usr/bin/env bash
source "$(dirname "$0")/../steps.sh"
tests() { (cd "$GITHUB_WORKSPACE" && pnpm --filter @omnitwin/web exec vitest run src/pages/hallkeeper/__tests__/HallkeeperRoomPlansPage.test.tsx src/__tests__/image-ladders.test.ts src/__tests__/vercel-cache-headers.test.ts) > "$LAB/results/tests-$1.txt" 2>&1; say "tests on $1: status $?"; grep -E "✓|✗|×|FAIL|AssertionError|Tests |expected" "$LAB/results/tests-$1.txt" | head -40; }
tests after
git -C "$GITHUB_WORKSPACE" apply --whitespace=nowarn "$LAB/before.patch" || exit 1
tests before
timed site_build before || exit 1
stack tenx_busy 3631 --delay=11 --connect=37 --prod-pool || exit 1
asks
site before 5730 3631 60 || exit 1
site after 5720 3631 60 || exit 1
timed node "$LAB/plans.mjs" looks --before=5730 --after=5720 --plan="$PLAN"
timed node "$LAB/plans.mjs" conditions --before=5730 --after=5720 --plan="$PLAN"
