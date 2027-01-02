import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { Nights } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { FRIDAY, nightsList, OFFICE_VENUE, signInOffice, summary } from "../../../../test/office-night.js";
import { SATURDAY } from "../../../../test/night-board.js";
import { LIST_INTERVAL_MS, LIST_TIMEOUT_MS, useNightsList } from "../use-nights-list.js";
import { forgetNightsWaiting, noteNightsWaiting, useNightsWaiting } from "../nights-waiting.js";

const { listNightsMock } = vi.hoisted(() => ({ listNightsMock: vi.fn<(venueId: string, before?: string, signal?: AbortSignal) => Promise<Nights>>() }));
vi.mock("../../../../api/night-close.js", () => ({ listNights: listNightsMock }));

interface Asked { readonly venueId: string; readonly before: string | undefined; readonly signal: AbortSignal | undefined; readonly answer: (page: Nights) => Promise<void>; readonly fail: (error: Error) => Promise<void> }
let asked: Asked[] = [];
function ask(index: number): Asked {
  const one = asked[index];
  if (one === undefined) throw new Error(`No read ${String(index)} was asked for.`);
  return one;
}

beforeEach(() => {
  vi.useFakeTimers();
  asked = [];
  listNightsMock.mockImplementation((venueId, before, signal) => new Promise<Nights>((resolve, reject) => {
    asked.push({
      venueId, before, signal,
      answer: (page) => act(async () => { resolve(page); await Promise.resolve(); }),
      fail: (error) => act(async () => { reject(error); await Promise.resolve(); }),
    });
  }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  listNightsMock.mockReset();
  forgetNightsWaiting();
});

const saturday = summary();
const friday = summary({ day: FRIDAY });
const thursday = summary({ day: "2027-06-03", standing: "reviewed", reviewedByName: "Fiona Shaw" });
const list = (venueId: string | null = OFFICE_VENUE) => renderHook((shown: { readonly venueId: string | null }) => useNightsList(shown.venueId), { initialProps: { venueId } });

describe("the office's list of nights", () => {
  it("is read on arrival and again each minute, and keeps what it read when that fails", async () => {
    const { result } = list();
    expect(result.current).toMatchObject({ status: "loading", reading: true, nights: [], toLookThrough: null });
    await ask(0).answer(nightsList([saturday, friday]));
    expect(result.current).toMatchObject({ status: "ready", reading: false, toLookThrough: 2 });
    act(() => { vi.advanceTimersByTime(LIST_INTERVAL_MS); });
    expect(result.current.reading).toBe(false);
    await ask(1).fail(new ApiError(401, "Session expired", "UNAUTHORIZED"));
    expect(result.current).toMatchObject({ status: "failed", trouble: "signed-out", nights: [saturday, friday] });
    act(() => { result.current.refresh(true); });
    expect(result.current.reading).toBe(true);
    await ask(2).answer(nightsList([saturday]));
    expect(result.current).toMatchObject({ status: "ready", trouble: null, nights: [saturday] });
  });

  it("gives up on a read that nobody answers", () => {
    const { result } = list();
    act(() => { vi.advanceTimersByTime(LIST_TIMEOUT_MS); });
    expect(result.current).toMatchObject({ status: "failed", trouble: "no-answer", reading: false });
    expect(ask(0).signal?.aborted).toBe(true);
  });

  it("reads earlier nights on, once for two presses, and keeps them under a first page that is read again", async () => {
    const { result } = list();
    await ask(0).answer(nightsList([saturday], { more: true, toLookThrough: 2 }));
    act(() => { result.current.readEarlier(); result.current.readEarlier(); });
    expect([asked.length, ask(1).before, result.current.earlier]).toEqual([2, SATURDAY, "reading"]);
    await ask(1).answer(nightsList([friday, thursday], { toLookThrough: 2 }));
    expect([result.current.nights.map((night) => night.day), result.current.more, result.current.earlier]).toEqual([[SATURDAY, FRIDAY, "2027-06-03"], false, "idle"]);
    act(() => { result.current.refresh(false); });
    await ask(2).answer(nightsList([{ ...saturday, standing: "reviewed", reviewedByName: "Morag" }], { more: true, toLookThrough: 1 }));
    expect([result.current.nights.map((night) => night.standing), result.current.more, result.current.toLookThrough]).toEqual([["reviewed", "closed", "reviewed"], false, 1]);
  });

  it("has each night once where the earlier page begins with one that is there already", async () => {
    const { result } = list();
    await ask(0).answer(nightsList([saturday, friday], { more: true }));
    act(() => { result.current.readEarlier(); });
    await ask(1).answer(nightsList([friday, thursday]));
    expect(result.current.nights.map((night) => night.day)).toEqual([SATURDAY, FRIDAY, "2027-06-03"]);
  });

  it("says that earlier nights could not be read, and reads them when pressed again", async () => {
    const { result } = list();
    await ask(0).answer(nightsList([saturday], { more: true }));
    act(() => { result.current.readEarlier(); });
    await ask(1).fail(new Error("no answer"));
    expect([result.current.earlier, result.current.status]).toEqual(["failed", "ready"]);
    act(() => { result.current.readEarlier(); });
    await ask(2).answer(nightsList([friday]));
    expect([result.current.earlier, result.current.nights.length]).toEqual(["idle", 2]);
  });

  it("shows a night just looked through at once, and never the read from before it", async () => {
    const { result } = list();
    await ask(0).answer(nightsList([saturday, friday]));
    act(() => { result.current.refresh(false); });
    act(() => { result.current.amend({ ...saturday, standing: "reviewed", reviewedByName: "Fiona Shaw" }); });
    expect([result.current.nights[0]?.standing, result.current.toLookThrough]).toEqual(["reviewed", 1]);
    await ask(1).answer(nightsList([saturday, friday]));
    expect([result.current.nights[0]?.standing, result.current.toLookThrough]).toEqual(["reviewed", 1]);
    await ask(2).answer(nightsList([{ ...saturday, standing: "reviewed" }, friday], { toLookThrough: 4 }));
    expect(result.current.toLookThrough).toBe(4);
  });

  it("shows nothing of one venue at another, and asks for nothing without one", async () => {
    const { result, rerender } = list();
    await ask(0).answer(nightsList([saturday]));
    rerender({ venueId: "another" });
    expect([result.current.nights, result.current.status, ask(1).venueId]).toEqual([[], "loading", "another"]);
    rerender({ venueId: null });
    expect([result.current.nights, asked.length]).toEqual([[], 2]);
  });
});

describe("the number in the menu", () => {
  const menu = (open: boolean, venueId: string | null = OFFICE_VENUE) => renderHook((shown: { readonly open: boolean }) => useNightsWaiting(venueId, shown.open), { initialProps: { open } });

  it("is asked for when the menu opens, shown at once the next time, and unknown when it could not be read", async () => {
    signInOffice();
    const { result, rerender } = menu(false);
    expect([result.current, asked.length]).toEqual([null, 0]);
    rerender({ open: true });
    await ask(0).answer(nightsList([], { toLookThrough: 3 }));
    expect(result.current).toBe(3);
    rerender({ open: false });
    rerender({ open: true });
    expect(result.current).toBe(3);
    await ask(1).fail(new Error("no answer"));
    expect(result.current).toBeNull();
  });

  it("hears of the desk's own reads, and is no other person's", () => {
    signInOffice({ id: "fiona" });
    const { result } = menu(false);
    act(() => { noteNightsWaiting("fiona", OFFICE_VENUE, 2); });
    expect(result.current).toBe(2);
    act(() => { signInOffice({ id: "morag" }); });
    expect(result.current).toBeNull();
  });

  it("asks for nothing where the person may not read the nights", () => {
    signInOffice();
    expect(menu(true, null).result.current).toBeNull();
    expect(asked).toEqual([]);
  });
});
