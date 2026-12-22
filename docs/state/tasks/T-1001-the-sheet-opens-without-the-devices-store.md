# T-1001: the hallkeeper's sheet opens on a device whose own store never answers

- Status: built on its branch, on master with T-930 (#750) in it.
- Impact: 4. Effort: a day. Dependencies: T-930 (`packages/web/src/lib/device-answer.ts`).
- Source: found while T-930 was read before its push.

## What went wrong

The sheet keeps checks that could not be sent in the browser's own store, and asks it for them before it asks the
server for the shared ones. A browser can start with that store hung: it neither answers nor fails. The sheet waited for
it without end, so a hallkeeper on such a tablet had "Loading sheet…" and no sheet. "Reload checks" and the reading of a
colleague's checks every so often waited in the same way.

## What changes

- Each of the three waits ends after one second (`DEVICE_WAIT_BEFORE_SENDING_MS`), and the server's checks are shown.
- While the device has not answered, the sheet says that a check made there and not yet sent may be missing. What the
  device last said in that visit stands in for it, so a check already shown as waiting stays.
- When the device answers, its own waiting checks are laid over the shared ones. A row tapped in the meantime stays as it
  was tapped.
- A device that answers is asked before the server, as before, and nothing new is said.

File: `packages/web/src/pages/HallkeeperPage.tsx`.

## Checked

- `packages/web/src/pages/__tests__/HallkeeperPage.work-kept.test.tsx`, "a sheet opens though the device never answers":
  eight cases on the stand-in device.
- The hosted run's figures are added before the push.

## Open

- A sheet opened with no connection at all still cannot load: nothing of it is kept on the device.
- A device that answered once in a visit and then fell silent goes on showing what it last said. If a colleague clears
  one of those rows meanwhile, it stays checked here until the device answers.
