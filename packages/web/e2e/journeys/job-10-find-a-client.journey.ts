import { expect, test, type Locator } from "@playwright/test";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget } from "./support/hands.js";
import { asMemberOfStaff, exactly, journeyStack, landAfterSignIn, readClientFile, signIn, type JourneyStack } from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 10: find a client and their history.
//
// Someone rings and gives a name. She is on record at the venue three times: a
// guest who enquired on the website, an account she signed in with later, and
// the person the office works with in the People Book. From the first screen
// after sign-in, staff open Find, type the name and press Enter. Her page is
// one file: how to reach her, what is still to come, and everything the venue
// has done with her, whichever of the three records it was kept under. What the
// team wrote down of a call stands in a list of its own, with who wrote it.
//
// It ends by reading her file back through the API as the venue's admin, and
// holding the page to it: every record that is stored is on the page once, and
// nothing else is.
//
// The page sets what is to come apart from what is past by the server's clock,
// which it corrects its own by, so the browser keeps the real one. Everything
// of hers is stored on fixed dates: what is past, from before this journey was
// written, and what is to come, years after.
// ---------------------------------------------------------------------------

type RecordName = Exclude<keyof JourneyStack["findAClient"]["history"], "call">;

/** What each stored record is called on the page, in the office's words, and when it says it was or is. */
const LINES: Readonly<Record<RecordName, { readonly says: string; readonly when: string; readonly ahead?: true }>> = {
  dinnerEnquiry: { says: "Enquiry, Dinner, for Sat 20 Sep 2025, Archived, 40 guests, Library", when: "Mon 3 Feb 2025, 10:20" },
  dinnerEvent: { says: "Event, Drummond anniversary dinner, Confirmed", when: "Sat 20 Sep 2025, 18:00–23:00" },
  dinnerBooking: { says: "Booking, Drummond anniversary dinner, Confirmed, Library", when: "Sat 20 Sep 2025, 18:00–23:00" },
  weddingEnquiry: { says: "Enquiry, Wedding, for Sat 30 Aug 2031, Approved, 120 guests, Assembly Hall", when: "Wed 14 Oct 2026, 19:05" },
  deal: { says: "Deal, Drummond wedding, Won, worth £4,800.00, for Sat 30 Aug 2031, 120 guests", when: "Thu 15 Oct 2026, 09:10" },
  proposal: { says: "Proposal, Drummond wedding, Accepted, version 1 sent Wed 4 Nov 2026, 10:00", when: "Tue 3 Nov 2026, 15:00" },
  proposalVersion: { says: "Proposal version 1, Drummond wedding", when: "Tue 3 Nov 2026, 15:30" },
  agreement: { says: "Agreement, Drummond wedding, version 1", when: "Wed 18 Nov 2026, 09:00" },
  signature: { says: "Agreement signed, Drummond wedding, by Elspeth Drummond, version 1", when: "Wed 25 Nov 2026, 16:40" },
  followUp: { says: "Follow-up, Send the menu choices", when: "Due 15 Apr 2031", ahead: true },
  weddingEvent: { says: "Event, Drummond wedding, Confirmed", when: "Sat 30 Aug 2031, 14:00–00:30", ahead: true },
  weddingBooking: { says: "Booking, Drummond wedding, Confirmed, Assembly Hall", when: "Sat 30 Aug 2031, 14:00–00:30", ahead: true },
};
const NAMES = Object.keys(LINES).filter((name): name is RecordName => name in LINES);
/** The call that was written down on her deal, as "Calls and notes" shows it. */
const CALL = { what: "Call", says: "Rang about the ceilidh band: they finish at midnight", when: "Wed 21 Oct 2026, 14:00" } as const;

