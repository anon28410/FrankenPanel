import { NextResponse, type NextRequest } from "next/server";
import { getRequestSession, verifySameOriginRequest } from "@/lib/auth";
import { getCaddyStatus } from "@/lib/caddy";
import { getSnapshotIntervalMs } from "@/lib/env";
import {
  captureAllSnapshots,
  captureDomainSnapshot,
  ensureSnapshotsQueued,
} from "@/lib/snapshots";

export async function GET(request: NextRequest) {
  const session = await getRequestSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const status = await getCaddyStatus();
  const snapshots = status.online ? ensureSnapshotsQueued(status.domains) : [];

  return NextResponse.json({
    caddyOnline: status.online,
    domains: status.domains,
    snapshots,
    intervalMs: getSnapshotIntervalMs(),
  });
}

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

  const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
  const targetId = typeof body?.id === "string" ? body.id.trim() : "";

  if (targetId) {
    const status = await getCaddyStatus();
    const domain = status.domains.find((d) => d.id === targetId);
    if (!domain) {
      return NextResponse.json({ error: "Domain not found." }, { status: 404 });
    }
    const snapshot = await captureDomainSnapshot(domain);
    return NextResponse.json({ snapshot });
  }

  const snapshots = await captureAllSnapshots(true);
  return NextResponse.json({ snapshots });
}
