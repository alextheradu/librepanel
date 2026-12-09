import { isMap, isSeq, parseDocument, type Document as YamlDocument, type YAMLSeq } from "yaml";

/**
 * Pure helpers for librechat.yaml: validation and the custom-endpoint form.
 * No Node APIs, so the browser editor and the server share one implementation.
 */

export type ConfigIssue = { level: "error" | "warning"; message: string; line?: number };

export type ConfigValidation = {
  ok: boolean;
  issues: ConfigIssue[];
  parsed: Record<string, unknown> | null;
};

export type BalanceConfig = {
  enabled: boolean;
  startBalance: number;
  autoRefillEnabled: boolean;
  refillIntervalValue: number;
  refillIntervalUnit: string;
  refillAmount: number;
  refillMode: string | null;
};

export type TokenRates = { prompt: number; completion: number; context: number };

export type EndpointForm = {
  name: string;
  baseURL: string;
  /** Raw apiKey value as written in the file, e.g. "${OPENROUTER_KEY}" or "user_provided". */
  apiKey: string;
  models: string[];
  fetch: boolean;
  tokenConfig: Record<string, TokenRates>;
};

const ENV_REF = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;
const REFILL_UNITS = ["seconds", "minutes", "hours", "days", "weeks", "months"];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** "${MY_KEY}" -> "MY_KEY"; anything else -> null. */
export function envVarName(apiKey: string): string | null {
  return ENV_REF.test(apiKey) ? apiKey.slice(2, -1) : null;
}

export function validateConfig(text: string): ConfigValidation {
  const issues: ConfigIssue[] = [];
  const error = (message: string, line?: number) => issues.push({ level: "error", message, line });
  const warn = (message: string, line?: number) => issues.push({ level: "warning", message, line });

  if (!text.trim()) {
    error("The file is empty");
    return { ok: false, issues, parsed: null };
  }

  const doc = parseDocument(text, { prettyErrors: true, uniqueKeys: true });
  for (const e of doc.errors) error(e.message.split("\n")[0], e.linePos?.[0]?.line);
  for (const w of doc.warnings) warn(w.message.split("\n")[0], w.linePos?.[0]?.line);
  if (doc.errors.length) return { ok: false, issues, parsed: null };

  let parsed: unknown;
  try {
    parsed = doc.toJS();
  } catch (e) {
    error(`Could not resolve YAML: ${e instanceof Error ? e.message : String(e)}`);
    return { ok: false, issues, parsed: null };
  }
  if (!isRecord(parsed)) {
    error("The top level must be a mapping (key: value pairs)");
    return { ok: false, issues, parsed: null };
  }

  if (parsed.version === undefined || parsed.version === null || parsed.version === "") {
    error("`version` is required (for example: version: 1.3.1)");
  } else if (typeof parsed.version !== "string") {
    warn("`version` should be a quoted string or dotted version, not a number");
  }

  if (parsed.balance !== undefined) {
    if (!isRecord(parsed.balance)) {
      error("`balance` must be a mapping");
    } else {
      const b = parsed.balance;
      if (b.enabled !== undefined && typeof b.enabled !== "boolean") {
        error("`balance.enabled` must be true or false");
      }
      for (const key of ["startBalance", "refillIntervalValue", "refillAmount"]) {
        if (b[key] !== undefined && typeof b[key] !== "number") error(`\`balance.${key}\` must be a number`);
      }
      if (b.refillIntervalUnit !== undefined && !REFILL_UNITS.includes(String(b.refillIntervalUnit))) {
        error(`\`balance.refillIntervalUnit\` must be one of: ${REFILL_UNITS.join(", ")}`);
      }
    }
  }

  if (parsed.endpoints !== undefined && parsed.endpoints !== null) {
    if (!isRecord(parsed.endpoints)) {
      error("`endpoints` must be a mapping");
    } else if (parsed.endpoints.custom !== undefined && parsed.endpoints.custom !== null) {
      const custom = parsed.endpoints.custom;
      if (!Array.isArray(custom)) {
        error("`endpoints.custom` must be a list (each entry starts with `- name:`)");
      } else {
        const seen = new Set<string>();
        custom.forEach((entry, i) => {
          const where = `endpoints.custom[${i}]`;
          if (!isRecord(entry)) return error(`${where} must be a mapping`);
          const label = typeof entry.name === "string" && entry.name ? `"${entry.name}"` : where;
          if (typeof entry.name !== "string" || !entry.name.trim()) {
            error(`${where}: \`name\` is required`);
          } else if (seen.has(entry.name.toLowerCase())) {
            error(`Endpoint ${label} is defined more than once`);
          } else {
            seen.add(entry.name.toLowerCase());
          }
          if (typeof entry.baseURL !== "string" || !entry.baseURL.trim()) {
            error(`Endpoint ${label}: \`baseURL\` is required`);
          } else if (!ENV_REF.test(entry.baseURL) && !/^https?:\/\//i.test(entry.baseURL)) {
            warn(`Endpoint ${label}: \`baseURL\` should start with http:// or https://`);
          }
          if (typeof entry.apiKey !== "string" || !entry.apiKey.trim()) {
            error(`Endpoint ${label}: \`apiKey\` is required`);
          } else if (!ENV_REF.test(entry.apiKey) && entry.apiKey !== "user_provided") {
            warn(`Endpoint ${label}: \`apiKey\` is a literal value. Prefer \${ENV_VAR} so the key stays out of the file`);
          }
          if (!isRecord(entry.models)) {
            error(`Endpoint ${label}: \`models\` must be a mapping with a \`default\` list`);
          } else {
            const def = entry.models.default;
            if (!Array.isArray(def) || def.length === 0) {
              error(`Endpoint ${label}: \`models.default\` needs at least one model`);
            }
            if (entry.models.fetch !== undefined && typeof entry.models.fetch !== "boolean") {
              error(`Endpoint ${label}: \`models.fetch\` must be true or false`);
            }
          }
          if (entry.tokenConfig !== undefined) {
            if (!isRecord(entry.tokenConfig)) {
              error(`Endpoint ${label}: \`tokenConfig\` must map model names to rates`);
            } else {
              for (const [model, rates] of Object.entries(entry.tokenConfig)) {
                const ok =
                  isRecord(rates) &&
                  ["prompt", "completion", "context"].every((k) => typeof rates[k] === "number");
                if (!ok) {
                  error(`Endpoint ${label}: tokenConfig for "${model}" needs numeric prompt, completion and context`);
                }
              }
            }
          }
        });
      }
    }
  }

  return { ok: !issues.some((i) => i.level === "error"), issues, parsed };
}

