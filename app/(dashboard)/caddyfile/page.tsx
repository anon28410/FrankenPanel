import { Suspense } from "react";
import { connection } from "next/server";
import { CaddyfileEditor } from "@/components/caddyfile-editor";
import { readCaddyfile } from "@/lib/caddy";
import { getPanelDomain, isLockoutGuardEnabled } from "@/lib/env";
import { requireServerSession } from "@/lib/server-auth";

async function CaddyfileContent() {
  await connection();
  await requireServerSession();
  const data = await readCaddyfile();
  return (
    <CaddyfileEditor
      initialContent={data.content}
      filePath={data.path}
      initialExists={data.exists}
      initialError={data.error}
      panelDomain={getPanelDomain()}
      lockoutGuardEnabled={isLockoutGuardEnabled()}
    />
  );
}

function CaddyfileSkeleton() {
  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-8 py-8 space-y-8">
      <div className="flex justify-between">
        <div className="h-4 w-36 rounded skeleton-shimmer" />
        <div className="h-4 w-32 rounded skeleton-shimmer" />
      </div>
      <div className="space-y-2 pb-6 border-b border-zinc-200/80">
        <div className="h-9 w-44 rounded-lg skeleton-shimmer" />
        <div className="h-4 w-64 rounded skeleton-shimmer" />
      </div>
      <div className="h-[540px] rounded-2xl skeleton-shimmer" />
    </div>
  );
}

export default function CaddyfilePage() {
  return (
    <Suspense fallback={<CaddyfileSkeleton />}>
      <CaddyfileContent />
    </Suspense>
  );
}
