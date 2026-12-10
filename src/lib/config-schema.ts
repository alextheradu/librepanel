import {
  isCollection,
  isMap,
  isNode,
  isScalar,
  isSeq,
  parseDocument,
  type Document as YamlDocument,
  type YAMLMap,
  type YAMLSeq,
} from "yaml";

/**
 * Pure helpers for librechat.yaml: validation, the custom-endpoint form and the
 * settings forms (balance, registration, interface, rate limits, MCP servers,
 * model specs).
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

  validateSections(parsed, error, warn);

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
  // Indent width of the original (2 unless the first indented line says otherwise).
  const firstIndent = /^( +)[^\s#]/m.exec(original)?.[1].length ?? 2;
  return doc.toString({
    indent: firstIndent >= 2 && firstIndent <= 8 ? firstIndent : 2,
    lineWidth: 0,
    // `[ a, b ]` vs `[a, b]`: follow whichever the file uses more.
    flowCollectionPadding:
      (original.match(/[[{] [^\s\]}]/g)?.length ?? 0) > (original.match(/[[{][^\s\]}[{]/g)?.length ?? 0),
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
    writeTokenConfig(doc, at("tokenConfig"), endpoint.tokenConfig);
  }
  return stringify(doc, text);
}

/**
 * Rewrites a tokenConfig map model by model and rate by rate, so keys the form
 * does not show (cacheRead, cacheWrite, ...) and comments on untouched models stay.
 */
function writeTokenConfig(doc: YamlDocument, path: YamlPath, rates: Record<string, TokenRates>) {
  if (!Object.keys(rates).length) {
    if (doc.hasIn(path)) doc.deleteIn(path);
    return;
  }
  const existing = doc.getIn(path, true);
  if (!isMap(existing)) {
    doc.setIn(path, doc.createNode(rates));
    return;
  }
  for (const key of mapKeys(existing)) {
    if (!(key in rates)) doc.deleteIn([...path, key]);
  }
  for (const [model, r] of Object.entries(rates)) {
    for (const field of ["prompt", "completion", "context"] as const) {
      applyPatch(doc, { path: [...path, model, field], value: r[field] });
    }
  }
}

export function removeEndpoint(text: string, index: number): string {
  const doc = parseOrThrow(text);
  const seq = doc.getIn(CUSTOM_PATH);
  if (!isSeq(seq) || index < 0 || index >= seq.items.length) throw new Error("Endpoint not found in the file");
  pinLeadingComment(seq);
  doc.deleteIn([...CUSTOM_PATH, index]);
  return stringify(doc, text);
}

/* ---------------------------- generic patching ---------------------------- */

export type YamlPath = Array<string | number>;
/** One leaf edit; `value: undefined` removes the key. */
export type YamlPatch = { path: YamlPath; value: unknown };

function mapKeys(map: YAMLMap): string[] {
  return map.items.map((pair) => String(isScalar(pair.key) ? pair.key.value : pair.key));
}

/**
 * The parser attaches a comment above the first entry of a nested list or
 * mapping to the collection itself. Before entries are removed or reordered it
 * is moved onto that first entry, so it travels (or goes) with what it describes.
 */
function pinLeadingComment(node: unknown) {
  if (!(isSeq(node) || isMap(node)) || !node.commentBefore || !node.items.length) return;
  const first = isSeq(node) ? node.items[0] : node.items[0].key;
  if (!isNode(first)) return;
  first.commentBefore = first.commentBefore ? `${node.commentBefore}\n${first.commentBefore}` : node.commentBefore;
  node.commentBefore = undefined;
}

function jsAt(doc: YamlDocument, path: YamlPath): unknown {
  const node = doc.getIn(path, true);
  return isNode(node) ? node.toJS(doc) : node;
}

/** Applies one leaf edit to the document tree. Returns false when nothing had to change. */
function applyPatch(doc: YamlDocument, { path, value }: YamlPatch): boolean {
  if (value === undefined) {
    if (!doc.hasIn(path)) return false;
    if (path.length > 1) pinLeadingComment(doc.getIn(path.slice(0, -1), true));
    doc.deleteIn(path);
    // Drop mappings this removal left empty: `registration: {}` reads worse than no key.
    for (let end = path.length - 1; end >= 1; end--) {
      const parentPath = path.slice(0, end);
      if (typeof parentPath[parentPath.length - 1] === "number") break;
      const parent = doc.getIn(parentPath, true);
      if (!isMap(parent) || parent.items.length > 0) break;
      doc.deleteIn(parentPath);
    }
    return true;
  }
  if (doc.hasIn(path) && sameValue(jsAt(doc, path), value)) return false;

  // A scalar (usually `key:` with nothing after it) sitting where a mapping is needed.
  for (let end = 1; end < path.length; end++) {
    const prefix = path.slice(0, end);
    const node = doc.getIn(prefix, true);
    if (node !== undefined && !isCollection(node)) doc.setIn(prefix, doc.createNode({}));
  }

  if (Array.isArray(value)) {
    const existing = doc.getIn(path, true);
    const node = doc.createNode(value) as YAMLSeq;
    if (isSeq(existing)) {
      // Keep `[a, b]` as a flow list if that is how the file wrote it.
      node.flow = existing.flow;
      node.commentBefore = existing.commentBefore;
      node.comment = existing.comment;
    }
    doc.setIn(path, node);
  } else if (isRecord(value)) {
    doc.setIn(path, doc.createNode(value));
  } else {
    // For an existing scalar this updates the value in place: quoting and a trailing comment stay.
    doc.setIn(path, value);
  }
  return true;
}

/**
 * Applies leaf edits to the YAML text. Untouched lines keep their comments,
 * quoting and list style, and the original text is returned when nothing changed.
 */
export function patchYaml(text: string, patches: YamlPatch[]): string {
  const doc = parseOrThrow(text);
  let changed = false;
  for (const patch of patches) changed = applyPatch(doc, patch) || changed;
  return changed ? stringify(doc, text) : text;
}

/**
 * Turns `{ "a.b": value }` into patches below `base`. A value equal to
 * LibreChat's default is not written when the key is absent from the file, so
 * submitting a whole form only produces lines for what the admin changed.
 */
function sectionPatches(
  doc: YamlDocument,
  base: YamlPath,
  values: Record<string, unknown>,
  defaults: Record<string, unknown>,
): YamlPatch[] {
  const patches: YamlPatch[] = [];
  for (const [key, value] of Object.entries(values)) {
    const path = [...base, ...key.split(".")];
    if (value !== undefined && !doc.hasIn(path) && key in defaults && sameValue(value, defaults[key])) continue;
    patches.push({ path, value });
  }
  return patches;
}

