import { describe, expect, it } from "vitest";
import {
  balanceConfigOf,
  envVarName,
  readEndpoints,
  removeEndpoint,
  upsertEndpoint,
  validateConfig,
} from "./config-schema";

const GOOD = `# LibreChat config
version: 1.3.1
cache: true

balance:
  enabled: true
  startBalance: 5000000

endpoints:
  custom:
    # the main gateway
    - name: Gateway
      apiKey: "\${GATEWAY_KEY}"
      baseURL: https://gw.example/v1
      models:
        default: [kimi-k3, glm-5.3]
        fetch: false
      titleConvo: true # keep me
`;

const errors = (text: string) => validateConfig(text).issues.filter((i) => i.level === "error").map((i) => i.message);

describe("validateConfig", () => {
  it("accepts a well-formed file", () => {
    const result = validateConfig(GOOD);
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it("reports a bad indent with a line number instead of saving it", () => {
    const broken = GOOD.replace("      baseURL:", "     baseURL:");
    const result = validateConfig(broken);
    expect(result.ok).toBe(false);
    expect(result.issues[0].level).toBe("error");
    expect(result.issues[0].line).toBeGreaterThan(0);
  });

  it("rejects tabs, empty files, non-mappings and duplicate keys", () => {
    expect(validateConfig("").ok).toBe(false);
    expect(validateConfig("- a\n- b\n").ok).toBe(false);
    expect(validateConfig("version: 1\n\tcache: true\n").ok).toBe(false);
    expect(validateConfig("version: '1'\nversion: '2'\n").ok).toBe(false);
  });

  it("requires version", () => {
    expect(errors("cache: true\n")).toEqual([expect.stringContaining("`version` is required")]);
  });

  it("checks custom endpoint structure", () => {
    const text = `version: 1.3.1
endpoints:
  custom:
    - name: A
      apiKey: "\${K}"
      baseURL: https://a.example
      models:
        default: []
    - name: a
      baseURL: https://b.example
      apiKey: "\${K}"
      models:
        default: [m]
      tokenConfig:
        m: { prompt: 1, completion: "x", context: 8000 }
    - apiKey: user_provided
      baseURL: https://c.example
      models: nope
`;
    const found = errors(text);
    expect(found).toEqual(
      expect.arrayContaining([
        expect.stringContaining("`models.default` needs at least one model"),
        expect.stringContaining("defined more than once"),
        expect.stringContaining('tokenConfig for "m"'),
        expect.stringContaining("`name` is required"),
        expect.stringContaining("`models` must be a mapping"),
      ]),
    );
  });

  it("warns, without failing, on a literal API key", () => {
    const result = validateConfig(GOOD.replace('"${GATEWAY_KEY}"', "sk-live-abc"));
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([expect.objectContaining({ level: "warning" })]);
  });

  it("type-checks balance", () => {
    expect(errors("version: 1.3.1\nbalance:\n  enabled: yes please\n")).toEqual([
      expect.stringContaining("`balance.enabled` must be true or false"),
    ]);
  });
});

describe("balanceConfigOf", () => {
  it("reads values and fills LibreChat defaults", () => {
    expect(balanceConfigOf(validateConfig(GOOD).parsed)).toMatchObject({
      enabled: true,
      startBalance: 5_000_000,
      autoRefillEnabled: false,
      refillIntervalUnit: "days",
    });
    expect(balanceConfigOf(null)).toMatchObject({ enabled: false, startBalance: 20000 });
  });
});

describe("endpoint form helpers", () => {
  it("reads endpoints", () => {
    expect(readEndpoints(GOOD)).toEqual([
      {
        name: "Gateway",
        apiKey: "${GATEWAY_KEY}",
        baseURL: "https://gw.example/v1",
        models: ["kimi-k3", "glm-5.3"],
        fetch: false,
        tokenConfig: {},
      },
    ]);
    expect(readEndpoints("version: 1.3.1\n")).toEqual([]);
    expect(envVarName("${GATEWAY_KEY}")).toBe("GATEWAY_KEY");
    expect(envVarName("user_provided")).toBeNull();
  });

  it("edits one endpoint while preserving comments and unknown keys", () => {
    const [current] = readEndpoints(GOOD);
    const next = upsertEndpoint(GOOD, 0, {
      ...current,
      baseURL: "https://new.example/v1",
      fetch: true,
      tokenConfig: { "kimi-k3": { prompt: 0.6, completion: 2.5, context: 262144 } },
    });
    expect(next).toContain("# LibreChat config");
    expect(next).toContain("# the main gateway");
    expect(next).toContain("titleConvo: true # keep me");
    expect(next).toContain("startBalance: 5000000");
    expect(validateConfig(next).ok).toBe(true);
    expect(readEndpoints(next)[0]).toMatchObject({
      baseURL: "https://new.example/v1",
      fetch: true,
      tokenConfig: { "kimi-k3": { prompt: 0.6, completion: 2.5, context: 262144 } },
    });
  });

  it("changes only the lines of the fields that changed", () => {
    const [current] = readEndpoints(GOOD);
    expect(upsertEndpoint(GOOD, 0, current)).toBe(GOOD);

    const next = upsertEndpoint(GOOD, 0, { ...current, baseURL: "https://new.example/v1" });
    const before = GOOD.split("\n");
    const after = next.split("\n");
    expect(after).toHaveLength(before.length);
    const changed = after.filter((line, n) => line !== before[n]);
    expect(changed).toEqual(["      baseURL: https://new.example/v1"]);

    // A flow-style list stays a flow-style list when models change.
    expect(upsertEndpoint(GOOD, 0, { ...current, models: ["kimi-k3", "glm-5.3", "new-model"] })).toContain(
      "default: [kimi-k3, glm-5.3, new-model]",
    );
  });

  it("keeps the file's own sequence indentation and bracket padding", () => {
    const flat = "version: 1.3.1\nendpoints:\n  custom:\n  - name: A\n    apiKey: user_provided\n    baseURL: https://a.example\n    models:\n      default: [ m1, m2 ]\n";
    const [a] = readEndpoints(flat);
    const next = upsertEndpoint(flat, 0, { ...a, name: "B" });
    expect(next).toBe(flat.replace("name: A", "name: B"));
  });

  it("appends a new endpoint, creating endpoints.custom when missing", () => {
    const endpoint = {
      name: "Second",
      apiKey: "${SECOND_KEY}",
      baseURL: "https://second.example/v1",
      models: ["m1"],
      fetch: true,
      tokenConfig: {},
    };
    const appended = upsertEndpoint(GOOD, null, endpoint);
    expect(readEndpoints(appended).map((e) => e.name)).toEqual(["Gateway", "Second"]);
    expect(validateConfig(appended).ok).toBe(true);

    const fresh = upsertEndpoint("version: 1.3.1\n", null, endpoint);
    expect(readEndpoints(fresh)).toEqual([endpoint]);
    expect(validateConfig(fresh).ok).toBe(true);
  });

  it("removes an endpoint and drops tokenConfig when emptied", () => {
    const [current] = readEndpoints(GOOD);
    const priced = upsertEndpoint(GOOD, 0, { ...current, tokenConfig: { m: { prompt: 1, completion: 2, context: 3 } } });
    expect(upsertEndpoint(priced, 0, { ...current, tokenConfig: {} })).not.toContain("tokenConfig");
    expect(readEndpoints(removeEndpoint(GOOD, 0))).toEqual([]);
    expect(() => removeEndpoint(GOOD, 4)).toThrow(/not found/);
  });

  it("refuses to edit unparseable YAML", () => {
    expect(() => readEndpoints("a: [1\n")).toThrow();
  });
});
