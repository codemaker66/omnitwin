import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { newNightPhoto } from "../../../../lib/night-outbox.js";
import type { NightPhotoKept } from "../../../../lib/night-kept.js";
import type { NightPhotoMade } from "../../../../lib/night-photo.js";
import { dinner, SATURDAY, TWENTY_TO_ONE } from "../../../../test/night-board.js";
import { nightWith } from "../../../../test/quiet-nights.js";
import { newDraft, type ThingDraft } from "../night-drafts.js";
import { NightPhotographs } from "../NightPhotographs.js";
import { NightThingForm } from "../NightThingForm.js";

const { makeMock } = vi.hoisted(() => ({ makeMock: vi.fn<() => Promise<NightPhotoMade>>() }));
vi.mock("../../../../lib/night-photo.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../lib/night-photo.js")>(),
  makeNightPhoto: () => makeMock(),
}));

const TOO_LARGE = { ok: false, words: "Too large." } as const;
const nothing = (): void => undefined;

beforeEach(() => { makeMock.mockResolvedValue(TOO_LARGE); });
afterEach(() => {
  cleanup();
  makeMock.mockReset();
});

describe("the form of one thing", () => {
  const draft: ThingDraft = { ...newDraft("damage", nightWith(SATURDAY, { rooms: [dinner()] }), TWENTY_TO_ONE), words: "a gilt chair" };
  function form(busy: boolean, onSubmit: () => void, onChange: () => void = nothing): HTMLElement {
    const { container } = render(
      <NightThingForm draft={draft} rooms={[dinner()]} readUrls={new Map()} takesFocus={false} submit="Add" leave="Leave it out" mayLeave={false}
        busy={busy} going="" refused={null} onChange={onChange} onSubmit={onSubmit} onLeave={nothing} />,
    );
    const found = container.querySelector("form");
    if (found === null) throw new Error("No form was drawn.");
    return found;
  }

  it("goes once it is pressed, and not again while it is on its way", () => {
    const [sent, again, typed] = [vi.fn(), vi.fn(), vi.fn()];
    fireEvent.submit(form(false, sent));
    expect(sent).toHaveBeenCalledTimes(1);
    cleanup();
    fireEvent.submit(form(true, again, typed));
    fireEvent.change(screen.getByLabelText("What was damaged"), { target: { value: "two" } });
    expect([again.mock.calls, typed.mock.calls]).toEqual([[], []]);
  });
});

describe("the photographs of one thing", () => {
  const shown = (photos: readonly NightPhotoKept[], onMade: (made: NightPhotoMade) => void = nothing) => (
    <NightPhotographs photos={photos} readUrls={new Map()} making={0} still={false} problem="" onChosen={nothing} onMade={onMade} onRemove={nothing} />
  );

  it("give back the address of a picture on this device once it is not shown any more", () => {
    const made: string[] = [];
    const given = vi.fn<(address: string) => void>();
    const spies = [
      vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
        made.push(`blob:${String(made.length)}`);
        return made[made.length - 1] ?? "";
      }),
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(given),
    ];
    onTestFinished(() => { for (const spy of spies) spy.mockRestore(); });
    const { rerender } = render(shown([newNightPhoto(new Blob(["one"], { type: "image/jpeg" }))]));
    expect([made.length, given.mock.calls]).toEqual([1, []]);
    rerender(shown([]));
    expect(given.mock.calls).toEqual([["blob:0"]]);
  });

  it("empty the field once a picture is chosen: the same one can be chosen again", async () => {
    const onMade = vi.fn<(made: NightPhotoMade) => void>();
    render(shown([], onMade));
    const field = screen.getByLabelText("Take a photograph");
    const emptied = vi.fn<(value: string) => void>();
    Object.defineProperty(field, "value", { configurable: true, get: () => "chair.jpg", set: emptied });
    const picture = new File(["one"], "chair.jpg", { type: "image/jpeg" });
    fireEvent.change(field, { target: { files: [picture] } });
    await waitFor(() => { expect(onMade.mock.calls).toEqual([[TOO_LARGE]]); });
    expect(emptied.mock.calls).toEqual([[""]]);
  });
});
