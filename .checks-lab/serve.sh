#!/usr/bin/env bash
# A small repository of its own, about 8 MB that do not compress and a package.json, served by serve.mjs.
set -euo pipefail
mkdir -p /tmp/srv/nobody /tmp/made && cd /tmp/made && git init -q -b main
echo '{}' > package.json; for n in 1 2 3 4 5 6 7 8; do head -c 1000000 /dev/urandom > "file-$n.bin"; done
git add . && git -c user.name=lab -c user.email=lab@example.invalid commit -q -m "eight files" && git clone -q --bare . /tmp/srv/nobody/nothing
# The same with 300 files: git writes down a hundred objects or more with another program than fewer.
mkdir -p /tmp/many && cd /tmp/many && git init -q -b main && echo '{}' > package.json; for n in $(seq 300); do head -c 27000 /dev/urandom > "file-$n.bin"; done
git add . && git -c user.name=lab -c user.email=lab@example.invalid commit -q -m "many files" && git clone -q --bare . /tmp/srv/nobody/many
nohup node /tmp/lab/serve.mjs /tmp/srv > /tmp/served.log 2>&1 &
sleep 2
