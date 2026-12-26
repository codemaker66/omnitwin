# Puts each old fault back once, runs the test that should catch it, and puts the file back byte for byte.
# python3 plants.py <folder for the logs> [names]
import subprocess, sys, os, re, time
OUT=sys.argv[1]
P=[
 ('a-venue-that-is-long-in-coming-keeps-the-desk-silent', 'src/components/dashboard/enquiries/use-venue-rooms.ts', 'window.setTimeout(unread, VENUE_WAIT_MS)', 'window.setTimeout(unread, VENUE_WAIT_MS * 100)', 'src/components/dashboard/enquiries/__tests__/use-venue-rooms.test.tsx'),
 ('a-question-on-a-dead-line-is-never-let-go', 'src/components/dashboard/enquiries/use-venue-rooms.ts', 'if (Date.now() - out.askedAtMs < VENUE_WAIT_MS) return;', 'if (Date.now() - out.askedAtMs < VENUE_WAIT_MS * 1_000) return;', 'src/components/dashboard/enquiries/__tests__/use-venue-rooms.test.tsx'),
 ('the-old-question-stays-on-the-line', 'src/components/dashboard/enquiries/use-venue-rooms.ts', '      out.controller.abort();\n', '', 'src/components/dashboard/enquiries/__tests__/use-venue-rooms.test.tsx'),
 ('a-question-that-has-just-gone-out-is-asked-again', 'src/components/dashboard/enquiries/use-venue-rooms.ts', '      if (Date.now() - out.askedAtMs < VENUE_WAIT_MS) return;\n', '', 'src/components/dashboard/enquiries/__tests__/use-venue-rooms.test.tsx'),
 ('the-answer-to-a-question-let-go-counts', 'src/components/dashboard/enquiries/use-venue-rooms.ts', '        if (asked.current.get(venueId) !== question) return;\n        asked.current.set(venueId, "read");\n', '        asked.current.set(venueId, "read");\n', 'src/components/dashboard/enquiries/__tests__/use-venue-rooms.test.tsx'),
 ('a-refused-question-counts-as-out', 'src/components/dashboard/enquiries/use-venue-rooms.ts', '        asked.current.delete(venueId);\n', '', 'src/components/dashboard/enquiries/__tests__/use-venue-rooms.test.tsx'),
 ('a-venue-that-was-read-is-asked-again', 'src/components/dashboard/enquiries/use-venue-rooms.ts', 'asked.current.set(venueId, "read");', 'asked.current.delete(venueId);', 'src/components/dashboard/enquiries/__tests__/use-venue-rooms.test.tsx'),
 ('asks-out-of-view', 'src/components/dashboard/enquiries/use-venue-rooms.ts', '      if (document.visibilityState === "hidden") return;\n', '', 'src/components/dashboard/enquiries/__tests__/use-venue-rooms.test.tsx'),
 ('does-not-hear-the-connection-return', 'src/components/dashboard/enquiries/use-venue-rooms.ts', '    window.addEventListener("online", askInView);\n', '', 'src/components/dashboard/enquiries/__tests__/use-venue-rooms.test.tsx'),
 ('does-not-ask-when-shown-again', 'src/components/dashboard/enquiries/use-venue-rooms.ts', '    document.addEventListener("visibilitychange", askInView);\n', '', 'src/components/dashboard/enquiries/__tests__/use-venue-rooms.test.tsx'),
 ('never-asks-again-by-itself', 'src/components/dashboard/enquiries/use-venue-rooms.ts', 'window.setInterval(askInView, VENUE_RETRY_MS)', 'window.setInterval(() => undefined, VENUE_RETRY_MS)', 'src/components/dashboard/enquiries/__tests__/use-venue-rooms.test.tsx'),
 ('redraws-the-desk-for-nothing', 'src/components/dashboard/enquiries/use-venue-rooms.ts', 'previous.has(venueId) ? previous : new Map(previous).set(venueId, null)', 'new Map(previous).set(venueId, null)', 'src/components/dashboard/enquiries/__tests__/use-venue-rooms.test.tsx'),
 ('a-late-answer-counts-for-nothing', 'src/components/dashboard/enquiries/use-venue-rooms.ts', 'setVenues((previous) => new Map(previous).set(venueId, { rooms, directory }));', 'setVenues((previous) => previous.has(venueId) ? previous : new Map(previous).set(venueId, { rooms, directory }));', 'src/components/dashboard/enquiries/__tests__/use-venue-rooms.test.tsx'),
 ('goes-on-asking-after-the-desk-is-left', 'src/components/dashboard/enquiries/use-venue-rooms.ts', '      window.clearInterval(again);\n', '', 'src/components/dashboard/enquiries/__tests__/use-venue-rooms.test.tsx'),
 ('free-and-not-a-word-about-the-size', 'src/components/dashboard/enquiries/enquiry-standing.ts', 'if (!figuresUnread || guests === null || format === null) return null;', 'if (guests !== -1 || format === null) return null;', 'src/components/dashboard/enquiries/__tests__/enquiry-standing.test.ts'),
 ('an-unread-room-is-called-unlisted', 'src/components/dashboard/enquiries/enquiry-standing.ts', '    waitsForRooms = true;\n    return ROOM_UNREAD;\n', '    waitsForRooms = true;\n    return BOARD_COPY.decisions.roomUnknown;\n', 'src/components/dashboard/enquiries/__tests__/enquiry-standing.test.ts'),
 ('an-unlisted-room-is-called-unread', 'src/components/dashboard/enquiries/enquiry-standing.ts', '    if (input.published !== null) return BOARD_COPY.decisions.roomUnknown;\n', '', 'src/components/dashboard/enquiries/__tests__/enquiry-standing.test.ts'),
 ('a-size-does-not-wait-for-the-rooms', 'src/components/dashboard/enquiries/enquiry-standing.ts', 'format === null) return null;\n    waitsForRooms = true;\n', 'format === null) return null;\n', 'src/components/dashboard/enquiries/__tests__/enquiry-standing.test.ts'),
 ('a-name-does-not-wait-for-the-rooms', 'src/components/dashboard/enquiries/enquiry-standing.ts', '    waitsForRooms = true;\n    return ROOM_UNREAD;\n', '    return ROOM_UNREAD;\n', 'src/components/dashboard/enquiries/__tests__/enquiry-standing.test.ts'),
 ('approve-hides-that-the-held-room-is-too-small', 'src/components/dashboard/enquiries/enquiry-standing.ts', 'const size = small !== null ? ` The room ${small}.` :', 'const size = small !== null ? "" :', 'src/components/dashboard/enquiries/__tests__/enquiry-standing.test.ts'),
 ('approve-hides-that-nobody-can-tell-yet', 'src/components/dashboard/enquiries/enquiry-standing.ts', ': unsure !== null ? ` This page ${unsure}.` : "";', ': "";', 'src/components/dashboard/enquiries/__tests__/enquiry-standing.test.ts'),
 ('answers-before-the-rooms-are-read', 'src/components/dashboard/EnquiriesView.tsx', 'const waitsForRooms = venue === undefined && worded !== null && worded.waitsForRooms;', 'const waitsForRooms = venue === undefined && worded !== null && worded.waitsForRooms && nowMs === 0;', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('a-room-that-is-taken-waits-for-the-figures', 'src/components/dashboard/EnquiriesView.tsx', 'const waitsForRooms = venue === undefined && worded !== null && worded.waitsForRooms;', 'const waitsForRooms = venue === undefined && worded !== null;', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('the-list-comes-before-its-figures', 'src/components/dashboard/EnquiriesView.tsx', '    return venue === undefined && worded.figuresUnread ? { ...worded, rooms: [], figuresUnread: false } : worded;\n', '    return worded;\n', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('approve-is-settled-without-the-size', 'src/components/dashboard/EnquiriesView.tsx', '    if (!worded.waitsForRooms) setApproveRead({ ...approveRead, read: true, said: worded.approve });\n    else if (!approveRead.read) setApproveRead({ ...approveRead, read: true });\n', '    setApproveRead({ ...approveRead, read: true, said: worded.approve });\n', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('a-later-failure-takes-the-good-read-back', 'src/components/dashboard/EnquiriesView.tsx', '    else if (!approveRead.read) setApproveRead({ ...approveRead, read: true });\n', '', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('a-failed-read-settles-what-approve-says', 'src/components/dashboard/EnquiriesView.tsx', 'if (!approveRead.read && (day.settled <= approveRead.after || day.failed)) return;', 'if (!approveRead.read && day.settled <= approveRead.after) return;', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('the-size-is-not-read-out', 'src/components/dashboard/EnquiriesView.tsx', 'if (previous !== null && !landed && previous.roomsUnread === roomsUnread) return;', 'if (previous !== null && !landed) return;', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('an-answer-kept-from-before-is-said-again', 'src/components/dashboard/EnquiriesView.tsx', 'const speaks = changed || (landed && previous?.spoken !== true);', 'const speaks = changed || previous?.spoken !== true;', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('a-kept-answer-that-changes-is-not-said', 'src/components/dashboard/EnquiriesView.tsx', 'const changed = previous !== null && previous.words !== standingSaid;', 'const changed = previous?.spoken === true && previous.words !== standingSaid;', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('the-diary-does-not-name-the-room', 'src/components/dashboard/EnquiriesView.tsx', 'const askedRoom = dayRoom !== undefined ? { name: dayRoom.name, photo: null }\n    : selected === undefined', 'const askedRoom = selected === undefined', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('the-room-is-called-unread-while-the-day-is-read', 'src/components/dashboard/EnquiriesView.tsx', 'selected === undefined || dayComing ? undefined', 'selected === undefined ? undefined', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('a-second-read-that-hangs-takes-the-words-back', 'src/components/dashboard/EnquiriesView.tsx', '&& day.answer === null && !day.failed;', '&& day.answer === null && (!day.failed || day.reading);', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('says-that-it-reads-the-diary-while-it-waits-for-the-rooms', 'src/components/dashboard/EnquiriesView.tsx', 'reads: waitsForRooms ? "Reading the venue’s rooms…" : "Reading the Diary…",', 'reads: "Reading the Diary…",', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('a-room-that-could-not-be-read-is-not-known', 'src/components/dashboard/enquiries/EnquiryPanel.tsx', '{venueUnread ? "Could not be read" : "Not known"}', '{venueUnread ? "Not known" : "Not known"}', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('the-room-stands-blank-while-its-name-may-come', 'src/components/dashboard/enquiries/EnquiryPanel.tsx', '? venueUnread ? <dd className="enq-facts__muted"><Reading>Reading…</Reading></dd> : <dd aria-hidden="true" />', '? <dd aria-hidden="true" />', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('no-word-above-the-rooms', 'src/components/dashboard/enquiries/EnquiryPanel.tsx', '{firstOrder !== null && rooms.length > 0 && (', '{firstOrder !== null && rooms.length > 99 && (', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('the-line-above-the-rooms-goes-blank', 'src/components/dashboard/enquiries/EnquiryPanel.tsx', 'rooms.some((room) => room.figure !== null) && "How many each room holds has been read now."', 'rooms.length > 99 && "How many each room holds has been read now."', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('the-rooms-change-places', 'src/components/dashboard/enquiries/EnquiryPanel.tsx', '.sort((a, b) => place(a.id) - place(b.id));', '.sort(() => 0);', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('approve-leaves-the-room-out', 'src/components/dashboard/enquiries/EnquiryPanel.tsx', '    : room === undefined || roomUnread ? "their chosen room"\n      : room === null ? null : theRoom(room.name);', '    : room === undefined || room === null ? null : theRoom(room.name);', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('an-open-question-changes-its-words', 'src/components/dashboard/enquiries/EnquiryPanel.tsx', '{words.consequence(enquiry, roomAsOpened)}', '{words.consequence(enquiry, room)}', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('a-photograph-that-comes-late', 'src/components/dashboard/enquiries/EnquiryPanel.tsx', '    const timer = window.setTimeout(() => { setOver(true); }, PHOTO_OPENING_MS);\n', '    const timer = window.setTimeout(() => undefined, PHOTO_OPENING_MS);\n', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('a-photograph-after-the-venue-was-given-up', 'src/components/dashboard/enquiries/EnquiryPanel.tsx', '    if (venueUnread) {\n      setOver(true);\n      return undefined;\n    }\n', '', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('no-photograph-that-was-not-there-at-once', 'src/components/dashboard/enquiries/EnquiryPanel.tsx', 'const [over, setOver] = useState(false);\n  const here = photo !== null;', 'const [over, setOver] = useState(photo === null);\n  const here = photo !== null;', 'src/components/dashboard/__tests__/EnquiriesView.test.tsx'),
 ('checking-access-for-ever', 'src/components/auth/ClerkAuthBridge.tsx', 'await untilStopped(getToken({ skipCache: true }), limit.signal);', 'await getToken({ skipCache: true });', 'src/components/auth/__tests__/WorkspaceAccess.test.tsx'),
 ('says-nothing-after-a-long-wait', 'src/components/shared/PageOpening.tsx', 'window.setTimeout(() => { setLong(true); }, PAGE_SLOW_MS)', 'window.setTimeout(() => { setLong(true); }, PAGE_SLOW_MS * 10)', 'src/components/auth/__tests__/SignInPlace.test.tsx'),
 ('the-page-is-loaded-from-the-browsers-own-store', 'src/components/shared/PageOpening.tsx', 'page.reload(true);', 'page.reload(false);', 'src/components/auth/__tests__/SignInPlace.test.tsx'),
 ('sign-in-waits-with-nothing-to-press', 'src/components/auth/SignInPlace.tsx', '{(failed || long) && <button', '{failed && <button', 'src/components/auth/__tests__/SignInPlace.test.tsx'),
 ('sign-in-fails-with-nothing-to-press', 'src/components/auth/SignInPlace.tsx', '{(failed || long) && <button', '{long && <button', 'src/components/auth/__tests__/SignInPlace.test.tsx'),
 ('the-words-go-before-there-is-a-form', 'src/components/auth/SignInPlace.tsx', '!element.matches("[data-clerk-component], .cl-rootBox")', '!element.matches("[data-clerk-component]")', 'src/components/auth/__tests__/SignInPlace.test.tsx'),
 ('the-words-stay-when-the-form-is-drawn', 'src/components/auth/SignInPlace.tsx', 'if (holdsForm(element)) flushSync(() => { setDrawn(true); });', 'if (holdsForm(element) && element.hidden) flushSync(() => { setDrawn(true); });', 'src/components/auth/__tests__/SignInPlace.test.tsx'),
 ('the-words-stay-when-the-form-was-there-at-once', 'src/components/auth/SignInPlace.tsx', '    if (holdsForm(element)) {\n      setDrawn(true);\n      return undefined;\n    }\n', '', 'src/components/auth/__tests__/SignInPlace.test.tsx'),
 ('a-page-waits-with-nothing-to-press', 'src/components/shared/LongWait.tsx', '      {long && (\n        <div className="vv-state-actions">', '      {long && children === "" && (\n        <div className="vv-state-actions">', 'src/components/shared/__tests__/LongWait.test.tsx'),
 ('a-line-waits-with-nothing-to-press', 'src/components/shared/LongWait.tsx', '      {long && <button type="button" className="vv-button" onClick={loadWhole}>Try again</button>}\n', '', 'src/components/shared/__tests__/LongWait.test.tsx'),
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