function setSectionValues(
  text: string,
  base: YamlPath,
  values: Record<string, unknown>,
  defaults: Record<string, unknown> = {},
): string {
  const doc = parseOrThrow(text);
  let changed = false;
  for (const patch of sectionPatches(doc, base, values, defaults)) changed = applyPatch(doc, patch) || changed;
  return changed ? stringify(doc, text) : text;
}

/** A top-level section as plain data (`{}` when absent or not a mapping). */
export function readSection(text: string, section: string): Record<string, unknown> {
  const value = jsAt(parseOrThrow(text), [section]);
  return isRecord(value) ? value : {};
}

const valueAt = (root: unknown, dotted: string): unknown =>
  dotted.split(".").reduce<unknown>((node, key) => (isRecord(node) ? node[key] : undefined), root);

/* -------------------------------- balance -------------------------------- */

export const REFILL_INTERVAL_UNITS = REFILL_UNITS;
const BALANCE_REFILL_MODES = ["add", "reset"];
const BALANCE_DISPLAY_MODES = ["credits", "currency", "percent"];

export type BalanceForm = {
  enabled: boolean;
  /** tokenCredits (1,000,000 = $1). */
  startBalance: number;
  autoRefillEnabled: boolean;
  refillIntervalValue: number;
  refillIntervalUnit: string;
  /** tokenCredits. */
  refillAmount: number;
};

/** LibreChat's defaults for the `balance` section. */
export const BALANCE_DEFAULTS: BalanceForm = {
  enabled: false,
  startBalance: 20000,
  autoRefillEnabled: false,
  refillIntervalValue: 30,
  refillIntervalUnit: "days",
  refillAmount: 10000,
};

export function readBalanceConfig(text: string): BalanceConfig {
  const parsed = parseOrThrow(text).toJS() as unknown;
  return balanceConfigOf(isRecord(parsed) ? parsed : null);
}

export function setBalanceConfig(text: string, values: Partial<BalanceForm>): string {
  return setSectionValues(text, ["balance"], values, BALANCE_DEFAULTS);
}

/* ------------------------------ registration ------------------------------ */

/** Providers LibreChat can show on its login page, in its default order. */
export const SOCIAL_LOGIN_PROVIDERS = ["google", "facebook", "openid", "github", "discord", "saml", "apple"];
const DEFAULT_SOCIAL_LOGINS = ["google", "facebook", "openid", "github", "discord", "saml"];

export type RegistrationForm = {
  /** Empty means any email domain may register. */
  allowedDomains: string[];
  /** null means the key is absent and LibreChat's default order applies. */
  socialLogins: string[] | null;
};

const stringList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);

export function readRegistration(text: string): RegistrationForm & { effectiveSocialLogins: string[] } {
  const r = readSection(text, "registration");
  const socialLogins = Array.isArray(r.socialLogins) ? stringList(r.socialLogins) : null;
  return {
    allowedDomains: stringList(r.allowedDomains),
    socialLogins,
    effectiveSocialLogins: socialLogins ?? DEFAULT_SOCIAL_LOGINS,
  };
}

export function setRegistration(text: string, values: Partial<RegistrationForm>): string {
  const patches: YamlPatch[] = [];
  if (values.allowedDomains !== undefined) {
    const domains = [...new Set(values.allowedDomains.map((d) => d.trim().toLowerCase()).filter(Boolean))];
    patches.push({ path: ["registration", "allowedDomains"], value: domains.length ? domains : undefined });
  }
  if (values.socialLogins !== undefined) {
    patches.push({ path: ["registration", "socialLogins"], value: values.socialLogins ?? undefined });
  }
  return patchYaml(text, patches);
}

/* -------------------------------- interface -------------------------------- */

export type InterfaceField = {
  /** Dotted path below `interface`. */
  path: string;
  label: string;
  hint?: string;
  kind: "boolean" | "text" | "textarea" | "number" | "enum";
  /** What LibreChat does when the key is absent; undefined when there is no fixed default. */
  default?: unknown;
  options?: Array<{ value: string | boolean; label: string }>;
  min?: number;
  max?: number;
  group: string;
};

const flag = (group: string, path: string, label: string, def?: boolean, hint?: string): InterfaceField => ({
  group,
  path,
  label,
  kind: "boolean",
  default: def,
  hint,
});

/**
 * The parts of LibreChat's `interface` section the form edits. Key names,
 * types and defaults follow `interfaceSchema` in packages/data-provider/src/config.ts.
 */
