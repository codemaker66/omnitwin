/** Every interval of the save machine, in one place. None is ever read off a wall clock. */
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
  /** How long after a page of nobody's has sent somebody to sign in the next one takes it that it was they who came back. */
  signInTakesMs: 3_600_000,
  /** How often a new plan is asked for with no answer, before the person is told that nobody knows. */
  makeAsked: 3,
  /** How long unsent work may be shown as Saving with nothing confirmed. */
  savingShownMs: 10_000,
  stateEveryMs: 60_000,
  /** How long the tab that sends has to say that it is there. A live one hears the question at once, on screen or not. */
  askedMs: 3_000,
  unansweredMax: 20,
  setAsideMax: 10,
  setAsideDays: 30,
} as const;
