set -u
cd packages/web
N='onboarding project-gate mutation failure'; P=e2e/operational-state-visual-performance.spec.ts-snapshots/tablet-onboarding-project-gate-error-chromium-linux.png
run() { E2E_WARM_UP=1 xvfb-run --auto-servernum pnpm exec playwright test e2e/operational-state-visual-performance.spec.ts -g "$N" --reporter=list --retries=0 "$@"; }
cp $P "$LAB_OUT/gate-before.png"; run --update-snapshots; echo "recorded exit $?"; cp $P "$LAB_OUT/gate-after.png"; sha256sum $P
run && run && run
