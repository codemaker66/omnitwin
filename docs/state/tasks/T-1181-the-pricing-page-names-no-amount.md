# T-1181: the pricing page names no amount

- Status: in review, in the pull request that adds this file. Web and documents. No migration. It owes no check on the graphics card.
- Impact: 2. Effort: small. Dependencies: none.
- Source: the owner's request of 24 December 2026 to find what is inconsistent or no longer needed, and the owner's own yes of 1 January 2027.

## What was wrong

`/pricing` is closed to everybody but Venviewer's administrators, but its code is public, and so are the papers beside it. None of them is a place for an amount.

## What changed

- `PricingPage.tsx`: the plan keeps its name and its list and says "Price on request". The switch between a month and a year has nothing left to change, so it is gone, and so is "Most popular". Add-ons and scans keep their names and descriptions. The bundle was nothing but a price, so it is gone.
- The same page's foot takes its year from the calendar, as the public pages do since T-1178.
- The note for everybody else calls it "the draft page".
- `docs/plan/18-SHIP-FRIDAY-ULTRA-PLAN-2026-09-14.md`, `docs/research/2026-10-16-every-role-upgrades.md` and `docs/design/platform-2026-09-26/audits.json`: they name no amount either.
- `docs/design/platform-2026-09-26/sweep/pricing.webp`, an old picture of the page that nothing uses, is gone.

What the services we use cost, what others charge for their products and the venue's own rates stay.

## Held by

- `pricing-dead-end.test.tsx`: the page names no amount, no saving and no price a month, and neither does its code.
- `public-acquisition-visual-performance.spec.ts`: the page's pictures on a computer and on a phone, drawn anew.

## Checked

- **In a browser**, as an administrator and as a visitor, on two sizes of phone, a tablet and a computer: no amount anywhere, nothing wider than the screen, no error ([53155781266](https://github.com/codemaker66/omnitwin/actions/runs/53155781266)). The page's two Linux pictures were drawn there, looked at, and then held three times; the other browser cases that open the page are green.
- **Its two Windows pictures** were drawn on a Windows computer with the same page, looked at, and then held three times.
- **The page test fails for what it is there for:** an amount planted in five places, one at a time, each noticed ([53138386502](https://github.com/codemaker66/omnitwin/actions/runs/53138386502)).
- **The whole web package's** types and lint, 11,981 page tests, and 498 browser cases there and counted ([53155785195](https://github.com/codemaker66/omnitwin/actions/runs/53155785195)).
- **Not tried:** a real administrator's sign-in, a real phone, a screen reader.

## Left

- The answers under "Questions, answered." still speak of monthly and yearly plans: how somebody leaves a plan is not an amount, and it is the owner's to decide.
