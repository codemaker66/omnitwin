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
 ('intent-not-installed','src/router.tsx','  useEffect(() => installRouteIntent(router.routes, (address) => { askStaffPageAhead?.(address); }), []);\n','','src/components/auth/__tests__/GuardedPagePreload.test.tsx'),
 ('press-asks-no-questions','src/router.tsx','(address) => { askStaffPageAhead?.(address); }','undefined','src/components/auth/__tests__/GuardedPagePreload.test.tsx'),
 ('press-tells-nobody','src/lib/route-ahead.ts',' onPress?.(url);',' return;','src/lib/__tests__/route-ahead.test.tsx'),
 ('someone-elses-answer','src/api/answers-ahead.ts',' && answered.askedWith === askingWith','','src/api/__tests__/answers-ahead.test.ts'),
 ('answer-older-than-a-change','src/api/client.ts','  } finally {\n    forgetAnswersAhead();\n  }\n','  } finally {\n    clearTimeout(undefined);\n  }\n','src/api/__tests__/answers-ahead.test.ts'),
 ('answer-kept-for-good','src/api/answers-ahead.ts','  lettingGo = setTimeout(forgetAnswersAhead, ANSWER_AHEAD_MS);\n','','src/api/__tests__/answers-ahead.test.ts'),
 ('hello-keeps-old-answer','src/pages/diary/hooks/useDiaryLive.ts','if (message.type === "hello" || message.type === "diary.event") forgetAnswersAhead();','','src/pages/diary/hooks/__tests__/useDiaryLive.test.tsx'),
 ('line-change-keeps-answer','src/pages/diary/lib/diary-command-channel.ts','channel(command).finally(forgetAnswersAhead)','channel(command)','src/pages/diary/lib/__tests__/diary-command-channel.test.ts'),
 ('answer-gone-old','src/api/answers-ahead.ts',' && isNew(answered)','','src/api/__tests__/answers-ahead.test.ts'),
 ('asked-after-letting-go','src/api/answers-ahead.ts','    if (ahead !== forThisPress) return;\n','','src/api/__tests__/answers-ahead.test.ts'),
 ('diary-asked-another-range','src/lib/staff-questions-ahead.ts','boardRange(correctedNowMs(), "week")','boardRange(correctedNowMs(), "2w")','src/lib/__tests__/staff-questions-ahead.test.tsx'),
 ('desk-asked-another-page','src/lib/staff-questions-ahead.ts','limit=50&order=due','limit=25&order=due','src/lib/__tests__/staff-questions-ahead.test.tsx'),
 ('press-asks-nothing','src/lib/route-ahead.ts','    ask(address, !mayScroll);\n','','src/lib/__tests__/route-ahead.test.tsx'),
 ('click-asks-nothing','src/lib/route-ahead.ts','    ask(address, true);\n','','src/lib/__tests__/route-ahead.test.tsx'),
 ('finger-scroll-asks-each-time','src/lib/route-ahead.ts','    if (mayScroll && performance.now() < scrollingUntil) return;\n','','src/lib/__tests__/route-ahead.test.tsx'),
 ('scroll-is-not-noticed','src/lib/route-ahead.ts','  page.addEventListener("pointercancel", onPointerCancel, { passive: true });\n','','src/lib/__tests__/route-ahead.test.tsx'),
 ('finger-landing-tells-clerk','src/lib/route-ahead.ts','ask(address, !mayScroll);','ask(address, true);','src/lib/__tests__/route-ahead.test.tsx'),
 ('hover-ignores-data-saver','src/lib/route-ahead.ts','if (address === null || nothingAhead()) return;','if (address === null) return;','src/lib/__tests__/route-ahead.test.tsx'),
 ('press-ignores-data-saver','src/lib/route-ahead.ts','if (!opensHere(event) || nothingAhead()) return;','if (!opensHere(event)) return;','src/lib/__tests__/route-ahead.test.tsx'),
 ('slow-line-counts-as-fast','src/lib/connection.ts','found.effectiveType !== "4g"','found.effectiveType === "none"','src/lib/__tests__/route-ahead.test.tsx'),
 ('keyboard-press-asks-nothing','src/lib/route-ahead.ts','  page.addEventListener("click", onClick, { capture: true, passive: true });\n','','src/lib/__tests__/route-ahead.test.tsx'),
 ('press-and-click-ask-twice','src/lib/route-ahead.ts','if (address !== already) tellOfPress(address);','tellOfPress(address);','src/lib/__tests__/route-ahead.test.tsx'),
 ('board-opens-on-midnight','src/pages/hallkeeper/lib/board-day.ts','notedBoundaryHour(venueId) ?? 0','0','src/lib/__tests__/staff-questions-ahead.test.tsx'),
 ('answers-outlive-the-person','src/lib/staff-questions-ahead.ts','  forgetAnswersAhead();\n  forgetBoundaryHours();\n','','src/lib/__tests__/staff-questions-ahead.test.tsx'),
 ('long-glide','src/lib/use-hash-target.ts','if (away !== 0) window.scrollBy','if (away > 1e9) window.scrollBy','src/lib/__tests__/use-hash-target.test.tsx'),
 ('link-keeps-long-glide','src/lib/use-hash-target.ts','  page.addEventListener("click", onClick);\n','','src/lib/__tests__/use-hash-target.test.tsx'),
 ('ready-page-waits','src/lib/lazy-with-preload.ts','(here === null ? request() : alreadyHere(here))','request()','src/lib/__tests__/lazy-with-preload.test.tsx'),
 ('board-waits-for-its-hour','src/lib/staff-questions-ahead.ts','    if (hour !== read) askMore([dayBoardCalendar(venueId, read)]);\n','','src/lib/__tests__/staff-questions-ahead.test.tsx'),
 ('picture-after-the-page','src/router.tsx','...opens(FreshPage, AboutPicture)','...opens(FreshPage)','src/__tests__/front-door-routes.test.tsx'),
 ('another-picture-than-shown','src/pages/RoomsHomePage.tsx','return { ...roomPosterSources(HERO_ROOM), sizes: HERO_SIZES };','return { ...roomPosterSources(HERO_ROOM), sizes: "50vw" };','src/__tests__/front-door-routes.test.tsx'),
 ('fade-every-time','src/pages/RoomsHomePage.tsx','useState(() => frontDoorShown || cameFromAPage)','useState(false)','src/pages/__tests__/RoomsHomePage.test.tsx'),
 ('page-keeps-old-scroll','src/lib/new-page.tsx','window.scrollTo({ top: 0, left: 0, behavior: "instant" });','void 0;','src/lib/__tests__/new-page.test.tsx'),
 ('back-loses-the-place','src/lib/new-page.tsx','if (place !== undefined) stopReturn.current = returnTo(place, () => { stopReturn.current = null; });','if (place !== undefined) stopReturn.current = null;','src/lib/__tests__/new-page.test.tsx'),
 ('place-not-written-down','src/lib/new-page.tsx','places.current.set(from, window.scrollY);','void 0;','src/lib/__tests__/new-page.test.tsx'),
 ('place-taken-from-a-short-page','src/lib/new-page.tsx','else go();','else stop();','src/lib/__tests__/new-page.test.tsx'),
 ('return-fights-the-person','src/lib/new-page.tsx','    window.addEventListener(move, stop, { capture: true, passive: true, signal: person.signal });\n','','src/lib/__tests__/new-page.test.tsx'),
 ('returns-to-the-form-instead','src/lib/use-hash-target.ts',' || returnedToItsPlace()','','src/lib/__tests__/new-page.test.tsx'),
 ('old-address-is-shared','src/lib/new-page.tsx','    document.querySelector(\'link[rel="canonical"]\')?.remove();\n','','src/lib/__tests__/new-page.test.tsx'),
 ('old-title-said-again','src/lib/new-page.tsx','unsaid && document.title !== before.title','unsaid','src/lib/__tests__/new-page.test.tsx'),
 ('late-page-says-nothing','src/components/shared/PageOpening.tsx','if (!waiting || wait === "short") return null;','if (Date.now() > 0) return null;','src/components/shared/__tests__/PageOpening.test.tsx'),
 ('dead-line-never-tried','src/components/shared/PageOpening.tsx','      ...LINE_TRIED_AFTER_MS.map((ms) => window.setTimeout(tryTheLine, ms)),\n','','src/components/shared/__tests__/PageOpening.test.tsx'),
 ('dead-line-tried-once','src/components/shared/PageOpening.tsx','[2_000, 12_000, 24_000]','[12_000]','src/components/shared/__tests__/PageOpening.test.tsx'),
 ('no-way-on','src/components/shared/PageOpening.tsx','      {wait === "slow" && <button type="button" onClick={loadWhole}>Try again</button>}\n','','src/components/shared/__tests__/PageOpening.test.tsx'),
 ('second-clerk-script','src/components/auth/clerk-scripts.ts','present.src === src || present.hasAttribute(marker)','present.hasAttribute(marker)','src/components/auth/__tests__/clerk-scripts.test.ts'),
 ('clerk-script-again-after-it-ran','src/components/auth/clerk-scripts.ts','  if (leaves in window) return;\n','','src/components/auth/__tests__/clerk-scripts.test.ts'),
 ('ahead-failure-reloads','src/route-error-boundary.tsx','if (!failedAhead.has(payload)) reload();','reload();','src/__tests__/route-error-boundary.test.tsx'),
 ('one-hanging-load-stops-every-reload','src/route-error-boundary.tsx','    setTimeout(() => { if (!failedAhead.has(payload)) reload(); });\n','','src/__tests__/route-error-boundary.test.tsx'),
 ('unstyled-page-after-failure','src/lib/lazy-with-preload.ts','    await pageStylesInPlace();\n','','src/lib/__tests__/lazy-with-preload.test.tsx'),
 ('failed-sheet-not-asked-again','src/lib/page-styles.ts','if (settled.get(link) === "failed") {','if (settled.get(link) === undefined) {','src/lib/__tests__/lazy-with-preload.test.tsx'),
 ('typeface-holds-the-page','src/lib/page-styles.ts','link[rel="stylesheet"][crossorigin]','link[rel="stylesheet"]','src/lib/__tests__/lazy-with-preload.test.tsx'),
 ('button-names-no-page','src/components/dashboard/DashboardLayout.tsx',' data-opens={addressOf("rota")}','','src/components/dashboard/__tests__/DashboardLayout.test.tsx'),
 ('about-loads-app-again','src/pages/fresh/FreshPage.tsx','<Link className="fr-primary-login" to="/login">Log in</Link>','<a className="fr-primary-login" href="/login">Log in</a>','src/__tests__/app-frame.test.tsx'),
 ('legal-loads-app-again','src/pages/LegalPage.tsx','<Link to="/">Home</Link>','<a href="/">Home</a>','src/__tests__/app-frame.test.tsx'),
 ('frame-without-the-top','src/router.tsx','      <NewPageTop router={router} />\n','','src/__tests__/app-frame.test.tsx'),
 ('frame-without-the-title','src/router.tsx','      <NewPageTitle />\n','','src/__tests__/app-frame.test.tsx'),
 ('frame-without-the-waiting-line','src/router.tsx','      <PageOpening router={router} />\n','','src/__tests__/app-frame.test.tsx'),
 ('frame-without-the-visit','src/router.tsx','<VisitContext.Provider value={visit}>','<VisitContext.Provider value={null}>','src/__tests__/app-frame.test.tsx'),
 ('frame-without-short-glides','src/router.tsx','  useEffect(() => installShortGlides(), []);\n','','src/__tests__/app-frame.test.tsx'),
 ('enquiry-lost-on-the-way-back','src/pages/fresh/FreshEnquiry.tsx','    if (visit !== null) keepAt(visit, kept);\n','','src/pages/fresh/__tests__/kept-enquiry.test.tsx'),
 ('next-person-finds-the-last-enquiry','src/pages/fresh/kept-enquiry.ts','visit === null ? undefined : kept.get(visit)','[...kept.values()].at(-1)','src/pages/fresh/__tests__/kept-enquiry.test.tsx'),
 ('enquiry-kept-for-good','src/pages/fresh/kept-enquiry.ts','leftAt !== null && Date.now() - leftAt >= KEPT_MS','false','src/pages/fresh/__tests__/kept-enquiry.test.tsx'),
 ('sent-enquiry-looks-unsent','src/pages/fresh/FreshEnquiry.tsx','send.outcome === null ? "sent" : "sending"','send.outcome === null ? "idle" : "sending"','src/pages/fresh/__tests__/kept-enquiry.test.tsx'),
 ('second-send-while-one-is-out','src/pages/fresh/FreshEnquiry.tsx','useRef<MadeSend | null>(left.copy === null ? null : begun?.send ?? null)','useRef<MadeSend | null>(null)','src/pages/fresh/__tests__/kept-enquiry.test.tsx'),
 ('focus-taken-on-the-way-back','src/pages/fresh/FreshEnquiry.tsx','    if (sentHere.current) sentRef.current?.focus();\n','    sentRef.current?.focus();\n','src/pages/fresh/__tests__/kept-enquiry.test.tsx'),
 ('unanswered-send-forgotten','src/pages/fresh/FreshEnquiry.tsx','begun?.failureWords ?? enquiryFailureTeller','enquiryFailureTeller','src/pages/fresh/__tests__/kept-enquiry.test.tsx'),
 ('time-sent-from-a-filled-form','src/pages/fresh/FreshEnquiry.tsx','useEnquiryTrap((begun?.email ?? "") === "")','useEnquiryTrap(true)','src/pages/fresh/__tests__/kept-enquiry.test.tsx'),
 ('refused-for-too-many-asked-again','src/api/answers-ahead.ts','ok || status === 429','ok','src/api/__tests__/answers-ahead.test.ts'),
 ('refusal-read-as-an-answer','src/api/answers-ahead.ts',' || !answered.response.ok','','src/api/__tests__/answers-ahead.test.ts'),
 ('desk-on-the-screen-asked-again','src/lib/staff-questions-ahead.ts','  if (window.location.pathname === "/dashboard" && deskAt(new URLSearchParams(window.location.search)) === desk) return;\n','','src/lib/__tests__/staff-questions-ahead.test.tsx'),
 ('plan-link-fills-a-slow-line','src/lib/planner-intent.ts','if (!connectionIsSlow()) prefetchPlanner();','prefetchPlanner();','src/lib/__tests__/planner-intent.test.tsx'),
 ('planner-waits-for-other-pages','src/lib/planner-intent.ts','file.startTime < codeAheadSince()','file.startTime < Infinity','src/lib/__tests__/planner-intent.test.tsx'),
 ('staff-name-stays-on-the-tab','src/components/dashboard/DashboardLayout.tsx','    return () => { document.title = "Venviewer"; };\n','','src/components/dashboard/__tests__/DashboardLayout.test.tsx'),
 ('sheet-has-no-name','src/pages/HallkeeperPage.tsx','`Hallkeeper sheet · ${sheetVenue} — Venviewer`','"Hallkeeper sheet — Venviewer"','src/pages/__tests__/HallkeeperPage.test.tsx'),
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
