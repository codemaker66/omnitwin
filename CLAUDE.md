# Venviewer: Claude Code entry point

@AGENTS.md

## Asking Blake

When only Blake can decide, ask with the question form (`AskUserQuestion`) so that he can click an answer: your recommendation first, never a list of questions in prose. The form stops the chat until he answers, so first start everything that doesn't depend on it. An open question in [the roadmap](docs/design/platform-2026-09-26/roadmap.md) already has a recommended default: work from it.

## Reasoning effort

Work at `high`, and at `xhigh` for design, hard debugging and changes across many files. `max` is for the few points where depth decides the outcome: judging between designs, checking a serious finding, the last look before a large or risky release. The `deep-reviewer` subagent always runs at it. A session that finds itself at `max` for routine work says so in its report, so that the level can be lowered.
