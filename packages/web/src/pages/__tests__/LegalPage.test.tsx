import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render as renderAlone, screen, type RenderResult } from "@testing-library/react";
import { EVENT_LAYOUT_START_KEPT_MS } from "../../lib/event-layout-starts.js";
import { REMOVABLE_AFTER_MS } from "../../lib/kept-work.js";
import { MAX_PLANNER_DRAFT_AGE_MS } from "../../lib/planner-draft-storage.js";
import { MEASUREMENT_DECLINED_KEY, measurementDeclined, setMeasurementDeclined } from "../../observability/measurement-choice.js";
import {
  DIETARY_MEMORY_CONSENT,
  DIETARY_MEMORY_MONTHS_UNUSED,
  DIETARY_NOTE_RETENTION,
  GUEST_ENQUIRY_LIMITS,
  NIGHT_PHOTO_MONTHS,
  PAYMENT_METHODS,
  SUPPLIER_ARRIVAL_RETENTION,
  findUnsupportedProposalClaim,
  type PaymentMethod,
} from "@omnitwin/types";
import { LegalPage } from "../LegalPage.js";
import { HOME_FOOT_ABOUT } from "../home-copy.js";

// ---------------------------------------------------------------------------
// LegalPage — the three public legal documents.
//
// Contract under test: each route renders a real document, not a promise of
// one. The placeholder these pages replaced said "will be updated with full
// details before launch" on a page that sat under a form collecting names,
// emails and phone numbers, so the forward-looking-language assertion below is
// the point of this file, not decoration.
// ---------------------------------------------------------------------------

const TYPES = ["accessibility", "privacy", "terms"] as const;

/** Where the API keeps the public enquiry route's limits, which the privacy
 *  policy states to the people whose details that route takes. */
const API_ENQUIRY_LIMITS = resolve(import.meta.dirname, "../../../../api/src/services/enquiry-limits.ts");

/** Language that promises a document instead of being one. */
const PLACEHOLDER_PHRASES = [
  "will be updated",
  "before launch",
  "coming soon",
  "tbd",
  "lorem ipsum",
  "placeholder",
] as const;

/** Every processor named in the privacy policy must be one actually in use —
 *  and every one actually in use must be named. */
const SUB_PROCESSORS = [
  "Neon",
  "Railway",
  "Vercel",
  "Resend",
  "Clerk",
  "Sentry",
  "Cloudflare R2",
  "Anthropic",
  "Stripe",
] as const;

/** Its links home and to the other two open inside the app, so it always stands in a router. */
function render(page: ReactElement): RenderResult {
  return renderAlone(page, { wrapper: MemoryRouter });
}

function textOf(type: (typeof TYPES)[number]): string {
  render(<LegalPage type={type} />);
  const root = document.querySelector(".lg-root");
  expect(root).not.toBeNull();
  return root?.textContent ?? "";
}

/** What a section of the document says beside one of its terms; empty where it has no such term. */
function saidOf(sectionId: string, term: string): string {
  const terms = [...(document.getElementById(sectionId)?.querySelectorAll("dt") ?? [])];
  return terms.find((dt) => dt.textContent === term)?.nextElementSibling?.textContent ?? "";
}

afterEach(() => {
  cleanup();
  // The choice's own memory and the tab's copy too, so one test's press never reaches the next.
  setMeasurementDeclined(false);
  window.localStorage.clear();
  window.sessionStorage.clear();
});

/** The switch's status lines: measured, and declined where the browser would
 *  not keep it (kept for the tab, or for this page only). */
const MEASURED = "Your visits may be measured, as described above.";
const NOT_KEPT_TAB = "This browser would not let us keep your choice, so it holds only in this tab, until you close it.";
const NOT_KEPT_PAGE = "This browser would not let us keep your choice, so it holds only until you leave this page.";
const STORAGE_REFUSED = "This browser blocks our site's storage, so your visits in this browser are never measured.";
const NOT_MEASURED = "Your visits in this browser are not measured.";
const BROWSER_ASKS = "Your browser asks sites not to measure you, so your visits are not measured.";

/** A browser that asks every site not to measure, by either signal or both. */
const ASKING: readonly (readonly [string, { readonly globalPrivacyControl?: boolean; readonly doNotTrack?: string }])[] = [
  ["Global Privacy Control", { globalPrivacyControl: true }],
  ["Do Not Track", { doNotTrack: "1" }],
  ["both", { globalPrivacyControl: true, doNotTrack: "1" }],
];

/** Runs with this browser sending the given signals, and takes them away after. */
function withSignals(signals: (typeof ASKING)[number][1], run: () => void): void {
  const sent: Readonly<Record<string, unknown>> = { ...signals };
  for (const [name, value] of Object.entries(sent)) Object.defineProperty(navigator, name, { configurable: true, value });
  try {
    run();
  } finally {
    for (const name of Object.keys(sent)) Reflect.deleteProperty(navigator, name);
  }
}

/** A storage that reads but will not write (full), over the given map. */
const fullStorage = (kept: Map<string, string>): Pick<Storage, "getItem" | "setItem" | "removeItem"> => ({
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: () => { throw new Error("QuotaExceededError"); },
  removeItem: (key: string) => { kept.delete(key); },
});

/** Runs with a browser storage that will not write (full), over a map the
 *  test can change as another tab would, and puts the real one back after: a
 *  spy on happy-dom's storage is not restored and leaks into later tests.
 *  With `tabFull`, this tab's session storage is full too. */
function withFullStorage(run: (kept: Map<string, string>) => void, tabFull = false): void {
  const realLocal = window.localStorage;
  const realSession = window.sessionStorage;
  const kept = new Map<string, string>();
  Object.defineProperty(window, "localStorage", { configurable: true, value: fullStorage(kept) });
  if (tabFull) Object.defineProperty(window, "sessionStorage", { configurable: true, value: fullStorage(new Map()) });
  try {
    run(kept);
  } finally {
    setMeasurementDeclined(false);
    Object.defineProperty(window, "localStorage", { configurable: true, value: realLocal });
    Object.defineProperty(window, "sessionStorage", { configurable: true, value: realSession });
  }
}

describe("every document", () => {
  it.each(TYPES)("renders its own heading — %s", (type) => {
    render(<LegalPage type={type} />);
    const headings = screen.getAllByRole("heading", { level: 1 });
    expect(headings).toHaveLength(1);
    const expected = {
      accessibility: "Accessibility Statement",
      privacy: "Privacy Policy",
      terms: "Terms of Service",
    }[type];
    expect(headings[0]?.textContent).toBe(expected);
  });

  it.each(TYPES)("carries no forward-looking placeholder language — %s", (type) => {
    const lower = textOf(type).toLowerCase();
    for (const phrase of PLACEHOLDER_PHRASES) {
      expect(lower, `${type} still promises a future document: "${phrase}"`).not.toContain(phrase);
    }
  });

  it.each(TYPES)("shows a machine-readable last-updated date — %s", (type) => {
    render(<LegalPage type={type} />);
    const time = document.querySelector("time");
    // Each document carries its own date: the terms on 27 December, when they
    // stopped saying that a date is free until it is confirmed; the
    // accessibility statement on the same day, when it said what a keyboard
    // cannot do in the planner; and the privacy policy on the day it went live, when it
    // described the page-speed measurements, their lawful basis and their
    // switch (T-685), again on 22 November, when it said what the Day Board
    // keeps of suppliers and for how long (T-692), on 23 December, when it
    // gave the enquiry form's limits as they are now (T-963), and on
    // 27 December, when it said what the team writes down of a call (T-1024),
    // of a payment made another way than by card on Stripe's page (T-943) and
    // at the end of a night (T-1087), and what the browser keeps.
    const expected = {
      terms: { iso: "2026-12-27", text: "27 December 2026" },
      accessibility: { iso: "2026-12-27", text: "27 December 2026" },
      privacy: { iso: "2026-12-27", text: "27 December 2026" },
    }[type];
    expect(time?.getAttribute("datetime")).toBe(expected.iso);
    expect(time?.textContent).toBe(expected.text);
  });

  it.each(TYPES)("gives a contents list and real section anchors — %s", (type) => {
    render(<LegalPage type={type} />);
    const tocLinks = Array.from(
      document.querySelectorAll<HTMLAnchorElement>(".lg-toc-list a"),
    );
    expect(tocLinks.length).toBeGreaterThanOrEqual(6);
    for (const link of tocLinks) {
      const id = link.getAttribute("href")?.replace("#", "") ?? "";
      expect(document.getElementById(id), `${type} contents entry "${id}" has no section`).not.toBeNull();
    }
    // One numbered h2 per section — the contents heading carries its own class.
    expect(document.querySelectorAll(".lg-heading").length).toBe(tocLinks.length);
  });

  it.each(TYPES)("keeps every claim inside the house claim guard — %s", (type) => {
    expect(findUnsupportedProposalClaim(textOf(type))).toBeNull();
  });

  it.each(TYPES)("names the venue and gives a route to a person — %s", (type) => {
    const text = textOf(type);
    expect(text).toContain("The Trades House of Glasgow");
    expect(text).toContain("info@tradeshallglasgow.co.uk");
    expect(text).toContain("+44 141 552 2418");
  });
});

