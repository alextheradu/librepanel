import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  criticalReason,
  describeEnvChanges,
  isReferenced,
  isSecretKey,
  serviceFromContainerName,
  stripAnsi,
  validateCompose,
} from "./stack-shared";

/**
 * Stack control: the pure checks, and the server functions with only the
 * Dokploy HTTP client stubbed.
 */

const state = vi.hoisted(() => ({
  env: "",
  composeFile: "",
  containers: [] as Array<{ containerId: string; name: string; state: string; status: string }>,
  actions: [] as string[],
  inspectFails: false,
}));

vi.mock("./dokploy", () => ({
  getCompose: vi.fn(async () => ({
    composeId: "cmp1",
    name: "librechat",
    appName: "lc-app",
    env: state.env,
    composeFile: state.composeFile,
    sourceType: "raw",
    composeStatus: "done",
  })),
  updateComposeEnv: vi.fn(async (text: string) => {
    state.env = text;
  }),
  updateComposeFile: vi.fn(async (text: string) => {
    state.composeFile = text;
  }),
  listContainers: vi.fn(async () => state.containers),
  inspectContainer: vi.fn(async (id: string) => {
    if (state.inspectFails) throw new Error("inspect denied");
    return { service: id.replace(/-c\d+$/, ""), image: `img/${id}`, startedAt: "2026-12-09T10:00:00.000Z", health: null, restartCount: 0 };
  }),
  containerAction: vi.fn(async (id: string, action: string) => {
    state.actions.push(`${action}:${id}`);
  }),
  composeAction: vi.fn(async (action: string) => {
    state.actions.push(`compose:${action}`);
  }),
  listDeployments: vi.fn(async () => [{ deploymentId: "d1", title: "t", description: null, status: "done", createdAt: null, finishedAt: null, errorMessage: null }]),
  readDeploymentLog: vi.fn(async () => "\u001b[32mbuilt\u001b[0m ok"),
  readContainerLog: vi.fn(async (id: string) => `\u001b[36m${id}\u001b[0m line`),
}));

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "lp-stack-"));
process.env.LIBRECHAT_YAML_PATH = path.join(tmp, "librechat.yaml");

const stack = await import("./stack");

const COMPOSE = `services:
  librechat:
    image: lc
    environment:
      - JWT_SECRET=\${JWT_SECRET}
      - ALLOW_SOCIAL_LOGIN=\${ALLOW_SOCIAL_LOGIN:-false}
  admin-panel:
    build:
      context: https://example.test/repo.git#main
  mongodb:
    image: mongo
`;

beforeEach(() => {
  state.env = "# stack\nJWT_SECRET=super-secret-1\nALLOW_SOCIAL_LOGIN=false\nCREDS_KEY=a\nCREDS_KEY=b\nMONGO_URL=mongodb://u:pw@db/x\nUNUSED=1\n";
  state.composeFile = COMPOSE;
  state.containers = [
    { containerId: "librechat-c1", name: "lc-app-librechat-1", state: "running", status: "Up 2 hours" },
    { containerId: "admin-panel-c1", name: "lc-app-admin-panel-1", state: "running", status: "Up 2 hours" },
    { containerId: "mongodb-c1", name: "lc-app-mongodb-1", state: "exited", status: "Exited (0)" },
  ];
  state.actions = [];
  state.inspectFails = false;
});

afterAll(async () => {
  await fs.rm(tmp, { recursive: true, force: true });
});

describe("secret detection", () => {
  it("treats credential-like names as secret", () => {
    for (const key of ["JWT_SECRET", "OPENROUTER_KEY", "GOOGLE_KEY", "CREDS_IV", "POSTGRES_PASSWORD", "DOKPLOY_API_KEY", "GITHUB_TOKEN", "GOOGLE_CLIENT_SECRET", "DB_PASS"]) {
      expect(isSecretKey(key), key).toBe(true);
    }
  });

  it("leaves ordinary settings readable", () => {
    for (const key of ["ALLOW_REGISTRATION", "DOMAIN_CLIENT", "GOOGLE_CLIENT_ID", "APP_TITLE", "PORT", "EMBEDDINGS_PROVIDER", "KEYBOARD_LAYOUT", "PASSPORT_COUNTRY"]) {
      expect(isSecretKey(key), key).toBe(false);
    }
  });

  it("treats a connection string with a password as secret whatever its name", () => {
    expect(isSecretKey("DATABASE_URL", "postgres://user:hunter2@db:5432/app")).toBe(true);
    expect(isSecretKey("MONGO_URI", "mongodb://mongodb:27017/LibreChat")).toBe(false);
  });

  it("flags the variables that can lock the admin out", () => {
    expect(criticalReason("PANEL_SESSION_SECRET")).toMatch(/sign/i);
    expect(criticalReason("DOKPLOY_API_KEY")).toBeTruthy();
    expect(criticalReason("CREDS_KEY")).toBeTruthy();
    expect(criticalReason("APP_TITLE")).toBeNull();
  });
});

