# T-1097: the address of a live line answers every plain request with not found

- Status: In review.
- Impact: 3. Effort: an hour. Dependencies: none.
- Source: a reading of the two live lines during the 10x win hunt (10WH).

The API opens live lines on two addresses, `/ws/diary` and `/ws/configurations/:configId`. They open a line and do
nothing else. A plain `GET` to them was "not found" already; since this change a plain `HEAD` is as well
(`exposeHeadRoute: false` in the options of both routes, as `routes/configurations.ts` has it).

**For whoever adds a third live line:** give its route the same option, and its address to the list in
`packages/api/src/__tests__/ws/line-address.test.ts`.

Lines open, sign in, carry their messages and close as before. Nothing in this repository asks these addresses with
`HEAD`.
