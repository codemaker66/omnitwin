# T-1014: how things move, in our own words, and database copies that Claude's Neon tools can't delete

- Status: merged on 22 December 2026 (#737). One point of its review, what to do when a migration has run since the
  restore point, follows as a pull request from `claude/rescue-after-migration`. Instructions and settings only: no
  code, no migration, nothing a venue sees.
- Impact: 2. Effort: half a day. Dependencies: T-1013 (#734), which it builds on.
- Source: two decisions of 22 December 2026. T-1013 had put both to Blake. He chose the short text, and left the block
  to the agent, which had recommended it. The question named two rules, for copies and for backups. The agent chose the
  third, `call_api`, because it can send the same deletion, and told him so the same day. It closes every general request
  to Neon, reads included, and that is meant.

## What changed

- **Four borrowed design skills make way for eight lines of our own:** "How things move" in
  [the product brief](../../../.claude/conventions/product-experience.md), which every agent reads before visible work.
- **Claude's Neon tools can't delete a copy or a backup of the live database.** `.claude/settings.json` refuses three of
  them: `delete_branch`, `delete_snapshot`, and `call_api`, which can send either request. `AGENTS.md` names the closed
  door for the agents that don't load that file. [The Neon note](../../engineering/neon.md) says how a copy goes: by an
  expiry date, set when it is made and never later than 14 days after the moment whose data it holds, as the privacy
  page promises. The restore drill and the erasure steps say the same now; the drill told whoever ran it to destroy the
  copy.
- **The rescue steps were wrong, and are put right.** [Disaster recovery](../../operations/disaster-recovery.md) said that
  the API's `DATABASE_URL` stays the same after a finalized restore. Neon gives every database role a new password when
  the branch it replaces is protected, as production has been since 25 October, so whoever followed the steps would have
  left the live API without its database. For wide damage within the last 7 days, a restore in place now comes first: it
  keeps the passwords and the point-in-time history. The steps also say what to do when a migration has run since the
  restore point, how to tell production from the copy that is left over, and when that copy gets its expiry date.
- **The runbook no longer tells Claude to open those doors.** It showed how to let Claude put the server live, push to
  `master`, change the live variables and run SQL without asking, and how to have it print the live server's secrets. It
  says now what the settings file refuses, and names the tools as they are called today.
- **The set-up guide no longer asks for secrets in a chat.** `docs/PRODUCTION.md`, from April, did so for every key and
  password. Each is set on the site of the service that needs it.

## Every line that went, and where its content is

| Where | What went | Where it is now, or why it can go |
|---|---|---|
| `emil-design-eng`, `review-animations`, `apple-design`, `animation-vocabulary`, their licence | 1,478 lines of general advice on movement and polish | The eight lines. In the test below the whole skill did no better than our text did. |
| Skills' README, precedence | A skill works under the request and the project's rules; no answer that is only a greeting; a skill's review format gives way | `AGENTS.md`: the project's rules win over a skill's. |
| Skills' README, the copies | Where they came from, how to update them, which names and libraries in the examples don't exist here | This record: `github.com/emilkowalski/skills`, commit `82d613b`, MIT. The eight lines use names that exist. |
| Skills' README, motion | Reduced motion takes movement away, never what follows the pointer | The last of the eight lines. |
| Skills' README, motion | "Under 300 ms" is for the tools, not for the public pages | The third line. |
| Skills' README, motion | Springs for things that move, from `springs.ts` | The sentence above the lines, and the first and fifth lines. |
| `AGENTS.md` | Read the skills' README before a skill | The rule in it stays, for every skill. |
| Goals 01 and 03 | Read `emil-design-eng` before touching motion | They point to the eight lines. |
| Engineering map | The sentence on borrowed skills | It went with them. |
| Runbook, permission shortcuts | The four lines that let Claude act on the live system without asking | Closed by `AGENTS.md`. In their place stands what the settings file refuses. |
| Runbook, live variables | How to set and read them through Claude | `AGENTS.md` closes showing a secret in any output. The commands for a person stay. |
| Set-up guide | "Paste it into our chat", for every credential | The same. |

To bring the skills back as they were: take `.claude/skills` from the commit of #734.

## How the text was chosen

Practice pages, never part of the product: two jobs, each built three times from one order by fresh agents (Opus 5.6 at
`xhigh`), who differed only in the guide they got. Two judges a job used the pages without knowing who had made them or
with what. Overall scores out of 10:

| | Our short text | No guide | The whole skill |
|---|---|---|---|
| At a desk: put an enquiry away until a chosen day | 7.5 and 7.5 | 7 and 7 | 6.5 and 6 |
| On a phone: a booking's drawer | 8 and 8 | 6.5 and 7 | 7.5 and 6.5 |

- Two pages a guide are a hint, not proof, and most of the steps between them were slight. Whoever made the desk page
  without a guide had found the July skill in the project and read the start of it.
- Both desk judges named the same worst fault in the page made with our text: the list snapped shut when an enquiry
  left, 99 pixels in one frame. The line on lists is there for that. A page built afterwards with that line, in its
  first wording, slides its rows 103 pixels in about 130 ms. A press 40 ms into the slide opened the next enquiry
  within 16 ms, three times out of three; an undo halfway turned the slide round without a jump; and with reduced
  motion nothing slid. That page was measured, not scored.
- Afterwards a reviewer held the text against the product's own screens, and three things were put right that no page has
  tried: the stamp on a changed status stays, a sheet slides in from its edge, and a full-width row is pressed less far
  than a button.

## How the block was tried

In the real program (2.1.354), against a pretend Neon on one computer. A stand-in for the model asked for each tool in
turn, and the command line allowed all of them, so that only the settings file could stop a call.

| Rules in the file | `delete_branch` | `delete_snapshot` | `call_api` | list and create |
|---|---|---|---|---|
| As it was | got through | got through | got through | got through |
| The two delete tools | refused | refused | got through | got through |
| All three | refused | refused | refused | got through |

A rule for `call_api`'s `DELETE` alone isn't possible: in a settings file, Claude Code skips a rule with parentheses for
a connected tool.

## Limits

- An expiry date, a shorter backup schedule or another program can still make a copy go. `AGENTS.md` closes those ways by
  rule, not by lock.
- Nobody has restored production in place, or finalized a restore, here. Those steps, and the facts about passwords and
  expiry dates, are from Neon's own pages, read on 22 December 2026.
- A chat takes the settings of the folder it starts in. In a checkout that is behind, none of these rules are there.
- Whether the eight lines give better screens than no guide at all isn't shown beyond the hint above.
- A comment in `FindPalette.css` and the design record of Find still name `emil-design-eng` as a source, and the platform
  research of September cites `review-animations`. They were right when they were written, and a change to the stylesheet
  would start a release of the web app.
