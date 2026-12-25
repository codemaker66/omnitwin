#!/usr/bin/env bash
sed 's/^/LAB /' /tmp/served.log
n=$(ls copy/*.bin 2>/dev/null | wc -l); echo "LAB files that arrived: $n of 8"
[ "${1:-}" != whole ] || { [ "$n" = 8 ] && (cd copy && git log -1 --format='LAB the copy stands at: %s') ; }
