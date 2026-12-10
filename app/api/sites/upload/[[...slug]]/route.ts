import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { FileStore } from "@tus/file-store";
import { Server } from "@tus/server";
import { NextResponse, type NextRequest } from "next/server";
import { getRequestSession, verifySameOriginRequest } from "@/lib/auth";
import { moveFileCrossDevice, resolveSafeSitePath } from "@/lib/sites";
import { scheduleDomainResnapshotBySiteFolder } from "@/lib/snapshots";

const TUS_UPLOAD_DIR = "/tmp/tus-uploads";

let tusServerInstance: Server | null = null;

function extractUploadMetadata(metadata: Record<string, string | null> | undefined): {
  siteName: string;
  relativePath: string;
} {
  const rawSiteName = typeof metadata?.siteName === "string" ? metadata.siteName : "";
  const rawRelativePath =
    typeof metadata?.relativePath === "string" && metadata.relativePath.length > 0
      ? metadata.relativePath
      : typeof metadata?.filename === "string"
        ? metadata.filename
        : "";

  return { siteName: rawSiteName, relativePath: rawRelativePath };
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
      const { siteName, relativePath } = extractUploadMetadata(upload.metadata);
      try {
        resolveSafeSitePath(siteName, relativePath);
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
        const { siteName, relativePath } = extractUploadMetadata(upload.metadata);
        const { siteName: safeSiteName, destPath } = resolveSafeSitePath(siteName, relativePath);

        await fs.mkdir(path.dirname(destPath), { recursive: true });
        await moveFileCrossDevice(stagedPath, destPath);
        scheduleDomainResnapshotBySiteFolder(safeSiteName);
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
