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

/* ------------------------------ settings forms ------------------------------ */

import {
  INTERFACE_FIELDS,
  addEndpointModels,
  emptyMcpServer,
  interfaceValue,
  moveModelSpec,
  patchYaml,
  readBalanceConfig,
  readInterface,
  readMcpServers,
  readModelSpecs,
  readRateLimits,
  readRegistration,
  removeEndpointByName,
  removeEndpointModel,
  removeMcpServer,
  removeModelSpec,
  setBalanceConfig,
  setEndpointFetch,
  setInterfaceValues,
  setModelSpecFlags,
  setRateLimits,
  setRegistration,
  upsertMcpServer,
  upsertModelSpec,
} from "./config-schema";

/** Lines only in `after` (+) and only in `before` (-): what a reviewer would see in the diff. */
function lineDiff(before: string, after: string) {
  const a = before.split("\n");
  const b = after.split("\n");
  const count = (lines: string[]) => lines.reduce((m, l) => m.set(l, (m.get(l) ?? 0) + 1), new Map<string, number>());
  const ca = count(a);
  const cb = count(b);
  const added = b.filter((l) => (cb.get(l) ?? 0) > (ca.get(l) ?? 0));
  const removed = a.filter((l) => (ca.get(l) ?? 0) > (cb.get(l) ?? 0));
  return { added: [...new Set(added)], removed: [...new Set(removed)] };
}

const FULL = `# LibreChat config
version: 1.3.1
cache: true

# who may sign up
registration:
  socialLogins: ['github', 'google'] # order matters
  allowedDomains:
    - example.com # staff

interface:
  customWelcome: "Hello {{user.name}}"
  modelSelect: true # keep
  prompts: false
  agents:
    use: true
    create: false
  futureKey: {nested: 1}

balance:
  enabled: false # flip me
  startBalance: 5000000
  refillMode: reset

rateLimits:
  fileUploads:
    ipMax: 100
    userMax: 50 # per user

mcpServers:
  # local files
  filesystem:
    command: npx
    args: [-y, "@modelcontextprotocol/server-filesystem", /data]
    env:
      TOKEN: "\${FS_TOKEN}" # secret ref
    toolFilter:
      include: [read_file]
  docs:
    type: streamable-http
    url: https://docs.example/mcp
    headers:
      Authorization: "Bearer \${DOCS_KEY}"
    timeout: 30000

modelSpecs:
  prioritize: true
  list:
    # the cheap one
    - name: kimi
      label: Kimi K3
      default: true
      preset:
        endpoint: Gateway
        model: kimi-k3
        temperature: 0.2 # keep
    - name: glm
      label: GLM
      preset:
        endpoint: Gateway
        model: glm-5.3

endpoints:
  custom:
    # the main gateway
    - name: Gateway
      apiKey: "\${GATEWAY_KEY}"
      baseURL: https://gw.example/v1
      models:
        default: [kimi-k3, glm-5.3]
        fetch: false
      tokenConfig:
        kimi-k3:
          prompt: 0.6
          completion: 2.5
          context: 262144
          cacheRead: 0.1
      titleConvo: true # keep me
    - name: Block
      apiKey: user_provided
      baseURL: https://block.example/v1
      models:
        default:
          - alpha # first
          - beta
`;

describe("fixture", () => {
  it("is valid, so the diffs below are about the setters only", () => {
    expect(validateConfig(FULL).issues).toEqual([]);
  });
});

describe("patchYaml", () => {
  it("returns the same string when nothing changes", () => {
    expect(patchYaml(FULL, [{ path: ["cache"], value: true }, { path: ["nope"], value: undefined }])).toBe(FULL);
  });

  it("keeps a 4-space file at 4 spaces", () => {
    const four = "version: 1.3.1\nbalance:\n    enabled: false\n    startBalance: 1\n";
    expect(setBalanceConfig(four, { enabled: true })).toBe("version: 1.3.1\nbalance:\n    enabled: true\n    startBalance: 1\n");
  });

  it("creates sections in an empty file and fills `key:` left blank", () => {
    expect(setBalanceConfig("", { enabled: true })).toBe("balance:\n  enabled: true\n");
    expect(setBalanceConfig("version: 1.3.1\nbalance:\n", { enabled: true })).toBe("version: 1.3.1\nbalance:\n  enabled: true\n");
  });
});