export const INTERFACE_FIELDS: InterfaceField[] = [
  flag("Chat features", "modelSelect", "Model selector", true),
  flag("Chat features", "parameters", "Model parameters panel", true),
  flag("Chat features", "presets", "Presets", true),
  flag("Chat features", "multiConvo", "Compare two models side by side", true),
  flag("Chat features", "bookmarks", "Bookmarks", true),
  flag("Chat features", "memories", "Memories", true),
  flag("Chat features", "temporaryChat", "Temporary chats", true),
  flag("Chat features", "feedback", "Thumbs up/down on responses", true),
  flag("Chat features", "sideChat", "Side chat pane", true),
  flag("Chat features", "playground", "Playground", false),
  flag("Chat features", "runningChatRename", "Rename a chat while it is running", true),
  flag("Chat features", "autoSubmitFromUrl", "Auto-submit a prompt passed in the URL", true),

  flag("Tools", "runCode", "Code interpreter", true),
  flag("Tools", "webSearch", "Web search", true),
  flag("Tools", "fileSearch", "File search", true),
  flag("Tools", "fileCitations", "File citations", true),
  flag("Tools", "artifactUndocking", "Open artifacts in their own window", true),

  flag("Display", "contextUsage", "Show context window usage", true),
  flag("Display", "contextCost", "Show estimated cost of the context", false),
  flag("Display", "conversationIcons", "Endpoint icons in the chat history", true),
  flag("Display", "sessionRail", "Session rail (subagents and background tasks)", true),
  flag("Display", "sessionRailAutoOpen", "Open the session rail when work starts", true),
  flag("Display", "buildInfo", "Show build info", true),
  flag("Display", "mascot", "Allow the welcome screen mascot", true),
  flag("Display", "colorModeFromUrl", "Accept ?theme= in entry links", false),
  flag("Display", "sidebarLabels", "Force navigation labels in the sidebar", undefined, "Unset lets each user choose."),
  {
    group: "Display",
    path: "sidebarPresentation",
    label: "Navigation sections open",
    kind: "enum",
    options: [
      { value: "panel", label: "Beside the conversation" },
      { value: "workspace", label: "In the main canvas" },
    ],
  },
  {
    group: "Display",
    path: "messageAuthor",
    label: "Author name above responses",
    kind: "enum",
    default: "always",
    options: [
      { value: "always", label: "Always" },
      { value: "whenDifferent", label: "Only when it differs from the selected model" },
    ],
  },
  {
    group: "Display",
    path: "agentSelectorLimit",
    label: "Agents listed before searching",
    kind: "number",
    default: 10,
    min: 1,
    max: 100,
  },

  { group: "Welcome screen", path: "customWelcome", label: "Welcome message", kind: "text", hint: "Replaces the greeting on the welcome screen." },
  {
    group: "Welcome screen",
    path: "landingHeading",
    label: "Heading when an agent or model spec is selected",
    kind: "enum",
    default: "entity",
    options: [
      { value: "entity", label: "Its name" },
      { value: "greeting", label: "Time-of-day greeting" },
    ],
  },
  {
    group: "Welcome screen",
    path: "landingFooter",
    label: "Disclaimer and policy links",
    kind: "enum",
    default: true,
    options: [
      { value: true, label: "Bottom of the page" },
      { value: "composer", label: "Under the composer" },
      { value: false, label: "Hidden" },
    ],
  },

  flag("Prompts", "prompts.use", "Use prompts", true),
  flag("Prompts", "prompts.create", "Create prompts", true),
  flag("Prompts", "prompts.share", "Share prompts with other users", false),
  flag("Prompts", "prompts.public", "Share prompts with everyone", false),

  flag("Agents", "agents.use", "Use agents", true),
  flag("Agents", "agents.create", "Create agents", true),
  flag("Agents", "agents.share", "Share agents with other users", false),
  flag("Agents", "agents.public", "Share agents with everyone", false),
  flag("Agents", "marketplace.use", "Agent marketplace", false),

  flag("Projects and skills", "projects.use", "Use chat projects", true),
  flag("Projects and skills", "projects.create", "Create chat projects", true),
  flag("Projects and skills", "skills.use", "Use skills", true),
  flag("Projects and skills", "skills.create", "Create skills", true),
  flag("Projects and skills", "skills.share", "Share skills with other users", false),
  flag("Projects and skills", "skills.public", "Share skills with everyone", false),

  flag("MCP servers (for users)", "mcpServers.use", "Use MCP servers", true),
  flag("MCP servers (for users)", "mcpServers.create", "Add their own MCP servers", true),
  flag("MCP servers (for users)", "mcpServers.share", "Share MCP servers with other users", false),
  flag("MCP servers (for users)", "mcpServers.public", "Share MCP servers with everyone", false),

  flag("Shared links", "sharedLinks.create", "Create shared links", true),
  flag("Shared links", "sharedLinks.share", "Share links with other users", true),
  flag("Shared links", "sharedLinks.public", "Public links (anyone with the URL)", true),
  flag("Shared links", "sharedLinks.snapshotFiles", "Include files in the shared snapshot", true),
  flag("Shared links", "sharedLinks.qrCode", "QR code for shared links", true),

  flag("People picker", "peoplePicker.users", "Find users when sharing", true),
  flag("People picker", "peoplePicker.groups", "Find groups when sharing", true),
  flag("People picker", "peoplePicker.roles", "Find roles when sharing", true),

  { group: "Legal", path: "privacyPolicy.externalUrl", label: "Privacy policy URL", kind: "text" },
  flag("Legal", "privacyPolicy.openNewTab", "Open the privacy policy in a new tab"),
  { group: "Legal", path: "termsOfService.externalUrl", label: "Terms of service URL", kind: "text" },
  flag("Legal", "termsOfService.openNewTab", "Open the terms in a new tab"),
  flag("Legal", "termsOfService.modalAcceptance", "Users must accept the terms before chatting"),
  { group: "Legal", path: "termsOfService.modalTitle", label: "Terms dialog title", kind: "text" },
  { group: "Legal", path: "termsOfService.modalContent", label: "Terms dialog text (Markdown)", kind: "textarea" },

  {
    group: "Data retention",
    path: "retentionMode",
    label: "Which chats expire",
    kind: "enum",
    default: "temporary",
    hint: "\"All\" and \"ephemeral\" delete ordinary chats too once the retention period passes.",
    options: [
      { value: "temporary", label: "Only temporary chats" },
      { value: "all", label: "All chats" },
      { value: "ephemeral", label: "All chats, and every chat is temporary" },
    ],
  },
  { group: "Data retention", path: "temporaryChatRetention", label: "Temporary chat retention (hours)", kind: "number", min: 1, max: 8760, hint: "Leave empty for LibreChat's default." },
  { group: "Data retention", path: "generalChatRetention", label: "General chat retention (hours)", kind: "number", min: 1, max: 8760, hint: "Only used when all chats expire." },
];

const INTERFACE_FIELD_BY_PATH = new Map(INTERFACE_FIELDS.map((f) => [f.path, f]));

/**
 * Keys that also accept a bare boolean, and the sub-keys that boolean stands for
 * (see updateInterfacePermissions in LibreChat's packages/api/src/app/permissions.ts).
 */
const BOOLEAN_SHORTHAND: Record<string, string[]> = {
  prompts: ["use"],
  agents: ["use"],
  projects: ["use"],
  skills: ["use"],
  sharedLinks: ["create", "share", "public"],
};

/** What LibreChat will use for `field`, given the raw `interface` section. */
export function interfaceValue(section: Record<string, unknown>, field: InterfaceField): unknown {
  const [head, sub] = field.path.split(".");
  const parent = section[head];
  if (sub && typeof parent === "boolean") {
    return BOOLEAN_SHORTHAND[head]?.includes(sub) ? parent : field.default;
  }
  const value = valueAt(section, field.path);
  return value === undefined ? field.default : value;
}

export function readInterface(text: string): Record<string, unknown> {
  return readSection(text, "interface");
}

/**
 * Sets `interface` keys by dotted path (`undefined` removes one). A bare
 * `prompts: false` style shorthand is expanded to its mapping form first when
 * one of its sub-keys is edited.
 */
export function setInterfaceValues(text: string, values: Record<string, unknown>): string {
  const doc = parseOrThrow(text);
  let changed = false;
  for (const [key, value] of Object.entries(values)) {
    const parts = key.split(".");
    const field = INTERFACE_FIELD_BY_PATH.get(key);
    const shorthand = parts.length === 2 ? BOOLEAN_SHORTHAND[parts[0]] : undefined;
    if (shorthand) {
      const parentPath = ["interface", parts[0]];
      const parent = jsAt(doc, parentPath);
      if (typeof parent === "boolean") {
        const effective = shorthand.includes(parts[1]) ? parent : field?.default;
        if (value === undefined || sameValue(effective, value)) continue;
        doc.setIn(parentPath, doc.createNode(Object.fromEntries(shorthand.map((k) => [k, parent]))));
        changed = true;
      }
    }
    const path = ["interface", ...parts];
    if (value !== undefined && !doc.hasIn(path) && field && field.default !== undefined && sameValue(value, field.default)) {
      continue;
    }
    changed = applyPatch(doc, { path, value }) || changed;
  }
  return changed ? stringify(doc, text) : text;
}

