# T-973: the reply alarm's look-again case and the 65,537-splat sort case no longer fail under load

- Status: in review. Test-only pull request.
- Impact: 1. Effort: under a day. Dependencies: none.
- Source: the T-798 lab ran the web suite under load on hosted runners, three processes each running a third of it
  beside a fourth running the Diary board's file, and kept every failing round's log. Two cases failed that are not
  merely slow files. "matches the complete stable permutation for 65537 seeded splats across camera changes" in
  `native-cpu-kernel-direct.test.ts` ran past its 20 second limit seven times. "reads again when the desk is looked at
  after a while, not when it was just read" in `use-reply-alarm.test.ts` failed twice, at line 119, with
  `expected "vi.fn()" to be called 2 times, but got 1 times`.

## Cause

### The sort case

- It is not the sort. The kernel and the addon's reference sort are one loop over 65,537 splats each, and five cameras
  make five of each. What the case spends is its checks. `toEqual` takes a typed array through its deep-equality walk,
  which visits every entry twice (its values, then a copy of its entries), and the case compared the 196,611 positions
  and the 65,537 places of the order five times over. The permutation check made two `expect` calls for each of 65,537
  entries. Under load that cost passed 20 seconds.
- By reading the assertion library's source, and a small probe of that library alone on a desktop (the deep-equality
  walk on the positions took 0.7 seconds and on the order 0.2 seconds; the same comparisons by plain loop took 2
  milliseconds and 1 millisecond). The pull request's description has the runs on hosted runners.

### The reply alarm case

- The cause is in the test; the hook is right. The case sent the browser's visibility change outside `act`. React
  answers an update made there on a scheduler turn of its own, and `await act(...)` waits only for the work in its own
  queue plus one turn of its own. The scheduler gives its turn up before running anything when it has held the thread
  for more than 5 milliseconds, which a busy machine makes it do, and act's turn then comes first: the check sees the
  one read already made, not the second the hook is about to ask for. In a browser nothing waits for that turn, and the
  hook reads when the desk is looked at again after a while, as the case says, so no one sees a wrong thing. Read from
  the sources of React's act and scheduler; the failing runs show only the line and the message.
- With the event sent inside `act` the read is made before the step returns, and then a second thing in the file
  shows. Vitest here has no globals, so nothing unmounts the hooks of earlier cases, and each keeps its listener on the
  page. They answered a later visibility change only after the case had moved on. Inside `act` they answer at once,
  and the case that closes the desk, which expects exactly one read, would find more. Each case now unmounts its hooks.

## What has changed

- `native-cpu-kernel-direct.test.ts`: the orders and the positions are compared by a plain loop that names the first
  entry that differs, and the permutation check is one loop with one assertion. Every splat count, the five cameras
  with their alternating near depths (0.1 and -1600), the complete order compared with the addon's, the positions
  checked untouched after each sort, and the permutation check are kept. No limit is touched.
- `use-reply-alarm.test.ts`: the visibility change is sent inside `act`, each case unmounts its hooks when it ends, and
  the steps of the look-again case are in one function that two cases run: as before, and with React's scheduler giving
  up its turn at once (every look at the clock says 6 milliseconds have passed).
- No product code changes.

## The other files that ran past a limit only with four processes on four cores

The same lab, with four processes on four cores, also ran past a limit in six files. They are listed here and not
changed. The limit is the suite's 20 seconds a test, or 10 seconds for a hook. A file that runs within twice its limit
on a normal run would be taken up as its own task; the pull request's description has each file's time on a normal
hosted run, every test's and the file's total.

| File | Limit that was passed |
|---|---|
| `components/auth/__tests__/GuardedPagePreload.test.tsx` | 10 seconds, the hook that starts at line 155 |
| `components/grand-hall/__tests__/hall-beyond.test.ts` | 20 seconds a test |
| `components/grand-hall/__tests__/hall-doors.test.ts` | 20 seconds a test |
| `components/editor/cockpit/__tests__/CostsLensPanel.test.tsx` | 20 seconds a test |
| `components/grand-hall/__tests__/hall-geometry.test.ts` | 20 seconds a test |
| `__tests__/activity-convention.test.ts` | 20 seconds a test |

## Checked

- The pull request's description lists the runs, with their figures: the reply alarm's case before the change failing
  when the scheduler takes its turn late, and the changed file passing it; the same case failing with the visibility
  change sent outside `act` again; three faults in the hook and two in the test file each failing it; each file 30
  times on its own and 30 times beside the load; the sort's case before and after, alone and under the load, with
  median and slowest times and its time under a limit lowered to two seconds; six faults in the sort each failing the
  changed case and the old one, two of them (a splat past 65,536 left out, a place written as 16 bits) that only a
  count above 65,536 shows; the six other files each alone; the web suite's two halves; and the web package's
  typecheck and lint.
