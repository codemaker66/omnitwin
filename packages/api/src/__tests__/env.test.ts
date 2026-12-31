import { describe, it, expect, vi } from "vitest";
import { environmentWarnings, validateEnv, EnvSchema } from "../env.js";
import { monthlyAllowanceMicroUsd } from "../services/ai-usage.js";

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";

const { buildServer } = await import("../index.js");

// ---------------------------------------------------------------------------
// env.ts — Zod environment validation tests
// ---------------------------------------------------------------------------

function withoutVitest<T>(fn: () => T): T {
  const original = process.env["VITEST"];
  delete process.env["VITEST"];
  try {
    return fn();
  } finally {
    if (original !== undefined) {
      process.env["VITEST"] = original;
    }
  }
}

describe("validateEnv", () => {
  it("accepts valid environment", () => {
    const env = validateEnv({
      DATABASE_URL: "postgresql://user:pass@host/db",
      PORT: "3001",
    });
    expect(env.DATABASE_URL).toBe("postgresql://user:pass@host/db");
    expect(env.PORT).toBe(3001);
  });

  it("uses default PORT when not provided", () => {
    const env = validateEnv({
      DATABASE_URL: "postgresql://user:pass@host/db",
    });
    expect(env.PORT).toBe(3001);
  });

  it("throws when DATABASE_URL is missing", () => {
    expect(() => validateEnv({})).toThrow("DATABASE_URL");
  });

  it("throws when DATABASE_URL is empty string", () => {
    expect(() => validateEnv({
      DATABASE_URL: "",
    })).toThrow("DATABASE_URL");
  });

  it("coerces PORT from string to number", () => {
    const env = validateEnv({
      DATABASE_URL: "postgresql://user:pass@host/db",
      PORT: "8080",
    });
    expect(env.PORT).toBe(8080);
  });

  it("accepts an optional Clerk secret key", () => {
    const env = validateEnv({
      DATABASE_URL: "postgresql://user:pass@host/db",
      CLERK_SECRET_KEY: "sk_test_xyz",
    });
    expect(env.CLERK_SECRET_KEY).toBe("sk_test_xyz");
  });

  it("works without Clerk keys (keyless mode)", () => {
    const env = validateEnv({
      DATABASE_URL: "postgresql://user:pass@host/db",
    });
    expect(env.CLERK_SECRET_KEY).toBeUndefined();
  });

  it("treats the Met Office key as optional and refuses a blank one (T-647)", () => {
    const base = { DATABASE_URL: "postgresql://user:pass@host/db" };
    expect(validateEnv(base).MET_OFFICE_BPF_API_KEY).toBeUndefined();
    expect(validateEnv({ ...base, MET_OFFICE_BPF_API_KEY: " test-key " }).MET_OFFICE_BPF_API_KEY).toBe("test-key");
    expect(() => validateEnv({ ...base, MET_OFFICE_BPF_API_KEY: "   " })).toThrow("MET_OFFICE_BPF_API_KEY");
  });
});

describe("EnvSchema", () => {
  it("is a valid Zod schema", () => {
    expect(typeof EnvSchema.safeParse).toBe("function");
  });
});

// ---------------------------------------------------------------------------
// Production hard-fail — punch list #5
//
// In NODE_ENV=production, Clerk credentials become required. The previous
// behavior was a runtime warning at the webhook handler that silently
// fell through to accepting unsigned events. These tests pin the new
// startup-fail-fast contract.
// ---------------------------------------------------------------------------