/* ------------------------------- rate limits ------------------------------- */

export type RateLimitGroup = { key: string; label: string; hint: string; fields: Array<{ key: string; label: string; min?: number; integer?: boolean; positive?: boolean }> };

const IP_USER_FIELDS = [
  { key: "ipMax", label: "Max per IP" },
  { key: "ipWindowInMinutes", label: "IP window (minutes)" },
  { key: "userMax", label: "Max per user" },
  { key: "userWindowInMinutes", label: "User window (minutes)" },
];
const USER_FIELDS = [
  { key: "userMax", label: "Max per user", min: 1, integer: true },
  { key: "userWindowInMinutes", label: "User window (minutes)", positive: true },
];

/** The `rateLimits` section, following `rateLimitSchema` in LibreChat's config.ts. */
export const RATE_LIMIT_GROUPS: RateLimitGroup[] = [
  { key: "fileUploads", label: "File uploads", hint: "Uploads accepted per window.", fields: IP_USER_FIELDS },
  { key: "conversationsImport", label: "Conversation imports", hint: "Import requests per window.", fields: IP_USER_FIELDS },
  { key: "tts", label: "Text to speech", hint: "Speech synthesis requests per window.", fields: IP_USER_FIELDS },
  { key: "stt", label: "Speech to text", hint: "Transcription requests per window.", fields: IP_USER_FIELDS },
  { key: "emailChange", label: "Email change requests", hint: "Requests to change the registered email.", fields: [{ key: "userMax", label: "Max per user" }, { key: "userWindowInMinutes", label: "User window (minutes)" }] },
  { key: "emailChangeConfirm", label: "Email change confirmations", hint: "Confirmation link visits per window.", fields: IP_USER_FIELDS },
  { key: "promptResolve", label: "Prompt resolution", hint: "Prompt group lookups per window.", fields: USER_FIELDS },
  { key: "agentEvents", label: "Agent events", hint: "Agent event subscriptions per window.", fields: USER_FIELDS },
  { key: "twoFactorManagement", label: "Two-factor setup", hint: "Shared budget for enabling and verifying 2FA. LibreChat uses 7 when unset; the minimum is 3.", fields: [{ key: "requestsPerFiveMinutes", label: "Requests per 5 minutes", min: 3, integer: true }] },
];

export function readRateLimits(text: string): Record<string, unknown> {
  return readSection(text, "rateLimits");
}

/** Sets `rateLimits` values by dotted path such as "fileUploads.userMax"; `undefined` removes a limit. */
export function setRateLimits(text: string, values: Record<string, number | undefined>): string {
  return setSectionValues(text, ["rateLimits"], values);
}

/* ------------------------------- MCP servers ------------------------------- */

export const MCP_TYPES = ["stdio", "streamable-http", "sse", "websocket"] as const;
export type McpType = (typeof MCP_TYPES)[number];

export type McpServerForm = {
  name: string;
  type: McpType;
  /** stdio */
  command: string;
  args: string[];
  env: Record<string, string>;
  /** streamable-http, sse, websocket */
  url: string;
  /** streamable-http and sse only */
  headers: Record<string, string>;
  title: string;
  description: string;
  /** Milliseconds; null leaves LibreChat's default. */
  timeout: number | null;
  initTimeout: number | null;
  /** null leaves the default (connect at startup, show in the chat menu). */
  startup: boolean | null;
  chatMenu: boolean | null;
  /** true: use the server's own instructions; a string: use this text; null: unset. */
  serverInstructions: boolean | string | null;
};

const stringRecord = (v: unknown): Record<string, string> =>
  isRecord(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)])) : {};

