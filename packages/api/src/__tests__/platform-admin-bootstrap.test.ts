import { PassThrough, Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertBootstrapSecret,
  parseBootstrapPlatformAdminArgs,
  readBootstrapSecret,
} from "../scripts/bootstrap-platform-admin.js";

describe("platform admin bootstrap CLI parsing", () => {
  it("parses and normalizes a valid bootstrap request", () => {
    const parsed = parseBootstrapPlatformAdminArgs([
      "--email",
      "  Casey@Example.test ",
      "--name",
      "Morgan Faraway",
    ]);

    expect(parsed).toEqual({
      email: "casey@example.test",
      name: "Morgan Faraway",
    });
  });

  it("rejects missing required arguments and unknown flags", () => {
    expect(() => parseBootstrapPlatformAdminArgs([])).toThrow("--email is required");
    expect(() => parseBootstrapPlatformAdminArgs(["--email"])).toThrow("--email requires a value");
    expect(() => parseBootstrapPlatformAdminArgs(["--email", "admin@example.test", "--role", "admin"]))
      .toThrow("Unknown argument: --role");
  });

  it.each([[["--secret", "typed-in-the-open"]], [["--secret=typed-in-the-open"]]])("refuses a secret on the command line, and never repeats it: %j", (typed) => {
    const parse = (): unknown => parseBootstrapPlatformAdminArgs(["--email", "admin@example.test", ...typed]);
    expect(parse).toThrow(/not taken on the command line/u);
    expect(parse).not.toThrow(/typed-in-the-open/u);
  });

  it("rejects invalid email and blank names", () => {
    expect(() => parseBootstrapPlatformAdminArgs(["--email", "not-an-email"]))
      .toThrow("--email must be a valid email address");
    expect(() => parseBootstrapPlatformAdminArgs(["--email", "admin@example.test", "--name", "   "]))
      .toThrow("--name must be 1-200 characters when provided");
  });
});

describe("reading the bootstrap secret", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("takes the first line of a pipe, whole, and asks for nothing", async () => {
    const said: string[] = [];
    await expect(readBootstrapSecret(Readable.from(["  a secret with spaces \r\nand another line\n"]), (words) => { said.push(words); }))
      .resolves.toBe("  a secret with spaces ");
    expect(said).toEqual([]);
  });

  it("says so when nothing comes", async () => {
    await expect(readBootstrapSecret(Readable.from([]), () => undefined)).rejects.toThrow("No secret was given");
  });

  it("asks at a terminal and never shows what is typed", async () => {
    const said: string[] = [];
    // The screen itself: at a terminal readline writes back what is typed.
    const shown: string[] = [];
    for (const stream of [process.stdout, process.stderr]) {
      vi.spyOn(stream, "write").mockImplementation((chunk) => { shown.push(String(chunk)); return true; });
    }
    const keyboard = Object.assign(new PassThrough(), { isTTY: true });
    const secret = readBootstrapSecret(keyboard, (words) => { said.push(words); });
    keyboard.write("typed-by-hand\r");
    await expect(secret).resolves.toBe("typed-by-hand");
    expect(shown).toEqual([]);
    expect(said).toEqual(["Bootstrap secret (not shown): ", "\n"]);
  });

  it("stops at Ctrl+C", async () => {
    const keyboard = Object.assign(new PassThrough(), { isTTY: true });
    const secret = readBootstrapSecret(keyboard, () => undefined);
    keyboard.write("\u0003");
    await expect(secret).rejects.toThrow("Stopped; nothing was changed");
  });
});

describe("platform admin bootstrap secret gate", () => {
  it("accepts the exact configured bootstrap secret", () => {
    expect(() => {
      assertBootstrapSecret("s".repeat(32), {
        VENVIEWER_PLATFORM_ADMIN_BOOTSTRAP_SECRET: "s".repeat(32),
      });
    }).not.toThrow();
  });

  it("rejects missing, weak, or mismatched bootstrap secrets", () => {
    expect(() => {
      assertBootstrapSecret("s".repeat(32), {});
    }).toThrow("must be set");
    expect(() => {
      assertBootstrapSecret("short", {
        VENVIEWER_PLATFORM_ADMIN_BOOTSTRAP_SECRET: "short",
      });
    }).toThrow("must be set");
    expect(() => {
      assertBootstrapSecret("not-the-secret", {
        VENVIEWER_PLATFORM_ADMIN_BOOTSTRAP_SECRET: "s".repeat(32),
      });
    }).toThrow("Bootstrap secret did not match");
  });
});
