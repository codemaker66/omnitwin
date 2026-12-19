# T-936: the Costs lens works a margin out as a margin

- Status: in review.
- Impact: 3. Effort: half a day. Dependencies: none.
- Source: a finding of the December 2026 review of the planner, taken by goal 22. In the staff cost scenario the
  percentage labelled Margin was added to the cost as a mark-up, so a 30% margin was shown as a total that carried 23%.

## What has changed

- `cockpit-cost-model.ts`: the total is the cost ÷ (1 − margin), to the nearest penny, and the margin amount is the
  total less the cost. £1,000 of cost at 20% is £1,250, of which £250 is a fifth; before, it was £1,200, a 16.7%
  margin. The price per cover is worked out from that total.
- At a margin of 100% no price leaves that margin, so the model gives no total, no margin amount and no price per
  cover, rather than an infinite or a negative figure. The lens already holds the field between 0 and 100.
- `CostsLensPanel.tsx`: at 100% the total reads "No total" with "At a 100% margin" under it; the subtotal stays. The
  margin field is marked invalid, and a line under it, which the field names as its description, reads "A margin of
  100% leaves none of the price to cover the cost, so there is no total. Enter a margin below 100." The same words
  are said once in the panel's polite live region, after the field's label. Any margin below 100 takes them away.
- Clients and visitors are unchanged: they see no example price and no margin.

## Decisions

- Margin, not mark-up, is what the lens means. The field, the line in the totals and the planner's other money
  (`estimatedMarginMinor` in revenue analytics, revenue less cost) all call it margin, and no record of the lens
  asks for a mark-up. So the sum changed and the label stayed.
- Nothing else repeats the scenario's total: the rates live only in the browser, and no export, summary or proposal
  reads them.

## Open

- Nothing for this task.
