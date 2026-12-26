import { describe, expect, it } from "vitest";
import { enquiryReplyEmail } from "../services/enquiry-reply-email.js";

// T-1025: a letter somebody wrote goes to the client as they wrote it, on the
// venue's letterhead, with nothing of ours added to it.

/** The letter's own paragraphs as the client reads them; a line break within one is "/". */
function paragraphs(html: string): string[] {
  const sheet = html.slice(html.indexOf("Your enquiry"));
  return [...sheet.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gu)]
    .map((match) => (match[1] ?? "").replace(/<br\s*\/?>/gu, " / ").replace(/<!--[\s\S]*?-->/gu, "").replace(/\s+/gu, " ").trim());
}

const LETTER = [
  "Dear Fiona,",
  "Thank you for thinking of Trades Hall Glasgow for your wedding on Saturday 12 June 2027.",
  "With best wishes,\nMoira Wallace\nTrades Hall Glasgow",
].join("\n\n");

describe("the reply's email", () => {
  it("is the letter, paragraph by paragraph and line by line, on the venue's letterhead", async () => {
    const html = await enquiryReplyEmail({ venueName: "Trades Hall Glasgow", body: LETTER });
    expect(paragraphs(html)).toEqual([
      "Dear Fiona,",
      "Thank you for thinking of Trades Hall Glasgow for your wedding on Saturday 12 June 2027.",
      "With best wishes, / Moira Wallace / Trades Hall Glasgow",
    ]);
    expect(html).toContain("Sent by the events team at Trades Hall Glasgow.");
    expect(html.toLowerCase()).not.toContain("venviewer");
  });

  it("reads more than one empty line, and one with spaces in it, as one break between paragraphs", async () => {
    const html = await enquiryReplyEmail({ venueName: "Trades Hall Glasgow", body: "Hello,\n\n\n   \nThank you.\n \nMoira" });
    expect(paragraphs(html)).toEqual(["Hello,", "Thank you.", "Moira"]);
  });

  it("sends what was typed as words, never as a page", async () => {
    const html = await enquiryReplyEmail({ venueName: "Trades Hall Glasgow", body: "Hello,\n\n<b>Fish & chips</b> <script>alert(1)</script>" });
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;b&gt;Fish &amp; chips&lt;/b&gt;");
  });

  it("shows an inbox the letter's own words past its greeting", async () => {
    const html = await enquiryReplyEmail({ venueName: "Trades Hall Glasgow", body: LETTER });
    const beforeTheSheet = html.slice(0, html.indexOf("Your enquiry"));
    expect(beforeTheSheet).toContain("Thank you for thinking of Trades Hall Glasgow for your wedding");
    expect(beforeTheSheet).not.toContain("Dear Fiona");
  });
});
