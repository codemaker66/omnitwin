# Puts each old fault back once, runs the test that should catch it, and puts the file back byte for byte.
# python3 plants.py <folder for the logs> [names]
import subprocess, sys, os, re, time
OUT=sys.argv[1]
P=[
 ('as-much-as-there-is-at-a-time', 'src/lib/home-route-preload-plugin.ts', 'portion = atOnce ? Infinity : ${String(PORTION_KB)};', 'portion = Infinity;', 'src/lib/__tests__/home-route-preload-plugin.test.ts'),
 ('as-many-files-as-there-are-at-a-time', 'src/lib/home-route-preload-plugin.ts', 'atOnce ? Infinity : ${String(PORTION_FILES)};', 'Infinity;', 'src/lib/__tests__/home-route-preload-plugin.test.ts'),
 ('a-heavy-file-never-comes', 'src/lib/home-route-preload-plugin.ts', '(!coming.length || (coming.length < most && onTheWay + kb[left[0]] <= portion))', 'coming.length < most && onTheWay + kb[left[0]] <= portion', 'src/lib/__tests__/home-route-preload-plugin.test.ts'),
 ('the-heavy-ones-first', 'src/lib/home-route-preload-plugin.ts', '.sort(function (a, b) { return kb[a] - kb[b]; })', '', 'src/lib/__tests__/home-route-preload-plugin.test.ts'),
 ('a-failed-file-holds-the-next', 'src/lib/home-route-preload-plugin.ts', 'link.onload = link.onerror = over;', 'link.onload = over;', 'src/lib/__tests__/home-route-preload-plugin.test.ts'),
 ('called-off-and-yet-it-comes', 'src/lib/home-route-preload-plugin.ts', 'one.stop = function () { link.remove(); };', 'one.stop = function () {};', 'src/lib/__tests__/home-route-preload-plugin.test.ts'),
 ('called-off-and-yet-it-comes-in-safari', 'src/lib/home-route-preload-plugin.ts', 'one.stop = function () { line.abort(); };', 'one.stop = function () {};', 'src/lib/__tests__/home-route-preload-plugin.test.ts'),
 ('called-off-for-good', 'src/lib/home-route-preload-plugin.ts', '    "    left = stopped.map(function (one) { return one.which; }).concat(left);",\n', '', 'src/lib/__tests__/home-route-preload-plugin.test.ts'),
 ('says-nothing-was-left', 'src/lib/home-route-preload-plugin.ts', '    return left.length > 0;', '    return false;', 'src/lib/__tests__/home-route-preload-plugin.test.ts'),
 ('every-file-weighs-the-same', 'src/lib/home-route-preload-plugin.ts', '  return Math.max(1, Math.round(', '  return Math.min(1, Math.round(', 'src/lib/__tests__/home-route-preload-plugin.test.ts'),
 ('idle-fetch-takes-the-whole-line', 'src/lib/planner-intent.ts', 'const bringPlannerAlong = (): void => { prefetchPlanner(false); };', 'const bringPlannerAlong = (): void => { prefetchPlanner(true); };', 'src/lib/__tests__/planner-intent.test.tsx'),
 ('who-reaches-for-it-waits-for-portions', 'src/lib/planner-intent.ts', 'if (!connectionIsSlow()) prefetchPlanner(true);', 'if (!connectionIsSlow()) prefetchPlanner(false);', 'src/lib/__tests__/planner-intent.test.tsx'),
 ('a-press-with-the-mouse-waits-for-portions', 'src/lib/planner-intent.ts', 'if (event.pointerType !== "touch") prefetchPlanner(true);', 'if (event.pointerType !== "touch") prefetchPlanner(false);', 'src/lib/__tests__/planner-intent.test.tsx'),
 ('a-taps-focus-asks-for-a-hundred-files', 'src/lib/planner-intent.ts', 'if (focusedByKeyboard(event.currentTarget)) reach();', 'reach();', 'src/lib/__tests__/planner-intent.test.tsx'),
 ('a-press-gets-no-room', 'src/lib/planner-intent.ts', '  hearDepartures(stepAside);\n', '', 'src/lib/__tests__/planner-intent.test.tsx'),
 ('goes-on-at-the-press', 'src/lib/planner-intent.ts', '  waiting = oncePageHasFinished(bringPlannerAlong);', '  bringPlannerAlong();', 'src/lib/__tests__/planner-intent.test.tsx'),
 ('an-old-wait-still-runs', 'src/lib/planner-intent.ts', '  waiting?.();\n  waiting = null;\n', '  waiting = null;\n', 'src/lib/__tests__/planner-intent.test.tsx'),
 ('a-second-press-does-not-wait-anew', 'src/lib/planner-intent.ts', '  waiting?.();\n  waiting = oncePageHasFinished', '  waiting ??= oncePageHasFinished', 'src/lib/__tests__/planner-intent.test.tsx'),
 ('a-plan-link-stops-its-own-files', 'src/lib/planner-intent.ts', 'isPlannerArrivalPath(next.pathname) || ', '', 'src/lib/__tests__/planner-intent.test.tsx'),
 ('asks-again-although-all-had-come', 'src/lib/planner-intent.ts', 'window.__vvPlannerPrefetchStop?.() !== true', '(window.__vvPlannerPrefetchStop?.(), false)', 'src/lib/__tests__/planner-intent.test.tsx'),
 ('a-landing-counts-as-a-departure', 'src/lib/route-ahead.ts', '    asked = address;\n    tell(listeners, address);\n', '    asked = address;\n    tell(listeners, address);\n    tell(departureListeners, address);\n', 'src/lib/__tests__/route-ahead.test.tsx'),
 ('nobody-hears-of-a-departure', 'src/lib/route-ahead.ts', '    tell(departureListeners, address);\n', '', 'src/lib/__tests__/route-ahead.test.tsx'),
 ('the-picture-waits-until-the-finger-is-up', 'src/lib/picture-ahead.ts', 'page.brought() ?? await loadAhead(page.bring)', 'await loadAhead(page.bring)', 'src/lib/__tests__/picture-ahead.test.ts'),
 ('the-code-forgets-that-it-is-here', 'src/lib/lazy-with-preload.ts', 'brought: (): M | null => here,', 'brought: (): M | null => null,', 'src/lib/__tests__/picture-ahead.test.ts'),
 ('the-sheet-is-not-asked-for-at-the-press', 'src/lib/staff-questions-ahead.ts', '  if (layout !== undefined) askSetupSheet(', '  if (layout === "") askSetupSheet(', 'src/lib/__tests__/staff-questions-ahead.test.tsx'),
 ('shared-checks-asked-beside-waiting-ticks', 'src/lib/staff-questions-ahead.ts', 'if (waiting.every((tick) => tick.configId !== configId)) askMore(', 'if (waiting.length >= 0) askMore(', 'src/lib/__tests__/staff-questions-ahead.test.tsx'),
 ('the-sheet-is-asked-for-twice', 'src/pages/HallkeeperPage.tsx', 'const sheetAsked = aheadOr(sheetPath, token, limit.signal, () => fetch(`${API_URL}${sheetPath}`, { headers, signal: limit.signal }));', 'const sheetAsked = fetch(`${API_URL}${sheetPath}`, { headers, signal: limit.signal });', 'src/lib/__tests__/staff-questions-ahead.test.tsx'),
 ('the-checks-are-asked-for-twice', 'src/pages/HallkeeperPage.tsx', 'readProgress(configId, eventId, headers, { token })', 'readProgress(configId, eventId, headers)', 'src/lib/__tests__/staff-questions-ahead.test.tsx'),
 ('next-page-looks-finished-too-soon', 'src/lib/route-ahead.ts', '    aheadSince = Infinity;\n    standStill', '    standStill', 'src/lib/__tests__/planner-intent.test.tsx'),
 ('press-tells-nobody', 'src/lib/route-ahead.ts', '    for (const listener of those) listener(url);\n', '', 'src/lib/__tests__/route-ahead.test.tsx'),
 ('intent-not-installed', 'src/router.tsx', '  useEffect(() => installRouteIntent(router.routes), []);\n', '', 'src/components/auth/__tests__/GuardedPagePreload.test.tsx'),
 ('press-asks-no-questions', 'src/router.tsx', '    if (questions !== null) hearPresses(questions.askStaffPageAhead);\n', '    void questions;\n', 'src/components/auth/__tests__/GuardedPagePreload.test.tsx'),
 ('first-guess-kept-to-itself', 'src/lib/staff-questions-ahead.ts', '  noteBoundaryHour(venueId, hour);\n', '', 'src/lib/__tests__/staff-questions-ahead.test.tsx'),
 ('checks-after-the-sheet', 'src/pages/HallkeeperPage.tsx', '        const checksAsked = (async () => {\n', '        const checksAsked = (async () => {\n          await sheetAsked;\n', 'src/pages/__tests__/HallkeeperPage.test.tsx'),
 ('failed-checks-shout', 'src/pages/HallkeeperPage.tsx', '        checksAsked.catch(() => undefined);\n', '', 'src/pages/__tests__/HallkeeperPage.test.tsx'),
 ('the-sheet-is-waited-for-for-good', 'src/pages/HallkeeperPage.tsx', 'fetch(`${API_URL}${sheetPath}`, { headers, signal: limit.signal })', 'fetch(`${API_URL}${sheetPath}`, { headers })', 'src/pages/__tests__/HallkeeperPage.test.tsx'),
 ('the-checks-are-waited-for-for-good', 'src/pages/HallkeeperPage.tsx', 'fetch(progressUrl(configId, eventId), { headers, signal: limit.signal })', 'fetch(progressUrl(configId, eventId), { headers })', 'src/pages/__tests__/HallkeeperPage.test.tsx'),
 ('the-sign-in-is-waited-for-for-good', 'src/pages/HallkeeperPage.tsx', 'await untilStopped(getAuthToken(), limit.signal)', 'await getAuthToken()', 'src/pages/__tests__/HallkeeperPage.test.tsx'),
 ('a-slow-sheet-is-cut-off', 'src/pages/HallkeeperPage.tsx', 'await readJson(sheetRes, limit.signal, limit.heard)', 'await readJson(sheetRes, limit.signal, () => undefined)', 'src/pages/__tests__/HallkeeperPage.test.tsx'),
 ('the-browsers-own-words', 'src/pages/HallkeeperPage.tsx', 'setError(err instanceof z.ZodError ? NOT_A_SHEET : NOT_REACHED);', 'setError(err instanceof Error ? err.message : NOT_REACHED);', 'src/pages/__tests__/HallkeeperPage.test.tsx'),
 ('an-answer-that-is-no-sheet-blames-the-line', 'src/pages/HallkeeperPage.tsx', 'err instanceof z.ZodError ? NOT_A_SHEET : NOT_REACHED', 'NOT_REACHED', 'src/pages/__tests__/HallkeeperPage.test.tsx'),
 ('the-link-is-blamed', 'src/pages/HallkeeperPage.tsx', '  [NOT_REACHED]: "Your link may be fine. Try again in a moment.",\n', '', 'src/pages/__tests__/HallkeeperPage.test.tsx'),
 ('the-link-is-blamed-for-the-servers-trouble', 'src/pages/HallkeeperPage.tsx', 'status === 429 || status >= 500 ? NOT_REACHED : NOT_OPENED', 'NOT_OPENED', 'src/pages/__tests__/HallkeeperPage.test.tsx'),
 ('an-ended-session-is-not-named', 'src/pages/HallkeeperPage.tsx', '  if (status === 401) return SIGN_IN_UNCHECKED;\n', '', 'src/pages/__tests__/HallkeeperPage.test.tsx'),
 ('another-layouts-sheet-is-shown', 'src/pages/HallkeeperPage.tsx', '        if (sheetJson.data.config.id !== configId) { setError(OTHER_LAYOUT); return; }\n', '', 'src/pages/__tests__/HallkeeperPage.test.tsx'),
 ('the-reviews-band-stands-beside-the-mark', 'src/components/hallkeeper/HallkeeperWorkspace.tsx', 'data.approval === null && !outOfForce &&', 'data.approval === null &&', 'src/pages/__tests__/HallkeeperPage.release.test.tsx'),
 ('the-page-does-not-say-that-the-mark-stands', 'src/pages/HallkeeperPage.tsx', ' outOfForce={standing !== null}', '', 'src/pages/__tests__/HallkeeperPage.release.test.tsx'),
 ('the-print-keeps-its-box-beside-the-mark', 'src/pages/HallkeeperPage.tsx', '{standing === null && <HallkeeperStatusBanner', '{<HallkeeperStatusBanner', 'src/pages/__tests__/HallkeeperPage.release.test.tsx'),
 ('the-print-has-no-box-at-all', 'src/pages/HallkeeperPage.tsx', '{standing === null && <HallkeeperStatusBanner', '{standing !== null && <HallkeeperStatusBanner', 'src/pages/__tests__/HallkeeperPage.release.test.tsx'),
 ('no-way-to-the-sign-in', 'src/pages/HallkeeperPage.tsx', '{error === SIGN_IN_UNCHECKED && <Link', '{error === null && <Link', 'src/pages/__tests__/HallkeeperPage.test.tsx'),
 ('the-way-back-forgets-the-event', 'src/pages/HallkeeperPage.tsx', 'location.pathname + location.search)', 'location.pathname)', 'src/pages/__tests__/HallkeeperPage.test.tsx'),
 ('the-print-says-approved-beside-the-mark', 'src/pages/HallkeeperPage.tsx', '{approval !== null && standing === null && <ApprovalStampBanner', '{approval !== null && <ApprovalStampBanner', 'src/pages/__tests__/HallkeeperPage.release.test.tsx'),
 ('the-screen-says-approved-beside-the-mark', 'src/components/hallkeeper/HallkeeperWorkspace.tsx', '{data.approval !== null && !outOfForce && <ApprovalStamp', '{data.approval !== null && <ApprovalStamp', 'src/pages/__tests__/HallkeeperPage.release.test.tsx'),
 ('go-on-while-the-page-is-still-coming', 'src/lib/planner-intent.ts', '    if (nextPageOnItsWay()) {\n      waitAnew();\n      return;\n    }\n', '', 'src/lib/__tests__/planner-intent.test.tsx'),
 ('the-latest-moment-counts-from-the-press', 'src/lib/planner-intent.ts', 'if (!nextPageOnItsWay() && pageStillLoading()) waitForQuiet();', 'if (pageStillLoading()) waitForQuiet();', 'src/lib/__tests__/planner-intent.test.tsx'),
 ('nobody-knows-which-page-is-shown', 'src/lib/new-page.tsx', '    shown = location.pathname;\n', '', 'src/lib/__tests__/planner-intent.test.tsx'),
 ('ornaments-never-stand-still', 'src/lib/route-ahead.ts', '    standStill(page.documentElement);\n', '', 'src/lib/__tests__/route-ahead.test.tsx'),
 ('ornaments-stand-still-for-good', 'src/lib/route-ahead.ts', '() => { delete root.dataset["pressed"]; }', '() => undefined', 'src/lib/__tests__/route-ahead.test.tsx'),
 ('a-second-press-is-not-waited-for', 'src/lib/route-ahead.ts', '  window.clearTimeout(goesOn);\n', '', 'src/lib/__tests__/route-ahead.test.tsx'),
 ('the-word-breathes-on', 'src/pages/fresh/fresh.css', '[data-pressed] .fr-kinetic {', '[data-pressed] .fr-nothing {', 'src/pages/fresh/__tests__/fresh.test.tsx'),
 ('the-board-asks-for-another-day', 'src/lib/staff-questions-ahead.ts', '  noteBoundaryHour(venueId, hour);\n', '  noteBoundaryHour(venueId, 0);\n', 'src/lib/__tests__/staff-questions-ahead.test.tsx'),
]
# "1/2" and "2/2" share the list between two machines: every second one, so that each has its part of the slow ones.
share=re.fullmatch(r'(\d+)/(\d+)',sys.argv[2]) if len(sys.argv)>2 else None
if share: P=P[int(share[1])-1::int(share[2])]
want=set() if share else set(sys.argv[2:]); missed=[]
# A planted mistake is caught only by a test that is green without it.
files=sorted({t for n,p,o,w,t in P if not want or n in want})
r=subprocess.run(['pnpm','exec','vitest','run',*files],capture_output=True,text=True,encoding='utf8',errors='replace',stdin=subprocess.DEVNULL)
if r.returncode!=0:
  log=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
  sys.exit('LAB plants: red before anything is planted: '+' | '.join(sorted(set(re.findall(r'FAIL\s+(.*)',log)))[:8]))
print(f'LAB plants: {len(files)} test files green before anything is planted',flush=True)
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
