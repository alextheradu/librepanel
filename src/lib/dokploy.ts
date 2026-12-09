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

async function call<T>(method: "GET" | "POST", procedure: string, payload: Record<string, unknown>): Promise<T> {
  const url = new URL(`${env.dokployUrl}/api/${procedure}`);
  const init: RequestInit = {
    method,
    headers: { "x-api-key": env.dokployApiKey, accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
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
