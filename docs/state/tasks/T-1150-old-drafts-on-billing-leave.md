# T-1150: old drafts on billing leave the documents, and no step asks for a key

- Status: In review, in the pull request that adds this file.
- Impact: 1. Effort: small. Dependencies: none. Documents only: nothing that is built, tested or deployed changes.
- Source: the whole-project pass of 24 December 2026 and the owner's answer of 29 December.

## Billing

What customers pay is the owner's to set, and this repository is not the place for it. Three documents held old drafts that disagreed with each
other; none was signed off when it was written. They are out, and the owner has them.

| Document | What went |
| --- | --- |
| `docs/PRODUCTION.md` | Phase 8, whole; two example amounts in step 1.10 |
| `docs/plan/00-MASTER-PLAN.md` | the amounts in section 6; the shape of the offer stays |
| `docs/superpowers/specs/2026-11-13-platform-plan-design.md` | the amounts in "The price"; what it should do stays |

No other document points at Phase 8: the table of contents lost its line for it in April. What the services we use cost, and what others charge for
their products, stays.

## Keys

`docs/PRODUCTION.md` says at its top that a secret never goes through a chat, and five of its steps still asked for one there. They now say where the
owner sets it: the sign-in service's keys (1.5), the picture store's (1.7), the database's address (1.8 and 3.3), Stripe's (1.10), Grafana's (1.12).
What Sentry (1.9) and PostHog (1.14) hand out is no secret; it is set in the same places. Two sentences that still spoke of a token or of keys sent in
a chat (1.2 and the start of Phase 3) say so no longer.

Step 1.10 asked for a live Stripe key, with which the API does not start, and named a setting and events that nothing reads. It now names the three
settings and the seven events that the deposits use, and the test key ([deposits](../../engineering/deposits-and-signatures.md)).
