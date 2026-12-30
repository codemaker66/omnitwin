/** Every interval of the save machine, in one place. None is ever read off a wall clock but the last a send may leave: a phone's timers sleep with it. */
export const TIMING = {
  /** A save goes this long after the last committed change, */
  quietMs: 1500,
  /** and no later than this after the first unsent one. */
  latestMs: 5000,
  /** The waits after an answer that did not come; the last is kept to. */
  retryWaitsS: [1, 2, 5, 15, 30, 60],
  /** How often a RETRY is sent again at once, before it waits like the rest. */
  retryAtOnce: 3,
  requestLimitMs: 10_000,
  /** How often a new plan is asked for with no answer, before the person is told that nobody knows. */
  makeAsked: 3,
  /** The longest wait that somebody who asked for one is left in: past it they are told, and it is not made behind their back. */
  makeWaitS: 10,
  /** How long unsent work may be shown as Saving with nothing confirmed. */
  savingShownMs: 10_000,
  stateEveryMs: 60_000,
  /** How long the tab that sends has to say that it is there. A live one hears the question at once, on screen or not. */
  askedMs: 3_000,
  /** A send never leaves by itself later than this after the press: "Send it now" is not "send it whenever a connection comes back". */
  sendForMs: 120_000,
  /** How long a sign-in may take for the plan still to go into the account it was begun for. */
  signInMs: 900_000,
  /** How long a press may wait on its own page for what has to come before it. After that nobody thinks of it, and somebody else may be at the page. */
  pressWaitsMs: 60_000,
  /** The longest name a plan can be sent under. */
  sendNameMax: 200,
  unansweredMax: 20,
  /** Of one plan, beside the newest of their own last saves. */
  setAsideMax: 10,
  setAsideDays: 30,
} as const;
