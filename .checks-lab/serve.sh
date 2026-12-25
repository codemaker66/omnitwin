#!/usr/bin/env bash
# A small repository of its own (about 800 KB that do not compress), served by silent.mjs.
set -euo pipefail
mkdir -p /tmp/srv/nobody && cd /tmp && rm -rf made && git init -q -b main made && cd made
for n in 1 2 3 4 5 6 7 8; do head -c 100000 /dev/urandom > "file-$n.bin"; done
git add . && git -c user.name=lab -c user.email=lab@example.invalid commit -q -m "eight files"
git clone -q --bare . /tmp/srv/nobody/nothing
cd "$GITHUB_WORKSPACE" && nohup node .checks-lab/silent.mjs 8099 "$1" /tmp/srv > /tmp/served.log 2>&1 &
sleep 2; cat /tmp/served.log
