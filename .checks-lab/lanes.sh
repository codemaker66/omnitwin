# Sourced. A lane is a network of its own on this machine: its loopback carries a PostgreSQL that no other lane sees,
# at the same address and port the suites accept, so several runs go side by side with no suite changed.
IMG="$(grep -m1 -oE 'mirror\.gcr\.io/library/postgres:16@sha256:[0-9a-f]+' .github/workflows/ci.yml)"
OUT="$PWD/lab-out"; mkdir -p "$OUT"
say() { echo "LAB $(date -u +%H:%M:%S) $*" | tee -a "$OUT/lab.txt"; }
lanes_up() { # count port database
  local i
  docker pull -q "$IMG" >/dev/null
  for i in $(seq 1 "$1"); do
    docker run -d --name "lane$i" --init --shm-size=256m --tmpfs /var/lib/postgresql/data:rw,size=3g \
      -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB="$3" -e "POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256" \
      "$IMG" -c port="$2" -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_wal_size=128MB -c min_wal_size=32MB >/dev/null
  done
  for i in $(seq 1 "$1"); do
    for _ in $(seq 1 120); do docker exec "lane$i" pg_isready -q -h 127.0.0.1 -p "$2" -U postgres -d "$3" && break; sleep 0.5; done
    docker exec "lane$i" pg_isready -h 127.0.0.1 -p "$2" -U postgres -d "$3" >/dev/null || { docker logs "lane$i" | tail -20; exit 1; }
  done
}
lane_databases() { # count port names...
  local i n count="$1" port="$2"; shift 2
  for i in $(seq 1 "$count"); do for n in "$@"; do timeout 60 docker exec "lane$i" createdb -w -p "$port" -U postgres "$n" < /dev/null & done; wait; done
}
in_lane() { # lane script-file: runs it as this user with this environment, inside the lane's network
  local pid; pid="$(docker inspect -f '{{.State.Pid}}' "lane$1")"
  export -p > "$OUT/env-$1.sh"
  timeout --kill-after=10 "${LANE_LIMIT:-600}" sudo -n nsenter --target "$pid" --net -- setpriv --reuid="$(id -u)" --regid="$(id -g)" --init-groups bash -c ". '$OUT/env-$1.sh'; . '$2'" < /dev/null
}
api_environment() { # the API job's own databases and addresses, read from ci.yml
  local job; job="$(awk '/^  test-api:/{on=1;next} on&&/^  [a-z]/{exit} on' .github/workflows/ci.yml)"
  API_DATABASES="$(grep -oE 'CREATE DATABASE [a-z0-9_]+' <<<"$job" | awk '{print $3}')"
  while IFS= read -r line; do export "${line%%: *}=${line#*: }"; done < <(grep -oE 'VENVIEWER_[A-Z0-9_]+: postgresql://\S+' <<<"$job")
}
