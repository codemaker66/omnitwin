#!/usr/bin/env bash
# Starts the web app's dev server, waits until it answers, runs the command given, and stops the server.
#   bash with-dev-server.sh <log name> <command line>
( cd packages/web && exec node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5199 --strictPort ) > "$LAB_OUT/$1-server.log" 2>&1 &
server=$!
for _ in $(seq 1 120); do curl -sf http://127.0.0.1:5199/ > /dev/null && break; sleep 1; done
bash -c "$2"; status=$?
kill "$server" 2>/dev/null; wait "$server" 2>/dev/null
exit "$status"
