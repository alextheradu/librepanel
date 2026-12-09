import { z } from "zod";
import { adminRoute, audit, json, readBody } from "@/lib/api";
import { findDocuments, insertDocument } from "@/lib/dbbrowser";

type Ctx = RouteContext<"/api/db/[collection]">;

export const GET = adminRoute<Ctx>(async (req, ctx) => {
  const { collection } = await ctx.params;
  const params = req.nextUrl.searchParams;
  const page = await findDocuments(collection, {
    filter: params.get("filter"),
    sort: params.get("sort"),
    skip: Number(params.get("skip")) || undefined,
    limit: Number(params.get("limit")) || undefined,
  });
  // The list only needs ids and one-line previews; a document is fetched in full when opened.
  return json({ ...page, documents: undefined });
});

const InsertBody = z.object({
  /** The new document as Extended JSON text. */
  document: z.string().min(2).max(2_000_000),
});

export const POST = adminRoute<Ctx>(async (req, ctx, admin) => {
  const { collection } = await ctx.params;
  const body = await readBody(req, InsertBody);
  const result = await insertDocument(collection, body.document);
  audit(admin, "db.insert", { collection, id: result.id });
  return json(result, 201);
});
