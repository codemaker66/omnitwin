#!/usr/bin/env bash
# Installs from the manifests the checkout holds now (after `lab_old`, the default branch's, which carry no drizzle
# patch), says whether the installed drizzle carries the patch, then runs the command in the given folder.
#   bash .audit-lab/reinstall.sh <folder from the root> <cmd...>
# The job's node_modules stays as this leaves it: a chain runs this only where every later step expects that.
set -u
ROOT="$(git rev-parse --show-toplevel)"
DIR="$1"; shift
( cd "$ROOT" && pnpm install --frozen-lockfile --ignore-scripts ) > "${RUNNER_TEMP:-/tmp}/reinstall-$$.log" 2>&1 || {
  tail -n 30 "${RUNNER_TEMP:-/tmp}/reinstall-$$.log"; echo "Error: the install from these manifests failed"; exit 70; }
tail -n 5 "${RUNNER_TEMP:-/tmp}/reinstall-$$.log"
( cd "$ROOT" && bash .audit-lab/drizzle-files.sh check ) || true
cd "$ROOT/$DIR" && "$@"