/** All that an entry of a section says, with its second paragraph; empty where the section has no such entry. */
function entryOf(sectionId: string, term: string): string {
  const terms = [...(document.getElementById(sectionId)?.querySelectorAll("dt") ?? [])];
  const entry = terms.find((dt) => dt.textContent === term)?.closest("div");
  return [...(entry?.querySelectorAll("dd") ?? [])].map((said) => said.textContent).join(" ");
}

describe("the privacy policy", () => {
  // T-685: before the page-speed timings may be switched on, the page says what
  // they are and offers a way to object that works on every browser.
  it("says what the page-speed measurements are, and its switch turns them off in this browser", () => {
    render(<LegalPage type="privacy" />);
    const page = document.body.textContent ?? "";
    expect(page).toContain("How fast our pages are");
    expect(page).toContain("delete them after 90 days");
    expect(page).toContain("It does not send the address of the page you opened");
    // Only what is true of the real system (12 November 2026): one of the four
    // is a layout score, not a time; the host's own request logs record the
    // address; and Safari clears the stored choice.
    // CLS is followed until the page is hidden, not only while it loads (13 November).
    expect(page).toContain("how much its content shifted while it was open (four measurements, each rated good, needs improvement or poor)");
    expect(page).not.toContain("shifted as it loaded");
    expect(page).not.toContain("four timings");
    expect(page).toContain("our own server does not log it; our hosting provider's standard request logs record it");
    expect(page).not.toContain("we do not keep that with the timings or log it");
    expect(page).toContain("until the browser clears our site's data (Safari does this after about a week without a visit)");
    // 13 November (Blake: "Apply all three"): what is kept, the GPC and DNT
    // sentence as the code keeps it (a signal only the server sees discards
    // the report), and a lawful basis, with no claim of running no analytics.
    // Later on 13 November (Blake: "Apply all three", "Add the sentence"): all
    // a row keeps beside the measurement, how long, and why no consent.
    expect(page).toContain("We keep each measurement with only the kind of page, the kind of device and the day it arrived (not the time). We use them only to make the site faster, and delete them after 90 days.");
    expect(page).not.toContain("with only the day it arrived");
    expect(page).toContain("Page-speed measurements");
    expect(page).toContain("Deleted 90 days after the day they arrived.");
    // Later on 13 November (Blake: "Name every condition"): PECR Schedule A1
    // paragraph 5(1)(b) to (e), not a part of them.
    expect(page).toContain("Nor is consent required for measuring how fast our pages are: the same Regulations allow it when it is done only to collect statistics about how the site is used so that we can improve it, the information is shared with no one except to help us improve the site, you are given clear and comprehensive information about its purpose, and you have a simple, free way to object and have not used it, such as the \"Don't measure my visits\" switch (see \"How fast our pages are\").");
    expect(page).not.toContain("you are told about it");
    // And (Blake: "Strip browser details, say so"): the error monitor's timing
    // records, sent whether or not anything failed, in both places it is named;
    // "internet address", as the page also calls a page's URL its address
    // (Blake, 20 November 2026: "Say "internet address"").
    expect(page).toContain("Our server also sends it a timing record for about one request in ten, saying which kind of request it was and how long it took, with no internet address, identifier or browser details.");
    expect(page).toContain("Error monitoring. It records technical diagnostics when something in the site fails, so that we can fix it, and a timing record for about one request in ten, with no internet address, identifier or browser details.");
    expect(page).not.toContain("with no address, identifier");
    expect(page).toContain("your visit is not measured, and anything that arrives with either signal is discarded");
    expect(page).not.toContain("nothing is measured or sent");
    expect(page).toContain("Measuring how fast our pages are");
    expect(page).toContain("Article 6(1)(f): our legitimate interest in a fast, working site.");
    expect(page).toContain("We run no third-party analytics product");
    expect(page).not.toContain("We run no analytics product");
    // The storage list names what the switch keeps.
    expect(page).toContain("Your page-speed choice");
    const button = screen.getByRole("button", { name: "Don't measure my visits" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("status").textContent).toBe(MEASURED);
    fireEvent.click(button);
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(measurementDeclined()).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("Your visits in this browser are not measured.");
    // And back: the switch and its status say so too (#355's code review).
    fireEvent.click(button);
    expect(measurementDeclined()).toBe(false);
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("status").textContent).toBe(MEASURED);
  });

  // Blake, 13 November 2026 ("Keep it for the tab"): kept for the tab, and said so.
  it("says plainly when the browser would not keep the choice, and that it holds for this tab", () => {
    withFullStorage(() => {
      render(<LegalPage type="privacy" />);
      fireEvent.click(screen.getByRole("button", { name: "Don't measure my visits" }));
      expect(screen.getByRole("status").textContent).toBe(NOT_KEPT_TAB);
    });
  });

  it("says it holds only on this page where the tab will not keep it either", () => {
    withFullStorage(() => {
      render(<LegalPage type="privacy" />);
      fireEvent.click(screen.getByRole("button", { name: "Don't measure my visits" }));
      expect(screen.getByRole("button", { name: "Don't measure my visits" }).getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByRole("status").textContent).toBe(NOT_KEPT_PAGE);
    }, true);
  });

  // #355's reviews (13 November 2026): the switch read once, when shown, so a
  // return to the page said the choice was kept when the browser had not kept it.
  it("still says so when the visitor comes back to the page", () => {
    withFullStorage(() => {
      const first = render(<LegalPage type="privacy" />);
      fireEvent.click(screen.getByRole("button", { name: "Don't measure my visits" }));
      expect(screen.getByRole("status").textContent).toBe(NOT_KEPT_TAB);
      first.unmount();
      render(<LegalPage type="privacy" />);
      expect(screen.getByRole("button", { name: "Don't measure my visits" }).getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByRole("status").textContent).toBe(NOT_KEPT_TAB);
    });
  });

  // #355's verifications (13 November): the switch must follow another tab's
  // press made while this tab was away from the page, even over this tab's
  // own press that the browser would not keep, and undo a choice kept from an
  // earlier visit.
  it("shows another tab's press made while the visitor was away from the page", () => {
    withFullStorage((kept) => {
      const first = render(<LegalPage type="privacy" />);
      fireEvent.click(screen.getByRole("button", { name: "Don't measure my visits" }));
      expect(screen.getByRole("status").textContent).toBe(NOT_KEPT_TAB);
      first.unmount();
      // Another tab, with room by then, turns it on and then off while this one is on another page.
      kept.set(MEASUREMENT_DECLINED_KEY, "1");
      fireEvent(window, new StorageEvent("storage", { key: MEASUREMENT_DECLINED_KEY, oldValue: null, newValue: "1" }));
      kept.delete(MEASUREMENT_DECLINED_KEY);
      fireEvent(window, new StorageEvent("storage", { key: MEASUREMENT_DECLINED_KEY, oldValue: "1", newValue: null }));
      render(<LegalPage type="privacy" />);
      expect(screen.getByRole("button", { name: "Don't measure my visits" }).getAttribute("aria-pressed")).toBe("false");
      expect(screen.getByRole("status").textContent).toBe(MEASURED);
    });
  });

  it("undoes a choice kept from an earlier visit", () => {
    window.localStorage.setItem(MEASUREMENT_DECLINED_KEY, "1");
    render(<LegalPage type="privacy" />);
    const button = screen.getByRole("button", { name: "Don't measure my visits" });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("status").textContent).toBe("Your visits in this browser are not measured.");
    fireEvent.click(button);
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("status").textContent).toBe(MEASURED);
    expect(measurementDeclined()).toBe(false);
  });

  // #355's code review: a press in another tab of this browser shows here too.
  it("shows a choice made in another tab of this browser", () => {
    render(<LegalPage type="privacy" />);
    const button = screen.getByRole("button", { name: "Don't measure my visits" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    window.localStorage.setItem(MEASUREMENT_DECLINED_KEY, "1");
    fireEvent(window, new StorageEvent("storage", { key: MEASUREMENT_DECLINED_KEY, oldValue: null, newValue: "1" }));
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("status").textContent).toBe("Your visits in this browser are not measured.");
    window.localStorage.removeItem(MEASUREMENT_DECLINED_KEY);
    fireEvent(window, new StorageEvent("storage", { key: MEASUREMENT_DECLINED_KEY, oldValue: "1", newValue: null }));
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("status").textContent).toBe(MEASURED);
  });

  // #355's review (13 November 2026): where the browser refuses its storage
  // altogether, the visitor is never measured, whatever they press, so the
  // status must not say the choice lasts only until they leave; and it says
  // why the press changes nothing (Blake, 13 November: "Change both").
  it("says a browser that refuses its storage is never measured, and why, whatever is pressed", () => {
    const real = window.localStorage;
    const refuse = (): never => { throw new Error("blocked"); };
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: { getItem: refuse, setItem: refuse, removeItem: refuse },
    });
    try {
      render(<LegalPage type="privacy" />);
      const button = screen.getByRole("button", { name: "Don't measure my visits" });
      expect(button.getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByRole("status").textContent).toBe(STORAGE_REFUSED);
      // #355's review (WZ9, 18 November 2026): a press that changed nothing
      // said nothing to a screen reader, so the switch says it is unavailable,
      // with the status line as its description.
      expect(button.getAttribute("aria-disabled")).toBe("true");
      const described = button.getAttribute("aria-describedby") ?? "";
      expect(document.getElementById(described)).toBe(screen.getByRole("status"));
      fireEvent.click(button);
      expect(button.getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByRole("status").textContent).toBe(STORAGE_REFUSED);
    } finally {
      Object.defineProperty(window, "localStorage", { configurable: true, value: real });
      setMeasurementDeclined(false);
    }
  });

  // The switch read only what is stored, so it told a visitor whose browser asks
  // every site not to measure that their visits may be measured. They never were.
  it.each(ASKING)("says a browser that asks sites not to measure is not measured, and why a press changes nothing — %s", (_signal, signals) => {
    withSignals(signals, () => {
      render(<LegalPage type="privacy" />);
      const button = screen.getByRole("button", { name: "Don't measure my visits" });
      expect(button.getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByRole("status").textContent).toBe(BROWSER_ASKS);
      expect(button.getAttribute("aria-disabled")).toBe("true");
      expect(document.getElementById(button.getAttribute("aria-describedby") ?? "")).toBe(screen.getByRole("status"));
      fireEvent.click(button);
      expect(button.getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByRole("status").textContent).toBe(BROWSER_ASKS);
      // The press is not kept for later either: the page said that it changes nothing.
      expect(window.localStorage.getItem(MEASUREMENT_DECLINED_KEY)).toBeNull();
      cleanup();
    });
    render(<LegalPage type="privacy" />);
    expect(screen.getByRole("status").textContent).toBe(MEASURED);
    expect(screen.getByRole("button", { name: "Don't measure my visits" }).hasAttribute("aria-disabled")).toBe(false);
  });

  it.each(ASKING)("shows the visitor's own choice again, to be undone, once the browser no longer asks — %s", (_signal, signals) => {
    window.localStorage.setItem(MEASUREMENT_DECLINED_KEY, "1");
    withSignals(signals, () => {
      render(<LegalPage type="privacy" />);
      expect(screen.getByRole("status").textContent).toBe(BROWSER_ASKS);
      fireEvent.click(screen.getByRole("button", { name: "Don't measure my visits" }));
      expect(window.localStorage.getItem(MEASUREMENT_DECLINED_KEY)).toBe("1");
      cleanup();
    });
    render(<LegalPage type="privacy" />);
    const button = screen.getByRole("button", { name: "Don't measure my visits" });
    expect(screen.getByRole("status").textContent).toBe(NOT_MEASURED);
    expect(button.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button);
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("status").textContent).toBe(MEASURED);
  });

  it("says that the browser asks where it also refuses its storage", () => {
    const real = window.localStorage;
    const refuse = (): never => { throw new Error("blocked"); };
    Object.defineProperty(window, "localStorage", { configurable: true, value: { getItem: refuse, setItem: refuse, removeItem: refuse } });
    try {
      withSignals({ globalPrivacyControl: true }, () => {
        render(<LegalPage type="privacy" />);
        expect(screen.getByRole("status").textContent).toBe(BROWSER_ASKS);
        cleanup();
      });
      render(<LegalPage type="privacy" />);
      expect(screen.getByRole("status").textContent).toBe(STORAGE_REFUSED);
    } finally {
      Object.defineProperty(window, "localStorage", { configurable: true, value: real });
      setMeasurementDeclined(false);
    }
  });

  it("leaves the switch available, with no description, wherever the browser keeps the choice", () => {
    render(<LegalPage type="privacy" />);
    const button = screen.getByRole("button", { name: "Don't measure my visits" });
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    expect(button.hasAttribute("aria-describedby")).toBe(false);
    fireEvent.click(button);
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    expect(measurementDeclined()).toBe(true);
  });

  // #355's review (WZ9): the sentences that say to use the switch (its own
  // paragraph, the lawful basis, the cookies paragraph and the storage list)
  // link to it, and every such link on every document has its target there.
  it.each(TYPES)("links each mention of the switch to the switch on the same page — %s", (type) => {
    const page = textOf(type);
    const mentions = page.split("\"Don't measure my visits\" switch").length - 1;
    const links = [...document.querySelectorAll<HTMLAnchorElement>("a[href^='#']")]
      .filter((link) => link.textContent === "\"Don't measure my visits\" switch");
    expect(links).toHaveLength(mentions);
    if (type === "privacy") expect(mentions).toBeGreaterThanOrEqual(4);
    for (const link of links) {
      const target = document.getElementById(link.getAttribute("href")?.slice(1) ?? "");
      expect(target).toBe(screen.getByRole("button", { name: "Don't measure my visits" }));
    }
  });

  // The sitemap tells search engines when each policy last changed; a policy
  // re-dated without its sitemap entry would say otherwise (13 November 2026).
  it("dates each policy in the sitemap as the page dates itself", () => {
    const sitemap = readFileSync(resolve("public/sitemap.xml"), "utf8");
    for (const [type, path] of [["privacy", "/privacy"], ["terms", "/terms"], ["accessibility", "/accessibility"]] as const) {
      const { unmount } = render(<LegalPage type={type} />);
      const iso = document.querySelector("time")?.getAttribute("datetime") ?? "";
      const entry = new RegExp(`<loc>https://venviewer\\.com${path}</loc>\\s*<lastmod>([0-9-]+)</lastmod>`, "u").exec(sitemap);
      expect(entry?.[1], path).toBe(iso);
      unmount();
    }
  });

  it("says what the dietary note is, who reads it, that logs leave it out, and how long it is kept", () => {
    const text = textOf("privacy");
    expect(text).toContain("Dietary and allergy notes for an event");
    expect(text).toContain("The note is health information.");
    expect(text).toContain("Please give allergens and numbers, not guests' names.");
    expect(text).toContain("The note is kept out of our server logs and error reports.");
    // The period comes from the one definition the retention pass runs on.
    expect(text).toContain(`${String(DIETARY_NOTE_RETENTION.daysAfterEvent)} days after the event`);
    expect(text).toContain("24 months after it last changed");
  });

  it("describes both paths for the note: left unticked, and remembered with the planner's account", () => {
    const text = textOf("privacy");
    // The box, word for word as the planner shows it, and that it starts unticked.
    expect(text).toContain(`asked "${DIETARY_MEMORY_CONSENT.question}" The box starts unticked.`);
    expect(text).toContain("Left unticked, the note stays with that event only.");
    expect(text).toContain("we record who ticked the box, when, and the words beside it");
    expect(text).toContain("They can see and remove that copy at any time.");
    // How long the remembered copy is kept, from the same definition the API runs on.
    expect(text).toContain("An allergy note you asked us to remember");
    expect(text).toContain(`If ${String(DIETARY_MEMORY_MONTHS_UNUSED)} months pass without it being saved with a layout, we remove it.`);
    // Withdrawal is real and immediate.
    expect(text).toContain("you can take that back at any time");
    const link = screen.getByRole("link", { name: "See or remove them (sign in first)" });
    expect(link.getAttribute("href")).toBe("/account/allergy-notes");
  });

  it("says what the Day Board keeps of suppliers, and that only their contact and note go, a year after the booking", () => {
    const text = textOf("privacy");
    expect(text).toContain("Suppliers coming to an event");
    expect(text).toContain("a contact for the day and a short note");
    // Who sees them: the venue's staff, and Venviewer's operators, whom the API admits too.
    expect(text).toContain("These are seen by the venue's staff and by the people at Venviewer who run the service.");
    // The period comes from the one definition the nightly pass runs on (Blake, 12 November 2026).
    expect(text).toContain(`removed ${String(SUPPLIER_ARRIVAL_RETENTION.daysAfterBooking)} days after the booking ends`);
    // The names on the door marks are kept, and the page says so.
    expect(text).toContain("they are the venue's record of who was in the building, and are kept after a member of staff's account is deleted");
  });

  it("says what is kept when a supplier is emailed their page, who sees it, and that whom it went to goes with their contact for the day", () => {
    const text = textOf("privacy");
    expect(text).toContain("When the venue makes a supplier a page with their part in the event, we keep the contact's name, address and phone number with it and, where it is emailed, the address it went to, when it was sent, and which member of staff sent it. The venue's staff record when each supplier arrives");
    expect(text).toContain(`removed ${String(SUPPLIER_ARRIVAL_RETENTION.daysAfterBooking)} days after the booking ends. So are the contact's name, address and phone number kept with a page made for a supplier, and the address it was sent to, counted from the end of the event's last booking; without a booking, from the event's own time or else the page's last day.`);
    expect(text).toContain("That the page was sent, when and by which member of staff stays with the event's records.");
    expect(text).toContain("the contact and note, and the address a supplier's page was sent to, are ordinary business details");
  });

  it("gives the lawful basis for suppliers' contacts and the names on door marks: legitimate interests", () => {
    textOf("privacy");
    const basis = document.getElementById("why-we-use-it");
    const term = [...(basis?.querySelectorAll("dt") ?? [])].find((dt) => dt.textContent === "Receiving suppliers at the door");
    const detail = term?.nextElementSibling?.textContent ?? "";
    expect(detail).toMatch(/^Article 6\(1\)\(f\), legitimate interests:/u);
    expect(detail).toContain("a supplier's contact and note for the day");
    expect(detail).toContain("the names of the staff who marked them in and out");
    // Blake's word, and the app's: an account is deleted (Clerk's user.deleted).
    expect(detail).toContain("after a member of staff's account is deleted");
  });

  it("names no lawful condition for the health note: that is the venue adviser's to confirm", () => {
    const text = textOf("privacy");
    for (const claim of ["Article 9", "explicit consent", "9(2)"]) {
      expect(text, `privacy policy claims "${claim}"`).not.toContain(claim);
    }
  });

  it("says what the opening and lock-up checks keep of the staff who tick them, on what basis, and that the names stay", () => {
    render(<LegalPage type="privacy" />);
    const section = (id: string): string => document.getElementById(id)?.textContent ?? "";
    // What is held: the name, the staff account and the time on each tick and each tick taken back.
    expect(section("other-information")).toContain("Opening and lock-up checks");
    expect(section("other-information")).toContain("When a member of its staff ticks a check, or takes a tick back, we record their name, their staff account and the time with it.");
    // Who sees them: the venue's staff, and Venviewer's operators, whom the API admits too.
    const held = [...(document.getElementById("other-information")?.querySelectorAll("dt") ?? [])].find((dt) => dt.textContent === "Opening and lock-up checks");
    expect(held?.nextElementSibling?.textContent).toMatch(/These are seen by the venue's staff and by the people at Venviewer who run the service\.$/u);
    // Its own lawful basis, on the venue's record of who did each check (Blake, 12 November 2026).
    expect(section("why-we-use-it")).toContain("Opening and lock-up checks");
    expect(section("why-we-use-it")).toContain("Article 6(1)(f), legitimate interests: keeping the building safe and secure, and keeping the venue's record of who did each opening and lock-up check, and when.");
    expect(section("why-we-use-it")).toContain("the record holds their name, their staff account and the time");
    // How long: the names stay after a member of staff's account is deleted.
    expect(section("how-long")).toContain("Opening and lock-up checks");
    expect(section("how-long")).toContain("is kept with the name and staff account of the member of staff who made it and the time");
    expect(section("how-long")).toContain("it is the venue's record of who did each check, so it is kept after a member of staff's account is deleted.");
  });

  it("names the ICO with a route to complain", () => {
    const text = textOf("privacy");
    expect(text).toContain("Information Commissioner's Office");
    expect(text).toContain("ico.org.uk");
    expect(text).toContain("0303 123 1113");
  });

  it("names every sub-processor actually in use", () => {
    const text = textOf("privacy");
    for (const processor of SUB_PROCESSORS) {
      expect(text, `privacy policy does not name ${processor}`).toContain(processor);
    }
  });

  // Release audit ai-1: the events team's AI help sends an enquiry's words to
  // Anthropic, so the policy names it, says what is sent and what is not (as
  // the code that builds each request sends it), and that a person decides.
  it("names Anthropic for AI help, what it is sent, what it is not, and that a person decides", () => {
    render(<LegalPage type="privacy" />);
    const section = document.getElementById("who-else");
    const text = section?.textContent ?? "";
    expect(text).toContain("Anthropic");
    expect(text).toContain("used only when a member of the team asks for it");
    // All three paths: the summary, the proposal's message and the planner's brief reader.
    expect(text).toContain("a summary of your enquiry, the wording of a message to you about a proposal, or reading a description of your event");
    expect(text).toContain("where your enquiry stands and the day it arrived");
    expect(text).toContain("Email addresses and phone numbers it can recognise in those words are taken out first; anything else written there, such as a name, is sent as written.");
    expect(text).toContain("A message to you is also sent your name, so that it can address you.");
    expect(text).toContain("The email address and phone number you gave in the enquiry form's own fields are not sent.");
    expect(text).toContain("nothing it writes is sent to you without a person choosing to send it");
  });

  // v1.0 final review: clients and planners sign in too (/login and /register
  // are public, and a new account's default role is planner), so no part of
  // the policy may describe accounts as venue staff's alone.
  it("says clients and planners sign in, not only venue staff", () => {
    render(<LegalPage type="privacy" />);
    const held = document.getElementById("other-information")?.textContent ?? "";
    expect(held).toContain("Clients, planners and people who work for the venue can have an account on the planning tools.");
    expect(held).toContain("You do not need an account to send an enquiry.");
    expect(held).not.toContain("This part of the policy is about them, not about you as a visitor.");
    const cookies = document.getElementById("cookies")?.textContent ?? "";
    expect(cookies).toContain("so that clients, planners and venue staff with an account stay signed in");
    const processors = document.getElementById("who-else")?.textContent ?? "";
    expect(processors).toContain("It handles sign-in for clients, planners and venue staff");
    expect(processors).not.toContain("It handles staff sign-in");
  });

  it("says the site serves its own typefaces, and names the two pages that still use Google Fonts", () => {
    render(<LegalPage type="privacy" />);
    const cookies = document.getElementById("cookies")?.textContent ?? "";
    expect(cookies).toContain("The typefaces used by this site are served by the site itself, not by Google.");
    expect(cookies).toContain("/amissing-book/");
    expect(cookies).toContain("/trades-house-media/leaflet.html");
    // Visitors reach the leaflet at /trades-house/leaflet, which frames the file above.
    expect(cookies).toContain("the visitor leaflet (/trades-house/leaflet, and its printable copy at /trades-house-media/leaflet.html)");
    expect(cookies).not.toContain("Two older standalone pages");
    expect(cookies).not.toContain("The typefaces used by this site are served by Google Fonts.");
  });

  // The sentence that leads to this list stood over one that left out
  // everything the browser keeps of a person's own work. This holds the entries,
  // and not the stores: one that has no entry does not turn it red.
  it("names each entry of what the browser keeps, under the sentence that says so", () => {
    render(<LegalPage type="privacy" />);
    const cookies = document.getElementById("cookies");
    expect(cookies?.querySelector("p")?.textContent).toMatch(/The main things that it does use are listed below\.$/u);
    expect([...(cookies?.querySelectorAll("dt") ?? [])].map((dt) => dt.textContent)).toEqual([
      "Authentication cookies",
      "Local storage preferences",
      "Your page-speed choice",
      "An enquiry you sent",
      "Your plan and what you were typing",
      "A layout you start for an event",
      "Your way back from the payment page",
      "Work on the venue's own devices",
      "Web fonts",
    ]);
  });

  it("says what is remembered of an enquiry that was sent: that it was, and not its words", () => {
    render(<LegalPage type="privacy" />);
    expect(saidOf("cookies", "An enquiry you sent")).toBe(
      "If the connection drops after you press Send, your browser remembers, until you close the tab, that this enquiry was sent, so that sending it again does not make two. It keeps a code made from your words, not the words themselves. "
        + "The planner's enquiry form also remembers, for as long, whether an enquiry about your plan has arrived.",
    );
  });

  const DAY_MS = 24 * 60 * 60 * 1000;

  it("says what is kept of a plan, of its unsaved changes and of a half-written enquiry, and when each goes", () => {
    render(<LegalPage type="privacy" />);
    const kept = saidOf("cookies", "Your plan and what you were typing");
    expect(kept).toContain("A room plan you draw without an account is tied to your browser by a key kept on your device until the plan is taken into an account or you clear our site's data.");
    // The form keeps it in the tab's own storage: closing the tab ends it.
    expect(kept).toContain("An enquiry you have begun to write in the planner is kept until you send it or close the tab.");
    expect(kept).toContain("Changes to a plan that are not saved yet are kept on your device, with or without an account, until they are saved.");
    // The days are the ones that the sweep of old changes counts.
    expect(kept).toContain(`If the plan has not been opened for ${String(MAX_PLANNER_DRAFT_AGE_MS / DAY_MS)} days, they are removed soon after you next open our site, and signing out of an account removes the changes made in it.`);
    expect(kept).toContain("Notes you draw on the floor of a plan stay on your device until you clear them, or our site's data.");
  });

  it("says what is kept of a layout started for an event, for a day and no longer than the sign-in", () => {
    render(<LegalPage type="privacy" />);
    expect(EVENT_LAYOUT_START_KEPT_MS).toBe(DAY_MS);
    expect(saidOf("cookies", "A layout you start for an event")).toBe(
      "When you start a layout for one of the venue's events, your browser keeps which event and room it is for, and its name, until the layout is made, so that pressing again does not make two. "
        + "Signing out removes it. Otherwise, once a day has passed, it goes soon after you next open our site.",
    );
  });

  // Only the page that Stripe leads back to takes the key out. The browser's own
  // Back button does not, so "as soon as you are back" is not true.
  it("says what brings a client back from the payment page, and when it goes", () => {
    render(<LegalPage type="privacy" />);
    expect(saidOf("cookies", "Your way back from the payment page")).toBe(
      "While you pay a deposit on Stripe's page, the key of your own proposal link is kept in that tab, to bring you back to your proposal. It is removed when Stripe's page brings you back here, or when you close the tab.",
    );
  });

  it("says what the venue's own devices keep, with whose name, until when, and who can remove it", () => {
    render(<LegalPage type="privacy" />);
    const kept = saidOf("cookies", "Work on the venue's own devices");
    // What the server refused stays until a person removes it, so "until it can be sent" alone is not true.
    expect(kept).toContain("the device keeps it, with their name, until it can be sent or until somebody removes it.");
    expect(kept).toContain("A colleague who uses the same device next is told whose work waits there.");
    expect(REMOVABLE_AFTER_MS).toBe(DAY_MS);
    expect(kept).toContain("Work that is a day old can be removed by whoever is signed in, after a question.");
    // No page keeps a setup sheet itself on the device, so nothing may say that one is.
    expect(kept).not.toContain("setup sheet");
  });

  it("says Resend also carries the acknowledgement sent to the guest", () => {
    render(<LegalPage type="privacy" />);
    const processors = document.getElementById("who-else")?.textContent ?? "";
    expect(processors).toContain("the acknowledgement of your enquiry that is sent to you");
    // Examples, not a closed list: Resend also sends hold reminders and request escalations.
    expect(processors).toContain("such as replies to enquiries, layout reviews, date-hold reminders, escalated requests and team invitations");
  });

  // Platform admins read every enquiry (routes/enquiries.ts), and a client reads an
  // enquiry made from their own account (canAccessResource), so staff alone is false.
  it("says who can see enquiry records, including the people who run the service", () => {
    const text = textOf("privacy");
    expect(text).toContain("to a client who made the enquiry from their own account, and to the people at Venviewer who run the service");
    expect(text).not.toContain("visible only to signed-in venue staff who hold the events role");
  });

  it("says what the team writes down of a call, who wrote it, and how long it is kept", () => {
    const text = textOf("privacy");
    expect(text).toContain("What we write down when you ring us or speak to us");
    expect(text).toContain("may write down your name, your phone number or email address, the date, how many guests you expect");
    expect(text).toContain("We keep the name of the member of staff who wrote each note, and when.");
    expect(text).toContain("Notes about you or your enquiry are deleted on the same 24-month rule as the enquiry itself.");
    expect(text).toContain("Notes about an event stay with the venue's record of it, with your full name and email address taken out.");
  });

  it("says what is written down at the end of a night, what leaves a photograph's file, and how long each is kept", () => {
    render(<LegalPage type="privacy" />);
    const section = document.getElementById("the-end-of-a-night");
    expect(section?.querySelector("h2")?.textContent).toContain("The end of a night");
    expect(section?.textContent).toContain("when the last guest left, what was used, anything that was damaged, with photographs of it, and notes about the building");
    expect(section?.textContent).toContain("Photographs are of the damage and not of people, but somebody may be seen in one.");
    expect(section?.textContent).toContain("the place and the camera's details that a phone writes into the file are taken out; the rare file that the browser cannot open is sent as it was taken");
    expect(section?.textContent).toContain("the name of the member of staff who wrote each thing, and who closed and who looked through the night");
    // The page's period is the one that the nightly clean-up keeps.
    const inWords: Readonly<Record<number, string>> = { 12: "twelve" };
    const kept = entryOf("how-long", "The end of a night");
    expect(kept).toBe(`Photographs are deleted ${inWords[NIGHT_PHOTO_MONTHS] ?? "another number of"} months after the night. What was written stays with the venue's records, with the names of the staff who wrote it, also after their account is deleted. If you ask us to remove your information, we take your full name and email address out of the words, and delete the photographs that belong to your own event.`);
  });

  // The nightly pass keeps a person who has a booking or a contract, while the
  // page said that every contact record goes after 24 months.
  it("says the contact record goes after 24 months, unless a booking or a contract keeps it", () => {
    render(<LegalPage type="privacy" />);
    expect(saidOf("how-long", "The contact record")).toBe(
      "Your email address, name and phone number, held as a single contact record: deleted on the same 24-month rule, counted from our last contact with you. "
        + "If you have a booking or a contract with the venue, the record is kept with it, for as long as the booking's own records (see \"Enquiries that become bookings\").",
    );
    // The entry it sends a reader to is there, with how long that is.
    expect(saidOf("how-long", "Enquiries that become bookings")).toContain("for six years after the end of the financial year in which the event took place");
  });

  // The introduction said that no provider uses the information for its own
  // purposes, and Stripe's own entry that Stripe does.
  it("says that only Stripe also acts on its own account, and says beside Stripe's name what that is", () => {
    render(<LegalPage type="privacy" />);
    const intro = document.getElementById("who-else")?.querySelector("p")?.textContent ?? "";
    expect(intro).toContain("Each acts on our instructions under a contract, and, apart from Stripe, none of them is permitted to use your information for its own purposes. What Stripe does on its own account is said beside its name.");
    expect(intro).not.toContain("and none of them is permitted");
    expect(saidOf("who-else", "Stripe")).toContain("For its own fraud prevention and legal duties Stripe also acts on its own account, under its own privacy policy.");
  });

  it("gives the lawful basis for clients' and planners' accounts, beside the venue staff's", () => {
    render(<LegalPage type="privacy" />);
    expect(saidOf("why-we-use-it", "Client and planner accounts")).toBe(
      "Article 6(1)(b) where the account is used to plan an event with the venue or to read what it sent, and Article 6(1)(f), legitimate interests, where somebody only tries the planning tools.",
    );
    expect(saidOf("why-we-use-it", "Venue staff accounts")).toContain("Article 6(1)(b) where an account is part of someone's contract with the venue");
  });

  // The form on the home page has no box to write in: it writes the message
  // itself and shows it. The planner's and the walkthrough's forms have one.
  it("says who writes the message, where a note of one's own can be added, and how long it can be", () => {
    const text = textOf("privacy");
    const message = saidOf("what-we-collect", "Message (optional)");
    expect(message).toContain("The enquiry form on the home page writes the message for you, from what you choose there, and you read it before it is sent.");
    expect(message).toContain(
      `In the planner and the virtual walkthrough you can add a note of your own, up to ${GUEST_ENQUIRY_LIMITS.messageLength.toLocaleString("en-GB")} characters.`,
    );
    expect(message).toContain("Whatever you write here is stored and read by the events team.");
    expect(message).not.toContain("in your own words");
    // Somebody whose form has no box still has a way to say it.
    expect(text).toContain("say so in the message, or by phone or email, and the team will call you.");
  });

  // T-963: the route came to take sixty an hour from one address while the page
  // still promised ten. The page's two numbers are the route's own, so a change
  // of either there fails here until the policy says it (and is re-dated).
  it("says how a deposit is paid by card, and what the office writes down of a payment made another way", () => {
    render(<LegalPage type="privacy" />);
    const entry = screen.getByText("Deposit payments", { selector: "dt" }).closest("div");
    const [byCard, anotherWay, ...rest] = Array.from(entry?.querySelectorAll("dd") ?? []).map((detail) => detail.textContent);
    expect(rest).toEqual([]);
    expect(byCard).toContain("you can pay it by card on Stripe's own payment page, not on ours. Your card or bank details go to Stripe and never reach us.");
    expect(anotherWay).toContain("its office writes down the amount, the day and the way,");
    // Every way the desk offers is named: a new one is not taken before the page says so.
    const NAMED: Readonly<Record<PaymentMethod, string>> = {
      bank_transfer: "by bank transfer", card: "by card over the phone or at the desk", cash: "in cash", cheque: "by cheque",
    };
    for (const method of PAYMENT_METHODS) expect(anotherWay).toContain(NAMED[method]);
    expect(anotherWay).toContain("with the name of the member of staff who wrote it. Money given back to you is written down the same way. We do not ask for or keep whole card numbers.");
    // It is kept as long as a signed contract is.
    const kept = screen.getByText("Signed contracts, deposits and payments", { selector: "dt" }).closest("div")?.querySelector("dd")?.textContent;
    expect(kept).toContain("for the life of the booking and for six years after the end of the financial year");
  });

  it("says of the enquiry form's limits what the route keeps", () => {
    const limits = readFileSync(API_ENQUIRY_LIMITS, "utf8").replace(/\r\n/gu, "\n");
    const inWords: Readonly<Record<string, string>> = { "10": "ten", "60": "sixty" };
    const kept = (name: "perSender" | "perNetwork"): string => {
      const max = new RegExp(`^  ${name}: (\\d+),$`, "mu").exec(limits)?.[1];
      if (max === undefined) throw new Error(`${name} is not where the route's limits kept it`);
      return inWords[max] ?? max;
    };
    // Both are counted over an hour.
    expect(limits).toContain("\n  windowMs: 60 * 60 * 1000,\n");
    const text = textOf("privacy");
    expect(text).toContain(
      `The public enquiry form is rate-limited to ${kept("perSender")} enquiries an hour from one sender and ${kept("perNetwork")} an hour from one internet address,`,
    );
    expect(text).not.toContain("from one source");
  });

  it("lists every field the public enquiry endpoint accepts", () => {
    const text = textOf("privacy").toLowerCase();
    for (const field of [
      "email address",
      "your name",
      "phone number",
      "event date",
      "event type",
      "guest count",
      "message",
    ]) {
      expect(text, `privacy policy omits the "${field}" field`).toContain(field);
    }
  });

  it("states a lawful basis without claiming consent", () => {
    const text = textOf("privacy");
    expect(text).toContain("Article 6(1)(b)");
    expect(text).toContain("Article 6(1)(f)");
    expect(text).toContain("We do not rely on consent");
  });

  it("gives a retention period and every data-subject right", () => {
    const text = textOf("privacy");
    expect(text).toContain("24 months");
    for (const right of [
      "Access",
      "Rectification",
      "Erasure",
      "Restriction",
      "Portability",
      "Objection",
    ]) {
      expect(text, `privacy policy omits the right to ${right}`).toContain(right);
    }
  });

  it("is honest that transfers may leave the UK, and on what safeguard", () => {
    const text = textOf("privacy");
    expect(text).toContain("outside the United Kingdom");
    expect(text).toContain("UK International Data Transfer Agreement");
  });

  it("says who sees a payment that the office wrote down, and that it keeps its person", () => {
    render(<LegalPage type="privacy" />);
    expect(entryOf("other-information", "Deposit payments")).toContain("Your proposal link shows you the amount, the day and the way. The reference and the note are seen by the venue's events team and by the people at Venviewer who run the service.");
    expect(entryOf("how-long", "Enquiries that do not become bookings")).toContain("Where a payment is on record, we keep your name and contact details, the proposal and the event it belongs to for as long as the payment, also if you ask us to delete your details (see \"Signed contracts, deposits and payments\").");
  });

  it("says that a reply from the desk is kept with the enquiry, and what of it", () => {
    render(<LegalPage type="privacy" />);
    expect(entryOf("other-information", "Replies from the venue")).toBe("When the venue answers you from its enquiries desk, we keep the answer: the address it went to, its subject, its words, when it went and who sent it. It is deleted with your enquiry.");
  });

  it("says what is kept of an email about an event, who sees it and when it goes", () => {
    render(<LegalPage type="privacy" />);
    expect(entryOf("other-information", "Emails about your event")).toBe("When the venue emails you from here about your enquiry, a proposal, a deposit or your booking, we keep the address it went to, its subject, when it went and whether it was sent. This is seen by the venue's staff and by the people at Venviewer who run the service. It is deleted with your enquiry, unless there is a booking, a contract or a deposit: then it is kept with those records, for the same time.");
  });

  it("says how an agreement comes about, what the office writes down of one signed another way, and how long both are kept", () => {
    render(<LegalPage type="privacy" />);
    const signed = entryOf("other-information", "Your signature on a contract");
    expect(signed).toContain("When you accept a proposal, the venue's contract for your event is prepared from what you accepted and the venue's own terms, either at that moment or by its office afterwards.");
    expect(signed).toContain("If you sign another way, on paper, by email or by saying yes on the phone, the venue's office writes that down");
    expect(signed).toContain("We do not keep a scan of what you signed.");
    expect(entryOf("how-long", "Signed contracts, deposits and payments")).toContain("A contract you did not sign is kept on the same rule. So is a signature that the venue wrote down, and one it has taken back.");
  });

  it("says what is kept when a booking is confirmed, what an erasure takes out, and that the staff account stays", () => {
    render(<LegalPage type="privacy" />);
    const said = entryOf("other-information", "When a booking is confirmed");
    expect(said).toContain("we keep what was on record at that moment (your acceptance, your signed contract, your deposit), who at the venue confirmed it and when.");
    expect(said).toContain("that reason is deleted where it is about a booking made from your enquiry, or gives your full name or your address.");
    expect(said).toContain("It stays with the booking's records after they have left the venue's team.");
  });

  it("says what is kept of a request on an event's page, and who reads it", () => {
    render(<LegalPage type="privacy" />);
    const said = entryOf("other-information", "What you ask for on your event page");
    expect(said).toContain("we keep what you asked for, what you and the venue's staff write to each other about it, who wrote it and when, and how it was finished.");
    expect(said).toContain("The venue's staff, anyone else linked to your event and the people at Venviewer who run the service can read it.");
  });

  it("says who reads what was written at the end of a night, on what basis it is kept, and who stores the photographs", () => {
    render(<LegalPage type="privacy" />);
    expect(document.getElementById("the-end-of-a-night")?.textContent).toContain("These are seen by the venue's staff and by the people at Venviewer who run the service.");
    expect(entryOf("why-we-use-it", "The end of a night")).toBe("Article 6(1)(f), legitimate interests: looking after the building, and settling fairly what was used or damaged. We have weighed this against the interests of the people concerned: photographs are kept for twelve months only, and the names of staff show who recorded what.");
    expect(entryOf("who-else", "Cloudflare R2")).toBe("Object storage for the venue's imagery, for the 3D capture of its rooms, and for photographs of damage.");
  });

  it("says that notes are kept while an event is planned, and that a person can see, correct or remove them", () => {
    render(<LegalPage type="privacy" />);
    const said = document.getElementById("what-we-write-down")?.textContent;
    expect(said).toContain("While we plan your event with you, we also keep short notes of what we agreed.");
    expect(said).toContain("You can ask to see what we wrote, correct it or have it removed, as with everything else on this page.");
  });

  it("says what is recorded when the link to a proposal is opened", () => {
    render(<LegalPage type="privacy" />);
    expect(entryOf("other-information", "When your proposal's link is opened")).toBe("We record when the link to your proposal is first opened, when it was last opened and how many times, not by whom.");
  });

  it("says from which day the 24 months count for somebody the venue has let in to an event", () => {
    render(<LegalPage type="privacy" />);
    expect(entryOf("how-long", "Enquiries that do not become bookings")).toContain("If the venue has let you in to an event's page, the 24 months count from the day of that event where that is later.");
  });

  it("says what is kept of somebody the venue lets in to an event, and when it goes", () => {
    render(<LegalPage type="privacy" />);
    const said = entryOf("other-information", "Who can open an event's page");
    expect(said).toContain("Only an account that has shown the address to be its own can open the page, and the venue can end it at any time.");
    expect(said).toContain("It goes when you ask us to delete your information, or 24 months after our last contact with you. If we have no other record of you, it goes 24 months after the event.");
  });
});

