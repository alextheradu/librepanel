import { describe, expect, it } from "vitest";
import { formatEnvValue, listEnvEntries, parseEnv, updateEnv } from "./envfile";
import { creditsToUsd, formatUsd, usdToCredits } from "./money";
import { rateLimit } from "./rate-limit";
import { applyEdits, redactSecrets, restoreSecrets } from "./redact";
import { createSessionToken, deriveSecret, verifySessionToken } from "./session";

describe("money", () => {
  it("converts with 1,000,000 credits per dollar", () => {
    expect(creditsToUsd(1_000_000)).toBe(1);
    expect(creditsToUsd(1000)).toBe(0.001);
    expect(usdToCredits(5)).toBe(5_000_000);
    expect(usdToCredits(0.1 + 0.2)).toBe(300_000); // float noise is rounded away
  });

  it("keeps sub-cent amounts visible", () => {
    expect(formatUsd(12.5)).toBe("$12.50");
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(0.0042)).toBe("$0.0042");
    expect(formatUsd(0.000012)).toBe("$0.000012");
  });
});

describe("session token", () => {
  const secret = "s".repeat(48);
  const user = { uid: "507f1f77bcf86cd799439011", email: "a@b.co", name: "A" };

  it("round-trips a valid token", () => {
    const token = createSessionToken(user, secret, 1_000_000);
    expect(verifySessionToken(token, secret, 1_000_000)).toMatchObject({ ...user, iat: 1000 });
  });

  it("rejects tampering, wrong secrets, expiry and junk", () => {
    const token = createSessionToken(user, secret, 0);
    const [body, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...user, uid: "evil", iat: 0, exp: 9e9 })).toString("base64url");
    expect(verifySessionToken(`${forged}.${sig}`, secret, 0)).toBeNull();
    expect(verifySessionToken(`${body}.${sig.slice(0, -2)}xx`, secret, 0)).toBeNull();
    expect(verifySessionToken(token, "t".repeat(48), 0)).toBeNull();
    expect(verifySessionToken(token, secret, 9 * 3600 * 1000)).toBeNull();
    expect(verifySessionToken(token, "short", 0)).toBeNull();
    expect(verifySessionToken(undefined, secret)).toBeNull();
    expect(verifySessionToken("a.b.c", secret)).toBeNull();
    expect(verifySessionToken("nodot", secret)).toBeNull();
  });

  it("derives distinct purpose keys", () => {
    expect(deriveSecret(secret, "a")).not.toBe(deriveSecret(secret, "b"));
    expect(deriveSecret(secret, "a")).toBe(deriveSecret(secret, "a"));
  });
});

describe("env file", () => {
  const text = "# comment\nA=1\nB='two words'\nC=\"q\\\"uote\"\n\nD=x # trailing\n";

  it("parses quoted, unquoted and commented values", () => {
    const env = parseEnv(text);
    expect(env.get("A")).toBe("1");
    expect(env.get("B")).toBe("two words");
    expect(env.get("C")).toBe('q"uote');
    expect(env.get("D")).toBe("x");
    expect(env.has("comment")).toBe(false);
  });

  it("rewrites in place, appends, removes, and leaves the rest alone", () => {
    const next = updateEnv(text, { A: "9", D: null, NEW: "v" });
    expect(next).toBe("# comment\nA=9\nB='two words'\nC=\"q\\\"uote\"\nNEW=v\n");
  });

  it("collapses duplicate keys to one line", () => {
    expect(updateEnv("A=1\nA=2\n", { A: "3" })).toBe("A=3\n");
  });

  it("is a no-op when nothing changes", () => {
    expect(updateEnv("A=1\n", { A: "1" })).toBe("A=1\n");
  });

  it("lists each variable once, with the winning value and a duplicate flag", () => {
    expect(listEnvEntries("# c\nA=1\nB='x y'\nA=2\nexport C=\n")).toEqual([
      { key: "A", value: "2", duplicate: true },
      { key: "B", value: "x y", duplicate: false },
      { key: "C", value: "", duplicate: false },
    ]);
    expect(listEnvEntries("")).toEqual([]);
  });

  it("quotes values compose would otherwise interpolate or split", () => {
    expect(formatEnvValue("/oauth/google/callback")).toBe("/oauth/google/callback");
    expect(formatEnvValue("pa$$word")).toBe("'pa$$word'");
    expect(formatEnvValue("it's $x")).toBe('"it\'s \\$x"');
    const round = parseEnv(`K=${formatEnvValue("it's $x")}\n`);
    expect(round.get("K")).toBe("it's $x");
  });
});

