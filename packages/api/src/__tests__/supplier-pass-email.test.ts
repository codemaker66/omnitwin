import { describe, expect, it } from "vitest";
import { supplierPassLetter } from "@omnitwin/types";
import { supplierPassEmail, type SupplierPassEmailData } from "../services/supplier-pass-email.js";

// The letter a supplier's pass goes to them in (services/supplier-pass-email.tsx). Its words are held where they are
// made (packages/types supplier-pass-message.test.ts); here, that the email prints those and nothing else.

const LINK = "https://pages.example.test/supplier-share/mail-test-only-0123456789abcdefghijklmnopqrstuvwxyz";
const data: SupplierPassEmailData = {
  venueName: "Trades Hall Glasgow", day: "Saturday 3 October", rooms: "Grand Hall and Saloon", arrivals: [{ title: "Your arrival", window: "14:30, the side door" }],
  address: "85 Glassford Street, Glasgow G1 1UH", contact: { name: "Isla Reid", phone: "0141 496 0100" }, until: "Sat 10 Oct",
  addressedTo: "Rowan Kerr", earlier: { sentAt: "2026-09-21T10:00:00.000Z" }, link: LINK,
};

/** The words of the letter's body as a reader sees them, a line for each. */
function linesOf(html: string): string[] {
  return html.slice(html.indexOf("<body")).replace(/<!--.*?-->/gu, "").replace(/<br\s*\/?>|<\/p>|<\/a>/gu, "\n").replace(/<[^>]+>/gu, "")
    .replaceAll("&#x27;", "'").replaceAll("&amp;", "&").split("\n").map((line) => line.trim()).filter((line) => line !== "");
}

describe("a supplier's pass as an email", () => {
  it("prints the letter the desk showed, line by line, with its link in full under the button", async () => {
    const letter = supplierPassLetter(data);
    const { subject, html } = await supplierPassEmail(data);
    expect(subject).toBe("Your updated brief for Saturday 3 October: Trades Hall Glasgow");
    expect(subject).toBe(letter.subject);
    const [first, ...rest] = [...letter.opening.flat(), letter.button, LINK, ...letter.closing.flat()];
    const printed = linesOf(html);
    const from = printed.findIndex((line) => line.endsWith(first ?? ""));
    expect(printed.slice(from + 1, from + 1 + rest.length)).toEqual(rest);
    expect(new Set([...html.matchAll(/href="([^"]+)"/gu)].map((found) => found[1]))).toEqual(new Set([LINK]));
  });

  it("reads nothing that somebody typed as html", async () => {
    const typed = '<img src=x onerror="alert(1)"> & Sons';
    const { html } = await supplierPassEmail({ ...data, venueName: typed, rooms: typed, address: typed, contact: { name: typed, phone: null }, arrivals: [{ title: typed, window: typed }], addressedTo: typed });
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x");
  });
});
