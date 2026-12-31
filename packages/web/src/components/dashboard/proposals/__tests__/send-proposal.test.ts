import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProposalEmails, SentEmail } from "@omnitwin/types";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { FIONA, GALA, GOING, NOT_SENT, SENT, UNKNOWN, answer, letter, notices } from "../../../../test/proposals-desk-api.js";
import { emailFromDesk } from "../email-from-desk.js";
import { forgetProposalMemory, forgetWords, keepPress, recallPress } from "../proposal-memory.js";
import { isAsked, letterOf, mayHaveGone, pressFor, type ProposalPress } from "../proposal-press.js";
import { pressEmail } from "../send-proposal.js";

// ---------------------------------------------------------------------------
// One press, from when it is made to what is kept of it: one letter has one
// key until it has gone, and nothing is sent again by itself.
// ---------------------------------------------------------------------------

const KEY = "3f0c3f61-2c5d-4a0e-9d0a-0c5b2f1d7e42";
const OTHER = "9a4f7c10-5f0e-4b58-8f35-53f0f7a0a7c1";
const PRESS: ProposalPress = { clientKey: KEY, version: 2, to: FIONA, seen: [], known: [], expectedStatus: "draft", earlier: null, stopped: null };
const asked = vi.fn<(input: string, init: RequestInit) => Promise<Response>>();
const sent = (email: SentEmail): Response => answer({ data: { email: letter({ email }), replay: false, status: email.state === "sent" ? "sent" : "draft", seen: [letter().id] } }, 201);
const kept = (): ProposalPress | null => recallPress("u1", GALA);

