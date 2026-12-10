import { parse } from "yaml";

/**
 * Pure helpers for the Web search settings form that read the compose file
 * rather than librechat.yaml. No Node APIs, so they run in the browser.
 */

/** Compose service LibreChat runs as in this stack. */
export const LIBRECHAT_SERVICE = "librechat";

/** LibreChat's name for the Agents endpoint in `ENDPOINTS`. Web search is an agent tool. */
const AGENTS_ENDPOINT = "agents";

export type ComposeEndpoints =
  /** The service does not set `ENDPOINTS` (or sets it empty): LibreChat turns every endpoint on. */
  | { kind: "absent" }
  /** Set from a `${VAR}` reference, passed through from the host, or the file does not parse. */
  | { kind: "unknown" }
  | { kind: "set"; endpoints: string[]; agents: boolean };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * What the compose file gives the LibreChat service as `ENDPOINTS`, read the way
 * LibreChat reads it: a comma-separated list, trimmed, where empty means unset.
 */
export function composeEndpoints(composeText: string, service = LIBRECHAT_SERVICE): ComposeEndpoints {
  let doc: unknown;
  try {
    doc = parse(composeText, { merge: true });
  } catch {
    return { kind: "unknown" };
  }
  const services = isRecord(doc) ? doc.services : undefined;
  const definition = isRecord(services) ? services[service] : undefined;
  const environment = isRecord(definition) ? definition.environment : undefined;

  /** undefined: not mentioned. null: named without a value, so Compose takes it from its own environment. */
  let raw: unknown;
  if (Array.isArray(environment)) {
    for (const entry of environment) {
      if (typeof entry !== "string") continue;
      const eq = entry.indexOf("=");
      const name = eq === -1 ? entry : entry.slice(0, eq);
      if (name.trim() === "ENDPOINTS") raw = eq === -1 ? null : entry.slice(eq + 1);
    }
  } else if (isRecord(environment) && "ENDPOINTS" in environment) {
    raw = environment.ENDPOINTS;
  }

  if (raw === undefined) return { kind: "absent" };
  if (raw === null || typeof raw === "object") return { kind: "unknown" };
  const value = String(raw);
  if (value.includes("$")) return { kind: "unknown" };
  const endpoints = value
    .split(",")
    .map((endpoint) => endpoint.trim())
    .filter(Boolean);
  if (!endpoints.length) return { kind: "absent" };
  return { kind: "set", endpoints, agents: endpoints.includes(AGENTS_ENDPOINT) };
}
