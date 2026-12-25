#!/usr/bin/env bash
source "$(dirname "$0")/../steps.sh"
git -C "$GITHUB_WORKSPACE" apply --whitespace=nowarn "$LAB/before.patch" || exit 1
timed site_build before || exit 1
stack tenx_busy 3631 --delay=11 --connect=37 --prod-pool || exit 1
asks
site before 5730 3631 60 || exit 1
site after 5720 3631 60 || exit 1
timed node "$LAB/plans.mjs" speed --before=5730 --after=5720 --plan="$PLAN" --until=$((1130 - SECONDS))
