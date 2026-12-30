import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EnquiryRoomStage } from "../EnquiryRoomStage.js";
import { ENQUIRY_WAITING_PHOTO, enquiryPhoto } from "../enquiry-photos.js";

const SALOON = enquiryPhoto({ eventKey: "dinner", guests: 55, room: null });
const RECEPTION = enquiryPhoto({ eventKey: "wedding", guests: null, room: "reception-room" });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const name = (): string | null | undefined => document.querySelector(".fr-enq-room-name")?.textContent;
const pictures = (): HTMLImageElement[] => [...document.querySelectorAll<HTMLImageElement>(".fr-enq-photo img")];
const picture = (src: string): HTMLImageElement => {
  const found = pictures().find((each) => each.getAttribute("src") === src);
  if (found === undefined) throw new Error(`no picture ${src}`);
  return found;
};
/** The photographs that are lit, from the bottom of the pile up. */
const lit = (): (string | null)[] => pictures().filter((each) => each.parentElement?.dataset["up"] === "true").map((each) => each.getAttribute("src"));
const stage = (photo: typeof SALOON) => <EnquiryRoomStage photo={photo}><p>the answer</p></EnquiryRoomStage>;

/** Dinner for 120: the Grand Hall's lights are up, and it is laid for dinner. */
const GRAND_HALL_LIT = enquiryPhoto({ eventKey: "conference", guests: 120, room: null });
const GRAND_HALL_DRESSED = enquiryPhoto({ eventKey: "wedding", guests: 120, room: null });

describe("the room that answers", () => {
  it("stands dark, with the room's name and the answer, until its picture may be asked for", () => {
    const waiting = (mayCome: boolean): ReactElement => <EnquiryRoomStage photo={ENQUIRY_WAITING_PHOTO} mayCome={mayCome}><p>the answer</p></EnquiryRoomStage>;
    const { rerender } = render(waiting(false));
    expect(pictures()).toEqual([]);
    expect(name()).toBe("The Grand Hall");
    expect(document.body.textContent).toContain("the answer");
    rerender(waiting(true));
    fireEvent.load(picture(ENQUIRY_WAITING_PHOTO.src));
    expect(lit()).toEqual([ENQUIRY_WAITING_PHOTO.src]);
  });

  it("names the answer's room at once, and shows no other room behind the name while its photograph comes", () => {
    const { rerender } = render(stage(ENQUIRY_WAITING_PHOTO));
    expect(name(), "before any photograph has come").toBe("The Grand Hall");
    fireEvent.load(picture(ENQUIRY_WAITING_PHOTO.src));
    expect(lit()).toEqual([ENQUIRY_WAITING_PHOTO.src]);
    rerender(stage(SALOON));
    expect(name()).toBe("The Saloon");
    expect(lit(), "the Grand Hall is not the Saloon").toEqual([]);
    fireEvent.load(picture(SALOON.src));
    expect(lit()).toEqual([SALOON.src]);
  });

  it("has the right name in the dark when a photograph does not come, and asks for it afresh the next time", () => {
    const { rerender } = render(stage(ENQUIRY_WAITING_PHOTO));
    fireEvent.load(picture(ENQUIRY_WAITING_PHOTO.src));
    rerender(stage(SALOON));
    const failed = picture(SALOON.src);
    fireEvent.error(failed);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(name()).toBe("The Saloon");
    expect(lit()).toEqual([]);
    rerender(stage(ENQUIRY_WAITING_PHOTO));
    expect(lit()).toEqual([ENQUIRY_WAITING_PHOTO.src]);
    rerender(stage(SALOON));
    expect(picture(SALOON.src), "a new picture, which the browser fetches").not.toBe(failed);
  });

  it("goes on showing a room until another photograph of the same room has come", () => {
    const { rerender } = render(stage(ENQUIRY_WAITING_PHOTO));
    fireEvent.load(picture(ENQUIRY_WAITING_PHOTO.src));
    rerender(stage(GRAND_HALL_DRESSED));
    expect(lit()).toEqual([ENQUIRY_WAITING_PHOTO.src]);
    fireEvent.load(picture(GRAND_HALL_DRESSED.src));
    expect(lit(), "taken from another place, so not seen through each other").toEqual([GRAND_HALL_DRESSED.src]);
  });

  it("raises the lights over the same view, and lowers them again", () => {
    const { rerender } = render(stage(ENQUIRY_WAITING_PHOTO));
    fireEvent.load(picture(ENQUIRY_WAITING_PHOTO.src));
    rerender(stage(GRAND_HALL_LIT));
    fireEvent.load(picture(GRAND_HALL_LIT.src));
    expect(lit(), "one over the other").toEqual([ENQUIRY_WAITING_PHOTO.src, GRAND_HALL_LIT.src]);
    rerender(stage(ENQUIRY_WAITING_PHOTO));
    expect(lit()).toEqual([ENQUIRY_WAITING_PHOTO.src]);
  });

  it.each([
    ["before the first photograph has come", (rerender: (stage: ReactElement) => void) => {
      const first = picture(ENQUIRY_WAITING_PHOTO.src);
      rerender(stage(SALOON));
      return first;
    }],
    ["while the one before it is still on its way", (rerender: (stage: ReactElement) => void) => {
      fireEvent.load(picture(ENQUIRY_WAITING_PHOTO.src));
      rerender(stage(RECEPTION));
      const overtaken = picture(RECEPTION.src);
      rerender(stage(SALOON));
      return overtaken;
    }],
  ])("never lights a room that is no longer the answer: asked for the Saloon %s", (_when, ask) => {
    const { rerender } = render(stage(ENQUIRY_WAITING_PHOTO));
    const late = ask(rerender);
    fireEvent.load(late);
    expect(name()).toBe("The Saloon");
    expect(lit(), "it came late").toEqual([]);
    fireEvent.load(picture(SALOON.src));
    expect(lit()).toEqual([SALOON.src]);
  });

  it("does not bring back a room they turned away from while a third one is on its way", () => {
    const { rerender } = render(stage(ENQUIRY_WAITING_PHOTO));
    fireEvent.load(picture(ENQUIRY_WAITING_PHOTO.src));
    rerender(stage(SALOON));
    fireEvent.load(picture(SALOON.src));
    rerender(stage(ENQUIRY_WAITING_PHOTO));
    expect(lit()).toEqual([ENQUIRY_WAITING_PHOTO.src]);
    rerender(stage(RECEPTION));
    expect(name()).toBe("The Reception Room");
    expect(lit()).toEqual([]);
    fireEvent.load(picture(RECEPTION.src));
    expect(lit()).toEqual([RECEPTION.src]);
  });

  it("puts the other rooms away once it has come up, and keeps the same picture on the page", () => {
    const { rerender } = render(stage(ENQUIRY_WAITING_PHOTO));
    fireEvent.load(picture(ENQUIRY_WAITING_PHOTO.src));
    rerender(stage(SALOON));
    const saloon = picture(SALOON.src);
    fireEvent.load(saloon);
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(pictures()).toEqual([saloon]);
    expect(lit()).toEqual([SALOON.src]);
  });

  it("tells the browser that a picture may wait before it gives its address", () => {
    render(stage(ENQUIRY_WAITING_PHOTO));
    const written = picture(ENQUIRY_WAITING_PHOTO.src).getAttributeNames();
    expect(written.indexOf("loading")).toBeGreaterThan(-1);
    expect(written.indexOf("loading")).toBeLessThan(Math.min(written.indexOf("src"), written.indexOf("srcset")));
  });
});