describe("secret redaction", () => {
  const yaml = [
    "version: 1.3.1",
    "endpoints:",
    "  custom:",
    "    - name: One",
    "      apiKey: sk-live-123 # prod",
    "      baseURL: https://one.example/v1",
    "    - name: Two",
    '      apiKey: "${TWO_KEY}"',
    "      headers:",
    "        Authorization: Bearer abc",
    "      maxTokens: 4096",
    "",
  ].join("\n");

  it("hides literal secrets but keeps env references and numbers", () => {
    const { text, secrets } = redactSecrets(yaml);
    expect(text).not.toContain("sk-live-123");
    expect(text).not.toContain("Bearer abc");
    expect(text).toContain("apiKey: __REDACTED_1__ # prod");
    expect(text).toContain('apiKey: "${TWO_KEY}"');
    expect(text).toContain("maxTokens: 4096");
    expect(secrets).toEqual(["sk-live-123", "Bearer abc"]);
    expect(restoreSecrets(text, secrets)).toBe(yaml);
  });

  it("applies edits written against the redacted text to the real text", () => {
    const next = applyEdits(yaml, [
      { oldText: "    - name: One\n      apiKey: __REDACTED_1__ # prod", newText: "    - name: Uno\n      apiKey: __REDACTED_1__ # prod" },
    ]);
    expect(next).toContain("- name: Uno\n      apiKey: sk-live-123 # prod");
  });

  it("refuses ambiguous, missing, or made-up placeholders", () => {
    expect(() => applyEdits(yaml, [{ oldText: "apiKey", newText: "x" }])).toThrow(/more than once/);
    expect(() => applyEdits(yaml, [{ oldText: "nope", newText: "x" }])).toThrow(/not found/);
    expect(() => applyEdits(yaml, [{ oldText: "name: One", newText: "name: __REDACTED_9__" }])).toThrow(/placeholder/);
  });

  it("appends when oldText is empty", () => {
    expect(applyEdits("a: 1\n", [{ oldText: "", newText: "b: 2" }])).toBe("a: 1\nb: 2\n");
  });
});

describe("rate limit", () => {
  it("blocks after the limit and resets after the window", () => {
    const key = `test:${Math.random()}`;
    expect(rateLimit(key, 2, 1000, 0).allowed).toBe(true);
    expect(rateLimit(key, 2, 1000, 1).allowed).toBe(true);
    const blocked = rateLimit(key, 2, 1000, 2);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(1);
    expect(rateLimit(key, 2, 1000, 1001).allowed).toBe(true);
  });
});

describe("redactSecrets beyond plain key: value lines", () => {
  const yaml = [
    "mcpServers:",
    "  search:",
    "    url: https://mcp.example/sse?token=tok_live_12345&region=eu",
    '    headers: { Authorization: "Bearer abcdef123456", X-Plain: "ok" }',
    '    args: ["--api-key", "sk-abcdefghijklmnop1234", "--port", "8080"]',
    "  db:",
    "    url: postgres://svc:hunter2pass@db.internal:5432/app",
    "    apiKey: ${SEARCH_KEY}",
    "",
  ].join("\n");

  it("hides secrets in flow maps, arguments, bearer values and URLs", () => {
    const { text } = redactSecrets(yaml);
    for (const secret of ["tok_live_12345", "abcdef123456", "sk-abcdefghijklmnop1234", "hunter2pass"]) {
      expect(text, secret).not.toContain(secret);
    }
    // Everything that is not a secret stays readable for the model.
    for (const kept of ["region=eu", 'X-Plain: "ok"', '"--port", "8080"', "db.internal:5432/app", "${SEARCH_KEY}", "svc:"]) {
      expect(text, kept).toContain(kept);
    }
  });

  it("round-trips: restoring the placeholders gives back the exact file", () => {
    const { text, secrets } = redactSecrets(yaml);
    expect(restoreSecrets(text, secrets)).toBe(yaml);
  });

  it("lets the model edit around inline secrets without seeing them", () => {
    const { text } = redactSecrets(yaml);
    const line = text.split("\n").find((l) => l.includes("headers:"))!;
    const next = applyEdits(yaml, [{ oldText: line, newText: line.replace('X-Plain: "ok"', 'X-Plain: "changed"') }]);
    expect(next).toContain('Authorization: "Bearer abcdef123456", X-Plain: "changed"');
  });
});
