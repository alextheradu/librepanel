import { readConfig } from "./config-file";
import { balanceConfigOf, validateConfig } from "./config-schema";
import { getCompose, listDeployments } from "./dokploy";
import { env } from "./env";
import { parseEnv } from "./envfile";
import { errorMessage } from "./errors";

export type AttentionItem = {
  id: string;
  tone: "danger" | "warn" | "neutral";
  title: string;
  detail: string;
  /** Page where the admin can deal with it. */
  href: string;
  linkLabel: string;
};

const isTrue = (v: string | undefined) => /^(true|1|yes|on)$/i.test((v ?? "").trim());

/** Pure part: turns what the panel can observe into a short list of things worth acting on. */
export function buildAttention(input: {
  config: { exists: boolean; errors: number; balanceEnabled: boolean; modifiedAt: string | null } | null;
  /** Stack env values, or null when Dokploy is not configured or not reachable. */
  stackEnv: Map<string, string> | null;
  dokployError: string | null;
  lastDeployment: { status: string; title: string } | null;
  /** When the librechat container last started, if known. */
  librechatStartedAt: string | null;
  /** Container state per service, or null when it could not be read. */
  services?: Array<{ service: string; state: string; restartCount: number | null }> | null;
}): AttentionItem[] {
  const items: AttentionItem[] = [];
  const { config, stackEnv } = input;

  if (config && !config.exists) {
    items.push({
      id: "config-missing",
      tone: "danger",
      title: "librechat.yaml was not found",
      detail: "The panel cannot read the config file at LIBRECHAT_YAML_PATH. Check the volume mount of the admin-panel service.",
      href: "/stack",
      linkLabel: "Open stack",
    });
  } else if (config && config.errors > 0) {
    items.push({
      id: "config-invalid",
      tone: "danger",
      title: "librechat.yaml has errors",
      detail: `${config.errors} problem${config.errors === 1 ? "" : "s"} that can stop LibreChat from starting on its next restart.`,
      href: "/config",
      linkLabel: "Fix config",
    });
  }

  for (const s of input.services ?? []) {
    if (s.state === "running") continue;
    const looping = s.state === "restarting";
    items.push({
      id: `service-down:${s.service}`,
      tone: s.service === "librechat" || s.service === "mongodb" ? "danger" : "warn",
      title: looping ? `Service ${s.service} keeps restarting` : `Service ${s.service} is not running`,
      detail: looping
        ? `It has crashed and restarted${s.restartCount ? ` ${s.restartCount} times` : ""}. Its log on the Stack page shows why.`
        : `Its container is ${s.state}. Features that depend on it will fail until it is started.`,
      href: "/stack",
      linkLabel: "Open stack",
    });
  }

  if (input.lastDeployment?.status === "error") {
    items.push({
      id: "deploy-failed",
      tone: "danger",
      title: "The last deployment failed",
      detail: `"${input.lastDeployment.title}" did not finish. The stack may be running an older version.`,
      href: "/stack",
      linkLabel: "See the log",
    });
  }

  if (
    config?.exists &&
    config.modifiedAt &&
    input.librechatStartedAt &&
    new Date(config.modifiedAt).getTime() > new Date(input.librechatStartedAt).getTime() + 1000
  ) {
    items.push({
      id: "restart-needed",
      tone: "warn",
      title: "Config changes are waiting for a restart",
      detail: "librechat.yaml was saved after LibreChat last started, so LibreChat is still running the old settings.",
      href: "/stack",
      linkLabel: "Restart LibreChat",
    });
  }

  const openSignup = stackEnv ? isTrue(stackEnv.get("ALLOW_REGISTRATION")) : false;
  if (openSignup && config?.exists && !config.balanceEnabled) {
    items.push({
      id: "open-signup-no-cap",
      tone: "warn",
      title: "Anyone can sign up and spending is not capped",
      detail: "Registration is open and balances are off, so a new account can use your API keys without a limit.",
      href: "/settings",
      linkLabel: "Turn on balances",
    });
  } else if (config?.exists && !config.balanceEnabled) {
    items.push({
      id: "balance-off",
      tone: "neutral",
      title: "Balances are off",
      detail: "LibreChat ignores user balances until balance is enabled.",
      href: "/settings",
      linkLabel: "Open settings",
    });
  }

  if (stackEnv && !isTrue(stackEnv.get("BAN_VIOLATIONS"))) {
    items.push({
      id: "bans-off",
      tone: "neutral",
      title: "Bans are not enforced",
      detail: "Banning a user here has no effect until BAN_VIOLATIONS is true on the librechat service.",
      href: "/auth",
      linkLabel: "Sign-in settings",
    });
  }

  if (input.dokployError) {
    items.push({
      id: "dokploy-unreachable",
      tone: "warn",
      title: "Dokploy is not reachable",
      detail: input.dokployError,
      href: "/stack",
      linkLabel: "Open stack",
    });
  }

  return items;
}

export async function getAttention(
  listServices: () => Promise<Array<{ service: string; state: string; startedAt: string | null; restartCount: number | null }>>,
): Promise<AttentionItem[]> {
  const configP = readConfig()
    .then((file) => {
      if (!file.exists) return { exists: false, errors: 0, balanceEnabled: false, modifiedAt: null };
      const v = validateConfig(file.text);
      return {
        exists: true,
        errors: v.issues.filter((i) => i.level === "error").length,
        balanceEnabled: balanceConfigOf(v.parsed).enabled,
        modifiedAt: file.modifiedAt,
      };
    })
    .catch(() => null);

  let stackEnv: Map<string, string> | null = null;
  let dokployError: string | null = null;
  let lastDeployment: { status: string; title: string } | null = null;
  let startedAt: string | null = null;
  let services: Awaited<ReturnType<typeof listServices>> | null = null;
  if (env.dokployConfigured) {
    const [compose, deployments, listed] = await Promise.allSettled([getCompose(), listDeployments(1), listServices()]);
    if (compose.status === "fulfilled") stackEnv = parseEnv(compose.value.env);
    else dokployError = errorMessage(compose.reason);
    if (deployments.status === "fulfilled" && deployments.value[0]) {
      lastDeployment = { status: deployments.value[0].status, title: deployments.value[0].title };
    }
    if (listed.status === "fulfilled") {
      services = listed.value;
      startedAt = services.find((s) => s.service === "librechat")?.startedAt ?? null;
    }
  }

  return buildAttention({
    config: await configP,
    stackEnv,
    dokployError,
    lastDeployment,
    librechatStartedAt: startedAt,
    services,
  });
}
