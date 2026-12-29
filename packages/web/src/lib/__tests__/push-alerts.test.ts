import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetPushAlertsOnSignOut, forgetPushAlertsThen, readPushAlertsState, subscribeThisDevice, unsubscribeThisDevice,
} from "../push-alerts.js";
import { registerPushWorker, type PushBrowser, type PushRegistrationLike, type PushSubscriptionLike } from "../push-worker.js";

const mocks = vi.hoisted(() => ({
  getVapidPublicKey: vi.fn(),
  savePushSubscription: vi.fn(),
  removePushSubscription: vi.fn(),
  listMyPushSubscriptions: vi.fn(),
}));

vi.mock("../../api/push.js", () => ({
  getVapidPublicKey: mocks.getVapidPublicKey,
  savePushSubscription: mocks.savePushSubscription,
  removePushSubscription: mocks.removePushSubscription,
  listMyPushSubscriptions: mocks.listMyPushSubscriptions,
}));

const VENUE = "00000000-0000-4000-8000-000000008001";
// A VAPID public key is url-safe base64 of 65 bytes; this one is synthetic.
const PUBLIC_KEY = "BA".padEnd(87, "A");
const ENDPOINT = "https://push.example.test/dev-1";

function subscriptionFixture(unsubscribe: () => Promise<boolean> = () => Promise.resolve(true)): PushSubscriptionLike {
  return { endpoint: ENDPOINT, toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: "p", auth: "a" } }), unsubscribe };
}

function fakeBrowser(options: {
  readonly supported?: boolean;
  readonly permission?: NotificationPermission;
  readonly askAnswer?: NotificationPermission;
  readonly existing?: PushSubscriptionLike | null;
}): { readonly browser: PushBrowser; readonly subscribe: ReturnType<typeof vi.fn>; readonly register: ReturnType<typeof vi.fn> } {
  const subscribe = vi.fn().mockResolvedValue(subscriptionFixture());
  const register = vi.fn().mockResolvedValue(undefined);
  const registration: PushRegistrationLike = {
    pushManager: {
      getSubscription: () => Promise.resolve(options.existing ?? null),
      subscribe: (init: PushSubscriptionOptionsInit) => subscribe(init) as Promise<PushSubscriptionLike>,
    },
  };
  const browser: PushBrowser = {
    serviceWorker: options.supported === false ? undefined : {
      register: (path: string) => register(path) as Promise<unknown>,
      ready: Promise.resolve(registration),
    },
    pushSupported: options.supported !== false,
    permission: () => options.permission ?? "default",
    requestPermission: () => Promise.resolve(options.askAnswer ?? "granted"),
    userAgent: "Test/1.0",
  };
  return { browser, subscribe, register };
}

beforeEach(() => {
  mocks.getVapidPublicKey.mockReset();
  mocks.savePushSubscription.mockReset();
  mocks.removePushSubscription.mockReset();
  mocks.listMyPushSubscriptions.mockReset();
  mocks.listMyPushSubscriptions.mockResolvedValue([{ id: "s-1", endpoint: ENDPOINT, deviceKind: "phone", venueId: VENUE, createdAt: "2026-10-17T10:00:00.000Z" }]);
  mocks.getVapidPublicKey.mockResolvedValue(PUBLIC_KEY);
  mocks.savePushSubscription.mockResolvedValue({ id: "s-1", deviceKind: "phone", createdAt: "2026-10-17T10:00:00.000Z" });
  mocks.removePushSubscription.mockResolvedValue(undefined);
});

