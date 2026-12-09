import { LineCounter, isMap, isSeq, parseDocument, type Node } from "yaml";

/**
 * Pure helpers and types for the Stack page. No Node APIs, so the browser
 * (live validation, change previews) and the server share one implementation.
 */

/** Compose service name this panel is deployed as (deploy/compose.snippet.yml). */
export const PANEL_SERVICE = "admin-panel";

export type ServiceAction = "restart" | "stop" | "start";

export type ServiceInfo = {
  service: string;
  containerId: string;
  name: string;
  /** docker state: running, exited, restarting, paused, created, dead */
  state: string;
  /** docker status line, e.g. "Up 3 hours (healthy)" */
  status: string;
  image: string | null;
  startedAt: string | null;
  health: string | null;
  restartCount: number | null;
  /** The container this panel itself runs in. */
  self: boolean;
};

export type EnvVarView = {
  key: string;
  /** Looks like a credential: the value is only sent after an explicit reveal. */
  secret: boolean;
  /** null for secrets. */
  value: string | null;
  isSet: boolean;
  /** Defined more than once in the env text; the last definition wins. */
  duplicate: boolean;
  /** Why the panel itself depends on this variable, if it does. */
  critical: string | null;
  /** Whether the compose file mentions the variable. Unreferenced variables never reach a container. */
  referenced: boolean;
};

export type ComposeIssue = { level: "error" | "warning"; message: string; line?: number };
export type ComposeValidation = { ok: boolean; issues: ComposeIssue[]; services: string[] };

const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function isValidEnvKey(key: string): boolean {
  return ENV_KEY.test(key);
}

const SECRET_WORDS = /SECRET|PASSWORD|PASSWD|TOKEN|CREDENTIAL|PRIVATE|APIKEY|WEBHOOK|CONNECTION|SIGNATURE/;
const SECRET_SEGMENTS = new Set(["KEY", "KEYS", "PASS", "PWD", "CREDS", "IV", "SALT", "DSN", "AUTH", "PAT", "SAS", "CERT"]);
/** scheme://user:password@host */
const URL_WITH_PASSWORD = /:\/\/[^/\s:@]*:[^/\s@]+@/;
/** Values that are credentials whatever the variable is called. */
const SECRET_VALUE =
  /AccountKey=|SharedAccessSignature|Bearer\s+\S|-----BEGIN |\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|vck_[A-Za-z0-9]{16,})|[?&](api[-_]?key|key|token|access_token|secret|sig|signature)=/i;
/** One long unbroken run of key-like characters with both letters and digits: a generated secret. */
const looksGenerated = (value: string) => /^[A-Za-z0-9+/_=-]{32,}$/.test(value) && /[A-Za-z]/.test(value) && /\d/.test(value);

/**
 * Whether a variable should be treated as a credential. Decided by name first,
 * then by what the value looks like, so a secret stored under an ordinary name
 * (a webhook URL, a connection string, a generated key) is still withheld.
 */
export function isSecretKey(key: string, value?: string): boolean {
  const upper = key.toUpperCase();
  if (SECRET_WORDS.test(upper)) return true;
  if (upper.split("_").some((segment) => SECRET_SEGMENTS.has(segment))) return true;
  if (value === undefined) return false;
  return URL_WITH_PASSWORD.test(value) || SECRET_VALUE.test(value) || looksGenerated(value);
}

const CRITICAL: Array<[RegExp, string]> = [
  [/^PANEL_SESSION_SECRET$/, "Signs panel sessions. Changing it signs every admin out; removing it breaks sign-in."],
  [/^DOKPLOY_(URL|API_KEY|COMPOSE_ID)$/, "The panel reaches Dokploy with it. A wrong value disables this page, sign-in settings and redeploys."],
  [/^MONGO_URI$/, "Database connection string. A wrong value takes the panel or LibreChat offline."],
  [/^LIBRECHAT_YAML(_PATH|_BACKUP_DIR)$/, "Where the panel reads and backs up librechat.yaml."],
  [/^(JWT_SECRET|JWT_REFRESH_SECRET)$/, "LibreChat signs sessions with it. Changing it signs every user out."],
  [/^(CREDS_KEY|CREDS_IV)$/, "LibreChat encrypts stored user API keys with it. Changing it makes the stored keys unreadable."],
  [/^MEILI_MASTER_KEY$/, "Shared between LibreChat and Meilisearch. Changing it can break search until the index is rebuilt."],
  [/^POSTGRES_(DB|USER|PASSWORD)$/, "The vector database was created with it. Changing it locks the RAG API out of existing data."],
];

/** Explains what breaks when this variable is changed, for the ones that can lock the admin out. */
export function criticalReason(key: string): string | null {
  for (const [pattern, reason] of CRITICAL) if (pattern.test(key)) return reason;
  return null;
}

/** Whether a compose file mentions `$KEY`, `${KEY}` or `${KEY:-default}`. */
export function isReferenced(composeFile: string, key: string): boolean {
  if (!isValidEnvKey(key)) return false;
  return new RegExp(`\\$\\{?${key}(?![A-Za-z0-9_])`).test(composeFile);
}

/** `<project>-<service>-<n>` -> `<service>`; used when the compose labels are unavailable. */
export function serviceFromContainerName(name: string, appName: string): string {
  let rest = name.replace(/^\//, "");
  if (appName && rest.startsWith(`${appName}-`)) rest = rest.slice(appName.length + 1);
  return rest.replace(/-\d+$/, "") || name;
}

/** Removes ANSI color and cursor sequences that deploy and container logs carry. */
export function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\r(?!\n)/g, "\n");
}

