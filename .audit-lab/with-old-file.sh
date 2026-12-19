#!/usr/bin/env bash
# Runs one command with one file as an earlier, local-only commit had it (carried in .audit-lab/old, as no runner
# can fetch that commit), then puts the head's own file back, whatever the command does. The command has a time
# limit; its exit code is the step's.
# Usage: with-old-file.sh <carried copy> <file in the tree> <seconds> <command...>
set -u
carried="$1"; target="$2"; limit="$3"; shift 3
[ -f "$carried" ] || { echo "the carried copy $carried is missing" >&2; exit 2; }
[ -f "$target" ] || { echo "the file $target is not in the tree" >&2; exit 2; }
backup="$(mktemp)"
cp "$target" "$backup"
restore() { cp "$backup" "$target"; rm -f "$backup"; }
trap restore EXIT
cp "$carried" "$target"
timeout --kill-after=30 "$limit" "$@"
