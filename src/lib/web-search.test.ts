import { describe, expect, it } from "vitest";
import { composeEndpoints } from "./web-search";

const compose = (environment: string) => `services:
  librechat:
    image: ghcr.io/danny-avila/librechat-dev:latest
${environment}
  mongodb:
    image: mongo
    environment:
      - ENDPOINTS=agents
`;

describe("composeEndpoints", () => {
  it("reads a list-style environment", () => {
    expect(composeEndpoints(compose('    environment: ["ENDPOINTS=custom"]'))).toEqual({ kind: "set", endpoints: ["custom"], agents: false });
    expect(composeEndpoints(compose("    environment:\n      - HOST=0.0.0.0\n      - ENDPOINTS=custom, agents\n"))).toEqual({
      kind: "set",
      endpoints: ["custom", "agents"],
      agents: true,
    });
  });

  it("reads a map-style environment", () => {
    expect(composeEndpoints(compose('    environment: { ENDPOINTS: "custom,agents" }'))).toEqual({ kind: "set", endpoints: ["custom", "agents"], agents: true });
    expect(composeEndpoints(compose("    environment:\n      ENDPOINTS: openAI,custom\n"))).toEqual({ kind: "set", endpoints: ["openAI", "custom"], agents: false });
  });

  it("matches the endpoint name exactly", () => {
    expect(composeEndpoints(compose("    environment:\n      ENDPOINTS: custom,Agents,subagents\n"))).toMatchObject({ kind: "set", agents: false });
  });

  it("reports absent when the service does not set it, sets it empty, or does not exist", () => {
    expect(composeEndpoints(compose("    environment:\n      - HOST=0.0.0.0\n"))).toEqual({ kind: "absent" });
    expect(composeEndpoints(compose("    restart: always"))).toEqual({ kind: "absent" });
    expect(composeEndpoints(compose("    environment:\n      - ENDPOINTS=\n"))).toEqual({ kind: "absent" });
    expect(composeEndpoints(compose("    environment:\n      ENDPOINTS: custom\n"), "api")).toEqual({ kind: "absent" });
  });

  it("treats a variable reference or a pass-through as unknown", () => {
    expect(composeEndpoints(compose("    environment:\n      - ENDPOINTS=${ENDPOINTS}\n"))).toEqual({ kind: "unknown" });
    expect(composeEndpoints(compose('    environment:\n      ENDPOINTS: "${ENDPOINTS:-custom}"\n'))).toEqual({ kind: "unknown" });
    expect(composeEndpoints(compose("    environment:\n      - ENDPOINTS\n"))).toEqual({ kind: "unknown" });
    expect(composeEndpoints(compose("    environment:\n      ENDPOINTS:\n"))).toEqual({ kind: "unknown" });
  });

  it("follows a merge key, and reports unknown for a file that does not parse", () => {
    const merged = `x-env: &env
  ENDPOINTS: custom
services:
  librechat:
    environment:
      <<: *env
      HOST: 0.0.0.0
`;
    expect(composeEndpoints(merged)).toEqual({ kind: "set", endpoints: ["custom"], agents: false });
    expect(composeEndpoints("services:\n  librechat:\n\tenvironment: [")).toEqual({ kind: "unknown" });
  });
});