/** Balance settings with LibreChat's own defaults filled in. */
export function balanceConfigOf(parsed: Record<string, unknown> | null): BalanceConfig {
  const b = isRecord(parsed?.balance) ? parsed.balance : {};
  const num = (v: unknown, fallback: number) => (typeof v === "number" ? v : fallback);
  return {
    enabled: b.enabled === true,
    startBalance: num(b.startBalance, 20000),
    autoRefillEnabled: b.autoRefillEnabled === true,
    refillIntervalValue: num(b.refillIntervalValue, 30),
    refillIntervalUnit: typeof b.refillIntervalUnit === "string" ? b.refillIntervalUnit : "days",
    refillAmount: num(b.refillAmount, 10000),
    refillMode: typeof b.refillMode === "string" ? b.refillMode : null,
  };
}

/* --------------------------- endpoint form ----------------------------- */

const CUSTOM_PATH = ["endpoints", "custom"];

function parseOrThrow(text: string): YamlDocument {
  const doc = parseDocument(text, { prettyErrors: true });
  if (doc.errors.length) throw new Error(doc.errors[0].message.split("\n")[0]);
  if (doc.contents !== null && !isMap(doc.contents)) {
    throw new Error("The top level must be a mapping");
  }
  return doc;
}

/**
 * Serializes with the formatting habits of the original text, so an edit made
 * through the form shows up as a diff of the changed lines only.
 */
