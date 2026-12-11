import fs from "node:fs/promises";
import { NextResponse, type NextRequest } from "next/server";
import {
  getRequestSession,
  isJsonContentType,
  verifySameOriginRequest,
} from "@/lib/auth";
import {
  createFolder,
  deleteEntry,
  extractArchive,
  getManagedRootById,
  listDirectory,
  moveEntry,
  renameEntry,
} from "@/lib/file-manager";
import { scheduleDomainResnapshotByRootPath } from "@/lib/snapshots";

export async function GET(request: NextRequest) {
  const session = await getRequestSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rootId = request.nextUrl.searchParams.get("rootId")?.trim() || "";
  const relPath = request.nextUrl.searchParams.get("path")?.trim() || "";
  const includeDirs = request.nextUrl.searchParams.get("includeDirs") === "1";

  if (!rootId) {
    return NextResponse.json(
      { error: "Missing required 'rootId' query parameter." },
      { status: 400 }
    );
  }

  const root = await getManagedRootById(rootId);
  if (!root) {
    return NextResponse.json({ error: "Site root not found." }, { status: 404 });
  }

  if (!root.exists) {
    return NextResponse.json({
      root,
      path: "",
      entries: [],
      directories: includeDirs ? [""] : undefined,
      missingOnDisk: true,
    });
  }

  try {
    const listing = await listDirectory(root.rootPath, relPath, includeDirs);
    return NextResponse.json({
      root,
      path: relPath,
      entries: listing.entries,
      directories: listing.directories,
      missingOnDisk: false,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to list directory.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

type FileActionBody = {
  action?: unknown;
  rootId?: unknown;
  path?: unknown;
  name?: unknown;
  newName?: unknown;
  destDir?: unknown;
};

export async function POST(request: NextRequest) {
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

  if (!isJsonContentType(request)) {
    return NextResponse.json(
      { error: "Content-Type must be application/json." },
      { status: 415 }
    );
  }

  const body = (await request.json().catch(() => null)) as FileActionBody | null;
  const action = typeof body?.action === "string" ? body.action : "";
  const rootId = typeof body?.rootId === "string" ? body.rootId.trim() : "";
  const entryPath = typeof body?.path === "string" ? body.path : "";

  if (!rootId) {
    return NextResponse.json({ error: "Missing 'rootId'." }, { status: 400 });
  }

  const root = await getManagedRootById(rootId);
  if (!root) {
    return NextResponse.json({ error: "Site root not found." }, { status: 404 });
  }

  try {
    switch (action) {
      case "ensure-root": {
        await fs.mkdir(/*turbopackIgnore: true*/ root.rootPath, { recursive: true });
        return NextResponse.json({ ok: true });
      }
      case "mkdir": {
        const name = typeof body?.name === "string" ? body.name : "";
        const result = await createFolder(root.rootPath, entryPath, name);
        scheduleDomainResnapshotByRootPath(root.rootPath);
        return NextResponse.json({ ok: true, path: result.path });
      }
      case "rename": {
        const newName = typeof body?.newName === "string" ? body.newName : "";
        const result = await renameEntry(root.rootPath, entryPath, newName);
        scheduleDomainResnapshotByRootPath(root.rootPath);
        return NextResponse.json({ ok: true, path: result.path });
      }
      case "move": {
        const destDir = typeof body?.destDir === "string" ? body.destDir : "";
        const result = await moveEntry(root.rootPath, entryPath, destDir);
        scheduleDomainResnapshotByRootPath(root.rootPath);
        return NextResponse.json({ ok: true, path: result.path });
      }
      case "extract": {
        const destDir = typeof body?.destDir === "string" ? body.destDir : "";
        const result = await extractArchive(root.rootPath, entryPath, destDir);
        scheduleDomainResnapshotByRootPath(root.rootPath);
        return NextResponse.json({
          ok: true,
          extractedCount: result.extractedCount,
          destPath: result.destPath,
        });
      }
      case "delete": {
        await deleteEntry(root.rootPath, entryPath);
        scheduleDomainResnapshotByRootPath(root.rootPath);
        return NextResponse.json({ ok: true });
      }
      default:
        return NextResponse.json(
          { error: `Unsupported file action "${action}".` },
          { status: 400 }
        );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "File operation failed.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
