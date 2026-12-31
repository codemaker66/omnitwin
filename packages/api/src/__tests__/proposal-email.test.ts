import { describe, expect, it } from "vitest";
import { MAX_CLIENT_MESSAGE_LENGTH } from "@omnitwin/types";
import { proposalEmail, proposalLetterText, type ProposalLetterFacts } from "../services/proposal-email.js";

// The letter a proposal goes to its client in (services/proposal-email.tsx).

const LINK = "https://pages.example.test/proposal-share/mail-test-only-0123456789abcdefghijklmnopqrstuvwxyz";
const facts: ProposalLetterFacts = {
  venueName: "Trades Hall Glasgow", clientName: "Fiona Baird", title: "The Baird wedding", message: null,
  eventDate: "2027-06-12", guestCount: 80, updated: false,
};
const ALWAYS = [
  "Read your proposal",
  "You can ask a question, ask for a change or accept it on that page. You do not need an account.",
  "Anybody with this link can read the proposal, so send it on only to people who should see it.",
  "You can also reply to this email. It reaches Trades Hall Glasgow.",
];

/** The words of the letter's body as a reader sees them, in order. */
function wordsOf(html: string): string {
  const body = html.slice(html.indexOf("<body"));
  return body.replace(/<br\s*\/?>/gu, "\n").replace(/<!--.*?-->/gu, "").replace(/<[^>]+>/gu, " ").replace(/[ \t]+/gu, " ").trim();
}

