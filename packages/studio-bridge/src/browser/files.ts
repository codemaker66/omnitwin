import type { PageFile, PagePort } from "../ports/index.js";

// ---------------------------------------------------------------------------
// A file that the page has made for the person: kept on this device, or handed
// to whatever the device itself sends files with. Neither goes to the platform.
// ---------------------------------------------------------------------------

/** A window, as far as this adapter uses it. */
export interface FileWindow {
  readonly document: { createElement(tag: "a"): HTMLAnchorElement; readonly body: { append(node: Node): void } };
  readonly navigator: { share?(data: ShareData): Promise<void>; canShare?(data: ShareData): boolean };
}

const PDF = "application/pdf";
/** The browser reads the file from its address after the press, and nothing says when it has. */
const READ_WITHIN_MS = 60_000;

const bytesOf = ({ pdf }: PageFile): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(pdf), (letter) => letter.charCodeAt(0));

export function browserFiles(page: FileWindow): Pick<PagePort, "savesFile" | "canSendFile" | "sendsFile"> {
  return {
    savesFile: (file) => {
      const address = URL.createObjectURL(new Blob([bytesOf(file)], { type: PDF }));
      const link = page.document.createElement("a");
      link.href = address;
      link.download = file.name;
      // The page's own: whoever listens for presses beside an open sheet hears nothing of it.
      link.addEventListener("click", (event) => { event.stopPropagation(); });
      page.document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => { URL.revokeObjectURL(address); }, READ_WITHIN_MS);
    },
    // Asked of a file with nothing in it: only its name and its kind are looked at.
    canSendFile: ({ name }) => page.navigator.share !== undefined && page.navigator.canShare?.({ files: [new File([], name, { type: PDF })] }) === true,
    sendsFile: async (file) => {
      if (page.navigator.share === undefined) return false;
      try {
        await page.navigator.share({ files: [new File([bytesOf(file)], file.name, { type: PDF })] });
        return true;
      } catch (error) {
        // Shut again, or still open from the press before: either way it has opened.
        return error instanceof Error && ["AbortError", "InvalidStateError"].includes(error.name);
      }
    },
  };
}
