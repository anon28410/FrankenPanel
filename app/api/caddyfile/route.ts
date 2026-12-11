import { NextResponse, type NextRequest } from "next/server";
import {
  getRequestSession,
  isJsonContentType,
  verifySameOriginRequest,
} from "@/lib/auth";
import { getCaddyStatus, readCaddyfile, reloadAndSaveCaddyfile } from "@/lib/caddy";
import { getPanelDomain, isLockoutGuardEnabled } from "@/lib/env";
import { resnapshotChangedDomains } from "@/lib/snapshots";

export async function GET(request: NextRequest) {
  const session = await getRequestSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await readCaddyfile();
  return NextResponse.json({
    ...result,
    panelDomain: getPanelDomain(),
    lockoutGuardEnabled: isLockoutGuardEnabled(),
  });
}

export async function POST(request: NextRequest) {
  if (!verifySameOriginRequest(request, { requireOriginHeader: true })) {
    return NextResponse.json(
      { ok: false, error: "Forbidden: cross-origin request blocked." },
      { status: 403 }
    );
  }

  const session = await getRequestSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isJsonContentType(request)) {
    return NextResponse.json(
      { ok: false, error: "Content-Type must be application/json." },
      { status: 415 }
    );
  }

  const body = (await request.json().catch(() => null)) as { content?: unknown } | null;
  if (!body || typeof body.content !== "string") {
    return NextResponse.json(
      { ok: false, error: "Request body must include a string 'content' field." },
      { status: 400 }
    );
  }

  const beforeStatus = await getCaddyStatus();
  const result = await reloadAndSaveCaddyfile(body.content);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: result.status }
    );
  }

  void (async () => {
    const afterStatus = await getCaddyStatus();
    if (afterStatus.online) {
      await resnapshotChangedDomains(beforeStatus.domains, afterStatus.domains);
    }
  })().catch(() => {});

  return NextResponse.json({
    ok: true,
    reloadedAt: result.reloadedAt,
  });
}