const MONGO_PORT = 27017;

/** Returns the host binding when a `ports:` entry publishes MongoDB's port, else null. */
function mongoPublication(entry: unknown): string | null {
  if (typeof entry === "number") return entry === MONGO_PORT ? "a random host port" : null;
  if (typeof entry === "string") {
    const parts = entry.split("/")[0].split(":");
    const target = parts[parts.length - 1];
    const targets = target.split("-").map(Number);
    const hit = targets.length === 2 ? targets[0] <= MONGO_PORT && MONGO_PORT <= targets[1] : targets[0] === MONGO_PORT;
    if (!hit) return null;
    if (parts.length === 1) return "a random host port";
    return parts.length === 3 ? `${parts[0]}:${parts[1]}` : `every interface, port ${parts[0]}`;
  }
  if (typeof entry === "object" && entry !== null && Number((entry as { target?: unknown }).target) === MONGO_PORT) {
    const e = entry as { published?: unknown; host_ip?: unknown };
    const port = e.published === undefined ? "a random host port" : `port ${String(e.published)}`;
    return e.host_ip ? `${String(e.host_ip)}, ${port}` : `every interface, ${port}`;
  }
  return null;
}

/**
 * Checks a docker-compose file before it is saved to Dokploy. Errors block the
 * save; warnings are shown and left to the admin.
 */
export function validateCompose(text: string): ComposeValidation {
  const issues: ComposeIssue[] = [];
  const error = (message: string, line?: number) => issues.push({ level: "error", message, line });
  const warn = (message: string, line?: number) => issues.push({ level: "warning", message, line });
  const fail = (): ComposeValidation => ({ ok: false, issues, services: [] });

  if (!text.trim()) {
    error("The compose file is empty");
    return fail();
  }

  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { prettyErrors: true, uniqueKeys: true, lineCounter });
  for (const e of doc.errors) error(e.message.split("\n")[0], e.linePos?.[0]?.line);
  for (const w of doc.warnings) warn(w.message.split("\n")[0], w.linePos?.[0]?.line);
  if (doc.errors.length) return fail();

  const lineOf = (node: unknown): number | undefined => {
    const range = (node as Node | null | undefined)?.range;
    return range ? lineCounter.linePos(range[0]).line : undefined;
  };

  if (!isMap(doc.contents)) {
    error("The top level must be a mapping (services:, volumes:, ...)");
    return fail();
  }
  const servicesNode = doc.get("services", true);
  if (!isMap(servicesNode) || servicesNode.items.length === 0) {
    error("`services` must be a mapping with at least one service", lineOf(servicesNode));
    return fail();
  }

  const services: string[] = [];
  for (const pair of servicesNode.items) {
    const name = String((pair.key as { value?: unknown } | null)?.value ?? pair.key);
    services.push(name);
    if (!isMap(pair.value)) {
      error(`Service \`${name}\` must be a mapping`, lineOf(pair.key));
      continue;
    }
    const service = pair.value;
    if (!service.has("image") && !service.has("build")) {
      error(`Service \`${name}\` needs an \`image\` or a \`build\``, lineOf(pair.key));
    }
    const ports = service.get("ports", true);
    if (ports !== undefined && ports !== null) {
      if (!isSeq(ports)) {
        error(`Service \`${name}\`: \`ports\` must be a list`, lineOf(ports));
      } else {
        for (const item of ports.items) {
          const published = mongoPublication((item as Node).toJSON());
          if (published) {
            warn(
              `Service \`${name}\` publishes MongoDB's port ${MONGO_PORT} on ${published}. MongoDB runs without authentication, so this exposes every chat and account. Remove the port mapping.`,
              lineOf(item),
            );
          }
        }
      }
    }
  }

  if (!services.includes(PANEL_SERVICE)) {
    warn(`There is no \`${PANEL_SERVICE}\` service. The next deploy would remove this panel.`);
  }
  if (!services.includes("mongodb")) {
    warn("There is no `mongodb` service. LibreChat and this panel connect to mongodb://mongodb:27017.");
  }
  if (!services.includes("librechat")) {
    warn("There is no `librechat` service.");
  }

  return { ok: !issues.some((i) => i.level === "error"), issues, services };
}

/** What a set of env edits will do, without ever echoing a secret value. */
export type EnvChange =
  | { kind: "add"; key: string; secret: boolean; value: string | null }
  | { kind: "update"; key: string; secret: boolean; from: string | null; to: string | null }
  | { kind: "remove"; key: string; secret: boolean };

export function describeEnvChanges(
  current: Array<Pick<EnvVarView, "key" | "secret" | "value">>,
  updates: Record<string, string | null>,
): EnvChange[] {
  const byKey = new Map(current.map((v) => [v.key, v]));
  const changes: EnvChange[] = [];
  for (const [key, next] of Object.entries(updates)) {
    const existing = byKey.get(key);
    if (next === null) {
      if (existing) changes.push({ kind: "remove", key, secret: existing.secret });
      continue;
    }
    const secret = (existing?.secret ?? false) || isSecretKey(key, next);
    if (!existing) {
      changes.push({ kind: "add", key, secret, value: secret ? null : next });
    } else if (secret || existing.value !== next) {
      changes.push({ kind: "update", key, secret, from: secret ? null : existing.value, to: secret ? null : next });
    }
  }
  return changes;
}
