#!/usr/bin/env bash
# A save's answer lost on the way back, as a person meets it, on the live stack: the planner's save reaches the
# server and is stored, the browser's own routing drops the answer, and the planner goes on. Six stories: alone and
# left to itself; alone, then the next autosave; alone, then a reload at once; three tables, one moved and one taken
# away since; beside a colleague who works on; the connection dropped with the answer, and back. Each reads what is
# stored and what each screen shows at every step, and counts pieces standing twice. Each tells every step before
# it is judged. Uses only what every version has (the stores the page serves, the database), so it runs on any tree.
set -u
. .audit-lab/lib.sh
. .audit-lab/stack-steps.sh

stack_up_or_stop

lab_note "a lost answer, six stories (each judged on its own; one finding never stops the next)"
lab_probe zz-lab-live-stack.ts packages/web/e2e/zz-lab-live-stack.ts
lab_probe zz-lab-lost-answer.spec.ts packages/web/e2e/zz-lab-lost-answer.spec.ts
lab_step lost-answer-stories - . bash .audit-lab/run-browsers.sh lost-answer-stories e2e/zz-lab-lost-answer.spec.ts
notes_to_table lost-answer.txt "the stories wrote nothing to notes/lost-answer.txt: read logs/$LAB_CHAIN-lost-answer-stories.log"
