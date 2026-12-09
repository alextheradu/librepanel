import { env } from "./env";
import { HttpError, errorMessage } from "./errors";

/**
 * Dokploy REST API (tRPC procedures exposed as /api/<router>.<procedure>).
 * Auth is the `x-api-key` header; GET takes query params, POST a plain JSON body.
 * https://docs.dokploy.com/docs/api
 */

export type ComposeInfo = {
  composeId: string;
  name: string;
  appName: string;
  env: string;
  composeFile: string;
  sourceType: string;
  composeStatus: string;
};

export type DeploymentInfo = {
  deploymentId: string;
  title: string;
  description: string | null;
  status: string;
  createdAt: string | null;
  finishedAt: string | null;
  errorMessage: string | null;
};

async function call<T>(
  method: "GET" | "POST",
  procedure: string,
  payload: Record<string, unknown>,
  timeoutMs = 20_000,
): Promise<T> {
  const url = new URL(`${env.dokployUrl}/api/${procedure}`);
  const init: RequestInit = {
    method,
    headers: { "x-api-key": env.dokployApiKey, accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  };
  if (method === "GET") {
    for (const [k, v] of Object.entries(payload)) url.searchParams.set(k, String(v));
  } else {
    (init.headers as Record<string, string>)["content-type"] = "application/json";
    init.body = JSON.stringify(payload);
  }

  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    throw new HttpError(502, `Cannot reach Dokploy at ${env.dokployUrl}: ${errorMessage(e)}`);
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const message =
      (body && typeof body === "object" && "message" in body && String((body as { message: unknown }).message)) ||
      (typeof body === "string" && body.slice(0, 200)) ||
      res.statusText;
    const hint = res.status === 401 || res.status === 403 ? " (check DOKPLOY_API_KEY)" : "";
    throw new HttpError(502, `Dokploy ${procedure} failed with ${res.status}: ${message}${hint}`);
  }
  return body as T;
}

export async function getCompose(): Promise<ComposeInfo> {
  const c = await call<Record<string, unknown>>("GET", "compose.one", { composeId: env.dokployComposeId });
  return {
    composeId: String(c.composeId ?? env.dokployComposeId),
    name: String(c.name ?? ""),
    appName: String(c.appName ?? ""),
    env: typeof c.env === "string" ? c.env : "",
    composeFile: typeof c.composeFile === "string" ? c.composeFile : "",
    sourceType: String(c.sourceType ?? ""),
    composeStatus: String(c.composeStatus ?? "unknown"),
  };
}

/** Replaces the compose service's whole environment block. */
export async function updateComposeEnv(envText: string): Promise<void> {
  await call("POST", "compose.update", { composeId: env.dokployComposeId, env: envText });
}

/** Queues a deployment; Dokploy runs it in the background. */
export async function deployCompose(title: string, description = ""): Promise<void> {
  await call("POST", "compose.deploy", { composeId: env.dokployComposeId, title, description });
}

export async function listDeployments(limit = 10): Promise<DeploymentInfo[]> {
  const rows = await call<Array<Record<string, unknown>>>("GET", "deployment.allByCompose", {
    composeId: env.dokployComposeId,
  });
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  return (Array.isArray(rows) ? rows : [])
    .map((d) => ({
      deploymentId: String(d.deploymentId ?? ""),
      title: String(d.title ?? ""),
      description: str(d.description),
      status: String(d.status ?? "unknown"),
      createdAt: str(d.createdAt),
      finishedAt: str(d.finishedAt),
      errorMessage: str(d.errorMessage),
    }))
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
    .slice(0, limit);
}

/* ------------------------------ stack control ------------------------------ */

export type ContainerInfo = { containerId: string; name: string; state: string; status: string };

export type ContainerDetails = {
  service: string | null;
  image: string | null;
  startedAt: string | null;
  health: string | null;
  restartCount: number | null;
};

/** Container ids as Dokploy accepts them; checked here so a bad id fails with a clear message. */
const CONTAINER_ID = /^[a-zA-Z0-9.\-_]+$/;

function assertContainerId(containerId: string) {
  if (!CONTAINER_ID.test(containerId)) throw new HttpError(400, "Invalid container id");
}

/** Replaces the stored compose file. Takes effect on the next deploy. */
export async function updateComposeFile(composeFile: string): Promise<void> {
  await call("POST", "compose.update", { composeId: env.dokployComposeId, composeFile });
}

/** Containers of a compose project (`docker ps -a` filtered by the compose project label). */
export async function listContainers(appName: string): Promise<ContainerInfo[]> {
  const rows = await call<Array<Record<string, unknown>>>("GET", "docker.getContainersByAppNameMatch", {
    appType: "docker-compose",
    appName,
  });
  return (Array.isArray(rows) ? rows : [])
    .map((c) => ({
      containerId: String(c.containerId ?? ""),
      name: String(c.name ?? ""),
      state: String(c.state ?? "unknown"),
      status: String(c.status ?? ""),
    }))
    .filter((c) => CONTAINER_ID.test(c.containerId));
}

/**
 * A few fields of `docker inspect`. The full document holds the container's
 * environment (every secret of the service), so it never leaves this function.
 */
export async function inspectContainer(containerId: string): Promise<ContainerDetails> {
  assertContainerId(containerId);
  const raw = await call<Record<string, unknown> | null>("GET", "docker.getConfig", { containerId });
  const rec = (v: unknown): Record<string, unknown> =>
    typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  const state = rec(rec(raw).State);
  const config = rec(rec(raw).Config);
  const startedAt = str(state.StartedAt);
  return {
    service: str(rec(config.Labels)["com.docker.compose.service"]),
    image: str(config.Image),
    // Docker reports year 0001 for a container that never started.
    startedAt: startedAt && !startedAt.startsWith("0001-") ? startedAt : null,
    health: str(rec(state.Health).Status),
    restartCount: typeof rec(raw).RestartCount === "number" ? (rec(raw).RestartCount as number) : null,
  };
}

/** `docker container restart|start|stop <id>` on the Dokploy host. */
export async function containerAction(containerId: string, action: "restart" | "start" | "stop"): Promise<void> {
  assertContainerId(containerId);
  await call("POST", `docker.${action}Container`, { containerId }, 90_000);
}

/** `docker compose stop|start` for the whole project. */
export async function composeAction(action: "start" | "stop"): Promise<void> {
  await call("POST", `compose.${action}`, { composeId: env.dokployComposeId }, 180_000);
}

/** Last `tail` lines of a deployment's build log. */
export async function readDeploymentLog(deploymentId: string, tail: number): Promise<string> {
  const log = await call<unknown>("GET", "deployment.readLogs", { deploymentId, tail }, 30_000);
  return typeof log === "string" ? log : "";
}

/** Last `tail` lines of a container's output; `since` is "all" or a span such as "15m". */
export async function readContainerLog(containerId: string, tail: number, since = "all"): Promise<string> {
  assertContainerId(containerId);
  const log = await call<unknown>(
    "GET",
    "compose.readLogs",
    { composeId: env.dokployComposeId, containerId, tail, since },
    30_000,
  );
  return typeof log === "string" ? log : "";
}
