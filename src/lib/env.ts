import path from "node:path";
import { HttpError } from "./errors";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new HttpError(500, `${name} is not set on the panel service`);
  return value;
}

/** Lazy getters so a missing optional integration only fails the feature that needs it. */
export const env = {
  get mongoUri() {
    return required("MONGO_URI");
  },
  get sessionSecret() {
    const secret = required("PANEL_SESSION_SECRET");
    if (secret.length < 32) {
      throw new HttpError(500, "PANEL_SESSION_SECRET must be at least 32 characters");
    }
    return secret;
  },
  get yamlPath() {
    return required("LIBRECHAT_YAML_PATH");
  },
  /** Backups live next to the config unless overridden (the directory must be writable). */
  get yamlBackupDir() {
    return process.env.LIBRECHAT_YAML_BACKUP_DIR || path.join(path.dirname(this.yamlPath), "backups");
  },
  get dokployConfigured() {
    return Boolean(
      process.env.DOKPLOY_URL && process.env.DOKPLOY_API_KEY && process.env.DOKPLOY_COMPOSE_ID,
    );
  },
  get dokployUrl() {
    return required("DOKPLOY_URL").replace(/\/+$/, "").replace(/\/api$/, "");
  },
  get dokployApiKey() {
    return required("DOKPLOY_API_KEY");
  },
  get dokployComposeId() {
    return required("DOKPLOY_COMPOSE_ID");
  },
  get aiConfigured() {
    return Boolean(process.env.AI_GATEWAY_API_KEY);
  },
  get aiModel() {
    return process.env.AI_MODEL || "moonshotai/kimi-k3";
  },
  /** Public URL of LibreChat itself, used to print OAuth redirect URIs. */
  get librechatUrl() {
    return (process.env.LIBRECHAT_URL || "").replace(/\/+$/, "");
  },
  get isProduction() {
    return process.env.NODE_ENV === "production";
  },
};
