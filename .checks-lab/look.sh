set -u
P=packages/web/src/pages/HallkeeperPage.tsx; O=ad2dabd3158591eb429750e92d6626951060d975
cp .checks-lab/look-sheet.spec.ts packages/web/e2e/look-sheet.spec.ts
go() { (cd packages/web && LOOK=$1 E2E_WARM_UP=1 xvfb-run --auto-servernum pnpm exec playwright test e2e/look-sheet.spec.ts --reporter=list --retries=0); }
if [ "$1" = old ]; then cp $P /tmp/page.new; git fetch --quiet --depth=1 origin $O && git show FETCH_HEAD:$P > $P; go old; s=$?; cp /tmp/page.new $P; exit $s; fi
go new
