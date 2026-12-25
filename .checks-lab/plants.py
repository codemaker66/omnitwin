# Puts each old fault back once, runs the test that should catch it, and puts the file back byte for byte.
# python3 plants.py <folder for the logs> [names]
import subprocess, sys, os, re, time
OUT=sys.argv[1]
P=[
 ('a-failed-question-is-silent', 'src/components/hallkeeper/useSheetReviewStatus.ts', '      }, cannotTell);', '      }, () => undefined);', 'src/components/hallkeeper/__tests__/useSheetReviewStatus.test.tsx'),
 ('asks-only-once', 'src/components/hallkeeper/useSheetReviewStatus.ts', 'window.setInterval(askInView, SHEET_REVIEW_RETRY_MS)', 'window.setInterval(() => undefined, SHEET_REVIEW_RETRY_MS)', 'src/components/hallkeeper/__tests__/useSheetReviewStatus.test.tsx'),
 ('silent-while-it-takes-long', 'src/components/hallkeeper/useSheetReviewStatus.ts', 'window.setTimeout(cannotTell, SHEET_REVIEW_WAIT_MS)', 'window.setTimeout(() => undefined, SHEET_REVIEW_WAIT_MS)', 'src/components/hallkeeper/__tests__/useSheetReviewStatus.test.tsx'),
 ('does-not-hear-the-connection-return', 'src/components/hallkeeper/useSheetReviewStatus.ts', '    window.addEventListener("online", askInView);\n', '', 'src/components/hallkeeper/__tests__/useSheetReviewStatus.test.tsx'),
 ('does-not-ask-when-shown-again', 'src/components/hallkeeper/useSheetReviewStatus.ts', '    document.addEventListener("visibilitychange", askInView);\n', '', 'src/components/hallkeeper/__tests__/useSheetReviewStatus.test.tsx'),
 ('asks-out-of-view', 'src/components/hallkeeper/useSheetReviewStatus.ts', '      if (document.visibilityState !== "hidden") ask();', '      ask();', 'src/components/hallkeeper/__tests__/useSheetReviewStatus.test.tsx'),
 ('goes-on-asking-once-told', 'src/components/hallkeeper/useSheetReviewStatus.ts', '        stop();\n        setKnown({ configId, review: currentStatus });', '        setKnown({ configId, review: currentStatus });', 'src/components/hallkeeper/__tests__/useSheetReviewStatus.test.tsx'),
 ('takes-the-answer-about-the-layout-before', 'src/components/hallkeeper/useSheetReviewStatus.ts', '        if (over) return;\n', '', 'src/components/hallkeeper/__tests__/useSheetReviewStatus.test.tsx'),
 ('keeps-what-it-knew-of-another-layout', 'src/components/hallkeeper/useSheetReviewStatus.ts', 'return known?.configId === configId ? known.review : null;', 'return known?.review ?? null;', 'src/components/hallkeeper/__tests__/useSheetReviewStatus.test.tsx'),
 ('asks-after-the-sheet-is-closed', 'src/components/hallkeeper/useSheetReviewStatus.ts', '    return stop;', '    return () => { over = true; };', 'src/components/hallkeeper/__tests__/useSheetReviewStatus.test.tsx'),
 ('the-band-is-silent-when-it-cannot-tell', 'src/components/hallkeeper/ApprovalBand.tsx', '  if (status === null) return null;', '  if (status === null || status === "unknown") return null;', 'src/components/hallkeeper/__tests__/ApprovalBand.test.tsx'),
 ('the-band-lets-the-old-sheet-pass', 'src/components/hallkeeper/ApprovalBand.tsx', '  if (status === null) return null;', '  if (status === null || status === "approved") return null;', 'src/components/hallkeeper/__tests__/ApprovalBand.test.tsx'),
 ('a-late-rejection-is-not-read-out', 'src/components/hallkeeper/ApprovalBand.tsx', '<div key={role} className', '<div className', 'src/components/hallkeeper/__tests__/ApprovalBand.test.tsx'),
 ('the-paper-is-silent-when-it-cannot-tell', 'src/components/hallkeeper/HallkeeperStatusBanner.tsx', '  if (review === null || review === "unknown") meta = NOT_KNOWN;', '  if (review === null || review === "unknown") return null;', 'src/components/hallkeeper/__tests__/HallkeeperStatusBanner.test.tsx'),
 ('the-paper-doubts-an-approved-sheet', 'src/components/hallkeeper/HallkeeperStatusBanner.tsx', '  if (approved && review !== "approved") return null;\n', '', 'src/components/hallkeeper/__tests__/HallkeeperStatusBanner.test.tsx'),
 ('the-paper-calls-the-old-sheet-approved', 'src/components/hallkeeper/HallkeeperStatusBanner.tsx', '  else if (review === "approved" && !approved) meta = FROM_BEFORE_THE_APPROVAL;\n', '', 'src/components/hallkeeper/__tests__/HallkeeperStatusBanner.test.tsx'),
]
# "1/2" and "2/2" share the list between two machines: every second one, so that each has its part of the slow ones.
share=re.fullmatch(r'(\d+)/(\d+)',sys.argv[2]) if len(sys.argv)>2 else None
if share: P=P[int(share[1])-1::int(share[2])]
want=set() if share else set(sys.argv[2:]); missed=[]
try:
  for name,path,old,new,test in P:
    if want and name not in want: continue
    raw=open(path,'rb').read(); text=raw.decode('utf8'); crlf='\r\n' in text
    body=text.replace('\r\n','\n')
    if body.count(old)!=1: print(f'LAB plant {name}: the text to change is there {body.count(old)} times, not once'); missed.append(name); continue
    body=body.replace(old,new); out=(body.replace('\n','\r\n') if crlf else body).encode('utf8')
    try:
      open(path,'wb').write(out)
      r=subprocess.run(['pnpm','exec','vitest','run',test],capture_output=True,text=True,encoding='utf8',errors='replace',stdin=subprocess.DEVNULL)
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
