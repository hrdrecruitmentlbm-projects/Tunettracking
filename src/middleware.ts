import { NextRequest, NextResponse } from "next/server";
import { verifySessionToken } from "@/lib/auth";

const SESSION_COOKIE_NAME = "tutrack-session";

const PUBLIC_API_ROUTES = [
  "/api/auth/login",
  "/api/auth/logout",
  "/api/telegram/webhook",
  "/api/cleanup",
  "/api/export/attendance",
  "/api/webhooks/supabase/notifications",
  "/api/tasks/overdue-check",
  "/api/attendance/reminders/trigger",
];

function isPublicRoute(pathname: string): boolean {
  return PUBLIC_API_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`)
  );
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isPublicRoute(pathname)) {
    return NextResponse.next();
  }

  if (!pathname.startsWith("/api/")) {
    return NextResponse.next();
  }

  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = token ? verifySessionToken(token) : null;

  if (!session) {
    return NextResponse.json(
      { error: "Authentication required" },
      { status: 401 }
    );
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-user-id", session.userId);
  requestHeaders.set("x-user-role", session.role);
  requestHeaders.set("x-user-name", session.name);

  return NextResponse.next({
    request: { headers: requestHeaders },
  });
}

export const config = {
  // Node.js runtime so verifySessionToken() can use the Node `crypto` module.
  // The default Edge runtime cannot load it, which 500s every protected API
  // route (e.g. /api/version) with "The edge runtime does not support...".
  runtime: "nodejs",
  matcher: ["/api/:path*"],
};
