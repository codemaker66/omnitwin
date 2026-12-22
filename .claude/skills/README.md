# Project Skills

## Current operating precedence — 6 September 2026

Apply these skills as task-relevant guidance under the current user request and
root `AGENTS.md` (imported by `CLAUDE.md`). Reading a skill while carrying out an existing request does not
require a greeting-only response or another prompt. Prescribed review formats and
general motion heuristics yield to the requested deliverable, shared Activity
convention, accessibility and current founder brief; use judgment and rendered
evidence. `review-animations` remains user-invoked only. Vendored skill content and
license notices are preserved, apart from the local changes listed below; actual
discovery depends on the host's capabilities.

## Emil Kowalski design-engineering skills (vendored)

Source: https://github.com/emilkowalski/skills
Vendored at commit `82d613b` (2026-12-17). License: MIT — see `LICENSE-emilkowalski-skills`.

| Skill | What it does | Invocation |
| --- | --- | --- |
| `emil-design-eng` | The main skill: animation decision framework (should it animate / purpose / easing / duration), spring config, component polish principles, GPU performance rules, a11y | Auto-discoverable |
| `review-animations` | Strict motion-code review against ten non-negotiable standards; `STANDARDS.md` holds the full rule catalog | **User-invoked only** (`disable-model-invocation: true`) |
| `apple-design` | Apple WWDC fluid-interface principles (response, 1:1 tracking, interruptibility, momentum) translated to web | Auto-discoverable |
| `animation-vocabulary` | Reverse-lookup glossary: vague description of a motion effect → its precise name | Auto-discoverable |

To update: re-clone the repo, re-copy the four skill directories plus LICENSE, and make
these local changes again:

- `--ease-out` and `--ease-in-out` are written `--house-ease-out` and
  `--house-ease-in-out`, the names in `packages/web/src/styles/house-tokens.css`. With the
  maker's names, an example copied into our styles does not move at all.
- Pointers to two of the maker's skills that are not kept here (`choreograph`,
  `animation-performance`) are left out.

### Project motion feedback

Where Emil's rules touch existing project feedback, **project feedback wins**:

- The libraries in the examples (Motion, Base UI, Sonner, Vaul) are not installed, and an
  example is no reason to add one. Nothing here sets `--transform-origin` or
  `--ease-drawer` either: a menu with the first grows from its centre, the fault the skill
  warns about, and a transition with the second does not run. Write the origin and the curve
  out.
- `prefers-reduced-motion`: Emil says honor it (gentler, not zero). Blake's standing rule:
  never gate pointer-following visuals behind it; it froze the spotlight reveal once.
  Reconcile as: reduce *movement*, never disable cursor-tracking entirely.
- Emil's "UI under 300ms" applies to planner/cockpit UI. The landing-page dramaturgy
  (Rite / Living Hall) is marketing/explanatory motion, which Emil's own framework
  exempts from the 300ms budget.
- Springs over tweens for object animation, with the presets in
  `packages/web/src/lib/springs.ts`. This agrees with Emil's spring guidance.