describe("balance form", () => {
  it("changes one line and keeps its comment", () => {
    const out = setBalanceConfig(FULL, { ...readBalanceConfig(FULL), enabled: true });
    expect(lineDiff(FULL, out)).toEqual({ added: ["  enabled: true # flip me"], removed: ["  enabled: false # flip me"] });
  });

  it("does not write defaults for keys the file does not have", () => {
    const out = setBalanceConfig(FULL, {
      enabled: false,
      startBalance: 5000000,
      autoRefillEnabled: false,
      refillIntervalValue: 30,
      refillIntervalUnit: "days",
      refillAmount: 10000,
    });
    expect(out).toBe(FULL);
  });

  it("adds only the keys that differ from the defaults and leaves unknown keys", () => {
    const out = setBalanceConfig(FULL, { autoRefillEnabled: true, refillIntervalValue: 7, refillIntervalUnit: "days", refillAmount: 2_000_000 });
    expect(lineDiff(FULL, out)).toEqual({
      added: ["  autoRefillEnabled: true", "  refillIntervalValue: 7", "  refillAmount: 2000000"],
      removed: [],
    });
    expect(out).toContain("refillMode: reset");
    expect(readBalanceConfig(out)).toMatchObject({ autoRefillEnabled: true, refillIntervalValue: 7, refillAmount: 2_000_000, refillMode: "reset" });
    expect(validateConfig(out).ok).toBe(true);
  });
});