function stringify(doc: YamlDocument, original: string): string {
  return doc.toString({
    lineWidth: 0,
    // `[ a, b ]` vs `[a, b]`
    flowCollectionPadding: /[[{] \S/.test(original),
    // "key:\n- item" (sequence at the parent's indent) vs "key:\n  - item"
    indentSeq: !/^( *)[^\s#-][^\n]*:[ \t]*\n(?:[ \t]*(?:#[^\n]*)?\n)*\1- /m.test(original),
  });
}

export function readEndpoints(text: string): EndpointForm[] {
  const doc = parseOrThrow(text);
  const custom = doc.getIn(CUSTOM_PATH);
  if (!isSeq(custom)) return [];
  const list = custom.toJSON() as unknown[];
  return list.map((raw) => {
    const e = isRecord(raw) ? raw : {};
    const models = isRecord(e.models) ? e.models : {};
    const tokenConfig: Record<string, TokenRates> = {};
    if (isRecord(e.tokenConfig)) {
      for (const [model, rates] of Object.entries(e.tokenConfig)) {
        if (!isRecord(rates)) continue;
        tokenConfig[model] = {
          prompt: Number(rates.prompt) || 0,
          completion: Number(rates.completion) || 0,
          context: Number(rates.context) || 0,
        };
      }
    }
    return {
      name: typeof e.name === "string" ? e.name : "",
      baseURL: typeof e.baseURL === "string" ? e.baseURL : "",
      apiKey: typeof e.apiKey === "string" ? e.apiKey : "",
      models: Array.isArray(models.default) ? models.default.map(String) : [],
      fetch: models.fetch === true,
      tokenConfig,
    };
  });
}

const sameValue = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);

/**
 * Writes one custom endpoint back into the YAML text. Edits go through the
 * document tree and only fields whose value actually changed are touched, so
 * comments, quoting, list style and every key the form does not know about
 * (headers, titleModel, dropParams, ...) are preserved. `index === null` appends.
 */
export function upsertEndpoint(text: string, index: number | null, endpoint: EndpointForm): string {
  const doc = parseOrThrow(text);
  let before: EndpointForm | null = null;
  let i: number;

  if (index === null) {
    if (!isSeq(doc.getIn(CUSTOM_PATH))) doc.setIn(CUSTOM_PATH, doc.createNode([]));
    const seq = doc.getIn(CUSTOM_PATH) as YAMLSeq;
    seq.add(doc.createNode({ name: endpoint.name }));
    i = seq.items.length - 1;
  } else {
    const seq = doc.getIn(CUSTOM_PATH);
    if (!isSeq(seq) || index < 0 || index >= seq.items.length || !isMap(seq.items[index])) {
      throw new Error("Endpoint not found in the file");
    }
    i = index;
    before = readEndpoints(text)[i];
    if (sameValue(before, endpoint)) return text;
  }

  const at = (...rest: Array<string | number>) => [...CUSTOM_PATH, i, ...rest];
  if (before?.name !== endpoint.name) doc.setIn(at("name"), endpoint.name);
  if (before?.apiKey !== endpoint.apiKey) doc.setIn(at("apiKey"), endpoint.apiKey);
  if (before?.baseURL !== endpoint.baseURL) doc.setIn(at("baseURL"), endpoint.baseURL);
  if (!before || !sameValue(before.models, endpoint.models)) {
    const existing = doc.getIn(at("models", "default"), true);
    const node = doc.createNode(endpoint.models) as YAMLSeq;
    // Keep `[a, b]` as a flow list if that is how the file wrote it.
    if (isSeq(existing)) node.flow = existing.flow;
    doc.setIn(at("models", "default"), node);
  }
  if (!before || before.fetch !== endpoint.fetch) doc.setIn(at("models", "fetch"), endpoint.fetch);
  if (!before || !sameValue(before.tokenConfig, endpoint.tokenConfig)) {
    if (Object.keys(endpoint.tokenConfig).length) {
      doc.setIn(at("tokenConfig"), doc.createNode(endpoint.tokenConfig));
    } else if (doc.hasIn(at("tokenConfig"))) {
      doc.deleteIn(at("tokenConfig"));
    }
  }
  return stringify(doc, text);
}

export function removeEndpoint(text: string, index: number): string {
  const doc = parseOrThrow(text);
  const seq = doc.getIn(CUSTOM_PATH);
  if (!isSeq(seq) || index < 0 || index >= seq.items.length) throw new Error("Endpoint not found in the file");
  doc.deleteIn([...CUSTOM_PATH, index]);
  return stringify(doc, text);
}
