#!/usr/bin/env bash
# Plays site.mjs in a real browser on a hosted Mac: Safari, Safari on an iPhone in Apple's simulator, or the other three browsers.
#   bash run.sh mac|iphone|others <built site> <seconds at the most>
set -euo pipefail
cd "$(dirname "$0")"
where="$1"; site="$(cd "$2" && pwd)"; seconds="${3:-420}"; work="${RUNNER_TEMP:?for a hosted runner only}/safari"; mkdir -p "$work"
node --version; sw_vers; /usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" /Applications/Safari.app/Contents/Info.plist || true
echo "the site: $(grep -o 'venviewer-release" content="[^"]*' "$site/index.html" || echo 'no release named'), first script $(grep -o '/assets/index-[^"]*\.js' "$site/index.html" | head -1)"

# A certificate of our own, made here and trusted on this runner only.
openssl req -x509 -newkey rsa:2048 -sha256 -nodes -days 30 -subj "/CN=Safari lab" -keyout "$work/ca.key" -out "$work/ca.pem" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
openssl req -newkey rsa:2048 -sha256 -nodes -subj "/CN=localhost" -keyout "$work/key.pem" -out "$work/leaf.csr" 2>/dev/null
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > "$work/leaf.txt"
openssl x509 -req -sha256 -days 30 -in "$work/leaf.csr" -CA "$work/ca.pem" -CAkey "$work/ca.key" -CAcreateserial -extfile "$work/leaf.txt" -out "$work/cert.pem" 2>/dev/null

port=24000
serve() { # serve <name> [short]
  node site.mjs "$site" "$1" "$seconds" "$port" "$work" ${2:-} & server=$!
  for _ in $(seq 1 60); do nc -z localhost "$port" 2>/dev/null && return; sleep 0.5; done
  echo "the lab's server did not start"; exit 1
}
trust() {
  sudo security authorizationdb write com.apple.trust-settings.admin allow || true
  sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain "$work/ca.pem"
}

if [ "$where" = mac ]; then
  trust
  SHOT="screencapture -x" serve "safari-mac"
  open -a Safari "https://localhost:$port/hub"
  wait "$server"
elif [ "$where" = iphone ]; then
  udid="$(xcrun simctl list devices available -j | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8")).devices;
    const v = (k) => k.match(/iOS-(\d+)-(\d+)/)?.slice(1).map(Number) ?? [0, 0];
    const best = Object.keys(d).filter((k) => /iOS-/.test(k) && d[k].some((x) => /iPhone/.test(x.name))).sort((a, b) => v(b)[0] - v(a)[0] || v(b)[1] - v(a)[1])[0];
    const phone = d[best].find((x) => /iPhone/.test(x.name)); console.error(best, phone.name); console.log(phone.udid);')"
  xcrun simctl boot "$udid"; xcrun simctl bootstatus "$udid" -b
  xcrun simctl keychain "$udid" add-root-cert "$work/ca.pem"
  SHOT="xcrun simctl io $udid screenshot" serve "safari-iphone"
  for n in 1 2 3 4 5; do xcrun simctl openurl "$udid" "https://localhost:$port/hub" && break; echo "try $n"; sleep 5; done
  wait "$server"
else
  trust
  for browser in "Google Chrome" "Microsoft Edge" "Firefox"; do
    [ -d "/Applications/$browser.app" ] || { echo "$browser is not on this machine"; continue; }
    slug="$(echo "$browser" | tr 'A-Z ' 'a-z-')"; profile="$work/profile-$slug"; mkdir -p "$profile"
    serve "$slug" short
    if [ "$browser" = Firefox ]; then
      printf 'user_pref("security.enterprise_roots.enabled", true);\nuser_pref("browser.shell.checkDefaultBrowser", false);\nuser_pref("browser.aboutwelcome.enabled", false);\nuser_pref("datareporting.policy.dataSubmissionEnabled", false);\n' > "$profile/user.js"
      "/Applications/Firefox.app/Contents/MacOS/firefox" -profile "$profile" -no-remote "https://localhost:$port/hub" > /dev/null 2>&1 & app=$!
    else
      "/Applications/$browser.app/Contents/MacOS/$browser" --user-data-dir="$profile" --no-first-run --no-default-browser-check --ignore-certificate-errors "https://localhost:$port/hub" > /dev/null 2>&1 & app=$!
    fi
    wait "$server" || true
    kill "$app" 2>/dev/null || true
    port=$((port + 1000))
  done
fi
rm -f "$work/ca.key" "$work/key.pem"
