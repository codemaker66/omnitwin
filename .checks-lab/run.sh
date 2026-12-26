#!/usr/bin/env bash
# T-1096, pages that went quiet when an answer never came: tests and lint, each fault put back once, the browser cases as CI
# plays them, pictures of every state, and the order of the style sheets.
set -uo pipefail
PART=$1; ROOT=$PWD; WEB=$ROOT/packages/web; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s); mkdir -p "$OUT"
BASE=$(tr -d '[:space:]' < "$LAB/base.txt")
git merge-base --is-ancestor "$BASE" HEAD || { echo "LAB wrong base: $BASE is not behind this tree"; exit 1; }
git update-ref refs/remotes/origin/master "$BASE" # check.sh compares with it
minutes() { echo $(( ($(date +%s) - STARTED) / 60 )); }
plain() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1"; }

if [ "$PART" = checks ]; then
  cd "$WEB"; bad=0
  for list in 1 2; do
    pnpm exec vitest run $(for f in $(grep . "$LAB/tests-$list.txt"); do [ -e "$f" ] && echo "$f" || echo "LAB no such test: $f" >&2; done) > "$OUT/tests-$list.log" 2>&1; code=$?; [ $code = 0 ] || bad=1
    echo "LAB tests $list: $code after $(minutes) min"; plain "$OUT/tests-$list.log" | grep -E '^ *(FAIL|×|Tests |Test Files |AssertionError|TypeError|Error:)|Unhandled' | sort -u | head -40 | sed 's/^/LAB   /'
  done
  cd "$ROOT"
  CHECK_SECONDS=$(( 22 * 60 - ($(date +%s) - STARTED) )) bash scripts/check.sh > "$OUT/check.log" 2>&1; code=$?; [ $code = 0 ] || bad=1
  echo "LAB check.sh $code after $(minutes) min"; plain "$OUT/check.log" | grep -E '^(-- |Note|check\.sh| *Tests |  - )' | sed 's/^/LAB   /'
  [ $code = 0 ] || tail -60 "$OUT/check.log" | sed 's/^/LAB   /'
  exit $bad
fi
if [ "$PART" = plants ]; then
  cd "$WEB"; python3 "$LAB/plants.py" "$OUT"; code=$?
  cd "$ROOT"; [ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "LAB a planted fault was left in place"; exit 1; }
  echo "LAB done after $(minutes) min"; exit $code
fi
if [ "$PART" = browser-signin ]; then
  cd "$WEB"; pnpm exec playwright install --with-deps chromium firefox webkit > "$OUT/install.log" 2>&1 || tail -5 "$OUT/install.log" | sed 's/^/LAB /'
  visits() { timeout 900 node "$LAB/signin.mjs" "$OUT/$1" "$2" "$1" > "$OUT/$1.log" 2>&1; echo "$1 ended with $?" >> "$OUT/$1.log"; }
  visits chromium 40 & visits firefox 15 & visits webkit 15 & wait
  for engine in chromium firefox webkit; do sed "s/^/LAB $engine | /" "$OUT/$engine.log" | tail -60; done
  grep -q "ended with 0" "$OUT/chromium.log"; code=$?
  echo "LAB $PART ended with $code after $(minutes) min"; exit $code
fi

cd "$WEB"; bad=0; export E2E_WEB_SERVER=built E2E_WARM_UP=1
build() { pnpm exec vite build --config e2e/vite.built.config.ts --mode development > "$OUT/build-$1.log" 2>&1; echo "LAB built ($1): exit $? after $(minutes) min"; }
# cases <name> <green | red> <port> <playwright arguments>...: CI's own way, without its second and third tries
cases() {
  local name=$1 expected=$2 port=$3 code; shift 3
  E2E_PORT=$port timeout 900 xvfb-run --auto-servernum pnpm exec playwright test "$@" --workers 2 --retries 0 --reporter line --max-failures 40 --update-snapshots=none --output "$OUT/art-$name" > "$OUT/$name.log" 2>&1; code=$?
  echo "LAB $name: exit $code after $(minutes) min ($expected expected)"
  plain "$OUT/$name.log" | grep -aE '^ *([0-9]+ (passed|failed|flaky|skipped|did not run))|^ +[0-9]+\) |^ *Error:|Expected|Received|^ *> [0-9]+ \||LOOK ' | awk '!seen[$0]++' | head -60 | cut -c1-420 | sed 's/^/LAB   /'
  if [ "$expected" = green ]; then [ $code = 0 ] || bad=1; else [ $code = 1 ] || bad=1; fi
}

if [ "$PART" = browser-cases ]; then
  DESK="e2e/enquiries-diary-answer.spec.ts"; GUARD="unauthenticated navigation redirects"
  build after
  cases desk-and-guard green 4321 e2e/enquiries-diary-answer.spec.ts e2e/enquiries-desk-truth.spec.ts e2e/enquiries-hand-offs.spec.ts e2e/enquiries-list-paging.spec.ts e2e/enquiry-letter.spec.ts e2e/hallkeeper.spec.ts e2e/staff-shell.spec.ts e2e/accessibility-route-audit.spec.ts
  # Ten more plays of the two that changed, one at a time as CI does: they must hold every time.
  cases again-and-again green 4322 $DESK --repeat-each 6
  cases the-guard-again green 4323 e2e/hallkeeper.spec.ts -g "$GUARD" --repeat-each 6
  # The same in a build that names a sign-in service, as the site does: its scripts are asked for, and nobody answers.
  # Its loader has 15 seconds for a script it asks for itself, 30 for one that was asked for ahead, and then says that it cannot start.
  sed -i 's|visitor.getByText("This is taking longer than usual.", { exact: true })|visitor.getByText(/^(?:This is taking longer than usual\\.\|Secure sign-in is unavailable\\.)$/u)|' e2e/hallkeeper.spec.ts; git diff --stat -- e2e/hallkeeper.spec.ts | tail -1 | sed 's/^/LAB either word: /'
  VITE_CLERK_PUBLISHABLE_KEY=pk_test_$(printf 'clerk.silent.test$' | base64) build with-a-key; cases the-guard-with-a-key green 4328 e2e/hallkeeper.spec.ts -g "$GUARD" --repeat-each 3
  git checkout -q HEAD -- e2e
  # A photograph that comes late, and a fact that is not as high as the figures beside it: both move what is pressed.
  python3 - <<'PY'
