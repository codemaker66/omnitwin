#!/usr/bin/env bash
# Runs real.mjs in Safari, on this Mac and in Apple's iPhone simulator. For a hosted runner only.
#   bash run.sh more        ten stories, on the iPhone and at the same time on the Mac, once the simulator is up
set -euo pipefail
cd "$(dirname "$0")"
what="$1"; work="${RUNNER_TEMP:?for a hosted runner only}/quiet-line"; mkdir -p "$work"
node --version; sw_vers; /usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" /Applications/Safari.app/Contents/Info.plist || true

# A certificate of our own, made here and trusted on this runner only.
openssl req -x509 -newkey rsa:2048 -sha256 -nodes -days 30 -subj "/CN=Quiet line lab" -keyout "$work/ca.key" -out "$work/ca.pem" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
openssl req -newkey rsa:2048 -sha256 -nodes -subj "/CN=localhost" -keyout "$work/key.pem" -out "$work/leaf.csr" 2>/dev/null
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > "$work/leaf.txt"
openssl x509 -req -sha256 -days 30 -in "$work/leaf.csr" -CA "$work/ca.pem" -CAkey "$work/ca.key" -CAcreateserial -extfile "$work/leaf.txt" -out "$work/cert.pem" 2>/dev/null

# Each line of the log begins with the part that it belongs to.
marked() { while IFS= read -r line; do printf '%-9s %s\n' "$1" "$line"; done; }

# play <part> <port> <set> <rounds> <the most seconds for the pages about Back> <how to open an address>...
play() {
  local part="$1" port="$2" set="$3" rounds="$4" limit="$5" server; shift 5
  SET="$set" ROUNDS="$rounds" LIMIT="$limit" node real.mjs "safari-$part" "$WATCH" "$port" "$work" 5 > >(marked "$part") 2>&1 & server=$!
  for _ in $(seq 1 60); do nc -z localhost "$port" 2>/dev/null && break; sleep 0.5; done
  for n in 1 2 3 4 5; do "$@" "https://localhost:$port/hub" && break; echo "$part, try $n"; sleep 5; done
  wait "$server"
}

phone() {
  udid="$(xcrun simctl list devices available -j | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8")).devices;
    const v = (k) => k.match(/iOS-(\d+)-(\d+)/)?.slice(1).map(Number) ?? [0, 0];
    const best = Object.keys(d).filter((k) => /iOS-/.test(k) && d[k].some((x) => /iPhone/.test(x.name))).sort((a, b) => v(b)[0] - v(a)[0] || v(b)[1] - v(a)[1])[0];
    const phone = d[best].find((x) => /iPhone/.test(x.name)); console.error(best, phone.name); console.log(phone.udid);')"
  xcrun simctl boot "$udid"; xcrun simctl bootstatus "$udid" -b
  xcrun simctl keychain "$udid" add-root-cert "$work/ca.pem"
  echo "the iPhone is up at $(date -u +%T)"
}

# What the simulator and this Mac do meanwhile, for a story that stands still.
beside() { export BESIDE="$work" ON_STILL="$PWD/still.sh"; bash beside.sh "$udid" "$work" & watcher=$!; }

trusted() {
  sudo security authorizationdb write com.apple.trust-settings.admin allow || true
  sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain "$work/ca.pem"
}

code=0; WATCH=130
phone; beside
{ trusted; play mac-more 24000 1/1 0 0 open -a Safari; } & one=$!
{ play iphone-more 24400 1/1 0 0 xcrun simctl openurl "$udid"; } & two=$!
wait "$one" || { echo "the part on the Mac failed"; code=1; }
wait "$two" || { echo "the part on the iPhone failed"; code=1; }
kill "$watcher" 2>/dev/null || true
gzip -f "$work/results-simulator.log" || true
rm -f "$work/ca.key" "$work/key.pem"
exit "$code"
