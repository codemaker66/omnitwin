import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

// ---------------------------------------------------------------------------
// What a user sees of Sound around a frozen timeline preview (T-700). Sound is
// a setting in the planner's menus (the wide desktop's More menu, the phone's
// More sheet). A frozen preview takes no placement and plays no set-down, so
// the app withdraws the whole toolbox, those menus with it, and nothing needs
// silencing there. Shift M, the keyboard's mute, is the scene's and still works.
// ---------------------------------------------------------------------------

const media = vi.hoisted(() => ({ narrow: false, coarse: false }));

const CanvasMock = vi.hoisted(() =>
  vi.fn((_props: { children?: React.ReactNode }) => <div data-testid="r3f-canvas" />),
);

vi.mock("@react-three/fiber", () => ({
  Canvas: CanvasMock,
  useThree: () => ({
    camera: {
      position: { x: 0, y: 0, z: 0, set: vi.fn(), copy: vi.fn() },
      quaternion: { setFromEuler: vi.fn() },
      lookAt: vi.fn(),
    },
    gl: { domElement: document.createElement("canvas") },
    invalidate: vi.fn(),
    size: { width: 1440, height: 900 },
  }),
  useFrame: vi.fn(),
}));
vi.mock("../components/scene/NativeCanvas.js", () => ({ NativeCanvas: CanvasMock }));
vi.mock("@react-three/drei", () => ({
  OrbitControls: vi.fn(() => null),
  Html: vi.fn(({ children }: { children?: React.ReactNode }) => children),
}));
vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
}));
vi.mock("../components/editor/CockpitSplatLayer.js", () => ({ CockpitSplatLayer: () => null }));
vi.mock("../hooks/use-media-query.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../hooks/use-media-query.js")>(),
  useIsNarrowViewport: () => media.narrow,
  useIsCoarsePointer: () => media.coarse,
}));

import { App } from "../App.js";
import { useLayoutTimelinePreviewStore } from "../stores/layout-timeline-preview-store.js";
import {
  PLANNER_SOUND_STORAGE_KEY,
  __resetPlannerSoundForTests,
  __setPlannerContextFactoryForTests,
  getPlannerSoundSettings,
} from "../lib/sound-registry.js";

/** Opens a disclosure the way the menu's own tests do: the element's open state, then its toggle event. */
function disclose(label: string): void {
  const details = screen.getByText(label, { selector: "summary" }).closest("details");
  if (details === null) throw new Error(`Missing disclosure: ${label}`);
  details.open = true;
  fireEvent(details, new Event("toggle"));
}

function enterFrozenPreview(): void {
  act(() => { useLayoutTimelinePreviewStore.getState().showPending("Opening frozen phase"); });
}

/** Everything a user could find Sound by: its radio group, its Level slider, its disclosure. */
function expectNoSoundOnScreen(): void {
  expect(screen.queryByRole("radiogroup", { name: "Sound" })).toBeNull();
  expect(screen.queryByRole("radio", { name: "Off" })).toBeNull();
  expect(screen.queryByRole("slider", { name: "Level" })).toBeNull();
  expect(screen.queryByText("Sound", { selector: "summary" })).toBeNull();
}

function pressShiftM(): void {
  fireEvent.keyDown(document.body, { key: "M", shiftKey: true });
}

function soundReceipt(): string {
  const receipt = document.querySelector(".planner-sound-receipt");
  if (receipt === null) throw new Error("the scene's sound receipt is not mounted");
  return receipt.textContent ?? "";
}

beforeEach(() => {
  media.narrow = false;
  media.coarse = false;
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
  localStorage.clear();
  localStorage.setItem("omnitwin_onboarding_seen", "1");
  __resetPlannerSoundForTests();
  // Choosing a set arms the planner's one context; the engine has its own tests.
  __setPlannerContextFactoryForTests(() => null);
  useLayoutTimelinePreviewStore.getState().clear();
});

afterEach(() => {
  cleanup();
  useLayoutTimelinePreviewStore.getState().clear();
  __setPlannerContextFactoryForTests(null);
  __resetPlannerSoundForTests();
  localStorage.clear();
});

describe("Sound around a frozen timeline preview, on the wide desktop", () => {
  it("is in the More menu outside a preview, and on no screen during one", () => {
    render(<App compactDesktop />);
    fireEvent.click(screen.getByRole("button", { name: "More planner tools" }));
    disclose("Sound");
    const group = screen.getByRole("radiogroup", { name: "Sound" });
    expect(Array.from(group.querySelectorAll("[role='radio']"), (radio) => radio.textContent)).toEqual(["Off", "Quiet", "Full"]);
    expect(screen.getByRole("radio", { name: "Quiet" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("slider", { name: "Level" })).toBeTruthy();

    // The preview takes the toolbox, the open menu with it.
    enterFrozenPreview();
    expect(screen.queryByTestId("planner-toolbar")).toBeNull();
    expect(screen.queryByTestId("reference-scene-settings")).toBeNull();
    expect(screen.queryByRole("button", { name: "More planner tools" })).toBeNull();
    expectNoSoundOnScreen();
  });

  it("offers no way to Sound from the More menu's button during a preview", () => {
    enterFrozenPreview();
    render(<App compactDesktop />);
    expect(screen.queryByRole("button", { name: "More planner tools" })).toBeNull();
    expectNoSoundOnScreen();
  });

  it("brings Sound back, at the choice the device kept, when the preview ends", () => {
    render(<App compactDesktop />);
    fireEvent.click(screen.getByRole("button", { name: "More planner tools" }));
    disclose("Sound");
    fireEvent.click(screen.getByRole("radio", { name: "Full" }));
    expect(localStorage.getItem(PLANNER_SOUND_STORAGE_KEY)).toBe("full");

    enterFrozenPreview();
    expectNoSoundOnScreen();
    act(() => { useLayoutTimelinePreviewStore.getState().clear(); });

    fireEvent.click(screen.getByRole("button", { name: "More planner tools" }));
    disclose("Sound");
    expect(screen.getByRole("radio", { name: "Full" }).getAttribute("aria-checked")).toBe("true");
  });
});

describe("Sound around a frozen timeline preview, on a phone", () => {
  it("is in the More sheet outside a preview, and on no screen during one", () => {
    media.narrow = true;
    media.coarse = true;
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByTestId("mobile-more-sheet")).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Sound" })).toBeTruthy();

    enterFrozenPreview();
    expect(screen.queryByTestId("mobile-more-sheet")).toBeNull();
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
    expectNoSoundOnScreen();
  });
});

describe("Shift M during a frozen timeline preview", () => {
  it("still mutes and unmutes, and says so, with no Sound setting on screen", () => {
    render(<App compactDesktop />);
    enterFrozenPreview();
    expectNoSoundOnScreen();
    expect(soundReceipt()).toBe("");

    pressShiftM();
    expect(getPlannerSoundSettings().mode).toBe("off");
    expect(soundReceipt()).toBe("Sound off · Shift M");

    pressShiftM();
    expect(getPlannerSoundSettings().mode).toBe("quiet");
    expect(soundReceipt()).toBe("Sound on · Shift M");
    expectNoSoundOnScreen();
  });
});
