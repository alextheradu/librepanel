import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  composeAction,
  containerAction,
  getCompose,
  inspectContainer,
  listContainers,
  listDeployments,
  readContainerLog,
  readDeploymentLog as fetchDeploymentLog,
  updateComposeEnv,
  updateComposeFile,
  type ComposeInfo,
  type DeploymentInfo,
} from "./dokploy";
import { env } from "./env";
import { listEnvEntries, updateEnv } from "./envfile";
import { HttpError, errorMessage } from "./errors";
import {
  PANEL_SERVICE,
  criticalReason,
  isReferenced,
  isSecretKey,
  isValidEnvKey,
  serviceFromContainerName,
  stripAnsi,
  validateCompose,
  type ComposeIssue,
  type EnvVarView,
  type ServiceAction,
  type ServiceInfo,
} from "./stack-shared";

/**
 * Server side of the Stack page: containers, environment and compose file of
 * the Dokploy compose project this panel belongs to. Everything goes through
 * the Dokploy API; the panel has no Docker socket.
 */

const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");

/** Lets the HTTP response leave before an action that takes this panel down. */
const SELF_ACTION_DELAY_MS = 750;

/* -------------------------------- services -------------------------------- */

/** Docker sets a container's hostname to its short id unless the compose file overrides it. */
function isOwnContainer(containerId: string): boolean {
  const host = os.hostname().toLowerCase();
  const id = containerId.toLowerCase();
  return host.length >= 12 && (id.startsWith(host) || host.startsWith(id));
}

export async function listServices(compose?: ComposeInfo): Promise<ServiceInfo[]> {
  const info = compose ?? (await getCompose());
  if (!info.appName) throw new HttpError(502, "Dokploy did not report an app name for this compose");
  const containers = await listContainers(info.appName);
  const details = await Promise.all(containers.map((c) => inspectContainer(c.containerId).catch(() => null)));

  const rows = containers.map((c, i) => ({
    service: details[i]?.service ?? serviceFromContainerName(c.name, info.appName),
    containerId: c.containerId,
    name: c.name,
    state: c.state,
    status: c.status,
    image: details[i]?.image ?? null,
    startedAt: details[i]?.startedAt ?? null,
    health: details[i]?.health ?? null,
    restartCount: details[i]?.restartCount ?? null,
    self: isOwnContainer(c.containerId),
  }));
  // Outside Docker (local development) no hostname matches; fall back to the conventional service name.
  if (!rows.some((r) => r.self)) for (const r of rows) r.self = r.service === PANEL_SERVICE;

  const rank = (r: ServiceInfo) => (r.service === "librechat" ? 0 : r.self ? 1 : 2);
  return rows.sort((a, b) => rank(a) - rank(b) || a.service.localeCompare(b.service) || a.name.localeCompare(b.name));
}

/**
 * When each service's container last started (the newest one, for a service with
 * several). A librechat.yaml newer than `librechat`'s start time has not been loaded yet.
 */
export async function serviceStartTimes(): Promise<Record<string, string | null>> {
  const result: Record<string, string | null> = {};
  for (const s of await listServices()) {
    const prev = result[s.service];
    if (prev === undefined || (s.startedAt && (!prev || s.startedAt > prev))) result[s.service] = s.startedAt ?? prev ?? null;
  }
  return result;
}

export type ServiceActionResult = {
  service: string;
  action: ServiceAction;
  containers: number;
  /** True when the action hits this panel's own container: it runs just after the response is sent. */
  deferred: boolean;
};

/**
 * Restarts, stops or starts every container of one compose service. Stopping the
 * panel's own service is refused: nothing here could start it again.
 */
export async function serviceAction(service: string, action: ServiceAction): Promise<ServiceActionResult> {
  const targets = (await listServices()).filter((s) => s.service === service);
  if (!targets.length) throw new HttpError(404, `No container found for service "${service}"`);
  const self = targets.some((t) => t.self);

  if (self && action === "stop") {
    throw new HttpError(400, "This panel runs in that service. Stopping it from here would leave no way to start it again; use Dokploy.");
  }

  const run = async () => {
    for (const t of targets) await containerAction(t.containerId, action);
  };

  if (self && action === "restart") {
    setTimeout(() => {
      run().catch((e) => console.error("[librepanel] self restart failed:", errorMessage(e)));
    }, SELF_ACTION_DELAY_MS);
    return { service, action, containers: targets.length, deferred: true };
  }

  await run();
  return { service, action, containers: targets.length, deferred: false };
}

