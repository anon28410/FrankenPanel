import { NextResponse, type NextRequest } from "next/server";
import { getRequestSession, verifySameOriginRequest } from "@/lib/auth";
import { deleteSite, sanitizeSiteName } from "@/lib/sites";
import { scheduleDomainResnapshotBySiteFolder } from "@/lib/snapshots";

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

  try {
    await deleteSite(sanitized);
    scheduleDomainResnapshotBySiteFolder(sanitized);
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
