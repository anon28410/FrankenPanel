import { NextResponse, type NextRequest } from "next/server";
import {
  getRequestSession,
  isJsonContentType,
  verifySameOriginRequest,
} from "@/lib/auth";
import {
  getManagedRootById,
  readTextFile,
  writeTextFile,
} from "@/lib/file-manager";

const PRIVATE_NO_STORE = { "Cache-Control": "private, no-store" } as const;

export async function GET(request: NextRequest) {
  const session = await getRequestSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: PRIVATE_NO_STORE });
  }

  const rootId = request.nextUrl.searchParams.get("rootId")?.trim() || "";
  const relPath = request.nextUrl.searchParams.get("path")?.trim() || "";

  if (!rootId || !relPath) {
    return NextResponse.json(
      { error: "Both 'rootId' and 'path' query parameters are required." },
      { status: 400, headers: PRIVATE_NO_STORE }
    );
  }

  const root = await getManagedRootById(rootId);
  if (!root) {
    return NextResponse.json(
      { error: "Site root not found." },
      { status: 404, headers: PRIVATE_NO_STORE }
    );
  }

  try {
    const result = await readTextFile(root.rootPath, relPath);
    return NextResponse.json({ ok: true, ...result }, { headers: PRIVATE_NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to read file content.";
    return NextResponse.json({ error: message }, { status: 400, headers: PRIVATE_NO_STORE });
  }
}

type UpdateContentBody = {
  rootId?: unknown;
  path?: unknown;
  content?: unknown;
};

export async function PUT(request: NextRequest) {
  if (!verifySameOriginRequest(request, { requireOriginHeader: true })) {
    return NextResponse.json(
      { error: "Forbidden: cross-origin request blocked." },
      { status: 403, headers: PRIVATE_NO_STORE }
    );
  }

  const session = await getRequestSession(request);
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: PRIVATE_NO_STORE }
    );
  }

  if (!isJsonContentType(request)) {
    return NextResponse.json(
      { error: "Content-Type must be application/json." },
      { status: 415, headers: PRIVATE_NO_STORE }
    );
  }

  const body = (await request.json().catch(() => null)) as UpdateContentBody | null;
  const rootId = typeof body?.rootId === "string" ? body.rootId.trim() : "";
  const relPath = typeof body?.path === "string" ? body.path.trim() : "";
  const content = typeof body?.content === "string" ? body.content : null;

  if (!rootId || !relPath || content === null) {
    return NextResponse.json(
      { error: "Fields 'rootId', 'path', and 'content' are required." },
      { status: 400, headers: PRIVATE_NO_STORE }
    );
  }

  const root = await getManagedRootById(rootId);
  if (!root) {
    return NextResponse.json(
      { error: "Site root not found." },
      { status: 404, headers: PRIVATE_NO_STORE }
    );
  }

  try {
    const result = await writeTextFile(root.rootPath, relPath, content);
    return NextResponse.json({ ok: true, ...result }, { headers: PRIVATE_NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to save file.";
    return NextResponse.json({ error: message }, { status: 400, headers: PRIVATE_NO_STORE });
  }
}
