import { NextResponse, type NextRequest } from "next/server";
import {
  revokeSessionToken,
  SESSION_COOKIE_NAME,
  shouldUseSecureCookie,
  verifySameOriginRequest,
} from "@/lib/auth";

export async function POST(request: NextRequest) {
  if (!verifySameOriginRequest(request, { requireOriginHeader: true })) {
    return NextResponse.json(
      { error: "Forbidden: cross-origin request blocked." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  await revokeSessionToken(request.cookies.get(SESSION_COOKIE_NAME)?.value);

  const response = NextResponse.json(
    { ok: true },
    { headers: { "Cache-Control": "no-store" } }
  );
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookie(request),
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  });
  return response;
}
