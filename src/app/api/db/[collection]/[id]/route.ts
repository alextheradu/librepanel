import { z } from "zod";
import { adminRoute, audit, json, readBody } from "@/lib/api";
import { deleteDocument, getDocument, updateDocument } from "@/lib/dbbrowser";

type Ctx = RouteContext<"/api/db/[collection]/[id]">;

export const GET = adminRoute<Ctx>(async (_req, ctx) => {
  const { collection, id } = await ctx.params;
  return json(await getDocument(collection, id));
});

const UpdateBody = z.object({
  /** The edited document as Extended JSON text. */
  document: z.string().min(2).max(2_000_000),
  /** Etag of the version the editor loaded; rejects the save if the document changed since. */
  etag: z.string().max(64).optional(),
});

export const PUT = adminRoute<Ctx>(async (req, ctx, admin) => {
  const { collection, id } = await ctx.params;
  const body = await readBody(req, UpdateBody);
  const result = await updateDocument(collection, id, body.document, body.etag);
  // Field names only: document contents never go to the log.
  if (result.changed.length) audit(admin, "db.update", { collection, id: result.id, fields: result.changed });
  return json(result);
});

export const DELETE = adminRoute<Ctx>(async (_req, ctx, admin) => {
  const { collection, id } = await ctx.params;
  const result = await deleteDocument(collection, id);
  audit(admin, "db.delete", { collection, id: result.id });
  return json(result);
});
