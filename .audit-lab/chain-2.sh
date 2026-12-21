#!/usr/bin/env bash
# The web suite under load, every round's log kept, until the time is up. Exits 0 when no round of any third failed.
set -u
. .audit-lab/lib.sh
mkdir -p "$LAB_OUT/notes"
lab_note "three processes each running one third of the web suite (the Diary board's file left out) in a loop, beside one running the Diary board's file in a loop, starting rounds for 24 minutes (the last ends by about 35); a round that fails keeps its whole log in notes/rounds; must exit 0 if none failed"
lab_step load-rounds - . bash .audit-lab/hunt.sh
lab_note "counts: $(cat "$LAB_OUT/notes/counts.txt" 2>/dev/null | tr '\n' ';')"
lab_note "failures: $(head -c 1500 "$LAB_OUT/notes/failures.txt" 2>/dev/null | tr '\n' ';')"
