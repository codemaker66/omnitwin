#!/usr/bin/env bash
# Runs wire.mjs against a real browser: Safari on this Mac, Safari on an iPhone in Apple's simulator, or Chrome on Linux
# (whose own network log is read afterwards). For a hosted runner only.
#   bash run.sh mac|iphone|chrome|chrome-nc <seconds to watch> <seconds to warm up>        nc: without component updates
set -euo pipefail
cd "$(dirname "$0")"
where="$1"; seconds="${2:-130}"; warm="${3:-0}"; work="${RUNNER_TEMP:?for a hosted runner only}/quiet-line"; mkdir -p "$work"
node --version
if [[ "$where" = chrome* ]]; then google-chrome --version; else sw_vers; /usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" /Applications/Safari.app/Contents/Info.plist || true; fi

# A certificate of our own, made here and trusted on this runner only.
openssl req -x509 -newkey rsa:2048 -sha256 -nodes -days 30 -subj "/CN=Quiet line lab" -keyout "$work/ca.key" -out "$work/ca.pem" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
openssl req -newkey rsa:2048 -sha256 -nodes -subj "/CN=localhost" -keyout "$work/key.pem" -out "$work/leaf.csr" 2>/dev/null
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > "$work/leaf.txt"
openssl x509 -req -sha256 -days 30 -in "$work/leaf.csr" -CA "$work/ca.pem" -CAkey "$work/ca.key" -CAcreateserial -extfile "$work/leaf.txt" -out "$work/cert.pem" 2>/dev/null

serve() {
  node wire.mjs "$1" "$seconds" 24000 "$work" "$warm" & server=$!
  for _ in $(seq 1 60); do nc -z localhost 24000 2>/dev/null && return; sleep 0.5; done
  echo "the lab's server did not start"; exit 1
}

if [[ "$where" = chrome* ]]; then
  serve "$where-linux"
  more=(--no-first-run); [ "$where" = chrome-nc ] && more+=(--disable-component-update)
  google-chrome --headless=new --ignore-certificate-errors "${more[@]}" --user-data-dir="$work/profile" --log-net-log="$work/net.json" "https://localhost:24000/hub" >/dev/null 2>&1 & chrome=$!
elif [ "$where" = mac ]; then
  sudo security authorizationdb write com.apple.trust-settings.admin allow || true
  sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain "$work/ca.pem"
  serve "safari-mac"
  open -a Safari "https://localhost:24000/hub"
  sleep 25; screencapture -x "$work/screen.png" || true
else
  udid="$(xcrun simctl list devices available -j | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8")).devices;
    const v = (k) => k.match(/iOS-(\d+)-(\d+)/)?.slice(1).map(Number) ?? [0, 0];
    const best = Object.keys(d).filter((k) => /iOS-/.test(k) && d[k].some((x) => /iPhone/.test(x.name))).sort((a, b) => v(b)[0] - v(a)[0] || v(b)[1] - v(a)[1])[0];
    const phone = d[best].find((x) => /iPhone/.test(x.name)); console.error(best, phone.name); console.log(phone.udid);')"
  xcrun simctl boot "$udid"; xcrun simctl bootstatus "$udid" -b
  xcrun simctl keychain "$udid" add-root-cert "$work/ca.pem"
  serve "safari-iphone"
  for n in 1 2 3 4 5; do xcrun simctl openurl "$udid" "https://localhost:24000/hub" && break; echo "try $n"; sleep 5; done
  sleep 25; xcrun simctl io "$udid" screenshot "$work/screen.png" || true
fi
wait "$server"
if [[ "$where" = chrome* ]]; then
  kill "$chrome" || true; sleep 4; echo "Chrome's own log:"
  node -e 'import(process.argv[1]).then((m) => console.log(m.netlog(process.argv[2])))' "$PWD/netlog.mjs" "$work/net.json" || true
fi
rm -f "$work/ca.key" "$work/key.pem"
