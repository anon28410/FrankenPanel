import { NextResponse, type NextRequest } from "next/server";
import { getRequestSession } from "@/lib/auth";
import { getSitesDir } from "@/lib/env";
import { listSites } from "@/lib/sites";

export async function GET(request: NextRequest) {
  const session = await getRequestSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sites = await listSites();
  return NextResponse.json({
    sites,
    sitesDir: getSitesDir(),
  });
}
