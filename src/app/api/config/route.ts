import { z } from "zod";
import { adminRoute, audit, json, readBody } from "@/lib/api";
import { listBackups, readConfig, saveConfig } from "@/lib/config-file";
import { balanceConfigOf, validateConfig } from "@/lib/config-schema";

export const GET = adminRoute(async () => {
  const [file, backups] = await Promise.all([readConfig(), listBackups()]);
  const validation = file.exists ? validateConfig(file.text) : null;
  return json({
    ...file,
    issues: validation?.issues ?? [],
    balance: balanceConfigOf(validation?.parsed ?? null),
    backups,
  });
});

const Body = z.object({
  text: z.string().max(2_000_000),
  /** Hash of the version the editor loaded; rejects the save if the file changed since. */
  expectedHash: z.string().optional(),
});

export const PUT = adminRoute(async (req, _ctx, admin) => {
  const body = await readBody(req, Body);
  const result = await saveConfig(body.text, body.expectedHash);
  if (result.changed) audit(admin, "config.save", { backup: result.backup });
  return json(result);
});