test("job 10: a client's whole history opens from their name, two presses from the first screen", async ({ context, page }, testInfo) => {
  const { findAClient, people, whoDoes } = await journeyStack();
  const { name, email, phone, standsAs, history, namesake } = findAClient;
  await countHands(context, WEB_ORIGIN);
  await signIn(context, whoDoes.job10);
  await landAfterSignIn(page, "/dashboard");

  // Click 1: Find, in the staff header. The cursor is in its field.
  await page.getByRole("button", { name: "Find", exact: true }).click();
  const find = page.getByRole("dialog", { name: "Find" });
  await expect(find.getByRole("combobox", { name: "Find" })).toBeFocused();
  // Typed field 1: the name, as it was given.
  await page.keyboard.type(name);

  // Three records, one person, one row; and it is the row Enter opens.
  const row = find.getByRole("option", { name: new RegExp(`^${exactly(name)}, client`, "u") });
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute("aria-selected", "true");
  // Click 2: Enter.
  await page.keyboard.press("Enter");

  // Their page: who they are, and how to reach them.
  const file = page.getByRole("region", { name, exact: true });
  await expect(file.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
  await expect(file.getByRole("link", { name: email, exact: true })).toBeVisible();
  await expect(file.getByRole("link", { name: phone, exact: true })).toBeVisible();
  await expect(file.getByText("On record in the People Book, with a Venviewer account and as a guest who enquired. This page joins them.", { exact: true })).toBeVisible();
  await expect(file.getByText("3 Feb 2025", { exact: true })).toBeVisible();

  // Every record on that one page, once, in the office's words, and each a step to the desk that keeps it.
  const part = (heading: string): Locator => file.locator(".enq-section").filter({ has: page.getByRole("heading", { level: 3, name: heading, exact: true }) });
  for (const one of NAMES) {
    const { says, when, ahead } = LINES[one];
    const words = { name: new RegExp(`^${exactly(says)}, .*${exactly(when)}, opens `, "u") };
    await expect(file.getByRole("button", words).or(file.getByRole("link", words)), one).toHaveCount(1);
    const inPart = part(ahead === true ? "Still to come" : "History");
    await expect(inPart.getByRole("button", words).or(inPart.getByRole("link", words)), one).toBeVisible();
  }
  const written = part("Calls and notes").getByRole("listitem");
  await expect(written).toHaveCount(1);
  await expect(written.getByText(CALL.what, { exact: true })).toBeVisible();
  await expect(written.getByText(CALL.says, { exact: true })).toBeVisible();
  await expect(written.getByText(`${people.sales.name}, ${CALL.when}`, { exact: true })).toBeVisible();
  await expect(file.getByText(namesake.name)).toHaveCount(0);

  // Read back as a second member of staff: what is stored of this client is what the page shows, no more and no less.
  const admin = await asMemberOfStaff(people.admin);
  const stored = await readClientFile(admin, standsAs.contactId);
  await admin.dispose();
  expect(stored.complete).toBe(true);
  expect(stored.person.records.map((record) => record.id).sort()).toEqual([standsAs.contactId, standsAs.leadId, standsAs.userId].sort());
  const nameOf = new Map<string, RecordName | "call">([...NAMES, "call" as const].map((one) => [`${history[one].kind}:${history[one].id}`, one]));
  const storedNames = stored.entries.map((entry) => nameOf.get(`${entry.kind}:${entry.id}`) ?? `not seeded: ${entry.kind} ${entry.id}`);
  expect(storedNames.sort()).toEqual([...NAMES, "call"].sort());
  await expect(file.locator(".cl-line")).toHaveCount(stored.entries.length - 1);
  // The words each line was held to above carry what is stored for that record.
  for (const entry of stored.entries) {
    const one = nameOf.get(`${entry.kind}:${entry.id}`);
    const said = entry.facts?.title ?? entry.facts?.text;
    if (one !== undefined && said !== undefined) expect(one === "call" ? CALL.says : LINES[one].says).toContain(said);
  }

  await expectInsideTarget(context, testInfo, targetFor(10));
});
