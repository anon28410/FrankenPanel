import { Suspense } from "react";
import { connection } from "next/server";
import { SiteGallery } from "@/components/site-gallery";
import { getCaddyStatus } from "@/lib/caddy";
import { requireServerSession } from "@/lib/server-auth";
import { listSites } from "@/lib/sites";
import { ensureSnapshotsQueued } from "@/lib/snapshots";

async function GalleryContent() {
  await connection();
  await requireServerSession();
  const [caddy, sites] = await Promise.all([getCaddyStatus(), listSites()]);
  const snapshots = caddy.online ? ensureSnapshotsQueued(caddy.domains) : [];

  return (
    <SiteGallery
      initialData={{
        caddyOnline: caddy.online,
        caddyError: caddy.error ?? null,
        domains: caddy.domains,
        snapshots,
        siteCount: sites.length,
      }}
    />
  );
}

function GallerySkeleton() {
  return (
    <div className="min-h-screen flex flex-col justify-between py-6">
      <div className="w-full max-w-6xl mx-auto px-4 sm:px-8 flex items-center justify-between">
        <div className="h-5 w-28 rounded-md skeleton-shimmer" />
        <div className="h-4 w-32 rounded-md skeleton-shimmer" />
      </div>

      <div className="flex-1 flex flex-col items-center justify-center py-10">
        <div className="h-11 w-80 sm:w-[440px] rounded-xl skeleton-shimmer mb-10" />
        <div className="w-full gallery-ribbon-mask flex items-center justify-center gap-5 overflow-hidden py-10 px-12">
          <div className="hidden sm:block w-[300px] aspect-[16/10] rounded-2xl skeleton-shimmer scale-105 opacity-70" />
          <div className="w-[340px] aspect-[16/10] rounded-2xl skeleton-shimmer scale-95" />
          <div className="hidden md:block w-[300px] aspect-[16/10] rounded-2xl skeleton-shimmer scale-105 opacity-70" />
        </div>
        <div className="mt-6 flex flex-col items-center gap-4">
          <div className="h-4 w-56 rounded-md skeleton-shimmer" />
          <div className="h-9 w-64 rounded-full skeleton-shimmer" />
        </div>
      </div>

      <div className="w-full max-w-5xl mx-auto px-4 sm:px-8 flex justify-center gap-6">
        <div className="h-3 w-14 rounded skeleton-shimmer" />
        <div className="h-3 w-14 rounded skeleton-shimmer" />
      </div>
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<GallerySkeleton />}>
      <GalleryContent />
    </Suspense>
  );
}
