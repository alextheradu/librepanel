import { NextResponse, type NextRequest } from "next/server";
import { sessionCookieName, verifySessionToken } from "@/lib/session";

/**
 * Optimistic gate: bounces requests without a validly signed session cookie.
 * Real authorization (role, account still exists) happens in every route handler.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const session = verifySessionToken(
    request.cookies.get(sessionCookieName())?.value,
    process.env.PANEL_SESSION_SECRET,
  );

  // The app icon is shown on the sign-in page, before there is a session.
  if (pathname === "/api/health" || pathname === "/api/auth/login" || pathname === "/icon.svg") {
    return NextResponse.next();
  }

  if (pathname === "/login") {
    return session ? NextResponse.redirect(new URL("/", request.url)) : NextResponse.next();
  }

  if (!session) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Not signed in" }, { status: 401 });
    }
    return NextResponse.redirect(new URL("/login", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
