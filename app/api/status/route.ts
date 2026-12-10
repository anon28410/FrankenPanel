import { NextResponse, type NextRequest } from "next/server";
import { getRequestSession } from "@/lib/auth";
import { getCaddyStatus } from "@/lib/caddy";
import { listSites } from "@/lib/sites";

export async function GET(request: NextRequest) {
  const session = await getRequestSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [caddy, sites] = await Promise.all([getCaddyStatus(), listSites()]);

  return NextResponse.json({
    caddyOnline: caddy.online,
    caddyError: caddy.error ?? null,
    caddyAdminUrl: caddy.adminUrl,
    routes: caddy.routes,
    domains: caddy.domains,
    routeCount: caddy.routes.length,
    siteCount: sites.length,
    checkedAt: new Date().toISOString(),
  });
}
