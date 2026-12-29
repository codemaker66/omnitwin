#!/usr/bin/env bash
# scripts/check.sh as a person runs it on a PC: without CI's own settings and without a database.
# A changed eslint.config.js makes it lint every package one after another, which is a step of its own here (lint-everything), as CI does it.
# So the check runs with the settings of the public parent, and they are put back afterwards.
set -uo pipefail
git rev-parse --verify --quiet "origin/master^{commit}" > /dev/null || git fetch --quiet origin master:refs/remotes/origin/master || exit 1
parent=$(git merge-base HEAD origin/master) || parent=origin/master
git show "$parent:eslint.config.js" > eslint.config.js || exit 1
env -u CI -u GITHUB_ACTIONS -u LAB_PG $(env | grep -oE '^VENVIEWER_[A-Z0-9_]*' | sed 's/^/-u /' | tr '\n' ' ') CHECK_SECONDS=2300 bash scripts/check.sh
code=$?
git show HEAD:eslint.config.js > eslint.config.js || exit 1
git diff --quiet HEAD -- eslint.config.js || { echo "the settings were not put back"; exit 1; }
exit "$code"