describe("compose helpers", () => {
  it("finds variable references in every compose form", () => {
    expect(isReferenced("a: ${FOO}", "FOO")).toBe(true);
    expect(isReferenced("a: ${FOO:-x}", "FOO")).toBe(true);
    expect(isReferenced("a: $FOO", "FOO")).toBe(true);
    expect(isReferenced("a: ${FOOBAR}", "FOO")).toBe(false);
    expect(isReferenced("a: FOO", "FOO")).toBe(false);
  });

  it("derives the service from a container name", () => {
    expect(serviceFromContainerName("lc-app-rag_api-1", "lc-app")).toBe("rag_api");
    expect(serviceFromContainerName("/lc-app-admin-panel-2", "lc-app")).toBe("admin-panel");
  });

  it("strips terminal color codes from logs", () => {
    expect(stripAnsi("\u001b[32m#1 done\u001b[0m\n\u001b[1;31merror\u001b[0m")).toBe("#1 done\nerror");
  });
});

describe("validateCompose", () => {
  it("accepts the real shape with no issues", () => {
    const v = validateCompose(COMPOSE);
    expect(v.ok).toBe(true);
    expect(v.issues).toEqual([]);
    expect(v.services).toEqual(["librechat", "admin-panel", "mongodb"]);
  });

  it("rejects broken YAML with a line number", () => {
    const v = validateCompose("services:\n  a:\n    image: x\n   bad: [\n");
    expect(v.ok).toBe(false);
    expect(v.issues[0].level).toBe("error");
    expect(v.issues[0].line).toBeGreaterThan(0);
  });

  it("rejects a file without services, and a service without image or build", () => {
    expect(validateCompose("volumes:\n  x:\n").ok).toBe(false);
    expect(validateCompose("services: {}\n").ok).toBe(false);
    const v = validateCompose("services:\n  admin-panel:\n    restart: always\n  mongodb:\n    image: mongo\n  librechat:\n    image: lc\n");
    expect(v.ok).toBe(false);
    expect(v.issues[0].message).toMatch(/admin-panel.*image.*build/);
  });

  it("warns when the panel or the database would disappear", () => {
    const v = validateCompose("services:\n  librechat:\n    image: lc\n");
    expect(v.ok).toBe(true);
    const text = v.issues.map((i) => i.message).join("\n");
    expect(text).toMatch(/admin-panel/);
    expect(text).toMatch(/mongodb/);
  });

  it.each([
    ['"27017:27017"', /every interface/],
    ['"127.0.0.1:27017:27017"', /127\.0\.0\.1/],
    ["27017", /random host port/],
    ["{ target: 27017, published: 27018 }", /port 27018/],
    ['"27000-27100:27000-27100"', /every interface/],
  ])("warns when MongoDB's port is published as %s", (entry, expected) => {
    const v = validateCompose(`${COMPOSE}    ports:\n      - ${entry}\n`);
    expect(v.ok).toBe(true);
    const warning = v.issues.find((i) => /publishes MongoDB/.test(i.message));
    expect(warning?.message).toMatch(expected);
    expect(warning?.line).toBe(13);
  });

  it("does not warn about other published ports", () => {
    const v = validateCompose(`${COMPOSE}    ports:\n      - "3080:3080"\n`);
    expect(v.issues).toEqual([]);
  });
});

describe("describeEnvChanges", () => {
  const current = [
    { key: "A", secret: false, value: "1" },
    { key: "JWT_SECRET", secret: true, value: null },
  ];

  it("shows old and new only for non-secret values", () => {
    const changes = describeEnvChanges(current, { A: "2", JWT_SECRET: "new-secret", NEW_FLAG: "on", NEW_TOKEN: "tok", GONE: null });
    expect(changes).toEqual([
      { kind: "update", key: "A", secret: false, from: "1", to: "2" },
      { kind: "update", key: "JWT_SECRET", secret: true, from: null, to: null },
      { kind: "add", key: "NEW_FLAG", secret: false, value: "on" },
      { kind: "add", key: "NEW_TOKEN", secret: true, value: null },
    ]);
    expect(JSON.stringify(changes)).not.toContain("new-secret");
    expect(JSON.stringify(changes)).not.toContain("tok\"");
  });

  it("skips edits that change nothing", () => {
    expect(describeEnvChanges(current, { A: "1" })).toEqual([]);
  });
});

