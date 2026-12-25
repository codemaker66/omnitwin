# plants.py <worktree>: puts one fault at a time into the small step's workflow and gate, and says which tests go red. Everything is put back.
import io,os,re,subprocess,sys,time
root=sys.argv[1]; os.chdir(root)
CI=".github/workflows/ci.yml"; REC=".github/gpu/reconcile-browser.mjs"
WF=".github/scripts/record-only-scope.test.mjs"; RT=".github/gpu/reconcile-browser.test.mjs"
SH=".github/scripts/e2e-shard-weights.mjs"; ST=".github/scripts/e2e-shard-weights.test.mjs"; TB=".github/scripts/e2e-shard-times.json"
NAMES="every job waits for the scope decision|the release gate|the inventory job decides|no step is skipped by a condition|final gate requires successful tooling|outside the GPU scope the GPU job"
SHARES="the browser shards are the number|the table of times|the shares follow the table|a case that is added|the reporter leaves the shares"
read=lambda p: io.open(p,encoding="utf8",newline="").read()
def write(p,s): io.open(p,"w",encoding="utf8",newline="").write(s)
def inv(s): a=s.index("\n  browser-inventory:"); return a,s.index("\n  browser-gate:")
def e2e(s): return s.index("\n  e2e:"),s.index("\n  built-site:")
def swap(old,new):
    def f(s): assert s.count(old)==1,(s.count(old),old); return s.replace(old,new)
    return f
def gate(s): return s.index("\n  browser-gate:"),len(s)
def within(part,old,new):
    def f(s):
        a,b=part(s); body=s[a:b]; assert body.count(old)==1,(body.count(old),old); return s[:a]+body.replace(old,new)+s[b:]
    return f
