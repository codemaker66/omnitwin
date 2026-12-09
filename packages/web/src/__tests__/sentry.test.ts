import type { Breadcrumb, Event } from "@sentry/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  initBrowserSentry,
  parseSentrySampleRate,
  readBrowserSentryConfig,
  scrubSentryBreadcrumb,
  scrubSentryEvent,
  withoutIds,
  withoutQuery,
} from "../observability/sentry.js";

/** A breadcrumb the scrubber keeps (fetch, xhr and navigation are kept, and a click on a known element; console ones are dropped). */
function kept(breadcrumb: Breadcrumb): Breadcrumb {
  const scrubbed = scrubSentryBreadcrumb(breadcrumb);
  if (scrubbed === null) throw new Error("The breadcrumb was dropped");
  return scrubbed;
}

/** The scrubber's answer for a click or keypress on `target`, as the SDK calls it: with the DOM event as its hint. */
function scrubSentryBreadcrumbFor(breadcrumb: Breadcrumb, target: Element): Breadcrumb {
  const scrubbed = scrubSentryBreadcrumb(breadcrumb, { event: { target } });
  if (scrubbed === null) throw new Error("The breadcrumb was dropped");
  return scrubbed;
}

describe("browser Sentry config", () => {
  it("is disabled when the browser DSN is absent", () => {
    expect(readBrowserSentryConfig({ MODE: "production" })).toBeNull();
  });

  it("normalizes optional browser Sentry settings", () => {
    expect(readBrowserSentryConfig({
      MODE: "production",
      VITE_SENTRY_DSN: " https://public@example.ingest.sentry.io/1 ",
      VITE_SENTRY_ENVIRONMENT: " production ",
      VITE_SENTRY_RELEASE: " abc123 ",
      VITE_SENTRY_TRACES_SAMPLE_RATE: "0.25",
    })).toEqual({
      dsn: "https://public@example.ingest.sentry.io/1",
      environment: "production",
      release: "abc123",
      tracesSampleRate: 0.25,
    });
  });

  it("uses a zero traces sample rate for unset or invalid values", () => {
    expect(parseSentrySampleRate(undefined)).toBe(0);
    expect(parseSentrySampleRate("")).toBe(0);
    expect(parseSentrySampleRate("-1")).toBe(0);
    expect(parseSentrySampleRate("1.5")).toBe(0);
    expect(parseSentrySampleRate("nope")).toBe(0);
    expect(parseSentrySampleRate("1")).toBe(1);
  });

  it("does not import or initialize Sentry when no DSN is configured", async () => {
    await expect(initBrowserSentry({ MODE: "test" })).resolves.toBeUndefined();
  });
});

describe("browser Sentry event scrubber", () => {
  it("removes request payload, headers, cookies, query strings, user, and extras", () => {
    const event: Event = {
      request: {
        url: "https://app.venviewer.com/dev/trades-hall-visual?email=client@example.com#view",
        method: "POST",
        headers: { authorization: "Bearer secret" },
        cookies: { session: "secret" },
        query_string: "email=client@example.com",
        data: { notes: "private event brief" },
      },
      user: { email: "client@example.com", ip_address: "127.0.0.1" },
      extra: { form: "private event brief" },
    };

    expect(scrubSentryEvent(event)).toEqual({
      request: {
        url: "https://app.venviewer.com/dev/trades-hall-visual",
        method: "POST",
      },
    });
  });

  it("keeps relative paths but strips query strings", () => {
    const event: Event = {
      request: {
        url: "/register?plan=professional",
        method: "GET",
      },
    };

    expect(scrubSentryEvent(event).request).toEqual({
      url: "/register",
      method: "GET",
    });
  });

  it("lets a refused survey file's report through whole: its tags are the published set's own", () => {
    // What is sent for a served file that is not the one its record lists (failure-reports.ts, the kind
    // survey-file-refused): two SHA-256 in hex, and the address asked, a path of the site's own public files
    // with the revision it was asked at.
    const event: Event = {
      message: "Venviewer failure: survey-file-refused",
      level: "warning",
      tags: {
        failure: "survey-file-refused", file: "thing-loudspeaker.bin", reason: "hash",
        found: "9e".repeat(32), listed: "0a".repeat(32), asked: "/rooms/saloon/survey-2026-07-11/thing-loudspeaker.bin?r=3",
      },
    };
    expect(scrubSentryEvent(event)).toEqual(event);
  });
});

