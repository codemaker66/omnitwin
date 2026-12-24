#!/usr/bin/env bash
# Plays site.mjs in a real browser on a hosted runner: Safari on a Mac, Safari on an iPhone in Apple's simulator, or Chrome, Edge and Firefox on Linux.
#   bash run.sh mac|iphone|others <folder with as-it-is/ and branch/, two built sites> <seconds at the most>
set -euo pipefail
cd "$(dirname "$0")"
where="$1"; sites="$(cd "$2" && pwd)"; seconds="${3:-420}"; work="${RUNNER_TEMP:?for a hosted runner only}/safari"; mkdir -p "$work"
node --version
[ "$where" = others ] || { sw_vers; /usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" /Applications/Safari.app/Contents/Info.plist || true; }
for s in as-it-is branch; do
  echo "$s: first script $(grep -o '/assets/index-[^"]*\.js' "$sites/$s/index.html" | head -1); the watch over its own files stands in $(grep -l "<h1>Couldn't reach the server</h1>" "$sites/$s/index.html" "$sites/$s"/route-documents/*.html | wc -l | tr -d ' ') of $(ls "$sites/$s/index.html" "$sites/$s"/route-documents/*.html | wc -l | tr -d ' ') documents"
done

# A certificate of our own, made here and trusted on this runner only.
openssl req -x509 -newkey rsa:2048 -sha256 -nodes -days 30 -subj "/CN=Safari lab" -keyout "$work/ca.key" -out "$work/ca.pem" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
openssl req -newkey rsa:2048 -sha256 -nodes -subj "/CN=localhost" -keyout "$work/key.pem" -out "$work/leaf.csr" 2>/dev/null
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > "$work/leaf.txt"
openssl x509 -req -sha256 -days 30 -in "$work/leaf.csr" -CA "$work/ca.pem" -CAkey "$work/ca.key" -CAcreateserial -extfile "$work/leaf.txt" -out "$work/cert.pem" 2>/dev/null

port=24000
serve() { # serve <name>
  node site.mjs "$sites/as-it-is" "$sites/branch" "$1" "$seconds" "$port" "$work" "$where" & server=$!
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
  # Asked again only if no tab has come: a second one would hide the first and stop its clock. What stood on the screen meanwhile is kept.
  for n in 1 2 3 4; do
    open -a Safari "https://localhost:$port/hub" || echo "open: try $n said no"
    for _ in $(seq 1 30); do [ "$(curl -sk "https://localhost:$port/seen")" = yes ] && break 2; sleep 1; done
    screencapture -x "$work/screen-try-$n.png" || true; echo "no tab after try $n"
  done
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
  # openurl often says that it failed and opens the page all the same, a little later. A second tab would hide the first and stop its clock, so
  # it is asked again only if no tab has come for half a minute.
  for n in 1 2 3 4 5 6; do
    xcrun simctl openurl "$udid" "https://localhost:$port/hub" || echo "openurl: try $n said no"
    for _ in $(seq 1 30); do [ "$(curl -sk "https://localhost:$port/seen")" = yes ] && break 2; sleep 1; done
  done
  wait "$server"
else
  # Each browser has a screen, a port and a profile of its own, so all three play at the same time.
  sudo apt-get install -y -q xvfb libnss3-tools imagemagick > "$work/apt.log" 2>&1 || tail -5 "$work/apt.log"
  mkdir -p "$HOME/.pki/nssdb"; certutil -d "sql:$HOME/.pki/nssdb" -N --empty-password 2>/dev/null || true
  certutil -d "sql:$HOME/.pki/nssdb" -A -t "C,," -n safari-lab -i "$work/ca.pem"
  # Ubuntu 24.04 keeps user namespaces from every program it has no profile for, and Edge falls at its start without them. This machine lives for one job.
  sudo sysctl -q -w kernel.apparmor_restrict_unprivileged_userns=0 || true
  sudo mkdir -p /etc/firefox/policies; printf '{"policies":{"Certificates":{"Install":["%s"]}}}' "$work/ca.pem" | sudo tee /etc/firefox/policies/policies.json > /dev/null
  play() { # play <command> <number>
    local slug="$1" port=$((24000 + 1000 * $2)) screen=":$((90 + $2))" profile="$work/profile-$1" app server; mkdir -p "$profile"
    command -v "$slug" > /dev/null || { echo "$slug is not on this machine"; return 0; }
    Xvfb "$screen" -screen 0 1440x900x24 > /dev/null 2>&1 & sleep 1
    DISPLAY="$screen" SHOT="import -window root" node site.mjs "$sites/as-it-is" "$sites/branch" "$slug" "$seconds" "$port" "$work" others > "$work/log-$slug.txt" 2>&1 & server=$!
    for _ in $(seq 1 60); do nc -z localhost "$port" 2>/dev/null && break; sleep 0.5; done
    if [ "$slug" = firefox ]; then
      printf 'user_pref("browser.shell.checkDefaultBrowser", false);\nuser_pref("browser.aboutwelcome.enabled", false);\nuser_pref("datareporting.policy.dataSubmissionEnabled", false);\n' > "$profile/user.js"
      DISPLAY="$screen" firefox -profile "$profile" -no-remote -width 1440 -height 900 "https://localhost:$port/hub" > "$work/app-$slug.txt" 2>&1 & app=$!
    else
      DISPLAY="$screen" "$slug" --user-data-dir="$profile" --no-first-run --no-default-browser-check --password-store=basic --window-size=1440,900 "https://localhost:$port/hub" > "$work/app-$slug.txt" 2>&1 & app=$!
    fi
    wait "$server" || true; kill "$app" 2>/dev/null || true
  }
  n=0; for slug in google-chrome microsoft-edge firefox; do "$slug" --version || true; play "$slug" $n & n=$((n + 1)); done; wait
  for slug in google-chrome microsoft-edge firefox; do echo "#### $slug"; cat "$work/log-$slug.txt" || true; grep -q "never came" "$work/log-$slug.txt" && tail -n 15 "$work/app-$slug.txt"; done
fi
rm -f "$work/ca.key" "$work/key.pem"
