# T-1148: three parts of the server that no page asks for

- Status: In review: the first of three small requests under this number, the second AI service. The other two wait for their conditions.
- Impact: 1. Effort: small. Dependencies: none for the first. No migration and no table; no web address of the API changes, and with `anthropic` set nothing that a person sees.
- Source: the reading of the whole code from 24 to 26 December 2026, and the owner's answer of 28 December to "Server parts no page asks for. I'd take out
  three: a second AI service nobody runs, a look-up for plan addresses, and the bridges for pages opened before 23 December (1,700 lines)": "Take them out
  (Recommended)".

## The three, and what each waits for

| Part | What it is | State |
| --- | --- | --- |
| 1. A second AI service | the API could ask a service at an address of one's own for its drafts, in a form of its own, instead of Anthropic | this request |
| 2. The look-up of a plan's address (`GET /layouts/resolve`) | says which plan a short code or an old address means | waits: the new planner doesn't need it, and requests that wait for their landing still use it in tests |
| 3. The bridges for pages opened before 23 December | what the API still answers for a page that was loaded before that day and never again | waits: only once the screens at the hall have been loaded again |

## 1. The second AI service

**What it was.** `AI_ASSISTANT_PROVIDER` names who writes the drafts. With `anthropic` the API calls Claude. With any other name it sent
`{ model, useCase, prompt, context }` to the address in `AI_ASSISTANT_BASE_URL` and took `{ text }` back (`HttpAIGenerationAdapter`). It could write a draft and could
not read an event brief. It reported no use, so each call was charged at the highest rates of the price table, and its row was marked as an estimate.

**Why it was idle.** The repository holds no other side of it, and only tests name another provider. `docs/operations/ai-pilot-switch-on.md` gives `anthropic` for
the pilot. Nobody read the live setting for this change. STILL TO COME: who of the hall's staff saw, signed in, the button "Read the brief" on /event-architect, and when. What it says then: On DATE, before the landing, somebody of the hall's staff who was signed in saw the button "Read the brief" on `/event-architect`. The page draws it only when the server names `anthropic`. With the code before it, a server with AI on, another name and no address does not start either.
If the setting ever says something else, the drafts are off and the log says why. A manager of Trades Hall who is signed in can look again after the landing:
`GET /ai/status?feature=proposal_draft` must answer `configured: true` and `provider: "anthropic"`.

**What went:** 20 files, 147 lines in and 520 out, 373 fewer.

- In `services/ai-assistant.ts` the adapter, the shape of its answer, the text that joined rules and data for it alone (`buildAIDraftPrompt`, the field `prompt`
  of `AIGenerationInput`), and `createAIStructuredGenerationAdapterFromEnv`, which only told the two providers apart. The one function that is left answers for
  drafts and for event briefs.
- In `services/ai-usage.ts` the price of a call that reports no use, its row and its line in the log (`ai_usage_estimated`). In `services/ai-access.ts` its word for
  "out of credit". In `env.ts` the rule that such a provider needs an address.
- In the tests the cases that called only it: as the runner counts them eight went, eight came and three ask their question without the other service now (`ai-usage` 32 to 30, `anthropic-draft-adapter` 29 to 26,
  `ai-usage-postgres` 18 to 17, `env` 76 to 80, `event-brief-drafts-route` 35 to 37).

**What the API does now with another name in that setting.** It starts, and the drafts are off. `/ai/status` says "AI drafts are off: the only provider this service
can call is anthropic.", and with AI switched on the log says at the start that the name is not exactly `anthropic` (a capital or a space too many is enough). Before, the API called
the address, or refused to start when none was set. A model without a price leaves the drafts off too, as before; `/ai/status` says so, the log does not. A mistyped name therefore doesn't stop a release, sends nothing
anywhere, and can be found in the log. An empty name, or one of more than 80 characters, still stops the server, as before.

**What stays.**

- `AI_ASSISTANT_BASE_URL`: the Anthropic provider takes it too. No test in the repository sets it there; the hosted check below does.
- Rows of the ledger that say `priced: "estimate"`, should there be any, stay readable: the shared type keeps the word. The column for a provider's name keeps its width.
- The guards of a call: which venue and which draft may use AI, the month's allowance, what happens when the account is out of credit, what is kept out of a
  request. Two cases that had tested the first of them through the other service test it through Anthropic's now. One rule had its only test there: the allowance in
  memory, which two evaluation scripts use, counts what earlier calls cost, and a call that just fits is let through. It has a case of its own.
- The main switch: `AI_ASSISTANT_ENABLED=false` turns everything off, whatever else is set, as the runbook says. Its case had set neither a model nor a key, so nothing
  would have noticed the switch itself failing; it sets both now.
- The way by which event briefs get their provider from the server's settings. No test had asked it, so two rows do now: `anthropic` on, another name off.

## Checks

- The real server was started on a hosted machine, before this change and after it, with a made-up key and a stand-in at the place of the AI service.
  With `anthropic` it sent one request, the same to the letter before and after, and its words became the draft; event briefs were on. With another name, with an
  address and without one, it started, `/ai/status` said that drafts were off and why, a draft was refused with the same sentence, event briefs were off, and
  nothing was sent to anybody. Before, the draft went to the address, and without one the server refused to start and named the setting.
- Eleven faults were put in on purpose, one at a time. Each time a test turned red.
- On hosted Linux machines, on a state that held the steps of the clear-up that were ready before this one (T-1132 parts A to D, T-1135 to T-1139, T-1141, T-1142
  and T-1146): the whole suite of the API (7,555 cases, none failed; the 107 suites that need a real PostgreSQL ran every case), the three gates with a database of
  their own, the types and the lint of every package, and `scripts/check.sh` (in the API 235 files with 4,167 cases).
- Two lines of a test came after those hosted runs: the main switch turns the drafts off although a model and a key are set, and a capital or a space in the name does too.
  That file (30 cases) and its lint were run again.
- The real AI service was not asked.

## 2. The look-up of a plan's address: what is known

Not part of this request. `GET /plans/:ref` (T-925) opens a plan by its id or its short code, and the new planner will use that one: its builders said on 29 December
that they do not need the look-up. No code outside `packages/api` calls `GET /layouts/resolve` on master. Three database suites ask it: `plan-load` (both find the
same plan and share one limit), `plan-new` (a new plan is found by its code and by its id) and `guest-plan-privacy` (guessing codes is limited). Requests of the new
planner that are ready change the first. So it stays until those have landed.

## 3. The bridges for pages opened before 23 December: what is known

Not part of this request. They go only when somebody has seen that the screens at the hall were loaded again after 23 December. That is a fact from the hall, not
from the code; who saw it and when belongs here.
