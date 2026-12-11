import { NextResponse, type NextRequest } from "next/server";
import {
  buildSafePublicUrl,
  SESSION_COOKIE_NAME,
  verifySameOriginRequest,
  verifySessionToken,
} from "./lib/auth";

const PUBLIC_PATHS = new Set(["/login", "/api/auth/login", "/api/auth/logout", "/api/health"]);
const SAFE_HTTP_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith("/api/") && !SAFE_HTTP_METHODS.has(request.method)) {
    const requireOriginHeader = pathname !== "/api/auth/login";
    if (!verifySameOriginRequest(request, { requireOriginHeader })) {
      return NextResponse.json(
        { error: "Forbidden: cross-origin request blocked." },
        { status: 403 }
      );
    }
  }

  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(token);

  if (PUBLIC_PATHS.has(pathname)) {
    if (session && pathname === "/login") {
      return NextResponse.redirect(buildSafePublicUrl(request, "/"));
    }
    return NextResponse.next();
  }

  if (!session) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.redirect(buildSafePublicUrl(request, "/login"));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|icon\\.svg|apple-icon\\.png|login-previews/).*)",
  ],
};
