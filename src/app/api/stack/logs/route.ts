import { adminRoute, audit, json } from "@/lib/api";
import { HttpError } from "@/lib/errors";
import { readServiceLog } from "@/lib/stack";

const SINCE = /^(all|\d{1,4}[smhd])$/;

export const GET = adminRoute(async (req, _ctx, admin) => {
  const params = req.nextUrl.searchParams;
  const service = params.get("service") ?? "";
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(service)) throw new HttpError(400, "Invalid service name");
  const tail = Number(params.get("tail") ?? 200);
  if (!Number.isInteger(tail) || tail < 1 || tail > 5000) throw new HttpError(400, "tail must be between 1 and 5000");
  const since = params.get("since") ?? "all";
  if (!SINCE.test(since)) throw new HttpError(400, "since must be \"all\" or a span such as 15m, 2h, 1d");
  const result = await readServiceLog(service, tail, since);
  // Container logs can hold user data and whatever a service prints at startup.
  audit(admin, "stack.logs", { service, tail });
  return json(result);
});
