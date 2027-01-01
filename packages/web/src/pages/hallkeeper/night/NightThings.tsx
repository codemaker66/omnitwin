import { useMemo, type ReactElement } from "react";
import type { Night, NightItemKind, NightRoom } from "@omnitwin/types";
import { personHere } from "../../../lib/kept-work.js";
import { NightThingForm } from "./NightThingForm.js";
import { isChanged, isTyped, newDraft, readDraft, type DraftKey, type ThingDraft } from "./night-drafts.js";
import { isAboutThing, type NightWork } from "./night-work.js";

// ---------------------------------------------------------------------------
// The three presses in the order a person walks out: something used,
// something damaged, about the building; and the form that each thing is
// written, changed or corrected in.
// ---------------------------------------------------------------------------

/** Said at the press where the thing would go without photographs that the person chose for it. */
const notWithout = (count: number): string => (count === 1
  ? "It has not gone yet, because a photograph could not be kept with it. Press again to send it without that one."
  : `It has not gone yet, because ${String(count)} photographs could not be kept with it. Press again to send it without those.`);

/** Said where another person has signed in here while a thing waited for its photograph. */
export const NOT_UNDER_ANOTHER_NAME = "Somebody else has signed in here since this was pressed, so it was not sent. It is still in its form, for whoever wrote it.";

/** Said in a form that waits for its photographs: what is on its way, and that it goes as it was pressed. */
function goingWords(key: DraftKey, making: number): string {
  const what = key.startsWith("item:") ? "Saving the change" : key.startsWith("row:") ? "Sending it again" : "Adding it";
  return `${what} as it stands here, once its ${making === 1 ? "photograph is" : "photographs are"} ready…`;
}

/**
 * Sends what a form holds. One that still lacks something is opened instead,
 * to be finished. What is in it at the press is what goes: it holds still
 * until that has gone, or could not. A photograph that is still being made
 * small is waited for, from wherever the form is sent; where it could not be
 * taken the thing does not go without it before the person has been told.
 * After that wait it goes only while whoever wrote it is still the one signed
 * in.
 */
export function sendForm({ ref, outbox, forms, presses, focusNext, person }: NightWork, key: DraftKey): void {
  const draft = forms.now(key);
  if (draft === undefined) return;
  const open = forms.drafts.open === key;
  if (!readDraft(draft).ok) {
    if (!open) forms.toggle(key, () => draft);
    return;
  }
  focusNext.current = key;
  const at = `add:${key}`;
  // The open form says each of them by itself; otherwise a press has said them, beside its button.
  const told = open ? draft.leftOut : draft.toldOf;
  // Opened to be changed and left as it was: there is nothing to send.
  if (key.startsWith("item:") && draft.corrects === null && draft.making === 0 && (draft.notTaken === "" || draft.leftOut === told) && !isChanged(draft)) {
    forms.leave(key);
    return;
  }
  const about = isAboutThing(draft.itemId);
  // What the venue had refused can be of another night than this one: once nothing of it is left here, it is there.
  const on = (night: Night): boolean => draft.corrects !== null || night.items.some(({ id }) => id === draft.itemId);
  const hold = (going: boolean): void => { forms.amend(key, (now) => (now.itemId === draft.itemId ? { ...now, going } : now)); };
  const send = async (): Promise<string | null> => {
    const whole = draft.making === 0 ? forms.now(key) : await forms.made(key);
    // Left out while it was waited for: that has been said.
    if (whole === undefined || whole.itemId !== draft.itemId) return "";
    if (whole.notTaken !== "" && whole.leftOut > told) {
      forms.amend(key, (now) => (now.itemId === whole.itemId ? { ...now, toldOf: whole.leftOut } : now));
      return open ? notWithout(whole.leftOut - told) : `${whole.notTaken} ${notWithout(whole.leftOut - told)}`;
    }
    const said = readDraft(whole);
    if (!said.ok) return said.words;
    // The outbox takes the name of whoever is signed in as it is called. Where nobody is, it says so itself.
    const signedIn = personHere();
    if (signedIn !== null && signedIn !== person.id) return NOT_UNDER_ANOTHER_NAME;
    const pressed = whole.corrects === null
      ? await outbox.write(ref, { ...said.thing, itemId: whole.itemId, from: whole.from, photos: whole.photos })
      : await outbox.again(whole.corrects, { thing: said.thing, photos: whole.photos });
    if (!pressed.ok) return pressed.words;
    forms.sent(key, whole);
    return null;
  };
  presses.press(at, () => {
    hold(true);
    return send().finally(() => { hold(false); });
  }, draft.corrects === null && !key.startsWith("item:")
    ? { here: "Written here, not sent yet.", there: "Added to the night.", about, on }
    : { here: "Changed here, not sent yet.", there: "Changed.", about, on });
}

