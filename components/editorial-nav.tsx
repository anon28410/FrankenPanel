"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function EditorialNav({
  variant = "inline",
  onRefreshSnapshots,
  refreshingSnapshots = false,
  demoMode = false,
}: {
  variant?: "dock" | "inline";
  onRefreshSnapshots?: () => void;
  refreshingSnapshots?: boolean;
  demoMode?: boolean;
}) {
  const pathname = usePathname();
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const resetSigningOut = () => setSigningOut(false);
    window.addEventListener("pageshow", resetSigningOut);
    return () => {
      window.removeEventListener("pageshow", resetSigningOut);
      setSigningOut(false);
    };
  }, []);

  async function handleLogout() {
    if (demoMode) {
      return;
    }
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/login");
    }
  }

  if (variant === "dock") {
    return (
      <nav
        aria-label="Workspace actions"
        className="inline-flex flex-wrap items-center justify-center gap-1 rounded-full bg-[#18181B] px-2 py-1.5 text-xs text-zinc-300 shadow-[0_14px_34px_-12px_rgba(20,20,22,0.35)]"
      >
        {demoMode ? (
          <>
            <button
              type="button"
              className="rounded-full px-3.5 py-1.5 font-medium text-zinc-200 hover:bg-white/10 hover:text-white transition cursor-pointer"
            >
              Sites
            </button>
            <button
              type="button"
              className="rounded-full px-3.5 py-1.5 font-medium text-zinc-200 hover:bg-white/10 hover:text-white transition cursor-pointer"
            >
              Caddyfile
            </button>
          </>
        ) : (
          <>
            <Link
              href="/sites"
              className="rounded-full px-3.5 py-1.5 font-medium text-zinc-200 hover:bg-white/10 hover:text-white transition"
            >
              Sites
            </Link>
            <Link
              href="/caddyfile"
              className="rounded-full px-3.5 py-1.5 font-medium text-zinc-200 hover:bg-white/10 hover:text-white transition"
            >
              Caddyfile
            </Link>
          </>
        )}
        {onRefreshSnapshots ? (
          <button
            type="button"
            onClick={onRefreshSnapshots}
            disabled={refreshingSnapshots}
            className="rounded-full px-3.5 py-1.5 font-medium text-zinc-300 hover:bg-white/10 hover:text-white disabled:opacity-50 transition cursor-pointer"
          >
            {refreshingSnapshots ? "Capturing..." : "Capture"}
          </button>
        ) : null}
        <span className="h-3.5 w-px bg-zinc-700 mx-0.5" aria-hidden="true" />
        <button
          type="button"
          onClick={handleLogout}
          disabled={signingOut}
          className="rounded-full bg-rose-200 hover:bg-rose-300 px-3.5 py-1.5 font-medium text-rose-950 disabled:opacity-50 transition cursor-pointer"
        >
          {signingOut ? "Leaving..." : "Sign out"}
        </button>
      </nav>
    );
  }

  return (
    <nav
      aria-label="Workspace navigation"
      className="flex flex-wrap items-center justify-between gap-4 pb-8"
    >
      <div className="flex items-center gap-5">
        <Link
          href="/"
          className="text-xs font-medium tracking-wide text-zinc-500 hover:text-zinc-900 transition"
        >
          &larr; Gallery
        </Link>
        <span className="h-3 w-px bg-zinc-300" aria-hidden="true" />
        <span className="font-serif text-base tracking-tight text-zinc-900">
          FrankenPanel
        </span>
      </div>

      <div className="flex items-center gap-5 text-xs">
        <Link
          href="/sites"
          className={`transition ${
            pathname.startsWith("/sites")
              ? "text-zinc-900 font-medium underline underline-offset-4 decoration-violet-400"
              : "text-zinc-500 hover:text-zinc-900"
          }`}
        >
          Sites
        </Link>
        <Link
          href="/caddyfile"
          className={`transition ${
            pathname.startsWith("/caddyfile")
              ? "text-zinc-900 font-medium underline underline-offset-4 decoration-violet-400"
              : "text-zinc-500 hover:text-zinc-900"
          }`}
        >
          Caddyfile
        </Link>
        <button
          type="button"
          onClick={handleLogout}
          disabled={signingOut}
          className="rounded-full bg-rose-100 hover:bg-rose-200/80 border border-rose-200 px-3 py-1 font-medium text-rose-700 disabled:opacity-50 transition cursor-pointer"
        >
          {signingOut ? "Signing out..." : "Sign out"}
        </button>
      </div>
    </nav>
  );
}