beforeEach(() => {
  forgetProposalMemory();
  asked.mockReset();
  vi.stubGlobal("fetch", asked);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("a press of the letter", () => {
  it("is kept from before it is sent, and let go once its letter has gone", async () => {
    asked.mockImplementation(() => {
      expect(kept()).toEqual(PRESS);
      return Promise.resolve(sent(SENT));
    });
    expect((await pressEmail("u1", GALA, { ...PRESS, stopped: { kind: "said", says: "No.", readAgain: false } })).kind).toBe("kept");
    expect(kept()).toBeNull();
  });

  it.each<[string, SentEmail]>([["did not go", NOT_SENT], ["is on its way", GOING], ["nobody can tell of", UNKNOWN]])("keeps its key while its letter %s", async (_name, email) => {
    asked.mockResolvedValue(sent(email));
    await pressEmail("u1", GALA, PRESS);
    expect(kept()).toMatchObject({ clientKey: KEY, earlier: { emailId: letter().id, email } });
    expect(isAsked(kept())).toBe(false);
  });

  it.each<[string, () => Promise<Response>]>([
    ["no connection", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a gateway that gave up", () => Promise.resolve(answer({ error: "Bad gateway" }, 502))],
    ["an answer cut short", () => Promise.resolve(answer({ data: { email: "" } }, 201))],
    ["a wait too long", () => Promise.reject(new DOMException("The operation timed out.", "TimeoutError"))],
  ])("may have gone where there was no clear answer: %s", async (_name, answers) => {
    asked.mockImplementation(answers);
    expect(await pressEmail("u1", GALA, PRESS)).toEqual({ kind: "unanswered" });
    expect(kept()).toMatchObject({ clientKey: KEY, earlier: { emailId: null, email: null } });
    expect([isAsked(kept()), mayHaveGone(kept()?.earlier ?? null)]).toEqual([true, true]);
  });

  it("stays let go when its person signed out before it was answered", async () => {
    asked.mockImplementation(() => {
      forgetWords("u1");
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    await pressEmail("u1", GALA, PRESS);
    expect(kept()).toBeNull();
  });
});

it("says nothing more once its person has signed out", async () => {
  useAuthStore.getState().setUser({ id: "u1", name: "Catherine Tait", email: "catherine@venue.test", role: "staff", platformRole: "none", venueId: "v1" });
  asked.mockImplementation(() => {
    useAuthStore.getState().setUser(null);
    return Promise.reject(new TypeError("Failed to fetch"));
  });
  const sayOnDesk = vi.fn(() => true);
  await emailFromDesk({ person: "u1", id: GALA, title: "Autumn gala", press: PRESS, onKept: vi.fn(), sayOnDesk });
  expect(sayOnDesk).not.toHaveBeenCalled();
  expect(notices()).toEqual([]);
});

describe("the press that sends the letter as it was read", () => {
  const read: ProposalEmails = {
    proposalId: GALA, status: "draft", emails: [letter({ email: NOT_SENT })], seen: [],
    sending: { refusal: null, name: null, to: FIONA, answersTo: "events@venue.test", testVenue: false, version: 2, letter: null },
  };
  const next = (press: Partial<ProposalPress>, over: Partial<ProposalEmails["sending"]> = {}): ProposalPress | null =>
    pressFor({ ...read, sending: { ...read.sending, ...over } }, { ...PRESS, ...press }, () => OTHER);

  it("is the same letter's while the version and the address are, and it can go again", () => {
    for (const email of [null, NOT_SENT, UNKNOWN, GOING]) expect(next({ earlier: { emailId: "e", email } })?.clientKey).toBe(KEY);
    expect(next({})?.clientKey).toBe(KEY);
  });

  it("is a letter of its own for another version, another address, or where the API would not send that one again", () => {
    expect(next({}, { version: 3 })).toMatchObject({ clientKey: OTHER, version: 3, earlier: null });
    expect(next({}, { to: "new@example.test" })).toMatchObject({ clientKey: OTHER, to: "new@example.test" });
    expect(next({ earlier: { emailId: "e", email: { ...NOT_SENT, canSendAgain: false } } })?.clientKey).toBe(OTHER);
    expect(next({ earlier: { emailId: "e", email: { ...UNKNOWN, canSendAgain: false } } })?.clientKey).toBe(OTHER);
    expect(pressFor(read, null, () => OTHER)?.clientKey).toBe(OTHER);
  });

  it("says no more than the person was told of a colleague's letter", () => {
    const since = { id: "a", what: "sent" as const, at: "2026-10-02T09:12:00.000Z", byName: "Moira Reid", version: 2 };
    expect(next({ seen: ["a"], stopped: { kind: "since", since, unsure: false } })?.seen).toEqual(["a"]);
    expect(next({ seen: ["a"] })?.seen).toEqual([]);
  });

  it("is none where there is nothing to send or nobody to send it to", () => {
    expect(next({}, { version: null })).toBeNull();
    expect(next({}, { to: null })).toBeNull();
  });
});

describe("the letter whose answer was lost", () => {
  const lost: ProposalPress = { ...PRESS, earlier: { emailId: null, email: null }, known: ["old"], seen: ["seen"] };
  const mine = (id: string, over: Parameters<typeof letter>[0] = {}): ReturnType<typeof letter> => letter({ id, sentBy: { id: "u1", name: "Catherine Tait" }, ...over });

  it("is this person's own, for this version, and new to the page", () => {
    const others = [mine("old"), mine("seen"), mine("x", { version: 1 }), letter({ id: "y" }), letter({ id: "z", sentBy: null })];
    expect(letterOf(lost, "u1", others)).toBeUndefined();
    expect(letterOf(lost, "u1", [...others, mine("new")])?.id).toBe("new");
    expect(letterOf(lost, "u1", [mine("begun", { version: null })])?.id).toBe("begun");
  });

  it("is the one an earlier answer named, where one did", () => {
    expect(letterOf({ ...lost, earlier: { emailId: "old", email: null } }, "u1", [mine("new"), mine("old")])?.id).toBe("old");
    expect(letterOf(PRESS, "u1", [mine("new")])).toBeUndefined();
  });
});

it("is never kept for another person", () => {
  keepPress("u1", GALA, PRESS);
  expect(recallPress("u2", GALA)).toBeNull();
  forgetWords("u2");
  expect(kept()).toEqual(PRESS);
});
