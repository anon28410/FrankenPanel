import { NextResponse, type NextRequest } from "next/server";
import {
  getRequestSession,
  isJsonContentType,
  verifySameOriginRequest,
} from "@/lib/auth";
import { getCaddyStatus, readCaddyfile, reloadAndSaveCaddyfile } from "@/lib/caddy";
import { extractDomainBlock, replaceDomainBlock } from "@/lib/caddyfile-blocks";
import { getPanelDomain } from "@/lib/env";
import { captureDomainSnapshot } from "@/lib/snapshots";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!verifySameOriginRequest(request, { requireOriginHeader: true })) {
    return NextResponse.json(
      { ok: false, error: "Forbidden: cross-origin request blocked." },
      { status: 403 }
    );
  }

  const session = await getRequestSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isJsonContentType(request)) {
    return NextResponse.json(
      { ok: false, error: "Content-Type must be application/json." },
      { status: 415 }
    );
  }

  const { id } = await context.params;
  const body = (await request.json().catch(() => null)) as { blockText?: unknown } | null;
  if (!body || typeof body.blockText !== "string" || body.blockText.trim().length === 0) {
    return NextResponse.json(
      { ok: false, error: "Request body must include a non-empty 'blockText' string." },
      { status: 400 }
    );
  }

  const [caddyStatus, caddyfile] = await Promise.all([getCaddyStatus(), readCaddyfile()]);
  if (!caddyfile.exists) {
    return NextResponse.json(
      { ok: false, error: caddyfile.error || "Caddyfile not found on disk." },
      { status: 404 }
    );
  }

  const domain = caddyStatus.domains.find((d) => d.id === id);
  if (!domain) {
    return NextResponse.json({ ok: false, error: "Domain not found." }, { status: 404 });
  }

  const block = extractDomainBlock(caddyfile.content, domain, getPanelDomain());
  if (!block.found) {
    return NextResponse.json(
      {
        ok: false,
        error: "Could not isolate a standalone Caddyfile block for this domain. Use the full Caddyfile editor instead.",
      },
      { status: 409 }
    );
  }

  const mergedContent = replaceDomainBlock(
    caddyfile.content,
    block.startOffset,
    block.endOffset,
    body.blockText
  );

  const reloadResult = await reloadAndSaveCaddyfile(mergedContent);
  if (!reloadResult.ok) {
    return NextResponse.json(
      { ok: false, error: reloadResult.error },
      { status: reloadResult.status }
    );
  }

  // Kick off a fresh snapshot in the background for the updated domain config
  void captureDomainSnapshot(domain).catch(() => {});

  return NextResponse.json({
    ok: true,
    reloadedAt: reloadResult.reloadedAt,
  });
}
