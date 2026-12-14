# Venviewer — Claude Code entry point

@AGENTS.md

The imported file is the canonical project policy shared with other coding agents.
Follow its context routing; do not load the whole documentation tree at startup.

## Reasoning effort

Most steps of a task are reads, edits and commands, and every one of them takes longer at a higher level.
Run the main conversation at `high` for routine implementation and at `xhigh` for design, hard debugging
and changes across many files; ultracode runs it at `xhigh`. Put `max` where depth decides the outcome:
in workflows, give `effort: 'max'` to the agents that judge competing designs, adversarially review or
verify findings, and make the final check before a push to master; outside workflows, hand those steps to
the `deep-reviewer` subagent (`.claude/agents/deep-reviewer.md`), which always runs at `max`. Leave
mechanical stages at the inherited level or lower, and say in reports which steps ran at `max`. A session
that finds itself at `max` for routine work says so in its report, so that the level can be lowered.

## Asking Blake

When you need a decision or information from Blake, ask with the question form (`AskUserQuestion`), so
Blake can click an answer: one option per answer, your recommendation first, never a list of questions in
prose. Ask only what blocks the work now; every roadmap question already has a recommended default to
work from.