describe("production environment validation", () => {
  const validProdBase = {
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://user:pass@host/db",
    CLERK_SECRET_KEY: "sk_live_xyz",
    CLERK_WEBHOOK_SECRET: "whsec_abc",
    FRONTEND_URL: "https://app.omnitwin.com",
    PUBLIC_API_ORIGIN: "https://api.omnitwin.com",
    RUNTIME_PROFILE_R2_ACCOUNT_ID: "runtime-account",
    RUNTIME_PROFILE_R2_ACCESS_KEY_ID: "runtime-access-key",
    RUNTIME_PROFILE_R2_SECRET_ACCESS_KEY: "runtime-secret-key",
    RUNTIME_PROFILE_R2_PRIVATE_BUCKET: "runtime-profiles-private",
    PRIVATE_UPLOADS_R2_ACCOUNT_ID: "private-uploads-account",
    PRIVATE_UPLOADS_R2_ACCESS_KEY_ID: "private-uploads-access-key",
    PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY: "private-uploads-secret-key",
    PRIVATE_UPLOADS_R2_BUCKET: "private-uploads",
  };

  it("accepts a fully-configured production environment", () => {
    expect(() => {
      withoutVitest(() => validateEnv(validProdBase));
    }).not.toThrow();
    const env = withoutVitest(() => validateEnv(validProdBase));
    expect(env.NODE_ENV).toBe("production");
  });

  it("REJECTS production without CLERK_WEBHOOK_SECRET", () => {
    const { CLERK_WEBHOOK_SECRET: _, ...withoutWebhook } = validProdBase;
    expect(() => validateEnv(withoutWebhook)).toThrow("CLERK_WEBHOOK_SECRET");
  });

  it("REJECTS production with empty CLERK_WEBHOOK_SECRET", () => {
    expect(() => validateEnv({
      ...validProdBase,
      CLERK_WEBHOOK_SECRET: "",
    })).toThrow("CLERK_WEBHOOK_SECRET");
  });

  it("REJECTS production without CLERK_SECRET_KEY", () => {
    const { CLERK_SECRET_KEY: _, ...withoutSecret } = validProdBase;
    expect(() => validateEnv(withoutSecret)).toThrow("CLERK_SECRET_KEY");
  });

  it("REJECTS production with empty CLERK_SECRET_KEY", () => {
    expect(() => validateEnv({
      ...validProdBase,
      CLERK_SECRET_KEY: "",
    })).toThrow("CLERK_SECRET_KEY");
  });

  it("REJECTS production without FRONTEND_URL", () => {
    const { FRONTEND_URL: _, ...withoutFrontend } = validProdBase;
    expect(() => validateEnv(withoutFrontend)).toThrow("FRONTEND_URL");
  });

  it("REJECTS production without a trusted PUBLIC_API_ORIGIN", () => {
    const { PUBLIC_API_ORIGIN: _, ...withoutPublicApiOrigin } = validProdBase;
    expect(() => withoutVitest(() => validateEnv(withoutPublicApiOrigin)))
      .toThrow("PUBLIC_API_ORIGIN");
  });

  it("REJECTS a public API origin with credentials, path, query, fragment, or HTTP", () => {
    for (const origin of [
      "http://api.omnitwin.com",
      "https://user:pass@api.omnitwin.com",
      "https://api.omnitwin.com/path",
      "https://api.omnitwin.com?tenant=wrong",
      "https://api.omnitwin.com#fragment",
    ]) {
      expect(() => withoutVitest(() => validateEnv({
        ...validProdBase,
        PUBLIC_API_ORIGIN: origin,
      }))).toThrow("clean HTTPS origin");
    }
  });

  it("REJECTS production without the private runtime-profile R2 connection", () => {
    const {
      RUNTIME_PROFILE_R2_ACCOUNT_ID: _account,
      RUNTIME_PROFILE_R2_ACCESS_KEY_ID: _accessKey,
      RUNTIME_PROFILE_R2_SECRET_ACCESS_KEY: _secretKey,
      RUNTIME_PROFILE_R2_PRIVATE_BUCKET: _bucket,
      ...withoutRuntimeProfileR2
    } = validProdBase;

    expect(() => withoutVitest(() => validateEnv(withoutRuntimeProfileR2)))
      .toThrow("RUNTIME_PROFILE_R2_ACCOUNT_ID is required in production");
  });

  it("REJECTS partial runtime-profile R2 configuration", () => {
    expect(() => validateEnv({
      NODE_ENV: "development",
      DATABASE_URL: "postgresql://user:pass@host/db",
      RUNTIME_PROFILE_R2_ACCOUNT_ID: "runtime-account",
      RUNTIME_PROFILE_R2_PRIVATE_BUCKET: "runtime-profiles-private",
    })).toThrow("Runtime-profile R2 configuration is incomplete");
  });

  it("accepts a complete private runtime-profile R2 connection without a public URL", () => {
    const env = withoutVitest(() => validateEnv(validProdBase));
    expect(env.RUNTIME_PROFILE_R2_PRIVATE_BUCKET).toBe("runtime-profiles-private");
    expect(Object.keys(env)).not.toContain("RUNTIME_PROFILE_R2_PUBLIC_URL");
  });

  it("REJECTS a runtime-profile bucket shared with upload or Foundry storage", () => {
    for (const collision of [
      {
        R2_ACCOUNT_ID: "upload-account",
        R2_ACCESS_KEY_ID: "upload-key",
        R2_SECRET_ACCESS_KEY: "upload-secret",
        R2_BUCKET_NAME: "runtime-profiles-private",
        R2_PUBLIC_URL: "https://uploads.example.com",
      },
      {
        FOUNDRY_R2_ACCOUNT_ID: "foundry-account",
        FOUNDRY_R2_ACCESS_KEY_ID: "foundry-key",
        FOUNDRY_R2_SECRET_ACCESS_KEY: "foundry-secret",
        FOUNDRY_R2_CANDIDATE_BUCKET: "runtime-profiles-private",
        FOUNDRY_R2_RELEASE_BUCKET: "foundry-public-releases",
        FOUNDRY_R2_PUBLIC_URL: "https://releases.example.com",
      },
      {
        FOUNDRY_R2_ACCOUNT_ID: "foundry-account",
        FOUNDRY_R2_ACCESS_KEY_ID: "foundry-key",
        FOUNDRY_R2_SECRET_ACCESS_KEY: "foundry-secret",
        FOUNDRY_R2_CANDIDATE_BUCKET: "foundry-private-candidates",
        FOUNDRY_R2_RELEASE_BUCKET: "runtime-profiles-private",
        FOUNDRY_R2_PUBLIC_URL: "https://releases.example.com",
      },
    ]) {
      expect(() => withoutVitest(() => validateEnv({
        ...validProdBase,
        ...collision,
      }))).toThrow("dedicated private bucket distinct from the legacy upload and Foundry buckets");
    }
  });

  it("REJECTS production without any one of the private-upload R2 settings, naming it", () => {
    for (const field of [
      "PRIVATE_UPLOADS_R2_ACCOUNT_ID",
      "PRIVATE_UPLOADS_R2_ACCESS_KEY_ID",
      "PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY",
      "PRIVATE_UPLOADS_R2_BUCKET",
    ] as const) {
      const withoutOne = Object.fromEntries(Object.entries(validProdBase).filter(([name]) => name !== field));

      expect(() => withoutVitest(() => validateEnv(withoutOne)), field)
        .toThrow(`${field} is required in production (private uploads must never share the publicly served bucket)`);
    }
  });

  it("REJECTS partial private-upload R2 configuration", () => {
    expect(() => validateEnv({
      NODE_ENV: "development",
      DATABASE_URL: "postgresql://user:pass@host/db",
      PRIVATE_UPLOADS_R2_ACCOUNT_ID: "private-uploads-account",
      PRIVATE_UPLOADS_R2_BUCKET: "private-uploads",
    })).toThrow("Private-upload R2 configuration is incomplete");
  });

  it("REJECTS a private-upload bucket shared with any other bucket", () => {
    const publicUploads = {
      R2_ACCOUNT_ID: "upload-account",
      R2_ACCESS_KEY_ID: "upload-key",
      R2_SECRET_ACCESS_KEY: "upload-secret",
      R2_BUCKET_NAME: "public-uploads",
      R2_PUBLIC_URL: "https://pub-uploads.r2.dev",
    };
    const foundry = {
      FOUNDRY_R2_ACCOUNT_ID: "foundry-account",
      FOUNDRY_R2_ACCESS_KEY_ID: "foundry-key",
      FOUNDRY_R2_SECRET_ACCESS_KEY: "foundry-secret",
      FOUNDRY_R2_CANDIDATE_BUCKET: "foundry-private-candidates",
      FOUNDRY_R2_RELEASE_BUCKET: "foundry-public-releases",
      FOUNDRY_R2_PUBLIC_URL: "https://releases.example.com",
    };
    for (const collision of [
      { ...publicUploads, PRIVATE_UPLOADS_R2_BUCKET: "public-uploads" },
      { PRIVATE_UPLOADS_R2_BUCKET: "runtime-profiles-private" },
      { ...foundry, PRIVATE_UPLOADS_R2_BUCKET: "foundry-private-candidates" },
      { ...foundry, PRIVATE_UPLOADS_R2_BUCKET: "foundry-public-releases" },
    ]) {
      expect(() => withoutVitest(() => validateEnv({
        ...validProdBase,
        ...collision,
      }))).toThrow("Private uploads require a dedicated private bucket");
    }
  });

  it("REJECTS a private-upload connection that reuses another bucket's token", () => {
    for (const reuse of [
      {
        R2_ACCOUNT_ID: "upload-account",
        R2_ACCESS_KEY_ID: "shared-key",
        R2_SECRET_ACCESS_KEY: "upload-secret",
        R2_BUCKET_NAME: "public-uploads",
        R2_PUBLIC_URL: "https://pub-uploads.r2.dev",
      },
      { RUNTIME_PROFILE_R2_ACCESS_KEY_ID: "shared-key" },
      {
        FOUNDRY_R2_ACCOUNT_ID: "foundry-account",
        FOUNDRY_R2_ACCESS_KEY_ID: "shared-key",
        FOUNDRY_R2_SECRET_ACCESS_KEY: "foundry-secret",
        FOUNDRY_R2_CANDIDATE_BUCKET: "foundry-private-candidates",
        FOUNDRY_R2_RELEASE_BUCKET: "foundry-public-releases",
        FOUNDRY_R2_PUBLIC_URL: "https://releases.example.com",
      },
    ]) {
      expect(() => withoutVitest(() => validateEnv({
        ...validProdBase,
        ...reuse,
        PRIVATE_UPLOADS_R2_ACCESS_KEY_ID: "shared-key",
      }))).toThrow("Private uploads require their own R2 token");
    }
  });

  it("REJECTS production when VITEST is set", () => {
    const original = process.env["VITEST"];
    process.env["VITEST"] = "1";
    try {
      expect(() => validateEnv(validProdBase)).toThrow("VITEST");
    } finally {
      if (original === undefined) {
        delete process.env["VITEST"];
      } else {
        process.env["VITEST"] = original;
      }
    }
  });

  it("REJECTS incomplete R2 config (some but not all fields)", () => {
    expect(() => validateEnv({
      ...validProdBase,
      R2_ACCOUNT_ID: "acct",
      R2_BUCKET_NAME: "bucket",
      // Missing R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY
    })).toThrow("R2 configuration is incomplete");
  });

  it("accepts R2 fully configured", () => {
    expect(() => {
      withoutVitest(() => validateEnv({
        ...validProdBase,
        R2_ACCOUNT_ID: "acct",
        R2_ACCESS_KEY_ID: "key",
        R2_SECRET_ACCESS_KEY: "secret",
        R2_BUCKET_NAME: "bucket",
        R2_PUBLIC_URL: "https://cdn.example.com",
      }));
    }).not.toThrow();
  });

  // F29: R2_PUBLIC_URL must be included in the cohesion check — previously
  // only 4 fields were checked, so R2_PUBLIC_URL could be missing and the
  // error would only appear at request time rather than startup.
  it("REJECTS R2 config missing R2_PUBLIC_URL (F29)", () => {
    expect(() => validateEnv({
      ...validProdBase,
      R2_ACCOUNT_ID: "acct",
      R2_ACCESS_KEY_ID: "key",
      R2_SECRET_ACCESS_KEY: "secret",
      R2_BUCKET_NAME: "bucket",
      // R2_PUBLIC_URL deliberately omitted
    })).toThrow("R2 configuration is incomplete");
  });

  it("REJECTS R2_PUBLIC_URL alone (partial R2 config)", () => {
    expect(() => validateEnv({
      ...validProdBase,
      R2_PUBLIC_URL: "https://cdn.example.com",
    })).toThrow("R2 configuration is incomplete");
  });

  it("accepts a segregated Reconstruction Foundry bucket configuration", () => {
    const env = withoutVitest(() => validateEnv({
      ...validProdBase,
      R2_ACCOUNT_ID: "acct",
      R2_ACCESS_KEY_ID: "key",
      R2_SECRET_ACCESS_KEY: "secret",
      R2_BUCKET_NAME: "legacy-public-assets",
      R2_PUBLIC_URL: "https://assets.example.com",
      FOUNDRY_R2_ACCOUNT_ID: "acct",
      FOUNDRY_R2_ACCESS_KEY_ID: "foundry-key",
      FOUNDRY_R2_SECRET_ACCESS_KEY: "foundry-secret",
      FOUNDRY_R2_CANDIDATE_BUCKET: "foundry-private-candidates",
      FOUNDRY_R2_RELEASE_BUCKET: "foundry-public-releases",
      FOUNDRY_R2_PUBLIC_URL: "https://releases.example.com",
      FOUNDRY_ED25519_PUBLIC_KEYS_JSON: JSON.stringify({
        "release-key-2026": "MCowBQYDK2VwAyEAVuEDj0tOkhmzbGmKufpMNPvZh0Ak3oHtn8V0ywVmpJU=",
      }),
    }));
    expect(env.FOUNDRY_R2_CANDIDATE_BUCKET).toBe("foundry-private-candidates");
  });

  it("allows Foundry credentials to be isolated from the legacy upload credential", () => {
    expect(() => withoutVitest(() => validateEnv({
      ...validProdBase,
      FOUNDRY_R2_ACCOUNT_ID: "acct",
      FOUNDRY_R2_ACCESS_KEY_ID: "foundry-key",
      FOUNDRY_R2_SECRET_ACCESS_KEY: "foundry-secret",
      FOUNDRY_R2_CANDIDATE_BUCKET: "foundry-private-candidates",
      FOUNDRY_R2_RELEASE_BUCKET: "foundry-public-releases",
      FOUNDRY_R2_PUBLIC_URL: "https://releases.example.com",
    }))).not.toThrow();
  });

  it("REJECTS Foundry config without bucket segregation", () => {
    expect(() => withoutVitest(() => validateEnv({
      ...validProdBase,
      R2_ACCOUNT_ID: "acct",
      R2_ACCESS_KEY_ID: "key",
      R2_SECRET_ACCESS_KEY: "secret",
      R2_BUCKET_NAME: "public-assets",
      R2_PUBLIC_URL: "https://assets.example.com",
      FOUNDRY_R2_ACCOUNT_ID: "acct",
      FOUNDRY_R2_ACCESS_KEY_ID: "foundry-key",
      FOUNDRY_R2_SECRET_ACCESS_KEY: "foundry-secret",
      FOUNDRY_R2_CANDIDATE_BUCKET: "public-assets",
      FOUNDRY_R2_RELEASE_BUCKET: "foundry-public-releases",
      FOUNDRY_R2_PUBLIC_URL: "https://releases.example.com",
    }))).toThrow("dedicated private bucket");

    expect(() => withoutVitest(() => validateEnv({
      ...validProdBase,
      R2_ACCOUNT_ID: "acct",
      R2_ACCESS_KEY_ID: "key",
      R2_SECRET_ACCESS_KEY: "secret",
      R2_BUCKET_NAME: "legacy-public-assets",
      R2_PUBLIC_URL: "https://assets.example.com",
      FOUNDRY_R2_ACCOUNT_ID: "acct",
      FOUNDRY_R2_ACCESS_KEY_ID: "foundry-key",
      FOUNDRY_R2_SECRET_ACCESS_KEY: "foundry-secret",
      FOUNDRY_R2_CANDIDATE_BUCKET: "foundry-private-candidates",
      FOUNDRY_R2_RELEASE_BUCKET: "legacy-public-assets",
      FOUNDRY_R2_PUBLIC_URL: "https://releases.example.com",
    }))).toThrow("dedicated immutable public bucket");
  });

  it("REJECTS partial Foundry config and invalid verification key JSON", () => {
    expect(() => validateEnv({
      DATABASE_URL: "postgresql://user:pass@host/db",
      FOUNDRY_R2_CANDIDATE_BUCKET: "private-candidates",
    })).toThrow("Foundry R2 configuration is incomplete");

    expect(() => validateEnv({
      DATABASE_URL: "postgresql://user:pass@host/db",
      FOUNDRY_ED25519_PUBLIC_KEYS_JSON: "not-json",
    })).toThrow("must contain valid JSON");

    const canonicalSpki = Buffer.from(
      "MCowBQYDK2VwAyEAVuEDj0tOkhmzbGmKufpMNPvZh0Ak3oHtn8V0ywVmpJU=",
      "base64",
    );
    expect(() => validateEnv({
      DATABASE_URL: "postgresql://user:pass@host/db",
      FOUNDRY_ED25519_PUBLIC_KEYS_JSON: JSON.stringify({
        "release-key-2026": Buffer.concat([canonicalSpki, Buffer.from([0])]).toString("base64"),
      }),
    })).toThrow("canonical base64 Ed25519 SPKI DER");
  });

  it("error message names production explicitly (diligence marker)", () => {
    // Naming "production" in the error makes the failure mode obvious
    // to whoever sees the boot crash log.
    const { CLERK_WEBHOOK_SECRET: _, ...withoutWebhook } = validProdBase;
    try {
      validateEnv(withoutWebhook);
      expect.unreachable("validation should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(Error);
      const msg = (err as Error).message;
      expect(msg).toContain("production");
    }
  });
});

describe("non-production environments are permissive", () => {
  it("development boots without Clerk credentials", () => {
    expect(() => validateEnv({
      NODE_ENV: "development",
      DATABASE_URL: "postgresql://user:pass@host/db",
    })).not.toThrow();
  });

  it("test boots without Clerk credentials", () => {
    expect(() => validateEnv({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://user:pass@host/db",
    })).not.toThrow();
  });

  it("refuses test mode, where a caller is whoever they say, beside live keys, a hosted database or on a deployed server", () => {
    const test = { NODE_ENV: "test", DATABASE_URL: "postgresql://user:pass@host/db" };
    expect(() => validateEnv({ ...test, CLERK_SECRET_KEY: "sk_test_x" })).not.toThrow();
    expect(() => validateEnv({ ...test, CLERK_SECRET_KEY: "sk_live_x" })).toThrow(/beside live sign-in keys/u);
    expect(() => validateEnv({ ...test, DATABASE_URL: "postgresql://ep-quiet-hall-123.eu-west-2.aws.neon.tech/db" })).toThrow(/beside the hosted database/u);
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production");
    try {
      expect(() => validateEnv(test)).toThrow(/on a deployed server/u);
      expect(() => validateEnv({ DATABASE_URL: test.DATABASE_URL })).not.toThrow();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("default NODE_ENV is development (no Clerk required)", () => {
    const env = validateEnv({
      DATABASE_URL: "postgresql://user:pass@host/db",
    });
    expect(env.NODE_ENV).toBe("development");
  });
});

describe("AI assistant provider configuration", () => {
  const base = {
    DATABASE_URL: "postgresql://user:pass@host/db",
    AI_ASSISTANT_ENABLED: "true",
    AI_ASSISTANT_VENUE_IDS: "00000000-0000-4000-8000-000000000c01",
    AI_ASSISTANT_FEATURES: "proposal_draft",
  };

  it("accepts the Anthropic provider with a model and key, and no base URL", () => {
    const env = validateEnv({
      ...base, AI_ASSISTANT_PROVIDER: "anthropic", AI_ASSISTANT_MODEL: "claude-opus-5-5", AI_ASSISTANT_API_KEY: "test-key-not-real",
    });
    expect(env.AI_ASSISTANT_PROVIDER).toBe("anthropic");
    expect(env.AI_ASSISTANT_BASE_URL).toBeUndefined();
  });

  it("REJECTS the Anthropic provider without its model or key, naming only what is missing", () => {
    expect(() => validateEnv({ ...base, AI_ASSISTANT_PROVIDER: "anthropic", AI_ASSISTANT_MODEL: "claude-opus-5-5" }))
      .toThrow("missing required provider configuration: AI_ASSISTANT_API_KEY");
    expect(() => validateEnv({ ...base, AI_ASSISTANT_PROVIDER: "anthropic", AI_ASSISTANT_API_KEY: "test-key-not-real" }))
      .toThrow("missing required provider configuration: AI_ASSISTANT_MODEL");
  });

  it("starts with a provider this service cannot call: drafts are off, saying why (services/ai-assistant.ts), and no deploy is stopped", () => {
    expect(() => validateEnv({ ...base, AI_ASSISTANT_PROVIDER: "another", AI_ASSISTANT_MODEL: "m", AI_ASSISTANT_API_KEY: "k" })).not.toThrow();
  });

  it("requires a provider, a model and a key, and says so for all three at once", () => {
    expect(() => validateEnv(base)).toThrow(
      "missing required provider configuration: AI_ASSISTANT_PROVIDER, AI_ASSISTANT_MODEL, AI_ASSISTANT_API_KEY",
    );
  });

  it("asks for nothing while AI is off", () => {
    expect(() => validateEnv({ DATABASE_URL: base.DATABASE_URL, AI_ASSISTANT_PROVIDER: "anthropic" })).not.toThrow();
  });
});

describe("which venues and drafts AI is switched on for (C1)", () => {
  const on = {
    DATABASE_URL: "postgresql://user:pass@host/db",
    AI_ASSISTANT_ENABLED: "true",
    AI_ASSISTANT_PROVIDER: "anthropic",
    AI_ASSISTANT_MODEL: "claude-opus-5-5",
    AI_ASSISTANT_API_KEY: "test-key-not-real",
  };
  const VENUE = "00000000-0000-4000-8000-000000000C01";

  it("starts with AI on but a list unset, failing closed rather than blocking the deploy (services/ai-access.ts)", () => {
    expect(validateEnv({ ...on, AI_ASSISTANT_FEATURES: "proposal_draft" }).AI_ASSISTANT_VENUE_IDS).toBeUndefined();
    expect(validateEnv({ ...on, AI_ASSISTANT_VENUE_IDS: VENUE }).AI_ASSISTANT_FEATURES).toBeUndefined();
    expect(() => validateEnv(on)).not.toThrow();
  });

  it("reads each list as comma-separated values, trimmed, ids in lower case, repeats dropped", () => {
    const env = validateEnv({
      ...on,
      AI_ASSISTANT_VENUE_IDS: ` ${VENUE}, ${VENUE.toLowerCase()} ,00000000-0000-4000-8000-000000000c02`,
      AI_ASSISTANT_FEATURES: "proposal_draft, enquiry_summary,event_brief,",
    });
    expect(env.AI_ASSISTANT_VENUE_IDS).toEqual(["00000000-0000-4000-8000-000000000c01", "00000000-0000-4000-8000-000000000c02"]);
    expect(env.AI_ASSISTANT_FEATURES).toEqual(["proposal_draft", "enquiry_summary", "event_brief"]);
  });

  it("REFUSES a list that is empty, names something that is not a venue id, or a draft that does not exist", () => {
    expect(() => validateEnv({ ...on, AI_ASSISTANT_VENUE_IDS: " , ", AI_ASSISTANT_FEATURES: "proposal_draft" }))
      .toThrow(/AI_ASSISTANT_VENUE_IDS/u);
    expect(() => validateEnv({ ...on, AI_ASSISTANT_VENUE_IDS: "*", AI_ASSISTANT_FEATURES: "proposal_draft" }))
      .toThrow(/AI_ASSISTANT_VENUE_IDS/u);
    expect(() => validateEnv({ ...on, AI_ASSISTANT_VENUE_IDS: "trades-hall", AI_ASSISTANT_FEATURES: "proposal_draft" }))
      .toThrow(/AI_ASSISTANT_VENUE_IDS/u);
    expect(() => validateEnv({ ...on, AI_ASSISTANT_VENUE_IDS: VENUE, AI_ASSISTANT_FEATURES: "proposal_draft,everything" }))
      .toThrow(/AI_ASSISTANT_FEATURES/u);
  });

  it("checks the lists' shape while AI is off, so a mistake shows before switch-on", () => {
    expect(() => validateEnv({ DATABASE_URL: on.DATABASE_URL, AI_ASSISTANT_VENUE_IDS: "trades-hall" })).toThrow(/AI_ASSISTANT_VENUE_IDS/u);
    expect(validateEnv({ DATABASE_URL: on.DATABASE_URL, AI_ASSISTANT_VENUE_IDS: VENUE, AI_ASSISTANT_FEATURES: "event_brief" }))
      .toMatchObject({ AI_ASSISTANT_ENABLED: "false", AI_ASSISTANT_FEATURES: ["event_brief"] });
  });
});

describe("each venue's monthly AI allowance (T-656)", () => {
  const base = { DATABASE_URL: "postgresql://user:pass@host/db" };

  it("is $50 a venue a month when unset", () => {
    const env = validateEnv(base);
    expect(env.AI_VENUE_MONTHLY_BUDGET_USD).toBeUndefined();
    expect(monthlyAllowanceMicroUsd(env.AI_VENUE_MONTHLY_BUDGET_USD)).toBe(50_000_000);
  });

  it("takes dollars, cents included, as micro-dollars", () => {
    const env = validateEnv({ ...base, AI_VENUE_MONTHLY_BUDGET_USD: "12.50" });
    expect(env.AI_VENUE_MONTHLY_BUDGET_USD).toBe(12.5);
    expect(monthlyAllowanceMicroUsd(env.AI_VENUE_MONTHLY_BUDGET_USD)).toBe(12_500_000);
    expect(validateEnv({ ...base, AI_VENUE_MONTHLY_BUDGET_USD: "100000" }).AI_VENUE_MONTHLY_BUDGET_USD).toBe(100_000);
  });

  it.each([
    ["nothing", ""],
    ["zero", "0"],
    ["a negative amount", "-5"],
    ["words", "fifty"],
    ["more than $100,000", "100000.01"],
    ["an infinite amount", "Infinity"],
  ])("REJECTS %s at boot rather than run unbounded", (_, value) => {
    expect(() => validateEnv({ ...base, AI_VENUE_MONTHLY_BUDGET_USD: value })).toThrow(/AI_VENUE_MONTHLY_BUDGET_USD/u);
  });
});

// ---------------------------------------------------------------------------
// Settings that quietly do something else when they are wrong (T-1041): the
// server starts as it always has, and its log names them.
// ---------------------------------------------------------------------------

describe("environmentWarnings", () => {
  const base = { DATABASE_URL: "postgresql://user:pass@host/db" };
  const REPLY_TO = "EMAIL_REPLY_TO is set but is not an email address: the mail provider may refuse every email this server sends.";
  const VENUES = "TWIN_PUBLIC_VENUE_SLUGS is set but names no venue: the public enquiry form is closed for every venue.";
  const SUNSET = "LEGACY_PROPOSAL_SHARE_CODE_SUNSET is not a date: old proposal links retire on the built-in date instead.";
  const PROVIDER = "AI_ASSISTANT_PROVIDER is not exactly \"anthropic\", the only provider this service can call: AI drafts are off for every venue.";
  const AI = { AI_ASSISTANT_ENABLED: "true", AI_ASSISTANT_MODEL: "claude-opus-5-5", AI_ASSISTANT_API_KEY: "test-key-not-real" };

  it("never stops a server that starts today", () => {
    for (const name of ["EMAIL_REPLY_TO", "TWIN_PUBLIC_VENUE_SLUGS", "LEGACY_PROPOSAL_SHARE_CODE_SUNSET", "CLERK_JWT_KEY"] as const) {
      for (const value of ["", "   ", "not what was meant"]) {
        const env = validateEnv({ ...base, [name]: value });
        // Handed on as it was typed: the readers trim it themselves.
        expect(env[name], name).toBe(value);
        expect(() => environmentWarnings(env)).not.toThrow();
      }
    }
  });

  it.each([
    ["a reply address with no @", { EMAIL_REPLY_TO: "the events office" }, [REPLY_TO]],
    ["a named reply address with no @", { EMAIL_REPLY_TO: "Trades Hall <events>" }, [REPLY_TO]],
    ["a named reply address with words after it", { EMAIL_REPLY_TO: "Trades Hall <events@example.test> (office)" }, [REPLY_TO]],
    ["a named reply address left open", { EMAIL_REPLY_TO: "Trades Hall <events@example.test" }, [REPLY_TO]],
    ["a blank list of venues", { TWIN_PUBLIC_VENUE_SLUGS: "" }, [VENUES]],
    ["a list of venues with only commas", { TWIN_PUBLIC_VENUE_SLUGS: " , ," }, [VENUES]],
    ["a date nothing can read", { LEGACY_PROPOSAL_SHARE_CODE_SUNSET: "31/12/2026" }, [SUNSET]],
    ["all three at once", { EMAIL_REPLY_TO: "events", TWIN_PUBLIC_VENUE_SLUGS: " ", LEGACY_PROPOSAL_SHARE_CODE_SUNSET: "soon" }, [REPLY_TO, VENUES, SUNSET]],
    ["nothing set", {}, []],
    ["a blank reply address", { EMAIL_REPLY_TO: "  " }, []],
    ["a reply address", { EMAIL_REPLY_TO: " events@example.test " }, []],
    ["a named reply address", { EMAIL_REPLY_TO: "Trades Hall <events@example.test>" }, []],
    ["one venue", { TWIN_PUBLIC_VENUE_SLUGS: "trades-hall" }, []],
    ["two venues", { TWIN_PUBLIC_VENUE_SLUGS: "trades-hall, other-hall" }, []],
    ["one venue and a stray comma", { TWIN_PUBLIC_VENUE_SLUGS: "trades-hall," }, []],
    ["a blank date", { LEGACY_PROPOSAL_SHARE_CODE_SUNSET: " " }, []],
    ["a date", { LEGACY_PROPOSAL_SHARE_CODE_SUNSET: "2027-01-01T00:00:00.000Z" }, []],
    ["AI on, its provider with a capital", { ...AI, AI_ASSISTANT_PROVIDER: "Anthropic" }, [PROVIDER]],
    ["AI on, its provider with a space after it", { ...AI, AI_ASSISTANT_PROVIDER: "anthropic " }, [PROVIDER]],
    ["AI on, its provider written right", { ...AI, AI_ASSISTANT_PROVIDER: "anthropic" }, []],
    ["AI off, its provider with a capital", { ...AI, AI_ASSISTANT_ENABLED: "false", AI_ASSISTANT_PROVIDER: "Anthropic" }, []],
  ])("names each variable that will not do what it looks like: %s", (_, set, said) => {
    expect(environmentWarnings(validateEnv({ ...base, ...set }))).toEqual(said);
  });

  it("never puts the value in the log", () => {
    const wrong = { EMAIL_REPLY_TO: "private-inbox", TWIN_PUBLIC_VENUE_SLUGS: ",,,", LEGACY_PROPOSAL_SHARE_CODE_SUNSET: "whenever-suits" };
    const said = environmentWarnings(validateEnv({ ...base, ...wrong }));
    expect(said).toHaveLength(3);
    for (const sentence of said) {
      for (const value of Object.values(wrong)) expect(sentence).not.toContain(value);
    }
  });

  it("says it when the server starts", async () => {
    const lines: string[] = [];
    const server = await buildServer(
      validateEnv({ DATABASE_URL: "postgresql://mock:mock@localhost/mock", TWIN_PUBLIC_VENUE_SLUGS: " , " }),
      { logStream: { write: (line) => { lines.push(line); } } },
    );
    await server.close();
    expect(lines.filter((line) => line.includes("TWIN_PUBLIC_VENUE_SLUGS is set but names no venue"))).toHaveLength(1);
  });
});
