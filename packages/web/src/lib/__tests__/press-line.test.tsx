import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTokenGetter } from "../../api/auth-bridge.js";
import { useAuthStore, type AuthUser } from "../../stores/auth-store.js";
import { letPageGo } from "../page-leave.js";
import { letPressesGo, pressLines, pressesOnTheirWay, usePressesOnTheirWay, type PressInLine } from "../press-line.js";

// ---------------------------------------------------------------------------
// Presses that wait for one another: in their turn, each once, by whoever made
// them or not at all, and never dropped by closing the page without a question.
// ---------------------------------------------------------------------------

const person = (id: string): AuthUser => ({ id, email: `${id}@venue.test`, role: "staff", platformRole: "none", venueId: "venue", name: id });
const signedIn = (id: string | null, accessIdentity: string | null = null): void => {
  act(() => { useAuthStore.setState({ user: id === null ? null : person(id), accessStatus: id === null ? "signed_out" : "ready", accessIdentity }); });
};
const checking = (): void => { act(() => { useAuthStore.setState({ user: null, accessStatus: "checking" }); }); };
/** Whose the browser's sign-in is by the provider's word. */
let identity: string | null;

interface Named extends PressInLine { readonly name: string }
const calls = pressLines<Named, () => void>((count) => `calls (${String(count)})`);
const visits = pressLines<Named, () => void>((count) => `visits (${String(count)})`);
/** What was sent, and how each is answered. */
let sent: { readonly name: string; readonly answered: () => Promise<void> }[];
const press = (name: string): Named => ({
  name,
  send: () => new Promise<void>((done) => { sent.push({ name, answered: () => act(async () => { done(); await new Promise((rested) => { setTimeout(rested, 0); }); }) }); }),
});
const names = (): readonly string[] => sent.map(({ name }) => name);
const waiting = (who: string, record: string): readonly string[] => calls.of(who, record).waiting.map(({ name }) => name);
const asksBeforeClosing = (): boolean => {
  const closing = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(closing);
  return closing.defaultPrevented;
};

beforeEach(() => {
  sent = [];
  identity = "ada";
  setTokenGetter(() => Promise.resolve("a token"), () => identity);
  signedIn("ada");
});
afterEach(() => {
  signedIn(null);
  cleanup();
  setTokenGetter(null);
  letPageGo(false);
  vi.restoreAllMocks();
});

describe("presses that wait for one another", () => {
  it("are sent one after another, in the order they were made; another record's do not wait for them", async () => {
    for (const name of ["one", "two", "three"]) calls.join("ada", "dinner", press(name));
    calls.join("ada", "lunch", press("elsewhere"));
    expect(names()).toEqual(["one", "elsewhere"]);
    expect(waiting("ada", "dinner")).toEqual(["one", "two", "three"]);
    await sent[0]?.answered();
    expect(names()).toEqual(["one", "elsewhere", "two"]);
    expect(waiting("ada", "dinner")).toEqual(["two", "three"]);
    await sent[2]?.answered();
    await sent[3]?.answered();
    expect([names(), waiting("ada", "dinner")]).toEqual([["one", "elsewhere", "two", "three"], []]);
  });

  it("are known to every page that shows the record, the one opened later too", async () => {
    function Page({ record }: { readonly record: string }): ReactElement {
      return <p>{record}: {calls.useWaiting("ada", record).map(({ name }) => name).join(", ")}</p>;
    }
    act(() => { calls.join("ada", "dinner", press("one")); });
    render(<><Page record="dinner" /><Page record="lunch" /></>);
    act(() => { calls.join("ada", "dinner", press("two")); });
    expect(screen.getAllByText(/:/u).map((page) => page.textContent)).toEqual(["dinner: one, two", "lunch: "]);
    await sent[0]?.answered();
    expect(screen.getByText(/^dinner/u).textContent).toBe("dinner: two");
  });

  it("leave the ones behind the first unsent where what they were made on stands no more", async () => {
    for (const name of ["one", "two", "three"]) calls.join("ada", "dinner", press(name));
    calls.keepTheFirst("ada", "dinner");
    expect(waiting("ada", "dinner")).toEqual(["one"]);
    await sent[0]?.answered();
    expect(names()).toEqual(["one"]);
  });

  it("are asked about before the page is closed, until the last of any kind has been answered", async () => {
    expect(asksBeforeClosing()).toBe(false);
    calls.join("ada", "dinner", press("one"));
    visits.join("ada", "dinner", press("two"));
    expect(asksBeforeClosing()).toBe(true);
    await sent[0]?.answered();
    expect(asksBeforeClosing()).toBe(true);
    // The way out that has asked already is not asked a second time.
    letPageGo(true);
    expect(asksBeforeClosing()).toBe(false);
    letPageGo(false);
    await sent[1]?.answered();
    expect(asksBeforeClosing()).toBe(false);
  });
});

