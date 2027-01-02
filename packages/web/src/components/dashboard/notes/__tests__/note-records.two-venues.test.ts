import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { forgetAllDeskWords, recallWords } from "../../desk-words.js";
import {
  forgetNoteRecords, noteKept, openRecord, takeBack, useBoxOpener, useJustKept, useOnWayBack, useOpenBox, useOpenRecord, type JustKept,
} from "../note-records.js";
import { VENUE, asker, note as keptNote } from "./note-people.js";

const { mocks } = vi.hoisted(() => ({ mocks: { takeBack: vi.fn<(venueId: string, noteId: string) => Promise<void>>() } }));
vi.mock("../../../../api/notes.js", () => ({ takeBackNote: mocks.takeBack }));
const OTHER = "00000000-0000-4000-8000-0000000000f2";

afterEach(() => {
  cleanup();
  forgetNoteRecords();
  forgetAllDeskWords();
  useAuthStore.getState().setUser(null);
});

describe("the records that are open, and what was kept from them", () => {
  it("of two records that are open the one opened last is meant", () => {
    const first = renderHook(() => { useOpenRecord({ kind: "contact", id: "a" }); });
    const second = renderHook(() => { useOpenRecord({ kind: "deal", id: "b" }); });
    expect(openRecord()).toEqual({ kind: "deal", id: "b" });
    second.unmount();
    expect(openRecord()).toEqual({ kind: "contact", id: "a" });
    first.unmount();
    expect(openRecord()).toBeNull();
  });

  it("a note kept twice under one key is offered once", () => {
    const sent = keptNote("The first");
    act(() => { noteKept("catherine", VENUE, sent, asker("Isla Kerr", "2027-06-12"), "note"); noteKept("catherine", VENUE, sent, asker("Isla Kerr", "2027-06-12"), "note"); });
    expect(renderHook(() => useJustKept("catherine", VENUE)).result.current).toHaveLength(1);
  });

  it("a note kept at one venue is offered at no other", () => {
    act(() => { noteKept("catherine", VENUE, keptNote("The first"), asker("Isla Kerr", "2027-06-12"), "note"); });
    expect(renderHook(() => useJustKept("catherine", VENUE)).result.current).toHaveLength(1);
    expect(renderHook(() => useJustKept("catherine", OTHER)).result.current).toHaveLength(0);
  });

  it("a taking back at one venue leaves the box of another open", async () => {
    let answer: () => void = () => undefined;
    mocks.takeBack.mockImplementation(() => new Promise<void>((resolve) => { answer = resolve; }));
    const one: JustKept = { person: "catherine", venueId: VENUE, note: keptNote("The first"), place: "Isla Kerr", sort: "in", untilMs: Date.now() + 60_000 };
    const here = renderHook(() => useOnWayBack("catherine", VENUE)).result;
    const there = renderHook(() => useOnWayBack("catherine", OTHER)).result;
    let ended: Promise<unknown> = Promise.resolve();
    act(() => { ended = takeBack(one); });
    expect(here.current).toBe(one.note.id);
    expect(there.current).toBeNull();
    await act(async () => { answer(); await ended; });
    expect(here.current).toBeNull();
    expect(recallWords("catherine", "note", VENUE)).toMatchObject({ words: "The first", sort: "in" });
  });

  it("once the header has gone, nothing opens its box any more", () => {
    const open = vi.fn();
    const header = renderHook(() => { useBoxOpener(open); });
    const drawer = renderHook(() => useOpenBox()).result;
    expect(drawer.current).toBe(open);
    header.unmount();
    expect(drawer.current).toBeNull();
  });
});