/** The transport LibreChat's schema resolves an entry to (`type` is optional in the file). */
function mcpTypeOf(raw: Record<string, unknown>): McpType {
  if (raw.type === "http" || raw.type === "streamable-http") return "streamable-http";
  if (raw.type === "sse" || raw.type === "websocket" || raw.type === "stdio") return raw.type;
  if (typeof raw.command === "string") return "stdio";
  if (typeof raw.url === "string" && /^wss?:\/\//i.test(raw.url)) return "websocket";
  return "sse";
}

export function emptyMcpServer(): McpServerForm {
  return {
    name: "",
    type: "streamable-http",
    command: "",
    args: [],
    env: {},
    url: "",
    headers: {},
    title: "",
    description: "",
    timeout: null,
    initTimeout: null,
    startup: null,
    chatMenu: null,
    serverInstructions: null,
  };
}

export function readMcpServers(text: string): McpServerForm[] {
  const servers = readSection(text, "mcpServers");
  return Object.entries(servers).map(([name, value]) => {
    const raw = isRecord(value) ? value : {};
    const num = (v: unknown) => (typeof v === "number" ? v : null);
    const bool = (v: unknown) => (typeof v === "boolean" ? v : null);
    return {
      name,
      type: mcpTypeOf(raw),
      command: typeof raw.command === "string" ? raw.command : "",
      args: Array.isArray(raw.args) ? raw.args.map(String) : [],
      env: stringRecord(raw.env),
      url: typeof raw.url === "string" ? raw.url : "",
      headers: stringRecord(raw.headers),
      title: typeof raw.title === "string" ? raw.title : "",
      description: typeof raw.description === "string" ? raw.description : "",
      timeout: num(raw.timeout),
      initTimeout: num(raw.initTimeout),
      startup: bool(raw.startup),
      chatMenu: bool(raw.chatMenu),
      serverInstructions:
        typeof raw.serverInstructions === "boolean" || typeof raw.serverInstructions === "string"
          ? raw.serverInstructions
          : null,
    };
  });
}

/** Patches for a string-to-string mapping: per-key edits, so comments on untouched entries stay. */
function recordPatches(doc: YamlDocument, path: YamlPath, next: Record<string, string>): YamlPatch[] {
  const existing = doc.getIn(path, true);
  const patches: YamlPatch[] = [];
  if (isMap(existing)) {
    for (const key of mapKeys(existing)) if (!(key in next)) patches.push({ path: [...path, key], value: undefined });
  } else if (existing !== undefined && !Object.keys(next).length) {
    patches.push({ path, value: undefined });
  }
  for (const [key, value] of Object.entries(next)) patches.push({ path: [...path, key], value });
  return patches;
}

/**
 * Writes one MCP server. `originalName === null` adds it; a different
 * `server.name` renames the entry in place. Keys the form does not know
 * (oauth, toolFilter, customUserVars, ...) are left alone.
 */
export function upsertMcpServer(text: string, originalName: string | null, server: McpServerForm): string {
  const doc = parseOrThrow(text);
  const name = server.name.trim();
  if (!name) throw new Error("The server needs a name");
  const servers = doc.getIn(["mcpServers"], true);
  const names = isMap(servers) ? mapKeys(servers) : [];
  if (originalName !== null && !names.includes(originalName)) throw new Error("MCP server not found in the file");
  if (name !== originalName && names.includes(name)) throw new Error(`An MCP server named "${name}" already exists`);

  let changed = false;
  if (originalName !== null && name !== originalName && isMap(servers)) {
    const pair = servers.items.find((p) => String(isScalar(p.key) ? p.key.value : p.key) === originalName);
    if (pair) {
      if (isScalar(pair.key)) pair.key.value = name;
      else pair.key = doc.createNode(name);
      changed = true;
    }
  }

  const base: YamlPath = ["mcpServers", name];
  const before = originalName === null ? null : (jsAt(doc, base) as Record<string, unknown> | undefined);
  const raw = isRecord(before) ? before : {};
  const stdio = server.type === "stdio";
  const patches: YamlPatch[] = [];

  // `type` may be omitted in the file; write it only when what LibreChat would infer differs.
  const writtenType = raw.type === "http" && server.type === "streamable-http" ? "http" : server.type;
  const projected = { ...raw, command: stdio ? server.command : undefined, url: stdio ? undefined : server.url, type: undefined };
  if (raw.type !== undefined || mcpTypeOf(projected) !== server.type) {
    patches.push({ path: [...base, "type"], value: writtenType });
  }

  patches.push({ path: [...base, "command"], value: stdio ? server.command.trim() : undefined });
  patches.push({ path: [...base, "args"], value: stdio ? server.args : undefined });
  if (stdio) patches.push(...recordPatches(doc, [...base, "env"], server.env));
  else patches.push({ path: [...base, "env"], value: undefined });

  patches.push({ path: [...base, "url"], value: stdio ? undefined : server.url.trim() });
  const withHeaders = server.type === "sse" || server.type === "streamable-http";
  if (withHeaders) patches.push(...recordPatches(doc, [...base, "headers"], server.headers));
  else patches.push({ path: [...base, "headers"], value: undefined });

  patches.push({ path: [...base, "title"], value: server.title.trim() || undefined });
  patches.push({ path: [...base, "description"], value: server.description.trim() || undefined });
  patches.push({ path: [...base, "timeout"], value: server.timeout ?? undefined });
  patches.push({ path: [...base, "initTimeout"], value: server.initTimeout ?? undefined });
  patches.push({ path: [...base, "startup"], value: server.startup ?? undefined });
  patches.push({ path: [...base, "chatMenu"], value: server.chatMenu ?? undefined });
  patches.push({ path: [...base, "serverInstructions"], value: server.serverInstructions ?? undefined });

  for (const patch of patches) changed = applyPatch(doc, patch) || changed;
  return changed ? stringify(doc, text) : text;
}

export function removeMcpServer(text: string, name: string): string {
  const doc = parseOrThrow(text);
  if (!doc.hasIn(["mcpServers", name])) throw new Error("MCP server not found in the file");
  applyPatch(doc, { path: ["mcpServers", name], value: undefined });
  return stringify(doc, text);
}

/* ------------------------------- model specs ------------------------------- */

export type ModelSpecForm = {
  /** Unique id of the spec. */
  name: string;
  /** Shown in LibreChat's model menu. */
  label: string;
  description: string;
  default: boolean;
  group: string;
  /** `preset.endpoint`: a built-in endpoint or the name of a custom one. */
  endpoint: string;
  /** `preset.model` */
  model: string;
};

export type ModelSpecsForm = { enforce: boolean; prioritize: boolean; list: ModelSpecForm[] };

/** Built-in values for `preset.endpoint`; custom endpoints are referenced by their name. */
export const BUILTIN_ENDPOINTS = ["openAI", "anthropic", "google", "azureOpenAI", "bedrock", "agents", "assistants", "azureAssistants"];

const SPEC_LIST: YamlPath = ["modelSpecs", "list"];

export function readModelSpecs(text: string): ModelSpecsForm {
  const specs = readSection(text, "modelSpecs");
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    enforce: specs.enforce === true,
    prioritize: specs.prioritize !== false,
    list: (Array.isArray(specs.list) ? specs.list : []).map((raw) => {
      const s = isRecord(raw) ? raw : {};
      const preset = isRecord(s.preset) ? s.preset : {};
      return {
        name: str(s.name),
        label: str(s.label),
        description: str(s.description),
        default: s.default === true,
        group: str(s.group),
        endpoint: str(preset.endpoint),
        model: str(preset.model),
      };
    }),
  };
}

export function setModelSpecFlags(text: string, flags: { enforce?: boolean; prioritize?: boolean }): string {
  return setSectionValues(text, ["modelSpecs"], flags, { enforce: false, prioritize: true });
}

function specSeq(doc: YamlDocument): YAMLSeq | null {
  const seq = doc.getIn(SPEC_LIST, true);
  return isSeq(seq) ? seq : null;
}

/**
 * Writes one model spec (`index === null` appends). Only the fields the form
 * shows are touched; the rest of the preset and every other key stay. Marking a
 * spec as default clears the flag on the others, since LibreChat uses the first one it finds.
 */
export function upsertModelSpec(text: string, index: number | null, spec: ModelSpecForm): string {
  const doc = parseOrThrow(text);
  let changed = false;
  let i: number;
  if (index === null) {
    if (!specSeq(doc)) applyPatch(doc, { path: SPEC_LIST, value: [] });
    const seq = specSeq(doc) as YAMLSeq;
    seq.flow = false;
    seq.add(doc.createNode({ name: spec.name.trim() }));
    i = seq.items.length - 1;
    changed = true;
  } else {
    const seq = specSeq(doc);
    if (!seq || index < 0 || index >= seq.items.length || !isMap(seq.items[index])) {
      throw new Error("Model spec not found in the file");
    }
    i = index;
  }

  const at = (...rest: Array<string | number>) => [...SPEC_LIST, i, ...rest];
  const patches: YamlPatch[] = [
    { path: at("name"), value: spec.name.trim() },
    { path: at("label"), value: spec.label.trim() },
    { path: at("description"), value: spec.description.trim() || undefined },
    { path: at("group"), value: spec.group.trim() || undefined },
    { path: at("preset", "endpoint"), value: spec.endpoint.trim() },
    { path: at("preset", "model"), value: spec.model.trim() || undefined },
  ];
  // `default: false` is only written over an existing key; absent already means false.
  if (spec.default) patches.push({ path: at("default"), value: true });
  else if (doc.hasIn(at("default"))) patches.push({ path: at("default"), value: false });
  if (spec.default) {
    const count = (specSeq(doc) as YAMLSeq).items.length;
    for (let other = 0; other < count; other++) {
      if (other !== i && jsAt(doc, [...SPEC_LIST, other, "default"]) === true) {
        patches.push({ path: [...SPEC_LIST, other, "default"], value: false });
      }
    }
  }
  for (const patch of patches) changed = applyPatch(doc, patch) || changed;
  return changed ? stringify(doc, text) : text;
}

