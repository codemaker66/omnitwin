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
# It runs on Ubuntu from a fresh clone and in Git Bash on Windows. A change that needs no installed packages,
# such as documentation, ends after the last of those checks. For any other, only a cloud session installs
# packages; elsewhere missing packages are a failure that says so, because a full install can take half an
# hour and many sessions share one PC.
#
# It runs every check even after one fails, and ends with the output of each failed check and their list, so
# that the last lines say what failed. It exits 1 if anything did. The whole run keeps within CHECK_SECONDS
# (default 780), under the hook's 900-second limit: a step that would run past it is stopped and left to CI,
# and the run says so in a note.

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
current=""
step() {
  local name="$1" log code
  shift
  current="$name"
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
  return "$code"
}

# Runs a command within what is left of the run's time. One stopped at the limit is left to CI: it exits
# 75, gets a note and does not count as a failure, so a slow machine cannot keep a session from stopping.
in_time() {
  local left started code
  left=$((deadline - SECONDS - 30))
  if [ "$left" -lt 30 ]; then
    echo "no time was left for this check, which is left to CI: $current" >> "$notes"
    return 75
  fi
  started=$SECONDS
  timeout --kill-after=15 "$left" "$@"
  code=$?
  if [ "$code" -eq 124 ] || { [ "$code" -eq 137 ] && [ $((SECONDS - started)) -ge "$left" ]; }; then
    echo "this check was stopped after ${left}s and is left to CI: $current" >> "$notes"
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
    [ -s "${failed_logs[$i]}" ] || continue
    echo "== output of the failed check: ${failed[$i]}"
    tail -n 20 "${failed_logs[$i]}"
    echo
  done
  [ -s "$notes" ] && sed 's/^/Note: /' "$notes"
  if [ "${#failed[@]}" -eq 0 ] && [ -s "$notes" ]; then
    echo "check.sh: nothing failed, but read the notes above: they say what this run did not cover. CI runs it all."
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

# What differs from origin/master: committed, staged, unstaged and new files. The branch is fetched when this
# clone has none, before the first check, which also needs to know a branch of the remote.
if ! git rev-parse --verify --quiet "origin/master^{commit}" >/dev/null; then
  timeout --kill-after=5 60 git fetch --quiet origin master:refs/remotes/origin/master 2>/dev/null || true
fi
base=""
if git rev-parse --verify --quiet "origin/master^{commit}" >/dev/null; then
  base=$(git merge-base HEAD origin/master 2>/dev/null) || base="origin/master"
fi

# First and outside the time limit, because it is fast and a pushed line is public at once.
step "no commit names a folder on someone's computer" node .github/scripts/public-lines.mjs --before-push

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
    *.md) ;;
    package.json | pnpm-lock.yaml | pnpm-workspace.yaml | tsconfig.json | tsconfig.base.json | eslint.config.js | patches/*)
      everything=1 ;;
    tools/set-down-listening/*)
      listening_page=1 ;;
    packages/*/* | tools/*/*)
      dir=$(printf '%s\n' "$file" | cut -d/ -f1-2)
      [ -f "$dir/package.json" ] && add_package "$dir" ;;
  esac
done <<< "$changed"

if [ "$everything" -eq 0 ] && [ "${#packages[@]}" -eq 0 ] && [ "$listening_page" -eq 0 ]; then
  echo "nothing that changed since origin/master needs lint, types or tests, so none ran" >> "$notes"
  finish
fi
[ "$everything" -eq 0 ] ||
  echo "a change to the workspace's own setup runs lint and types everywhere, but tests only for the files that changed; CI runs every test" >> "$notes"

# The installed packages. Only a cloud session, which has its machine to itself, installs them. A node_modules
# that is a link belongs to another worktree and is used as it is: an install would go through the link and
# rebuild that folder under every worktree that shares it.
cloud=0
[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] && cloud=1
installed() {
  local dir
  [ -f node_modules/.modules.yaml ] || return 1
  for dir in "${packages[@]+"${packages[@]}"}"; do [ -d "$dir/node_modules" ] || return 1; done
}
# pnpm keeps a copy of the lockfile that it installed from. File dates do not tell: a checkout renews them.
same_lockfile() {
  cmp -s <(tr -d '\r' < pnpm-lock.yaml) <(tr -d '\r' < node_modules/.pnpm/lock.yaml 2>/dev/null)
}
if [ "$cloud" -eq 1 ] && ! command -v pnpm >/dev/null 2>&1; then
  # At the version package.json pins (Corepack reads it from there).
  timeout 60 corepack enable >/dev/null 2>&1 || timeout 120 npm install --global pnpm@9.15.4 >/dev/null 2>&1
fi
if [ "$cloud" -eq 1 ] && [ ! -L node_modules ] && { ! installed || ! same_lockfile; }; then
  step "install dependencies" in_time pnpm install --frozen-lockfile || finish
elif ! installed && [ -L node_modules ]; then
  failed+=("lint, types and tests did not run: this folder's node_modules is a link to another worktree's, and a package that changed has none here. Do not install here, because that would rebuild the other worktree's packages. Work in a worktree that has its own packages, then run this again.")
  failed_logs+=(/dev/null)
  finish
elif ! installed; then
  failed+=("lint, types and tests did not run: this folder's packages are not installed. Run pnpm install --frozen-lockfile here, or work in a worktree that has them, then run this again.")
  failed_logs+=(/dev/null)
  finish
elif ! same_lockfile; then
  echo "the installed packages are not the ones pnpm-lock.yaml names, so a check can fail, or pass, for that reason alone" >> "$notes"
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
  if [ "${#files[@]}" -eq 0 ]; then
    echo "no test ran for the change in $dir: tests are chosen by the code files that changed, and none did; CI runs them" >> "$notes"
    continue
  fi
  step "tests related to the change in $dir" pkg_bin "$dir" vitest related --run --passWithNoTests "${files[@]}"
  if grep -q 'No test files found' "$logs/$count.log"; then
    echo "no test ran for the change in $dir: none imports the files that changed; CI runs them all" >> "$notes"
  fi
done

finish