describe("the terms of service", () => {
  it("says that a date the team has written to hold is held, until when", () => {
    render(<LegalPage type="terms" />);
    expect(document.getElementById("not-a-booking")?.textContent).toContain("There is one exception: if the events team has told you in writing that it is holding the date for you, it is held until the day it gave you. If it gave no day, it is held until the team writes to you that it no longer is.");
  });

  it("says plainly that an enquiry is not a booking", () => {
    const text = textOf("terms");
    expect(text).toContain("An enquiry is not a booking");
    expect(text).toContain("does not reserve a date");
  });

  // The form cannot see the diary, so a date asked for can be gone already.
  it("says that nothing is kept until the venue confirms, and that a date may already be taken or closed", () => {
    render(<LegalPage type="terms" />);
    const section = document.getElementById("not-a-booking")?.textContent ?? "";
    expect(section).toContain(
      "Until that happens nothing is kept for you: the venue may give the date to somebody else, however far your plan has progressed on this site, and it may already be taken or closed when you ask.",
    );
    expect(section).not.toContain("the date remains available");
  });

  it("treats published capacities and rates as subject to confirmation", () => {
    const text = textOf("terms");
    expect(text).toContain(
      "The room capacities and rates shown on this site are the venue's own published figures.",
    );
    expect(text).toContain("subject to confirmation");
  });

  it("says the Grand Hall's dimensions were measured, not published by the venue", () => {
    // Blake's decision, 11 November 2026: the measured size. Every page that
    // gives the Grand Hall's size gives the laser scan's, so the terms may not
    // call every room dimension the venue's own published figure.
    const text = textOf("terms");
    expect(text).toContain(
      "So are the room dimensions, except the Grand Hall's, which were measured from a laser scan of the hall.",
    );
    expect(text).not.toContain("capacities, dimensions and rates shown on this site are the venue's own published figures");
  });

  it("dates the version in force with the date the page shows", () => {
    render(<LegalPage type="terms" />);
    const shown = document.querySelector("time")?.textContent ?? "";
    expect(shown).toBe("27 December 2026");
    expect(document.getElementById("changes-to-terms")?.textContent).toContain(`dated ${shown}.`);
  });

  it("is governed by the law of Scotland", () => {
    expect(textOf("terms")).toContain("law of Scotland");
  });

  it("credits the LiDAR survey the planner's city is drawn from, under its licence", () => {
    render(<LegalPage type="terms" />);
    const section = document.getElementById("intellectual-property");
    expect(section?.textContent).toContain(
      "Contains LiDAR data: Crown copyright Scottish Government and Fugro (2020), OGL v3.0",
    );
    const licence = screen.getByRole("link", { name: "Open Government Licence v3.0" });
    expect(section?.contains(licence)).toBe(true);
    expect(licence.getAttribute("href")).toBe(
      "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
    );
    expect(licence.getAttribute("target")).toBe("_blank");
    expect(licence.getAttribute("rel")?.split(" ")).toContain("noopener");
  });

  it("credits the council's street lighting data the night street is drawn from", () => {
    render(<LegalPage type="terms" />);
    const section = document.getElementById("intellectual-property");
    expect(section?.textContent).toContain(
      "Contains public sector information licensed under the Open Government Licence v3.0. Street lighting: Glasgow City Council. "
        + "Contains OS data © Crown copyright and database right 2026.",
    );
  });
});

