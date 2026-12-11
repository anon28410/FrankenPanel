import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import { getRequestSession } from "@/lib/auth";
import { getManagedRootById, resolveSafeEntryPath } from "@/lib/file-manager";

export async function GET(request: NextRequest) {
  const session = await getRequestSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rootId = request.nextUrl.searchParams.get("rootId")?.trim() || "";
  const relPath = request.nextUrl.searchParams.get("path")?.trim() || "";

  if (!rootId || !relPath) {
    return NextResponse.json(
      { error: "Both 'rootId' and 'path' query parameters are required." },
      { status: 400 }
    );
  }

  const root = await getManagedRootById(rootId);
  if (!root) {
    return NextResponse.json({ error: "Site root not found." }, { status: 404 });
  }

  try {
    const { targetPath } = await resolveSafeEntryPath(root.rootPath, relPath, {
      allowRoot: false,
    });
    const stat = await fs.lstat(/*turbopackIgnore: true*/ targetPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return NextResponse.json({ error: "Requested path is not a file." }, { status: 400 });
    }

    const data = await fs.readFile(/*turbopackIgnore: true*/ targetPath);
    const baseName = path.basename(targetPath).replace(/[\r\n"]/g, "_");
    const encodedName = encodeURIComponent(path.basename(targetPath));

    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${baseName}"; filename*=UTF-8''${encodedName}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to download file.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