/**
 * `docker compose stop` / `start` for the whole project. Stop takes this panel
 * down with everything else, so it is fired after the response is sent.
 */
export async function stackAction(action: "start" | "stop"): Promise<{ action: "start" | "stop"; deferred: boolean }> {
  if (action === "stop") {
    await getCompose(); // fail now, visibly, if Dokploy is unreachable
    setTimeout(() => {
      composeAction("stop").catch((e) => console.error("[librepanel] stack stop failed:", errorMessage(e)));
    }, SELF_ACTION_DELAY_MS);
    return { action, deferred: true };
  }
  await composeAction("start");
  return { action, deferred: false };
}

export async function readServiceLog(
  service: string,
  tail = 200,
  since = "all",
): Promise<{ service: string; containerId: string; state: string; log: string }> {
  const targets = (await listServices()).filter((s) => s.service === service);
  if (!targets.length) throw new HttpError(404, `No container found for service "${service}"`);
  const target = targets[0];
  const log = await readContainerLog(target.containerId, tail, since);
  return { service, containerId: target.containerId, state: target.state, log: stripAnsi(log) };
}

/* ------------------------------- deployments ------------------------------- */

export async function readDeploymentLog(deploymentId: string, tail = 300): Promise<string> {
  // The API key may see other projects; only logs of this compose are served.
  const known = await listDeployments(1000);
  if (!known.some((d) => d.deploymentId === deploymentId)) throw new HttpError(404, "Deployment not found");
  return stripAnsi(await fetchDeploymentLog(deploymentId, tail));
}

export type StackSummary = {
  compose: { name: string; appName: string; status: string; sourceType: string };
  services: ServiceInfo[];
  /** Set when the container list could not be read (the rest is still shown). */
  servicesError: string | null;
  deployments: DeploymentInfo[];
};

export async function getStackSummary(): Promise<StackSummary> {
  const compose = await getCompose();
  const [services, deployments] = await Promise.all([
    listServices(compose).then(
      (list) => ({ list, error: null as string | null }),
      (e) => ({ list: [] as ServiceInfo[], error: errorMessage(e) }),
    ),
    listDeployments(15),
  ]);
  return {
    compose: { name: compose.name, appName: compose.appName, status: compose.composeStatus, sourceType: compose.sourceType },
    services: services.list,
    servicesError: services.error,
    deployments,
  };
}

/* ------------------------------- environment ------------------------------- */

export type EnvListing = { vars: EnvVarView[]; hash: string };

function viewEnv(compose: ComposeInfo): EnvListing {
  const vars = listEnvEntries(compose.env).map((entry) => {
    const secret = isSecretKey(entry.key, entry.value);
    return {
      key: entry.key,
      secret,
      value: secret ? null : entry.value,
      isSet: entry.value !== "",
      duplicate: entry.duplicate,
      critical: criticalReason(entry.key),
      referenced: isReferenced(compose.composeFile, entry.key),
    };
  });
  return { vars, hash: hashOf(compose.env) };
}

/** Every variable of the stack. Values of secret-looking variables are withheld (`value: null`). */
export async function listEnvVars(): Promise<EnvListing> {
  return viewEnv(await getCompose());
}

/** The real value of one variable. Callers must audit this. */
export async function revealEnvVar(key: string): Promise<string> {
  if (!isValidEnvKey(key)) throw new HttpError(400, "Invalid variable name");
  const entry = listEnvEntries((await getCompose()).env).find((e) => e.key === key);
  if (!entry) throw new HttpError(404, `${key} is not set`);
  return entry.value;
}

export type EnvSaveResult = {
  changed: boolean;
  added: string[];
  updated: string[];
  removed: string[];
  hash: string;
};

/**
 * Applies `updates` to the stack's env text (`null` removes a variable). Lines
 * that are not touched, comments included, stay exactly as they are. Containers
 * only see the result after a redeploy.
 */
