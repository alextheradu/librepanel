import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "./errors";
import { fetchCatalog, parseCatalog, ratesOf, resolveEnvRefs, stackEnvLookup, type EnvLookup } from "./models-catalog";

const lookupOf = (vars: Record<string, string>): EnvLookup => (name) => vars[name];

const GATEWAY_BODY = {
  object: "list",
  data: [
    {
      id: "moonshotai/kimi-k2",
      name: "Kimi K2 Instruct",
      owned_by: "moonshotai",
      type: "language",
      context_window: 131072,
      pricing: { input: "0.00000057", output: "0.0000023" },
    },
    { id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5", type: "language", context_window: 1000000, pricing: { input: "0.000003", output: "0.000015" } },
    { id: "openai/text-embedding-3-small", type: "embedding", pricing: { input: "0.00000002" } },
    { id: "moonshotai/kimi-k2", name: "duplicate" },
    { nope: true },
  ],
};

const okFetch = (body: unknown, seen: { url?: string; auth?: string | null } = {}) =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.url = String(input);
    seen.auth = new Headers(init?.headers).get("authorization");
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;

const endpoint = { name: "Gateway", baseURL: "https://ai-gateway.vercel.sh/v1", apiKey: "${AI_GATEWAY_API_KEY}" };

async function failure(promise: Promise<unknown>): Promise<HttpError> {
  try {
    await promise;
  } catch (e) {
    if (e instanceof HttpError) return e;
    throw e;
  }
  throw new Error("expected the call to fail");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("resolveEnvRefs", () => {
  it("replaces every reference and reports the ones it cannot resolve", async () => {
    const lookup = lookupOf({ HOST: "gw.example", KEY: "sk-1" });
    expect(await resolveEnvRefs("https://${HOST}/v1", lookup)).toEqual({ value: "https://gw.example/v1", missing: [] });
    expect(await resolveEnvRefs("Bearer ${KEY} ${NOPE} ${NOPE}", lookup)).toEqual({ value: "Bearer sk-1 ${NOPE} ${NOPE}", missing: ["NOPE"] });
    expect(await resolveEnvRefs("literal", lookup)).toEqual({ value: "literal", missing: [] });
  });

  it("treats an empty value as missing", async () => {
    expect((await resolveEnvRefs("${EMPTY}", lookupOf({ EMPTY: "" }))).missing).toEqual(["EMPTY"]);
  });
});

describe("stackEnvLookup", () => {
  it("reads the panel's own environment without asking Dokploy", async () => {
    vi.stubEnv("LP_TEST_KEY", "from-panel");
    vi.stubEnv("DOKPLOY_URL", "");
    expect(await stackEnvLookup()("LP_TEST_KEY")).toBe("from-panel");
    expect(await stackEnvLookup()("LP_TEST_NOT_SET")).toBeUndefined();
  });

  it("falls back to the stack environment from Dokploy, fetched once", async () => {
    vi.stubEnv("DOKPLOY_URL", "http://dokploy.test");
    vi.stubEnv("DOKPLOY_API_KEY", "k");
    vi.stubEnv("DOKPLOY_COMPOSE_ID", "c1");
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(JSON.stringify({ composeId: "c1", env: "A=1\nOPENROUTER_KEY='sk-or-stack'\n" }), { status: 200 });
    });
    try {
      const lookup = stackEnvLookup();
      expect(await lookup("OPENROUTER_KEY")).toBe("sk-or-stack");
      expect(await lookup("A")).toBe("1");
      expect(await lookup("MISSING")).toBeUndefined();
      expect(calls).toHaveLength(1);
      expect(calls[0]).toContain("/api/compose.one");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("answers undefined instead of failing when Dokploy is unreachable", async () => {
    vi.stubEnv("DOKPLOY_URL", "http://dokploy.test");
    vi.stubEnv("DOKPLOY_API_KEY", "k");
    vi.stubEnv("DOKPLOY_COMPOSE_ID", "c1");
    vi.stubGlobal("fetch", async () => {
      throw new Error("connect ECONNREFUSED");
    });
    try {
      expect(await stackEnvLookup()("ANY")).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("parseCatalog", () => {
  it("converts AI Gateway per-token prices to USD per 1M tokens", () => {
    const { models, pricing } = parseCatalog(GATEWAY_BODY, "ai-gateway.vercel.sh");
    expect(pricing).toBe(true);
    expect(models.map((m) => m.id)).toEqual(["anthropic/claude-sonnet-4.5", "moonshotai/kimi-k2", "openai/text-embedding-3-small"]);
    const kimi = models[1];
    expect(kimi).toMatchObject({ name: "Kimi K2 Instruct", type: "language", context: 131072, promptPerMillion: 0.57, completionPerMillion: 2.3 });
    expect(ratesOf(kimi)).toEqual({ prompt: 0.57, completion: 2.3, context: 131072 });
    expect(ratesOf(models[0])).toEqual({ prompt: 3, completion: 15, context: 1000000 });
    // no completion price and no context window: nothing to fill tokenConfig with
    expect(ratesOf(models[2])).toBeNull();
  });

  it("reads OpenRouter's field names", () => {
    const { models } = parseCatalog({ data: [{ id: "x/y", context_length: 8000, pricing: { prompt: "0.000001", completion: "0.000002" } }] }, "openrouter.ai");
    expect(ratesOf(models[0])).toEqual({ prompt: 1, completion: 2, context: 8000 });
  });

  it("shows no prices for a provider whose unit is not known", () => {
    const { models, pricing } = parseCatalog(GATEWAY_BODY, "llm.internal.example");
    expect(pricing).toBe(false);
    expect(models.every((m) => m.promptPerMillion === null && m.completionPerMillion === null)).toBe(true);
    expect(models[1].context).toBe(131072);
  });

  it("accepts a bare array and rejects anything else", () => {
    expect(parseCatalog([{ id: "a" }], "h").models).toHaveLength(1);
    expect(() => parseCatalog({ models: [] }, "h")).toThrow(/not an OpenAI-style model list/);
  });
});

describe("fetchCatalog", () => {
  it("calls <baseURL>/models with the resolved key and returns no secret", async () => {
    const seen: { url?: string; auth?: string | null } = {};
    const catalog = await fetchCatalog(
      { ...endpoint, baseURL: "https://ai-gateway.vercel.sh/v1/" },
      { lookup: lookupOf({ AI_GATEWAY_API_KEY: "vck_secret_value" }), fetch: okFetch(GATEWAY_BODY, seen) },
    );
    expect(seen.url).toBe("https://ai-gateway.vercel.sh/v1/models");
    expect(seen.auth).toBe("Bearer vck_secret_value");
    expect(catalog).toMatchObject({ endpoint: "Gateway", host: "ai-gateway.vercel.sh", pricing: true });
    expect(catalog.models).toHaveLength(3);
    expect(JSON.stringify(catalog)).not.toContain("vck_secret_value");
  });

  it("resolves a base URL reference too", async () => {
    const seen: { url?: string } = {};
    await fetchCatalog({ name: "X", baseURL: "${X_URL}", apiKey: "${X_KEY}" }, { lookup: lookupOf({ X_URL: "http://10.0.0.5:8080/v1", X_KEY: "k" }), fetch: okFetch({ data: [] }, seen) });
    expect(seen.url).toBe("http://10.0.0.5:8080/v1/models");
  });

  it("names the variable it cannot resolve and makes no request", async () => {
    const fetchSpy = vi.fn();
    const err = await failure(fetchCatalog(endpoint, { lookup: lookupOf({}), fetch: fetchSpy as unknown as typeof fetch }));
    expect(err.status).toBe(400);
    expect(err.message).toContain("${AI_GATEWAY_API_KEY}");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses user-provided keys, non-http URLs and URLs with credentials", async () => {
    const deps = { lookup: lookupOf({ K: "k" }), fetch: okFetch({ data: [] }) };
    expect((await failure(fetchCatalog({ name: "U", baseURL: "https://x/v1", apiKey: "user_provided" }, deps))).message).toMatch(/own key/);
    expect((await failure(fetchCatalog({ name: "F", baseURL: "file:///etc", apiKey: "${K}" }, deps))).message).toMatch(/http:\/\/ or https:\/\//);
    expect((await failure(fetchCatalog({ name: "C", baseURL: "https://u:p@x/v1", apiKey: "${K}" }, deps))).message).toMatch(/credentials/);
    expect((await failure(fetchCatalog({ name: "B", baseURL: "not a url", apiKey: "${K}" }, deps))).status).toBe(400);
  });

  it("reports a provider error without echoing the key or the provider's body", async () => {
    const reject = (async () => new Response('{"error":"bad key vck_secret_value"}', { status: 401 })) as typeof fetch;
    const err = await failure(fetchCatalog(endpoint, { lookup: lookupOf({ AI_GATEWAY_API_KEY: "vck_secret_value" }), fetch: reject }));
    expect(err.status).toBe(502);
    expect(err.message).toBe("ai-gateway.vercel.sh answered 401 for its model list (the API key was rejected)");
  });

  it("scrubs the key from network errors and reports timeouts plainly", async () => {
    const lookup = lookupOf({ AI_GATEWAY_API_KEY: "vck_secret_value" });
    const boom = (async () => {
      throw new Error("bad header vck_secret_value");
    }) as typeof fetch;
    expect((await failure(fetchCatalog(endpoint, { lookup, fetch: boom }))).message).toBe("Cannot reach ai-gateway.vercel.sh: bad header [key]");
    const slow = (async () => {
      throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    }) as typeof fetch;
    expect((await failure(fetchCatalog(endpoint, { lookup, fetch: slow }))).message).toBe("Cannot reach ai-gateway.vercel.sh: no answer within 10 seconds");
  });

  it("rejects non-JSON and oversized answers", async () => {
    const lookup = lookupOf({ AI_GATEWAY_API_KEY: "k" });
    const html = (async () => new Response("<html>login</html>", { status: 200 })) as typeof fetch;
    expect((await failure(fetchCatalog(endpoint, { lookup, fetch: html }))).message).toBe("ai-gateway.vercel.sh did not answer with JSON");
    const huge = (async () => new Response("x".repeat(9 * 1024 * 1024), { status: 200 })) as typeof fetch;
    expect((await failure(fetchCatalog(endpoint, { lookup, fetch: huge }))).message).toMatch(/larger than 8 MB/);
  });
});
