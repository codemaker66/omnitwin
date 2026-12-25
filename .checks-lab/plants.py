# Puts each mistake in once, runs the test that should catch it, and puts the file back byte for byte. python3 plants.py <folder for the logs> [names]
import subprocess, sys, re
OUT=sys.argv[1]
CLIENT,LIMIT,AHEAD='src/api/client.ts','src/api/reading-limit.ts','src/api/answers-ahead.ts'
OWN='src/api/__tests__/reading-limit.test.ts'
P=[
 ('no-limit',CLIENT,'if (READ_METHODS.has(opts.method)) return read(opts, schema);','if (READ_METHODS.has(opts.method)) return exchange(opts, schema);',OWN),
 ('changes-are-cut-off-too',CLIENT,'if (READ_METHODS.has(opts.method)) return read(opts, schema);','if (opts.method !== "") return read(opts, schema);',OWN),
 ('slow-answer-cut-off',CLIENT,'      heard?.();\n      said +=','      said +=',OWN),
 ('time-from-the-start',LIMIT,'    clearTimeout(timer);\n    const due','    if (timer !== undefined) return;\n    const due',OWN),
 ('body-may-stand-still',CLIENT,'await untilStopped(pieces.read(), signal)','await pieces.read()',OWN),
 ('sign-in-may-stand-still',CLIENT,'await (heard === undefined ? getAuthToken() : untilStopped(getAuthToken(), opts.signal))','await getAuthToken()',OWN),
 ('asked-ahead-may-stand-still',CLIENT,'await takeAhead(opts.path, token, opts.signal)','await takeAhead(opts.path, token)',OWN),
 ('answer-asked-ahead-is-held-on-to',CLIENT,'    void pieces.cancel().catch(() => undefined);\n','',OWN),
 ('refusal-loses-its-status',CLIENT,'limit.ranOut() && !(error instanceof ApiError)','limit.ranOut()',OWN),
 ('browsers-words',CLIENT,'    if (limit.ranOut() && !(error instanceof ApiError)) throw new ApiError(0, NO_ANSWER, "NETWORK_ERROR", error);\n','',OWN),
 ('caller-stop-reads-as-no-answer',CLIENT,'if (limit.ranOut() && !(error','if (!(error',OWN),
 ('caller-is-not-heard',LIMIT,'  else caller?.addEventListener("abort", byCaller, { once: true });\n','',OWN),
 ('caller-reason-is-lost',LIMIT,'stop.abort(caller?.reason);','stop.abort();',OWN),
 ('stopped-beforehand-still-asks',LIMIT,'  if (caller?.aborted === true) byCaller();\n  else caller','  caller',OWN),
 ('timer-is-left',LIMIT,'      clearTimeout(timer);\n      caller','      caller',OWN),
 ('listener-is-left',LIMIT,'      caller?.removeEventListener("abort", byCaller);\n','',OWN),
 ('sleep-counts-as-silence',LIMIT,'      if (Date.now() - due > ASLEEP_MS) { heard(); return; }\n','',OWN),
 ('letters-split-in-two',CLIENT,'words.decode(value, { stream: true })','words.decode(value)',OWN),
 ('last-letters-lost',CLIENT,'JSON.parse(said + words.decode())','JSON.parse(said.slice(0, -1))',OWN),
 ('shorter-than-the-server',LIMIT,'READING_LIMIT_MS = 35_000','READING_LIMIT_MS = 25_000',OWN),
 ('a-stopped-read-goes-on',AHEAD,'    if (signal.aborted) stop();\n','','src/__tests__/api-client.test.ts src/api/__tests__/reading-limit.test.ts'),
]
want=set(sys.argv[2:]); P=[p for p in P if not want or p[0] in want]; missed=[]
try:
  for name,path,old,new,test in P:
    raw=open(path,'rb').read(); text=raw.decode('utf8'); crlf='\r\n' in text
    body=text.replace('\r\n','\n')
    if body.count(old)!=1: print(f'LAB plant {name}: the text to change is there {body.count(old)} times, not once'); missed.append(name); continue
    body=body.replace(old,new); out=(body.replace('\n','\r\n') if crlf else body).encode('utf8')
    try:
      open(path,'wb').write(out)
      r=subprocess.run(['pnpm','exec','vitest','run',*test.split(' ')],capture_output=True,text=True,encoding='utf8',errors='replace',stdin=subprocess.DEVNULL)
    finally:
      open(path,'wb').write(raw)
    log=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr); open(f'{OUT}/plant-{name}.log','w',encoding='utf8').write(log)
    red=sorted(set(re.findall(r'(?:FAIL|×)\s+(.*)',log)))[:3]
    # Caught only when a test says so: a run that could not start proves nothing.
    caught=r.returncode!=0 and len(red)>0
    if not caught: missed.append(name)
    print(f"LAB plant {name}: {'CAUGHT' if caught else 'NOT CAUGHT'} {' | '.join(x[:150] for x in red)}",flush=True)
finally:
  print(f"LAB plants: {len(P)-len(missed)} of {len(P)} caught{'; not: '+', '.join(missed) if missed else ''}")
sys.exit(1 if missed else 0)
