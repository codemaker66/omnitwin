import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearClerkEmailCache,
  evictClerkEmailCacheEntry,
  peopleHeld,
  refreshTeamVerdicts,
  resolveVerifiedClerkEmailWithFallback,
  type EmailVerdict,
} from "../../middleware/clerk-email.js";
import { ASKED_AGAIN_AFTER_MS, PROVIDER_ANSWER_HELD_MS, PROVIDER_LIMIT_MS, PROVIDER_WAIT_MS } from "../../middleware/sign-in-provider.js";
import { settled, standInProvider, until, type StandInProvider } from "../helpers/sign-in-provider-stand-in.js";

// ---------------------------------------------------------------------------
// The team's verified details, asked for before they are needed: how long a
// verdict counts, what a notice does to an answer on its way, and who is let
// go of. The provider is a counting stand-in behind the real client, and the
// clock is moved by hand.
// ---------------------------------------------------------------------------

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const LET_IN = (who: string): EmailVerdict => ({ ok: true, email: `${who}@stand-in.test` });
const NOT_ASKED = { ok: false, code: "SIGN_IN_UNAVAILABLE" };
const REFUSED = { ok: false, code: "EMAIL_UNVERIFIED" };

let provider: StandInProvider;
const comes = (who: string): Promise<EmailVerdict> => resolveVerifiedClerkEmailWithFallback({ sub: who }, who);
const opensLine = (who: string): Promise<EmailVerdict> => resolveVerifiedClerkEmailWithFallback({ sub: who }, who, undefined, { staysOpen: true });
const passes = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubEnv("CLERK_SECRET_KEY", "sk_test_stand_in");
  clearClerkEmailCache();
  provider = standInProvider();
  provider.person("user_a");
  provider.person("user_b");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** The question asked for one person alone has gone out, and was answered unless the provider holds it. */
const theirOwnQuestion = (): Promise<void> => until(() => provider.asked.includes("one"), "somebody is asked for alone");

/** user_a is at work: known, and here a moment ago. */
async function atWork(): Promise<void> {
  await refreshTeamVerdicts(["user_a", "user_b"]);
  await comes("user_a");
  await theirOwnQuestion();
  provider.asked.length = 0;
}