describe("a proposal's letter", () => {
  it("introduces the proposal by its own facts where the team wrote no message", () => {
    expect(proposalLetterText(facts)).toEqual({
      subject: "Your proposal from Trades Hall Glasgow: The Baird wedding",
      paragraphs: ["Dear Fiona,", "Here is our proposal for The Baird wedding, on Saturday 12 June 2027, for 80 guests.", ...ALWAYS],
    });
  });

  it.each([
    ["no date", { eventDate: null }, "Here is our proposal for The Baird wedding, for 80 guests."],
    ["a date that is none", { eventDate: "2027-02-31" }, "Here is our proposal for The Baird wedding, for 80 guests."],
    ["no number of guests", { guestCount: null }, "Here is our proposal for The Baird wedding, on Saturday 12 June 2027."],
    ["nobody counted yet", { guestCount: 0 }, "Here is our proposal for The Baird wedding, on Saturday 12 June 2027."],
    ["one guest", { guestCount: 1 }, "Here is our proposal for The Baird wedding, on Saturday 12 June 2027, for 1 guest."],
    ["the number guaranteed, beside another expected", { guestCount: 120, guestsGuaranteed: 110 }, "Here is our proposal for The Baird wedding, on Saturday 12 June 2027, for 120 guests (110 guaranteed)."],
    ["the number guaranteed, where it is the one expected", { guestsGuaranteed: 80 }, "Here is our proposal for The Baird wedding, on Saturday 12 June 2027, for 80 guests."],
    ["the number guaranteed, where nobody has said another", { guestCount: null, guestsGuaranteed: 1 }, "Here is our proposal for The Baird wedding, on Saturday 12 June 2027, for 1 guest."],
    ["neither", { eventDate: null, guestCount: null }, "Here is our proposal for The Baird wedding."],
    ["a message of blank space", { message: " \n\n \t " }, "Here is our proposal for The Baird wedding, on Saturday 12 June 2027, for 80 guests."],
  ] as const)("leaves out what the version does not hold, and puts nothing in its place: %s", (_what, missing, introduction) => {
    expect(proposalLetterText({ ...facts, ...missing }).paragraphs[1]).toBe(introduction);
  });

  it("greets nobody by a name they did not give", () => {
    for (const clientName of [null, "", "  "]) expect(proposalLetterText({ ...facts, clientName }).paragraphs[0]).toBe("Hello,");
  });

  it.each([
    "Dear Fiona,\n\nThank you for coming to see us.",
    "  Dear Mrs Baird, thank you for coming to see us.",
    "Hello and thank you for coming to see us.",
    "hi Fiona!\nIt was good to meet you.",
    "Good morning, Fiona,\r\nIt was good to meet you.",
    "Good evening\nIt was good to meet you.",
    "Fiona,\nIt was good to meet you.",
    "  fiona baird ,\r\n\r\nIt was good to meet you.",
  ])("greets once: where the team's message begins with a greeting it adds none: %j", (message) => {
    const { paragraphs } = proposalLetterText({ ...facts, message });
    expect(paragraphs[0]).toBe(message.replace(/\r\n/gu, "\n").split("\n\n")[0]?.trim());
    expect(paragraphs.join("\n")).not.toContain("Dear Fiona,\nDear");
  });

  it.each([
    "Hi-fi and a microphone are in the room.",
    "Dearest of all is the Grand Hall.",
    "Good morning coffee is served in the Saloon from nine.",
    "Thank you, dear Fiona, for coming.",
    "Fiona, thank you for coming.",
    "Friday,\nor the Saturday if you would rather.",
  ])("greets where the message only seems to: %j", (message) => {
    expect(proposalLetterText({ ...facts, message }).paragraphs.slice(0, 2)).toEqual(["Dear Fiona,", message]);
  });

  it("says that it is an updated one, in its subject alone", () => {
    const updated = proposalLetterText({ ...facts, updated: true });
    expect(updated.subject).toBe("Your updated proposal from Trades Hall Glasgow: The Baird wedding");
    expect(updated.paragraphs).toEqual(proposalLetterText(facts).paragraphs);
  });

  it("carries the team's own message in its paragraphs and lines, and then says nothing of its own about the event", async () => {
    const message = "Thank you for coming to see us.\r\n\r\nThe Saloon is yours from ten,\nand the hall from two.\n\n\nMoira";
    const { paragraphs } = proposalLetterText({ ...facts, message });
    expect(paragraphs).toEqual([
      "Dear Fiona,", "Thank you for coming to see us.", "The Saloon is yours from ten,\nand the hall from two.", "Moira", ...ALWAYS,
    ]);
    const { html } = await proposalEmail({ ...facts, message, link: LINK });
    expect(html).toMatch(/The Saloon is yours from ten,<br\s*\/?>and the hall from two\./u);
    expect(html).not.toContain("Here is our proposal");
  });

  it("is what the desk was shown, with one button, its address in full under it, and no price", async () => {
    const shown = proposalLetterText(facts);
    const { subject, html } = await proposalEmail({ ...facts, link: LINK });
    expect(subject).toBe(shown.subject);
    const words = wordsOf(html);
    let from = 0;
    for (const paragraph of shown.paragraphs) {
      const at = words.indexOf(paragraph, from);
      expect(at, paragraph).toBeGreaterThan(-1);
      from = at + paragraph.length;
    }
    expect(html.split(`href="${LINK}"`)).toHaveLength(3);
    expect(words.split(LINK)).toHaveLength(2);
    expect(words).toMatch(/Read your proposal\s+https:/u);
    // Nothing but the letterhead, the letter, the address and the letterhead's own footer.
    const rest = ["Sent by the events team at Trades Hall Glasgow.", ...shown.paragraphs, LINK, "Trades Hall Glasgow", "Your proposal"]
      .reduce((left, said) => left.replace(said, ""), words.slice(words.indexOf("Trades Hall Glasgow Your proposal")));
    expect(rest.trim()).toBe("");
    expect(words).not.toMatch(/£|price|total/iu);
  });

  it("writes what people typed as text, on one line in the subject and the greeting", async () => {
    const typed = { ...facts, venueName: "The \"Hall\" & <Co>", clientName: "Fiona\r\nBcc: x@example.test", title: "Baird\n& <b>Jock's</b> day 🎉", message: "<a href=\"https://example.test\">\"Here\"</a> & there 🎻" };
    const { subject, html } = await proposalEmail({ ...typed, link: LINK });
    expect(subject).toBe("Your proposal from The \"Hall\" & <Co>: Baird & <b>Jock's</b> day 🎉");
    // What is no name is greeted by none of it.
    expect(html).toContain("Hello,");
    expect(html).not.toContain("Bcc");
    expect(html).toContain("&lt;a href=&quot;https://example.test&quot;&gt;&quot;Here&quot;&lt;/a&gt; &amp; there 🎻");
    for (const markup of ["<Co>", "<b>Jock", "href=\"https://example.test\""]) expect(html).not.toContain(markup);
  });

  it("carries the longest message whole, and cuts what an inbox shows of it between two characters", async () => {
    const message = "🎻".repeat(MAX_CLIENT_MESSAGE_LENGTH / 2);
    const { html } = await proposalEmail({ ...facts, message, link: LINK });
    expect(html).toContain(message);
    // Half an emoji is no character: written out it becomes the mark for one that cannot be read.
    expect(html).not.toContain("\uFFFD");
  });
});