def swap(path, old, new):
    raw = open(path, encoding="utf8", newline="").read(); lf = raw.replace("\r\n", "\n"); assert lf.count(old) == 1, (path, lf.count(old)); open(path, "w", encoding="utf8", newline="").write(lf.replace(old, new))
swap("src/components/dashboard/enquiries/EnquiryPanel.tsx", "  return over ? null : photo;\n", "  return over && window.location.hash === \"#never\" ? null : photo;\n")
PY
  build late-photograph; cases a-late-photograph red 4324 $DESK
  git checkout -q HEAD -- src
  python3 - <<'PY'
def swap(path, old, new):
    raw = open(path, encoding="utf8", newline="").read(); lf = raw.replace("\r\n", "\n"); assert lf.count(old) == 1, (path, lf.count(old)); open(path, "w", encoding="utf8", newline="").write(lf.replace(old, new))
swap("src/components/dashboard/enquiries/EnquiriesDesk.css", ".enq-facts > div:nth-child(3) dd { min-height: calc(1.1 * clamp(24px, 2vw, 32px)); }", ".enq-facts dd:empty { min-height: 1.1em; }")
PY
  build a-lower-fact; cases a-lower-fact red 4325 $DESK -g "on a phone"
  git checkout -q HEAD -- src
  sed -i '/^\.enq-facts > div:nth-child(3) { min-height: calc(2\.4/d' src/components/dashboard/enquiries/EnquiriesDesk.css; git diff --stat -- src | tail -1 | sed 's/^/LAB one line for the name: /'
  build a-name-of-one-line; cases a-name-of-one-line red 4329 $DESK -g "on a desk"
  git checkout -q HEAD -- src
  # The product as it was, under the new cases.
  git rm -rq --cached src > /dev/null; rm -rf src; git checkout -q "$BASE" -- src
  build before; cases the-desk-as-it-was red 4326 $DESK; cases the-guard-as-it-was red 4327 e2e/hallkeeper.spec.ts -g "$GUARD"
  echo "LAB done after $(minutes) min"; exit $bad
fi

# --- browser-looks: every state on a desk and a phone, then the order of the style sheets before and after ------------------------
mkdir -p "$OUT/looks"; export LOOKS="$OUT/looks"
{ sed '/^test\.describe("Enquiries desk, where/,$d' e2e/enquiries-diary-answer.spec.ts | sed 's/data: \[ELAINE, ROSS, ISLA\], meta: { total: 3/data: [ELAINE, ROSS, ISLA, NO_ROOM], meta: { total: 4/'; cat "$LAB/looks.ts"; } > e2e/look-1096.spec.ts
VITE_CLERK_PUBLISHABLE_KEY=pk_test_$(printf 'clerk.silent.test$' | base64); export VITE_CLERK_PUBLISHABLE_KEY; build looks # a made-up service of that name; unset VITE_CLERK_PUBLISHABLE_KEY
cases looks green 4331 e2e/look-1096.spec.ts
ls "$OUT/looks" | sed 's/^/LAB picture /'; rm e2e/look-1096.spec.ts
git worktree add -q "$ROOT/../before" "$BASE" && (cd "$ROOT/../before" && pnpm install --frozen-lockfile --prefer-offline && pnpm --filter @omnitwin/types build) > "$OUT/install-before.log" 2>&1; echo "LAB the code before: exit $? after $(minutes) min"
one() { # <web folder> <label>
  cd "$1"; cp "$LAB/vite.lab.config.ts" ./vite.lab.config.ts; echo 'export const sentryPlugins = undefined, sentryUploadOptions = undefined;' > lab-own.ts
  LAB_MARKS=none LAB_OUT=$ROOT/../dist-$2 LAB_STATS=$OUT/chunks-$2.json LAB_RELEASE=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck NODE_OPTIONS=--max-old-space-size=6144 pnpm exec vite build --config vite.lab.config.ts > "$OUT/build-site-$2.log" 2>&1
  echo "LAB the site, $2: exit $? after $(minutes) min"; rm -f vite.lab.config.ts lab-own.ts; cd "$ROOT"
}
one "$ROOT/../before/packages/web" before; one "$WEB" after
node "$LAB/styles.mjs" "$ROOT/../dist-before" "$OUT/chunks-before.json" "$ROOT/../dist-after" "$OUT/chunks-after.json" "$OUT/turned.json" > "$OUT/styles.log" 2>&1 || bad=1
grep -aE "changed places|more:|fewer:|pages have their sheets|read twice" "$OUT/styles.log" | head -70
node -e 'for (const [a, b] of JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))) console.log(`${a}\t${b}`);' "$OUT/turned.json" | while IFS=$'\t' read -r a b; do
  node "$LAB/cascade.mjs" packages/web "$a" "$b" > "$OUT/cascade.log" 2>&1; code=$?; tail -3 "$OUT/cascade.log"; [ $code = 0 ] || { echo "LAB the order of $a and $b could decide something"; echo 1 > "$OUT/order.bad"; }
done; [ ! -e "$OUT/order.bad" ] || bad=1
echo "LAB done after $(minutes) min"; exit $bad