/** Puts a form away with what is in it. A press like the others: what stands below it moves up under the finger that made it. */
export function leaveForm({ forms, presses, focusNext }: NightWork, key: DraftKey, said: string): void {
  focusNext.current = key;
  presses.press(`leave:${key}`, () => {
    forms.leave(key);
    return Promise.resolve(null);
  }, said);
}

/** The form under `at`, where it is the open one. */
export function NightFormAt({ work, at, rooms = work.night.rooms, submit, leave, mayLeave }: {
  readonly work: NightWork;
  readonly at: DraftKey;
  readonly rooms?: readonly NightRoom[];
  readonly submit: string;
  readonly leave: string;
  readonly mayLeave: boolean;
}): ReactElement | null {
  const { night, forms, presses } = work;
  const readUrls = useMemo(() => new Map(night.items.flatMap((item) => item.photos.map((photo) => [photo.id, photo.readUrl] as const))), [night.items]);
  const draft: ThingDraft | undefined = forms.drafts.open === at ? forms.drafts.things.get(at) : undefined;
  if (draft === undefined) return null;
  return (
    <NightThingForm
      key={draft.itemId}
      draft={draft}
      rooms={rooms}
      readUrls={readUrls}
      takesFocus={forms.opening.current === at}
      submit={submit}
      leave={leave}
      mayLeave={mayLeave}
      busy={draft.going}
      going={goingWords(at, draft.making)}
      refused={presses.problems.get(`add:${at}`) ?? null}
      // A photograph can be made after its thing was left out, and another begun under the same press.
      onChange={(next) => { forms.amend(at, (now) => (now.itemId === draft.itemId ? next(now) : now)); }}
      onSubmit={() => { sendForm(work, at); }}
      onLeave={() => { leaveForm(work, at, leave === "Leave it out" ? "Left out." : "Left as it was."); }}
    />
  );
}

const ADDS: readonly { readonly kind: NightItemKind; readonly label: string }[] = [
  { kind: "used", label: "Something used" },
  { kind: "damage", label: "Something damaged" },
  { kind: "building", label: "About the building" },
];

export function NightAdd({ work, closed }: { readonly work: NightWork; readonly closed: boolean }): ReactElement {
  const { night, forms, nowMs } = work;
  return (
    <section className="night-add" aria-label={closed ? "Something more" : "Add to the night"}>
      {closed && <h3 className="night-heading">Something more</h3>}
      {ADDS.map(({ kind, label }) => {
        const open = forms.drafts.open === kind;
        const kept = forms.drafts.things.get(kind);
        return (
          <div key={kind} className="night-add-one">
            <button type="button" className="night-add-button" data-focus={kind} aria-expanded={open} onClick={() => { forms.toggle(kind, () => newDraft(kind, night, nowMs)); }}>
              <span>{label}</span>
              {/* A space for whoever hears the button: only the layout parts the two. */}
              {!open && kept !== undefined && isTyped(kept) && <>{" "}<span className="night-hint">not added yet</span></>}
            </button>
            <NightFormAt work={work} at={kind} submit="Add" leave="Leave it out" mayLeave={false} />
          </div>
        );
      })}
    </section>
  );
}