describe("the accessibility statement", () => {
  it("still says it was written on 15 August, whatever date the terms carry", () => {
    expect(textOf("accessibility")).toContain("It was written on 15 August 2026 by the team that builds the site");
  });

  it("makes no conformance claim, and says why", () => {
    const text = textOf("accessibility");
    expect(text).toContain("make no claim that the site conforms");
    expect(text).toContain("No third-party accessibility audit");
    // A target is allowed; a claim of having met it is not.
    expect(text).not.toContain("conforms to WCAG 2.2 AA");
  });

  // Both stood over the picture of the captured room on the older home page
  // (/fresh now), and no page has them any more. The words of the home page as
  // it is are measured (e2e/front-door-responsive.spec.ts).
  it("no longer lists two contrast failures in words that no page has", () => {
    const text = textOf("accessibility");
    expect(text).not.toContain("Low-contrast text on the home page");
    expect(text).not.toContain("walkthrough section of the home page");
    expect(text).not.toContain("1.92:1");
    expect(text).not.toContain("2.12:1");
  });

  // It said that the site can be operated with a keyboard. In the planner,
  // Enter only takes a piece of furniture in hand: a pointer puts it down.
  // "Lay out" (SelectedFurnitureInspector.tsx) and its form (AutoFillPrompt.tsx)
  // furnish an empty room for a number of guests, and need no pointer.
  it("says that furniture cannot be added to a plan piece by piece with a keyboard, as a known problem, and what can be laid out with one", () => {
    render(<LegalPage type="accessibility" />);
    const done = [...(document.getElementById("what-has-been-done")?.querySelectorAll("li") ?? [])].map((item) => item.textContent);
    expect(done).toContain(
      "Most of the site can be operated with a keyboard, and a skip link takes you straight to the main content of a page. Adding furniture to a room plan is the exception (see Known problems).",
    );
    expect(document.querySelector("#known-problems h2")?.textContent).toContain("Known problems");
    expect(saidOf("known-problems", "The 3D walkthrough and the planner")).toContain(
      "A piece of furniture can be chosen with a keyboard, but it can be put into the room only with a mouse, a pen or a finger. "
        + "Drawing on the floor and measuring need one of these too. "
        + "Tables and chairs, or rows of chairs, for a number of guests can be laid out in an empty room with a keyboard, with \"Lay out\".",
    );
  });

  // It said that the whole site has two themes. One page has the control, and
  // these three documents follow it.
  it("says on which pages there is a dark theme, and where it can be chosen", () => {
    render(<LegalPage type="accessibility" />);
    const done = [...(document.getElementById("what-has-been-done")?.querySelectorAll("li") ?? [])];
    const themes = done.map((item) => item.textContent ?? "").find((said) => said.includes("theme"));
    expect(themes).toBe(
      `The page "${HOME_FOOT_ABOUT}", linked at the foot of the home page, has a light theme and a dark theme. It follows the setting your device already uses, and you can choose either one there. `
        + "The privacy policy, the terms and this statement follow your choice, or your device's setting where you have made none. The home page and the other pages look the same whichever you use.",
    );
  });

  it("lists the planner's single-key shortcuts as a known problem, and no longer the tool hints its panel cut off", () => {
    render(<LegalPage type="accessibility" />);
    const known = document.getElementById("known-problems")?.textContent ?? "";
    expect(known).toContain("Single-key shortcuts in the planner");
    expect(known).toContain("WCAG success criterion 2.1.4, Character Key Shortcuts");
    // E23 draws each hint outside the More planner tools panel, where it reads
    // in full (e2e: "desktop keeps keyboard shortcut hints").
    expect(known).not.toContain("Hints in the planner's tools panel");
    expect(known).not.toContain("cut off");
  });

  it("commits to a response time for access problems", () => {
    expect(textOf("accessibility")).toContain("five working days");
  });
});

