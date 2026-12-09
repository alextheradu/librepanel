/** Liveness probe for the container healthcheck. Deliberately touches nothing. */
export function GET() {
  return Response.json({ ok: true });
}