describe("browser Sentry breadcrumbs and search terms", () => {
  it("cuts the query and fragment from a url, and leaves one with neither alone", () => {
    expect(withoutQuery("/clients/search?q=Aileen")).toBe("/clients/search?[redacted]");
    expect(withoutQuery("https://api.example.test/people/search?q=0141%20496%200000#top"))
      .toBe("https://api.example.test/people/search?[redacted]");
    expect(withoutQuery("/auth/callback#access_token=fictional")).toBe("/auth/callback#[redacted]");
    expect(withoutQuery("/dashboard#view?q=Aileen")).toBe("/dashboard#[redacted]");
    expect(withoutQuery("/clients/search")).toBe("/clients/search");
  });

  it("keeps a client search term out of a fetch breadcrumb", () => {
    const breadcrumb: Breadcrumb = {
      category: "fetch",
      type: "http",
      level: "info",
      data: { method: "GET", url: "https://api.example.test/clients/search?q=Aileen", status_code: 200 },
    };

    const scrubbed = scrubSentryBreadcrumb(breadcrumb);
    expect(JSON.stringify(scrubbed)).not.toContain("Aileen");
    expect(scrubbed).toEqual({
      category: "fetch",
      type: "http",
      level: "info",
      data: { method: "GET", url: "https://api.example.test/clients/search?[redacted]", status_code: 200 },
    });
  });

  it("does the same for an xhr breadcrumb", () => {
    const scrubbed = kept({
      category: "xhr",
      type: "http",
      data: { method: "GET", url: "/clients/search?q=aileen%40example.test", status_code: 200 },
    });
    expect(scrubbed.data?.["url"]).toBe("/clients/search?[redacted]");
  });

  it("keeps the query out of a navigation breadcrumb's from and to", () => {
    const scrubbed = kept({
      category: "navigation",
      data: { from: "/dashboard?view=search&q=Aileen", to: "/clients?q=Aileen#top" },
    });
    expect(JSON.stringify(scrubbed)).not.toContain("Aileen");
    expect(scrubbed.data).toEqual({ from: "/dashboard?[redacted]", to: "/clients?[redacted]" });
  });

  it("leaves a breadcrumb with no url, and the caller's breadcrumb, as they were", () => {
    const custom: Breadcrumb = { category: "planner", message: "layout opened" };
    expect(scrubSentryBreadcrumb(custom)).toEqual({ category: "planner", message: "layout opened" });
    const original: Breadcrumb = { category: "fetch", data: { url: "/clients/search?q=Aileen" } };
    scrubSentryBreadcrumb(original);
    expect(original.data?.["url"]).toBe("/clients/search?q=Aileen");
  });

  // Final review, PRIVACY-1. The SDK describes a clicked or typed-in element
  // with its aria-label, title, name and alt, and on the staff pages those hold
  // a client's name, phone number and email ("Call Aileen Fraser on 07700 900123").
  describe("clicks and keypresses", () => {
    const LABEL = "Call Aileen Fraser on 07700 900123";
    const TITLE = "aileen.fraser@client.invalid";

    function callButton(): HTMLButtonElement {
      const button = document.createElement("button");
      button.className = "cw-link primary";
      button.id = "call-client";
      button.setAttribute("aria-label", LABEL);
      button.setAttribute("title", TITLE);
      button.setAttribute("name", "Aileen Fraser");
      return button;
    }

    /** What the SDK writes for that button. */
    const sdkMessage = `div.panel[title="${TITLE}"] > button#call-client.cw-link.primary[aria-label="${LABEL}"][title="${TITLE}"][name="Aileen Fraser"]`;

    it("describes a clicked element by its tag and classes, and carries nothing the element says", () => {
      const scrubbed = scrubSentryBreadcrumbFor({ category: "ui.click", message: sdkMessage, level: "info", timestamp: 1_700_000_000 }, callButton());
      expect(scrubbed).toEqual({ category: "ui.click", message: "button.cw-link.primary", level: "info", timestamp: 1_700_000_000 });
      for (const said of ["Aileen", "Fraser", "07700", "900123", "client.invalid"]) expect(JSON.stringify(scrubbed)).not.toContain(said);
    });

    it("does the same for a keypress", () => {
      const input = document.createElement("input");
      input.className = "search";
      input.setAttribute("aria-label", "Notes for Aileen Fraser");
      const scrubbed = scrubSentryBreadcrumbFor({ category: "ui.input", message: 'input.search[aria-label="Notes for Aileen Fraser"]' }, input);
      expect(scrubbed).toEqual({ category: "ui.input", message: "input.search" });
    });

    it("drops one it cannot describe from the element itself, whatever the SDK wrote", () => {
      expect(scrubSentryBreadcrumb({ category: "ui.click", message: sdkMessage })).toBeNull();
      expect(scrubSentryBreadcrumb({ category: "ui.click", message: sdkMessage }, { event: { target: "not an element" } })).toBeNull();
      expect(scrubSentryBreadcrumb({ category: "ui.input", message: sdkMessage }, {})).toBeNull();
      // Reading an event's target can throw (the SDK guards the same read).
      const hostile = { get target(): never { throw new Error("Permission denied to access property"); } };
      expect(scrubSentryBreadcrumb({ category: "ui.click", message: sdkMessage }, { event: hostile })).toBeNull();
    });

    it("reads the element when the SDK hands it over in place of the event, as its handler allows", () => {
      // A link's own `target` attribute must not be taken for an event's target.
      const link = document.createElement("a");
      link.className = "cw-link";
      link.setAttribute("target", "_blank");
      link.setAttribute("title", TITLE);
      expect(scrubSentryBreadcrumb({ category: "ui.click", message: sdkMessage }, { event: link }))
        .toEqual({ category: "ui.click", message: "a.cw-link" });
    });

    it("drops anything the SDK attached to it", () => {
      const scrubbed = scrubSentryBreadcrumbFor({ category: "ui.click", message: sdkMessage, data: { label: LABEL } }, callButton());
      expect(scrubbed.data).toBeUndefined();
    });
  });

  it("drops console breadcrumbs, which can quote a layout's own words", () => {
    expect(scrubSentryBreadcrumb({ category: "console", level: "error", message: "[editor-store] save failed: Smith wedding top table", data: { arguments: ["x"] } })).toBeNull();
  });

  it("keeps a guest layout's id and a shared plan's token out of every url", () => {
    expect(withoutIds("/plan/7f1fb7a2-5210-57b1-9108-11255c059520")).toBe("/plan/:id");
    expect(withoutIds("/plan/tour-config-0001?mode=walk")).toBe("/plan/:id?mode=walk");
    expect(withoutIds("/plan-view/Zq3kP9vR2mW7xY1tB8nC4dF")).toBe("/plan-view/:id");
    expect(withoutIds("https://api.example.test/public/configurations/abc123/objects/batch")).toBe("https://api.example.test/public/configurations/:id/objects/batch");
    expect(withoutIds("/supplier-share/short")).toBe("/supplier-share/:id");
    expect(withoutIds("/dashboard/clients")).toBe("/dashboard/clients");
    expect(withoutIds("/plan")).toBe("/plan");
    // Through the whole scrubber the capability pass then marks those segments as tokens.
    expect(kept({ category: "fetch", data: { url: "https://api.example.test/public/configurations/abc123?revision=4" } }).data?.["url"])
      .toBe("https://api.example.test/public/configurations/:token?[redacted]");
    expect(kept({ category: "navigation", data: { from: "/plan/abc123", to: "/plan-view/Zq3kP9vR2mW7xY1tB8nC4dF" } }).data)
      .toEqual({ from: "/plan/:token", to: "/plan-view/:token" });
    expect(scrubSentryEvent({ request: { url: "https://venviewer.com/plan/abc123?x=1" } }).request).toEqual({ url: "https://venviewer.com/plan/:token" });
  });
});

