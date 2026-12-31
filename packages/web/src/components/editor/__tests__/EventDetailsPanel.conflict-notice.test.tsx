import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  ConfigurationMetadataSchema,
  DIETARY_MEMORY_CONSENT,
  emptyAccessibilityRequirements,
  emptyDietarySummary,
  emptyEventInstructions,
  type EventInstructions,
} from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { savedFields } from "../../../lib/event-details-saved-values.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { forgetUnsentWords } from "../../../lib/unsent-words.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { ApiError } from "../../../api/client.js";

// T-935: what the sheet shows when a save meets a change made since it was
// opened, and what its two answers do. Nobody is asked to replace words they
// have not seen, and neither answer loses typing it does not name.
// What the sheet sends and when: EventDetailsPanel.concurrent-save.test.tsx.

interface Collision { readonly at: string; readonly stored?: unknown }

const { getConfigMock, patchMock, listMock, rememberMock } = vi.hoisted(() => ({
  getConfigMock: vi.fn(),
  patchMock: vi.fn((_configId: string, _body: { readonly instructions: EventInstructions }, _signal?: AbortSignal, _options?: { readonly instructionsBase?: EventInstructions; readonly instructionsToReplace?: readonly Collision[] }) =>
    Promise.resolve<object>({})),
  listMock: vi.fn(),
  rememberMock: vi.fn(),
}));

vi.mock("../../../api/configurations.js", () => ({
  getConfig: getConfigMock,
  patchConfigMetadata: patchMock,
}));
vi.mock("../../../api/dietary-memory.js", () => ({
  listRememberedDietaryNotes: listMock,
  rememberDietaryNote: rememberMock,
  removeRememberedDietaryNote: vi.fn(() => Promise.resolve()),
}));

const CLIENT: AuthUser = { id: "client-1", email: "client@example.test", role: "client", platformRole: "none", venueId: null, name: "Morag" };

const OPENED: EventInstructions = {
  ...emptyEventInstructions(),
  specialInstructions: "Old text",
  dietary: { ...emptyDietarySummary(), otherAllergies: "One guest: shellfish." },
};
const THEIRS: Collision = { at: "specialInstructions", stored: "Their text" };
const THEIR_NOTE: Collision = { at: "dietary.otherAllergies", stored: "Two guests: sesame, severe." };
/** What two people's long texts both go on with. After a first line of their own, both are cut to three lines, and all that is left out is the same. */
const THE_SAME_AFTER = "Coats go to the Saloon.\nThe piper plays from the first landing.\nNo candles on the stage side.\nLast words.";

const holding = (instructions: EventInstructions | null, userId: string | null = null): object => ({
  id: "cfg-evt", venueId: "venue-1", userId, metadata: instructions === null ? null : { instructions },
});

/** A refusal as the web client makes one of the route's answer (api/client.ts responseError). */
function fromTheRoute(status: number, body: { readonly error: string; readonly code: string; readonly [more: string]: unknown }): ApiError {
  return new ApiError(status, body.error, body.code, body.details, body);
}
/** The route's own answer to a body that does not read (PATCH /configurations/:id: "Validation failed", with Zod's issues). */
function notReadable(metadata: unknown): ApiError {
  const parsed = ConfigurationMetadataSchema.nullable().optional().safeParse(metadata);
  const issues = parsed.success ? [] : parsed.error.issues.map((issue) => ({ ...issue, path: ["metadata", ...issue.path] }));
  return fromTheRoute(400, { error: "Validation failed", code: "VALIDATION_ERROR", details: issues });
}
/** The route's answer to a body it cannot read where the fault is in no field the sheet shows: the place a choice was told of, too long. */
const OUT_OF_SHAPE = fromTheRoute(400, { error: "Validation failed", code: "VALIDATION_ERROR", details: [
  { origin: "string", code: "too_big", maximum: 200, inclusive: true, path: ["instructionsToReplace", 0, "at"], message: "Too big: expected string to have <=200 characters" },
] });
const VALIDATION_WORDS = "These event details can't be saved as they are, so nothing was saved. If it happens again, copy anything you typed, then reload the page and save again.";

