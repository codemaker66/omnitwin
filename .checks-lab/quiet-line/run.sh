#!/usr/bin/env bash
# Runs form.mjs in Safari on this Mac and, at the same time, on an iPhone in Apple's simulator. For a hosted runner only.
#   bash run.sh <seconds at the most, for each>
set -euo pipefail
cd "$(dirname "$0")"
seconds="${1:-330}"; work="${RUNNER_TEMP:?for a hosted runner only}/quiet-line"; mkdir -p "$work"
node --version; sw_vers; /usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" /Applications/Safari.app/Contents/Info.plist || true

# A certificate of our own, made here and trusted on this runner only.
openssl req -x509 -newkey rsa:2048 -sha256 -nodes -days 30 -subj "/CN=Quiet line lab" -keyout "$work/ca.key" -out "$work/ca.pem" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
openssl req -newkey rsa:2048 -sha256 -nodes -subj "/CN=localhost" -keyout "$work/key.pem" -out "$work/leaf.csr" 2>/dev/null
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > "$work/leaf.txt"
openssl x509 -req -sha256 -days 30 -in "$work/leaf.csr" -CA "$work/ca.pem" -CAkey "$work/ca.key" -CAcreateserial -extfile "$work/leaf.txt" -out "$work/cert.pem" 2>/dev/null

# Each line of the log begins with the part that it belongs to.
marked() { while IFS= read -r line; do printf '%-7s %s\n' "$1" "$line"; done; }

serve() { # serve <part> <port>
  node form.mjs "safari-$1" "$seconds" "$2" "$work" > >(marked "$1") 2>&1 & server=$!
  for _ in $(seq 1 60); do nc -z localhost "$2" 2>/dev/null && return; sleep 0.5; done
  echo "the server for $1 did not start"; return 1
}

mac() {
  sudo security authorizationdb write com.apple.trust-settings.admin allow || true
  sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain "$work/ca.pem"
  export SHOT="screencapture -x"
  serve mac 24000
  open -a Safari "https://localhost:24000/hub"
  wait "$server"
}

iphone() {
  udid="$(xcrun simctl list devices available -j | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8")).devices;
    const v = (k) => k.match(/iOS-(\d+)-(\d+)/)?.slice(1).map(Number) ?? [0, 0];
    const best = Object.keys(d).filter((k) => /iOS-/.test(k) && d[k].some((x) => /iPhone/.test(x.name))).sort((a, b) => v(b)[0] - v(a)[0] || v(b)[1] - v(a)[1])[0];
    const phone = d[best].find((x) => /iPhone/.test(x.name)); console.error(best, phone.name); console.log(phone.udid);')"
  xcrun simctl boot "$udid"; xcrun simctl bootstatus "$udid" -b
  xcrun simctl keychain "$udid" add-root-cert "$work/ca.pem"
  export SHOT="xcrun simctl io $udid screenshot"
  serve iphone 24200
  for n in 1 2 3 4 5; do xcrun simctl openurl "$udid" "https://localhost:24200/hub" && break; echo "try $n"; sleep 5; done
  wait "$server"
}

mac & one=$!
iphone & two=$!
code=0; wait "$one" || { echo "the part on the Mac failed"; code=1; }; wait "$two" || { echo "the part on the iPhone failed"; code=1; }
rm -f "$work/ca.key" "$work/key.pem"
exit "$code"
