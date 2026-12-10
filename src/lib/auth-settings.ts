import { getCompose, updateComposeEnv } from "./dokploy";
import { env } from "./env";
import { parseEnv, updateEnv } from "./envfile";
import { HttpError } from "./errors";

/**
 * Login/OAuth settings are plain env vars on the librechat service. They are
 * stored in the Dokploy compose environment and only reach the container if
 * the compose file passes them through (`- GOOGLE_CLIENT_ID=${GOOGLE_CLIENT_ID}`).
 */

export type SettingKind = "boolean" | "text" | "secret";

export type SettingDef = {
  key: string;
  label: string;
  kind: SettingKind;
  /** Value to suggest when the variable is unset. */
  suggested?: string;
  help?: string;
};

export type SettingGroup = { id: string; title: string; description: string; callbackPath?: string; settings: SettingDef[] };

const oauth = (id: string, title: string, prefix: string, consoleHint: string): SettingGroup => ({
  id,
  title,
  description: consoleHint,
  callbackPath: `/oauth/${id}/callback`,
  settings: [
    { key: `${prefix}_CLIENT_ID`, label: "Client ID", kind: "text" },
    { key: `${prefix}_CLIENT_SECRET`, label: "Client secret", kind: "secret" },
    {
      key: `${prefix}_CALLBACK_URL`,
      label: "Callback path",
      kind: "text",
      suggested: `/oauth/${id}/callback`,
      help: "Path on the LibreChat domain. Keep the default unless you know you need another.",
    },
  ],
});

export const SETTING_GROUPS: SettingGroup[] = [
  {
    id: "general",
    title: "Sign-in options",
    description: "Which ways of signing in and registering LibreChat offers.",
    settings: [
      { key: "ALLOW_EMAIL_LOGIN", label: "Email + password login", kind: "boolean" },
      { key: "ALLOW_REGISTRATION", label: "Open email registration", kind: "boolean" },
      { key: "ALLOW_SOCIAL_LOGIN", label: "Social login buttons", kind: "boolean", help: "Required for any OAuth provider below." },
      {
        key: "ALLOW_SOCIAL_REGISTRATION",
        label: "New accounts via social login",
        kind: "boolean",
        help: "Off: only people who already have an account can use a social login, and only when that account's sign-in method is the same provider (Users, Edit profile, Signs in with). An account created with a password is refused until it is switched.",
      },
    ],
  },
  oauth("google", "Google", "GOOGLE", "OAuth client from Google Cloud Console → APIs & Services → Credentials."),
  oauth("github", "GitHub", "GITHUB", "OAuth app from GitHub → Settings → Developer settings."),
  oauth("discord", "Discord", "DISCORD", "Application from the Discord Developer Portal → OAuth2."),
  {
    id: "moderation",
    title: "Bans",
    description: "LibreChat only enforces bans (including ones set from this panel) while BAN_VIOLATIONS is on.",
    settings: [
      { key: "BAN_VIOLATIONS", label: "Enforce bans", kind: "boolean" },
      {
        key: "BAN_DURATION",
        label: "Default ban duration (ms)",
        kind: "text",
        suggested: "7200000",
        help: "Must be greater than 0 or ban checks are skipped. Default is 2 hours.",
      },
    ],
  },
];

const DEFS = new Map(SETTING_GROUPS.flatMap((g) => g.settings.map((s) => [s.key, s] as const)));

export type SettingState = SettingDef & {
  isSet: boolean;
  /** Current value; always empty for secrets, which are write-only. */
  value: string;
  /** Whether the compose file references the variable; null when the file is not available. */
  passedThrough: boolean | null;
};

export type AuthSettings = {
  librechatUrl: string;
  compose: { name: string; status: string; sourceType: string };
  groups: Array<Omit<SettingGroup, "settings"> & { settings: SettingState[] }>;
};

export async function readAuthSettings(): Promise<AuthSettings> {
  const compose = await getCompose();
  const values = parseEnv(compose.env);
  const file = compose.composeFile;
  const librechatUrl = env.librechatUrl || (values.get("DOMAIN_SERVER") ?? "").replace(/\/+$/, "");

  return {
    librechatUrl,
    compose: { name: compose.name, status: compose.composeStatus, sourceType: compose.sourceType },
    groups: SETTING_GROUPS.map((group) => ({
      ...group,
      settings: group.settings.map((def) => {
        const current = values.get(def.key);
        return {
          ...def,
          isSet: current !== undefined && current !== "",
          value: def.kind === "secret" ? "" : (current ?? ""),
          passedThrough: file ? new RegExp(`\\b${def.key}\\b`).test(file) : null,
        };
      }),
    })),
  };
}

/** `null` removes a variable. Only known keys are accepted. */
export async function updateAuthSettings(updates: Record<string, string | null>) {
  const keys = Object.keys(updates);
  if (!keys.length) throw new HttpError(400, "No changes to save");
  for (const key of keys) {
    const def = DEFS.get(key);
    if (!def) throw new HttpError(400, `${key} is not a setting this panel manages`);
    const value = updates[key];
    if (value === null) continue;
    if (/[\r\n]/.test(value)) throw new HttpError(400, `${key} must be a single line`);
    if (def.kind === "boolean" && value !== "true" && value !== "false") {
      throw new HttpError(400, `${key} must be true or false`);
    }
  }
  const compose = await getCompose();
  const next = updateEnv(compose.env, updates);
  if (next === compose.env || next === `${compose.env}\n`) return { changed: false, keys };
  await updateComposeEnv(next);
  return { changed: true, keys };
}
