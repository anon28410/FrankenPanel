import { Suspense } from "react";
import path from "node:path";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { DomainDetail } from "@/components/domain-detail";
import { getCaddyStatus, readCaddyfile } from "@/lib/caddy";
import { extractDomainBlock } from "@/lib/caddyfile-blocks";
import { getPanelDomain } from "@/lib/env";
import { resolveManagedRoots } from "@/lib/file-manager";
import { requireServerSession } from "@/lib/server-auth";
import { ensureSnapshotsQueued } from "@/lib/snapshots";

async function DomainDetailContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await connection();
  await requireServerSession();
  const { id } = await params;

  const [caddy, caddyfile, managed] = await Promise.all([
    getCaddyStatus(),
    readCaddyfile(),
    resolveManagedRoots(),
  ]);

  const domain = caddy.domains.find((d) => d.id === id);
  if (!domain) {
    notFound();
  }

  const snapshots = ensureSnapshotsQueued(caddy.domains);
  const initialSnapshot = snapshots.find((s) => s.id === domain.id) ?? null;

  const blockResult = caddyfile.exists
    ? extractDomainBlock(caddyfile.content, domain, getPanelDomain())
    : { found: false as const };

  const normalizedDomainRoot = domain.rootPath
    ? path.resolve(/*turbopackIgnore: true*/ domain.rootPath)
    : null;
  const initialRoot =
    managed.roots.find(
      (r) =>
        r.domainId === domain.id ||
        (normalizedDomainRoot !== null && r.rootPath === normalizedDomainRoot)
    ) ?? null;

  return (
    <DomainDetail
      domain={domain}
      initialSnapshot={initialSnapshot}
      initialBlock={blockResult.found ? blockResult.blockText : null}
      caddyfilePath={caddyfile.path}
      initialRoot={initialRoot}
    />
  );
}

function DomainDetailSkeleton() {
  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-8 py-8 space-y-10">
      <div className="flex justify-between">
        <div className="h-4 w-36 rounded skeleton-shimmer" />
        <div className="h-4 w-32 rounded skeleton-shimmer" />
      </div>
      <div className="space-y-3 border-b border-zinc-200/80 pb-6">
        <div className="h-3 w-28 rounded skeleton-shimmer" />
        <div className="h-10 w-56 rounded-lg skeleton-shimmer" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_1fr] gap-8">
        <div className="aspect-[16/10] w-full rounded-2xl skeleton-shimmer" />
        <div className="h-52 rounded-2xl skeleton-shimmer" />
      </div>
      <div className="h-72 rounded-2xl skeleton-shimmer" />
    </div>
  );
}

export default function DomainDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<DomainDetailSkeleton />}>
      <DomainDetailContent params={params} />
    </Suspense>
  );
}
