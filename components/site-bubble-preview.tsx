"use client";

import { useMemo } from "react";
import { getDomainBubbleVisual } from "@/lib/domain-visuals";

export function SiteBubblePreview({
  seed,
  className = "",
}: {
  seed: string;
  className?: string;
}) {
  const visual = useMemo(() => getDomainBubbleVisual(seed), [seed]);

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 -z-10 overflow-hidden contain-paint ${className}`}
      style={{ backgroundColor: visual.surface }}
    >
      {visual.blobs.map((blob, index) => (
        <div
          key={index}
          className={`site-bubble-${blob.keyframe} absolute aspect-square blur-[32px]`}
          style={{
            backgroundColor: blob.color,
            width: `${blob.sizePercent}%`,
            left: `${blob.leftPercent}%`,
            top: `${blob.topPercent}%`,
            opacity: blob.opacity,
            borderRadius: blob.radius,
            animationDuration: `${blob.durationSec}s`,
            animationDelay: `${blob.delaySec}s`,
          }}
        />
      ))}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 50% 45%, rgba(255,255,255,0.42), rgba(255,255,255,0.12) 70%, rgba(255,255,255,0.35) 100%)",
        }}
      />
    </div>
  );
}
