#!/usr/bin/env bash
# Between two cases: what the last one left running, then an empty folder.
sleep 7
echo "LAB before $1: git programs left $(pgrep -c '^git' || true), watchers left $(pgrep -fc 'bash -e .*_temp/.*\.sh' || true), files here: $(ls | wc -l)"
grep -c . /tmp/download.log 2>/dev/null | sed 's/^/LAB lines in the trace: /'; rm -f /tmp/download.log
find . -mindepth 1 -delete; date +%s > /tmp/began
