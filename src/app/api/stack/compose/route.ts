import { z } from "zod";
import { adminRoute, audit, json, readBody } from "@/lib/api";
import { listComposeBackups, readComposeFile, saveComposeFile } from "@/lib/stack";

export const GET = adminRoute(async () => {
  const [file, backups] = await Promise.all([readComposeFile(), listComposeBackups()]);
  return json({ ...file, backups });
});

const Body = z.object({
  text: z.string().max(1_000_000),
  /** Hash of the version the editor loaded; rejects the save if Dokploy's copy changed since. */
  expectedHash: z.string().optional(),
});

export const PUT = adminRoute(async (req, _ctx, admin) => {
  const body = await readBody(req, Body);
  const result = await saveComposeFile(body.text, body.expectedHash);
  if (result.changed) audit(admin, "stack.compose.save", { backup: result.backup });
  return json(result);
});
