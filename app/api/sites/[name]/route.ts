import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import { getRequestSession, verifySameOriginRequest } from "@/lib/auth";
import { getManagedRootById, resolveManagedRoots } from "@/lib/file-manager";
import { deleteSite, sanitizeSiteName } from "@/lib/sites";
import {
  scheduleDomainResnapshotByRootPath,
  scheduleDomainResnapshotBySiteFolder,
} from "@/lib/snapshots";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ name: string }> }
) {
  if (!verifySameOriginRequest(request, { requireOriginHeader: true })) {
    return NextResponse.json(
      { error: "Forbidden: cross-origin request blocked." },
      { status: 403 }
    );
  }

  const session = await getRequestSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { name } = await context.params;
  const sanitized = sanitizeSiteName(name);
  if (!sanitized || sanitized !== name) {
    return NextResponse.json({ error: "Invalid site name." }, { status: 400 });
  }

  const rootId = request.nextUrl.searchParams.get("rootId")?.trim();
  const { inferredSitesDir } = await resolveManagedRoots();
  let baseDirOverride: string | undefined = inferredSitesDir;

  if (rootId) {
    const matchedRoot = await getManagedRootById(rootId);
    if (matchedRoot && matchedRoot.source === "sites-dir" && matchedRoot.name === sanitized) {
      baseDirOverride = path.dirname(matchedRoot.rootPath);
    }
  }

  try {
    await deleteSite(sanitized, baseDirOverride);
    scheduleDomainResnapshotBySiteFolder(sanitized);
    if (baseDirOverride) {
      scheduleDomainResnapshotByRootPath(path.join(baseDirOverride, sanitized));
    }
    return NextResponse.json({ ok: true, deleted: sanitized });
  } catch (err) {
    const nodeErr = err as NodeJS.ErrnoException;
    if (nodeErr.code === "ENOENT") {
      return NextResponse.json({ error: `Site "${sanitized}" was not found.` }, { status: 404 });
    }
    const message = err instanceof Error ? err.message : "Failed to delete site.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
