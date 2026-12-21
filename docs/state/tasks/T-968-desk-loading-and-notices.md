# T-968: the Pipeline desk never leaves a deal loading, and a notice stays with its person

- Status: in review, in the pull request that adds this file.
- Impact: 3. Effort: 1 day. Dependencies: #686 (T-915), merged.
- Source: the three follow-ups the release review of #686 (T-915) set apart for a pull request of their own. The first two were found by reading the delta; the third predates #686.
- Not in this task: the stage move's guard (T-966), the pounds-only rule, the Pricing and Clients desks.

## What changes

- **A deal is never left on "Opening the deal…".** A deal opened anew while a save of its own is still out (the person left it and came back) is read again, quietly, when that save answers or is refused, and that read cuts short the first read of the new panel. The read effect ignored a quiet read's failure, so when it failed the panel stayed on "Opening the deal…" with no way out until the deal was opened again. Now a quiet read that fails while the panel has nothing to show for the deal says "The deal could not be opened." with Try again, as a first read that fails does. A quiet read that fails while the deal is already shown still keeps the deal as it was last read, and says nothing. The same holds when a save of the next step or the value that went through answers while the deal is opened anew: it re-reads the deal the same way. `PipelineDesk.tsx`, the read effect only.
- **Two test files no longer break on a sign-in.** The Admin panel's and the Onboarding view's tests stood in for the notice store without `noticesBelongTo`, which the auth store calls on every sign-in, so a case there that signed a person in would have thrown. Each stand-in now takes the store's own exports and replaces only the hook, so it cannot fall behind the store; each file has a case that signs a person in and out.
- **A notice that names no person is kept for nobody when nobody is signed in.** `addToast` dropped a notice stamped for another person or for nobody, but an unstamped notice raised after sign-out (a request made while the person was signed in answers late) was kept, and the next person to sign in was shown it until its four seconds ran out. The Reviews desk's failure notice ("{layout}: Approval did not save. ...") is one; the Enquiries desk's two ("... status could not be changed", "The reply to ... could not be recorded"), the Admin panel's ("... is back") and the file uploader's, which name an enquiry, a room, a pricing rule or a file, are others.

## Why the store drops it, rather than each caller stamping its person

Both were possible. Stamping puts the person on each notice that names their work, at the moment its request starts. The store rule puts one check where every notice passes. The store rule is surer:

- It covers every caller, those found and those added later. A caller that forgets to stamp leaks again, silently, and a test cannot list callers that do not exist yet.
- Nothing a person could have read is lost. Every caller sits inside the dashboard, and the notice area (`ToastContainer`) is mounted only in `DashboardLayout`, a signed-in staff surface (the staff shell renders only while a member is signed in), so a notice raised while nobody is signed in has no one to read it; kept, it could only be handed to the next person.
- It changes no caller, so none of the tests that assert a caller's call, `addToast(message, type)` with exactly those two arguments, needs to change.

What each kind of notice does now:

- **Stamped for a person** (`person`, as the Pipeline desk stamps a notice that stays): kept only while that person is the one signed in; dropped when raised after they signed out, or while another person is signed in. Unchanged.
- **Named for nobody in particular** (no `person`: a failed read, a saved setting, a system message): shown to whoever is signed in when it is raised, and taken away with every other notice when that person signs out or another is confirmed. Raised while nobody is signed in, it is dropped.
- A notice for nobody in particular, raised while somebody else has already signed in, is shown to them. Only a stamp closes that, and the Pipeline desk's notices that stay already carry one.
- No caller today raises a notice meant for someone who is signed out; if one is added it needs a surface of its own, since the dashboard's notice area is not on screen then.

The notice store's own tests, the notice container's tests and the dashboard test's two toast cases raise unstamped notices on the real store, so each now signs a person in first; they pass on the code before as well.

## Checked

By cases (each written to fail on the code before this change, and planted faults that fail them); the figures of the runs are in the pull request's description.

- Pipeline desk, "a quiet re-read that fails": the reopened deal after a refusal, and after a save that answered, each end on "The deal could not be opened." with Try again, which reads it; the deal already shown, after a refusal and after a change that saved, stays shown with no error. The last two pass on the code before as well, and fail on a fault that makes every quiet failure say so.
- Notices, `auth-store-notices.test.ts` and `toast-store.test.ts`: an unnamed notice raised after sign-out, or before anybody has signed in, is shown to nobody, the next person included; one raised while somebody is signed in is shown, beside one stamped for that person; the person's own stamped notice after signing out and in again is still shown.
- Reviews desk: its failure notice, raised after the person signed out and through the real notice store, is shown to nobody, and to the person still signed in is shown.
- Admin panel and Onboarding view: a sign-in and a sign-out while the panel is open do not throw.

## Open

- A notice that names no person, raised after the person signed out and after another person has since signed in, is shown to that other person. Stamping the caller's person would close it; the Reviews, Enquiries, Admin and file-uploader notices do not stamp one.
