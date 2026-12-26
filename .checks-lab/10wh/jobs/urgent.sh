#!/usr/bin/env bash
# Behind an office's proxy that speaks HTTP/1.1 Chrome asks for the app's two files last, and the page can be used 0.16 s later than today. Does fetchpriority="high" on both win that back?
# Three builds in turns: today's site (before), the change (after), the change with that attribute on the app's script and on its shared code (urgent; nothing else in the document differs).
# The rule, written before the first number: taken if "can be used" over HTTP/1.1 comes at least 79 ms sooner than with the change as it is (the middle of the seven differences; half of 157),
# and in no other cell (Chrome over HTTP/2, office and old phone; Safari's engine and Firefox, phone) the words, "can be used" or the photograph come more than 2 % later (the middle of the differences).
source "$(dirname "$0")/../lab.sh"; source "$LAB/pub/wire.sh"
(cd "$TENX_TREE" && timeout 400 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium firefox webkit > "$LAB/logs/browsers.log" 2>&1) & c=$!
timed second_tree before before.patch || exit 1
(timed site_build after) & a=$!; TENX_TREE="$TREES/before" timed site_build before || exit 1
wait $a || exit 1; wait $c || { tail -5 "$LAB/logs/browsers.log"; exit 1; }
cp -r "$LAB/build/after" "$LAB/build/urgent" && node -e '
  const fs = require("fs"), file = process.argv[1]; let n = 0; const was = fs.readFileSync(file, "utf8");
  const now = was.replace(/<script type="module"(?=[^>]* src=")|<link rel="modulepreload"(?=[^>]* href=")/gu, (tag) => { n += 1; return `${tag} fetchpriority="high"`; });
  if (n !== 2) { console.log(`URGENT ${n} tags, not 2`); process.exit(1); }
  fs.writeFileSync(file, now); console.log("URGENT", (now.match(/<[^<]*fetchpriority="high"[^>]*>/gu) ?? []).join("  "));' "$LAB/build/urgent/index.html" || exit 1
echo "127.0.0.1 site.localhost api.localhost" | sudo tee -a /etc/hosts > /dev/null; wire_local || exit 1
X="--public=$TENX_TREE/packages/web/public --config=$TENX_TREE/packages/web/vercel.json"; two=(); one=(); at=5760
mkdir -p "$LAB/bench/cert" && openssl req -x509 -newkey rsa:2048 -nodes -days 9 -subj /CN=tenx -addext "subjectAltName=DNS:*.localhost" -keyout "$LAB/bench/cert/key.pem" -out "$LAB/bench/cert/cert.pem" 2> /dev/null || exit 1
for v in before after urgent; do
  within lab node "$LAB/pub/site.mjs" --dist="$LAB/build/$v" $X --port=$at --api=3626 --rtt=0 > "$LAB/logs/site-$v.log" 2>&1 & two+=("$v=https://site.localhost:$at")
  within lab node "$LAB/pub/speak.mjs" --dist="$LAB/build/$v" $X --port=$((at + 20)) --speak=1 > "$LAB/logs/one-$v.log" 2>&1 & one+=("$v=https://site.localhost:$((at + 20))"); at=$((at + 4))
done; sleep 3; grep -L '"ready":true' "$LAB"/logs/site-*.log "$LAB"/logs/one-*.log
ask() { wire lab $(line_for $2) && timed within lab node "$LAB/pub/ask.mjs" --engine=$1 --line=$2 --goes=$3 "--as=-$4" "${@:5}"; }
ask chromium office 7 http1 --size=desk "${one[@]}"
ask chromium office 5 http2 --size=desk "${two[@]}"
ask chromium oldphone 5 http2 --cpu=6 "${two[@]}"
ask webkit phone 3 http2 "${two[@]}"
ask firefox phone 3 http2 "${two[@]}"
rm -f "$LAB"/results/built-*.html; true
