import type { EndpointForm, TokenRates } from "./config-schema";
import { getCompose } from "./dokploy";
import { env } from "./env";
import { parseEnv } from "./envfile";
import { HttpError, errorMessage } from "./errors";

/**
 * Lists the models a custom endpoint's provider offers, by calling its
 * OpenAI-compatible `GET <baseURL>/models` with the endpoint's own API key.
 * The key is resolved and used on the server only: it is never returned,
 * logged, or included in an error message.
 */

export type CatalogModel = {
  id: string;
  name: string | null;
  description: string | null;
  /** Provider's own category when it reports one ("language", "embedding", ...). */
  type: string | null;
  ownedBy: string | null;
  /** Context window in tokens. */
  context: number | null;
  /** USD per 1M tokens, only when the provider's price unit is known. */
  promptPerMillion: number | null;
  completionPerMillion: number | null;
};

export type Catalog = {
  endpoint: string;
  /** Host the list came from (no path, no credentials). */
  host: string;
  models: CatalogModel[];
  /** Whether prices could be converted to LibreChat's unit for this provider. */
  pricing: boolean;
  fetchedAt: string;
};

export type EnvLookup = (name: string) => string | undefined | Promise<string | undefined>;

const ENV_REF = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_MODELS = 5000;

/** Replaces every `${VAR}` in `value`; names that cannot be resolved are returned in `missing`. */
export async function resolveEnvRefs(value: string, lookup: EnvLookup): Promise<{ value: string; missing: string[] }> {
  const names = [...new Set([...value.matchAll(ENV_REF)].map((m) => m[1]))];
  const resolved = new Map<string, string>();
  const missing: string[] = [];
  for (const name of names) {
    const found = await lookup(name);
    if (found) resolved.set(name, found);
    else missing.push(name);
  }
  return { value: value.replace(ENV_REF, (whole, name: string) => resolved.get(name) ?? whole), missing };
}

/**
 * Variables only this panel uses. No endpoint needs them, so a config edit must
 * not be able to make the panel send them to a provider host as an "API key".
 */
const PANEL_ONLY = /^(PANEL_SESSION_SECRET|DOKPLOY_(URL|API_KEY|AUTH_TOKEN|COMPOSE_ID)|MONGO_URI|LIBRECHAT_YAML(_PATH|_BACKUP_DIR))$/;

/**
 * The panel's own environment first; then the stack's environment in Dokploy,
 * which is where the librechat service's keys live. Dokploy is asked at most once.
 */
export function stackEnvLookup(): EnvLookup {
  let stack: Promise<Map<string, string>> | null = null;
  return async (name) => {
    if (PANEL_ONLY.test(name)) return undefined;
    const own = process.env[name];
    if (own) return own;
    if (!env.dokployConfigured) return undefined;
    stack ??= getCompose()
      .then((compose) => parseEnv(compose.env))
      .catch(() => new Map<string, string>());
    return (await stack).get(name) || undefined;
  };
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
};
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Avoids 0.5700000000000001 from the per-token to per-million conversion. */
const perMillion = (perToken: number | null) => (perToken === null ? null : Number((perToken * 1_000_000).toPrecision(12)));

/**
 * Providers whose list reports prices in a unit we have confirmed. Both report
 * USD per token as decimal strings; LibreChat's tokenConfig wants USD per 1M tokens.
 * Any other host gets no prices rather than a guessed conversion.
 */
const PRICED_HOSTS: Record<string, { prompt: string; completion: string; context: string }> = {
  // https://ai-gateway.vercel.sh/v1/models -> pricing: { input: "0.000003", output: "0.000015" }, context_window
  "ai-gateway.vercel.sh": { prompt: "input", completion: "output", context: "context_window" },
  // https://openrouter.ai/api/v1/models -> pricing: { prompt: "0.000003", completion: "0.000015" }, context_length
  "openrouter.ai": { prompt: "prompt", completion: "completion", context: "context_length" },
};

