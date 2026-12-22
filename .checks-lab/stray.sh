#!/usr/bin/env bash
# What does the test database's server do when a process inside its container loses its parent and
# then ends with code 2, with and without --init?
#   A: a stray process made by hand: sh -c '(sleep 1; exit 2) &'.
#   B: the health probe itself. The server's main process is frozen from outside, so the probe gets
#      no answer; Docker stops the probe at its 3 s limit; the probe's own patience is set to 6 s so
#      that it is still running then. The question is whether a probe process is left behind that
#      later ends with code 2 in the server's care.
# Ends 0 only when A is as expected: a restart without --init and none with it. B is reported.
set -u
IMG=mirror.gcr.io/library/postgres:16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811
DB=stray_test
up() { # up <name> <health command> [more docker options]
  local name=$1 probe=$2; shift 2
  docker rm -f "$name" > /dev/null 2>&1
  docker run -d --name "$name" "$@" -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=$DB \
    --health-cmd "$probe" --health-interval 2s --health-timeout 3s --health-retries 20 "$IMG" > /dev/null || { echo "$name: did not start"; return 1; }
  local i
  for i in $(seq 1 90); do
    if docker logs "$name" 2>&1 | grep -q "PostgreSQL init process complete" && docker exec "$name" pg_isready -h 127.0.0.1 -U postgres -d $DB > /dev/null 2>&1; then sleep 2; return 0; fi
    sleep 1
  done
  echo "$name: not ready after 90 s"; docker logs "$name" 2>&1 | tail -n 20; return 1
}
count() { docker logs "$1" 2>&1 | grep -c "$2"; }
tell() { # tell <label> <name>
  echo "$1: lines 'exited with exit code 2': $(count "$2" 'exited with exit code 2'); 'terminating any other active server processes': $(count "$2" 'terminating any other active server processes'); 'in recovery mode' or 'automatic recovery': $(count "$2" 'recovery')"
  docker logs "$2" 2>&1 | grep -n -E "exited with exit code|terminating any other|all server processes terminated|automatic recovery|Broken pipe|not properly shut down" | head -n 12 | sed "s/^/    $1 server log: /"
}
bad=0

echo "== the image"
docker pull -q "$IMG" > /dev/null 2>&1
docker run --rm "$IMG" sh -c 'echo "sh is $(readlink -f /bin/sh); $(dpkg-query -W -f "dash \${Version}" dash 2>/dev/null); $(postgres --version)"'

echo "== A: a stray process that ends with code 2"
for mode in plain init; do
  name=t989-a-$mode; opts=(); [ "$mode" = init ] && opts=(--init)
  up "$name" "pg_isready -U postgres -d $DB" "${opts[@]}" || { bad=1; continue; }
  echo "A $mode: the container's first process is '$(docker exec "$name" cat /proc/1/comm)'"
  docker exec "$name" sh -c '(sleep 1; exit 2) &'
  sleep 8
  tell "A $mode" "$name"
  n=$(count "$name" 'exited with exit code 2')
  if [ "$mode" = plain ] && [ "$n" -ge 1 ]; then echo "A plain: AS EXPECTED, the server took the stray process for a crash and restarted"; 
  elif [ "$mode" = init ] && [ "$n" -eq 0 ]; then echo "A init: AS EXPECTED, nothing happened to the server";
  else echo "A $mode: NOT AS EXPECTED"; bad=1; fi
  docker exec "$name" pg_isready -h 127.0.0.1 -U postgres -d $DB | sed "s/^/    A $mode afterwards: /"
  docker rm -f "$name" > /dev/null 2>&1
done

echo "== B: the health probe, with the server frozen so that it gets no answer"
for mode in plain init; do
  name=t989-b-$mode; opts=(); [ "$mode" = init ] && opts=(--init)
  up "$name" "pg_isready -U postgres -d $DB -t 6" "${opts[@]}" || { echo "B $mode: could not be run"; continue; }
  first=$(docker inspect -f '{{.State.Pid}}' "$name")
  if [ "$mode" = init ]; then main=$(pgrep -P "$first" -x postgres | head -n 1); else main=$first; fi
  [ -n "$main" ] || { echo "B $mode: the server's main process was not found"; continue; }
  echo "B $mode: freezing the server's main process (host pid $main, $(cat "/proc/$main/comm"); the container's first process is host pid $first, $(cat "/proc/$first/comm"))"
  sudo kill -STOP "$main"
  sleep 5
  echo "B $mode: processes 5 s into the freeze (host pids):"; docker top "$name" -eo pid,ppid,stat,etime,args | grep -v -E "postgres: " | sed "s/^/    /"
  sleep 8
  echo "B $mode: processes 13 s into the freeze:"; docker top "$name" -eo pid,ppid,stat,etime,args | grep -v -E "postgres: " | sed "s/^/    /"
  sudo kill -CONT "$main"
  sleep 10
  tell "B $mode" "$name"
  n=$(count "$name" 'exited with exit code 2')
  if [ "$n" -ge 1 ]; then echo "B $mode: THE SERVER RESTARTED after a health probe was stopped at its limit"; else echo "B $mode: the server did not restart"; fi
  docker inspect -f 'B '"$mode"': health log tail: {{range .State.Health.Log}}[exit {{.ExitCode}}: {{printf "%.60s" .Output}}] {{end}}' "$name" | tr '\n' ' ' | cut -c1-900; echo
  docker rm -f "$name" > /dev/null 2>&1
done
echo "== done; A $([ "$bad" -eq 0 ] && echo "as expected" || echo "NOT as expected")"
exit "$bad"
