import { describe, expect, it } from "vitest";
import { buildAttention } from "./attention";

const base = {
  config: { exists: true, errors: 0, balanceEnabled: true, modifiedAt: "2026-12-01T10:00:00.000Z" },
  stackEnv: new Map([["BAN_VIOLATIONS", "true"], ["ALLOW_REGISTRATION", "false"]]),
  dokployError: null,
  lastDeployment: { status: "done", title: "x" },
  librechatStartedAt: "2026-12-01T11:00:00.000Z",
};
const ids = (input: Parameters<typeof buildAttention>[0]) => buildAttention(input).map((i) => i.id);

describe("buildAttention", () => {
  it("is empty when everything is in order", () => {
    expect(ids(base)).toEqual([]);
  });

  it("flags a config saved after LibreChat started", () => {
    expect(ids({ ...base, librechatStartedAt: "2026-12-01T09:00:00.000Z" })).toEqual(["restart-needed"]);
  });

  it("does not guess a restart when the start time is unknown", () => {
    expect(ids({ ...base, librechatStartedAt: null })).toEqual([]);
  });

  it("escalates open sign-up without a spending cap over the plain balance note", () => {
    const config = { ...base.config, balanceEnabled: false };
    expect(ids({ ...base, config })).toEqual(["balance-off"]);
    expect(ids({ ...base, config, stackEnv: new Map([["BAN_VIOLATIONS", "true"], ["ALLOW_REGISTRATION", "true"]]) })).toEqual([
      "open-signup-no-cap",
    ]);
  });

  it("reports config errors, failed deploys, unenforced bans and an unreachable Dokploy", () => {
    expect(
      ids({
        config: { ...base.config, errors: 2 },
        stackEnv: new Map(),
        dokployError: null,
        lastDeployment: { status: "error", title: "x" },
        librechatStartedAt: base.librechatStartedAt,
      }),
    ).toEqual(["config-invalid", "deploy-failed", "bans-off"]);
    expect(ids({ ...base, stackEnv: null, dokployError: "Cannot reach Dokploy" })).toEqual(["dokploy-unreachable"]);
    expect(ids({ ...base, config: { exists: false, errors: 0, balanceEnabled: false, modifiedAt: null } })).toEqual(["config-missing"]);
  });

  it("flags services that are down, most serious first for the ones LibreChat cannot run without", () => {
    const items = buildAttention({
      ...base,
      services: [
        { service: "librechat", state: "running", restartCount: 0 },
        { service: "rag_api", state: "restarting", restartCount: 1218 },
        { service: "mongodb", state: "exited", restartCount: 0 },
      ],
    });
    expect(items.map((i) => [i.id, i.tone])).toEqual([
      ["service-down:rag_api", "warn"],
      ["service-down:mongodb", "danger"],
    ]);
    expect(items[0].detail).toContain("1218 times");
  });

  it("says nothing about env-based checks when the stack env is unknown", () => {
    expect(ids({ ...base, stackEnv: null })).toEqual([]);
  });
});
