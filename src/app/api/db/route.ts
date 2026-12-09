import { adminRoute, json } from "@/lib/api";
import { listCollections } from "@/lib/dbbrowser";

export const GET = adminRoute(async () => json(await listCollections()));