SHA="sha256sum browser-gate-evidence/{full-inventory,source,gpu-scope}.json"
P=[
 ("the gate does not wait for the inventory job",CI,within(gate,", browser-inventory]","]")),
 ("the gate is not told how the inventory job ended",CI,within(gate,"          INVENTORY_JOB_RESULT: ${{ needs.browser-inventory.result }}\n","")),
 ("the verdict passes over how it ended",REC,lambda s: s.replace(" && env.INVENTORY_JOB_RESULT === 'success'","",1)),
 ("the inventory lists one share of the cases",CI,within(inv,"playwright test --list --update-snapshots","playwright test --list --shard=1/8 --update-snapshots")),
 ("the inventory leaves cases out by a list",CI,within(inv,"playwright test --list --update-snapshots","playwright test --list --test-list-invert=../../.github/gpu/gpu-tests.txt --update-snapshots")),
 ("the inventory's checkout is a light one",CI,within(inv,"        uses: actions/checkout@v5\n","        uses: actions/checkout@v5\n        with:\n          sparse-checkout: packages/web\n")),
 ("the inventory job reads another job's results",CI,within(inv,"    needs: changes\n","    needs: [changes, e2e]\n")),
 ("it runs for a change of records alone",CI,within(inv,"needs.changes.outputs.record_only != 'true' && ","")),
 ("nothing collected is no failure",CI,within(inv,"          if-no-files-found: error\n","          if-no-files-found: ignore\n")),
 ("the gate takes the first attempt's inventory",CI,within(gate,"name: browser-inventory-${{ github.run_id }}-${{ github.run_attempt }}","name: browser-inventory-${{ github.run_id }}-1")),
 ("the gate does not compare the digest",CI,within(gate,'[ "$HERE" = "$COLLECTED" ] ||','[ -n "$HERE" ] ||')),
 ("an unspoken digest is let through",CI,within(gate,'[ "$HERE" = "$COLLECTED" ] ||','[ -z "$COLLECTED" ] || [ "$HERE" = "$COLLECTED" ] ||')),
 ("the digest leaves out the scope answer, on both sides",CI,lambda s: s.replace(SHA,"sha256sum browser-gate-evidence/{full-inventory,source}.json")),
 ("the digest does not say which file is which",CI,lambda s: s.replace(SHA+" |","cat browser-gate-evidence/{full-inventory,gpu-scope,source}.json | sort |")),
 ("the gate installs the change's packages again",CI,within(gate,"      - name: Download the independent inventory","      - name: Install\n        run: pnpm install --frozen-lockfile\n\n      - name: Download the independent inventory")),
 ("the graphics card's results are never fetched",CI,within(gate,"needs.browser-inventory.outputs.gpu_required == 'true'","needs.browser-inventory.outputs.gpu_required == 'yes'")),
 ("the scope is asked without fetching the base",CI,within(inv,'git fetch --no-tags --depth=1 origin "$BASE_SHA" && break','true && break')),
 ("without a base the change counts as out of scope",CI,within(inv,'|| BASE_SHA=""','|| BASE_SHA="$GITHUB_SHA"')),
 ("the shares are worked out with the cases that other jobs run",CI,within(e2e,"playwright test --list --test-list-invert=$RUNNER_TEMP/not-cpu-tests.txt --reporter","playwright test --list --reporter")),
 ("the job sets shares of its own",CI,within(e2e,"      E2E_CAPTURE_CACHE_DIR: /tmp/venviewer-e2e-captures-v1\n","      E2E_CAPTURE_CACHE_DIR: /tmp/venviewer-e2e-captures-v1\n      PWTEST_SHARD_WEIGHTS: \"118:30:44:86:61:96:10:23\"\n")),
 ("the shares are never worked out",CI,within(e2e,'\n          "pnpm --filter @omnitwin/web exec playwright test --list --test-list-invert=$RUNNER_TEMP/not-cpu-tests.txt --reporter=../../.github/scripts/e2e-shard-weights.mjs"',"")),
 ("a step stands between the shares and the run",CI,within(e2e,"      - name: Run E2E tests\n","      - name: Something else\n        run: 'true'\n\n      - name: Run E2E tests\n")),
 ("a case's own time is not looked at",SH,swap("times.get(caseName(one)) ?? times.get(one.file) ?? typical","times.get(one.file) ?? typical")),
 ("a new file counts as nothing",SH,swap("times.get(one.file) ?? typical","times.get(one.file) ?? 0")),
 ("a time that is no number is taken",SH,swap("if (!Number.isFinite(seconds) || seconds < 0) throw","if (seconds < 0) throw")),
 ("no case is named by itself",SH,swap(">= FAR)",">= FAR * 100)")),
 ("the order of the table follows the listing",SH,swap("Object.fromEntries(rows.sort(([a], [b]) => (a < b ? -1 : 1)).map(","Object.fromEntries(rows.map(")),
 ("a share that cannot be worked out is no failure",SH,swap(" return { status: 'failed' }; }"," }")),
 ("the shares are not left to the steps that follow",SH,swap("if (process.env.GITHUB_ENV) appendFileSync","if (process.env.GITHUB_OUTPUT_ENV) appendFileSync")),
 ("the names are not those of the table",SH,swap("titlePath().slice(3)","titlePath().slice(2)")),
]
only=[int(x) for x in sys.argv[2:]] or None
def run():
    r=subprocess.run(["node","--test","--test-concurrency=2","--test-reporter=tap","--test-name-pattern="+NAMES+"|"+SHARES,WF,RT,ST],capture_output=True,text=True,encoding="utf8",env={k:v for k,v in os.environ.items() if k!="MSYS_NO_PATHCONV"})
    red=[re.sub(r"^\s*not ok \d+ - ","",l)[:92] for l in r.stdout.splitlines() if re.match(r"^\s*not ok",l) and ".mjs" not in l]
    ok=len([l for l in r.stdout.splitlines() if re.match(r"^\s*ok \d+",l) and "# SKIP" not in l])
    return red,ok
keep={p:read(p) for p in (CI,REC,SH)}
t=time.time(); red,ok=run(); print(f"as it is: {ok} pass, red {red} ({time.time()-t:.0f} s)",flush=True)
caught=0; n=0
for i,(name,p,f) in enumerate(P,1):
    if only and i not in only: continue
    s=keep[p]; nl="\r\n" if "\r\n" in s else "\n"; m=f(s.replace("\r\n","\n")); assert m!=s.replace("\r\n","\n"),name
    n+=1
    try: write(p,m.replace("\n",nl)); red,_=run()
    finally: write(p,s)
    caught+=bool(red); print(f"{'caught' if red else 'MISSED'} {i}. {name}: {red}",flush=True)
print(f"{caught} of {n} caught; files as before: {all(read(p)==keep[p] for p in keep)}")