describe("browser Sentry event scrubber and guests' allergy notes", () => {
  it("scrubs the note from the error message, breadcrumbs and contexts, and keeps the rest", () => {
    const note = "Table 4: severe sesame allergy";
    const metadata = JSON.stringify({ instructions: { dietary: { vegan: 2, otherAllergies: note } } });
    const event: Event = {
      message: `Save failed: ${metadata}`,
      exception: { values: [{ type: "ApiError", value: `Validation failed for ${metadata}` }] },
      breadcrumbs: [{ category: "console", message: `saving ${metadata}`, data: { arguments: [{ otherAllergies: note }] } }],
      contexts: { planner: { dietary: { vegan: 2, otherAllergies: note } } },
    };

    const scrubbed = scrubSentryEvent(event);
    expect(JSON.stringify(scrubbed)).not.toContain("sesame");
    expect(scrubbed.exception?.values?.[0]?.type).toBe("ApiError");
    expect(scrubbed.contexts?.["planner"]).toEqual({ dietary: { vegan: 2, otherAllergies: "[redacted]" } });
  });
});

describe("browser Sentry and capability urls (share tokens, guest layout ids)", () => {
  const TOKEN = "tok_SECRET123";

  it.each([
    ["proposal-share"], ["plan-view"], ["supplier-share"], ["proposal"], ["plan"],
  ])("keeps the page's /%s/ token out of the event's request url", (prefix) => {
    const scrubbed = scrubSentryEvent({ request: { url: `https://venviewer.com/${prefix}/${TOKEN}?from=email` } });
    expect(scrubbed.request?.url).toBe(`https://venviewer.com/${prefix}/:token`);
  });

  it("templates a fetch breadcrumb's url and message", () => {
    const fetch: Breadcrumb = {
      category: "fetch",
      message: `POST https://api.venviewer.com/proposal-share/${TOKEN}/approve?x=1`,
      data: { method: "POST", url: `https://api.venviewer.com/proposal-share/${TOKEN}/approve?x=1`, status_code: 500 },
    };
    const scrubbed = kept(fetch);
    expect(scrubbed.data?.["url"]).toBe("https://api.venviewer.com/proposal-share/:token/approve?[redacted]");
    // The message keeps its query as the SDK wrote it; the token goes.
    expect(scrubbed.message).toBe("POST https://api.venviewer.com/proposal-share/:token/approve?x=1");
    expect(JSON.stringify(scrubbed)).not.toContain(TOKEN);
    expect(scrubbed.data?.["status_code"]).toBe(500);
  });

  it("templates a view-only plan's PDF download", () => {
    const xhr: Breadcrumb = { category: "xhr", data: { url: `https://api.venviewer.com/public/plan-views/${TOKEN}/plan.pdf` } };
    expect(kept(xhr).data?.["url"]).toBe("https://api.venviewer.com/public/plan-views/:token/plan.pdf");
  });

  it("templates both ends of a navigation breadcrumb", () => {
    const navigation: Breadcrumb = { category: "navigation", data: { from: `/proposal-share/${TOKEN}`, to: `/plan/${TOKEN}` } };
    expect(kept(navigation).data).toEqual({ from: "/proposal-share/:token", to: "/plan/:token" });
  });

  it("templates a url in a breadcrumb that carries only a message", () => {
    // Console breadcrumbs are dropped whole; the SDK's own event breadcrumb carries only a message.
    const logged: Breadcrumb = { category: "sentry.event", message: `could not load /supplier-share/${TOKEN}` };
    expect(kept(logged).message).toBe("could not load /supplier-share/:token");
  });

  it("leaves the venue's own pages alone", () => {
    const navigation: Breadcrumb = { category: "navigation", data: { from: "/dashboard/proposals", to: "/dashboard?view=enquiries" } };
    expect(kept(navigation).data).toEqual({ from: "/dashboard/proposals", to: "/dashboard?[redacted]" });
    expect(scrubSentryEvent({ request: { url: "https://venviewer.com/dashboard/proposals" } }).request?.url)
      .toBe("https://venviewer.com/dashboard/proposals");
  });

  it("never sends the raw token, wherever an event quotes it", () => {
    const event: Event = {
      request: { url: `https://venviewer.com/proposal-share/${TOKEN}` },
      message: `Approve failed on /proposal-share/${TOKEN}`,
      exception: { values: [{ type: "ApiError", value: `POST https://api.venviewer.com/proposal-share/${TOKEN}/approve answered 500` }] },
      breadcrumbs: [
        { category: "navigation", data: { from: "/", to: `/proposal-share/${TOKEN}` } },
        { category: "fetch", data: { url: `https://api.venviewer.com/proposal-share/${TOKEN}`, status_code: 200 } },
      ],
      contexts: { page: { path: `/plan-view/${TOKEN}` } },
      tags: { route: `/supplier-share/${TOKEN}` },
    };

    const scrubbed = scrubSentryEvent(event);

    expect(JSON.stringify(scrubbed)).not.toContain(TOKEN);
    expect(scrubbed.exception?.values?.[0]?.value).toBe("POST https://api.venviewer.com/proposal-share/:token/approve answered 500");
    expect(scrubbed.breadcrumbs?.[1]?.data?.["status_code"]).toBe(200);
    // The caller's event is not changed.
    expect(event.request?.url).toBe(`https://venviewer.com/proposal-share/${TOKEN}`);
  });
});

