#!/usr/bin/env bash
# T-876: planted faults in the warm-up, each undone from a kept copy.
F=e2e/support/t876-warm-new.ts; cp $F /tmp/kept.ts
plant() { cp /tmp/kept.ts $F; FROM="$2" TO="$3" node -e "const fs=require('fs');const f=process.argv[1];const s=fs.readFileSync(f,'utf8');const from=process.env.FROM;if(s.split(from).length!==2){console.error('text not found once');process.exit(9)}fs.writeFileSync(f,s.split(from).join(process.env.TO));" $F || { echo "PLANT $1 could not be planted"; return; }
  xvfb-run --auto-servernum pnpm exec playwright test e2e/t876-stand-ins-new.spec.ts --workers=1 --retries=0 --trace=off --reporter=list --output=test-results-p > p.txt 2>&1; rc=$?
  echo "PLANT $1: $([ $rc -ne 0 ] && echo noticed || echo MISSED) $(sed 's/\x1b\[[0-9;]*[A-Za-z]//g' p.txt | grep -E '^ +[0-9]+ (passed|failed)|^ +Error:' | sort -u | tr -s ' ' | tr '\n' ';' | cut -c1-300)"; cp /tmp/kept.ts $F; }
plant account 'if (redirectResponse !== undefined) noteUnlessARead' 'if (redirectResponse !== undefined && false) noteUnlessARead'
plant last-check 'if (pastTheRoute.size > 0) {' 'if (pastTheRoute.size > 1e9) {'
plant worker-block 'serviceWorkers: "block"' 'serviceWorkers: "allow"'
plant socket-under-api 'return asked.host === target.host && !underTheApi(asked);' 'return asked.host === target.host;'
plant says-refusals 'refused.add(`${request.method()} ${asked.origin}`);' 'void asked;'
plant answer-from-elsewhere 'context.on("response", (response) => { noteUnlessARead(response.url(), response.request().method()); });' ''
plant no-proxy 'chromium.launch({ proxy: { server: NOWHERE, bypass: `<-loopback>,${target.hostname}:${port}` } });' 'chromium.launch(); void port; void NOWHERE;'
plant loopback-open 'bypass: `<-loopback>,${target.hostname}:${port}`' 'bypass: `<loopback>,${target.hostname}:${port}`'
plant any-port 'bypass: `<-loopback>,${target.hostname}:${port}`' 'bypass: `<-loopback>,${target.hostname}`'
plant order-swapped 'bypass: `<-loopback>,${target.hostname}:${port}`' 'bypass: `${target.hostname}:${port},<-loopback>`'
plant server-left-out 'bypass: `<-loopback>,${target.hostname}:${port}`' 'bypass: "<-loopback>"'
