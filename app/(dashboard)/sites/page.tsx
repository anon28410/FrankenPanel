import { Suspense } from "react";
import { connection } from "next/server";
import { SitesManager } from "@/components/sites-manager";
import { resolveManagedRoots } from "@/lib/file-manager";
import { requireServerSession } from "@/lib/server-auth";

async function SitesContent() {
  await connection();
  await requireServerSession();
  const { roots, inferredSitesDir } = await resolveManagedRoots();
  return <SitesManager initialRoots={roots} sitesDir={inferredSitesDir} />;
}

function SitesSkeleton() {
  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-8 py-8 space-y-10">
      <div className="flex justify-between">
        <div className="h-4 w-36 rounded skeleton-shimmer" />
        <div className="h-4 w-32 rounded skeleton-shimmer" />
      </div>
      <div className="space-y-2 pb-6 border-b border-zinc-200/80">
        <div className="h-9 w-52 rounded-lg skeleton-shimmer" />
        <div className="h-4 w-72 rounded skeleton-shimmer" />
      </div>
      <div className="h-64 rounded-2xl skeleton-shimmer" />
      <div className="h-48 rounded-2xl skeleton-shimmer" />
    </div>
  );
}

export default function SitesPage() {
  return (
    <Suspense fallback={<SitesSkeleton />}>
      <SitesContent />
    </Suspense>
  );
}