/** The next save is refused: these values collided. */
function refuseTheNextSave(...collisions: readonly Collision[]): void {
  patchMock.mockRejectedValueOnce(new ApiError(409, "Nothing was saved.", "INSTRUCTIONS_CHANGED", {
    sections: [...new Set(collisions.map(({ at }) => at.split(".")[0]))], collisions,
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  patchMock.mockReset().mockImplementation(() => Promise.resolve({}));
  getConfigMock.mockReset().mockResolvedValue(holding(OPENED));
  listMock.mockReset().mockResolvedValue([]);
  rememberMock.mockReset();
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().setUser(null);
  // The page keeps a sheet that went unanswered (event-details-kept.ts): the next test has a page of its own.
  forgetUnsentWords();
});

const footer = (): HTMLElement => screen.getByRole("contentinfo");
const button = (name: string): HTMLElement => within(footer()).getByRole("button", { name });
const press = (name: string): void => { fireEvent.click(button(name)); };
const queryNotice = (): HTMLElement | null => within(footer()).queryByRole("group", { name: /^These details changed/u });
const findNotice = (): Promise<HTMLElement> => within(footer()).findByRole("group", { name: /^These details changed/u });
const said = (): string | null => within(footer()).getByRole("status").textContent;
/** One part of a field's row in the notice: what is saved there now, the person's own, or what choosing does. */
const partOf = (value: Element | undefined, says: "saved" | "yours" | "note"): string => {
  const part = value?.querySelector(`[data-says="${says}"]`);
  return (says === "note" ? part?.textContent : part?.lastElementChild?.textContent) ?? "";
};
/** The values the notice shows: each field's title, and what is saved there with what choosing does. */
const shown = (): readonly string[] => {
  const notice = queryNotice();
  if (notice === null) return [];
  const values = within(notice).getAllByRole("definition");
  return within(notice).getAllByRole("term").map((term, i) => `${term.textContent ?? ""}: ${partOf(values[i], "saved")}${partOf(values[i], "note")}`);
};
/** What the person has in each of those fields, as the notice shows it beside the saved value. */
const yours = (): readonly string[] => within(queryNotice() ?? document.createElement("div")).queryAllByRole("definition").map((value) => partOf(value, "yours"));
const instructions = (): HTMLElement => screen.getByPlaceholderText(/^e\.g\. Fire exits/u);
const access = (): HTMLElement => screen.getByPlaceholderText(/^Service entrance/u);
const allergies = (): HTMLElement => screen.getByLabelText("Other allergies / notes");
const type = (field: HTMLElement, words: string): void => { fireEvent.change(field, { target: { value: words } }); };
/** What the sheet sent with its nth save, from the first. */
const sent = (n: number): { readonly mine: EventInstructions | undefined; readonly base: EventInstructions | undefined; readonly over: readonly Collision[] | undefined } => {
  const [, body, , options] = patchMock.mock.calls[n - 1] ?? [];
  return { mine: body?.instructions, base: options?.instructionsBase, over: options?.instructionsToReplace };
};

async function open(onClose: () => void = () => undefined): Promise<void> {
  render(<EventDetailsPanel open onClose={onClose} />);
  await screen.findByPlaceholderText(/^e\.g\. Fire exits/u);
}

/** The sheet with the person's words in both fields, and a save refused over what somebody else put in them. */
async function refused(onClose?: () => void): Promise<HTMLElement> {
  refuseTheNextSave(THEIRS, THEIR_NOTE);
  await open(onClose);
  type(instructions(), "Piper arrives at 18:40");
  type(allergies(), "One guest: shellfish, severe.");
  type(access(), "Side door only");
  press("Save");
  return findNotice();
}

describe("what the sheet shows when a save meets a change made since it was opened (T-935)", () => {
  it("shows what is saved now in each field by its own title, and no raw key or value", async () => {
    const notice = await refused();

    expect(shown()).toEqual(["Special instructions: Their text", "Dietary Other allergies / notes: Two guests: sesame, severe."]);
    expect(yours()).toEqual(["Piper arrives at 18:40", "One guest: shellfish, severe."]);
    expect(notice.textContent).toContain("These details changed after you opened them, and what you typed is still here, but not saved.");
    expect(notice.textContent).not.toMatch(/otherAllergies|specialInstructions|[{}[\]"]/u);
    expect(instructions()).toHaveProperty("value", "Piper arrives at 18:40");
  });

  it("offers two answers that say what they do, and no Save beside them that could only be refused again", async () => {
    const notice = await refused();

    expect(within(notice).getAllByRole("button").map((one) => one.textContent)).toEqual([
      "Replace with mineSaves yours over what is shown.",
      "Use what is savedDrops yours in these fields only.",
    ]);
    const [mine, saved] = within(notice).getAllByRole("button");
    expect(mine?.getAttribute("style")).toBe(saved?.getAttribute("style"));
    expect(parseInt(mine?.style.minHeight ?? "", 10)).toBeGreaterThanOrEqual(44);
    expect(within(footer()).queryByRole("button", { name: "Save" })).toBeNull();
    // Close is then the footer's only button, and is as easy to press with a thumb as the answers.
    expect(parseInt(button("Close").style.minHeight, 10)).toBeGreaterThanOrEqual(44);
  });

  it("says that a choice over a list replaces the whole list", async () => {
    const opened = { ...OPENED, doorSchedule: { entries: [{ label: "Front door", events: [] }] } };
    getConfigMock.mockResolvedValue(holding(opened));
    refuseTheNextSave({ at: "doorSchedule.entries", stored: [{ label: "Side door", events: [] }, { label: "Front door", events: [] }] });
    await open();
    type(screen.getByDisplayValue("Front door"), "Main door");
    press("Save");
    await findNotice();

    expect(shown()).toEqual(["Door schedule: Side door: no times\nFront door: no timesEither answer replaces the whole list. The two are not combined."]);
    expect(button("Use what is saved").textContent).toContain("Drops yours in this field only.");
    press("Use what is saved");
    expect(screen.getByDisplayValue("Side door")).toBeTruthy();
    expect(screen.queryByDisplayValue("Main door")).toBeNull();
  });

  it("cuts a long value to its first lines where the rest is the same in both, with a way to read all of it", async () => {
    const theirs = `Board arrives at 18:30 by the side door.\n${THE_SAME_AFTER}`;
    const mine = `Board arrives at 18:45. Piper at 18:40.\n${THE_SAME_AFTER}`;
    refuseTheNextSave({ at: "specialInstructions", stored: theirs });
    await open();
    type(instructions(), mine);
    press("Save");
    const notice = await findNotice();
    expect(shown()).toEqual(["Special instructions: Board arrives at 18:30 by the side door.\nCoats go to the Saloon.\nThe piper plays from the first landing. …"]);
    expect(yours()).toEqual(["Board arrives at 18:45. Piper at 18:40.\nCoats go to the Saloon.\nThe piper plays from the first landing. …"]);

    press("Show all of Special instructions");
    // The keyboard is on the whole value, its title first, and not on "Show less" at its foot.
    expect(document.activeElement?.textContent).toBe(`Special instructionsSaved now${theirs}Yours${mine}Show less of Special instructions`);
    press("Show less of Special instructions");
    expect(notice.textContent).not.toContain("Last words.");
  });

  // A difference that a cut left out would read as none: two identical texts, or a section's counts without its allergy
  // note, with "Replace with mine" one press away.
  it("shows both whole where they differ past their first lines, so a line a colleague added at the end is on screen before it can be replaced", async () => {
    const both = "Coats go to the Saloon.\nThe piper plays from the first landing.\nNo candles on the stage side.\nFire exit stays clear.";
    const theirs = `${both}\nTable 4: severe peanut allergy, carries adrenaline.`;
    const mine = `${both}\nBand loads in from 16:00 by the south door.`;
    refuseTheNextSave({ at: "specialInstructions", stored: theirs });
    await open();
    type(instructions(), mine);
    press("Save");
    const notice = await findNotice();

    expect(shown()).toEqual([`Special instructions: ${theirs}`]);
    expect(yours()).toEqual([mine]);
    // Nothing is left out, so nothing offers to show it.
    expect(within(notice).getAllByRole("button").map((one) => one.textContent)).toEqual([
      "Replace with mineSaves yours over what is shown.",
      "Use what is savedDrops yours in this field only.",
    ]);
  });

  // By the venue's clock, which in December is UTC (T-1016).
  const onTheDay = (hour: number): string => new Date(Date.UTC(2026, 11, 12, hour)).toISOString();
  const doors = (lastNote: string): object => ({ entries: ["Front door", "Side door", "Service door", "Courtyard gate"].map((label, i) => ({
    label, events: [{ at: onTheDay(15), kind: "open", note: "" }, { at: onTheDay(19), kind: "lock", note: i === 3 ? lastNote : "" }],
  })) });
  const deadlines = (lastReason: string): readonly object[] => ["structure", "furniture", "dress", "technical", "final"].map((phase, i) => ({
    phase, deadline: onTheDay(11 + i), reason: i === 4 ? lastReason : "",
  }));
  it.each<[string, object, Collision, RegExp, string]>([
    ["the last of four doors", { doorSchedule: doors("") }, { at: "doorSchedule", stored: doors("theirs") }, /^Note \(optional\)/u, "Courtyard gate: opens Sat 12 Dec, 15:00; locks Sat 12 Dec, 19:00"],
    ["the last of five deadlines", { phaseDeadlines: deadlines("") }, { at: "phaseDeadlines", stored: deadlines("theirs") }, /^Reason \(optional\)/u, "Final Touches: Sat 12 Dec, 15:00"],
  ])("shows both lists whole where it is %s that differs", async (_what, held, collision, field, last) => {
    getConfigMock.mockResolvedValue(holding({ ...OPENED, ...held }));
    refuseTheNextSave(collision);
    await open();
    type(screen.getAllByPlaceholderText(field).at(-1) ?? document.body, "mine");
    press("Save");
    const notice = await findNotice();

    expect(partOf(within(notice).getByRole("definition"), "saved").split("\n").at(-1)).toBe(`${last} (theirs)`);
    expect(partOf(within(notice).getByRole("definition"), "yours").split("\n").at(-1)).toBe(`${last} (mine)`);
  });

  it("shows a section the person removed whole, with the allergy note a colleague added at its foot", async () => {
    const counts = { ...emptyDietarySummary(), vegetarian: 12, vegan: 3, glutenFree: 4, halal: 6 };
    getConfigMock.mockResolvedValue(holding({ ...OPENED, dietary: counts }));
    refuseTheNextSave({ at: "dietary", stored: { ...counts, otherAllergies: "Table 4: severe peanut allergy, carries adrenaline." } });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Remove dietary block" }));
    press("Save");
    await findNotice();

    expect(shown()).toEqual([
      "Dietary: Vegetarian: 12\nVegan: 3\nGluten-free: 4\nHalal: 6\nOther allergies / notes: Table 4: severe peanut allergy, carries adrenaline."
      + "Yours is empty, so replacing this removes the whole section.",
    ]);
    expect(yours()).toEqual([""]);
  });

  it("has only the fields still to choose for, and lets Save back once the last is settled by typing", async () => {
    await refused();

    type(allergies(), "One guest: shellfish.");
    expect(shown()).toEqual(["Special instructions: Their text"]);
    // The person types what is saved, in place of either answer.
    type(instructions(), "Their text");
    expect(queryNotice()).toBeNull();
    press("Save");
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(2); });
    expect(sent(2).over).toBeUndefined();
    await within(footer()).findByText(/^Saved at /u);
  });

  it("says so when the layout changed again before the person's own was saved over it", async () => {
    await refused();
    refuseTheNextSave({ at: "specialInstructions", stored: "Their second text" });

    press("Replace with mine");

    const notice = await within(footer()).findByRole("group", { name: "These details changed again in the meantime, and what you typed is still here, but not saved." });
    expect(notice.textContent).toContain("Their second text");
    expect(document.activeElement).toBe(notice);
  });

  /**
   * The footer of a short window, scrolled to its foot to reach the answers: 268 px of it show, from 300 px down the
   * window, and the notice's sentence is 230 px above its top. Returns the footer, and the options of each focus given to an element.
   */
  function scrolledToTheAnswers(): { readonly bar: HTMLElement; readonly focusesOf: (to: Element) => readonly (FocusOptions | undefined)[]; readonly restore: () => void } {
    const bar = footer();
    bar.scrollTop = 274;
    const place = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function where(this: Element) {
      if (this === bar) return new DOMRect(0, 300, 600, 268);
      if (this.getAttribute("role") === "group") return new DOMRect(0, 300 + 18 - 274, 600, 640);
      return new DOMRect(0, 0, 0, 0);
    });
    // Watched, and still given.
    const give = vi.spyOn(HTMLElement.prototype, "focus");
    const focusesOf = (to: Element): readonly (FocusOptions | undefined)[] => give.mock.contexts
      .flatMap((given, i) => (given === to ? [give.mock.calls[i]?.[0]] : []));
    return { bar, focusesOf, restore: () => { place.mockRestore(); give.mockRestore(); } };
  }

  it("brings the footer back to the notice's sentence when the layout changed again, and gives the notice the keyboard without the browser's own scroll", async () => {
    await refused();
    const { bar, focusesOf, restore } = scrolledToTheAnswers();
    try {
      refuseTheNextSave({ at: "specialInstructions", stored: "Their second text" });
      press("Replace with mine");
      const notice = await within(footer()).findByRole("group", { name: /^These details changed again/u });

      // The sentence at the top of what shows: every newer value is passed again on the way down to the answers.
      expect(bar.scrollTop).toBe(0);
      expect(document.activeElement).toBe(notice);
      // The browser's own scroll would bring the notice's foot into view, and take the sentence out of it again.
      expect(focusesOf(notice)).toEqual([{ preventScroll: true }]);
    } finally {
      restore();
    }
  });

  it("brings the footer back to the notice's sentence for someone gone back to the words too, and leaves their keyboard there", async () => {
    await refused();
    const { bar, restore } = scrolledToTheAnswers();
    try {
      let refuse: () => void = () => undefined;
      patchMock.mockImplementationOnce(() => new Promise<object>((_resolve, reject) => {
        refuse = () => { reject(new ApiError(409, "Nothing was saved.", "INSTRUCTIONS_CHANGED", { sections: ["specialInstructions"], collisions: [{ at: "specialInstructions", stored: "Their second text" }] })); };
      }));
      press("Replace with mine");
      access().focus();
      await act(async () => { refuse(); await Promise.resolve(); });
      await within(footer()).findByRole("group", { name: /^These details changed again/u });

      expect(bar.scrollTop).toBe(0);
      expect(document.activeElement).toBe(access());
    } finally {
      restore();
    }
  });

  it("shows a refusal whose values this page cannot read as a failure, in the sheet's own words and not the API's", async () => {
    // The route's own words, with no value this page can read (a web build older than the API).
    const api = "These event details were changed elsewhere after they were opened, in a part this save changes too. Nothing was saved.";
    patchMock.mockRejectedValueOnce(fromTheRoute(409, { error: api, code: "INSTRUCTIONS_CHANGED", details: { sections: ["runOrder"], collisions: [] } }));
    await open();
    type(instructions(), "Piper arrives at 18:40");
    press("Save");

    expect((await within(footer()).findByRole("alert")).textContent).toBe(
      "These details changed after you opened them, so nothing was saved, and this page can't show where. Copy anything you typed, then close the sheet and open it again.",
    );
    expect(button("Save")).toBeTruthy();
  });

  it("names every field as the sheet writes it", async () => {
    const everything: EventInstructions = {
      ...OPENED,
      dayOfContact: { name: "Sarah Reid", role: "", phone: "", email: "" },
      accessibility: { ...emptyAccessibilityRequirements(), hearingLoopRequired: true },
      protectedPremises: { notes: "Briefing in the saloon." },
    };
    getConfigMock.mockResolvedValue(holding(everything));
    await open();
    const places = [
      "specialInstructions", "dayOfContact", "dayOfContact.name", "dayOfContact.role", "dayOfContact.phone", "dayOfContact.email", "accessNotes", "phaseDeadlines",
      ...Object.keys(emptyAccessibilityRequirements()).map((key) => `accessibility.${key}`), ...Object.keys(emptyDietarySummary()).map((key) => `dietary.${key}`),
      "doorSchedule.entries", "protectedPremises.responsiblePerson", "protectedPremises.dutyLead", "protectedPremises.dutyLead.role",
      ...["evacuation", "invacuation", "lockdown", "communication"].flatMap((one) => [`protectedPremises.procedures.${one}.briefed`, `protectedPremises.procedures.${one}.note`]),
      "protectedPremises.briefingAt", "protectedPremises.doorSupervision.arranged", "protectedPremises.doorSupervision.note", "protectedPremises.notes",
    ];
    expect([...document.querySelectorAll("[data-part]")].map((part) => part.firstElementChild?.textContent)).toEqual([
      "Special instructions", "Day-of contact", "Access & load-in notes", "Phase deadlines", "Accessibility", "Dietary", "Door schedule", "Martyn's Law readiness",
    ]);
    for (const { at, section, title, label } of savedFields(places.map((at) => ({ at })), everything, everything, everything, "UTC")) {
      const part = document.querySelector(`[data-part="${section ?? ""}"]`);
      expect(part?.firstElementChild?.textContent, at).toBe(title);
      if (label === null) continue;
      const written = [...part?.querySelectorAll("label, legend, [aria-label]") ?? []].map((one) => one.getAttribute("aria-label") ?? one.textContent ?? "");
      // A number's own label goes on to say its range: "Wheelchair spaces (0–50)".
      expect(written.some((words) => words.startsWith(label)), `${at}: ${label}`).toBe(true);
    }
  });
});

describe("how the notice is read and laid out (T-935)", () => {
  it("is read from its sentence and then the values, once, with no second name for them", async () => {
    const notice = await refused();
    const values = document.getElementById(notice.getAttribute("aria-describedby") ?? "");
    expect(values?.tagName).toBe("DL");
    expect(values?.textContent).toContain("Their text");
    expect(values?.textContent).toContain("Piper arrives at 18:40");
    expect(within(notice).queryAllByRole("group")).toEqual([]);
    expect(within(notice).queryByText("Saved now", { selector: "div" })).toBeNull();
  });

  it("never cuts the saved values short to make room: the footer scrolls as a whole instead", async () => {
    const notice = await refused();
    expect([...notice.querySelectorAll<HTMLElement>("*")].filter((one) => one.style.maxHeight !== "" || one.style.overflowY !== "")).toEqual([]);
    expect(footer().style.overflowY).toBe("auto");
  });
});

describe("using what is saved (T-935)", () => {
  it("puts the saved values in those fields, keeps everything else typed, and sends nothing", async () => {
    await refused();

    press("Use what is saved");

    expect(instructions()).toHaveProperty("value", "Their text");
    expect(allergies()).toHaveProperty("value", "Two guests: sesame, severe.");
    expect(access()).toHaveProperty("value", "Side door only");
    expect(queryNotice()).toBeNull();
    expect(patchMock).toHaveBeenCalledTimes(1);
    expect(getConfigMock).toHaveBeenCalledTimes(1);
    const words = "Now showing what is saved in Special instructions and Dietary. Your other changes are not saved yet.";
    expect(said()).toBe(words);
    expect(within(footer()).getAllByText(words)).toHaveLength(2);
    // The next thing to press has the keyboard.
    expect(document.activeElement).toBe(button("Save"));
  });

  it("saves the rest next time without touching those fields, whatever they hold by then", async () => {
    await refused();
    press("Use what is saved");
    const held = { ...OPENED, specialInstructions: "Their text", dietary: { ...emptyDietarySummary(), otherAllergies: "Two guests: sesame, severe." } };
    // Changed once more in between: the API keeps that, because the sheet sends no change of its own there.
    patchMock.mockResolvedValueOnce({ id: "cfg-evt", metadata: { instructions: { ...held, specialInstructions: "Their third text", accessNotes: "Side door only" } } });

    press("Save");

    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(2); });
    expect(sent(2)).toEqual({ mine: { ...held, accessNotes: "Side door only" }, base: held, over: undefined });
    await within(footer()).findByText(/^Saved at /u);
    expect(instructions()).toHaveProperty("value", "Their third text");
    expect(said()).toBe("Event details saved.");
  });

  it("asks again only about the field changed in between, when the person has typed in that one too", async () => {
    await refused();
    press("Use what is saved");
    refuseTheNextSave({ at: "accessNotes", stored: "North door" });

    press("Save");
    await findNotice();

    expect(shown()).toEqual(["Access & load-in notes: North door"]);
    expect(instructions()).toHaveProperty("value", "Their text");
    press("Replace with mine");
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(3); });
    expect(sent(3).base?.specialInstructions).toBe("Their text");
    expect(sent(3).mine).toEqual(sent(2).mine);
    expect(sent(3).over).toEqual([{ at: "accessNotes", stored: "North door" }]);
    await within(footer()).findByText(/^Saved at /u);
  });

  it("leaves nothing to save when nothing else was typed: the sheet says so and closes without a question", async () => {
    refuseTheNextSave(THEIRS);
    const onClose = vi.fn();
    await open(onClose);
    type(instructions(), "Piper arrives at 18:40");
    press("Save");
    await findNotice();

    press("Use what is saved");

    expect(said()).toBe("Now showing what is saved in Special instructions.");
    expect(document.activeElement).toBe(button("Close"));
    // Typing on takes those words away.
    type(instructions(), "Their text, and the piper");
    expect(said()).toBe("");
    expect(within(footer()).getByText("Unsaved changes")).toBeTruthy();
    type(instructions(), "Their text");
    press("Close");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(patchMock).toHaveBeenCalledTimes(1);
  });

  it("still has a contact renamed since the refusal to save, where both sides had added that contact", async () => {
    refuseTheNextSave({ at: "dayOfContact.phone", stored: "0141 496 0000" });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "+ Add day-of contact" }));
    type(screen.getByLabelText(/^Name/u), "Sarah Reid");
    type(screen.getByLabelText("Phone"), "999");
    press("Save");
    await findNotice();
    type(screen.getByLabelText(/^Name/u), "Sara Reid");

    press("Use what is saved");

    expect(screen.getByLabelText("Phone")).toHaveProperty("value", "0141 496 0000");
    press("Save");
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(2); });
    // The layout's contact has the name the refused save gave it, so the new one is a change.
    expect(sent(2).base?.dayOfContact).toEqual({ name: "Sarah Reid", role: "", phone: "0141 496 0000", email: "" });
    expect(sent(2).mine?.dayOfContact).toEqual({ name: "Sara Reid", role: "", phone: "0141 496 0000", email: "" });
    await within(footer()).findByText(/^Saved at /u);
  });

  it("takes the saved value only where the person still collides: a field put back keeps the colleague's words when the rest is saved", async () => {
    refuseTheNextSave(THEIRS, { at: "accessNotes", stored: "Their access" });
    await open();
    type(instructions(), "Piper arrives at 18:40");
    type(access(), "My access");
    type(allergies(), "My note");
    press("Save");
    await findNotice();
    // The access note is put back as it opened: theirs stands there, and the notice is about Special instructions alone.
    type(access(), "");
    expect(shown()).toEqual(["Special instructions: Their text"]);

    press("Use what is saved");
    press("Save");

    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(2); });
    // Nothing of the person's goes to the access note: the API keeps what is stored there.
    expect(sent(2).base?.accessNotes).toBe(sent(2).mine?.accessNotes);
    expect(sent(2).base?.specialInstructions).toBe("Their text");
    expect(sent(2).mine?.dietary?.otherAllergies).toBe("My note");
  });

  it("takes a failure said beside the notice away with it", async () => {
    await refused();
    patchMock.mockRejectedValueOnce(OUT_OF_SHAPE);
    press("Replace with mine");
    await within(footer()).findByRole("alert");

    press("Use what is saved");

    expect(within(footer()).queryByRole("alert")).toBeNull();
  });

  it("loads the sheet again, and says first that this drops everything typed, where a saved value cannot be shown", async () => {
    refuseTheNextSave(THEIRS, { at: "dietary.vegan", stored: "three" });
    await open();
    type(instructions(), "Piper arrives at 18:40");
    type(screen.getByLabelText("Vegan"), "2");
    press("Save");
    await findNotice();
    expect(shown()).toEqual(["Special instructions: Their text", "Dietary Vegan: Saved, but it can't be shown here."]);
    getConfigMock.mockResolvedValueOnce(holding({ ...OPENED, specialInstructions: "Their text" }));

    expect(within(footer()).queryByRole("button", { name: "Use what is saved" })).toBeNull();
    expect(button("Reload the sheet").textContent).toBe("Reload the sheetDrops everything you typed.");
    press("Reload the sheet");

    expect(await screen.findByDisplayValue("Their text")).toBeTruthy();
    expect(getConfigMock).toHaveBeenCalledTimes(2);
    expect(queryNotice()).toBeNull();
    expect(patchMock).toHaveBeenCalledTimes(1);
  });

  it("does not go on calling the venue's allergy note the client's remembered one, nor remember it", async () => {
    // A client's first sheet fills in their remembered note; the venue's staff have since saved one of their own.
    useAuthStore.getState().setUser(CLIENT);
    listMock.mockResolvedValue([{
      id: "note-1", venueId: "venue-1", venueName: "Trades Hall", otherAllergies: "One guest: shellfish.",
      consentedAt: "2026-10-17T10:00:00.000Z", expiresAt: "2028-10-17T10:00:00.000Z", sourceLayout: { id: "cfg-before", name: "Last year" },
    }]);
    getConfigMock.mockResolvedValue(holding(null, CLIENT.id));
    refuseTheNextSave(THEIR_NOTE);
    await open();
    expect(await screen.findByText(/^Filled in from the note you asked us to remember/u)).toBeTruthy();
    type(access(), "Side door only");
    press("Save");
    await findNotice();

    press("Use what is saved");

    expect(allergies()).toHaveProperty("value", "Two guests: sesame, severe.");
    expect(screen.queryByText(/^Filled in from the note you asked us to remember/u)).toBeNull();
    expect(screen.getByRole("checkbox", { name: DIETARY_MEMORY_CONSENT.question })).toHaveProperty("checked", false);
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    expect(rememberMock).not.toHaveBeenCalled();
  });
});

