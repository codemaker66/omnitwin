#!/usr/bin/env bash
# run.sh: a lane's PostgreSQL stood still on 26 December 2026 and nothing said why. Its port, 55476, lies among the ports that the kernel hands
# to whoever connects (32768 to 60999). Is it our own asking, every quarter of a second from the first moment, that now and then takes that
# port away just before PostgreSQL wants it?
set -uo pipefail
LAB=$PWD/.checks-lab; IMAGE=$(grep -m1 -oE 'mirror\.gcr\.io/library/postgres:16@sha256:[0-9a-f]{64}' .github/workflows/ci.yml); docker pull --quiet "$IMAGE" > /dev/null
echo "LAB $(uname -r), the ports handed out: $(cat /proc/sys/net/ipv4/ip_local_port_range | tr '\t' ' '), reserved: '$(cat /proc/sys/net/ipv4/ip_local_reserved_ports)'"
# 1. How often an asker is given the port it asks for, on a closed port, in a network of its own as a lane has.
for port in 55476 55477; do sudo unshare -n bash -c "ip link set lo up; python3 $LAB/selfconnect.py $port 300000" & done; wait
sudo unshare -n bash -c "ip link set lo up; sysctl -qw net.ipv4.ip_local_reserved_ports=55476; python3 $LAB/selfconnect.py 55476 300000"
# 2. What one such asker does to a server that wants the port.
sudo unshare -n bash -c "ip link set lo up; sysctl -qw net.ipv4.ip_local_port_range='55476 55477'; python3 $LAB/bind.py"
# 3. The lane itself, opened and asked as lanes.mjs does.
lane() { # <what it is> <name> <docker's further words>...
  local says=$1 name=$2 up=no asked=0 t0 last; shift 2; t0=$(date +%s%N)
  docker run --detach --name "$name" --network none --init --shm-size=256m --tmpfs /var/lib/postgresql/data:rw,size=3g --env POSTGRES_USER=postgres --env POSTGRES_PASSWORD=postgres \
    --env POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256 "$@" "$IMAGE" -c port=55476 -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_wal_size=128MB -c min_wal_size=32MB > /dev/null || return
  while [ $(( ($(date +%s%N) - t0) / 1000000 )) -lt 25000 ]; do
    asked=$((asked + 1)); last=$(docker exec "$name" pg_isready --host=127.0.0.1 --port=55476 --username=postgres 2>&1) && { up=yes; break; }; sleep 0.25
  done
  echo "LAB $says: answers $up after $(( ($(date +%s%N) - t0) / 1000000 )) ms and $asked askings; $(docker inspect --format '{{.State.Status}}, exit {{.State.ExitCode}}' "$name"); the last asking: $last"
  if [ $up = no ]; then
    echo "LAB   the last 20 lines of its log as lanes.mjs printed them, the first stream alone:"; docker logs --tail 20 "$name" 2> /tmp/second > /tmp/first; sed 's/^/LAB   1| /' /tmp/first
    echo "LAB   $(wc -l < /tmp/first) lines there, and $(wc -l < /tmp/second) on the second stream, which nobody saw:"; sed 's/^/LAB   2| /' /tmp/second
  fi
  docker rm --force --volumes "$name" > /dev/null
}
lane "as it is" lane-1
lane "the asker is always given that port" lane-2 --sysctl net.ipv4.ip_local_port_range="55476 55477"
lane "the same, with the port kept back for PostgreSQL" lane-3 --sysctl net.ipv4.ip_local_port_range="55476 55477" --sysctl net.ipv4.ip_local_reserved_ports=55476
lane "as it would be: the port kept back, nothing else changed" lane-4 --sysctl net.ipv4.ip_local_reserved_ports=55476
