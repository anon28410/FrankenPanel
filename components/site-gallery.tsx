"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { EditorialNav } from "@/components/editorial-nav";
import type { ConfiguredDomain } from "@/lib/caddy";
import { formatUtcTime } from "@/lib/format";
import type { SnapshotMeta } from "@/lib/snapshots";

export type GalleryInitialData = {
  caddyOnline: boolean;
  caddyError: string | null;
  domains: ConfiguredDomain[];
  snapshots: SnapshotMeta[];
  siteCount: number;
};

function getInitialPassCount(domainCount: number): number {
  return domainCount > 1
    ? Math.max(4, Math.ceil(1600 / (domainCount * 300)) + 3)
    : 1;
}

export function SiteGallery({
  initialData,
  demoMode = false,
  embedded = false,
  autoScroll = false,
  paused = false,
  onInteractingChange,
  getSnapshotUrl,
}: {
  initialData: GalleryInitialData;
  demoMode?: boolean;
  embedded?: boolean;
  autoScroll?: boolean;
  paused?: boolean;
  onInteractingChange?: (interacting: boolean) => void;
  getSnapshotUrl?: (domain: ConfiguredDomain, version: string) => string;
}) {
  const [caddyOnline, setCaddyOnline] = useState(initialData.caddyOnline);
  const [caddyError, setCaddyError] = useState(initialData.caddyError);
  const [domains, setDomains] = useState<ConfiguredDomain[]>(initialData.domains);
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>(initialData.snapshots);
  const [activeId, setActiveId] = useState<string | null>(
    initialData.domains[0]?.id ?? null
  );
  const [refreshingSnapshots, setRefreshingSnapshots] = useState(false);
  const [loadedVersions, setLoadedVersions] = useState<Record<string, string>>({});
  const [overflowState, setOverflowState] = useState<{
    overflows: boolean;
    passCount: number;
  }>(() => ({
    overflows: autoScroll && initialData.domains.length >= 2,
    passCount:
      autoScroll && initialData.domains.length >= 2
        ? getInitialPassCount(initialData.domains.length)
        : 1,
  }));

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const primaryGroupRef = useRef<HTMLDivElement | null>(null);
  const allCardRefs = useRef<Map<string, { domainId: string; el: HTMLElement }>>(
    new Map()
  );
  const pausedRef = useRef<boolean>(paused);
  const wheelDirectUntilRef = useRef<number>(0);
  const interactionPauseUntilRef = useRef<number>(0);
  const hoverPauseRef = useRef<boolean>(false);
  const focusPauseRef = useRef<boolean>(false);
  const lastInteractingRef = useRef<boolean>(false);
  const onInteractingChangeRef = useRef(onInteractingChange);
  const dragStateRef = useRef<{
    isDown: boolean;
    startX: number;
    scrollLeft: number;
    moved: boolean;
  }>({ isDown: false, startX: 0, scrollLeft: 0, moved: false });

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    onInteractingChangeRef.current = onInteractingChange;
  }, [onInteractingChange]);

  const isInfinite = domains.length >= 2 && overflowState.overflows;
  const primaryPass = isInfinite ? 1 : 0;
  const ribbonPasses = useMemo(
    () => Array.from({ length: isInfinite ? overflowState.passCount : 1 }, (_, i) => i),
    [isInfinite, overflowState.passCount]
  );

  const snapshotMap = useMemo(() => {
    const map = new Map<string, SnapshotMeta>();
    for (const snap of snapshots) {
      map.set(snap.id, snap);
    }
    return map;
  }, [snapshots]);

  const activeDomain = useMemo(() => {
    if (domains.length === 0) return null;
    return domains.find((d) => d.id === activeId) ?? domains[0];
  }, [domains, activeId]);

  const activeSnapshot = activeDomain ? snapshotMap.get(activeDomain.id) ?? null : null;

  const hasPendingSnapshots = useMemo(() => {
    if (demoMode || !caddyOnline || domains.length === 0) return false;
    return domains.some((d) => {
      const snap = snapshotMap.get(d.id);
      return !snap || snap.status === "pending" || snap.status === "capturing";
    });
  }, [demoMode, caddyOnline, domains, snapshotMap]);

  // Poll /api/snapshots briefly while initial or forced captures finish
  useEffect(() => {
    if (demoMode || !hasPendingSnapshots) return;

    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/snapshots", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as {
          caddyOnline: boolean;
          domains: ConfiguredDomain[];
          snapshots: SnapshotMeta[];
        };
        setCaddyOnline(data.caddyOnline);
        setDomains(data.domains);
        setSnapshots(data.snapshots);
      } catch {
        // Ignore transient poll errors
      }
    }, 2000);

    return () => clearInterval(timer);
  }, [demoMode, hasPendingSnapshots]);

  // Measure viewport & single-row width via ResizeObserver so infinite scroll activates only on overflow
  useEffect(() => {
    const scroller = scrollerRef.current;
    const primaryGroup = primaryGroupRef.current;

    const measureAndAlign = () => {
      if (domains.length < 2) {
        setOverflowState((prev) =>
          !prev.overflows && prev.passCount === 1
            ? prev
            : { overflows: false, passCount: 1 }
        );
        if (scroller && scroller.scrollLeft !== 0) {
          scroller.scrollLeft = 0;
        }
        return;
      }
      if (!scroller || !primaryGroup) return;

      const viewportWidth = scroller.clientWidth;
      const groupWidth = primaryGroup.offsetWidth;
      if (viewportWidth <= 0 || groupWidth <= 0) return;

      const style = window.getComputedStyle(primaryGroup);
      const paddingRight = parseFloat(style.paddingRight) || 0;
      const gapPx = parseFloat(style.columnGap) || parseFloat(style.gap) || 20;
      const singleRowWidth = groupWidth - paddingRight;
      const horizontalMargin = embedded ? 32 : 64;
      const shouldOverflow = singleRowWidth + horizontalMargin > viewportWidth;

      if (!shouldOverflow) {
        setOverflowState((prev) =>
          !prev.overflows && prev.passCount === 1
            ? prev
            : { overflows: false, passCount: 1 }
        );
        if (scroller.scrollLeft !== 0) {
          scroller.scrollLeft = 0;
        }
        return;
      }

      const fullSetWidth = singleRowWidth + gapPx;
      const neededPasses = Math.max(4, Math.ceil(viewportWidth / fullSetWidth) + 3);
      setOverflowState((prev) =>
        prev.overflows && prev.passCount === neededPasses
          ? prev
          : { overflows: true, passCount: neededPasses }
      );

      const maxScroll = scroller.scrollWidth - viewportWidth;
      if (
        isInfinite &&
        maxScroll >= groupWidth * 2 &&
        (scroller.scrollLeft < groupWidth || scroller.scrollLeft >= groupWidth * 2)
      ) {
        scroller.scrollLeft = groupWidth * 1.5;
      }
    };

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && (scroller || primaryGroup)) {
      observer = new ResizeObserver(measureAndAlign);
      if (scroller) observer.observe(scroller);
      if (primaryGroup) observer.observe(primaryGroup);
    }

    const rafId = requestAnimationFrame(measureAndAlign);
    window.addEventListener("resize", measureAndAlign);
    return () => {
      cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener("resize", measureAndAlign);
    };
  }, [domains.length, embedded, isInfinite, overflowState.passCount, caddyOnline]);

  const wrapInfiniteScroll = useCallback(() => {
    if (!isInfinite) return 0;
    const scroller = scrollerRef.current;
    const primaryGroup = primaryGroupRef.current;
    if (!scroller || !primaryGroup) return 0;

    const setWidth = primaryGroup.offsetWidth;
    if (setWidth <= 0) return 0;

    const maxScroll = scroller.scrollWidth - scroller.clientWidth;
    if (maxScroll < setWidth * 2) return 0;

    const low = setWidth;
    const high = setWidth * 2;
    let totalShift = 0;

    if (scroller.scrollLeft < low) {
      const steps = Math.ceil((low - scroller.scrollLeft) / setWidth);
      const shift = steps * setWidth;
      scroller.scrollLeft += shift;
      totalShift = shift;
    } else if (scroller.scrollLeft >= high) {
      const steps = Math.floor((scroller.scrollLeft - low) / setWidth);
      const shift = steps * setWidth;
      scroller.scrollLeft -= shift;
      totalShift = -shift;
    }

    if (totalShift !== 0 && dragStateRef.current.isDown) {
      dragStateRef.current.scrollLeft += totalShift;
    }

    return totalShift;
  }, [isInfinite]);

  // Fallback JS scroll-driven 3D concave arc for browsers lacking view(inline)
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || domains.length === 0) return;
    if (typeof window === "undefined") return;

    if (!isInfinite) {
      for (const { el } of allCardRefs.current.values()) {
        if (el.style.transform) {
          el.style.transform = "";
        }
      }
      return;
    }

    const supportsViewTimeline =
      typeof CSS !== "undefined" &&
      CSS.supports("(animation-timeline: view()) and (animation-range: entry)");
    const prefersMotion = window.matchMedia("(prefers-reduced-motion: no-preference)").matches;

    if (supportsViewTimeline || !prefersMotion) {
      return;
    }

    const updateArc = () => {
      const rect = scroller.getBoundingClientRect();
      if (rect.width === 0) return;

      for (const { el } of allCardRefs.current.values()) {
        const cardRect = el.getBoundingClientRect();
        const centerOffset =
          (cardRect.left + cardRect.width / 2 - rect.left) / rect.width;
        const clamped = Math.max(0, Math.min(1, centerOffset));
        const distFromCenter = (clamped - 0.5) * 2; // -1 left .. 0 center .. +1 right
        const rotateY = -distFromCenter * 22;
        const scale = 0.86 + Math.abs(distFromCenter) * 0.2;
        el.style.transform = `perspective(1200px) rotateY(${rotateY.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
      }
    };

    scroller.addEventListener("scroll", updateArc, { passive: true });
    window.addEventListener("resize", updateArc);
    updateArc();

    return () => {
      scroller.removeEventListener("scroll", updateArc);
      window.removeEventListener("resize", updateArc);
    };
  }, [domains, isInfinite, overflowState.passCount]);

  // Smooth velocity-eased idle horizontal auto-scroll for the unified login preview
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!autoScroll || !scroller || !isInfinite) return;
    if (typeof window === "undefined") return;

    const prefersMotion = window.matchMedia("(prefers-reduced-motion: no-preference)").matches;
    if (!prefersMotion) return;

    let rafId = 0;
    let lastTs = performance.now();
    let virtualScroll = scroller.scrollLeft;
    let currentSpeed = 0;
    let lastActiveSync = 0;

    const step = (now: number) => {
      const dt = Math.min((now - lastTs) / 1000, 0.05);
      lastTs = now;

      const isDirectInput =
        dragStateRef.current.isDown || now < wheelDirectUntilRef.current;
      const isInteracting =
        hoverPauseRef.current ||
        focusPauseRef.current ||
        dragStateRef.current.isDown ||
        now < interactionPauseUntilRef.current;

      if (isInteracting !== lastInteractingRef.current) {
        lastInteractingRef.current = isInteracting;
        onInteractingChangeRef.current?.(isInteracting);
      }

      const shouldHold = pausedRef.current || isInteracting;

      if (isDirectInput) {
        currentSpeed = 0;
        virtualScroll = scroller.scrollLeft;
      } else {
        const targetSpeed = shouldHold ? 0 : 28;
        const rate = targetSpeed === 0 ? 6.5 : 2.2;
        currentSpeed += (targetSpeed - currentSpeed) * Math.min(1, dt * rate);

        if (currentSpeed < 0.05 && targetSpeed === 0) {
          currentSpeed = 0;
          virtualScroll = scroller.scrollLeft;
        } else {
          const setWidth = primaryGroupRef.current?.offsetWidth ?? 0;
          if (setWidth > 0) {
            if (Math.abs(scroller.scrollLeft - virtualScroll) > 4) {
              virtualScroll = scroller.scrollLeft;
            }
            virtualScroll += currentSpeed * dt;
            scroller.scrollLeft = virtualScroll;
            const shift = wrapInfiniteScroll();
            if (shift !== 0) {
              virtualScroll += shift;
            }
          }
        }
      }

      if (!shouldHold && now - lastActiveSync > 350) {
        lastActiveSync = now;
        const rect = scroller.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        let closestId: string | null = null;
        let closestDist = Infinity;

        for (const { domainId, el } of allCardRefs.current.values()) {
          const cardRect = el.getBoundingClientRect();
          const dist = Math.abs(cardRect.left + cardRect.width / 2 - centerX);
          if (dist < closestDist) {
            closestDist = dist;
            closestId = domainId;
          }
        }
        if (closestId) {
          setActiveId((prev) => (prev === closestId ? prev : closestId));
        }
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [autoScroll, isInfinite, wrapInfiniteScroll]);

  const handleRefreshSnapshots = useCallback(async () => {
    if (demoMode) {
      setRefreshingSnapshots(true);
      setSnapshots((prev) => prev.map((s) => ({ ...s, status: "capturing" })));
      setTimeout(() => {
        setSnapshots(initialData.snapshots);
        setRefreshingSnapshots(false);
      }, 650);
      return;
    }

    setRefreshingSnapshots(true);
    try {
      const res = await fetch("/api/snapshots", { method: "POST" });
      if (res.ok) {
        const data = (await res.json()) as { snapshots: SnapshotMeta[] };
        setSnapshots(data.snapshots);
        setCaddyError(null);
      }
    } finally {
      setRefreshingSnapshots(false);
    }
  }, [demoMode, initialData.snapshots]);

  // Non-passive wheel listener so vertical mouse wheel translates cleanly to horizontal scroll
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const onWheel = (event: WheelEvent) => {
      if (scroller.scrollWidth <= scroller.clientWidth) return;
      const now = performance.now();
      wheelDirectUntilRef.current = now + 260;
      interactionPauseUntilRef.current = now + 1800;

      if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault();
        scroller.scrollLeft += event.deltaY;
        wrapInfiniteScroll();
      }
    };

    scroller.addEventListener("wheel", onWheel, { passive: false });
    return () => scroller.removeEventListener("wheel", onWheel);
  }, [wrapInfiniteScroll, domains.length, caddyOnline]);

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    const scroller = scrollerRef.current;
    if (!scroller || scroller.scrollWidth <= scroller.clientWidth) return;
    interactionPauseUntilRef.current = performance.now() + 1800;
    dragStateRef.current = {
      isDown: true,
      startX: event.clientX,
      scrollLeft: scroller.scrollLeft,
      moved: false,
    };
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const scroller = scrollerRef.current;
    const state = dragStateRef.current;
    if (!scroller || !state.isDown) return;
    const delta = event.clientX - state.startX;
    if (Math.abs(delta) > 6) {
      state.moved = true;
    }
    scroller.scrollLeft = state.scrollLeft - delta;
    wrapInfiniteScroll();
  }

  function handlePointerUp() {
    dragStateRef.current.isDown = false;
    setTimeout(() => {
      dragStateRef.current.moved = false;
    }, 0);
  }

  const focusDomainCard = useCallback(
    (id: string) => {
      setActiveId(id);
      interactionPauseUntilRef.current = performance.now() + 2500;
      const scroller = scrollerRef.current;
      if (!scroller) return;

      const scrollerRect = scroller.getBoundingClientRect();
      const viewportCenter = scrollerRect.left + scrollerRect.width / 2;

      let bestEl: HTMLElement | null = null;
      let bestDist = Infinity;

      for (const pass of ribbonPasses) {
        const entry = allCardRefs.current.get(`${id}-${pass}`);
        if (!entry) continue;
        const rect = entry.el.getBoundingClientRect();
        const dist = Math.abs(rect.left + rect.width / 2 - viewportCenter);
        if (dist < bestDist) {
          bestDist = dist;
          bestEl = entry.el;
        }
      }

      if (bestEl && scroller.scrollWidth > scroller.clientWidth) {
        const rect = bestEl.getBoundingClientRect();
        const deltaToCenter = rect.left + rect.width / 2 - viewportCenter;
        scroller.scrollTo({
          left: scroller.scrollLeft + deltaToCenter,
          behavior: "smooth",
        });
      }
    },
    [ribbonPasses]
  );

  const domainIndexStrip = (
    <div className="w-full max-w-5xl mx-auto px-4 sm:px-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-zinc-400">
      {domains.map((domain) => {
        const isActive = activeDomain?.id === domain.id;
        if (demoMode) {
          return (
            <button
              key={domain.id}
              type="button"
              onMouseEnter={() => focusDomainCard(domain.id)}
              onClick={() => focusDomainCard(domain.id)}
              className={`font-mono transition cursor-pointer ${
                isActive ? "text-zinc-900 font-medium" : "hover:text-zinc-700"
              }`}
            >
              {domain.label}
            </button>
          );
        }
        return (
          <Link
            key={domain.id}
            href={`/domains/${encodeURIComponent(domain.id)}`}
            onMouseEnter={() => focusDomainCard(domain.id)}
            className={`font-mono transition ${
              isActive ? "text-zinc-900 font-medium" : "hover:text-zinc-700"
            }`}
          >
            {domain.label}
          </Link>
        );
      })}
    </div>
  );

  return (
    <div
      className={`${
        embedded ? "h-full py-5" : "min-h-screen py-6"
      } flex flex-col justify-between`}
    >
      {/* Integrated canvas corner marks (omitted inside embedded login preview) */}
      {!embedded ? (
        <div className="w-full max-w-6xl mx-auto px-4 sm:px-8 flex items-center justify-between text-xs text-zinc-500">
          <div className="flex items-center gap-2.5">
            <span className="font-serif text-base tracking-tight text-zinc-900">
              FrankenPanel
            </span>
            <span
              className={`inline-block h-1.5 w-1.5 rounded-full ${
                caddyOnline ? "bg-emerald-500" : "bg-rose-500"
              }`}
              title={caddyOnline ? "Caddy Online" : "Caddy Offline"}
            />
            <span className="hidden sm:inline text-zinc-400">
              {caddyOnline ? "Caddy live" : "Caddy unreachable"}
            </span>
          </div>

          <div className="font-mono text-[11px] text-zinc-500">
            {domains.length} {domains.length === 1 ? "domain" : "domains"} ·{" "}
            {initialData.siteCount} {initialData.siteCount === 1 ? "folder" : "folders"}
          </div>
        </div>
      ) : (
        <div aria-hidden="true" />
      )}

      {/* Main Centered Gallery Stage */}
      <div
        className={`flex-1 flex flex-col items-center justify-center ${
          embedded ? "py-3" : "py-6 sm:py-10"
        }`}
      >
        <div
          className={`max-w-2xl mx-auto text-center px-4 ${
            embedded ? "mb-4" : "mb-8 sm:mb-10"
          }`}
        >
          <h1
            className={`font-serif tracking-tight text-zinc-900 leading-[1.1] ${
              embedded ? "text-2xl xl:text-3xl" : "text-4xl sm:text-5xl"
            }`}
          >
            Configured sites, in live view
          </h1>
        </div>

        {!caddyOnline ? (
          <div className="w-full max-w-lg rounded-2xl border border-rose-200 bg-white px-6 py-6 text-center space-y-3 my-6">
            <p className="font-serif text-xl text-zinc-900">
              Caddy Admin API is offline
            </p>
            {caddyError ? (
              <p className="font-mono text-xs text-rose-700 break-all">{caddyError}</p>
            ) : null}
            <p className="text-xs text-zinc-500">
              Edit your Caddyfile or verify FrankenPHP is running on the internal network.
            </p>
          </div>
        ) : domains.length === 0 ? (
          <div className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white px-6 py-10 text-center space-y-3 my-6">
            <p className="font-serif text-xl text-zinc-900">No domains configured yet</p>
            <p className="text-sm text-zinc-500">
              Add a site block in Caddyfile or upload site files to begin capturing snapshots.
            </p>
          </div>
        ) : (
          <div className="w-full focus-within:[&:has(>:focus-visible)]:ring-2 focus-within:[&:has(>:focus-visible)]:ring-violet-400">
            <div
              ref={scrollerRef}
              tabIndex={0}
              role="region"
              aria-label="Configured sites gallery"
              onScroll={wrapInfiniteScroll}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onMouseEnter={() => {
                hoverPauseRef.current = true;
              }}
              onMouseLeave={() => {
                hoverPauseRef.current = false;
                handlePointerUp();
              }}
              onFocus={() => {
                focusPauseRef.current = true;
              }}
              onBlur={() => {
                focusPauseRef.current = false;
              }}
              className={`gallery-ribbon ${
                isInfinite && !autoScroll ? "gallery-ribbon-mask " : ""
              }overflow-x-auto focus:outline-none`}
            >
              <div
                className={
                  isInfinite
                    ? "flex w-max items-center"
                    : `flex w-full items-center justify-center ${
                        embedded ? "px-4 py-6" : "px-8 py-10"
                      }`
                }
              >
                {ribbonPasses.map((pass) => {
                  const isDuplicate = isInfinite && pass !== primaryPass;
                  return (
                    <div
                      key={pass}
                      ref={pass === primaryPass ? primaryGroupRef : undefined}
                      aria-hidden={isDuplicate ? "true" : undefined}
                      className={`flex shrink-0 items-center ${
                        isInfinite
                          ? embedded
                            ? "gap-5 pr-5 py-6"
                            : "gap-5 sm:gap-7 pr-5 sm:pr-7 py-10"
                          : embedded
                            ? "gap-5"
                            : "gap-5 sm:gap-7"
                      }`}
                    >
                      {domains.map((domain) => {
                        const refKey = `${domain.id}-${pass}`;
                        const snap = snapshotMap.get(domain.id);
                        const version = snap?.capturedAt ?? "init";
                        const isReady = snap?.status === "ready";
                        const isError = snap?.status === "error";
                        const isImageLoaded = loadedVersions[domain.id] === version;
                        const snapshotUrl = getSnapshotUrl
                          ? getSnapshotUrl(domain, version)
                          : `/api/snapshots/${encodeURIComponent(domain.id)}?v=${encodeURIComponent(version)}`;

                        const cardClassName = `group relative shrink-0 ${
                          embedded ? "w-[270px] xl:w-[320px]" : "w-[280px] sm:w-[340px]"
                        } aspect-[16/10] rounded-2xl border border-zinc-200/90 bg-white overflow-hidden shadow-[0_20px_48px_-26px_rgba(20,20,22,0.28)] transition duration-300 hover:-translate-y-1.5 hover:border-violet-300 focus-visible:outline-2 focus-visible:outline-violet-500 focus-visible:outline-offset-4 ${
                          isInfinite ? "gallery-ribbon-card-arc" : ""
                        }`;

                        const cardInner = (
                          <>
                            {!isReady || !isImageLoaded ? (
                              <div className="absolute inset-0 skeleton-shimmer" />
                            ) : null}

                            {isReady ? (
                              <img
                                ref={(img) => {
                                  if (
                                    img &&
                                    img.complete &&
                                    img.naturalWidth > 0 &&
                                    loadedVersions[domain.id] !== version
                                  ) {
                                    setLoadedVersions((prev) =>
                                      prev[domain.id] === version
                                        ? prev
                                        : { ...prev, [domain.id]: version }
                                    );
                                  }
                                }}
                                src={snapshotUrl}
                                alt={`Snapshot of ${domain.label}`}
                                draggable={false}
                                onLoad={() =>
                                  setLoadedVersions((prev) => ({
                                    ...prev,
                                    [domain.id]: version,
                                  }))
                                }
                                className={`relative z-10 h-full w-full object-cover object-top transition-opacity duration-500 ${
                                  isImageLoaded ? "opacity-100" : "opacity-0"
                                }`}
                              />
                            ) : isError ? (
                              <div className="relative z-10 h-full w-full flex flex-col justify-between p-5 bg-gradient-to-br from-zinc-50 to-zinc-100/80">
                                <span className="font-mono text-[11px] text-zinc-400">
                                  Snapshot unavailable
                                </span>
                                <div>
                                  <p className="font-serif text-lg text-zinc-900 truncate">
                                    {domain.label}
                                  </p>
                                  <p className="text-[11px] text-zinc-500 mt-1 line-clamp-2">
                                    {snap?.error || "Unable to render preview"}
                                  </p>
                                </div>
                              </div>
                            ) : (
                              <div className="relative z-10 h-full w-full flex flex-col justify-end p-5">
                                <span className="font-mono text-[11px] text-zinc-500">
                                  {domain.label}
                                </span>
                              </div>
                            )}

                            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-zinc-950/75 via-zinc-950/25 to-transparent px-4 pb-3.5 pt-10 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-200">
                              <p className="font-mono text-xs text-white truncate">
                                {domain.label}
                              </p>
                              {domain.target ? (
                                <p className="text-[11px] text-zinc-200/90 truncate mt-0.5">
                                  {domain.target}
                                </p>
                              ) : null}
                            </div>
                          </>
                        );

                        if (demoMode) {
                          return (
                            <button
                              key={refKey}
                              type="button"
                              tabIndex={isDuplicate ? -1 : undefined}
                              ref={(el) => {
                                if (el) {
                                  allCardRefs.current.set(refKey, {
                                    domainId: domain.id,
                                    el,
                                  });
                                } else {
                                  allCardRefs.current.delete(refKey);
                                }
                              }}
                              onClick={() => {
                                if (dragStateRef.current.moved) return;
                                focusDomainCard(domain.id);
                              }}
                              onMouseEnter={() => setActiveId(domain.id)}
                              onFocus={() => setActiveId(domain.id)}
                              className={`${cardClassName} text-left cursor-pointer`}
                            >
                              {cardInner}
                            </button>
                          );
                        }

                        return (
                          <Link
                            key={refKey}
                            tabIndex={isDuplicate ? -1 : undefined}
                            ref={(el) => {
                              if (el) {
                                allCardRefs.current.set(refKey, {
                                  domainId: domain.id,
                                  el,
                                });
                              } else {
                                allCardRefs.current.delete(refKey);
                              }
                            }}
                            href={`/domains/${encodeURIComponent(domain.id)}`}
                            draggable={false}
                            onClick={(e) => {
                              if (dragStateRef.current.moved) {
                                e.preventDefault();
                              }
                            }}
                            onMouseEnter={() => setActiveId(domain.id)}
                            onFocus={() => setActiveId(domain.id)}
                            className={cardClassName}
                          >
                            {cardInner}
                          </Link>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Active site editorial readout + centered dark floating dock (omitted in embedded login preview) */}
        {embedded ? (
          <div className="mt-2 w-full">{domainIndexStrip}</div>
        ) : (
          <div className="mt-4 flex flex-col items-center text-center gap-5 px-4">
            {activeDomain ? (
              <div className="space-y-1 min-h-[44px]">
                <p className="text-sm font-medium text-zinc-900">
                  <span className="font-mono">{activeDomain.label}</span>
                  {activeDomain.target ? (
                    <span className="text-zinc-500 font-normal">
                      {" "}
                      &mdash; {activeDomain.target}
                    </span>
                  ) : null}
                </p>
                <p className="text-xs text-zinc-500">
                  {activeSnapshot?.status === "ready" && activeSnapshot.capturedAt ? (
                    <>
                      Snapshot{" "}
                      <time dateTime={activeSnapshot.capturedAt}>
                        {formatUtcTime(activeSnapshot.capturedAt)}
                      </time>
                      {activeSnapshot.httpStatus ? ` · HTTP ${activeSnapshot.httpStatus}` : ""}
                    </>
                  ) : activeSnapshot?.status === "capturing" ||
                    activeSnapshot?.status === "pending" ? (
                    "Capturing live preview..."
                  ) : (
                    "Click card to open domain configuration"
                  )}
                </p>
              </div>
            ) : null}

            <EditorialNav
              variant="dock"
              demoMode={demoMode}
              onRefreshSnapshots={caddyOnline ? handleRefreshSnapshots : undefined}
              refreshingSnapshots={refreshingSnapshots}
            />
          </div>
        )}
      </div>

      {/* Subtle bottom domain index strip (on full dashboard; embedded places it right under the ribbon) */}
      {!embedded ? <footer className="pt-4">{domainIndexStrip}</footer> : null}
    </div>
  );
}