export function removeModelSpec(text: string, index: number): string {
  const doc = parseOrThrow(text);
  const seq = specSeq(doc);
  if (!seq || index < 0 || index >= seq.items.length) throw new Error("Model spec not found in the file");
  pinLeadingComment(seq);
  seq.items.splice(index, 1);
  return stringify(doc, text);
}

/** Moves a spec within the list; the order is the order of LibreChat's model menu. */
export function moveModelSpec(text: string, from: number, to: number): string {
  const doc = parseOrThrow(text);
  const seq = specSeq(doc);
  if (!seq || from < 0 || from >= seq.items.length || to < 0 || to >= seq.items.length) {
    throw new Error("Model spec not found in the file");
  }
  if (from === to) return text;
  pinLeadingComment(seq);
  const [item] = seq.items.splice(from, 1);
  seq.items.splice(to, 0, item);
  return stringify(doc, text);
}

/* --------------------------- models on an endpoint --------------------------- */

function endpointIndex(doc: YamlDocument, endpointName: string): number {
  const custom = jsAt(doc, CUSTOM_PATH);
  const wanted = endpointName.trim().toLowerCase();
  const index = Array.isArray(custom)
    ? custom.findIndex((e) => isRecord(e) && typeof e.name === "string" && e.name.trim().toLowerCase() === wanted)
    : -1;
  if (index === -1) throw new Error(`No custom endpoint named "${endpointName}" in the file`);
  return index;
}

/**
 * Appends models to a custom endpoint's `models.default` (ids already listed are
 * skipped). `rates` adds a tokenConfig entry for the given models, in USD per 1M
 * tokens plus the context window.
 */
export function addEndpointModels(
  text: string,
  endpointName: string,
  models: string[],
  rates: Record<string, TokenRates> = {},
): string {
  const doc = parseOrThrow(text);
  const i = endpointIndex(doc, endpointName);
  const path = [...CUSTOM_PATH, i, "models", "default"];
  let seq = doc.getIn(path, true);
  let changed = false;
  if (!isSeq(seq)) {
    applyPatch(doc, { path, value: [] });
    seq = doc.getIn(path, true);
    (seq as YAMLSeq).flow = false;
  }
  const list = seq as YAMLSeq;
  const have = new Set((list.toJSON() as unknown[]).map(String));
  for (const model of models.map((m) => m.trim()).filter(Boolean)) {
    if (have.has(model)) continue;
    list.add(doc.createNode(model));
    have.add(model);
    changed = true;
  }
  for (const [model, r] of Object.entries(rates)) {
    for (const field of ["prompt", "completion", "context"] as const) {
      changed = applyPatch(doc, { path: [...CUSTOM_PATH, i, "tokenConfig", model, field], value: r[field] }) || changed;
    }
  }
  return changed ? stringify(doc, text) : text;
}

/** Removes one model from a custom endpoint. LibreChat requires at least one, so the last cannot go. */
export function removeEndpointModel(text: string, endpointName: string, model: string): string {
  const doc = parseOrThrow(text);
  const i = endpointIndex(doc, endpointName);
  const seq = doc.getIn([...CUSTOM_PATH, i, "models", "default"], true);
  if (!isSeq(seq)) return text;
  const at = (seq.toJSON() as unknown[]).map(String).indexOf(model);
  if (at === -1) return text;
  if (seq.items.length === 1) throw new Error("An endpoint needs at least one model. Add another before removing this one.");
  pinLeadingComment(seq);
  seq.items.splice(at, 1);
  // Pricing for a model that is no longer offered would only mislead.
  applyPatch(doc, { path: [...CUSTOM_PATH, i, "tokenConfig", model], value: undefined });
  return stringify(doc, text);
}

export function setEndpointFetch(text: string, endpointName: string, fetch: boolean): string {
  const doc = parseOrThrow(text);
  const i = endpointIndex(doc, endpointName);
  return applyPatch(doc, { path: [...CUSTOM_PATH, i, "models", "fetch"], value: fetch }) ? stringify(doc, text) : text;
}

export function removeEndpointByName(text: string, endpointName: string): string {
  return removeEndpoint(text, endpointIndex(parseOrThrow(text), endpointName));
}

/* ------------------------ validation of the form sections ------------------------ */

type Report = (message: string, line?: number) => void;

