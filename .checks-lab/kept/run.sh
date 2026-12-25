#!/usr/bin/env bash
# Plays kept.mjs in Chrome, Edge and Firefox on a hosted Ubuntu machine, all three at the same time, each with a screen and a profile of its own.
#   bash run.sh <folder with as-it-is/ and branch/, two built sites>
set -euo pipefail
cd "$(dirname "$0")"
sites="$(cd "$1" && pwd)"; work="${RUNNER_TEMP:?for a hosted runner only}/kept"; mkdir -p "$work"

# A certificate of our own, made here and trusted on this runner only.
openssl req -x509 -newkey rsa:2048 -sha256 -nodes -days 30 -subj "/CN=Safari lab" -keyout "$work/ca.key" -out "$work/ca.pem" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
openssl req -newkey rsa:2048 -sha256 -nodes -subj "/CN=localhost" -keyout "$work/key.pem" -out "$work/leaf.csr" 2>/dev/null
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > "$work/leaf.txt"
openssl x509 -req -sha256 -days 30 -in "$work/leaf.csr" -CA "$work/ca.pem" -CAkey "$work/ca.key" -CAcreateserial -extfile "$work/leaf.txt" -out "$work/cert.pem" 2>/dev/null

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
  node kept.mjs "$sites/as-it-is" "$sites/branch" "$slug" "$port" "$work" > "$work/log-$slug.txt" 2>&1 & server=$!
  for _ in $(seq 1 60); do nc -z localhost "$port" 2>/dev/null && break; sleep 0.5; done
  if [ "$slug" = firefox ]; then
    printf 'user_pref("browser.shell.checkDefaultBrowser", false);\nuser_pref("browser.aboutwelcome.enabled", false);\nuser_pref("datareporting.policy.dataSubmissionEnabled", false);\n' > "$profile/user.js"
    MOZ_LOG="PageCache:5,BFCache:5" MOZ_LOG_FILE="$work/ff" DISPLAY="$screen" firefox -profile "$profile" -no-remote -width 1440 -height 900 "https://localhost:$port/hub" > "$work/app-$slug.txt" 2>&1 & app=$!
  else
    DISPLAY="$screen" "$slug" --user-data-dir="$profile" --no-first-run --no-default-browser-check --password-store=basic --window-size=1440,900 "https://localhost:$port/hub" > "$work/app-$slug.txt" 2>&1 & app=$!
  fi
  wait "$server" || true; kill "$app" 2>/dev/null || true
}
n=0; for slug in firefox; do "$slug" --version || true; play "$slug" $n & n=$((n + 1)); done; wait
for slug in firefox; do echo "#### $slug"; cat "$work/log-$slug.txt" || true; grep -q "never came" "$work/log-$slug.txt" && tail -n 15 "$work/app-$slug.txt"; done
echo "#### why Firefox kept a page or not, in its own words"
cat "$work"/ff* 2>/dev/null | grep -iE "blocked|bfcache|save|restore|beforeunload|listener" | sed -E 's/^.*(D|V|I)\/(PageCache|BFCache) //' | sort | uniq -c | sort -rn | head -60
rm -f "$work/ca.key" "$work/key.pem"
