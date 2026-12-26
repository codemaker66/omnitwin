#!/usr/bin/env bash
echo "LAB $(. /etc/os-release; echo "$VERSION_ID"), $(git version), $(pgrep --version | head -1)"
bad=0
one() { echo "LAB $1: the checkout ended with $2 ($3 wanted)"; [ "$2" = "$3" ] || bad=1; }
one well "$WELL" success; one first "$FIRST" success; one second "$SECOND" success; one third "$THIRD" success
one slow "$SLOW" success; one many "$MANY" success; one words "$WORDS" success; one stopped "$STOPPED" success; one never "$NEVER" failure
sed 's/^/LAB served: /' /tmp/served.log
for port in 8105 8109; do [ "$(grep -c "$port fetch" /tmp/served.log)" = 1 ] || { echo "LAB the slow one at $port was not left alone"; bad=1; }; done
exit $bad