function validateSections(parsed: Record<string, unknown>, error: Report, warn: Report) {
  const balance = parsed.balance;
  if (isRecord(balance)) {
    if (balance.autoRefillEnabled !== undefined && typeof balance.autoRefillEnabled !== "boolean") {
      error("`balance.autoRefillEnabled` must be true or false");
    }
    if (balance.refillMode !== undefined && !BALANCE_REFILL_MODES.includes(String(balance.refillMode))) {
      error(`\`balance.refillMode\` must be one of: ${BALANCE_REFILL_MODES.join(", ")}`);
    }
    if (balance.display !== undefined && !BALANCE_DISPLAY_MODES.includes(String(balance.display))) {
      error(`\`balance.display\` must be one of: ${BALANCE_DISPLAY_MODES.join(", ")}`);
    }
    for (const key of ["startBalance", "refillAmount"]) {
      if (typeof balance[key] === "number" && (balance[key] as number) < 0) warn(`\`balance.${key}\` is negative`);
    }
  }

  const registration = parsed.registration;
  if (registration !== undefined && registration !== null) {
    if (!isRecord(registration)) {
      error("`registration` must be a mapping");
    } else {
      for (const key of ["allowedDomains", "socialLogins"]) {
        const list = registration[key];
        if (list === undefined) continue;
        if (!Array.isArray(list) || list.some((x) => typeof x !== "string")) {
          error(`\`registration.${key}\` must be a list of strings`);
        }
      }
      for (const provider of stringList(registration.socialLogins)) {
        if (!SOCIAL_LOGIN_PROVIDERS.includes(provider)) warn(`\`registration.socialLogins\`: "${provider}" is not a provider LibreChat knows`);
      }
    }
  }

  const iface = parsed.interface;
  if (iface !== undefined && iface !== null) {
    if (!isRecord(iface)) {
      error("`interface` must be a mapping");
    } else {
      const nested = new Set(INTERFACE_FIELDS.filter((f) => f.path.includes(".")).map((f) => f.path.split(".")[0]));
      for (const head of nested) {
        const parent = iface[head];
        if (parent === undefined || isRecord(parent)) continue;
        if (typeof parent === "boolean" && head in BOOLEAN_SHORTHAND) continue;
        error(`\`interface.${head}\` must be a mapping${head in BOOLEAN_SHORTHAND ? " or true/false" : ""}`);
      }
      for (const field of INTERFACE_FIELDS) {
        const [head, sub] = field.path.split(".");
        if (sub && !isRecord(iface[head])) continue;
        const value = valueAt(iface, field.path);
        if (value === undefined) continue;
        const where = `\`interface.${field.path}\``;
        if (field.kind === "boolean" && typeof value !== "boolean") error(`${where} must be true or false`);
        if (field.kind === "number") {
          if (typeof value !== "number") error(`${where} must be a number`);
          else if ((field.min !== undefined && value < field.min) || (field.max !== undefined && value > field.max)) {
            error(`${where} must be between ${field.min} and ${field.max}`);
          }
        }
        if (field.kind === "enum" && !field.options?.some((o) => o.value === value)) {
          error(`${where} must be one of: ${field.options?.map((o) => String(o.value)).join(", ")}`);
        }
        if (field.kind === "text" && typeof value !== "string") error(`${where} must be text`);
        if (field.kind === "textarea" && typeof value !== "string" && !(Array.isArray(value) && value.every((x) => typeof x === "string"))) {
          error(`${where} must be text`);
        }
      }
    }
  }

  const rateLimits = parsed.rateLimits;
  if (rateLimits !== undefined && rateLimits !== null) {
    if (!isRecord(rateLimits)) {
      error("`rateLimits` must be a mapping");
    } else {
      for (const group of RATE_LIMIT_GROUPS) {
        const section = rateLimits[group.key];
        if (section === undefined) continue;
        if (!isRecord(section)) {
          error(`\`rateLimits.${group.key}\` must be a mapping`);
          continue;
        }
        for (const field of group.fields) {
          const value = section[field.key];
          if (value === undefined) continue;
          const where = `\`rateLimits.${group.key}.${field.key}\``;
          if (typeof value !== "number") error(`${where} must be a number`);
          else if (field.integer && !Number.isInteger(value)) error(`${where} must be a whole number`);
          else if (field.positive && value <= 0) error(`${where} must be greater than 0`);
          else if (field.min !== undefined && value < field.min) error(`${where} must be at least ${field.min}`);
        }
      }
    }
  }

  const mcp = parsed.mcpServers;
  if (mcp !== undefined && mcp !== null) {
    if (!isRecord(mcp)) {
      error("`mcpServers` must be a mapping of server name to settings");
    } else {
      for (const [name, value] of Object.entries(mcp)) {
        const where = `MCP server "${name}"`;
        if (!isRecord(value)) {
          error(`${where} must be a mapping`);
          continue;
        }
        const type = value.type;
        if (type !== undefined && !["stdio", "sse", "websocket", "streamable-http", "http"].includes(String(type))) {
          error(`${where}: \`type\` must be stdio, sse, websocket, streamable-http or http`);
          continue;
        }
        const resolved = mcpTypeOf(value);
        if (resolved === "stdio") {
          if (typeof value.command !== "string" || !value.command.trim()) error(`${where}: \`command\` is required`);
          if (!Array.isArray(value.args)) error(`${where}: \`args\` must be a list (use [] for none)`);
        } else if (typeof value.url !== "string" || !value.url.trim()) {
          error(`${where}: needs a \`url\`, or a \`command\` with \`args\``);
        } else if (!value.url.includes("${")) {
          const ws = /^wss?:\/\//i.test(value.url);
          if (resolved === "websocket" && !ws) error(`${where}: a websocket \`url\` must start with ws:// or wss://`);
          if (resolved !== "websocket" && !/^https?:\/\//i.test(value.url)) error(`${where}: \`url\` must start with http:// or https://`);
        }
        for (const key of ["env", "headers"]) {
          const record = value[key];
          if (record === undefined) continue;
          if (!isRecord(record) || Object.values(record).some((x) => typeof x !== "string")) {
            error(`${where}: \`${key}\` must map names to text values (quote numbers)`);
          }
        }
        for (const key of ["timeout", "initTimeout"]) {
          const n = value[key];
          if (n !== undefined && (typeof n !== "number" || !Number.isInteger(n) || n < 0)) {
            error(`${where}: \`${key}\` must be a whole number of milliseconds`);
          }
        }
      }
    }
  }

  const specs = parsed.modelSpecs;
  if (specs !== undefined && specs !== null) {
    if (!isRecord(specs)) {
      error("`modelSpecs` must be a mapping");
    } else {
      for (const key of ["enforce", "prioritize"]) {
        if (specs[key] !== undefined && typeof specs[key] !== "boolean") error(`\`modelSpecs.${key}\` must be true or false`);
      }
      if (specs.list !== undefined && !Array.isArray(specs.list)) {
        error("`modelSpecs.list` must be a list (each entry starts with `- name:`)");
      } else if (Array.isArray(specs.list)) {
        const seen = new Set<string>();
        let defaults = 0;
        specs.list.forEach((entry, i) => {
          const where = `modelSpecs.list[${i}]`;
          if (!isRecord(entry)) return error(`${where} must be a mapping`);
          const label = typeof entry.name === "string" && entry.name ? `Model spec "${entry.name}"` : where;
          if (typeof entry.name !== "string" || !entry.name.trim()) error(`${where}: \`name\` is required`);
          else if (seen.has(entry.name)) warn(`${label} is defined more than once`);
          else seen.add(entry.name);
          if (typeof entry.label !== "string" || !entry.label.trim()) error(`${label}: \`label\` is required`);
          if (!isRecord(entry.preset)) error(`${label}: \`preset\` must be a mapping with an \`endpoint\``);
          else if (typeof entry.preset.endpoint !== "string" || !entry.preset.endpoint.trim()) {
            error(`${label}: \`preset.endpoint\` is required`);
          }
          if (entry.default === true) defaults++;
        });
        if (defaults > 1) warn("More than one model spec is marked `default`; LibreChat uses the first");
        if (specs.enforce === true && specs.list.length === 0) warn("`modelSpecs.enforce` is on but the list is empty, so users would have no model to pick");
      }
    }
  }
}

/* -------------------------------- web search -------------------------------- */

/** A service LibreChat's web search can use, and the environment variables it reads by default. */
export type WebSearchProvider = {
  id: string;
  label: string;
  /** Variables the provider does not work without. */
  required: string[];
  /** Variables it reads when they are present. */
  optional: string[];
};

const webSearchProvider = (id: string, label: string, required: string[] = [], optional: string[] = []): WebSearchProvider => ({
  id,
  label,
  required,
  optional,
});

/**
 * Every provider by id, following `webSearchAuth` in LibreChat's
 * packages/data-schemas/src/app/web.ts. Keenable works without a key.
 */
export const WEB_SEARCH_PROVIDERS: Record<string, WebSearchProvider> = {
  serper: webSearchProvider("serper", "Serper", ["SERPER_API_KEY"]),
  searxng: webSearchProvider("searxng", "SearXNG", ["SEARXNG_INSTANCE_URL"], ["SEARXNG_API_KEY"]),
  tavily: webSearchProvider("tavily", "Tavily", ["TAVILY_API_KEY"]),
  keenable: webSearchProvider("keenable", "Keenable", [], ["KEENABLE_API_KEY"]),
  firecrawl: webSearchProvider("firecrawl", "Firecrawl", ["FIRECRAWL_API_KEY"], ["FIRECRAWL_API_URL"]),
  jina: webSearchProvider("jina", "Jina", ["JINA_API_KEY"]),
  cohere: webSearchProvider("cohere", "Cohere", ["COHERE_API_KEY"]),
  none: webSearchProvider("none", "None"),
};

export type WebSearchPart = "searchProvider" | "scraperProvider" | "rerankerType";

/** The three parts of a web search setup, with the provider ids LibreChat accepts for each. */
export const WEB_SEARCH_PARTS: Array<{ key: WebSearchPart; label: string; hint: string; options: string[] }> = [
  { key: "searchProvider", label: "Search provider", hint: "Runs the search and returns the result links.", options: ["serper", "searxng", "tavily", "keenable"] },
  { key: "scraperProvider", label: "Page reader", hint: "Fetches and reads the pages the search found.", options: ["firecrawl", "serper", "tavily", "keenable"] },
  { key: "rerankerType", label: "Reranker", hint: "Orders what was read by relevance. None skips this step.", options: ["jina", "cohere", "none"] },
];

/** `webSearch.safeSearch`; LibreChat uses 1 when the key is absent. */
export const WEB_SEARCH_SAFE_SEARCH = [
  { value: 0, label: "Off" },
  { value: 1, label: "Moderate" },
  { value: 2, label: "Strict" },
];

/** The `webSearch` keys the form edits. null means the key is not in the file. */
export type WebSearchForm = {
  searchProvider: string | null;
  scraperProvider: string | null;
  rerankerType: string | null;
  safeSearch: number | null;
};

/** A complete setup that needs no API key. */
export const WEB_SEARCH_KEYLESS: Pick<WebSearchForm, WebSearchPart> = {
  searchProvider: "keenable",
  scraperProvider: "keenable",
  rerankerType: "none",
};

const WEB_SEARCH_KEYS: Array<keyof WebSearchForm> = ["searchProvider", "scraperProvider", "rerankerType", "safeSearch"];

export function readWebSearch(text: string): WebSearchForm {
  const section = readSection(text, "webSearch");
  const id = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);
  return {
    searchProvider: id(section.searchProvider),
    scraperProvider: id(section.scraperProvider),
    rerankerType: id(section.rerankerType),
    safeSearch: typeof section.safeSearch === "number" ? section.safeSearch : null,
  };
}

