# plant-flow.py <root>: one fault at a time in the workflow of a landing that is not tested again. Everything is put back.
import io,os,re,subprocess,sys,time
os.chdir(sys.argv[1]); CI=".github/workflows/ci.yml"
WF=".github/scripts/record-only-scope.test.mjs"; TB=".github/scripts/tested-before.test.mjs"
NAMES="every job waits for the scope decision|the scope job gives each of its answers|the Test job passes only when|no step is skipped by a condition|the workflow asks with the event|the workflow keeps the names|the release gate judges by"
read=lambda: io.open(CI,encoding="utf8",newline="").read()
def write(s): io.open(CI,"w",encoding="utf8",newline="").write(s)
def job(name,after):
    return lambda s: (s.index("\n  "+name+":\n"), s.index("\n  "+after+":\n") if after else len(s))
def within(part,old,new,times=1):
    def f(s):
        a,b=part(s); body=s[a:b]; assert body.count(old)==times,(body.count(old),old); return s[:a]+body.replace(old,new)+s[b:]
    return f
NOT=" && needs.changes.outputs.tested_before != 'true'"
scope=job("changes","audit"); lint=job("lint","typecheck"); inv=job("browser-inventory","browser-gate"); gate=job("browser-gate",None); audit=job("audit","lint")
test=lambda s: (s.index("\n  test:\n"), s.index("\n  e2e:\n"))
P=[
 ("lint runs again all the same",within(lint,NOT,"")),
 ("the browser inventory runs again all the same",within(inv,NOT,"")),
 ("the audit is left out too",within(audit,"needs.changes.outputs.record_only != 'true'","needs.changes.outputs.record_only != 'true'"+NOT)),
 ("the release gate stays silent although the scope job failed",within(gate,"needs.changes.result == 'success' && ","")),
 ("Test takes two answers at once for this one",within(test,"false/false/false/true) DECISION=tested","*/*/*/true) DECISION=tested")),
 ("Test does not look at the answer",within(test,"              false/false/false/true) DECISION=tested ;;\n","")),
 ("Test asks nothing of the shared jobs on this path",within(test,"records | tested) API_SIDE=skipped; WEB_SIDE=skipped; SHARED=skipped ;;","records) API_SIDE=skipped; WEB_SIDE=skipped; SHARED=skipped ;;\n            tested) API_SIDE=$API_RESULT; WEB_SIDE=$WEB_RESULT; SHARED=$TOOLING_RESULT ;;")),
 ("the question is asked on a push to any branch",within(scope,"        id: before\n        if: github.event_name == 'push' && github.ref_name == github.event.repository.default_branch\n","        id: before\n        if: github.event_name == 'push'\n")),
 ("a script that does not start is a yes",within(scope,'|| echo "tested_before=false"','|| echo "tested_before=true"')),
 ("the branch's own tree is named, not the joined one",within(scope,"git rev-parse 'HEAD^{tree}'","git rev-parse 'HEAD^2^{tree}'")),
 ("the tree is named in other words",within(scope,"- name: This run tests the tree ${{","- name: The tree of this run is ${{")),
 ("the question may not read the runs",within(scope,"      actions: read\n","")),
]
env={k:v for k,v in os.environ.items() if k not in ("MSYS_NO_PATHCONV","GH_TOKEN")}
def run():
    r=subprocess.run(["node","--test","--test-concurrency=2","--test-reporter=tap","--test-name-pattern="+NAMES,WF,TB],capture_output=True,text=True,encoding="utf8",env=env)
    red=[re.sub(r"^\s*not ok \d+ - ","",l)[:92] for l in r.stdout.splitlines() if re.match(r"^\s*not ok",l) and ".mjs" not in l]
    ok=len([l for l in r.stdout.splitlines() if re.match(r"^\s*ok \d+",l) and "# SKIP" not in l])
    return red,ok
keep=read(); t=time.time(); red,ok=run(); print(f"as it is: {ok} pass, red {red} ({time.time()-t:.0f} s)",flush=True); base=len(red); caught=0
for i,(name,f) in enumerate(P,1):
    nl="\r\n" if "\r\n" in keep else "\n"; m=f(keep.replace("\r\n","\n")); assert m!=keep.replace("\r\n","\n"),name
    try: write(m.replace("\n",nl)); red,_=run()
    finally: write(keep)
    caught+=bool(red); print(f"{'caught' if red else 'MISSED'} {i}. {name}: {red}",flush=True)
print(f"{caught} of {len(P)} caught; as before: {read()==keep}"); sys.exit(0 if base==0 and caught==len(P) else 1)
