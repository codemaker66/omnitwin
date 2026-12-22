// ---------------------------------------------------------------------------
// device-answer — how long a page waits for the device's own store
//
// Work done on the floor is written to the device before it is sent, so that a
// page closed while it travels leaves it for the next sync. The store that
// keeps it (idb-cache.ts) can refuse a write, and the page then says so. It can
// also never answer: a write that neither commits nor fails, a database that
// never opens (a browser can start with its store hung). Work that waited for
// that answer would never be sent, so every wait for the device ends here, at
// one of two limits, each counted from the person's press (a second try at
// keeping an issue, from when it is asked). What the device was asked is not
// called off: if it answers later, what it kept is cleared by its own id,
// unless it is still waiting to be sent.
// ---------------------------------------------------------------------------

/**
 * The longest a tick or an issue waits for the device to keep it before it is
 * sent. A healthy store answers in milliseconds, so the work is on the device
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
 * 10 seconds").
 */
export const DEVICE_WAIT_AFTER_FAILED_SEND_MS = 10_000;

/** What the device had said when a wait for it ended: its answer, or nothing. */
export type DeviceAnswer<T> = { readonly answered: true; readonly value: T } | { readonly answered: false };

/** Waits for what the device was asked, `ms` at the most. */
export async function answeredWithin<T>(asked: Promise<T>, ms: number): Promise<DeviceAnswer<T>> {
  let limit: ReturnType<typeof setTimeout> | undefined;
  const silence = new Promise<DeviceAnswer<T>>((resolve) => { limit = setTimeout(() => { resolve({ answered: false }); }, ms); });
  try {
    return await Promise.race([asked.then((value): DeviceAnswer<T> => ({ answered: true, value })), silence]);
  } finally {
    clearTimeout(limit);
  }
}
