# Puts each old fault back once, runs the test that should catch it, and puts the file back byte for byte.
# python3 plants.py <folder for the logs> [names]
import subprocess, sys, os, re, time
OUT=sys.argv[1]
P=[
 ('route-names-no-code','src/router.tsx','    ...opens(FreshPage, AboutPicture),\n','','src/__tests__/front-door-routes.test.tsx'),
 ('staff-pages-not-ahead','src/router.tsx','  return <><StaffPagesAhead /><PersistentStaffShell /></>;','  return <PersistentStaffShell />;','src/components/auth/__tests__/GuardedPagePreload.test.tsx'),
 ('front-door-nothing-ahead','src/router.tsx','<><RoomsHomePage /><PublicPagesAhead code={FROM_THE_FRONT_DOOR} /></>','<RoomsHomePage />','src/components/auth/__tests__/GuardedPagePreload.test.tsx'),
 ('stranger-sent-to-clerk','src/router.tsx','if (pressed || hasBeenToSignIn()) await loadAhead','await loadAhead','src/components/auth/__tests__/GuardedPagePreload.test.tsx'),
 ('clerk-behind-for-strangers','src/router.tsx','      if (!hasBeenToSignIn()) return;\n','','src/components/auth/__tests__/GuardedPagePreload.test.tsx'),
 ('clerk-failure-takes-the-page','src/router.tsx','<Unseen><SignInAhead /></Unseen>','<SignInAhead />','src/components/auth/__tests__/GuardedPagePreload.test.tsx'),
 ('intent-not-installed','src/router.tsx','  useEffect(() => installRouteIntent(router.routes, (address) => { askStaffPageAhead?.(address); }), []);\n','','src/__tests__/front-door-routes.test.tsx'),
 ('press-asks-no-questions','src/router.tsx','(address) => { askStaffPageAhead?.(address); }','undefined','src/components/auth/__tests__/GuardedPagePreload.test.tsx'),
 ('press-tells-nobody','src/lib/route-ahead.ts',' onPress?.(url);',' return;','src/lib/__tests__/route-ahead.test.tsx'),
 ('someone-elses-answer','src/api/answers-ahead.ts',' && answered.askedWith === askingWith','','src/api/__tests__/answers-ahead.test.ts'),
 ('answer-older-than-a-change','src/api/client.ts','  } finally {\n    forgetAnswersAhead();\n  }\n','  } finally {\n    clearTimeout(undefined);\n  }\n','src/api/__tests__/answers-ahead.test.ts'),
 ('answer-kept-for-good','src/api/answers-ahead.ts','  lettingGo = setTimeout(forgetAnswersAhead, ANSWER_AHEAD_MS);\n','','src/api/__tests__/answers-ahead.test.ts'),
 ('asked-after-letting-go','src/api/answers-ahead.ts','    if (ahead !== forThisPress) return;\n','','src/api/__tests__/answers-ahead.test.ts'),
 ('diary-asked-another-range','src/lib/staff-questions-ahead.ts','boardRange(correctedNowMs(), "week")','boardRange(correctedNowMs(), "2w")','src/lib/__tests__/staff-questions-ahead.test.tsx'),
 ('desk-asked-another-page','src/lib/staff-questions-ahead.ts','limit=50&order=due','limit=25&order=due','src/lib/__tests__/staff-questions-ahead.test.tsx'),
 ('press-asks-nothing','src/lib/route-ahead.ts','    forget();\n    ask(address, true);\n','    forget();\n','src/lib/__tests__/route-ahead.test.tsx'),
 ('hover-ignores-data-saver','src/lib/route-ahead.ts','if (address === null || dataSaverOn()) return;','if (address === null) return;','src/lib/__tests__/route-ahead.test.tsx'),
 ('long-glide','src/lib/use-hash-target.ts','if (away !== 0) window.scrollBy','if (away > 1e9) window.scrollBy','src/lib/__tests__/use-hash-target.test.tsx'),
 ('link-keeps-long-glide','src/lib/use-hash-target.ts','  page.addEventListener("click", onClick);\n','','src/lib/__tests__/use-hash-target.test.tsx'),
 ('ready-page-waits','src/lib/lazy-with-preload.ts','lazy(() => (here === null ? loadOnce() : alreadyHere(here)))','lazy(loadOnce)','src/lib/__tests__/lazy-with-preload.test.tsx'),
 ('board-waits-for-its-hour','src/lib/staff-questions-ahead.ts','    if (hour !== read) askMore([dayBoardCalendar(venueId, read)]);\n','','src/lib/__tests__/staff-questions-ahead.test.tsx'),
 ('picture-after-the-page','src/router.tsx','...opens(FreshPage, AboutPicture)','...opens(FreshPage)','src/__tests__/front-door-routes.test.tsx'),
 ('another-picture-than-shown','src/pages/RoomsHomePage.tsx','return { ...roomPosterSources(HERO_ROOM), sizes: HERO_SIZES };','return { ...roomPosterSources(HERO_ROOM), sizes: "50vw" };','src/__tests__/front-door-routes.test.tsx'),
 ('fade-every-time','src/pages/RoomsHomePage.tsx','useState(() => frontDoorShown || cameFromAPage)','useState(false)','src/pages/__tests__/RoomsHomePage.test.tsx'),
 ('page-keeps-old-scroll','src/lib/new-page.tsx','    window.scrollTo({ top: 0, left: 0, behavior: "instant" });\n','','src/lib/__tests__/new-page.test.tsx'),
 ('late-page-says-nothing','src/components/shared/PageOpening.tsx','if (!waiting || !late) return null;','if (Date.now() > 0) return null;','src/components/shared/__tests__/PageOpening.test.tsx'),
 ('second-clerk-script','src/components/auth/clerk-scripts.ts','present.src === src || present.hasAttribute(marker)','present.hasAttribute(marker)','src/components/auth/__tests__/clerk-scripts.test.ts'),
 ('ahead-failure-reloads','src/route-error-boundary.tsx','    if (aheadLoads > 0 && isChunkLoadError(event.payload)) return;\n','','src/__tests__/route-error-boundary.test.tsx'),
 ('unstyled-page-after-failure','src/lib/lazy-with-preload.ts','      if (ahead && isStylesheetLoadError(error)) return;\n','','src/lib/__tests__/lazy-with-preload.test.tsx'),
 ('button-names-no-page','src/components/dashboard/DashboardLayout.tsx',' data-opens={addressOf("rota")}','','src/components/dashboard/__tests__/DashboardLayout.test.tsx'),
 ('about-loads-app-again','src/pages/fresh/FreshPage.tsx','<Link className="fr-primary-login" to="/login">Log in</Link>','<a className="fr-primary-login" href="/login">Log in</a>','src/pages/fresh/__tests__/fresh.test.tsx'),
 ('legal-loads-app-again','src/pages/LegalPage.tsx','<Link to="/">Home</Link>','<a href="/">Home</a>','src/pages/__tests__/LegalPage.test.tsx'),
]
want=set(sys.argv[2:])
try:
  for name,path,old,new,test in P:
    if want and name not in want: continue
    raw=open(path,'rb').read(); text=raw.decode('utf8'); crlf='\r\n' in text
    body=text.replace('\r\n','\n')
    if body.count(old)!=1: print(f'LAB plant {name}: the text to change is there {body.count(old)} times, not once'); continue
    body=body.replace(old,new); out=(body.replace('\n','\r\n') if crlf else body).encode('utf8')
    try:
      open(path,'wb').write(out)
      r=subprocess.run(['pnpm','exec','vitest','run',test],capture_output=True,text=True,encoding='utf8',errors='replace',stdin=subprocess.DEVNULL)
    finally:
      open(path,'wb').write(raw)
    log=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr); open(f'{OUT}/plant-{name}.log','w',encoding='utf8').write(log)
    red=sorted(set(re.findall(r'(?:FAIL|×)\s+(.*)',log)))[:3]
    print(f"LAB plant {name}: {'CAUGHT' if r.returncode else 'NOT CAUGHT'} {' | '.join(x[:150] for x in red)}",flush=True)
finally:
  pass
