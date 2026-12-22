#!/usr/bin/env bash
# House checks lab: one record of the client's history is left out of the server's answer; the journey must notice.
set -u
F=packages/api/src/services/client-file.ts; cp "$F" "$LAB_OUT/client-file.ts.kept"
node -e 'const fs=require("fs"),f=process.argv[1],t=fs.readFileSync(f,"utf8"),a="\n    entries,\n";if(t.split(a).length!==2)process.exit(3);fs.writeFileSync(f,t.replace(a,"\n    entries: entries.filter((entry) => entry.kind !== \"signature\"),\n"))' "$F" || { echo "not planted"; exit 3; }
echo "planted: a signature is left out of the answer"
NAME=left-out ONLY=job-10 bash .checks-lab/platform-database.sh --unmigrated bash .checks-lab/journeys.sh; RAN=$?
cp "$LAB_OUT/client-file.ts.kept" "$F"
grep -a -q "Error: signature" "$LAB_OUT/one-record-left-out-is-noticed.log" "$LAB_OUT"/journeys-report-left-out/playwright.json 2> /dev/null && echo "the journey named the missing signature"
[ "$RAN" != 0 ] && [ "$RAN" -lt 5 ]
