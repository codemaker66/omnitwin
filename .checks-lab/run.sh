#!/usr/bin/env bash
# run.sh: T-1104 with the real script and the real Docker. "always" gives every asker in a lane the lane's own port, which is what once happened by chance.
set -uo pipefail
IMAGE=$(grep -m1 -oE 'mirror\.gcr\.io/library/postgres:16@sha256:[0-9a-f]{64}' .github/workflows/ci.yml); LAB=$PWD/.checks-lab
export VENVIEWER_A_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55476/venviewer_a_test PGPASSWORD=postgres
git show "$(cat "$LAB/base.txt"):.github/scripts/lanes.mjs" > .github/scripts/lanes-before.mjs
python3 - <<'PY'
import pathlib
folder = pathlib.Path('.github/scripts'); reserved = "'--sysctl', `net.ipv4.ip_local_reserved_ports=${port}`, "; always = "'--network', 'none', '--sysctl', `net.ipv4.ip_local_port_range=${port} ${port + 1}`, "
def write(name, text, old, new): assert text.count(old) == 1, (name, text.count(old)); (folder / name).write_text(text.replace(old, new))
now, before = (folder / 'lanes.mjs').read_text(), (folder / 'lanes-before.mjs').read_text()
write('lanes-always.mjs', now, "'--network', 'none', ", always)
assert now.count(reserved) == 1; write('lanes-always-unmended.mjs', now.replace(reserved, ''), "'--network', 'none', ", always)
write('lanes-before-always.mjs', before, "'--network', 'none', ", always)
PY
bad=0
try() { # <expected code> <script> <what it is>
  local t0 code; t0=$(date +%s)
  node ".github/scripts/$2" --lanes 4 --job 1/1 --image "$IMAGE" --databases-from VENVIEWER_ --port 55476 --minutes 2 --logs "$PWD/lab-out/$2" -- \
    bash -c 'psql --host=127.0.0.1 --port=55476 --username=postgres --dbname=venviewer_a_test --tuples-only --command "select version()"; code=$?; echo "kept back: $(cat /proc/sys/net/ipv4/ip_local_reserved_ports), handed out: $(cat /proc/sys/net/ipv4/ip_local_port_range)"; exit $code' > "lab-out/$2.txt" 2>&1; code=$?
  echo "LAB $3 ($2): exit $code after $(( $(date +%s) - t0 )) s, $1 expected; lanes left behind: $(docker ps --all --quiet | wc -l)"; [ "$code" = "$1" ] || bad=1
  sed 's/^/LAB   /' "lab-out/$2.txt" | cut -c1-300 | tail -60
}
try 0 lanes.mjs "as it is now"
try 0 lanes-always.mjs "now, and every asker is given the lane's own port"
try 1 lanes-always-unmended.mjs "the same without the port kept back"
try 1 lanes-before-always.mjs "the script as it was, and every asker is given the lane's own port"
grep -q 'could not bind IPv4 address' lab-out/lanes-always-unmended.mjs.txt || { echo "LAB the reason is not said"; bad=1; }
grep -q 'could not bind IPv4 address' lab-out/lanes-before-always.mjs.txt && { echo "LAB the old script said the reason after all"; bad=1; }
exit $bad
