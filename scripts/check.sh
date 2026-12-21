#!/usr/bin/env bash
# The fast checks a change has to pass before its pull request.
#
#   bash scripts/check.sh
#
# The Stop hook (.claude/hooks/on-stop.sh) runs it whenever a cloud session wants to stop, so it has to
# stay fast. It looks at what differs from origin/master, committed or not, and checks only that:
#
#   - ESLint on the changed source files, from their package as CI runs it;
#   - tsc on each changed package and on every package that depends on it;
#   - the Vitest tests related to the changed files (vitest related);
#   - no commit that is not on the remote yet names a folder on someone's computer.
#
# CI (.github/workflows/ci.yml) runs everything on every pull request, including what this leaves out:
# the full test suites, the PostgreSQL suites (they skip here without their databases), the web app's
# node:test checks, the production build and bundle checks, the E2E and GPU gates, the API image and
# the dependency audit.
#
# It runs on Ubuntu from a fresh clone and in Git Bash on Windows. It installs dependencies only when
# they are missing or older than the lockfile, runs every check even after one fails, and ends with the
# output of each failed check and their list, so that the last lines say what failed. It exits 1 if
# anything did. The whole run keeps within CHECK_SECONDS (default 780), under the hook's 900-second
# limit: a step that would run past it is stopped and left to CI, and the run says so in a note.

set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

deadline=$((SECONDS + ${CHECK_SECONDS:-780}))
logs=$(mktemp -d 2>/dev/null || mktemp -d -t check)
trap 'rm -rf "$logs"' EXIT
notes="$logs/notes"
: > "$notes"

failed=()
failed_logs=()
count=0
step() {
  local name="$1" log code
  shift
  count=$((count + 1))
  log="$logs/$count.log"
  echo
  echo "== $name"
  "$@" 2>&1 | tee "$log"
  code=${PIPESTATUS[0]}
  if [ "$code" -eq 0 ]; then
    echo "-- passed: $name"
  elif [ "$code" -eq 75 ]; then
    echo "-- left to CI: $name"
  else
    echo "-- FAILED: $name"
    failed+=("$name")
    failed_logs+=("$log")
  fi
}

# Runs a command within what is left of the run's time. One stopped at the limit is left to CI: it exits
# 75, gets a note and does not count as a failure, so a slow machine cannot keep a session from stopping.
in_time() {
  local left started code
  left=$((deadline - SECONDS - 30))
  if [ "$left" -lt 30 ]; then
    echo "no time was left for: $*; CI runs it" >> "$notes"
    return 75
  fi
  started=$SECONDS
  timeout --kill-after=15 "$left" "$@"
  code=$?
  if [ "$code" -eq 124 ] || { [ "$code" -eq 137 ] && [ $((SECONDS - started)) -ge "$left" ]; }; then
    echo "stopped after ${left}s and left to CI: $*" >> "$notes"
    return 75
  fi
  return "$code"
}

# A package's own eslint or vitest (the root's when the package has none, as pnpm exec finds it), run in
# the package's folder within the time limit. Called straight rather than through pnpm exec, whose own
# message when the command fails can read "command not found" on Windows.
pkg_bin() {
  in_time bash -c 'root=$PWD; cd "$1" || exit 1; bin=./node_modules/.bin/$2
    [ -e "$bin" ] || bin=$root/node_modules/.bin/$2
    shift 2; export NODE_OPTIONS=--max-old-space-size=8192; exec "$bin" "$@"' pkg_bin "$@"
}

finish() {
  local i
  echo
  for i in "${!failed[@]}"; do
    echo "== output of the failed check: ${failed[$i]}"
    tail -n 20 "${failed_logs[$i]}"
    echo
  done
  [ -s "$notes" ] && sed 's/^/Note: /' "$notes"
  if [ "${#failed[@]}" -eq 0 ] && [ -s "$notes" ]; then
    echo "check.sh: nothing failed, but the notes above list checks that did not run here; CI runs them."
    exit 0
  fi
  if [ "${#failed[@]}" -eq 0 ]; then
    echo "check.sh: every check passed. CI runs the rest on the pull request."
    exit 0
  fi
  echo "check.sh: ${#failed[@]} check(s) failed:"
  printf '  - %s\n' "${failed[@]}"
  exit 1
}

# pnpm, at the version package.json pins (Corepack reads it from there).
if ! command -v pnpm >/dev/null 2>&1; then
  corepack enable >/dev/null 2>&1 || npm install --global pnpm@9.15.4 >/dev/null 2>&1
fi

# First and outside the time limit, because it is fast and a pushed line is public at once.
step "no commit names a folder on someone's computer" node .github/scripts/public-lines.mjs --before-push

if [ ! -f node_modules/.modules.yaml ] || [ pnpm-lock.yaml -nt node_modules/.modules.yaml ]; then
  step "install dependencies" in_time pnpm install --frozen-lockfile
  [ "${#failed[@]}" -eq 0 ] && [ ! -s "$notes" ] || finish