describe("browser Sentry loading", () => {
  const DSN = "https://public@example.ingest.sentry.io/1";

  afterEach(() => {
    vi.doUnmock("../observability/sentry-sdk.js");
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function loadWithSdk() {
    vi.resetModules();
    const scope = { setTag: vi.fn(), setContext: vi.fn() };
    const sdk = {
      init: vi.fn(),
      browserApiErrorsIntegration: vi.fn((options: object) => ({ name: "BrowserApiErrors", options })),
      captureException: vi.fn(),
      withScope: vi.fn((callback: (value: typeof scope) => void) => {
        callback(scope);
      }),
    };
    vi.doMock("../observability/sentry-sdk.js", () => sdk);
    const sentry = await import("../observability/sentry.js");
    return { sentry, sdk, scope };
  }

  it("initializes once through the named SDK entry points with the scrubber", async () => {
    const { sentry, sdk } = await loadWithSdk();

    await sentry.initBrowserSentry({ MODE: "production", VITE_SENTRY_DSN: DSN });
    await sentry.initBrowserSentry({ MODE: "production", VITE_SENTRY_DSN: DSN });

    expect(sdk.init).toHaveBeenCalledTimes(1);
    expect(sdk.init).toHaveBeenCalledWith(expect.objectContaining({
      dsn: DSN,
      environment: "production",
      sendDefaultPii: false,
      beforeSend: sentry.scrubSentryErrorEvent,
      beforeBreadcrumb: sentry.scrubSentryBreadcrumb,
    }));
  });

  it("stops wrapping animation frames and event listeners, sends no sessions or locale, and keeps every other default", async () => {
    const { sentry, sdk } = await loadWithSdk();

    await sentry.initBrowserSentry({ MODE: "production", VITE_SENTRY_DSN: DSN });

    const options = sdk.init.mock.calls[0]?.[0] as { integrations: (defaults: { name: string }[]) => { name: string }[] };
    const defaults = [{ name: "InboundFilters" }, { name: "BrowserApiErrors" }, { name: "Breadcrumbs" }, { name: "BrowserSession" }, { name: "CultureContext" }];
    const chosen = options.integrations(defaults);
    expect(chosen.map((integration) => integration.name)).toEqual(["InboundFilters", "BrowserApiErrors", "Breadcrumbs"]);
    expect(sdk.browserApiErrorsIntegration).toHaveBeenCalledWith({ requestAnimationFrame: false, eventTarget: false });
    expect(chosen[1]).toBe(sdk.browserApiErrorsIntegration.mock.results[0]?.value);
    expect(chosen[0]).toBe(defaults[0]);
    expect(chosen[2]).toBe(defaults[2]);
  });

  // The privacy page says we run no third-party analytics product, and the
  // SDK's browser sessions are page views by another name (13 November 2026);
  // nor does an error carry the visitor's locale and time zone (#355's
  // review, WY3, 18 November 2026). The SDK's own default list, not a copy of
  // it: a renamed integration would fail here rather than quietly come back.
  it("leaves out the session the SDK would send on every page load and every move between pages, and the visitor's locale", async () => {
    const { getDefaultIntegrations } = await import("@sentry/react");
    const real = getDefaultIntegrations({});
    expect(real.map((integration) => integration.name)).toEqual(expect.arrayContaining(["BrowserSession", "CultureContext"]));
    const { sentry, sdk } = await loadWithSdk();

    await sentry.initBrowserSentry({ MODE: "production", VITE_SENTRY_DSN: DSN });

    const options = sdk.init.mock.calls[0]?.[0] as { integrations: (defaults: { name: string }[]) => { name: string }[] };
    const chosen = options.integrations(real);
    expect(chosen.map((integration) => integration.name)).not.toContain("BrowserSession");
    expect(chosen.map((integration) => integration.name)).not.toContain("CultureContext");
    expect(chosen).toHaveLength(real.length - 2);
  });

  it("reports boundary errors with a trimmed component stack", async () => {
    vi.stubEnv("VITE_SENTRY_DSN", DSN);
    const { sentry, sdk, scope } = await loadWithSdk();
    const error = new Error("render failed");

    await sentry.captureBoundaryError(error, { componentStack: "\n    at Planner\n" });

    expect(sdk.init).toHaveBeenCalledTimes(1);
    expect(scope.setTag).toHaveBeenCalledWith("boundary", "AppErrorBoundary");
    expect(scope.setContext).toHaveBeenCalledWith("react", { componentStack: "at Planner" });
    expect(sdk.captureException).toHaveBeenCalledWith(error);
  });
});
