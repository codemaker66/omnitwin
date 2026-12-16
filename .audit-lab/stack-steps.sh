#!/usr/bin/env bash
# Audit lab: the live stack's part of a chain. Source it after lib.sh, from the repository root.
#   stack_up_or_stop        starts the stack as a step of its own; if it did not start, puts the reason in the table,
#                           prints it, and stops the chain (exit 1). Whatever happens, the stack is stopped when the
#                           chain ends, and its logs stay in $LAB_OUT/stack.
#   notes_to_table <file> <what to say when it is empty>
#                           each line a case wrote to $LAB_OUT/notes/<file>, as a line of the table.

stack_up_or_stop() {
  trap 'echo "-- the chain ends: stopping the stack"; bash .audit-lab/stack.sh down' EXIT
  lab_note "the live stack: a database of its own, migrated and seeded; the API in test mode; the development server; Chromium; one planner opened end to end"
  lab_step stack-up - . bash .audit-lab/stack.sh up
  local log="$LAB_OUT/logs/$LAB_CHAIN-stack-up.log" why
  grep -a -E '^(stack|    warm) \|' "$log" || true
  if [ ! -f "$LAB_OUT/stack/ready.env" ]; then
    why=$(grep -a -m 1 '^the stack did not start' "$log" || true)
    [ -n "$why" ] || why="the stack did not start and printed no reason: read logs/$LAB_CHAIN-stack-up.log and stack/"
    lab_note "$why. The chain stops here."
    echo "CHAIN STOPPED: $why"
    exit 1
  fi
}

notes_to_table() {
  local file="$LAB_OUT/notes/$1" line
  if [ -s "$file" ]; then
    while IFS= read -r line; do lab_note "$line"; done < "$file"
  else
    lab_note "$2"
  fi
}