describe("the page shell", () => {
  it("puts a skip link first and links home", () => {
    render(<LegalPage type="privacy" />);
    const first = document.querySelector("a");
    expect(first?.getAttribute("href")).toBe("#lg-main");
    expect(document.getElementById("lg-main")).not.toBeNull();
  });

  it("links to the sibling documents but never to itself", () => {
    render(<LegalPage type="privacy" />);
    const footerHrefs = Array.from(
      document.querySelectorAll<HTMLAnchorElement>(".lg-footer-links a"),
    ).map((a) => a.getAttribute("href"));
    expect(footerHrefs).toContain("/terms");
    expect(footerHrefs).toContain("/accessibility");
    expect(footerHrefs).not.toContain("/privacy");
  });

  it("honours the theme chosen on the page about the venue", () => {
    window.localStorage.setItem("fresh-theme.v1", "dark");
    render(<LegalPage type="terms" />);
    expect(document.querySelector('[data-theme="dark"]')).not.toBeNull();
  });

  it("leaves the theme to the system when nothing was chosen", () => {
    render(<LegalPage type="terms" />);
    expect(document.querySelector(".lg-root")?.hasAttribute("data-theme")).toBe(false);
  });
});

// A page printed from the dark theme put its pale letters on white paper
// (T-1036). happy-dom applies no print rule, so the stylesheet is read as
// text. A rule wins over one of the same weight that stands before it, so the
// print rule has to list each selector that opens the dark theme, word for
// word: `.lg-root` alone is lighter than either and would lose.
describe("in print", () => {
  const sheet = readFileSync(resolve(import.meta.dirname, "../LegalPage.css"), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
  // The whole condition: one that also asked for a light device would leave the dark ones out.
  const printAt = sheet.indexOf("@media print {");
  const printEnd = sheet.indexOf("\n}", printAt);
  const screenRules = sheet.slice(0, printAt);
  const printRules = sheet.slice(printAt, printEnd);

  /** What the rules that list exactly `selector` set, a later one over an earlier. */
  function setBy(rules: string, selector: string): Map<string, string> {
    const found = new Map<string, string>();
    for (const [, selectors = "", declarations = ""] of rules.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
      if (!selectors.split(",").some((one) => one.trim() === selector)) continue;
      for (const [, name = "", value = ""] of declarations.matchAll(/([\w-]+)\s*:\s*([^;]+);/gu)) found.set(name, value.trim());
    }
    return found;
  }

  /** The two ways into the dark theme: the device's setting, and the choice made on the page about the venue. */
  const DARK_WAYS = ['.lg-root:not([data-theme="light"])', '.lg-root[data-theme="dark"]'];
  const light = setBy(screenRules, ".lg-root");
  const darkened = [...new Set(DARK_WAYS.flatMap((way) => [...setBy(screenRules, way).keys()]))].filter((name) => name.startsWith("--"));

  it.each([".lg-root", ...DARK_WAYS])("sets every colour the dark theme changes back to the light theme's, on white paper: %s", (selector) => {
    expect(darkened).toContain("--lg-ink");
    const printed = setBy(printRules, selector);
    expect(Object.fromEntries(darkened.map((name) => [name, printed.get(name)])))
      .toEqual(Object.fromEntries(darkened.map((name) => [name, name === "--lg-paper" ? "#fff" : light.get(name)])));
    expect(printed.get("color-scheme")).toBe("light");
    expect(printed.get("background")).toBe("#fff");
    expect(printed.get("color")).toBe("#000");
    // Nothing after the print rules turns the page dark again.
    expect(setBy(sheet.slice(printEnd), selector).size).toBe(0);
  });

  it("prints its terms, their answers and its links at 4.5 to 1 or more on white", () => {
    const channel = (hex: string): number => {
      const s = Number.parseInt(hex, 16) / 255;
      return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    const onWhite = (colour: string): number => {
      const [, r, g, b] = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/iu.exec(colour) ?? [];
      if (r === undefined || g === undefined || b === undefined) throw new Error(`Not a #rrggbb colour: ${colour}`);
      return 1.05 / (0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b) + 0.05);
    };
    for (const way of DARK_WAYS) {
      const printed = setBy(printRules, way);
      for (const name of ["--lg-ink", "--lg-ink-2", "--lg-green"]) {
        expect(onWhite(printed.get(name) ?? "nothing set in print"), `${name} from ${way}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
