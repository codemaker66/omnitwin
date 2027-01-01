// ---------------------------------------------------------------------------
// device-answer — how long a page waits for the device's own store
//
// Work done on the floor is written to the device before it is sent, so that a
// page closed while it travels leaves it for the next sync. The store that
// keeps it (idb-cache.ts) can refuse a write, and the page then says so. It can
// also never answer: a write that neither commits nor fails, a database that
// never opens (a browser can start with its store hung). Work that waited for
// that answer would never be sent. These waits end here, at one of two limits:
//
//   - a tap's on the sheet and an issue's on the board, before the send and
//     after a send that failed, counted from the person's press;
//   - the board's second try at keeping an issue, its setting aside of one that
//     was refused once its words had left the form, and the look-up by which its
//     sync asks whether an issue still waits, counted from when each is asked;
//   - the sheet's clearing of a tap the server has answered, and its look at
//     what the row held before one that was refused, counted the same way;
//   - the sheet's reading of its queue as it opens or reads the shared checks
//     again: they are shown, and the device's own laid over them if it answers.
//
// Others have no end: the rest of what a sync asks of the device on either
// page, and the keeping of a task status that could not be sent.
//
// What the device was asked is not called off: if it answers later, what it
// kept is cleared by its own id, unless it is still waiting to be sent.
// ---------------------------------------------------------------------------

/**
 * The longest a tick or an issue waits for the device to keep it before it is
 * sent, and a read of the shared checks for the ticks the device holds. A
 * healthy store answers in milliseconds, so the work is on the device
 * first, as it should be; one that has said nothing for a second is not waited
 * for, since the server may well take what the device does not.
 */
export const DEVICE_WAIT_BEFORE_SENDING_MS = 1_000;

/**
 * The longest a page waits for the device to keep work that could not be sent.
 * Nothing is lost by waiting now, and a store that is slow to wake may still
 * keep it; but until this ends the page says only that it is saving, so it ends
 * while the person is still there to do it again. Ten seconds is the beat the
 * event-day board already gives them for what it cannot do yet ("Trying every
 * 10 seconds"). The board's sync gives the device as long to say whether an
 * issue still waits.
 */
export const DEVICE_WAIT_AFTER_FAILED_SEND_MS = 10_000;

/**
 * How long one change's send may hold up the rest of a sync. A request can hang
 * for minutes on a hall's connection before the browser gives it up, and the
 * changes behind it wait for nobody. After this the sync goes on to them; the
 * slow one keeps its row and is settled by its own answer when that comes.
 */
export const SEND_HOLDS_SYNC_MS = 10_000;

/** What the device had said when a wait for it ended: its answer, or nothing. */
export type DeviceAnswer<T> = { readonly answered: true; readonly value: T } | { readonly answered: false };

/** Waits for what the device was asked, `ms` at the most. What it says after
 *  that is not in the answer: `heardByNow` looks once more. */
export async function answeredWithin<T>(asked: Promise<T>, ms: number): Promise<DeviceAnswer<T>> {
  let limit: ReturnType<typeof setTimeout> | undefined;
  const silence = new Promise<DeviceAnswer<T>>((resolve) => { limit = setTimeout(() => { resolve({ answered: false }); }, ms); });
  try {
    return await Promise.race([asked.then((value): DeviceAnswer<T> => ({ answered: true, value })), silence]);
  } finally {
    clearTimeout(limit);
  }
}

/**
 * What the device has said by now: by the end of a wait for it, or since. A
 * send can take far longer to fail than the wait lasted, and work the device
 * kept in between is kept: it is neither called unsaved nor cleared.
 */
export async function heardByNow<T>(asked: Promise<T>, waited: Promise<DeviceAnswer<T>>): Promise<DeviceAnswer<T>> {
  const answer = await waited;
  return answer.answered ? answer : answeredWithin(asked, 0);
}
