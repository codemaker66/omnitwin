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
The assigned release owner is the chat that merges and hands out task numbers. A
change without a migration goes live by auto-merge, as the next section says, and
migrations go one at a time. Send the exact tested commit and relevant evidence,
arrange integration or a clear handoff of release execution, and follow the
result through to production. The originating task remains responsible for seeing
its requested change delivered.

If the named owner is unavailable and no competing release is active, use the
existing authorized release path from an isolated clean checkout, notify the
other task and preserve its work. An ownership label, stale freeze or unanswered
coordination message alone is not a missing user permission. Never race a known
active deployment, overwrite another task's changes or force-push shared history.

## What the review blocks, and how a passed change goes live

Blake decided these two points on 21 December 2026. They replace any older rule,
in a goal or a record, that changes are merged by hand one at a time. Over eight
large changes, corrections had taken 81 hours (about 51 without idle time),
against 17 spent waiting for the reviewer, and about half of a sample of what was
sent back was wording, records or tests.

- **The review gives one full read and blocks only serious faults:** lost work,
  privacy, access, money, wrong data or broken behaviour. A smaller bug, wording,
  a record or test style goes in the verdict under "Follow-up", and the task does
  all of it as one later change. A second review reads the corrections and what
  they touch.
- **A passed change goes live by itself.** The reviewer gives PASSED or NOT
  PASSED and switches nothing on. After PASSED, the release owner's script
  switches on GitHub's auto-merge for exactly the commit that was read, and
  GitHub merges it when the required checks are green. For a change that adds a
  migration it stays off: the release owner merges that by hand, one at a time.

What that asks of the reviewer and the task:

- A pass names the full commit, its CI run, and the subject and body for the
  merge. Its first line gives any condition that GitHub can't see, such as
  waiting for another change, and the release owner then merges it by hand.
- The reviewer also reads the checks that are not required, the audit among
  them, before passing.
- Push nothing after PASSED. GitHub compares the commit only at the moment
  auto-merge is switched on, so a later push could go live unread. A new commit
  needs a new verdict.
- Only the release owner's script switches auto-merge on, never the reviewer or
  the task by hand. Without a subject and a body, GitHub joins every commit
  message on the branch into the public commit.

## Keep the queue short

- Take your open pull requests live, or close them, before you open new work,
  and keep each one small. Of the last 100 pull requests merged before these
  decisions, leaving out documentation, the median one of up to 150 lines was
  merged within an hour of opening. Above 1,000 lines it took 30 hours.
- Leave to CI what CI already runs. On the local machine run only the checks for
  the files you changed, and what CI cannot show, such as the rendered page.
- Ask the release owner for a task number before you write a record. Don't take
  the next free one yourself.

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

- the task that wrote the change starts its own reviewer, a subagent at `xhigh`
  effort that has not seen the work, and fixes what the review finds. The
  reviewer's last pass covers the head with those fixes in it, and the pull
  request names that head;
- the review also checks that nothing private reaches the public repository:
  no personal or account details, machine folders or private notes in the
  diff, the commit messages or the pull request's text (see "Nothing private
  in a push", above);
- once its reviewer passes it, the task asks the release owner to switch on
  auto-merge for exactly that commit, without waiting for a second review by the
  release lead's chat, and it goes live when its CI run is green; if the release
  owner is not running, the rule for an unavailable owner, in the first section,
  applies;
- the task's record travels in the same pull request, and the deployed source
  and the live check are noted on the merged pull request, not in a second
  pull request.

The work around a small change stays small too. Its implementation runs at
`xhigh`, not `max`: the review is where the depth goes. It reuses a clean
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
