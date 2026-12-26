#!/usr/bin/env bash
# run.sh <part>: waits for a download of the code whose first byte never comes, and tries every kind of silence against git beside it.
set -uo pipefail
OUT=$PWD/lab-out; mkdir -p "$OUT"
sudo apt-get install -y -q strace gdb iproute2 > "$OUT/apt.txt" 2>&1 || echo "LAB apt ended with $?"
echo "LAB $(. /etc/os-release; echo "$PRETTY_NAME"), $(uname -r), $(git --version), $(ldd "$(git --exec-path)/git-remote-https" | grep -o 'libcurl[^ ]* => [^ ]*'), $(dpkg -l | awk '/libcurl3t64-gnutls|libnghttp2-14 /{print $2,$3}' | tr '\n' ' ')"
(cd "$(mktemp -d)" && timeout 600 node "$GITHUB_WORKSPACE/.checks-lab/kinds.mjs" 180 330 "$OUT" > "$OUT/kinds-said.txt" 2>&1) &
COMMIT=$(git cat-file -p HEAD | awk '/^parent/{print $2; exit}')
timeout 1260 node .checks-lab/first.mjs 13 3 "$COMMIT" "$OUT"; echo "LAB first.mjs ends with $?"
wait; cat "$OUT/kinds-said.txt"; exit 0
