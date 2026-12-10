import { NextResponse, type NextRequest } from "next/server";
import {
  isJsonContentType,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  shouldUseSecureCookie,
  signSessionToken,
  verifyCredentials,
  verifySameOriginRequest,
} from "@/lib/auth";
import { getAdminCredentials } from "@/lib/env";
import {
  checkLoginRateLimit,
  clearFailedLogins,
  getClientIp,
  recordFailedLogin,
} from "@/lib/rate-limit";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest) {
  try {
    if (!verifySameOriginRequest(request, { requireOriginHeader: false })) {
      return NextResponse.json(
        { error: "Forbidden: cross-origin request blocked." },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    if (!isJsonContentType(request)) {
      return NextResponse.json(
        { error: "Content-Type must be application/json." },
        { status: 415, headers: NO_STORE_HEADERS }
      );
    }

    const clientIp = getClientIp(request);
    const rateLimit = checkLoginRateLimit(clientIp);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many failed login attempts. Please try again later." },
        {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            "Retry-After": String(rateLimit.retryAfterSeconds),
          },
        }
      );
    }

    if (!getAdminCredentials()) {
      console.error("Login attempted before ADMIN_USERNAME/ADMIN_PASSWORD were configured.");
      return NextResponse.json(
        { error: "Authentication service unavailable." },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      username?: unknown;
      password?: unknown;
    } | null;

    const username = typeof body?.username === "string" ? body.username : "";
    const password = typeof body?.password === "string" ? body.password : "";

    if (!username || !password || !verifyCredentials(username, password)) {
      recordFailedLogin(clientIp);
      await new Promise((resolve) => setTimeout(resolve, 250));
      return NextResponse.json(
        { error: "Invalid username or password." },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    clearFailedLogins(clientIp);
    const token = await signSessionToken(username);
    const response = NextResponse.json(
      { ok: true, username },
      { headers: NO_STORE_HEADERS }
    );

    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: shouldUseSecureCookie(request),
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });

    return response;
  } catch (err) {
    console.error("Authentication error:", err);
    return NextResponse.json(
      { error: "Authentication failed." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
