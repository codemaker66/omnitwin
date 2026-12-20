#!/usr/bin/env bash
# The graphics libraries the capture browser loads, read for the first time on this machine. Run before anything else
# touches them. The list is the shared-library closure of Mesa's entry points, found without reading the libraries'
# contents. usage: first-read.sh list.txt read|record
set -u
LIST=$1
echo "CLOUD vendor=$(cat /sys/class/dmi/id/sys_vendor 2>/dev/null) mirror=$(grep -rhoE 'https?://[a-z0-9.-]*archive\.ubuntu\.com' /etc/apt/ 2>/dev/null | sort -u | tr '\n' ' ')"
roots=$(ls /usr/lib/x86_64-linux-gnu/libgallium-*.so /usr/lib/x86_64-linux-gnu/libGLX_mesa.so.0 /usr/lib/x86_64-linux-gnu/libEGL_mesa.so.0 /usr/lib/x86_64-linux-gnu/libGL.so.1 2>/dev/null)
{ for r in $roots; do readlink -f "$r"; ldd "$r" 2>/dev/null | grep -oE '/[^ ]+\.so[^ ]*' | xargs -r readlink -f; done; } | sort -u > "$LIST"
echo "FIRSTREAD list: $(wc -l < "$LIST") files, $(xargs -a "$LIST" du -cb 2>/dev/null | tail -1 | cut -f1 | awk '{printf "%.1f MB", $1/1e6}'); libLLVM mtime $(stat -c %y "$(grep -m1 libLLVM "$LIST")" 2>/dev/null | cut -c1-19)"
[ "$2" = read ] || exit 0
t() { local a; a=$(date +%s.%N); xargs -a "$LIST" cat > /dev/null; awk -v a="$a" -v b="$(date +%s.%N)" 'BEGIN{printf "%.2f", b-a}'; }
first=$(t)
xargs -a "$LIST" sudo python3 e2e/rm-probe/evict.py > /dev/null
again=$(t)
xargs -a "$LIST" sudo python3 e2e/rm-probe/evict.py > /dev/null
echo "FIRSTREAD first read ${first} s, read again after emptying memory ${again} s (then emptied again)"