describe("alerts on this device", () => {
  it("reads unsupported, denied, off and on without asking the person anything", async () => {
    expect(await readPushAlertsState(fakeBrowser({ supported: false }).browser)).toBe("unsupported");
    expect(await readPushAlertsState(fakeBrowser({ permission: "denied" }).browser)).toBe("denied");
    expect(await readPushAlertsState(fakeBrowser({}).browser)).toBe("off");
    expect(await readPushAlertsState(fakeBrowser({ existing: subscriptionFixture() }).browser)).toBe("on");
  });

  it("a subscription somebody else left on a shared screen reads as off; an unreachable server leaves the browser's word", async () => {
    const { browser } = fakeBrowser({ existing: subscriptionFixture() });
    mocks.listMyPushSubscriptions.mockResolvedValue([]);
    expect(await readPushAlertsState(browser)).toBe("off");
    mocks.listMyPushSubscriptions.mockRejectedValue(new Error("offline"));
    expect(await readPushAlertsState(browser)).toBe("on");
  });

  it("tells a question that was put away from one that was refused", async () => {
    const putAway = fakeBrowser({ askAnswer: "default" });
    expect(await subscribeThisDevice(VENUE, "phone", putAway.browser)).toBe("not-chosen");
    expect(putAway.subscribe).not.toHaveBeenCalled();
    expect(await subscribeThisDevice(VENUE, "phone", fakeBrowser({ askAnswer: "denied" }).browser)).toBe("denied");
  });

  it("signing out forgets the device on both sides, and never holds the sign-out up for long", async () => {
    const unsubscribe = vi.fn().mockResolvedValue(true);
    await forgetPushAlertsOnSignOut(fakeBrowser({ existing: subscriptionFixture(unsubscribe) }).browser);
    expect(mocks.removePushSubscription).toHaveBeenCalledWith(ENDPOINT);
    expect(unsubscribe).toHaveBeenCalledTimes(1);

    mocks.removePushSubscription.mockReset();
    await forgetPushAlertsOnSignOut(fakeBrowser({}).browser);
    expect(mocks.removePushSubscription).not.toHaveBeenCalled();

    // Where push is unsupported the sign-out runs at once; elsewhere after the device is forgotten.
    const atOnce = vi.fn();
    forgetPushAlertsThen(atOnce, fakeBrowser({ supported: false }).browser);
    expect(atOnce).toHaveBeenCalledOnce();
    const after = vi.fn();
    forgetPushAlertsThen(after, fakeBrowser({ existing: subscriptionFixture() }).browser);
    expect(after).not.toHaveBeenCalled();
    await vi.waitFor(() => { expect(after).toHaveBeenCalledOnce(); });

    vi.useFakeTimers();
    try {
      mocks.removePushSubscription.mockReturnValue(new Promise<void>(() => undefined));
      let settled = false;
      const pending = forgetPushAlertsOnSignOut(fakeBrowser({ existing: subscriptionFixture() }).browser).then(() => { settled = true; });
      await vi.advanceTimersByTimeAsync(1500);
      await pending;
      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("signs out all the same on a device whose worker never became ready", async () => {
    // The browser's `ready` waits for an active worker and never rejects: where
    // the worker could not be registered (site data blocked, the file refused)
    // it waits for good, and the sign-out must not wait with it.
    const stuck: PushBrowser = {
      ...fakeBrowser({}).browser,
      serviceWorker: { register: () => Promise.resolve(undefined), ready: new Promise<PushRegistrationLike>(() => undefined) },
    };
    vi.useFakeTimers();
    try {
      const signOut = vi.fn();
      forgetPushAlertsThen(signOut, stuck);
      expect(signOut).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1500);
      expect(signOut).toHaveBeenCalledOnce();
      expect(mocks.removePushSubscription).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes the alerts the device still shows, subscribed or not, so the next person does not read the last one's", async () => {
    for (const existing of [subscriptionFixture(), null]) {
      const shown = [{ close: vi.fn() }, { close: vi.fn() }];
      const registration: PushRegistrationLike = {
        pushManager: { getSubscription: () => Promise.resolve(existing), subscribe: () => Promise.reject(new Error("unused")) },
        getNotifications: () => Promise.resolve(shown),
      };
      const browser: PushBrowser = {
        ...fakeBrowser({}).browser,
        serviceWorker: { register: () => Promise.resolve(undefined), ready: Promise.resolve(registration) },
      };
      await forgetPushAlertsOnSignOut(browser);
      for (const notice of shown) expect(notice.close).toHaveBeenCalledOnce();
    }
    expect(mocks.removePushSubscription).toHaveBeenCalledOnce();
  });

  it("removes nothing when the worker answers after the time limit, since the next person may be signed in by then", async () => {
    let answer: ((registration: PushRegistrationLike) => void) | undefined;
    const unsubscribe = vi.fn().mockResolvedValue(true);
    const late: PushBrowser = {
      ...fakeBrowser({}).browser,
      serviceWorker: {
        register: () => Promise.resolve(undefined),
        ready: new Promise<PushRegistrationLike>((resolve) => { answer = resolve; }),
      },
    };
    vi.useFakeTimers();
    try {
      const signOut = vi.fn();
      forgetPushAlertsThen(signOut, late);
      await vi.advanceTimersByTimeAsync(1500);
      expect(signOut).toHaveBeenCalledOnce();
      // The worker answers at last, with whatever subscription the browser holds now.
      answer?.({ pushManager: {
        getSubscription: () => Promise.resolve(subscriptionFixture(unsubscribe)),
        subscribe: () => Promise.reject(new Error("unused")),
      } });
      await vi.advanceTimersByTimeAsync(100);
      expect(mocks.removePushSubscription).not.toHaveBeenCalled();
      expect(unsubscribe).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("removes nothing once another person is signed in, even inside the time limit", async () => {
    const unsubscribe = vi.fn().mockResolvedValue(true);
    let leaving = true;
    const forgetting = forgetPushAlertsOnSignOut(fakeBrowser({ existing: subscriptionFixture(unsubscribe) }).browser, () => leaving);
    // Another sign-in reaches the tab while the subscription is still being read.
    leaving = false;
    await forgetting;
    expect(mocks.removePushSubscription).not.toHaveBeenCalled();
    expect(unsubscribe).not.toHaveBeenCalled();
  });

  // A browser whose worker is ready at once, and whose answer about the
  // subscription comes only when the case gives it.
  function slowToAnswer(): { readonly browser: PushBrowser; readonly asked: () => boolean; readonly answer: (subscription: PushSubscriptionLike) => void } {
    let give: ((subscription: PushSubscriptionLike | null) => void) | undefined;
    const browser: PushBrowser = {
      ...fakeBrowser({}).browser,
      serviceWorker: {
        register: () => Promise.resolve(undefined),
        ready: Promise.resolve({ pushManager: {
          getSubscription: () => new Promise<PushSubscriptionLike | null>((resolve) => { give = resolve; }),
          subscribe: () => Promise.reject(new Error("unused")),
        } }),
      },
    };
    return { browser, asked: () => give !== undefined, answer: (subscription) => { give?.(subscription); } };
  }

  it("removes nothing when the browser's answer about the subscription comes after the time limit", async () => {
    const unsubscribe = vi.fn().mockResolvedValue(true);
    const slow = slowToAnswer();
    vi.useFakeTimers();
    try {
      const signOut = vi.fn();
      forgetPushAlertsThen(signOut, slow.browser);
      await vi.advanceTimersByTimeAsync(1500);
      expect(signOut).toHaveBeenCalledOnce();
      expect(slow.asked()).toBe(true);
      slow.answer(subscriptionFixture(unsubscribe));
      await vi.advanceTimersByTimeAsync(100);
      expect(mocks.removePushSubscription).not.toHaveBeenCalled();
      expect(unsubscribe).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("removes nothing when another person signs in while the browser is still answering about the subscription", async () => {
    const unsubscribe = vi.fn().mockResolvedValue(true);
    const slow = slowToAnswer();
    let leaving = true;
    const forgetting = forgetPushAlertsOnSignOut(slow.browser, () => leaving);
    // The person leaving was still the one signed in when the browser was asked.
    await vi.waitFor(() => { expect(slow.asked()).toBe(true); });
    leaving = false;
    slow.answer(subscriptionFixture(unsubscribe));
    await forgetting;
    expect(mocks.removePushSubscription).not.toHaveBeenCalled();
    expect(unsubscribe).not.toHaveBeenCalled();
  });

  it("turns on: asks the browser, subscribes with the server's key and saves the device, as a phone", async () => {
    const { browser, subscribe } = fakeBrowser({});
    expect(await subscribeThisDevice(VENUE, "phone", browser)).toBe("on");
    expect(subscribe).toHaveBeenCalledTimes(1);
    const call = subscribe.mock.calls[0]?.[0] as { userVisibleOnly: boolean; applicationServerKey: Uint8Array };
    expect(call.userVisibleOnly).toBe(true);
    expect(call.applicationServerKey).toBeInstanceOf(Uint8Array);
    expect(call.applicationServerKey.length).toBe(65);
    expect(mocks.savePushSubscription).toHaveBeenCalledWith({
      venueId: VENUE, endpoint: ENDPOINT, keys: { p256dh: "p", auth: "a" }, deviceKind: "phone", userAgent: "Test/1.0",
    });
  });

  it("says off-server when the server has no key, and asks the browser for nothing", async () => {
    mocks.getVapidPublicKey.mockResolvedValue(null);
    const { browser, subscribe } = fakeBrowser({});
    expect(await subscribeThisDevice(VENUE, "desk", browser)).toBe("off-server");
    expect(subscribe).not.toHaveBeenCalled();
  });

  it("says denied when the person refuses, and saves nothing", async () => {
    const { browser } = fakeBrowser({ askAnswer: "denied" });
    expect(await subscribeThisDevice(VENUE, "desk", browser)).toBe("denied");
    expect(mocks.savePushSubscription).not.toHaveBeenCalled();
  });

  it("turns off: the server forgets the device before the browser does", async () => {
    const order: string[] = [];
    mocks.removePushSubscription.mockImplementation(() => { order.push("server"); return Promise.resolve(); });
    const existing = subscriptionFixture(() => { order.push("browser"); return Promise.resolve(true); });
    expect(await unsubscribeThisDevice(fakeBrowser({ existing }).browser)).toBe("off");
    expect(order).toEqual(["server", "browser"]);
    expect(mocks.removePushSubscription).toHaveBeenCalledWith(ENDPOINT);
  });

  it("registers the worker where push exists and nowhere else", () => {
    const supported = fakeBrowser({});
    registerPushWorker(supported.browser);
    expect(supported.register).toHaveBeenCalledWith("/sw.js");
    const unsupported = fakeBrowser({ supported: false });
    registerPushWorker(unsupported.browser);
    expect(unsupported.register).not.toHaveBeenCalled();
  });
});