/**
 * Sets the given `webSearch` keys; null removes one, and the section goes with
 * its last key. Keys left out of `values`, and every other key of the section
 * (credentials, `firecrawlOptions`, timeouts), stay as they are.
 */
export function setWebSearch(text: string, values: Partial<WebSearchForm>): string {
  const patches: YamlPatch[] = [];
  for (const key of WEB_SEARCH_KEYS) {
    const value = values[key];
    if (value !== undefined) patches.push({ path: ["webSearch", key], value: value ?? undefined });
  }
  return patchYaml(text, patches);
}

/** The `webSearch` key that holds each credential; its default value is `${NAME}`. */
const WEB_SEARCH_CREDENTIAL_KEYS: Record<string, string> = {
  SERPER_API_KEY: "serperApiKey",
  SEARXNG_INSTANCE_URL: "searxngInstanceUrl",
  SEARXNG_API_KEY: "searxngApiKey",
  TAVILY_API_KEY: "tavilyApiKey",
  KEENABLE_API_KEY: "keenableApiKey",
  FIRECRAWL_API_KEY: "firecrawlApiKey",
  FIRECRAWL_API_URL: "firecrawlApiUrl",
  JINA_API_KEY: "jinaApiKey",
  COHERE_API_KEY: "cohereApiKey",
};

export type WebSearchEnvVar = {
  name: string;
  required: boolean;
  /** Labels of the chosen providers that read it. */
  providers: string[];
};

/**
 * The environment variables the chosen providers read, each listed once (Serper
 * can be both the search provider and the page reader). When the file points a
 * credential at another variable, such as `serperApiKey: "${MY_KEY}"`, that name
 * is used; a literal value there means no variable is read, so none is listed.
 */
export function webSearchEnvVars(text: string, chosen: Partial<Pick<WebSearchForm, WebSearchPart>>): WebSearchEnvVar[] {
  const section = readSection(text, "webSearch");
  const vars = new Map<string, WebSearchEnvVar>();
  for (const part of WEB_SEARCH_PARTS) {
    const provider = WEB_SEARCH_PROVIDERS[chosen[part.key] ?? ""];
    if (!provider || !part.options.includes(provider.id)) continue;
    const add = (defaultName: string, required: boolean) => {
      const written = section[WEB_SEARCH_CREDENTIAL_KEYS[defaultName]];
      const name = written === undefined || written === null ? defaultName : typeof written === "string" ? envVarName(written.trim()) : null;
      if (name === null) return;
      const seen = vars.get(name);
      if (!seen) vars.set(name, { name, required, providers: [provider.label] });
      else {
        seen.required ||= required;
        if (!seen.providers.includes(provider.label)) seen.providers.push(provider.label);
      }
    };
    provider.required.forEach((name) => add(name, true));
    provider.optional.forEach((name) => add(name, false));
  }
  return [...vars.values()];
}
