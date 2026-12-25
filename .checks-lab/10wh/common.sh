# What both jobs do first: a certificate, today's site and the trial's, a made-up venue, the API as it is live, 11 ms from its database.
nproc; free -m | sed -n 2p; lscpu | grep "Model name"
mkdir -p "$LAB/bench/cert"
grep -q site.localhost /etc/hosts || echo "127.0.0.1 site.localhost api.localhost" | sudo tee -a /etc/hosts > /dev/null
openssl req -x509 -newkey rsa:2048 -nodes -days 9 -subj /CN=tenx -addext "subjectAltName=DNS:*.localhost" -keyout "$LAB/bench/cert/key.pem" -out "$LAB/bench/cert/cert.pem" 2> /dev/null || exit 1
openssl x509 -in "$LAB/bench/cert/cert.pem" -pubkey -noout | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64 > "$LAB/bench/cert/spki.txt"
timed chromium_in & CHROMIUM=$!
(timed site_build before) & BEFORE=$!
timed db_up || exit 1
timed small || exit 1
timed fill tenx_busy 0.1 || exit 1
psql -X -q -d tenx_busy -c "UPDATE venues SET slug = 'trades-hall-glasgow' WHERE id = '7a000000-0000-4000-8000-000000000001'"
(timed second_tree after after.patch && TENX_TREE="$TREES/after" timed site_build after) & AFTER=$!
wait $CHROMIUM || exit 1
# The Chrome that people have, where the machine has one: Playwright's own build keeps a spare line to every server, Chrome 159 does not.
if [ -x /opt/google/chrome/chrome ]; then export TENX_CHANNEL=chrome; google-chrome --version; else echo "no Chrome of its own here"; fi
