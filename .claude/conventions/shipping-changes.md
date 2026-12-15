# Build, ship and verify the requested outcome

Founder direction, 7 September 2026: “we build something we ship it.”

For requested product implementation, fixes and improvements, the standing
authorization includes the appropriate release to the existing production
environment after applicable checks. Carry the work through implementation,
verification, coherent commits, integration, deployment and live verification.
Do not stop at “implemented locally”, “ready to deploy”, a commit, or a handoff,
and do not ask Blake to authorize the same deployment again.

## Coordinate the release and finish it

Check current branch, release and task ownership before changing shared state.
An assigned release owner coordinates one safe release at a time. Send the exact
tested commit and relevant evidence, arrange integration or a clear handoff of
release execution, and follow the result through to production. The originating
task remains responsible for seeing its requested change delivered.

If the named owner is unavailable and no competing release is active, use the
existing authorized release path from an isolated clean checkout, notify the
other task and preserve its work. An ownership label, stale freeze or unanswered
coordination message alone is not a missing user permission. Never race a known
active deployment, overwrite another task's changes or force-push shared history.

## A quick or local-only change stays local

When the founder asks for a quick change, or says "local only", he wants to
see the result on his own machine straight away. This is the one case where the work
stops at "implemented locally". Until he says to ship it:

- edit in place, in the checkout the chat is already working in, touching only
  the files the change needs and leaving every other change in that tree as
  it is;
- run only the tests and the typecheck that those files call for;
- make no worktree, branch, commit, pull request or deployment, and send no
  message to another chat about it;
- say in the reply that the change is local and not shipped, and name the
  files that hold it.

When he says to ship it, it takes the short path below if it is small, and the
full path if it is not.

## Nothing private in a push

CI refuses an added line that names a folder on someone's own computer. Say
what the thing is, or write `C:/path/to/...` for an example. A pushed line is
already public, so ask before you push:

    node .github/scripts/public-lines.mjs --before-push

It reads every commit that is not on the remote yet, one by one, and its
message: a line that a later commit takes out is pushed with both. The review
looks for the rest.

## Small changes take the short path

Most requests are small, and a small change should not wait hours between
finished code and its merge. A change is small when all of these hold:

- it is one focused change of about 150 changed lines or fewer, not counting
  its tests and its task record;
- it adds no migration and changes no stored data;
- it does not touch sign-in, access control, venue tenancy, payments, data
  retention, secrets, what is collected, kept, shown or sent about people
  (personal data), or the CI and release tooling.

A small change gets the same checks as any other: the tests its files call
for, one independent review, a green CI run and a look at the changed flow
once it is live. It skips the waits between them:

- the task that wrote the change starts its own reviewer, a subagent at high
  effort that has not seen the work, and fixes what the review finds. The
  reviewer's last pass covers the head with those fixes in it, and the pull
  request names that head;
- the review also checks that nothing private reaches the public repository:
  no personal or account details, machine folders or private notes in the
  diff, the commit messages or the pull request's text (see "Nothing private
  in a push", above);
- the release owner merges exactly that commit as soon as its CI run is green,
  in the usual one-at-a-time order, without waiting for a second review by
  the release lead's chat; if the release owner is not running, the rule for
  an unavailable owner, in the section above, applies;
- the task's record travels in the same pull request, and the deployed source
  and the live check are noted on the merged pull request, not in a second
  pull request.

The work around a small change stays small too. Its implementation runs at
high effort, not max: the review is where the depth goes. It reuses a clean
worktree that already has its dependencies installed when one is available,
and installs afresh only when the lockfile has changed.

Anything larger, anything on the list above, and any doubt about which path
applies takes the full review before it merges. The release lead may review a
small change after it has merged; a defect found then is fixed forward as a
change of its own.

## Verify the change that ships

Use checks appropriate to the affected behavior and dependencies. Fix failures,
inspect the final diff, preserve unrelated work, and follow applicable backup,
migration ordering and recovery procedures. Deploy the verified source to the
existing intended environment. Check provider outcome and deployed identity,
then exercise the changed live flow; a successful push alone is not completion.
For UI changes, inspect the actual rendered production page.

A product-change task is done when the requested behavior is shipped and verified
live. Record source/deployment identity, meaningful checks and material limits.
A real failed gate, unavailable access/service or a newer explicit hold can leave
delivery unfinished; name the concrete obstacle and continue resolving it.
Do not describe an unfinished release as done or manufacture an approval gate.

## Keep the requested scope

A request explicitly limited to research, planning, a prototype or local work
keeps that scope. For documents, instructions and development tooling, deliver
to the intended repository or artifact destination; no unrelated application
deployment is required. Do not release unqualified experiments or claim founder
aesthetic acceptance from technical checks.

Preserve tenancy, authorization, source/privacy protections, data retention,
secrets, spending limits and approval of real venue operations. Shipping a code
change does not grant unrelated purchases, privilege changes, external messages
or destructive data actions. A later explicit user hold governs its named scope
and duration. This instruction supersedes older blanket “no deployment”,
Monday/Tuesday freezes and “another owner will ship it” stopping rules.