fi

# The API, the web app and their tests read the built shared types: build them when the build is missing
# or older than their source, which a merge or a reused checkout can leave behind. tsc leaves an unchanged
# output file alone, so the build is marked fresh by hand.
build_types() {
  in_time pnpm --filter @omnitwin/types build && touch packages/types/dist/index.js
}
if [ ! -f packages/types/dist/index.js ] ||
  [ -n "$(find packages/types/src packages/types/package.json packages/types/tsconfig.build.json \
    -newer packages/types/dist/index.js -print 2>/dev/null | head -n 1)" ]; then
  step "build @omnitwin/types" build_types
fi

# What differs from origin/master: committed, staged, unstaged and new files.
if ! git rev-parse --verify --quiet "origin/master^{commit}" >/dev/null; then
  git fetch --quiet origin master:refs/remotes/origin/master 2>/dev/null || true
fi
base=""
if git rev-parse --verify --quiet "origin/master^{commit}" >/dev/null; then
  base=$(git merge-base HEAD origin/master 2>/dev/null) || base="origin/master"
fi

everything=0
changed=""
if [ -z "$base" ]; then
  echo "origin/master was not reachable, so lint and types covered every package" >> "$notes"
  everything=1
else
  changed=$({ git diff --name-only "$base"; git ls-files --others --exclude-standard; } | sort -u)
fi

packages=()
add_package() {
  local p
  for p in "${packages[@]+"${packages[@]}"}"; do [ "$p" = "$1" ] && return 0; done
  packages+=("$1")
}
listening_page=0
while IFS= read -r file; do
  [ -n "$file" ] || continue
  case "$file" in
    package.json | pnpm-lock.yaml | pnpm-workspace.yaml | tsconfig.json | tsconfig.base.json | eslint.config.js | patches/*)
      everything=1 ;;
    tools/set-down-listening/*)
      listening_page=1 ;;
    packages/*/* | tools/*/*)
      dir=$(printf '%s\n' "$file" | cut -d/ -f1-2)
      [ -f "$dir/package.json" ] && add_package "$dir" ;;
  esac
done <<< "$changed"

if [ "$everything" -eq 1 ]; then
  echo "a change to the workspace's own setup runs lint and types everywhere, but tests only for the files that changed; CI runs every test" >> "$notes"
elif [ "${#packages[@]}" -eq 0 ] && [ "$listening_page" -eq 0 ]; then
  echo "no package changed since origin/master, so lint, types and tests had nothing to check" >> "$notes"
fi

# Changed files of one package that ESLint or Vitest can read, relative to the package.
package_files() {
  local dir="$1" kind="$2" file rel
  while IFS= read -r file; do
    case "$file" in "$dir"/*) ;; *) continue ;; esac
    [ -f "$file" ] || continue
    rel=${file#"$dir"/}
    case "$rel" in
      *.ts | *.tsx | *.mts | *.cts | *.js | *.jsx | *.mjs | *.cjs) ;;
      *) continue ;;
    esac
    if [ "$kind" = lint ]; then
      case "$rel" in src/* | e2e/* | sandbox/*) ;; *) continue ;; esac
    fi
    printf '%s\n' "$rel"
  done <<< "$changed"
}

if [ "$everything" -eq 1 ]; then
  step "lint every package" in_time pnpm -r lint
  step "typecheck every package" in_time pnpm -r typecheck
else
  for dir in "${packages[@]+"${packages[@]}"}"; do
    mapfile -t files < <(package_files "$dir" lint)
    if [ "${#files[@]}" -gt 0 ]; then
      step "lint the changed files in $dir" pkg_bin "$dir" eslint "${files[@]}"
    fi
  done
  if [ "${#packages[@]}" -gt 0 ]; then
    filters=()
    for dir in "${packages[@]}"; do filters+=(--filter "...{./$dir}"); done
    step "typecheck the changed packages and those that depend on them" in_time pnpm "${filters[@]}" run typecheck
  fi
fi

if [ "$listening_page" -eq 1 ] || [ "$everything" -eq 1 ]; then
  step "lint the set-down listening page" in_time pnpm exec eslint tools/set-down-listening/page.ts
  step "typecheck the set-down listening page" \
    in_time node packages/web/node_modules/typescript/bin/tsc -p tools/set-down-listening/tsconfig.json
fi

# A change to a module that most of a package imports relates to most of its tests, and the API's run one
# file after another, so these are the steps most likely to meet the time limit.
for dir in "${packages[@]+"${packages[@]}"}"; do
  mapfile -t files < <(package_files "$dir" test)
  [ "${#files[@]}" -gt 0 ] || continue
  step "tests related to the change in $dir" pkg_bin "$dir" vitest related --run --passWithNoTests "${files[@]}"
done

finish
