"use client";

import {
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  useTransition,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import { SiteGallery } from "@/components/site-gallery";
import { DEMO_GALLERY_DATA, getDemoPreviewUrl } from "@/lib/demo-sites";

const emptySubscribe = () => () => {};

function useIsHydrated(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

export default function LoginPage() {
  const router = useRouter();
  const isHydrated = useIsHydrated();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [isNavigating, startTransition] = useTransition();
  const [motionPaused, setMotionPaused] = useState(false);
  const [previewInteracting, setPreviewInteracting] = useState(false);

  const isPending = submitting || isNavigating;

  useLayoutEffect(() => {
    const resetSubmitting = () => setSubmitting(false);
    window.addEventListener("pageshow", resetSubmitting);
    return () => {
      window.removeEventListener("pageshow", resetSubmitting);
      setSubmitting(false);
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });

      const data = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;

      if (!response.ok) {
        setError(data?.error || "Invalid username or password.");
        setSubmitting(false);
        return;
      }

      setPassword("");
      startTransition(() => {
        setSubmitting(false);
        router.replace("/");
      });
    } catch {
      setError("Network error while signing in. Please try again.");
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen relative overflow-hidden gallery-canvas text-[#141416]">
      {/* Subtle ambient glow bridging the angled preview and sign-in form */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 36% 48%, rgba(167, 139, 250, 0.14), transparent 58%), radial-gradient(circle at 82% 50%, rgba(246, 246, 248, 0.94), transparent 52%)",
        }}
      />

      <div className="relative mx-auto w-full max-w-460 min-h-screen">
        {/* Left: Unified angled live-code dashboard preview feathering smoothly toward the right */}
        <div
          className={`hidden lg:flex absolute inset-y-[-10%] left-[-10%] w-[82%] items-center login-preview-feather transition-[filter,opacity] duration-700 ease-out hover:grayscale-0 hover:opacity-100 focus-within:grayscale-0 focus-within:opacity-100 ${
            previewInteracting
              ? "grayscale-0 opacity-100"
              : "grayscale opacity-80"
          }`}
        >
          <div className="w-full perspective-[1600px]">
            <div className="w-full h-[96vh] motion-safe:transform-[rotateY(18deg)_rotateX(7deg)_rotateZ(-14deg)_scale(1.12)] origin-center">
              <SiteGallery
                initialData={DEMO_GALLERY_DATA}
                demoMode
                embedded
                autoScroll
                paused={motionPaused}
                onInteractingChange={setPreviewInteracting}
                getPreviewImageUrl={(domain) => getDemoPreviewUrl(domain.id)}
              />
            </div>
          </div>
        </div>

        {/* Right: Unified sign-in form floating cleanly in the feathered space */}
        <div className="relative z-20 min-h-screen flex items-center justify-center lg:justify-end pointer-events-none px-6 sm:px-12 lg:px-16 xl:px-24 py-12">
          <div className="pointer-events-auto w-full max-w-sm">
            <div className="mb-9">
              <p className="text-xs font-mono uppercase tracking-[0.16em] text-zinc-400 mb-2">
                FrankenPanel
              </p>
              <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-zinc-900">
                Sign in
              </h1>
              <p className="mt-2 text-sm text-zinc-500">
                Enter your administrator credentials to manage configured routes
                and sites.
              </p>
            </div>

            {isHydrated ? (
              <form onSubmit={handleSubmit} className="space-y-5">
                <div>
                  <label
                    htmlFor="username"
                    className="block text-xs font-medium text-zinc-700 mb-2"
                  >
                    Username
                  </label>
                  <input
                    id="username"
                    name="username"
                    type="text"
                    autoComplete="username"
                    required
                    autoFocus
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200/90 bg-white/95 px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 shadow-[0_1px_2px_rgba(20,20,22,0.04)] focus:bg-white focus:outline-none focus:border-violet-400 focus:ring-3 focus:ring-violet-100 transition"
                    placeholder="admin"
                  />
                </div>

                <div>
                  <label
                    htmlFor="password"
                    className="block text-xs font-medium text-zinc-700 mb-2"
                  >
                    Password
                  </label>
                  <input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200/90 bg-white/95 px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 shadow-[0_1px_2px_rgba(20,20,22,0.04)] focus:bg-white focus:outline-none focus:border-violet-400 focus:ring-3 focus:ring-violet-100 transition"
                    placeholder="••••••••••••"
                  />
                </div>

                {error ? (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
                  >
                    {error}
                  </div>
                ) : null}

                <button
                  type="submit"
                  disabled={isPending}
                  className="w-full rounded-xl bg-[#18181B] hover:bg-zinc-800 disabled:opacity-60 disabled:cursor-not-allowed px-4 py-3 text-sm font-medium text-white transition cursor-pointer shadow-[0_12px_28px_-12px_rgba(20,20,22,0.45)]"
                >
                  {isPending ? "Signing in..." : "Sign in"}
                </button>
              </form>
            ) : (
              <div aria-busy="true" className="space-y-5">
                <div>
                  <div className="h-4 w-16 rounded skeleton-shimmer mb-2" />
                  <div className="h-[42px] w-full rounded-xl skeleton-shimmer" />
                </div>
                <div>
                  <div className="h-4 w-16 rounded skeleton-shimmer mb-2" />
                  <div className="h-[42px] w-full rounded-xl skeleton-shimmer" />
                </div>
                <div className="h-[44px] w-full rounded-xl skeleton-shimmer" />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