describe("environment", () => {
  it("lists every variable and withholds secret values", async () => {
    const { vars, hash } = await stack.listEnvVars();
    expect(vars.map((v) => v.key)).toEqual(["JWT_SECRET", "ALLOW_SOCIAL_LOGIN", "CREDS_KEY", "MONGO_URL", "UNUSED"]);
    const byKey = Object.fromEntries(vars.map((v) => [v.key, v]));
    expect(byKey.JWT_SECRET).toMatchObject({ secret: true, value: null, isSet: true, referenced: true });
    expect(byKey.ALLOW_SOCIAL_LOGIN).toMatchObject({ secret: false, value: "false", referenced: true });
    expect(byKey.CREDS_KEY).toMatchObject({ secret: true, value: null, duplicate: true });
    expect(byKey.MONGO_URL).toMatchObject({ secret: true, value: null });
    expect(byKey.UNUSED).toMatchObject({ secret: false, value: "1", referenced: false });
    expect(JSON.stringify(vars)).not.toMatch(/super-secret-1|u:pw/);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("reveals one value on request, the last definition for duplicates", async () => {
    expect(await stack.revealEnvVar("JWT_SECRET")).toBe("super-secret-1");
    expect(await stack.revealEnvVar("CREDS_KEY")).toBe("b");
    await expect(stack.revealEnvVar("NOPE")).rejects.toMatchObject({ status: 404 });
    await expect(stack.revealEnvVar("bad key")).rejects.toMatchObject({ status: 400 });
  });

  it("adds, updates and removes while leaving other lines alone", async () => {
    const { hash } = await stack.listEnvVars();
    const result = await stack.setEnvVars({ ALLOW_SOCIAL_LOGIN: "true", UNUSED: null, NEW_ONE: "a b" }, hash);
    expect(result).toMatchObject({ changed: true, added: ["NEW_ONE"], updated: ["ALLOW_SOCIAL_LOGIN"], removed: ["UNUSED"] });
    expect(state.env).toBe("# stack\nJWT_SECRET=super-secret-1\nALLOW_SOCIAL_LOGIN=true\nCREDS_KEY=a\nCREDS_KEY=b\nMONGO_URL=mongodb://u:pw@db/x\nNEW_ONE='a b'\n");
  });

  it("does not write when nothing changes", async () => {
    const before = state.env;
    const result = await stack.setEnvVars({ ALLOW_SOCIAL_LOGIN: "false", MISSING: null });
    expect(result.changed).toBe(false);
    expect(state.env).toBe(before);
  });

  it("rejects bad names, multi-line values and stale edits", async () => {
    await expect(stack.setEnvVars({ "bad-name": "x" })).rejects.toMatchObject({ status: 400 });
    await expect(stack.setEnvVars({ A: "x\ny" })).rejects.toMatchObject({ status: 400 });
    await expect(stack.setEnvVars({})).rejects.toMatchObject({ status: 400 });
    await expect(stack.setEnvVars({ A: "1" }, "not-the-hash")).rejects.toMatchObject({ status: 409 });
  });
});

describe("services", () => {
  it("lists containers with their service, librechat first", async () => {
    const services = await stack.listServices();
    expect(services.map((s) => `${s.service}:${s.state}`)).toEqual(["librechat:running", "admin-panel:running", "mongodb:exited"]);
    expect(services.find((s) => s.service === "admin-panel")?.self).toBe(true);
    expect(services.filter((s) => s.self)).toHaveLength(1);
  });

  it("still lists containers when inspect is not allowed", async () => {
    state.inspectFails = true;
    const services = await stack.listServices();
    expect(services.map((s) => s.service)).toEqual(["librechat", "admin-panel", "mongodb"]);
    expect(services[0]).toMatchObject({ image: null, startedAt: null });
  });

  it("restarts, stops and starts a service", async () => {
    expect(await stack.serviceAction("librechat", "restart")).toMatchObject({ containers: 1, deferred: false });
    await stack.serviceAction("mongodb", "start");
    await stack.serviceAction("librechat", "stop");
    expect(state.actions).toEqual(["restart:librechat-c1", "start:mongodb-c1", "stop:librechat-c1"]);
  });

  it("refuses to stop the panel's own service and defers its restart", async () => {
    await expect(stack.serviceAction("admin-panel", "stop")).rejects.toMatchObject({ status: 400 });
    expect(state.actions).toEqual([]);

    vi.useFakeTimers();
    try {
      expect(await stack.serviceAction("admin-panel", "restart")).toMatchObject({ deferred: true });
      expect(state.actions).toEqual([]);
      await vi.runAllTimersAsync();
      expect(state.actions).toEqual(["restart:admin-panel-c1"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports an unknown service", async () => {
    await expect(stack.serviceAction("nope", "restart")).rejects.toMatchObject({ status: 404 });
  });

  it("stops the whole stack only after responding", async () => {
    vi.useFakeTimers();
    try {
      expect(await stack.stackAction("stop")).toEqual({ action: "stop", deferred: true });
      expect(state.actions).toEqual([]);
      await vi.runAllTimersAsync();
      expect(state.actions).toEqual(["compose:stop"]);
    } finally {
      vi.useRealTimers();
    }
    expect(await stack.stackAction("start")).toEqual({ action: "start", deferred: false });
  });

  it("returns start times per service", async () => {
    expect(await stack.serviceStartTimes()).toEqual({
      librechat: "2026-12-09T10:00:00.000Z",
      "admin-panel": "2026-12-09T10:00:00.000Z",
      mongodb: "2026-12-09T10:00:00.000Z",
    });
  });

  it("serves logs without color codes, and only for deployments of this compose", async () => {
    expect((await stack.readServiceLog("librechat", 10)).log).toBe("librechat-c1 line");
    expect(await stack.readDeploymentLog("d1")).toBe("built ok");
    await expect(stack.readDeploymentLog("someone-elses")).rejects.toMatchObject({ status: 404 });
  });
});

describe("compose file", () => {
  it("rejects an invalid file and a stale edit without writing", async () => {
    await expect(stack.saveComposeFile("volumes: {}\n")).rejects.toMatchObject({ status: 422 });
    await expect(stack.saveComposeFile(`${COMPOSE}# x\n`, "stale")).rejects.toMatchObject({ status: 409 });
    expect(state.composeFile).toBe(COMPOSE);
    expect(await stack.listComposeBackups()).toEqual([]);
  });

  it("backs up the previous file before saving, and can read the backup back", async () => {
    const { hash } = await stack.readComposeFile();
    const next = COMPOSE.replace("image: mongo", "image: mongo:8");
    const result = await stack.saveComposeFile(next, hash);
    expect(result.changed).toBe(true);
    expect(result.backup).toMatch(/^compose-[0-9TZ-]+\.yml$/);
    expect(state.composeFile).toBe(next);

    const backups = await stack.listComposeBackups();
    expect(backups.map((b) => b.name)).toEqual([result.backup]);
    expect(await stack.readComposeBackup(result.backup as string)).toBe(COMPOSE);
    await expect(stack.readComposeBackup("../librechat.yaml")).rejects.toMatchObject({ status: 400 });
    await expect(stack.readComposeBackup("librechat-2026.yaml")).rejects.toMatchObject({ status: 400 });
  });

  it("does nothing when the text is unchanged", async () => {
    const before = (await stack.listComposeBackups()).length;
    const result = await stack.saveComposeFile(COMPOSE.replace(/\n/g, "\r\n"));
    expect(result).toMatchObject({ changed: false, backup: null });
    expect((await stack.listComposeBackups()).length).toBe(before);
  });

  it("does not save when the backup cannot be written", async () => {
    const real = process.env.LIBRECHAT_YAML_BACKUP_DIR;
    const blocker = path.join(tmp, "not-a-dir");
    await fs.writeFile(blocker, "x");
    process.env.LIBRECHAT_YAML_BACKUP_DIR = path.join(blocker, "backups");
    try {
      await expect(stack.saveComposeFile(`${COMPOSE}# change\n`)).rejects.toMatchObject({ status: 500 });
      expect(state.composeFile).toBe(COMPOSE);
    } finally {
      if (real === undefined) delete process.env.LIBRECHAT_YAML_BACKUP_DIR;
      else process.env.LIBRECHAT_YAML_BACKUP_DIR = real;
    }
  });
});

describe("isSecretKey catches credentials stored under ordinary names", () => {
  it("by name", () => {
    for (const key of ["GITHUB_PAT", "SLACK_WEBHOOK_URL", "X_APIKEY", "AZURE_STORAGE_CONNECTION_STRING", "TLS_CERT"]) {
      expect(isSecretKey(key), key).toBe(true);
    }
  });

  it("by value", () => {
    expect(isSecretKey("STORAGE", "DefaultEndpointsProtocol=https;AccountName=a;AccountKey=abc123==")).toBe(true);
    expect(isSecretKey("UPSTREAM", "https://api.example/v1?key=abcdef")).toBe(true);
    expect(isSecretKey("EXTRA_HEADER", "Bearer abcdef")).toBe(true);
    expect(isSecretKey("SOMETHING", "sk-abcdefghijklmnop1234")).toBe(true);
    expect(isSecretKey("SEED", "9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a")).toBe(true);
  });

  it("leaves ordinary settings visible", () => {
    for (const [key, value] of [
      ["DOMAIN_SERVER", "https://chat.example.com"],
      ["APP_TITLE", "My LibreChat instance for the whole team"],
      ["ALLOW_REGISTRATION", "false"],
      ["EMBEDDINGS_MODEL", "text-embedding-3-small"],
      ["PORT", "3080"],
    ]) {
      expect(isSecretKey(key, value), key).toBe(false);
    }
  });
});
