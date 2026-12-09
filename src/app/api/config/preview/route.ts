import { z } from "zod";
import { adminRoute, json, readBody } from "@/lib/api";
import { readConfig } from "@/lib/config-file";
import { validateConfig } from "@/lib/config-schema";
import { errorMessage } from "@/lib/errors";
import { applyEdits } from "@/lib/redact";

const Body = z.object({
  edits: z.array(z.object({ oldText: z.string(), newText: z.string() })).min(1).max(50),
});

/**
 * Dry run of an assistant-proposed edit: returns the before/after text so the
 * admin reviews a real diff before approving. Nothing is written.
 */
export const POST = adminRoute(async (req) => {
  const { edits } = await readBody(req, Body);
  const file = await readConfig();
  try {
    const after = applyEdits(file.text, edits).replace(/\n*$/, "\n");
    const validation = validateConfig(after);
    return json({ ok: validation.ok, before: file.text, after, issues: validation.issues, error: null });
  } catch (e) {
    return json({ ok: false, before: file.text, after: null, issues: [], error: errorMessage(e) });
  }
});
