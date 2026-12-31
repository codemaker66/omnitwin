import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserFiles, type FileWindow } from "../../browser/files.js";

// A PDF that the page hands to the person: kept on this device, or given to the device's own way of sending.

const TEXT = "%PDF-1.3 \u00ff\u0000 the plan";
const FILE = { name: "Grand Hall plan.pdf", pdf: btoa(TEXT) };
const textOf = async (blob: Blob): Promise<string> => String.fromCharCode(...new Uint8Array(await blob.arrayBuffer()));

interface Link { href: string; download: string }
/** A page with one body, and every press on a link that was in it at that moment. */
function pageWith(navigator: FileWindow["navigator"] = {}): { readonly page: FileWindow; readonly pressed: Link[]; readonly heard: string[]; readonly inBody: Set<object> } {
  const [pressed, heard, inBody] = [[] as Link[], [] as string[], new Set<object>()];
  const createElement = (): HTMLAnchorElement => {
    const link = Object.assign(new EventTarget(), {
      href: "", download: "",
      remove: () => { inBody.delete(link); },
      click: () => {
        if (!inBody.has(link)) return;
        const event = new Event("click", { bubbles: true });
        const stop = vi.spyOn(event, "stopPropagation");
        link.dispatchEvent(event);
        pressed.push({ href: link.href, download: link.download });
        if (stop.mock.calls.length === 0) heard.push("the page");
      },
    });
    // A link, as far as the adapter uses one.
    return link as object as HTMLAnchorElement;
  };
  return { page: { document: { createElement, body: { append: (node) => { inBody.add(node); } } }, navigator }, pressed, heard, inBody };
}

describe("a file for the person", () => {
  const given = new Map<string, Blob>();
  beforeEach(() => {
    vi.useFakeTimers();
    given.clear();
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      const address = `blob:${String(given.size + 1)}`;
      given.set(address, blob as Blob);
      return address;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((address) => { given.delete(address); });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("is kept under its name, byte for byte, by one press on a link that does not stay in the page and that nothing beside it hears", async () => {
    const { page, pressed, heard, inBody } = pageWith();
    browserFiles(page).savesFile(FILE);
    expect([pressed, heard, inBody.size]).toEqual([[{ href: "blob:1", download: FILE.name }], [], 0]);
    const blob = given.get("blob:1");
    expect([blob?.type, blob === undefined ? null : await textOf(blob)]).toEqual(["application/pdf", TEXT]);
    // The browser has its time to read it, and then the page lets go of it.
    vi.advanceTimersByTime(59_000);
    expect(given.size).toBe(1);
    vi.advanceTimersByTime(1_000);
    expect(given.size).toBe(0);
  });

  it.each([
    ["it knows no way", {}, false],
    ["it cannot say what it takes", { share: () => Promise.resolve() }, false],
    ["it takes no files", { share: () => Promise.resolve(), canShare: () => false }, false],
    ["it takes this one", { share: () => Promise.resolve(), canShare: ({ files }: ShareData) => files?.[0]?.name === FILE.name && files[0].type === "application/pdf" }, true],
  ])("whether the device can send it on is what the device says: %s", (_what, navigator, can) => {
    expect(browserFiles(pageWith(navigator).page).canSendFile(FILE)).toBe(can);
  });

  it("the device is asked within the press itself, with the whole file", async () => {
    const sent: File[] = [];
    const files = browserFiles(pageWith({ share: (data) => { sent.push(...data.files ?? []); return Promise.resolve(); } }).page);
    const opened = files.sendsFile(FILE);
    // Nothing was waited for: a browser opens this for a press and for nothing else.
    expect(sent).toHaveLength(1);
    expect([await opened, sent[0]?.name, sent[0] === undefined ? null : await textOf(sent[0])]).toEqual([true, FILE.name, TEXT]);
  });

  it.each([
    ["they shut it again", new DOMException("Shut", "AbortError"), true],
    ["it is still open from the press before", new DOMException("Open", "InvalidStateError"), true],
    ["the browser does not allow it", new DOMException("No", "NotAllowedError"), false],
    ["something else went wrong", new TypeError("No"), false],
  ])("%s", async (_what, error, had) => {
    await expect(browserFiles(pageWith({ share: () => Promise.reject(error) }).page).sendsFile(FILE)).resolves.toBe(had);
  });

  it("one that throws at once, or has no such way, has not opened", async () => {
    await expect(browserFiles(pageWith({ share: () => { throw new TypeError("No"); } }).page).sendsFile(FILE)).resolves.toBe(false);
    await expect(browserFiles(pageWith().page).sendsFile(FILE)).resolves.toBe(false);
  });
});
