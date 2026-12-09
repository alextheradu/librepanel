import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { balanceConfigOf, validateConfig, type BalanceConfig, type ConfigIssue } from "./config-schema";
import { env } from "./env";
import { HttpError, errorMessage } from "./errors";

const MAX_BACKUPS = 50;
const BACKUP_NAME = /^librechat-[0-9TZ-]+\.yaml$/;

export type ConfigFile = { text: string; hash: string; modifiedAt: string | null; exists: boolean };
export type BackupInfo = { name: string; size: number; createdAt: string };

const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");

export async function readConfig(): Promise<ConfigFile> {
  const file = env.yamlPath;
  try {
    const [text, stat] = await Promise.all([fs.readFile(file, "utf8"), fs.stat(file)]);
    return { text, hash: hashOf(text), modifiedAt: stat.mtime.toISOString(), exists: true };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return { text: "", hash: hashOf(""), modifiedAt: null, exists: false };
    }
    throw new HttpError(500, `Cannot read ${file}: ${errorMessage(e)}`);
  }
}

export async function getBalanceConfig(): Promise<BalanceConfig> {
  const { text, exists } = await readConfig();
  if (!exists) return balanceConfigOf(null);
  return balanceConfigOf(validateConfig(text).parsed);
}

async function writeBackup(text: string): Promise<string> {
  const dir = env.yamlBackupDir;
  const name = `librechat-${new Date().toISOString().replace(/[:.]/g, "-")}.yaml`;
  try {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, name), text, { encoding: "utf8", flag: "wx" });
  } catch (e) {
    // No backup, no save: a bad config with nothing to roll back to is the failure to avoid.
    throw new HttpError(500, `Backup to ${dir} failed, nothing was saved: ${errorMessage(e)}`);
  }
  // Pruning is best effort.
  try {
    const names = (await fs.readdir(dir)).filter((n) => BACKUP_NAME.test(n)).sort();
    await Promise.all(names.slice(0, -MAX_BACKUPS).map((n) => fs.unlink(path.join(dir, n))));
  } catch {
    /* ignore */
  }
  return name;
}

export type SaveResult = { hash: string; backup: string | null; issues: ConfigIssue[]; changed: boolean };

/**
 * Validates, backs up the current file, then writes in place. The write must not
 * replace the file via rename: the path is a single-file bind mount shared with
 * the LibreChat container, and a rename would detach the two.
 */
export async function saveConfig(text: string, expectedHash?: string): Promise<SaveResult> {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\n*$/, "\n");
  const validation = validateConfig(normalized);
  if (!validation.ok) {
    throw new HttpError(422, "The config is not valid and was not saved", { issues: validation.issues });
  }

  const current = await readConfig();
  if (expectedHash && current.hash !== expectedHash) {
    throw new HttpError(409, "The file changed on disk since you loaded it. Reload and reapply your edit.");
  }
  if (current.exists && current.text === normalized) {
    return { hash: current.hash, backup: null, issues: validation.issues, changed: false };
  }

  const backup = current.exists ? await writeBackup(current.text) : null;
  try {
    await fs.writeFile(env.yamlPath, normalized, "utf8");
  } catch (e) {
    throw new HttpError(500, `Cannot write ${env.yamlPath}: ${errorMessage(e)}`);
  }
  return { hash: hashOf(normalized), backup, issues: validation.issues, changed: true };
}

export async function listBackups(): Promise<BackupInfo[]> {
  const dir = env.yamlBackupDir;
  let names: string[];
  try {
    names = (await fs.readdir(dir)).filter((n) => BACKUP_NAME.test(n));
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

export async function readBackup(name: string): Promise<string> {
  if (!BACKUP_NAME.test(name)) throw new HttpError(400, "Invalid backup name");
  try {
    return await fs.readFile(path.join(env.yamlBackupDir, name), "utf8");
  } catch {
    throw new HttpError(404, "Backup not found");
  }
}
