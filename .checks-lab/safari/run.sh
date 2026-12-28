#!/usr/bin/env bash
# The bridge's parts of a page in real Safari, on this Mac or on an iPhone in Apple's simulator. For a hosted runner only.
#   bash run.sh mac|iphone <seconds at the most>
set -euo pipefail
cd "$(dirname "$0")"
where="$1"; seconds="${2:-200}"; newest="${3:-99}"; work="${RUNNER_TEMP:?for a hosted runner only}/bridge-safari"; mkdir -p "$work"
node --version; sw_vers; /usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" /Applications/Safari.app/Contents/Info.plist || true

# A certificate of our own, made here and trusted on this runner only.
openssl req -x509 -newkey rsa:2048 -sha256 -nodes -days 30 -subj "/CN=Bridge lab" -keyout "$work/ca.key" -out "$work/ca.pem" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
openssl req -newkey rsa:2048 -sha256 -nodes -subj "/CN=localhost" -keyout "$work/key.pem" -out "$work/leaf.csr" 2>/dev/null
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > "$work/leaf.txt"
openssl x509 -req -sha256 -days 30 -in "$work/leaf.csr" -CA "$work/ca.pem" -CAkey "$work/ca.key" -CAcreateserial -extfile "$work/leaf.txt" -out "$work/cert.pem" 2>/dev/null

if [ "$where" = mac ]; then
  sudo security authorizationdb write com.apple.trust-settings.admin allow || true
  sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain "$work/ca.pem"
  export OPEN_WITH="open -a Safari"
else
  udid="$(xcrun simctl list devices available -j | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8")).devices;
    const v = (k) => k.match(/iOS-(\d+)-(\d+)/)?.slice(1).map(Number) ?? [0, 0];
    const best = Object.keys(d).filter((k) => /iOS-/.test(k) && v(k)[0] <= Number(process.argv[1]) && d[k].some((x) => /iPhone/.test(x.name))).sort((a, b) => v(b)[0] - v(a)[0] || v(b)[1] - v(a)[1])[0];
    const phone = d[best].find((x) => /iPhone/.test(x.name)); console.error(best, phone.name); console.log(phone.udid);' "$newest")"
  xcrun simctl boot "$udid"; xcrun simctl bootstatus "$udid" -b
  xcrun simctl keychain "$udid" add-root-cert "$work/ca.pem"
  # Run 51819555188: the page was opened in the moment after, and the phone did not trust it yet. It is started again with the certificate in place.
  xcrun simctl shutdown "$udid"; xcrun simctl boot "$udid"; xcrun simctl bootstatus "$udid" -b
  export OPEN_WITH="xcrun simctl openurl $udid"
fi
code=0
node serve.mjs "safari-$where" "$seconds" "$work" || code=$?
if [ "$where" = mac ]; then screencapture -x "$work/screen.png" || true; else xcrun simctl io "$udid" screenshot "$work/screen.png" || true; fi
rm -f "$work/ca.key" "$work/key.pem"
exit "$code"