export function parseCatalog(body: unknown, host: string): { models: CatalogModel[]; pricing: boolean } {
  const list = Array.isArray(body) ? body : isRecord(body) && Array.isArray(body.data) ? body.data : null;
  if (!list) throw new HttpError(502, "The provider's answer is not an OpenAI-style model list");
  const priced = PRICED_HOSTS[host.toLowerCase()];
  const seen = new Set<string>();
  const models: CatalogModel[] = [];
  for (const raw of list.slice(0, MAX_MODELS)) {
    if (!isRecord(raw)) continue;
    const id = str(raw.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const pricing = isRecord(raw.pricing) ? raw.pricing : {};
    models.push({
      id,
      name: str(raw.name) ?? str(raw.display_name),
      description: str(raw.description)?.slice(0, 400) ?? null,
      type: str(raw.type),
      ownedBy: str(raw.owned_by),
      context: num(raw.context_window) ?? num(raw.context_length),
      promptPerMillion: priced ? perMillion(num(pricing[priced.prompt])) : null,
      completionPerMillion: priced ? perMillion(num(pricing[priced.completion])) : null,
    });
  }
  models.sort((a, b) => a.id.localeCompare(b.id));
  return { models, pricing: Boolean(priced) && models.some((m) => m.promptPerMillion !== null) };
}

/** tokenConfig entry for a catalog model, or null when price or context window is not known. */
export function ratesOf(model: CatalogModel): TokenRates | null {
  if (model.promptPerMillion === null || model.completionPerMillion === null || model.context === null) return null;
  return { prompt: model.promptPerMillion, completion: model.completionPerMillion, context: model.context };
}

async function readCapped(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new HttpError(502, "The provider's model list is larger than 8 MB; add models by id instead");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function fetchCatalog(
  endpoint: Pick<EndpointForm, "name" | "baseURL" | "apiKey">,
  deps: { lookup?: EnvLookup; fetch?: typeof fetch } = {},
): Promise<Catalog> {
  const lookup = deps.lookup ?? stackEnvLookup();
  const doFetch = deps.fetch ?? fetch;

  if (endpoint.apiKey === "user_provided") {
    throw new HttpError(400, "Users bring their own key for this endpoint, so the panel has no key to list its models with");
  }
  if (!endpoint.apiKey.trim()) throw new HttpError(400, "This endpoint has no API key configured");

  const [base, key] = await Promise.all([resolveEnvRefs(endpoint.baseURL, lookup), resolveEnvRefs(endpoint.apiKey, lookup)]);
  const missing = [...new Set([...base.missing, ...key.missing])];
  if (missing.length) {
    const where = env.dokployConfigured ? "on the panel or in the stack's environment" : "on the panel (and Dokploy is not connected to look in the stack's environment)";
    throw new HttpError(400, `Cannot resolve ${missing.map((n) => `\${${n}}`).join(", ")}: not set ${where}`);
  }

  let url: URL;
  try {
    url = new URL(`${base.value.trim().replace(/\/+$/, "")}/models`);
  } catch {
    throw new HttpError(400, "The endpoint's base URL is not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new HttpError(400, "The endpoint's base URL must start with http:// or https://");
  }
  if (url.username || url.password) throw new HttpError(400, "The endpoint's base URL must not contain credentials");

  const secret = key.value;
  const scrub = (text: string) => (secret.length >= 4 ? text.split(secret).join("[key]") : text);

  let res: Response;
  try {
    res = await doFetch(url, {
      headers: { authorization: `Bearer ${secret}`, accept: "application/json" },
      cache: "no-store",
      // A redirect would carry the key to another host, or point the panel at an internal one.
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    const reason = e instanceof Error && e.name === "TimeoutError" ? "no answer within 10 seconds" : scrub(errorMessage(e));
    throw new HttpError(502, `Cannot reach ${url.host}: ${reason}`);
  }

  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    const hint = res.status === 401 || res.status === 403 ? " (the API key was rejected)" : res.status === 404 ? " (this provider may not offer a model list)" : "";
    throw new HttpError(502, `${url.host} answered ${res.status} for its model list${hint}`);
  }

  let body: unknown;
  try {
    body = JSON.parse(await readCapped(res));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, `${url.host} did not answer with JSON`);
  }
  const parsed = parseCatalog(body, url.hostname);
  return { endpoint: endpoint.name, host: url.host, ...parsed, fetchedAt: new Date().toISOString() };
}
