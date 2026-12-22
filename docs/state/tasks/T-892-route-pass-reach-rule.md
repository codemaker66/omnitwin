# T-892: the production route pass applies the house rule for a control no person can reach

- Status: done. Merged as #650, 16 December 2026.
- Impact: 2. Effort: half a day. Dependencies: none.
- Source: T-762's proof runs of the production receipt, 16 December 2026.

## What happened

The production route pass (`e2e/production-live-route-pass.spec.ts`) failed on the live front door with "visible enabled
control has no accessible or visible name", selector `input`. The control is the enquiry form's hidden field against
scripts (`EnquiryTrapField`, 14 November): out of the tab order, inside a box hidden from assistive technology, drawn
off the page, and given no label on purpose, because a label is what autofill reads.

On 16 November the two browser audits gained the rule that passes over such a control, and moved their readers into
`src/test/in-page-controls.ts`, where unit cases pin the rule. The production route pass kept its own copy of a reader,
so the rule never reached it. Its browser pass last ran on the default branch on 8 November, before the hidden field
existed, so nothing showed the gap until 16 December.

## What has changed

- The route pass's reader moves into `src/test/in-page-controls.ts`, line for line, as `controlContractInPage`, and
  the spec hands it to the page as the other two audits do.
- It passes over a control only when all three hold: an aria-hidden ancestor, out of the tab order, and drawn wholly
  left of or above the page. Any one alone is still reported.
- The unit cases in `src/__tests__/browser-audit-controls.test.tsx` now pin all three readers, with a new case for an
  unnamed field drawn on the page. Before the rule, the real hidden field's case failed with the live failure's own
  words; after it, every case passes.

## Decisions

- 16 December 2026, the release lead: the hidden field keeps no name. The audit follows the house rule; the front door
  does not change.

## End check

- 16 December 2026: after this and T-762's route pass folder change had both merged, two production receipt runs with the
  browser pass on read the deployed commit: 49822715250 (dispatched from the default branch) and 49823780216 (T-893's
  proof, reading the web's deployed commit). Each ran all five route pass cases green, with no retry, and kept the report.
  The release lead accepted both.
