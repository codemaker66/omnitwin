#!/usr/bin/env bash
# The graphics libraries the capture browser loads, read for the first time on this machine. Run before anything else
# touches them. The list is the nine files rounds 3 and 4 saw it map, by path (about 226 of the 227.5 MB it maps only
# with the capture options), and the other shared libraries of the packages that own them, found from dpkg's own lists:
# nothing here opens a library before the timed read. usage: first-read.sh list.txt read|record
set -u
LIST=$1
echo "CLOUD vendor=$(cat /sys/class/dmi/id/sys_vendor 2>/dev/null) image=${ImageOS:-?} ${ImageVersion:-?} mirror=$(grep -rhoE 'https?://[a-z0-9.-]*archive\.ubuntu\.com' /etc/apt/ 2>/dev/null | sort -u | tr '\n' ' ')"
KNOWN="/usr/lib/x86_64-linux-gnu/libLLVM.so.20.1
/usr/lib/x86_64-linux-gnu/libgallium-25.2.8-0ubuntu0.24.04.5.so
/usr/lib/x86_64-linux-gnu/libicudata.so.74.2
/usr/lib/x86_64-linux-gnu/libstdc++.so.6.0.33
/usr/lib/x86_64-linux-gnu/libicuuc.so.74.2
/usr/lib/x86_64-linux-gnu/libxml2.so.2.9.14
/usr/lib/x86_64-linux-gnu/libGLdispatch.so.0.0.0
/usr/lib/x86_64-linux-gnu/libGLX_mesa.so.0.0.0
/usr/lib/x86_64-linux-gnu/libGL.so.1.7.0"
missing=$(for f in $KNOWN; do [ -e "$f" ] || echo -n "$(basename "$f") "; done)
packages=$(for f in $KNOWN; do [ -e "$f" ] && dpkg -S "$f" 2>/dev/null | cut -d: -f1; done | sort -u)
{ for f in $KNOWN; do [ -e "$f" ] && echo "$f"; done
  for p in $packages; do dpkg -L "$p" 2>/dev/null | grep -E '\.so(\.[0-9.]+)?$'; done; } | while read -r f; do [ -f "$f" ] && readlink -f "$f"; done | sort -u > "$LIST"
echo "FIRSTREAD list: $(wc -l < "$LIST") files, $(xargs -a "$LIST" du -cb 2>/dev/null | tail -1 | cut -f1 | awk '{printf "%.1f MB", $1/1e6}'), from packages: $(echo $packages); known files missing on this image: ${missing:-none}; libLLVM mtime $(stat -c %y /usr/lib/x86_64-linux-gnu/libLLVM.so.20.1 2>/dev/null | cut -c1-19)"
[ "$2" = read ] || exit 0
t() { local a; a=$(date +%s.%N); xargs -a "$LIST" cat > /dev/null; awk -v a="$a" -v b="$(date +%s.%N)" 'BEGIN{printf "%.2f", b-a}'; }
first=$(t)
xargs -a "$LIST" sudo python3 e2e/rm-probe/evict.py > /dev/null
again=$(t)
xargs -a "$LIST" sudo python3 e2e/rm-probe/evict.py > /dev/null
echo "FIRSTREAD first read ${first} s, read again after emptying memory ${again} s (then emptied again)"
