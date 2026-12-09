import { adminRoute, json } from "@/lib/api";
import { readConfig } from "@/lib/config-file";
import { readEndpoints } from "@/lib/config-schema";
import { HttpError } from "@/lib/errors";
import { fetchCatalog, type Catalog } from "@/lib/models-catalog";

const TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; catalog: Catalog }>();

/**
 * GET /api/models/catalog?endpoint=<custom endpoint name>[&refresh=1]
 * The endpoint is looked up in librechat.yaml on disk, so the browser can only
 * ask about endpoints the file defines and never supplies a URL or a key itself.
 */
export const GET = adminRoute(async (req) => {
  const name = req.nextUrl.searchParams.get("endpoint")?.trim() ?? "";
  if (!name) throw new HttpError(400, "endpoint is required");

  const file = await readConfig();
  let endpoints;
  try {
    endpoints = file.exists ? readEndpoints(file.text) : [];
  } catch {
    throw new HttpError(422, "librechat.yaml does not parse; fix it before listing models");
  }
  const endpoint = endpoints.find((e) => e.name.trim().toLowerCase() === name.toLowerCase());
  if (!endpoint) throw new HttpError(404, `No custom endpoint named "${name}" in librechat.yaml`);

  const key = JSON.stringify([endpoint.name, endpoint.baseURL, endpoint.apiKey]);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS && req.nextUrl.searchParams.get("refresh") !== "1") {
    return json({ ...hit.catalog, cached: true });
  }
  const catalog = await fetchCatalog(endpoint);
  cache.set(key, { at: Date.now(), catalog });
  return json({ ...catalog, cached: false });
});