describe("a press belongs to whoever made it", () => {
  it.each<[what: string, becomes: () => void]>([
    ["somebody else is signed in", () => { identity = "ben"; signedIn("ben"); }],
    ["the provider says that the sign-in is somebody else's, and this page has yet to hear it", () => { identity = "ben"; }],
    ["they have signed out", () => { identity = null; signedIn(null); }],
  ])("and is not sent once %s", async (_what, becomes) => {
    for (const name of ["one", "two"]) calls.join("ada", "dinner", press(name));
    becomes();
    await sent[0]?.answered();
    expect([names(), waiting("ada", "dinner"), asksBeforeClosing()]).toEqual([["one"], [], false]);
    // Nor when they come back: they would press again.
    identity = "ada";
    signedIn("ada");
    expect(names()).toEqual(["one"]);
  });

  it("and is theirs by the sign-in that this page was confirmed for, also where the provider had not said whose it is", async () => {
    signedIn("ada", "ada");
    identity = null;
    for (const name of ["one", "two"]) calls.join("ada", "dinner", press(name));
    identity = "ben";
    await sent[0]?.answered();
    expect([names(), waiting("ada", "dinner"), asksBeforeClosing()]).toEqual([["one"], [], false]);
  });

  it("and is not sent at all where the provider already has somebody else, and this page has yet to hear it", () => {
    signedIn("ada", "ada");
    identity = "ben";
    calls.join("ada", "dinner", press("one"));
    expect([names(), waiting("ada", "dinner"), asksBeforeClosing()]).toEqual([[], [], false]);
  });

  it("waits while their access is checked, and goes on once they are confirmed", async () => {
    const line = calls.of("ada", "dinner");
    for (const name of ["one", "two"]) calls.join("ada", "dinner", press(name));
    checking();
    await sent[0]?.answered();
    expect([names(), waiting("ada", "dinner"), asksBeforeClosing()]).toEqual([["one"], ["two"], true]);
    signedIn("ada");
    expect(names()).toEqual(["one", "two"]);
    // Said twice, it is sent once.
    signedIn("ada");
    expect(names()).toEqual(["one", "two"]);
    expect(calls.of("ada", "dinner")).toBe(line);
  });

  it("waits so for nobody else: what comes after the check is another person's", async () => {
    for (const name of ["one", "two"]) calls.join("ada", "dinner", press(name));
    checking();
    identity = "ben";
    signedIn("ben");
    calls.join("ben", "dinner", press("ben's"));
    await sent[0]?.answered();
    expect([names(), waiting("ada", "dinner"), waiting("ben", "dinner")]).toEqual([["one", "ben's"], [], ["ben's"]]);
  });
});

describe("what is on its way, for the question at Sign Out", () => {
  it("is named by its kind, all records of one person together, and kept up to date", async () => {
    function Question(): ReactElement { return <p>On its way: {usePressesOnTheirWay("ada").join(" and ")}</p>; }
    render(<Question />);
    act(() => {
      calls.join("ada", "dinner", press("one"));
      calls.join("ada", "lunch", press("two"));
      visits.join("ada", "dinner", press("three"));
    });
    expect(pressesOnTheirWay("ada")).toEqual(["calls (2)", "visits (1)"]);
    expect(pressesOnTheirWay("ben")).toEqual([]);
    expect(screen.getByText(/^On its way/u).textContent).toBe("On its way: calls (2) and visits (1)");
    await sent[2]?.answered();
    expect(screen.getByText(/^On its way/u).textContent).toBe("On its way: calls (2)");
  });

  it("is not sent any more once they choose not to wait for it", async () => {
    for (const name of ["one", "two"]) calls.join("ada", "dinner", press(name));
    visits.join("ada", "dinner", press("three"));
    act(() => { letPressesGo("ada"); });
    expect([pressesOnTheirWay("ada"), asksBeforeClosing()]).toEqual([[], false]);
    await sent[0]?.answered();
    expect(names()).toEqual(["one", "three"]);
  });
});
