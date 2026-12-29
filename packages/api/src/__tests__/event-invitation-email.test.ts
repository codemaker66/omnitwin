import { describe, expect, it } from "vitest";
import { eventInvitationLetter } from "@omnitwin/types";
import { eventInvitationEmail, type EventInvitationEmailData } from "../services/event-invitation-email.js";

// The letter that tells a client their event's page is open: the words the
// desk showed, on the venue's letterhead, with the page's plain address.

const DATA: EventInvitationEmailData = {
  venueName: "Trades Hall Glasgow", eventName: "The Client Wedding", day: "2026-11-14", name: "Ada Client", email: "ada@client.example", signedBy: "Isla Office",
  link: "https://plans.example.test/events/11111111-1111-4111-8111-111111111111",
};

/** The letter's own paragraphs as the client reads them; a line break within one is "/". */
function paragraphs(html: string): string[] {
  const sheet = html.slice(html.indexOf(">Your event<"));
  return [...sheet.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gu)]
    .map((match) => (match[1] ?? "").replace(/<br\s*\/?>/gu, " / ").replace(/<!--[\s\S]*?-->/gu, "").replace(/<[^>]+>/gu, "").replace(/\s+/gu, " ").trim());
}

describe("the email that opens a client's event to them", () => {
  it("is the letter the desk showed, word for word, with its button and its address written out", async () => {
    const { subject, html } = await eventInvitationEmail(DATA);
    const letter = eventInvitationLetter(DATA);
    const said = (text: string): string[] => text.split("\n\n").map((one) => one.replaceAll("\n", " / "));
    expect(subject).toBe(letter.subject);
    expect(paragraphs(html)).toEqual([...said(letter.opening), DATA.link, ...said(letter.closing)]);
    // The button and the address under it, and no other way out of the letter.
    expect([...html.matchAll(/href="([^"]*)"/gu)].map((found) => found[1])).toEqual([DATA.link, DATA.link]);
    expect(html).toContain("Open your event");
    expect(html).toContain("Sent by the events team at Trades Hall Glasgow.");
    expect(html.toLowerCase()).not.toContain("venviewer");
  });

  it("breaks a long address wherever a phone's width ends, also where only the older rule is known", async () => {
    const email = "a.very.long.address.for.the.two.of.us.together@planners-of-weddings.example.test";
    const { html } = await eventInvitationEmail({ ...DATA, email });
    const styles = [...html.slice(html.indexOf(">Your event<")).matchAll(/<p\b[^>]*style="([^"]*)"[^>]*>([\s\S]*?)<\/p>/gu)];
    expect(styles.filter(([, , words = ""]) => words.includes(email))).toHaveLength(1);
    // The link's own line breaks between any two letters; every other one inside a word that is too long for its line.
    for (const [, style, words] of styles) expect(style, words).toMatch(/word-break:\s*break-all|word-break:\s*break-word;\s*overflow-wrap:\s*anywhere/u);
  });

  it("sends a name somebody typed as words, never as a page", async () => {
    const { html } = await eventInvitationEmail({ ...DATA, eventName: "Fish & <b>chips</b> <script>alert(1)</script>" });
    expect(html).not.toMatch(/<script>alert|<b>chips/u);
    expect(html).toContain("Fish &amp; &lt;b&gt;chips&lt;/b&gt;");
  });

  it("shows an inbox what it is, past the greeting", async () => {
    const { html } = await eventInvitationEmail(DATA);
    const beforeTheSheet = html.slice(0, html.indexOf(">Your event<"));
    expect(beforeTheSheet).toContain("Trades Hall Glasgow has opened a page for your event, The Client Wedding");
    expect(beforeTheSheet).not.toContain("Hello Ada");
  });
});
