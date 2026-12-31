import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHIME_STORAGE_KEY, __resetChimeForTests, playArrivalChime } from "../../../lib/sound-registry.js";
import { ChimeToggle } from "../ChimeToggle.js";

// "Chime on arrivals", pressed as a person presses it: what the switch shows
// is what was pressed, and what is heard is what it shows.

/** The sound of a page, which only counts the bells' partials. */
class PageSound {
  static started = 0;
  readonly currentTime = 0;
  state = "running";
  readonly destination = {};
  resume(): Promise<void> { return Promise.resolve(); }
  createGain() {
    return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
  }
  createOscillator() {
    return { type: "sine", frequency: { setValueAtTime() {} }, connect() {}, start() { PageSound.started += 1; }, stop() {} };
  }
}

/** The same as a browser starts it, even inside a press: shut, until it answers the page. */
class NewPageSound extends PageSound {
  static made: NewPageSound[] = [];
  private readonly asks: (() => void)[] = [];
  constructor() {
    super();
    this.state = "suspended";
    NewPageSound.made.push(this);
  }
  override resume(): Promise<void> {
    return new Promise((allow) => { this.asks.push(allow); });
  }
  async letItSound(): Promise<void> {
    this.state = "running";
    for (const allow of this.asks.splice(0)) allow();
    await new Promise((settle) => { setTimeout(settle, 0); });
  }
}

function theSwitch(): HTMLElement {
  return screen.getByRole("button", { name: "Chime on arrivals" });
}

beforeEach(() => {
  localStorage.clear();
  __resetChimeForTests();
  PageSound.started = 0;
  NewPageSound.made = [];
  vi.stubGlobal("AudioContext", PageSound);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  __resetChimeForTests();
});

describe("the switch for the arrival bell", () => {
  it("shows off, and stays silent, when it is pressed off and the device will not store it", () => {
    const refuse = (): never => { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); };
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => (key === CHIME_STORAGE_KEY ? "true" : null),
      setItem: refuse,
      removeItem: refuse,
    });
    render(<ChimeToggle />);
    expect(theSwitch().getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(theSwitch());
    expect(theSwitch().getAttribute("aria-pressed")).toBe("false");
    expect(playArrivalChime()).toBe(false);
    expect(PageSound.started).toBe(0);
  });

  it("rings once when it is turned on, though the sound of a new page starts shut", async () => {
    vi.stubGlobal("AudioContext", NewPageSound);
    render(<ChimeToggle />);
    fireEvent.click(theSwitch());
    expect(theSwitch().getAttribute("aria-pressed")).toBe("true");
    expect(NewPageSound.made).toHaveLength(1);
    expect(PageSound.started).toBe(0);
    await NewPageSound.made[0]?.letItSound();
    expect(PageSound.started).toBe(2);
  });
});
