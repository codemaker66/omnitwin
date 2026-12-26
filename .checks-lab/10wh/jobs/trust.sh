#!/usr/bin/env bash
# Chrome behind an office's proxy that speaks HTTP/1.1, measured once more with a certificate that Chrome takes as good. In the two runs before (52022025222 and 52024511690) the tool only passed over
# the fault of the test certificate: Chrome then makes every connection twice, so its five further connections carried nothing for the first 0.3 s, and the app's files waited for them.
# The same three builds in turns: today's site, the change, the change with fetchpriority="high" on the app's script and its shared code (the same try as in 52024511690, not a new one).
source "$(dirname "$0")/../lab.sh"; source "$LAB/pub/wire.sh"
(cd "$TENX_TREE" && timeout 400 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium > "$LAB/logs/browsers.log" 2>&1) & c=$!
timed second_tree before before.patch || exit 1
(timed site_build after) & a=$!; TENX_TREE="$TREES/before" timed site_build before || exit 1
wait $a || exit 1; wait $c || { tail -5 "$LAB/logs/browsers.log"; exit 1; }
cp -r "$LAB/build/after" "$LAB/build/urgent" && node -e '
  const fs = require("fs"), file = process.argv[1]; let n = 0; const was = fs.readFileSync(file, "utf8");
  const now = was.replace(/<script type="module"(?=[^>]* src=")|<link rel="modulepreload"(?=[^>]* href=")/gu, (tag) => { n += 1; return `${tag} fetchpriority="high"`; });
  if (n !== 2) { console.log(`URGENT ${n} tags, not 2`); process.exit(1); } fs.writeFileSync(file, now);' "$LAB/build/urgent/index.html" || exit 1
echo "127.0.0.1 site.localhost api.localhost" | sudo tee -a /etc/hosts > /dev/null; wire_local || exit 1
X="--public=$TENX_TREE/packages/web/public --config=$TENX_TREE/packages/web/vercel.json"; one=(); two=(); at=5760
mkdir -p "$LAB/bench/cert" && openssl req -x509 -newkey rsa:2048 -nodes -days 9 -subj /CN=tenx -addext "subjectAltName=DNS:*.localhost" -keyout "$LAB/bench/cert/key.pem" -out "$LAB/bench/cert/cert.pem" 2> /dev/null || exit 1
for v in before after urgent; do
  within lab node "$LAB/pub/site.mjs" --dist="$LAB/build/$v" $X --port=$at --api=3626 --rtt=0 > "$LAB/logs/site-$v.log" 2>&1 & two+=("$v=https://site.localhost:$at")
  within lab node "$LAB/pub/speak.mjs" --dist="$LAB/build/$v" $X --port=$((at + 20)) --speak=1 > "$LAB/logs/one-$v.log" 2>&1 & one+=("$v=https://site.localhost:$((at + 20))"); at=$((at + 4))
done; sleep 3; grep -L '"ready":true' "$LAB"/logs/site-*.log "$LAB"/logs/one-*.log
ask() { wire lab $(line_for $2) && timed within lab node "$LAB/pub/ask.mjs" --engine=chromium --line=$2 --goes=$3 "--as=-$4" "${@:5}"; }
ask chromium office 7 http1-trusted --trusted=yes --size=desk "${one[@]}"
ask chromium office 3 http1-passed-over --size=desk "${one[@]}"
ask chromium phone 5 http1-trusted --trusted=yes "${one[@]}"
ask chromium office 5 http2-trusted --trusted=yes --size=desk "${two[@]}"
rm -f "$LAB"/results/built-*.html; true