describe("the keyboard and the closing question while the notice stands (T-935)", () => {
  it("moves the keyboard to the notice, where it is read once", async () => {
    const notice = await refused();
    expect(document.activeElement).toBe(notice);
    expect(said()).toBe("");
    expect(within(footer()).queryByRole("alert")).toBeNull();
  });

  it("brings the first field it is about into view, with the person's own words in it", async () => {
    // The form is scrolled away from the top; its first collided section is 400 px above where it begins to show.
    const tops: Readonly<Record<string, number>> = { specialInstructions: -300, dietary: 700 };
    const place = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function where(this: Element) {
      return new DOMRect(0, tops[this.getAttribute("data-part") ?? ""] ?? 100, 600, 80);
    });
    try {
      refuseTheNextSave(THEIRS, THEIR_NOTE);
      await open();
      const form = screen.getByPlaceholderText(/^e\.g\. Fire exits/u).closest("[data-part]")?.parentElement;
      if (form === null || form === undefined) throw new Error("the form is not there");
      form.scrollTop = 500;
      type(instructions(), "Piper arrives at 18:40");
      type(allergies(), "One guest: shellfish, severe.");
      press("Save");
      await findNotice();
      expect(form.scrollTop).toBe(500 - 400 - 18);
    } finally {
      place.mockRestore();
    }
  });

  it("leaves someone who has gone back to the words where they are, and tells them", async () => {
    let refuse: () => void = () => undefined;
    patchMock.mockImplementationOnce(() => new Promise<object>((_resolve, reject) => {
      refuse = () => { reject(new ApiError(409, "Nothing was saved.", "INSTRUCTIONS_CHANGED", { sections: ["specialInstructions"], collisions: [THEIRS] })); };
    }));
    await open();
    type(instructions(), "Piper arrives at 18:40");
    press("Save");
    access().focus();
    await act(async () => { refuse(); await Promise.resolve(); });

    expect(await findNotice()).toBeTruthy();
    expect(document.activeElement).toBe(access());
    expect(said()).toBe("These details changed after you opened them, and what you typed is still here, but not saved.");
  });

  it("moves the keyboard to the notice when the save was asked for on closing, wherever it was before", async () => {
    refuseTheNextSave(THEIRS);
    await open();
    instructions().focus();
    type(instructions(), "Piper arrives at 18:40");
    fireEvent.keyDown(instructions(), { key: "Escape" });
    press("Save and close");

    const notice = await findNotice();
    expect(document.activeElement).toBe(notice);
  });

  it("asks one thing on closing, in the notice's place, and goes back to it as it was", async () => {
    refuseTheNextSave({ at: "specialInstructions", stored: `Board arrives at 18:30.\n${THE_SAME_AFTER}` });
    const onClose = vi.fn();
    await open(onClose);
    type(instructions(), `Board arrives at 18:45.\n${THE_SAME_AFTER}`);
    press("Save");
    const notice = await findNotice();
    press("Show all of Special instructions");
    const reading = document.activeElement;
    expect(reading !== null && notice.contains(reading)).toBe(true);

    fireEvent.keyDown(notice, { key: "Escape" });

    const question = within(footer()).getByRole("alertdialog");
    expect(question.textContent).toContain("Close without saving?What you typed is not saved. Keep editing to choose between yours and what is saved now.");
    expect(within(footer()).getAllByRole("button").map((one) => one.textContent)).toEqual(["Keep editing", "Discard changes"]);
    press("Keep editing");
    // Back on the whole value the person was reading, still shown whole.
    expect(document.activeElement).toBe(reading);
    expect(queryNotice()?.textContent).toContain("Last words.");
    expect(onClose).not.toHaveBeenCalled();

    press("Close");
    press("Discard changes");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(patchMock).toHaveBeenCalledTimes(1);
  });

  it("gives the keyboard back to the notice when a press of its answer is refused and the keyboard had dropped, and says why in the sheet's own words", async () => {
    await refused();
    let fail: () => void = () => undefined;
    patchMock.mockImplementationOnce(() => new Promise<object>((_resolve, reject) => { fail = () => { reject(OUT_OF_SHAPE); }; }));
    press("Replace with mine");
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    const give = vi.spyOn(HTMLElement.prototype, "focus");

    await act(async () => { fail(); await Promise.resolve(); });

    const failure = await within(footer()).findByRole("alert");
    const given = [...give.mock.calls];
    give.mockRestore();

    expect(failure.textContent).toBe(VALIDATION_WORDS);
    expect(document.activeElement).toBe(queryNotice());
    // Without the browser's own scroll: it would bring a tall notice's foot to the footer's, and push the reason below it out of sight.
    expect(given).toEqual([[{ preventScroll: true }]]);
  });

  it("says a failure of its answer under the answers, where the person pressed, and not above the notice out of sight", async () => {
    await refused();
    patchMock.mockRejectedValueOnce(OUT_OF_SHAPE);
    press("Replace with mine");

    const failure = await within(footer()).findByRole("alert");
    const answer = within(footer()).getByRole("button", { name: "Replace with mine" });
    expect(answer.compareDocumentPosition(failure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(queryNotice()?.compareDocumentPosition(failure) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("keeps Replace with mine in reach of the keyboard while it waits for a contact's name, so what it waits for is heard", async () => {
    refuseTheNextSave(THEIRS);
    await open();
    type(instructions(), "Piper arrives at 18:40");
    press("Save");
    await findNotice();
    fireEvent.click(screen.getByRole("button", { name: "+ Add day-of contact" }));
    type(screen.getByLabelText("Phone"), "+44 7700 900999");

    const mine = button("Replace with mine");
    expect(mine.getAttribute("aria-disabled")).toBe("true");
    expect(mine).toHaveProperty("disabled", false);
    expect(mine.textContent).toContain("The day-of contact needs a name first.");
    press("Replace with mine");
    expect(patchMock).toHaveBeenCalledTimes(1);
  });

  it("gives way to a failure that may have saved the person's own, and to Save, when Replace with mine has no answer", async () => {
    await refused();
    patchMock.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    press("Replace with mine");
    await within(footer()).findByRole("alert");

    expect(queryNotice()).toBeNull();
    expect(within(footer()).queryByRole("button", { name: "Use what is saved" })).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(button("Save")); });
  });

  it("puts the keyboard on Close once the person's own is saved", async () => {
    await refused();
    press("Replace with mine");
    await within(footer()).findByText(/^Saved at /u);
    // The keyboard moves in an effect, which can run after the words are on screen.
    await waitFor(() => { expect(document.activeElement).toBe(button("Close")); });
  });

  it("holds Replace with mine where a saved value can't be shown, and says why: nothing goes over a value the person cannot see", async () => {
    refuseTheNextSave(THEIRS, { at: "dietary.vegan", stored: "three" });
    await open();
    type(instructions(), "Piper arrives at 18:40");
    type(screen.getByLabelText("Vegan"), "2");
    press("Save");
    await findNotice();

    const mine = button("Replace with mine");
    expect(mine.getAttribute("aria-disabled")).toBe("true");
    expect(mine).toHaveProperty("disabled", false);
    expect(mine.textContent).toBe("Replace with mineA saved value can't be shown here, so yours can't replace it.");
    press("Replace with mine");
    expect(patchMock).toHaveBeenCalledTimes(1);
    expect(button("Reload the sheet")).toBeTruthy();
  });
});

describe("a save refused for another reason, in the sheet's own words (T-935)", () => {
  // Each answer is the route's own, word for word (PATCH /configurations/:id, and what answers before its handler):
  // the API's words are for whoever reads its logs, and are never shown.
  const refusals: readonly (readonly [string, ApiError, string])[] = [
    ["a body it cannot read, in no field the sheet shows", OUT_OF_SHAPE, VALIDATION_WORDS],
    ["a layout this account cannot change", fromTheRoute(403, { error: "Insufficient permissions", code: "FORBIDDEN" }),
      "Your account can't change this layout's event details, so nothing was saved."],
    ["a layout deleted meanwhile", fromTheRoute(404, { error: "Configuration not found", code: "NOT_FOUND" }),
      "This layout couldn't be found, so nothing was saved. It may have been deleted."],
    ["a layout sent for review", fromTheRoute(409, {
      error: "Configuration is locked for editing in state 'submitted'. Withdraw the submission to edit, or request an admin override.",
      code: "CONFIG_LOCKED", reviewStatus: "submitted",
    }), "This layout is with the events team for review, so its event details can't be changed now. Nothing was saved."],
    ["an approved layout", fromTheRoute(409, {
      error: "Configuration is locked for editing in state 'approved'. Withdraw the submission to edit, or request an admin override.",
      code: "CONFIG_LOCKED", reviewStatus: "approved",
    }), "This layout has been approved, so its event details can't be changed now. Nothing was saved."],
    ["a write that met another at the same moment", fromTheRoute(409, { error: "Someone else changed this at the same moment. Please try again.", code: "RETRY" }),
      "Someone saved this layout at the same moment, so nothing was saved. Save again."],
    ["too many requests", fromTheRoute(429, { error: "Too many requests — please slow down.", code: "RATE_LIMITED", retryAfterSeconds: 42 }),
      "The server has had too many requests from you in the last minute, so nothing was saved. Save again in 42 seconds."],
    // A save too late to write is said in words the API's own body already holds: EventDetailsPanel.unanswered-save.test.tsx.
    ["no connection to the database", fromTheRoute(503, { error: "Venviewer is too busy to do this just now. Try again in a moment.", code: "DB_POOL_FULL" }),
      "The server was too busy to save these event details just now. This may not be saved: save again in a moment."],
    ["a server error", fromTheRoute(500, { error: "Internal server error.", code: "INTERNAL_ERROR" }),
      "Something went wrong on the server. This may not be saved: save again in a moment."],
  ];

  it.each(refusals)("says %s in its own words", async (_what, refusal, words) => {
    patchMock.mockRejectedValueOnce(refusal);
    await open();
    type(instructions(), "Piper arrives at 18:40");
    press("Save");

    expect((await within(footer()).findByRole("alert")).textContent).toBe(words);
  });

  it("names the field the route could not take, from what the sheet sent", async () => {
    // The sheet itself holds an address it can see is unfinished (T-1016). This one is whole, and the route refuses it all
    // the same, with Zod's own issues.
    const whole = ["sarah", "events.test"].join("@");
    patchMock.mockImplementationOnce((_id, body) => Promise.reject(notReadable({ instructions: { ...body.instructions, dayOfContact: { ...body.instructions.dayOfContact, email: "sarah@" } } })));
    await open();
    fireEvent.click(screen.getByRole("button", { name: "+ Add day-of contact" }));
    type(screen.getByLabelText(/^Name/u), "Sarah Reid");
    type(screen.getByLabelText("Email"), whole);
    press("Save");

    expect((await within(footer()).findByRole("alert")).textContent).toBe("Day-of contact, Email can't be saved as it is, so nothing was saved. Check it, then save again.");
    expect(screen.getByLabelText("Email")).toHaveProperty("value", whole);
  });
});
