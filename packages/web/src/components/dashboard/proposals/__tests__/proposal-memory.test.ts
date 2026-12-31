import { afterEach, describe, expect, it, vi } from "vitest";
import { letPageGo } from "../../../../lib/page-leave.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import {
  acceptanceMemory, forgetProposalMemory, forgetWords, markStep, moveStart, proposalsWithWords, recallDraft, recallFailures, recallKept, recallLinks, recallPaymentWork, recallReply, recallSignatureWork, recallStart, recallSteps, recallTerms,
  rememberDraft, rememberFailure, rememberLink, rememberPaymentWork, rememberReply, rememberSignatureWork,
  rememberTerms, subscribeKept, typedMemory, updateKept,
} from "../proposal-memory.js";
import { startSignature } from "../agreement-format.js";
import { openedSignature } from "../signature-press.js";
import { startPayment } from "../payment-format.js";
import { openedWork } from "../payment-press.js";

// ---------------------------------------------------------------------------
// What a booker has written on the Proposals desk this visit: counted and let
// go per person at sign-out, and held against a reload only while someone is
// signed in.
// ---------------------------------------------------------------------------

const person: AuthUser = { id: "u1", email: "catherine@example.test", role: "staff", platformRole: "none", venueId: "v1", name: "Catherine Tait" };
const words = { message: "Words not yet saved.", capacityNote: "", lines: [] };