describe("the team's verified details", () => {
  it("are ready before anybody comes: nobody waits for the provider", async () => {
    await refreshTeamVerdicts(["user_a", "user_b"]);
    const letAnswer = provider.hold("one");
    expect(await Promise.all([comes("user_a"), comes("user_b"), comes("user_a")])).toEqual([LET_IN("user_a"), LET_IN("user_b"), LET_IN("user_a")]);
    letAnswer();
    await settled();
  });

  it("are asked for again without a question of the person's own while they work", async () => {
    await atWork();
    for (let halfMinute = 0; halfMinute < 40; halfMinute += 1) {
      await passes(30 * SECOND);
      await refreshTeamVerdicts(["user_a"]);
      expect(await comes("user_a")).toEqual(LET_IN("user_a"));
    }
    expect(provider.asked.filter((kind) => kind === "one")).toEqual([]);
  });

  it("follow the provider at the next asking when somebody is banned or no longer verified", async () => {
    await atWork();
    provider.person("user_a", { banned: true });
    await refreshTeamVerdicts(["user_a", "user_b"]);
    expect(await comes("user_a")).toMatchObject(REFUSED);
    provider.person("user_a", { verified: false });
    await refreshTeamVerdicts(["user_a", "user_b"]);
    expect(await comes("user_a")).toMatchObject(REFUSED);
    provider.person("user_a");
    await refreshTeamVerdicts(["user_a", "user_b"]);
    expect(await comes("user_a")).toEqual(LET_IN("user_a"));
  });

  it("count for five minutes from the moment they were asked for, and then nobody is let in on them", async () => {
    await atWork();
    await passes(MINUTE);
    const letAnswer = provider.hold("team");
    const asking = refreshTeamVerdicts(["user_a"]);
    await until(() => provider.asked.includes("team"), "the team is asked for");
    await passes(4 * SECOND);
    letAnswer();
    await asking;
    provider.mood = { refuses: 429 };
    // At work all the while, so that only the age of the verdict decides.
    for (let second = 4; second < 300; second += 4) {
      expect(await comes("user_a")).toEqual(LET_IN("user_a"));
      await passes(4 * SECOND);
    }
    expect(await comes("user_a")).toMatchObject(NOT_ASKED);
  });

  it("are asked for a hundred at a time, side by side, and a refusal loses nothing of what is held", async () => {
    const team = Array.from({ length: 250 }, (_, n) => `user_${String(n)}`);
    for (const who of team) provider.person(who);
    await refreshTeamVerdicts(team);
    expect(provider.teamAsked.map((ids) => ids.length)).toEqual([100, 100, 50]);
    expect(peopleHeld()).toHaveLength(250);

    provider.mood = { refuses: 429 };
    provider.asked.length = 0;
    await expect(refreshTeamVerdicts(team)).rejects.toMatchObject({ status: 429 });
    await settled();
    expect(provider.asked).toEqual(["team", "team", "team"]);
    expect(peopleHeld()).toHaveLength(250);
    expect(await comes("user_249")).toEqual(LET_IN("user_249"));
    // They are asked for alone as well, being here for the first time: that answer is not the one to be lost.
    await theirOwnQuestion();

    // The answer about the first hundred is lost, and nobody asks a second time for it before the next look. The others are held.
    clearClerkEmailCache();
    provider.mood = "well";
    provider.asked.length = 0;
    provider.lost = 1;
    await expect(refreshTeamVerdicts(team)).rejects.toThrow();
    await until(() => peopleHeld().length > 0, "the others are answered");
    expect([...peopleHeld()].sort()).toEqual(team.slice(100).sort());
    expect(provider.asked).toEqual(["team", "team", "team"]);
  });

  it.each([6, 20])("are held also when they come after %i seconds, and given up after twenty-five", async (seconds) => {
    provider.lateMs = seconds * SECOND;
    const asking = refreshTeamVerdicts(["user_a"]);
    await until(() => provider.asked.includes("team"), "the team is asked for");
    await passes(provider.lateMs);
    await asking;
    provider.lateMs = 0;
    const letAnswer = provider.hold("one");
    expect(await comes("user_a")).toEqual(LET_IN("user_a"));
    letAnswer();
    await settled();

    provider.mood = "silent";
    provider.asked.length = 0;
    const inVain = refreshTeamVerdicts(["user_a"]).then(() => "answered", () => "given up");
    await until(() => provider.asked.includes("team"), "the team is asked for");
    await passes(PROVIDER_LIMIT_MS);
    expect(await inVain).toBe("given up");
  });
});

