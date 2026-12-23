# T-968: the Pipeline desk never leaves a deal loading, and a notice stays with its person

- Status: in review, in the pull request that adds this file.
- Impact: 3. Effort: 1 day. Dependencies: #686 (T-915), merged.
- Source: the three follow-ups the release review of #686 (T-915) set apart for a pull request of their own. The first two were found by reading the delta; the third predates #686.
- Not in this task: the stage move's guard (T-966), the pounds-only rule, the Pricing and Clients desks.

## What changes

- **A deal is never left on "Opening the deal…".** A deal opened anew while a save of its own is still out (the person left it and came back) is read again, quietly, when that save answers or is refused, and that read cuts short the first read of the new panel. The read effect ignored a quiet read's failure, so when it failed the panel stayed on "Opening the deal…" with no way out until the deal was opened again. Now a quiet read that fails while the panel has nothing to show for the deal says "The deal could not be opened." with Try again, as a first read that fails does. A quiet read that fails while the deal is already shown still keeps the deal as it was last read, and says nothing. The same holds when a save of the next step or the value that went through answers while the deal is opened anew: it re-reads the deal the same way. `PipelineDesk.tsx`, the read effect only.
- **Two test files no longer break on a sign-in.** The Admin panel's and the Onboarding view's tests stood in for the notice store without `noticesBelongTo`, which the auth store calls on every sign-in, so a case there that signed a person in would have thrown. Each stand-in now takes the store's own exports and replaces only the hook, so it cannot fall behind the store; each file has a case that signs a person in and out.
- **A late notice that names a person's work is never shown to another person.** `addToast` dropped a notice stamped for another person or for nobody, but an unstamped notice raised after sign-out (a request made while the person was signed in answers late) was kept, and the next person to sign in was shown it until its four seconds ran out; and on a shared office computer the next person has usually signed in already when the late answer lands, so a stamp is needed too. Two changes close both:
  - The store drops a notice that names no person while nobody is signed in.
  - Each caller that names a person's work stamps the notice with the id of the person whose request it is, taken as the request starts, as the Pipeline desk's notices that stay already do: the Reviews desk's failure notice ("{layout}: Approval did not save. ..."), the Enquiries desk's two ("... status could not be changed", "The reply to ... could not be recorded"), the Admin panel's two ("... is back", for a room and for a pricing rule) and the file uploader's two ("... exceeds 10 MB limit", "Failed to upload ..."). A late answer for one person is shown to nobody once they have signed out, and never to another person who has signed in since; to the person themselves, still signed in or signed in again, it is shown.

## Why the store drops an unnamed notice, and each caller also stamps

The store rule puts one check where every notice passes; the stamp puts the person on each notice that names their work. Neither alone is enough, and the store rule is the one that cannot be forgotten:

- The store rule covers every caller, those found and those added later. A caller that forgets to stamp is still covered for a person who has signed out with nobody signed in since, and a test cannot list callers that do not exist yet.
- Nothing a person could have read is lost. Every caller sits inside the dashboard, and the notice area (`ToastContainer`) is mounted only in `DashboardLayout`, a signed-in staff surface (the staff shell renders only while a member is signed in), so a notice raised while nobody is signed in has no one to read it; kept, it could only be handed to the next person.
- The stamp is what closes the case the store cannot see: another person already signed in when the late answer lands. The store then has no way to tell whose request it was, only the caller does.

What each kind of notice does now:

- **Stamped for a person** (`person`): kept only while that person is the one signed in; dropped when raised after they signed out, or while another person is signed in. The stamp is taken from the person signed in as the request starts.
- **Named for nobody in particular** (no `person`: a failed read, a saved setting, a system message): shown to whoever is signed in when it is raised, and taken away with every other notice when that person signs out or another is confirmed. Raised while nobody is signed in, it is dropped.
- No caller today raises a notice meant for someone who is signed out; if one is added it needs a surface of its own, since the dashboard's notice area is not on screen then.

The notice store's own tests, the notice container's tests and the dashboard test's two toast cases raise unstamped notices on the real store, so each now signs a person in first; they pass on the code before as well. The cases that assert a stamped caller's call now assert its person (the Admin panel's two, the Enquiries desk's one and the Reviews desk's one).

## Checked

By cases (each written to fail on the code before this change, and planted faults that fail them); the figures of the runs are in the pull request's description.

- Pipeline desk, "a quiet re-read that fails": the reopened deal after a refusal, and after a save that answered, each end on "The deal could not be opened." with Try again, which reads it; the deal already shown, after a refusal and after a change that saved, stays shown with no error. The last two pass on the code before as well, and fail on a fault that makes every quiet failure say so.
- Notices, `auth-store-notices.test.ts` and `toast-store.test.ts`: an unnamed notice raised after sign-out, or before anybody has signed in, is shown to nobody, the next person included; one raised while somebody is signed in is shown, beside one stamped for that person; the person's own stamped notice after signing out and in again is still shown.
- Reviews desk, through the real notice store: its failure notice, raised after the person signed out, is shown to nobody, the next person included; raised after another person has already signed in, it is shown to nobody; to the person still signed in it is shown, stamped with them.
- File uploader, through the real stores: a failed upload's notice is stamped with the person who picked the file, shown to them, and shown to nobody once another person has signed in.
- Admin panel and Enquiries desk: the "is back" notices (a room, a pricing rule) and the "could not be recorded" notice are raised with their person (existing cases, now asserting it). No case exercises the Enquiries desk's "status could not be changed" notice; it is stamped like the others.
- Admin panel and Onboarding view: a sign-in and a sign-out while the panel is open do not throw.

## Open

- A notice that names no one's work (a failed read, a saved setting) is stamped by no caller; raised late after another person has signed in, it is shown to that person. It holds nothing of the first person's.
- The Admin panel's failure notices that repeat the server's own words (which can name a room, for example when a room with bookings cannot be deleted) are not stamped.