function reloadHeld(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

afterEach(() => {
  forgetProposalMemory();
  letPageGo(false);
  useAuthStore.getState().setUser(null);
});

describe("a step on its way, and what did not go through", () => {
  it("are each person's own, the same object until they change, and tell any desk", () => {
    let told = 0;
    const stop = subscribeKept(() => { told += 1; });
    const none = recallSteps("u1");
    markStep("u1", "p1", { work: "withdraw" });
    expect(recallSteps("u1")).toEqual({ p1: { work: "withdraw" } });
    expect(recallSteps("u2")).toBe(none);
    markStep("u1", "p1", null);
    expect(recallSteps("u1")).toEqual({});
    expect(told).toBe(2);
    rememberFailure("u1", "p1", null);
    expect(told).toBe(2);
    rememberFailure("u1", "p1", { where: "step", message: "That did not go through." });
    expect(told).toBe(3);
    expect(recallFailures("u2")).toEqual({});
    expect(recallFailures("u1")).toBe(recallFailures("u1"));
    stop();
  });

  it("holds no reload, and what did not go through is forgotten at sign-out", () => {
    useAuthStore.getState().setUser(person);
    rememberFailure("u1", "p1", { where: "title", message: "The name did not change." });
    rememberFailure("u2", "p1", { where: "step", message: "That did not go through." });
    expect(reloadHeld()).toBe(false);
    forgetWords("u1");
    expect(recallFailures("u1")).toEqual({});
    expect(recallFailures("u2")).toEqual({ p1: { where: "step", message: "That did not go through." } });
  });
});

describe("the words a person has not yet saved", () => {
  it("counts the proposals holding them, in a composer or kept to copy, and no one else's", () => {
    rememberDraft("u1", "p1", { composer: 1, start: 1, draft: words });
    updateKept("u1", () => ({ p1: [{ draft: words, composer: 2, why: null }], p2: [{ draft: words, composer: 3, why: null }] }));
    rememberDraft("u12", "p3", { composer: 4, start: 1, draft: words });
    expect(proposalsWithWords("u1")).toBe(2);
    expect(proposalsWithWords("u12")).toBe(1);
    expect(proposalsWithWords("u2")).toBe(0);
  });

  it("are forgotten for that person alone at sign-out, telling any desk, and a reload is let go once none are left", () => {
    useAuthStore.getState().setUser(person);
    rememberDraft("u1", "p1", { composer: 1, start: 1, draft: words });
    updateKept("u1", () => ({ p2: [{ draft: words, composer: 2, why: null }] }));
    rememberDraft("u2", "p1", { composer: 3, start: 1, draft: words });
    const told = vi.fn();
    const stop = subscribeKept(told);
    forgetWords("u1");
    stop();
    expect(told).toHaveBeenCalledOnce();
    expect(recallDraft("u1", "p1")).toBeNull();
    expect(recallKept("u1")).toEqual({});
    expect(proposalsWithWords("u1")).toBe(0);
    expect(recallDraft("u2", "p1")?.draft).toBe(words);
    expect(reloadHeld()).toBe(true);
    forgetWords("u2");
    expect(reloadHeld()).toBe(false);
  });

  it("hold a reload only while someone is signed in", () => {
    useAuthStore.getState().setUser(person);
    rememberDraft("u1", "p1", { composer: 1, start: 1, draft: words });
    expect(reloadHeld()).toBe(true);
    useAuthStore.getState().setUser(null);
    expect(reloadHeld()).toBe(false);
    useAuthStore.getState().setUser(person);
    expect(reloadHeld()).toBe(true);
  });

  it("hold a reload while access is checked again or could not be, as the person is still signed in", () => {
    rememberDraft("u1", "p1", { composer: 1, start: 1, draft: words });
    // Moving between parts of the site checks access again, with no one signed in meanwhile.
    useAuthStore.getState().beginAccessCheck(person.email);
    expect(reloadHeld()).toBe(true);
    useAuthStore.getState().failAccessCheck("We could not confirm your venue access.", false);
    expect(reloadHeld()).toBe(true);
    // Waiting on an invitation, or signed out, the words cannot be saved from here.
    useAuthStore.getState().failAccessCheck("Venue access is waiting for an invitation.", true);
    expect(reloadHeld()).toBe(false);
    useAuthStore.getState().beginAccessCheck(person.email);
    useAuthStore.getState().logout();
    expect(reloadHeld()).toBe(false);
  });

  it("stand aside while a sign-out leaves the page, and hold again if it does not", () => {
    useAuthStore.getState().failAccessCheck("We could not confirm your venue access.", false);
    rememberDraft("u1", "p1", { composer: 1, start: 1, draft: words });
    expect(reloadHeld()).toBe(true);
    letPageGo(true);
    expect(reloadHeld()).toBe(false);
    letPageGo(false);
    expect(reloadHeld()).toBe(true);
  });
});

describe("a reply not yet posted, and contract terms not yet saved", () => {
  it("counts the proposal a reply was written on, though not for a reply of nothing but spaces", () => {
    rememberReply("u1", "p1", "We can hold the date until Friday.");
    rememberReply("u1", "p2", "   ");
    rememberReply("u12", "p3", "Thank you for coming in.");
    expect(proposalsWithWords("u1")).toBe(1);
    expect(proposalsWithWords("u12")).toBe(1);
  });

  it("counts the proposal contract terms were written on", () => {
    rememberTerms("u1", "p1", { start: 1, words: "1. Deposit 30%." });
    rememberTerms("u12", "p2", { start: 0, words: "1. Deposit 25%." });
    expect(proposalsWithWords("u1")).toBe(1);
    expect(proposalsWithWords("u12")).toBe(1);
    expect(proposalsWithWords("u2")).toBe(0);
  });

  it("lets the reply go at its writer's sign-out, and keeps another person's", () => {
    rememberReply("u1", "p1", "We can hold the date until Friday.");
    rememberReply("u2", "p1", "Thank you for coming in.");
    forgetWords("u1");
    expect(recallReply("u1", "p1")).toBe("");
    expect(recallReply("u2", "p1")).toBe("Thank you for coming in.");
  });

  it("lets the terms go at their writer's sign-out, and keeps another person's", () => {
    rememberTerms("u1", "p1", { start: 1, words: "1. Deposit 30%." });
    rememberTerms("u2", "p1", { start: 1, words: "1. Deposit 20%." });
    forgetWords("u1");
    expect(recallTerms("u1", "p1")).toBeNull();
    expect(recallTerms("u2", "p1")).toEqual({ start: 1, words: "1. Deposit 20%." });
  });

  it("holds a reload for terms alone, until they are saved or let go", () => {
    useAuthStore.getState().setUser(person);
    rememberTerms("u1", "p1", { start: 1, words: "1. Deposit 30%." });
    expect(reloadHeld()).toBe(true);
    rememberTerms("u1", "p1", null);
    expect(reloadHeld()).toBe(false);
  });
});

describe.each(["answer-note", "name"] as const)("what is typed in a field of its own (%s)", (field) => {
  it("is each person's and each proposal's own, told to any desk, until it is saved", () => {
    const told = vi.fn();
    const typed = typedMemory(field, "u1", "p1");
    const stop = typed.subscribe(told);
    typed.remember("Rang on Friday.");
    typed.remember("Rang on Friday.");
    expect(told).toHaveBeenCalledOnce();
    expect(typedMemory(field, "u1", "p1").recall()).toBe("Rang on Friday.");
    for (const other of [typedMemory(field, "u2", "p1"), typedMemory(field, "u1", "p2"), typedMemory(field === "name" ? "answer-note" : "name", "u1", "p1")]) {
      expect(other.recall()).toBe("");
    }
    // Others typed there since are not what was saved.
    typed.saved("Rang on Thursday.");
    expect(typed.recall()).toBe("Rang on Friday.");
    typed.saved("Rang on Friday.");
    expect(typed.recall()).toBe("");
    stop();
  });

  it("holds a reload and counts its proposal, though not for spaces alone, and goes at its writer's sign-out", () => {
    useAuthStore.getState().setUser(person);
    typedMemory(field, "u1", "p1").remember("   ");
    expect(reloadHeld()).toBe(false);
    expect(proposalsWithWords("u1")).toBe(0);
    typedMemory(field, "u1", "p1").remember("Rang on Friday.");
    typedMemory(field, "u2", "p1").remember("By letter.");
    expect(reloadHeld()).toBe(true);
    expect(proposalsWithWords("u1")).toBe(1);
    forgetWords("u1");
    expect(typedMemory(field, "u1", "p1").recall()).toBe("");
    expect(typedMemory(field, "u2", "p1").recall()).toBe("By letter.");
    expect(reloadHeld()).toBe(true);
    forgetWords("u2");
    expect(reloadHeld()).toBe(false);
  });
});

describe("a signature being written down", () => {
  const opened = openedSignature(startSignature({ contractVersion: 1, documentHash: "c".repeat(64), signerName: "Ada Client" }, "2026-12-26"));

  it("is each person's and each proposal's own, and tells any desk", () => {
    let told = 0;
    const stop = subscribeKept(() => { told += 1; });
    rememberSignatureWork("u1", "p1", opened);
    expect(recallSignatureWork("u1", "p1")).toBe(opened);
    expect(recallSignatureWork("u1", "p2")).toBeNull();
    expect(recallSignatureWork("u2", "p1")).toBeNull();
    rememberSignatureWork("u1", "p1", null);
    expect(recallSignatureWork("u1", "p1")).toBeNull();
    expect(told).toBe(2);
    stop();
  });

  it("holds a reload and counts its proposal once something was typed, and goes at its writer's sign-out alone", () => {
    useAuthStore.getState().setUser(person);
    rememberSignatureWork("u1", "p1", opened);
    expect(reloadHeld()).toBe(false);
    expect(proposalsWithWords("u1")).toBe(0);
    rememberSignatureWork("u1", "p1", { ...opened, unsaved: true });
    rememberSignatureWork("u2", "p1", { ...opened, unsaved: true });
    expect(reloadHeld()).toBe(true);
    expect(proposalsWithWords("u1")).toBe(1);
    forgetWords("u1");
    expect(recallSignatureWork("u1", "p1")).toBeNull();
    expect(recallSignatureWork("u2", "p1")).not.toBeNull();
  });
});

describe("an acceptance being written down", () => {
  const words = { version: 2, clientRecordId: null, acceptedBy: "Ada Example", how: "phone", acceptedOn: "2026-10-02" } as const;

  it("is each person's and each proposal's own, and goes at its writer's sign-out alone", () => {
    acceptanceMemory("u1", "p1").remember(words);
    acceptanceMemory("u2", "p1").remember(words);
    expect(acceptanceMemory("u1", "p1").recall()).toBe(words);
    expect(acceptanceMemory("u1", "p2").recall()).toBeNull();
    forgetWords("u1");
    expect(acceptanceMemory("u1", "p1").recall()).toBeNull();
    expect(acceptanceMemory("u2", "p1").recall()).toBe(words);
    acceptanceMemory("u2", "p1").remember(null);
    expect(acceptanceMemory("u2", "p1").recall()).toBeNull();
  });
});

describe("a payment being written down", () => {
  const opened = openedWork(startPayment("received", [], "2026-10-28"));

  it("is each person's and each proposal's own, and tells any desk", () => {
    let told = 0;
    const stop = subscribeKept(() => { told += 1; });
    rememberPaymentWork("u1", "p1", opened);
    expect(recallPaymentWork("u1", "p1")).toBe(opened);
    expect(recallPaymentWork("u1", "p2")).toBeNull();
    expect(recallPaymentWork("u2", "p1")).toBeNull();
    rememberPaymentWork("u1", "p1", null);
    expect(recallPaymentWork("u1", "p1")).toBeNull();
    expect(told).toBe(2);
    stop();
  });

  it("holds a reload and counts its proposal once something was typed, and not for a form only opened", () => {
    useAuthStore.getState().setUser(person);
    rememberPaymentWork("u1", "p1", opened);
    expect(reloadHeld()).toBe(false);
    expect(proposalsWithWords("u1")).toBe(0);
    rememberPaymentWork("u1", "p1", { ...opened, unsaved: true });
    expect(reloadHeld()).toBe(true);
    expect(proposalsWithWords("u1")).toBe(1);
    rememberPaymentWork("u1", "p1", null);
    expect(reloadHeld()).toBe(false);
  });

  it("goes at its writer's sign-out, and another person's stays", () => {
    rememberPaymentWork("u1", "p1", { ...opened, unsaved: true });
    rememberPaymentWork("u2", "p1", { ...opened, unsaved: true });
    forgetWords("u1");
    expect(recallPaymentWork("u1", "p1")).toBeNull();
    expect(proposalsWithWords("u1")).toBe(0);
    expect(proposalsWithWords("u2")).toBe(1);
  });
});

describe("the clients' links a person has made", () => {
  it("are kept for the visit, each told to any desk, and gone at sign-out with the person's words", () => {
    const told = vi.fn();
    const stop = subscribeKept(told);
    expect(recallLinks("u1")).toBe(recallLinks("u2"));
    rememberLink("u1", "p1", "https://venue.example.test/p/one");
    rememberLink("u1", "p2", "https://venue.example.test/p/two");
    rememberLink("u1", "p1", "https://venue.example.test/p/three");
    expect(told).toHaveBeenCalledTimes(3);
    expect(recallLinks("u1")).toEqual({ p1: "https://venue.example.test/p/three", p2: "https://venue.example.test/p/two" });
    expect(recallLinks("u1")).toBe(recallLinks("u1"));
    // Another person at this screen is never shown them.
    expect(recallLinks("u2")).toEqual({});
    forgetWords("u1");
    stop();
    expect(recallLinks("u1")).toEqual({});
  });

  it("are not words to lose: no reload is asked about, and none are counted at sign-out", () => {
    useAuthStore.getState().setUser(person);
    rememberLink("u1", "p1", "https://venue.example.test/p/one");
    expect(proposalsWithWords("u1")).toBe(0);
    expect(reloadHeld()).toBe(false);
  });
});

describe("how far a proposal opened from its enquiry has come by itself", () => {
  it("is each person's own, moves on from where it is by now, and tells any desk only of a change", () => {
    let told = 0;
    const stop = subscribeKept(() => { told += 1; });
    expect(recallStart("u1", "p1")).toBeNull();
    moveStart("u1", "p1", () => ({ at: "arrived" }));
    moveStart("u1", "p1", (step) => step?.at === "arrived" ? { at: "reading" } : step);
    expect(recallStart("u1", "p1")).toEqual({ at: "reading" });
    expect(recallStart("u2", "p1")).toBeNull();
    expect(recallStart("u1", "p2")).toBeNull();
    expect(told).toBe(2);
    moveStart("u1", "p1", (step) => step);
    moveStart("u1", "p2", (step) => step);
    expect(told).toBe(2);
    moveStart("u1", "p1", () => null);
    expect(recallStart("u1", "p1")).toBeNull();
    expect(told).toBe(3);
    stop();
  });

  it("goes with the person at sign-out, and is no words of theirs before", () => {
    moveStart("u1", "p1", () => ({ at: "reading" }));
    moveStart("u2", "p1", () => ({ at: "reading" }));
    expect(proposalsWithWords("u1")).toBe(0);
    forgetWords("u1");
    expect(recallStart("u1", "p1")).toBeNull();
    expect(recallStart("u2", "p1")).toEqual({ at: "reading" });
    forgetProposalMemory();
    expect(recallStart("u2", "p1")).toBeNull();
  });
});