export async function setEnvVars(updates: Record<string, string | null>, expectedHash?: string): Promise<EnvSaveResult> {
  const keys = Object.keys(updates);
  if (!keys.length) throw new HttpError(400, "No changes to save");
  for (const key of keys) {
    if (!isValidEnvKey(key)) {
      throw new HttpError(400, `"${key}" is not a valid variable name (letters, digits and underscores, not starting with a digit)`);
    }
    const value = updates[key];
    if (value !== null && /[\r\n]/.test(value)) throw new HttpError(400, `${key} must be a single line`);
  }

  const compose = await getCompose();
  if (expectedHash && hashOf(compose.env) !== expectedHash) {
    throw new HttpError(409, "The environment changed in Dokploy since you loaded it. Reload and reapply your edits.");
  }

  const before = new Map(listEnvEntries(compose.env).map((e) => [e.key, e]));
  const added: string[] = [];
  const updated: string[] = [];
  const removed: string[] = [];
  for (const key of keys) {
    const value = updates[key];
    const existing = before.get(key);
    if (value === null) {
      if (existing) removed.push(key);
    } else if (!existing) {
      added.push(key);
    } else if (existing.value !== value || existing.duplicate) {
      updated.push(key);
    }
  }

  const next = updateEnv(compose.env, updates);
  if (!added.length && !updated.length && !removed.length) {
    return { changed: false, added, updated, removed, hash: hashOf(compose.env) };
  }
  await updateComposeEnv(next);
  return { changed: true, added, updated, removed, hash: hashOf(next) };
}

/* ------------------------------- compose file ------------------------------- */

const MAX_COMPOSE_BACKUPS = 50;
const COMPOSE_BACKUP_NAME = /^compose-[0-9TZ-]+\.yml$/;

export type ComposeFileState = {
  text: string;
  hash: string;
  issues: ComposeIssue[];
  services: string[];
  /** "raw" means Dokploy stores the file itself; any other source is overwritten from Git on deploy. */
  sourceType: string;
};

export type ComposeBackupInfo = { name: string; size: number; createdAt: string };

const normalizeCompose = (text: string) => text.replace(/\r\n/g, "\n");

export async function readComposeFile(): Promise<ComposeFileState> {
  const compose = await getCompose();
  const text = normalizeCompose(compose.composeFile);
  const validation = validateCompose(text);
  return { text, hash: hashOf(text), issues: validation.issues, services: validation.services, sourceType: compose.sourceType };
}

async function writeComposeBackup(text: string): Promise<string> {
  const dir = env.yamlBackupDir;
  const name = `compose-${new Date().toISOString().replace(/[:.]/g, "-")}.yml`;
  try {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, name), text, { encoding: "utf8", flag: "wx" });
  } catch (e) {
    // No backup, no save: the previous compose file is the only way back.
    throw new HttpError(500, `Backup to ${dir} failed, nothing was saved: ${errorMessage(e)}`);
  }
  try {
    const names = (await fs.readdir(dir)).filter((n) => COMPOSE_BACKUP_NAME.test(n)).sort();
    await Promise.all(names.slice(0, -MAX_COMPOSE_BACKUPS).map((n) => fs.unlink(path.join(dir, n))));
  } catch {
    /* pruning is best effort */
  }
  return name;
}

export type ComposeSaveResult = { hash: string; backup: string | null; issues: ComposeIssue[]; changed: boolean };

/**
 * Validates, backs up the stored compose file, then replaces it in Dokploy.
 * Nothing running changes until the next deploy.
 */
export async function saveComposeFile(text: string, expectedHash?: string): Promise<ComposeSaveResult> {
  const next = normalizeCompose(text);
  const validation = validateCompose(next);
  if (!validation.ok) {
    throw new HttpError(422, "The compose file is not valid and was not saved", { issues: validation.issues });
  }

  const compose = await getCompose();
  const current = normalizeCompose(compose.composeFile);
  if (expectedHash && hashOf(current) !== expectedHash) {
    throw new HttpError(409, "The compose file changed in Dokploy since you loaded it. Reload and reapply your edit.");
  }
  if (current === next) return { hash: hashOf(current), backup: null, issues: validation.issues, changed: false };

  const backup = current.trim() ? await writeComposeBackup(current) : null;
  await updateComposeFile(next);
  return { hash: hashOf(next), backup, issues: validation.issues, changed: true };
}

export async function listComposeBackups(): Promise<ComposeBackupInfo[]> {
  const dir = env.yamlBackupDir;
  let names: string[];
  try {
    names = (await fs.readdir(dir)).filter((n) => COMPOSE_BACKUP_NAME.test(n));
  } catch {
    return [];
  }
  const infos = await Promise.all(
    names.map(async (name) => {
      const stat = await fs.stat(path.join(dir, name));
      return { name, size: stat.size, createdAt: stat.mtime.toISOString() };
    }),
  );
  return infos.sort((a, b) => b.name.localeCompare(a.name));
}

export async function readComposeBackup(name: string): Promise<string> {
  if (!COMPOSE_BACKUP_NAME.test(name)) throw new HttpError(400, "Invalid backup name");
  try {
    return await fs.readFile(path.join(env.yamlBackupDir, name), "utf8");
  } catch {
    throw new HttpError(404, "Backup not found");
  }
}