describe("registration form", () => {
  it("reads lists and the default provider order", () => {
    expect(readRegistration(FULL)).toMatchObject({ allowedDomains: ["example.com"], socialLogins: ["github", "google"] });
    expect(readRegistration("version: 1.3.1\n")).toMatchObject({ allowedDomains: [], socialLogins: null });
    expect(readRegistration("version: 1.3.1\n").effectiveSocialLogins).toContain("discord");
  });

  it("keeps flow style and quotes untouched lines", () => {
    const out = setRegistration(FULL, { socialLogins: ["google", "github", "discord"] });
    const diff = lineDiff(FULL, out);
    expect(diff.removed).toEqual(["  socialLogins: ['github', 'google'] # order matters"]);
    expect(diff.added).toHaveLength(1);
    expect(diff.added[0]).toMatch(/^ {2}socialLogins: \[ ?google, github, discord ?\] # order matters$/);
  });

  it("normalizes domains, and removes the key (and an emptied section) instead of writing []", () => {
    const added = setRegistration(FULL, { allowedDomains: ["example.com", " Hack.Club ", "example.com"] });
    expect(readRegistration(added).allowedDomains).toEqual(["example.com", "hack.club"]);
    const cleared = setRegistration(FULL, { allowedDomains: [], socialLogins: null });
    expect(cleared).not.toContain("registration:");
    expect(cleared).toContain("interface:");
    expect(validateConfig(cleared).ok).toBe(true);
  });

  it("returns the input when the lists are unchanged", () => {
    expect(setRegistration(FULL, { allowedDomains: ["example.com"], socialLogins: ["github", "google"] })).toBe(FULL);
  });
});

describe("interface form", () => {
  const field = (path: string) => INTERFACE_FIELDS.find((f) => f.path === path)!;

  it("reads effective values, including the boolean shorthand", () => {
    const section = readInterface(FULL);
    expect(interfaceValue(section, field("modelSelect"))).toBe(true);
    expect(interfaceValue(section, field("playground"))).toBe(false);
    expect(interfaceValue(section, field("prompts.use"))).toBe(false);
    expect(interfaceValue(section, field("prompts.create"))).toBe(true);
    expect(interfaceValue(section, field("agents.create"))).toBe(false);
    expect(interfaceValue(section, field("customWelcome"))).toBe("Hello {{user.name}}");
  });

  it("changes one toggle in place, keeps quoting, comments and unknown keys", () => {
    const out = setInterfaceValues(FULL, { modelSelect: false, customWelcome: "Hi" });
    expect(lineDiff(FULL, out)).toEqual({
      added: ['  customWelcome: "Hi"', "  modelSelect: false # keep"],
      removed: ['  customWelcome: "Hello {{user.name}}"', "  modelSelect: true # keep"],
    });
    expect(out).toContain("futureKey: {nested: 1}");
  });

  it("skips values equal to the default and writes real changes", () => {
    expect(setInterfaceValues(FULL, { playground: false, bookmarks: true, "agents.use": true, "prompts.use": false })).toBe(FULL);
    const out = setInterfaceValues(FULL, { playground: true });
    expect(lineDiff(FULL, out)).toEqual({ added: ["  playground: true"], removed: [] });
  });

  it("expands `prompts: false` to a mapping when a sub-key is edited", () => {
    const out = setInterfaceValues(FULL, { "prompts.create": false });
    expect(readInterface(out).prompts).toEqual({ use: false, create: false });
    expect(lineDiff(FULL, out).removed).toEqual(["  prompts: false"]);
    expect(validateConfig(out).ok).toBe(true);
    // turning the shorthand's own key on keeps the other permissions at their defaults
    expect(readInterface(setInterfaceValues(FULL, { "prompts.use": true })).prompts).toEqual({ use: true });
  });

  it("removes a key, and the section when it empties", () => {
    const out = setInterfaceValues("version: 1.3.1\ninterface:\n  privacyPolicy:\n    externalUrl: https://x.example\n", {
      "privacyPolicy.externalUrl": undefined,
    });
    expect(out).toBe("version: 1.3.1\n");
  });

  it("only offers keys with distinct paths", () => {
    const paths = INTERFACE_FIELDS.map((f) => f.path);
    expect(new Set(paths).size).toBe(paths.length);
  });
});

describe("rate limits form", () => {
  it("edits one number in place and adds new limits next to it", () => {
    const out = setRateLimits(FULL, { "fileUploads.userMax": 20, "fileUploads.userWindowInMinutes": 10, "stt.userMax": 5 });
    expect(lineDiff(FULL, out)).toEqual({
      added: ["    userMax: 20 # per user", "    userWindowInMinutes: 10", "  stt:", "    userMax: 5"],
      removed: ["    userMax: 50 # per user"],
    });
    expect(readRateLimits(out)).toMatchObject({ fileUploads: { ipMax: 100, userMax: 20, userWindowInMinutes: 10 }, stt: { userMax: 5 } });
    expect(validateConfig(out).ok).toBe(true);
  });

  it("removes a limit and prunes the emptied group", () => {
    const out = setRateLimits(FULL, { "fileUploads.ipMax": undefined, "fileUploads.userMax": undefined });
    expect(out).not.toContain("rateLimits");
    expect(setRateLimits(FULL, { "fileUploads.ipMax": 100 })).toBe(FULL);
  });
});

describe("MCP servers form", () => {
  it("reads both transports, inferring the type when the file omits it", () => {
    const [fs, docs] = readMcpServers(FULL);
    expect(fs).toMatchObject({ name: "filesystem", type: "stdio", command: "npx", env: { TOKEN: "${FS_TOKEN}" } });
    expect(fs.args).toEqual(["-y", "@modelcontextprotocol/server-filesystem", "/data"]);
    expect(docs).toMatchObject({ name: "docs", type: "streamable-http", url: "https://docs.example/mcp", timeout: 30000 });
    expect(docs.headers).toEqual({ Authorization: "Bearer ${DOCS_KEY}" });
  });

  it("writing a server back unchanged is a no-op (no `type` added, unknown keys kept)", () => {
    const [fs, docs] = readMcpServers(FULL);
    expect(upsertMcpServer(FULL, "filesystem", fs)).toBe(FULL);
    expect(upsertMcpServer(FULL, "docs", docs)).toBe(FULL);
  });

  it("edits one field and leaves comments, toolFilter and the other server alone", () => {
    const [fs] = readMcpServers(FULL);
    const out = upsertMcpServer(FULL, "filesystem", { ...fs, env: { ...fs.env, EXTRA: "${OTHER}" }, timeout: 60000 });
    expect(lineDiff(FULL, out)).toEqual({ added: ['      EXTRA: ${OTHER}', "    timeout: 60000"], removed: [] });
    expect(out).toContain('TOKEN: "${FS_TOKEN}" # secret ref');
    expect(out).toContain("include: [read_file]");
    expect(validateConfig(out).ok).toBe(true);
  });

  it("renames in place and keeps the entry's position and comment", () => {
    const [fs] = readMcpServers(FULL);
    const out = upsertMcpServer(FULL, "filesystem", { ...fs, name: "files" });
    expect(lineDiff(FULL, out)).toEqual({ added: ["  files:"], removed: ["  filesystem:"] });
    expect(readMcpServers(out).map((s) => s.name)).toEqual(["files", "docs"]);
    expect(() => upsertMcpServer(FULL, "filesystem", { ...fs, name: "docs" })).toThrow(/already exists/);
  });

  it("adds a server, creating the section when needed", () => {
    const server = { ...emptyMcpServer(), name: "search", url: "https://s.example/mcp", headers: { "X-Key": "${SEARCH_KEY}" } };
    const out = upsertMcpServer("version: 1.3.1\n", null, server);
    expect(out).toBe('version: 1.3.1\nmcpServers:\n  search:\n    type: streamable-http\n    url: https://s.example/mcp\n    headers:\n      X-Key: ${SEARCH_KEY}\n');
    expect(validateConfig(out).ok).toBe(true);
    const stdio = upsertMcpServer(FULL, null, { ...emptyMcpServer(), name: "time", type: "stdio", command: "uvx", args: [] });
    expect(readMcpServers(stdio)[2]).toMatchObject({ name: "time", type: "stdio", command: "uvx", args: [] });
    expect(validateConfig(stdio).ok).toBe(true);
  });

  it("switching transport drops the fields of the old one", () => {
    const [fs] = readMcpServers(FULL);
    const out = upsertMcpServer(FULL, "filesystem", { ...fs, type: "sse", url: "https://fs.example/sse" });
    const server = readMcpServers(out)[0];
    expect(server).toMatchObject({ type: "sse", url: "https://fs.example/sse", command: "", args: [], env: {} });
    expect(out).toContain("include: [read_file]");
    expect(validateConfig(out).ok).toBe(true);
  });

  it("removes a server, and the section with the last one", () => {
    const one = removeMcpServer(FULL, "docs");
    expect(readMcpServers(one).map((s) => s.name)).toEqual(["filesystem"]);
    expect(removeMcpServer(one, "filesystem")).not.toContain("mcpServers");
    expect(() => removeMcpServer(FULL, "nope")).toThrow(/not found/);
    // the comment above the first server belongs to it and goes with it
    const other = removeMcpServer(FULL, "filesystem");
    expect(other).not.toContain("# local files");
    expect(lineDiff(FULL, other).added).toEqual([]);
  });
});

describe("model specs form", () => {
  it("reads flags and entries", () => {
    const specs = readModelSpecs(FULL);
    expect(specs).toMatchObject({ enforce: false, prioritize: true });
    expect(specs.list).toEqual([
      { name: "kimi", label: "Kimi K3", description: "", default: true, group: "", endpoint: "Gateway", model: "kimi-k3" },
      { name: "glm", label: "GLM", description: "", default: false, group: "", endpoint: "Gateway", model: "glm-5.3" },
    ]);
    expect(readModelSpecs("version: 1.3.1\n")).toEqual({ enforce: false, prioritize: true, list: [] });
  });

  it("writing a spec back unchanged is a no-op", () => {
    const { list } = readModelSpecs(FULL);
    expect(upsertModelSpec(FULL, 0, list[0])).toBe(FULL);
    expect(upsertModelSpec(FULL, 1, list[1])).toBe(FULL);
  });

  it("edits one field and keeps the rest of the preset", () => {
    const { list } = readModelSpecs(FULL);
    const out = upsertModelSpec(FULL, 0, { ...list[0], label: "Kimi", description: "Fast and cheap" });
    expect(lineDiff(FULL, out)).toEqual({ added: ["      label: Kimi", "      description: Fast and cheap"], removed: ["      label: Kimi K3"] });
    expect(out).toContain("temperature: 0.2 # keep");
  });

  it("moves the default flag instead of leaving two", () => {
    const { list } = readModelSpecs(FULL);
    const out = upsertModelSpec(FULL, 1, { ...list[1], default: true });
    expect(readModelSpecs(out).list.map((s) => s.default)).toEqual([false, true]);
    expect(validateConfig(out).issues).toEqual([]);
  });

  it("adds, reorders and removes", () => {
    const spec = { name: "big", label: "Big", description: "", default: false, group: "", endpoint: "anthropic", model: "claude" };
    const added = upsertModelSpec(FULL, null, spec);
    expect(readModelSpecs(added).list.map((s) => s.name)).toEqual(["kimi", "glm", "big"]);
    expect(lineDiff(FULL, added).removed).toEqual([]);
    const moved = moveModelSpec(added, 2, 0);
    expect(readModelSpecs(moved).list.map((s) => s.name)).toEqual(["big", "kimi", "glm"]);
    expect(moved).toContain("# the cheap one\n    - name: kimi");
    expect(readModelSpecs(removeModelSpec(moved, 1)).list.map((s) => s.name)).toEqual(["big", "glm"]);
    expect(moveModelSpec(FULL, 0, 0)).toBe(FULL);
    const fresh = upsertModelSpec("version: 1.3.1\n", null, spec);
    expect(fresh).toBe("version: 1.3.1\nmodelSpecs:\n  list:\n    - name: big\n      label: Big\n      preset:\n        endpoint: anthropic\n        model: claude\n");
  });

  it("sets enforce and prioritize without writing defaults", () => {
    expect(setModelSpecFlags(FULL, { enforce: false, prioritize: true })).toBe(FULL);
    expect(lineDiff(FULL, setModelSpecFlags(FULL, { enforce: true }))).toEqual({ added: ["  enforce: true"], removed: [] });
  });
});

describe("models on an endpoint", () => {
  it("appends to a flow list on the same line and skips duplicates", () => {
    const out = addEndpointModels(FULL, "gateway", ["glm-5.3", "moonshotai/kimi-k3", " zai/glm-5.3 "]);
    const diff = lineDiff(FULL, out);
    expect(diff.removed).toEqual(["        default: [kimi-k3, glm-5.3]"]);
    expect(diff.added).toEqual(["        default: [kimi-k3, glm-5.3, moonshotai/kimi-k3, zai/glm-5.3]"]);
    expect(addEndpointModels(FULL, "Gateway", ["kimi-k3"])).toBe(FULL);
  });

  it("appends to a block list and keeps item comments", () => {
    const out = addEndpointModels(FULL, "Block", ["gamma"]);
    expect(lineDiff(FULL, out)).toEqual({ added: ["          - gamma"], removed: [] });
    expect(out).toContain("- alpha # first");
  });

  it("adds pricing per model without touching existing entries", () => {
    const out = addEndpointModels(FULL, "Gateway", ["new/model"], { "new/model": { prompt: 0.57, completion: 2.3, context: 131072 } });
    const diff = lineDiff(FULL, out);
    expect(diff.added).toEqual([
      "        default: [kimi-k3, glm-5.3, new/model]",
      "        new/model:",
      "          prompt: 0.57",
      "          completion: 2.3",
      "          context: 131072",
    ]);
    expect(out).toContain("cacheRead: 0.1");
    expect(readEndpoints(out)[0].tokenConfig["new/model"]).toEqual({ prompt: 0.57, completion: 2.3, context: 131072 });
    expect(validateConfig(out).ok).toBe(true);
  });

  it("removes a model with its pricing, but never the last one", () => {
    const out = removeEndpointModel(FULL, "Gateway", "kimi-k3");
    expect(readEndpoints(out)[0].models).toEqual(["glm-5.3"]);
    expect(out).not.toContain("tokenConfig");
    expect(() => removeEndpointModel(out, "Gateway", "glm-5.3")).toThrow(/at least one model/);
    expect(removeEndpointModel(FULL, "Gateway", "missing")).toBe(FULL);
    expect(() => removeEndpointModel(FULL, "Nope", "x")).toThrow(/No custom endpoint/);
  });

  it("toggles fetch and removes an endpoint by name", () => {
    expect(lineDiff(FULL, setEndpointFetch(FULL, "Gateway", true))).toEqual({ added: ["        fetch: true"], removed: ["        fetch: false"] });
    expect(setEndpointFetch(FULL, "Gateway", false)).toBe(FULL);
    const withoutGateway = removeEndpointByName(FULL, "gateway");
    expect(readEndpoints(withoutGateway).map((e) => e.name)).toEqual(["Block"]);
    expect(withoutGateway).not.toContain("# the main gateway");
    expect(lineDiff(FULL, withoutGateway).added).toEqual([]);
    expect(removeEndpointByName(FULL, "Block")).toContain("# the main gateway");
  });

  it("editing rates through the endpoint form keeps keys the form does not show", () => {
    const [gateway] = readEndpoints(FULL);
    const out = upsertEndpoint(FULL, 0, { ...gateway, tokenConfig: { "kimi-k3": { prompt: 0.7, completion: 2.5, context: 262144 } } });
    expect(lineDiff(FULL, out)).toEqual({ added: ["          prompt: 0.7"], removed: ["          prompt: 0.6"] });
    expect(out).toContain("cacheRead: 0.1");
  });
});

describe("validateConfig for the form sections", () => {
  const withSection = (yaml: string) => `version: 1.3.1\n${yaml}`;

  it("rejects wrong types that LibreChat's schema would refuse", () => {
    expect(errors(withSection("registration:\n  allowedDomains: example.com\n"))).toEqual(["`registration.allowedDomains` must be a list of strings"]);
    expect(errors(withSection("interface:\n  modelSelect: yes please\n"))).toEqual(["`interface.modelSelect` must be true or false"]);
    expect(errors(withSection("interface:\n  agents: nope\n"))).toEqual(["`interface.agents` must be a mapping or true/false"]);
    expect(errors(withSection("interface:\n  agentSelectorLimit: 500\n"))).toEqual(["`interface.agentSelectorLimit` must be between 1 and 100"]);
    expect(errors(withSection("interface:\n  retentionMode: forever\n"))[0]).toContain("`interface.retentionMode` must be one of");
    expect(errors(withSection('rateLimits:\n  stt:\n    userMax: "5"\n'))).toEqual(["`rateLimits.stt.userMax` must be a number"]);
    expect(errors(withSection("rateLimits:\n  twoFactorManagement:\n    requestsPerFiveMinutes: 2\n"))).toEqual([
      "`rateLimits.twoFactorManagement.requestsPerFiveMinutes` must be at least 3",
    ]);
    expect(errors(withSection("balance:\n  refillMode: sometimes\n"))).toEqual(["`balance.refillMode` must be one of: add, reset"]);
  });

  it("checks MCP servers", () => {
    expect(errors(withSection("mcpServers:\n  a:\n    command: npx\n"))).toEqual(['MCP server "a": `args` must be a list (use [] for none)']);
    expect(errors(withSection("mcpServers:\n  a:\n    type: carrier-pigeon\n    url: https://x\n"))[0]).toContain("`type` must be");
    expect(errors(withSection("mcpServers:\n  a:\n    title: nothing else\n"))).toEqual(['MCP server "a": needs a `url`, or a `command` with `args`']);
    expect(errors(withSection("mcpServers:\n  a:\n    type: websocket\n    url: https://x\n"))).toEqual(['MCP server "a": a websocket `url` must start with ws:// or wss://']);
    expect(errors(withSection("mcpServers:\n  a:\n    url: https://x\n    headers:\n      X-Num: 5\n"))).toEqual(['MCP server "a": `headers` must map names to text values (quote numbers)']);
    expect(errors(withSection('mcpServers:\n  a:\n    type: sse\n    url: "${MCP_URL}"\n'))).toEqual([]);
  });

  it("checks model specs", () => {
    expect(errors(withSection("modelSpecs:\n  list:\n    - name: a\n"))).toEqual(['Model spec "a": `label` is required', 'Model spec "a": `preset` must be a mapping with an `endpoint`']);
    const twoDefaults = validateConfig(withSection("modelSpecs:\n  list:\n    - {name: a, label: A, default: true, preset: {endpoint: openAI}}\n    - {name: b, label: B, default: true, preset: {endpoint: openAI}}\n"));
    expect(twoDefaults.ok).toBe(true);
    expect(twoDefaults.issues.map((i) => i.message)).toEqual(["More than one model spec is marked `default`; LibreChat uses the first"]);
  });
});

/* -------------------------------- web search -------------------------------- */

import {
  WEB_SEARCH_KEYLESS,
  WEB_SEARCH_PARTS,
  WEB_SEARCH_PROVIDERS,
  readWebSearch,
  setWebSearch,
  webSearchEnvVars,
} from "./config-schema";

const WEB = `version: 1.3.1
cache: true

# search the web
webSearch:
  searchProvider: serper # paid plan
  scraperProvider: firecrawl
  rerankerType: jina
  safeSearch: 2
  scraperTimeout: 7500
  firecrawlOptions:
    # keep pages small
    formats: [markdown]
    onlyMainContent: true

interface:
  webSearch: true # keep
`;

const WEB_ONLY_FORM_KEYS = `version: 1.3.1
webSearch:
  searchProvider: keenable
  scraperProvider: keenable
  rerankerType: none
  safeSearch: 0
cache: true
`;

const UNSET = { searchProvider: null, scraperProvider: null, rerankerType: null, safeSearch: null };

describe("web search form", () => {
  it("reads an absent section as nothing set", () => {
    expect(readWebSearch(FULL)).toEqual(UNSET);
    expect(readWebSearch("version: 1.3.1\nwebSearch:\n")).toEqual(UNSET);
  });

  it("reads a full section", () => {
    expect(readWebSearch(WEB)).toEqual({ searchProvider: "serper", scraperProvider: "firecrawl", rerankerType: "jina", safeSearch: 2 });
    expect(readWebSearch(WEB_ONLY_FORM_KEYS).safeSearch).toBe(0);
  });

  it("writes the keyless setup into a file with no webSearch section", () => {
    const out = setWebSearch(FULL, WEB_SEARCH_KEYLESS);
    expect(lineDiff(FULL, out)).toEqual({
      added: ["webSearch:", "  searchProvider: keenable", "  scraperProvider: keenable", "  rerankerType: none"],
      removed: [],
    });
    expect(readWebSearch(out)).toEqual({ ...WEB_SEARCH_KEYLESS, safeSearch: null });
    expect(validateConfig(out).issues).toEqual([]);
  });

  it("changes one value and keeps comments and the keys the form does not edit", () => {
    const out = setWebSearch(WEB, { scraperProvider: "keenable" });
    expect(lineDiff(WEB, out)).toEqual({ added: ["  scraperProvider: keenable"], removed: ["  scraperProvider: firecrawl"] });
    expect(lineDiff(WEB, setWebSearch(WEB, { searchProvider: "tavily", safeSearch: 0 }))).toEqual({
      added: ["  searchProvider: tavily # paid plan", "  safeSearch: 0"],
      removed: ["  searchProvider: serper # paid plan", "  safeSearch: 2"],
    });
    expect(validateConfig(out).issues).toEqual([]);
  });

  it("returns the input when nothing changes, and leaves keys it was not given alone", () => {
    expect(setWebSearch(WEB, readWebSearch(WEB))).toBe(WEB);
    expect(setWebSearch(WEB, {})).toBe(WEB);
    expect(setWebSearch(FULL, UNSET)).toBe(FULL);
    expect(readWebSearch(setWebSearch(WEB, { rerankerType: null }))).toEqual({ searchProvider: "serper", scraperProvider: "firecrawl", rerankerType: null, safeSearch: 2 });
  });

  it("unsets everything: only the form's keys go when other keys remain", () => {
    const out = setWebSearch(WEB, UNSET);
    expect(lineDiff(WEB, out)).toEqual({
      added: [],
      removed: ["  searchProvider: serper # paid plan", "  scraperProvider: firecrawl", "  rerankerType: jina", "  safeSearch: 2"],
    });
    expect(out).toContain("# search the web\nwebSearch:\n  scraperTimeout: 7500\n  firecrawlOptions:\n    # keep pages small\n");
    expect(validateConfig(out).issues).toEqual([]);
  });

  it("unsets everything: an emptied section is removed, not left as {}", () => {
    const out = setWebSearch(WEB_ONLY_FORM_KEYS, UNSET);
    expect(out).toBe("version: 1.3.1\ncache: true\n");
    expect(validateConfig(out).issues).toEqual([]);
  });

  it("offers only providers the table describes", () => {
    for (const part of WEB_SEARCH_PARTS) {
      for (const id of part.options) expect(WEB_SEARCH_PROVIDERS[id]?.id).toBe(id);
    }
    expect(Object.values(WEB_SEARCH_KEYLESS).flatMap((id) => WEB_SEARCH_PROVIDERS[id ?? ""].required)).toEqual([]);
  });

  it("lists the variables the chosen providers read, each once", () => {
    expect(webSearchEnvVars(FULL, WEB_SEARCH_KEYLESS)).toEqual([{ name: "KEENABLE_API_KEY", required: false, providers: ["Keenable"] }]);
    expect(webSearchEnvVars(FULL, { searchProvider: "serper", scraperProvider: "serper", rerankerType: "cohere" })).toEqual([
      { name: "SERPER_API_KEY", required: true, providers: ["Serper"] },
      { name: "COHERE_API_KEY", required: true, providers: ["Cohere"] },
    ]);
    expect(webSearchEnvVars(FULL, { searchProvider: "searxng", scraperProvider: "firecrawl", rerankerType: null }).map((v) => `${v.name}:${v.required}`)).toEqual([
      "SEARXNG_INSTANCE_URL:true",
      "SEARXNG_API_KEY:false",
      "FIRECRAWL_API_KEY:true",
      "FIRECRAWL_API_URL:false",
    ]);
    expect(webSearchEnvVars(FULL, {})).toEqual([]);
    // A provider id that does not belong to that part (or that LibreChat does not know) reads nothing.
    expect(webSearchEnvVars(FULL, { searchProvider: "firecrawl", rerankerType: "brave" })).toEqual([]);
  });

  it("follows a credential the file points at another variable, and skips one written as a literal", () => {
    const renamed = 'version: 1.3.1\nwebSearch:\n  serperApiKey: "${MY_SERPER}"\n  jinaApiKey: literal-key\n';
    expect(webSearchEnvVars(renamed, { searchProvider: "serper", rerankerType: "jina" })).toEqual([{ name: "MY_SERPER", required: true, providers: ["Serper"] }]);
  });
});
