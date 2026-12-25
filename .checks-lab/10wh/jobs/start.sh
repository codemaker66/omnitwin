#!/usr/bin/env bash
# The image that production runs: how long it takes to start, what a person meets just after a restart, and what the documents cost.
source "$(dirname "$0")/../lab.sh"
T="$LAB/tools"; nproc; free -m | sed -n 2p
timed db_up || exit 1
timed small || exit 1
timed fill tenx_busy 0.1 || exit 1
cd "$GITHUB_WORKSPACE" || exit 1
rm -rf /tmp/image && git worktree add --detach /tmp/image HEAD > /dev/null 2>&1
timed docker build -q -t api:now /tmp/image > "$LAB/logs/docker.log" 2>&1 || { tail -40 "$LAB/logs/docker.log"; exit 1; }
docker images api:now
in_image() { docker run --rm --network host --user root --entrypoint node -v "$LAB:/lab" -v /tmp/shared:/tmp/shared -w /app -e TENX_HOME=/lab -e TENX_TREE=/lab -e TENX_NEED=/app api:now "$@"; }
mkdir -p /tmp/shared "$LAB/results/start"; chmod 777 /tmp/shared
say "ten starts as production starts it"
timed in_image /lab/tools/boot.mjs --root=/app --db=tenx_small --goes=10 --label=today --out=/lab/results/start
say "the same, with the compiled code kept between starts"
timed in_image /lab/tools/boot.mjs --root=/app --db=tenx_small --goes=10 --label=code-kept --cache=/tmp/shared/cc --out=/lab/results/start
timed in_image /lab/tools/boot.mjs --root=/app --db=tenx_small --goes=1 --label=profiled --out=/lab/results/start "--flags=--cpu-prof --cpu-prof-interval 500 --cpu-prof-dir=/lab/results/start"
in_image /lab/tools/prof.mjs $(cd "$LAB" && ls results/start/*.cpuprofile | sed 's#^#/lab/#') 26
node "$T/line.mjs" --listen=5700 --delay=11 --connect=90 & LINE=$!
say "the first opening of each page after a restart, 11 ms from the database"
timed in_image /lab/tools/pages.mjs --db=tenx_busy --goes=3 --label=restart --rest=1000 "--extra=--dbport=5700" "--api=node --conditions=omnitwin-dist --expose-gc /lab/tools/api.mjs --root=/app --sentry --log"
say "the first opening after a quiet minute, on a server that has been used"
timed in_image /lab/tools/pages.mjs --db=tenx_busy --goes=3 --label=quiet --used=8 --rest=1000 "--extra=--dbport=5700" "--api=node --conditions=omnitwin-dist --expose-gc /lab/tools/api.mjs --root=/app --sentry --log"
say "the same when the server has asked itself those addresses twice before it said that it was ready"
timed in_image /lab/tools/pages.mjs --db=tenx_busy --goes=3 --label=warmed --rest=1000 --warm=/tmp/shared/warm.json "--extra=--dbport=5700" "--api=node --conditions=omnitwin-dist --expose-gc /lab/tools/api.mjs --root=/app --sentry --log"
kill $LINE
say "documents and the event sheet, one after another"
docker run -d --name api --network host --user root --entrypoint node -v "$LAB:/lab" -w /app api:now --conditions=omnitwin-dist --expose-gc /lab/tools/api.mjs --root=/app --db=tenx_busy --port=3624 --sentry --log --out=/lab/results/start > /dev/null
for _ in $(seq 1 60); do docker logs api 2>&1 | grep -q '"ready":true' && break; sleep 0.5; done; docker logs api | tail -3
timed in_image /lab/tools/cost.mjs --port=3624 --db=tenx_busy --label=documents --n=20 "--only=PDF|event sheet|changeover|public: plan" "--prof=PDF|event sheet, short"
timed in_image /lab/tools/burst.mjs --port=3624 --db=tenx_busy --label=documents --people=50 "--only=PDF"
say "memory after those: $(curl -s http://127.0.0.1:6624/gc)"
in_image /lab/tools/prof.mjs $(cd "$LAB" && ls results/start/documents-*.cpuprofile | sed 's#^#/lab/#') 14
docker rm -f api > /dev/null
say "documents with each font file read once and kept"
docker run -d --name api --network host --user root --entrypoint node -v "$LAB:/lab" -w /app api:now --conditions=omnitwin-dist --expose-gc /lab/tools/api.mjs --root=/app --db=tenx_busy --port=3624 --sentry --log --fonts=kept --out=/lab/results/start > /dev/null
for _ in $(seq 1 60); do docker logs api 2>&1 | grep -q '"ready":true' && break; sleep 0.5; done
timed in_image /lab/tools/cost.mjs --port=3624 --db=tenx_busy --label=documents-kept --n=20 "--only=PDF"
say "memory after those: $(curl -s http://127.0.0.1:6624/gc)"
timed in_image /lab/tools/burst.mjs --port=3624 --db=tenx_busy --label=documents-kept --people=50 "--only=PDF"
docker rm -f api > /dev/null
sudo chown -R "$(id -u)" "$LAB/results"; rm -f "$LAB"/results/start/CPU*.cpuprofile
true
