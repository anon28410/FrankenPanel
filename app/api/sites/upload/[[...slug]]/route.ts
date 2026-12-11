import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { FileStore } from "@tus/file-store";
import { Server } from "@tus/server";
import { NextResponse, type NextRequest } from "next/server";
import { getRequestSession, verifySameOriginRequest } from "@/lib/auth";
import {
  getManagedRootById,
  isAllowedRootPath,
  resolveManagedRoots,
  resolveSafeEntryPath,
} from "@/lib/file-manager";
import {
  moveFileCrossDevice,
  resolveSafeSitePath,
  validateRelativePath,
} from "@/lib/sites";
import {
  scheduleDomainResnapshotByRootPath,
  scheduleDomainResnapshotBySiteFolder,
} from "@/lib/snapshots";

const TUS_UPLOAD_DIR = "/tmp/tus-uploads";

let tusServerInstance: Server | null = null;

function extractUploadMetadata(metadata: Record<string, string | null> | undefined): {
  rootId: string;
  subPath: string;
  siteName: string;
  relativePath: string;
} {
  const rawRootId = typeof metadata?.rootId === "string" ? metadata.rootId.trim() : "";
  const rawSubPath = typeof metadata?.subPath === "string" ? metadata.subPath.trim() : "";
  const rawSiteName = typeof metadata?.siteName === "string" ? metadata.siteName : "";
  const rawRelativePath =
    typeof metadata?.relativePath === "string" && metadata.relativePath.length > 0
      ? metadata.relativePath
      : typeof metadata?.filename === "string"
        ? metadata.filename
        : "";

  return {
    rootId: rawRootId,
    subPath: rawSubPath,
    siteName: rawSiteName,
    relativePath: rawRelativePath,
  };
}

function combineRelativePaths(subPath: string, relativePath: string): string {
  const safeRel = validateRelativePath(relativePath);
  if (!safeRel) {
    throw new Error("Invalid relativePath: path traversal or disallowed characters detected.");
  }

  if (!subPath) {
    return safeRel;
  }

  const safeSub = validateRelativePath(subPath);
  if (!safeSub) {
    throw new Error("Invalid subPath: path traversal or disallowed characters detected.");
  }

  return `${safeSub}/${safeRel}`;
}

async function resolveUploadDestination(
  metadata: Record<string, string | null> | undefined,
  ensureRootExists: boolean
): Promise<{
  destPath: string;
  rootPath: string;
  siteName: string | null;
}> {
  const { rootId, subPath, siteName, relativePath } = extractUploadMetadata(metadata);
  const combinedRel = combineRelativePaths(subPath, relativePath);

  if (rootId) {
    const root = await getManagedRootById(rootId);
    if (!root || !isAllowedRootPath(root.rootPath)) {
      throw new Error("Target site root was not found.");
    }
    if (ensureRootExists) {
      await fs.mkdir(/*turbopackIgnore: true*/ root.rootPath, { recursive: true });
      const { targetPath } = await resolveSafeEntryPath(root.rootPath, combinedRel, {
        allowRoot: false,
      });
      return { destPath: targetPath, rootPath: root.rootPath, siteName: null };
    }

    const resolvedRoot = path.resolve(/*turbopackIgnore: true*/ root.rootPath);
    const destPath = path.resolve(resolvedRoot, combinedRel);
    if (!destPath.startsWith(resolvedRoot + path.sep)) {
      throw new Error("Resolved upload destination escapes site root.");
    }
    return { destPath, rootPath: resolvedRoot, siteName: null };
  }

  const { inferredSitesDir } = await resolveManagedRoots();
  const { siteName: safeSiteName, siteRoot, destPath } = resolveSafeSitePath(
    siteName,
    combinedRel,
    inferredSitesDir
  );
  return { destPath, rootPath: siteRoot, siteName: safeSiteName };
}

function getTusServer(): Server {
  if (tusServerInstance) {
    return tusServerInstance;
  }

  fsSync.mkdirSync(TUS_UPLOAD_DIR, { recursive: true });

  tusServerInstance = new Server({
    path: "/api/sites/upload",
    datastore: new FileStore({ directory: TUS_UPLOAD_DIR }),
    relativeLocation: true,
    respectForwardedHeaders: true,
    async onUploadCreate(_req, upload) {
      try {
        await resolveUploadDestination(upload.metadata, false);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Invalid upload metadata.";
        throw { status_code: 400, body: message };
      }
      return {};
    },
    async onUploadFinish(_req, upload) {
      const stagedPath = upload.storage?.path || path.join(TUS_UPLOAD_DIR, upload.id);
      const metadataPath = `${stagedPath}.json`;

      try {
        const { destPath, rootPath, siteName } = await resolveUploadDestination(
          upload.metadata,
          true
        );

        await fs.mkdir(path.dirname(destPath), { recursive: true });
        await moveFileCrossDevice(stagedPath, destPath);
        scheduleDomainResnapshotByRootPath(rootPath);
        if (siteName) {
          scheduleDomainResnapshotBySiteFolder(siteName);
        }
      } catch (err) {
        await fs.rm(stagedPath, { force: true }).catch(() => {});
        const message = err instanceof Error ? err.message : "Failed to finalize uploaded file.";
        throw { status_code: 400, body: message };
      } finally {
        await fs.rm(stagedPath, { force: true }).catch(() => {});
        await fs.rm(metadataPath, { force: true }).catch(() => {});
      }

      return {};
    },
  });

  return tusServerInstance;
}

async function handleTusRequest(request: NextRequest) {
  if (
    request.method !== "HEAD" &&
    request.method !== "OPTIONS" &&
    !verifySameOriginRequest(request, { requireOriginHeader: true })
  ) {
    return NextResponse.json(
      { error: "Forbidden: cross-origin request blocked." },
      { status: 403 }
    );
  }

  const session = await getRequestSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return getTusServer().handleWeb(request);
}

export async function POST(request: NextRequest) {
  return handleTusRequest(request);
}

export async function PATCH(request: NextRequest) {
  return handleTusRequest(request);
}

export async function HEAD(request: NextRequest) {
  return handleTusRequest(request);
}

export async function DELETE(request: NextRequest) {
  return handleTusRequest(request);
}

export async function OPTIONS(request: NextRequest) {
  return handleTusRequest(request);
}
