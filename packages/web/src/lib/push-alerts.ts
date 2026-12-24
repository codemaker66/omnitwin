import { getVapidPublicKey, listMyPushSubscriptions, removePushSubscription, savePushSubscription, type PushDeviceKind } from "../api/push.js";
import { browserPush, type PushBrowser, type PushRegistrationLike, type PushSubscriptionLike } from "./push-worker.js";

// The browser surface and the worker registration live in push-worker.ts (no
// API import, so the entry script may load it); re-exported here for callers.
export { PUSH_WORKER_PATH, browserPush, registerPushWorker, type PushBrowser, type PushRegistrationLike, type PushSubscriptionLike } from "./push-worker.js";

// ---------------------------------------------------------------------------
// Alerts on this device (goal 19 S7, D8). One subscription per browser, saved
// against the signed-in person at their venue, for three events only: a
// request landed for you, a request escalated to you, a reply to your
// request. The browser owns the permission; the server owns the key.
//
// States, in the words the switch shows:
//   unsupported  no service worker or push here (an iPhone before the app is
//                installed from Share → Add to Home Screen)
//   off-server   the server has no VAPID key yet
//   denied       the person blocked notifications for this site
//   off          nothing subscribed on this device, or the browser's
//                subscription is saved against somebody else (a shared PC)
//   on           this device is subscribed, for the person signed in
//
// Signing out attempts to forget the device on both sides and closes the
// alerts it still shows, so the next person at the same screen is not shown
// what was meant for the last until they switch it on. Each step is tried
// once, within a short limit; none is confirmed.
// ---------------------------------------------------------------------------

/** "not-chosen": the browser's question was put away without an answer, so
 *  alerts are off and nothing is blocked. */
export type PushAlertsState = "unsupported" | "off-server" | "denied" | "not-chosen" | "off" | "on";

function keyBytes(base64Url: string): Uint8Array {
  const padded = `${base64Url}${"=".repeat((4 - (base64Url.length % 4)) % 4)}`.replace(/-/gu, "+").replace(/_/gu, "/");
  const raw = atob(padded);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

async function currentSubscription(browser: PushBrowser): Promise<PushSubscriptionLike | null> {
  if (!browser.pushSupported || browser.serviceWorker === undefined) return null;
  const registration = await browser.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

/** What this device says right now, without asking anything of the person.
 *  "On" means the browser's subscription is saved against the person signed
 *  in: a subscription somebody else left on this screen reads as off. When
 *  the server cannot be asked, the browser's word stands. */
export async function readPushAlertsState(browser: PushBrowser = browserPush()): Promise<PushAlertsState> {
  if (!browser.pushSupported) return "unsupported";
  if (browser.permission() === "denied") return "denied";
  const subscription = await currentSubscription(browser);
  if (subscription === null) return "off";
  try {
    const mine = await listMyPushSubscriptions();
    return mine.some((row) => row.endpoint === subscription.endpoint) ? "on" : "off";
  } catch {
    return "on";
  }
}

const SIGN_OUT_FORGET_MS = 1500;

function stillTheSamePerson(): boolean { return true; }

/** Closes the alerts this device still shows: a reply's opening words can sit
 *  on a shared screen long after the person who was sent them has gone. */
async function closeShownAlerts(registration: PushRegistrationLike): Promise<void> {
  const shown = await registration.getNotifications?.() ?? [];
  for (const notice of shown) notice.close();
}

/** Runs the sign-out once this device's alerts are forgotten; where push is
 *  unsupported there is nothing to forget and the sign-out runs at once.
 *  `stillLeaving` says whether the person who chose to leave is still the
 *  one signed in here (leave-device.ts). */
export function forgetPushAlertsThen(
  then: () => void,
  browser: PushBrowser = browserPush(),
  stillLeaving: () => boolean = stillTheSamePerson,
): void {
  if (!browser.pushSupported || browser.serviceWorker === undefined) {
    then();
    return;
  }
  void forgetPushAlertsOnSignOut(browser, stillLeaving).finally(then);
}

/** On sign-out: the server forgets this device and the browser drops the
 *  subscription, each on its own; neither failing, nor taking long, holds
 *  the sign-out up. Reading the subscription is inside the same limit: the
 *  browser's `ready` waits for an active worker and never rejects, so where
 *  none could be registered it would hold the sign-out for good.
 *
 *  Past the limit the sign-out has gone ahead and the next person may sign
 *  in, so a subscription found later is left alone: the request to forget it
 *  would carry their token, and the subscription may be theirs. The same holds
 *  once `stillLeaving` says another person is signed in. Removal is attempted,
 *  not confirmed: a server or browser that fails is not asked again. */
export async function forgetPushAlertsOnSignOut(
  browser: PushBrowser = browserPush(),
  stillLeaving: () => boolean = stillTheSamePerson,
): Promise<void> {
  let expired = false;
  // Asked again after each wait: the limit can pass, and another person can
  // sign in, while the browser is answering.
  const overtaken = (): boolean => expired || !stillLeaving();
  const forget = async (): Promise<void> => {
    if (!browser.pushSupported || browser.serviceWorker === undefined) return;
    const registration = await browser.serviceWorker.ready;
    if (overtaken()) return;
    const subscription = await registration.pushManager.getSubscription();
    if (overtaken()) return;
    await Promise.allSettled([
      closeShownAlerts(registration),
      ...(subscription === null ? [] : [removePushSubscription(subscription.endpoint), subscription.unsubscribe()]),
    ]);
  };
  const deadline = new Promise<void>((resolve) => {
    setTimeout(() => { expired = true; resolve(); }, SIGN_OUT_FORGET_MS);
  });
  await Promise.race([forget().catch(() => undefined), deadline]);
}

/** The press that turns alerts on: asks the browser, subscribes with the
 *  server's key and saves the subscription. Each state is one plain word. */
export async function subscribeThisDevice(
  venueId: string,
  deviceKind: PushDeviceKind,
  browser: PushBrowser = browserPush(),
): Promise<PushAlertsState> {
  if (!browser.pushSupported || browser.serviceWorker === undefined) return "unsupported";
  const publicKey = await getVapidPublicKey();
  if (publicKey === null) return "off-server";
  const permission = browser.permission() === "granted" ? "granted" : await browser.requestPermission();
  if (permission === "default") return "not-chosen";
  if (permission !== "granted") return "denied";
  const registration = await browser.serviceWorker.ready;
  const subscription = (await registration.pushManager.getSubscription())
    ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  const json = subscription.toJSON();
  const p256dh = json.keys?.["p256dh"];
  const auth = json.keys?.["auth"];
  if (json.endpoint === undefined || p256dh === undefined || auth === undefined) {
    throw new Error("The browser gave no usable subscription");
  }
  await savePushSubscription({ venueId, endpoint: json.endpoint, keys: { p256dh, auth }, deviceKind, userAgent: browser.userAgent.slice(0, 300) });
  return "on";
}

export async function unsubscribeThisDevice(browser: PushBrowser = browserPush()): Promise<PushAlertsState> {
  const subscription = await currentSubscription(browser);
  if (subscription === null) return browser.pushSupported ? "off" : "unsupported";
  // The server first, so a device that cannot unsubscribe locally is at
  // least never sent to again.
  await removePushSubscription(subscription.endpoint);
  await subscription.unsubscribe();
  return "off";
}
