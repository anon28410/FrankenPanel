import { NextResponse, type NextRequest } from "next/server";
import { getRequestSession } from "@/lib/auth";
import { resolveManagedRoots } from "@/lib/file-manager";
import { listSites } from "@/lib/sites";

export async function GET(request: NextRequest) {
  const session = await getRequestSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [{ roots, inferredSitesDir }, sites] = await Promise.all([
    resolveManagedRoots(),
    listSites(),
  ]);

  return NextResponse.json({
    sites,
    roots,
    sitesDir: inferredSitesDir,
  });
}