describe("somebody asked for alone", () => {
  it("is asked for again a minute after a refusal, not five", async () => {
    provider.person("user_a", { verified: false });
    expect(await comes("user_a")).toMatchObject(REFUSED);
    provider.person("user_a");
    await passes(MINUTE - 1);
    expect(await comes("user_a")).toMatchObject(REFUSED);
    await passes(1);
    expect(await comes("user_a")).toEqual(LET_IN("user_a"));
  });

  it("is judged by the newer answer when one about the team that was asked for earlier comes after it", async () => {
    const letAnswer = provider.hold("team");
    const asking = refreshTeamVerdicts(["user_a"]);
    await until(() => provider.asked.includes("team"), "the team is asked for");
    provider.person("user_a", { banned: true });
    await passes(SECOND);
    expect(await comes("user_a")).toMatchObject(REFUSED);
    letAnswer();
    await asking;
    expect(await comes("user_a")).toMatchObject(REFUSED);
  });

  it("is in when the first answer was lost and the second was not", async () => {
    provider.lost = 1;
    const coming = comes("user_a");
    await until(() => provider.asked.length === 1, "they are asked for");
    await passes(ASKED_AGAIN_AFTER_MS);
    expect(await coming).toEqual(LET_IN("user_a"));
    expect(provider.asked).toEqual(["one", "one"]);
  });

  it.each([[6, 2], [18, 4]])("is told after five seconds that no answer came, and is in at the next try once it is there, after %i", async (seconds, questions) => {
    provider.lateMs = seconds * SECOND;
    const first = comes("user_a");
    await theirOwnQuestion();
    await passes(PROVIDER_WAIT_MS);
    expect(await first).toMatchObject(NOT_ASKED);
    await passes(provider.lateMs - PROVIDER_WAIT_MS);
    await settled();
    expect(await comes("user_a")).toEqual(LET_IN("user_a"));
    expect(provider.asked).toHaveLength(questions);
  });

  it("is let in by the older answer when that comes first, and need not wait for the later one", async () => {
    provider.lateMs = 6 * SECOND;
    const first = comes("user_a");
    await theirOwnQuestion();
    await passes(PROVIDER_WAIT_MS);
    expect(await first).toMatchObject(NOT_ASKED);
    const second = comes("user_a");
    await passes(SECOND);
    expect(await second).toEqual(LET_IN("user_a"));
    await passes(PROVIDER_LIMIT_MS);
    expect(provider.asked).toEqual(["one", "one"]);
  });

  it.each([
    ["lost twice", () => { provider.lost = 2; }, 3],
    ["refused as one too many", () => { provider.mood = { refuses: 429 }; }, 2],
    ["met by a fault of the provider's own, twice", () => { provider.mood = { refuses: 503 }; }, 3],
  ] as const)("is let in by the first question's answer though a later one was %s", async (_how, goesWrong, questions) => {
    provider.lateMs = 6 * SECOND;
    const first = comes("user_a");
    await theirOwnQuestion();
    provider.lateMs = 0;
    goesWrong();
    await passes(PROVIDER_WAIT_MS);
    expect(await first).toMatchObject(NOT_ASKED);
    await passes(SECOND);
    await settled();
    provider.mood = { refuses: 429 }; // whoever has to ask anew now is not let in
    expect(await comes("user_a")).toEqual(LET_IN("user_a"));
    expect(provider.asked).toHaveLength(questions);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is asked for anew at the next try once every question that was open has failed", async () => {
    provider.lateMs = 6 * SECOND;
    const first = comes("user_a");
    await theirOwnQuestion();
    provider.lateMs = 0;
    provider.lost = 4;
    await passes(PROVIDER_WAIT_MS);
    expect(await first).toMatchObject(NOT_ASKED);
    await passes(SECOND + ASKED_AGAIN_AFTER_MS);
    await settled();
    expect(vi.getTimerCount()).toBe(0);
    const next = comes("user_a");
    await passes(ASKED_AGAIN_AFTER_MS);
    expect(await next).toEqual(LET_IN("user_a"));
    expect(provider.asked).toHaveLength(5);
  });

  it("is refused at the next try once a later question is answered with \"no such person\", though the first is still open", async () => {
    provider.mood = "silent";
    const first = comes("user_unknown");
    await theirOwnQuestion();
    provider.mood = "well";
    provider.lateMs = 300;
    await passes(PROVIDER_WAIT_MS);
    expect(await first).toMatchObject(NOT_ASKED);
    await passes(provider.lateMs);
    await settled();
    expect(vi.getTimerCount()).toBe(0);
    expect(await comes("user_unknown")).toMatchObject({ ok: false, code: "EMAIL_REQUIRED" });
    expect(provider.asked).toEqual(["one", "one"]);
  });

  it("is in at the next try when the first question dies without a word, not once it is given up", async () => {
    provider.mood = "silent";
    const first = comes("user_a");
    await theirOwnQuestion();
    provider.mood = "well";
    provider.lateMs = 300;
    await passes(PROVIDER_WAIT_MS);
    expect(await first).toMatchObject(NOT_ASKED);
    const second = comes("user_a");
    await passes(provider.lateMs);
    expect(await second).toEqual(LET_IN("user_a"));
    expect(provider.asked).toEqual(["one", "one"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is asked for once when the answer takes less than five seconds", async () => {
    provider.lateMs = PROVIDER_WAIT_MS - 1;
    const coming = comes("user_a");
    await theirOwnQuestion();
    await passes(provider.lateMs);
    expect(await coming).toEqual(LET_IN("user_a"));
    expect(vi.getTimerCount()).toBe(0);
    await passes(PROVIDER_LIMIT_MS);
    expect(provider.asked).toEqual(["one"]);
  });

  it("is in with the next question once ten silent minutes are over, in which they tried again and again", async () => {
    provider.mood = "silent";
    // Ten seconds more, so that a question is open when the provider is well again.
    for (let waited = 0; waited < 10 * MINUTE + 10 * SECOND; waited += PROVIDER_WAIT_MS) {
      const coming = comes("user_a");
      await theirOwnQuestion();
      await passes(PROVIDER_WAIT_MS);
      expect(await coming).toMatchObject(NOT_ASKED);
    }
    await passes(SECOND);
    provider.mood = "well";
    const coming = comes("user_a");
    await passes(PROVIDER_WAIT_MS - SECOND);
    expect(await coming).toEqual(LET_IN("user_a"));
  });

  it("is given up after twenty-five seconds and five questions: nothing goes on, and answers lost after that harm nobody", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const lose = provider.hold("one");
      provider.lost = 5;
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        const coming = comes("user_a");
        await until(() => provider.asked.length === attempt, "the question is put every five seconds");
        await passes(PROVIDER_WAIT_MS);
        expect(await coming).toMatchObject(NOT_ASKED);
      }
      await settled();
      expect(vi.getTimerCount()).toBe(0);
      lose();
      await until(() => provider.lost === 0, "all five answers are lost");
      await passes(PROVIDER_LIMIT_MS);
      expect(provider.asked).toHaveLength(5);
      expect(vi.getTimerCount()).toBe(0);
      expect(unhandled).not.toHaveBeenCalled();
      expect(await comes("user_a")).toEqual(LET_IN("user_a"));
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("is judged by the team's newer answer when their own, asked for earlier, comes after it", async () => {
    const letAnswer = provider.hold("one");
    const early = comes("user_a");
    await theirOwnQuestion();
    provider.person("user_a", { banned: true });
    await passes(SECOND);
    await refreshTeamVerdicts(["user_a"]);
    letAnswer();
    await early;
    expect(await comes("user_a")).toMatchObject(REFUSED);
  });

  it("is asked for once when the provider knows nobody of that name", async () => {
    expect(await comes("user_unknown")).toMatchObject({ ok: false, code: "EMAIL_REQUIRED" });
    expect(provider.asked).toEqual(["one"]);
  });
});

describe("a notice from the provider", () => {
  it("wins over an answer about the team that was already on its way", async () => {
    await atWork();
    const letAnswer = provider.hold("team");
    const asking = refreshTeamVerdicts(["user_a", "user_b"]);
    await until(() => provider.asked.includes("team"), "the team is asked for");
    provider.person("user_a", { banned: true });
    evictClerkEmailCacheEntry("user_a");
    await passes(1);
    letAnswer();
    await asking;
    expect(await comes("user_a")).toMatchObject(REFUSED);
    expect(await comes("user_b")).toEqual(LET_IN("user_b"));
  });

  it("wins over an answer about the person that was already on its way", async () => {
    const letAnswer = provider.hold("one");
    const early = comes("user_a");
    await theirOwnQuestion();
    provider.person("user_a", { banned: true });
    evictClerkEmailCacheEntry("user_a");
    await passes(1);
    // Whoever comes after the notice does not wait for the answer from before it.
    const late = comes("user_a");
    await until(() => provider.asked.length === 2, "they are asked for anew");
    letAnswer();
    expect(await early).toEqual(LET_IN("user_a"));
    expect(await late).toMatchObject(REFUSED);
    expect(await comes("user_a")).toMatchObject(REFUSED);
    expect(provider.asked).toEqual(["one", "one"]);
  });

  it("still wins when the team is asked for between it and that answer", async () => {
    const letAnswer = provider.hold("one");
    const early = comes("user_a");
    await theirOwnQuestion();
    provider.person("user_a", { banned: true });
    evictClerkEmailCacheEntry("user_a");
    await passes(SECOND);
    await refreshTeamVerdicts(["user_b"]);
    letAnswer();
    await early;
    expect(await comes("user_a")).toMatchObject(REFUSED);
  });

  it("is followed by an answer about that person alone, not by the provider's list, which may be behind", async () => {
    await atWork();
    provider.person("user_a", { banned: true });
    evictClerkEmailCacheEntry("user_a");
    await passes(1);
    expect(await comes("user_a")).toMatchObject(REFUSED);
    // The list still has them as they were, and user_b as well.
    provider.person("user_a");
    await passes(20 * SECOND);
    await refreshTeamVerdicts(["user_a", "user_b"]);
    expect(await comes("user_a")).toMatchObject(REFUSED);
    // Five minutes on the notice is forgotten, and the list counts for them again.
    await passes(PROVIDER_ANSWER_HELD_MS);
    await refreshTeamVerdicts(["user_a", "user_b"]);
    const letAnswer = provider.hold("one");
    expect(await comes("user_a")).toEqual(LET_IN("user_a"));
    letAnswer();
    await settled();
  });

  it("leaves one question for whoever comes after it, also once the answer from before it is in", async () => {
    const letEarly = provider.hold("one");
    const early = comes("user_a");
    await theirOwnQuestion();
    evictClerkEmailCacheEntry("user_a");
    await passes(1);
    const letLate = provider.hold("one");
    const late = comes("user_a");
    await until(() => provider.asked.length === 2, "they are asked for anew");
    letEarly();
    await early;
    const later = comes("user_a");
    letLate();
    expect(await Promise.all([late, later])).toEqual([LET_IN("user_a"), LET_IN("user_a")]);
    expect(provider.asked).toEqual(["one", "one"]);
  });
});

describe("a refusal of somebody who was asked for alone, without a notice", () => {
  it("stands against the provider's list, which may be behind, for requests and for a live line, until they are asked for again", async () => {
    provider.person("user_a", { banned: true });
    expect(await comes("user_a")).toMatchObject(REFUSED);
    // The list still has them as they were.
    provider.person("user_a");
    await passes(30 * SECOND);
    await refreshTeamVerdicts(["user_a", "user_b"]);
    expect(await comes("user_a")).toMatchObject(REFUSED);
    expect(await opensLine("user_a")).toMatchObject(REFUSED);
    expect(provider.asked).toEqual(["one", "team"]);
    // A refusal counts for a minute; then their own new answer lets them in.
    await passes(30 * SECOND);
    expect(await comes("user_a")).toEqual(LET_IN("user_a"));
    expect(await opensLine("user_a")).toEqual(LET_IN("user_a"));
    expect(provider.asked).toEqual(["one", "team", "one"]);
  });

  it("stands also when the list was asked for after them and answered first", async () => {
    provider.person("user_a", { banned: true });
    const letAnswer = provider.hold("one");
    const coming = comes("user_a");
    await theirOwnQuestion();
    provider.person("user_a");
    await passes(SECOND);
    await refreshTeamVerdicts(["user_a"]);
    letAnswer();
    expect(await coming).toMatchObject(REFUSED);
    expect(await comes("user_a")).toMatchObject(REFUSED);
    expect(await opensLine("user_a")).toMatchObject(REFUSED);
  });

  it("does not undo a newer answer about them alone, when it comes after that", async () => {
    provider.person("user_a", { banned: true });
    const letEarly = provider.hold("one");
    const early = comes("user_a");
    await theirOwnQuestion();
    provider.person("user_a");
    evictClerkEmailCacheEntry("user_a");
    await passes(1);
    const letLate = provider.hold("one");
    const late = comes("user_a");
    await until(() => provider.asked.length === 2, "they are asked for anew");
    letLate();
    expect(await late).toEqual(LET_IN("user_a"));
    letEarly();
    expect(await early).toMatchObject(REFUSED);
    expect(await comes("user_a")).toEqual(LET_IN("user_a"));
    expect(provider.asked).toEqual(["one", "one"]);
  });
});

describe("somebody who comes back after five minutes of silence", () => {
  it("is asked for anew at that moment: in on a verdict less than a minute old, and judged by the answer from the next request on", async () => {
    await atWork();
    await passes(10 * MINUTE);
    await refreshTeamVerdicts(["user_a"]);
    provider.person("user_a", { banned: true });
    await passes(29 * SECOND);
    expect(await comes("user_a")).toEqual(LET_IN("user_a"));
    await theirOwnQuestion();
    expect(provider.asked).toEqual(["team", "one"]);
    expect(await comes("user_a")).toMatchObject(REFUSED);
  });

  it("is not taken for somebody at work before that answer has come", async () => {
    await atWork();
    await passes(10 * MINUTE);
    await refreshTeamVerdicts(["user_a"]);
    provider.mood = { refuses: 429 };
    await passes(29 * SECOND);
    expect(await comes("user_a")).toEqual(LET_IN("user_a"));
    await theirOwnQuestion();
    await passes(31 * SECOND);
    expect(await comes("user_a")).toMatchObject(NOT_ASKED);
  });

  it("waits for the answer when the verdict held is older than that", async () => {
    await atWork();
    await passes(10 * MINUTE);
    await refreshTeamVerdicts(["user_a"]);
    provider.person("user_a", { banned: true });
    await passes(MINUTE);
    expect(await comes("user_a")).toMatchObject(REFUSED);
    expect(provider.asked).toEqual(["team", "one"]);
  });

  it("is not let in on an older verdict when the provider cannot be asked, however often they try", async () => {
    await atWork();
    await passes(10 * MINUTE);
    await refreshTeamVerdicts(["user_a"]);
    provider.mood = { refuses: 429 };
    await passes(MINUTE);
    for (let attempt = 0; attempt < 3; attempt += 1) expect(await comes("user_a")).toMatchObject(NOT_ASKED);
    provider.mood = "well";
    expect(await comes("user_a")).toEqual(LET_IN("user_a"));
  });
});

describe("a live line, which stays open once it is let in", () => {
  it("waits for the answer about that person when they come back, however new the team's is", async () => {
    await atWork();
    await passes(10 * MINUTE);
    await refreshTeamVerdicts(["user_a", "user_b"]);
    provider.person("user_a", { banned: true });
    await passes(5 * SECOND);
    expect(await opensLine("user_a")).toMatchObject(REFUSED);
    expect(await opensLine("user_b")).toEqual(LET_IN("user_b"));
  });

  it("asks nobody again within five minutes of that answer, and then once more, also for somebody at work", async () => {
    expect(await opensLine("user_a")).toEqual(LET_IN("user_a"));
    for (let halfMinute = 0; halfMinute < 9; halfMinute += 1) {
      await passes(30 * SECOND);
      await refreshTeamVerdicts(["user_a"]);
      expect(await comes("user_a")).toEqual(LET_IN("user_a"));
    }
    expect(await opensLine("user_a")).toEqual(LET_IN("user_a"));
    expect(provider.asked.filter((kind) => kind === "one")).toHaveLength(1);

    provider.person("user_a", { banned: true });
    await passes(30 * SECOND);
    expect(await comes("user_a")).toEqual(LET_IN("user_a"));
    expect(await opensLine("user_a")).toMatchObject(REFUSED);
  });

  it("opens at the next try with a provider that takes six seconds", async () => {
    provider.lateMs = 6 * SECOND;
    const first = opensLine("user_a");
    await theirOwnQuestion();
    await passes(PROVIDER_WAIT_MS);
    expect(await first).toMatchObject(NOT_ASKED);
    await passes(SECOND);
    await settled();
    expect(await opensLine("user_a")).toEqual(LET_IN("user_a"));
  });
});

describe("what is held of people", () => {
  it("is gone once it has run out, and holds nobody whom the provider no longer names", async () => {
    await atWork();
    await comes("user_customer");
    expect([...peopleHeld()].sort()).toEqual(["user_a", "user_b", "user_customer"]);

    provider.people.delete("user_b");
    await passes(1);
    await refreshTeamVerdicts(["user_a", "user_b"]);
    expect([...peopleHeld()].sort()).toEqual(["user_a", "user_customer"]);

    evictClerkEmailCacheEntry("user_b");
    await passes(PROVIDER_ANSWER_HELD_MS);
    await refreshTeamVerdicts([]);
    expect(peopleHeld()).toEqual([]);
  });

  it("is never more than a thousand people", async () => {
    for (let n = 0; n < 1_005; n += 1) {
      await resolveVerifiedClerkEmailWithFallback({}, `user_${String(n)}`, () => Promise.resolve({
        primaryEmailAddressId: "em_1", emailAddresses: [{ id: "em_1", emailAddress: "person@stand-in.test", verification: { status: "verified" } }],
      }));
    }
    expect(peopleHeld()).toHaveLength(1_000);
  });
});
