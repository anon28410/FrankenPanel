import type { ConfiguredDomain } from "./caddy";

export type BubbleBlobConfig = {
  color: string;
  sizePercent: number;
  leftPercent: number;
  topPercent: number;
  opacity: number;
  durationSec: number;
  delaySec: number;
  radius: string;
  keyframe: "a" | "b" | "c";
};

export type DomainBubbleVisual = {
  surface: string;
  tintBorder: string;
  blobs: [BubbleBlobConfig, BubbleBlobConfig, BubbleBlobConfig];
};

const PALETTES: Array<{
  surface: string;
  tintBorder: string;
  colors: [string, string, string];
}> = [
  {
    surface: "#FAF9FE",
    tintBorder: "rgba(167, 139, 250, 0.25)",
    colors: ["#C4B5FD", "#DDD6FE", "#A78BFA"],
  },
  {
    surface: "#F7FAFE",
    tintBorder: "rgba(125, 211, 252, 0.28)",
    colors: ["#BAE6FD", "#C7D2FE", "#93C5FD"],
  },
  {
    surface: "#FDF8FA",
    tintBorder: "rgba(251, 182, 206, 0.28)",
    colors: ["#FBCFE8", "#DDD6FE", "#FDE68A"],
  },
  {
    surface: "#F6FBF9",
    tintBorder: "rgba(110, 231, 183, 0.28)",
    colors: ["#A7F3D0", "#BAE6FD", "#C4B5FD"],
  },
  {
    surface: "#FCF9F6",
    tintBorder: "rgba(253, 186, 116, 0.28)",
    colors: ["#FED7AA", "#FBCFE8", "#DDD6FE"],
  },
  {
    surface: "#F8F9FD",
    tintBorder: "rgba(165, 180, 252, 0.28)",
    colors: ["#A5B4FC", "#E9D5FF", "#BFDBFE"],
  },
  {
    surface: "#F6FAFB",
    tintBorder: "rgba(103, 232, 249, 0.28)",
    colors: ["#A5F3FC", "#C4B5FD", "#CCFBF1"],
  },
  {
    surface: "#FAF8FC",
    tintBorder: "rgba(216, 180, 254, 0.28)",
    colors: ["#E9D5FF", "#FECDD3", "#C7D2FE"],
  },
];

const ORGANIC_RADII = [
  "58% 42% 63% 37% / 44% 56% 44% 56%",
  "41% 59% 46% 54% / 62% 38% 58% 42%",
  "64% 36% 49% 51% / 48% 61% 39% 52%",
  "47% 53% 38% 62% / 55% 45% 60% 40%",
];

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function nextPrng(state: number): number {
  let x = state || 1;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return x >>> 0;
}

/**
 * Derive a deterministic, unique blurred bubble-morph composition for a domain.
 */
export function getDomainBubbleVisual(seed: string): DomainBubbleVisual {
  const hash = fnv1a32(seed || "default-domain");
  const palette = PALETTES[hash % PALETTES.length];

  let s = nextPrng(hash ^ 0x9e3779b9);
  const pick = (min: number, max: number) => {
    s = nextPrng(s);
    return min + (s % (max - min + 1));
  };

  const makeBlob = (
    color: string,
    keyframe: "a" | "b" | "c",
    quadrantLeft: [number, number],
    quadrantTop: [number, number],
    baseSize: [number, number]
  ): BubbleBlobConfig => ({
    color,
    sizePercent: pick(baseSize[0], baseSize[1]),
    leftPercent: pick(quadrantLeft[0], quadrantLeft[1]),
    topPercent: pick(quadrantTop[0], quadrantTop[1]),
    opacity: 0.48 + pick(0, 22) / 100,
    durationSec: pick(12, 19),
    delaySec: -pick(1, 14),
    radius: ORGANIC_RADII[pick(0, ORGANIC_RADII.length - 1)],
    keyframe,
  });

  return {
    surface: palette.surface,
    tintBorder: palette.tintBorder,
    blobs: [
      makeBlob(palette.colors[0], "a", [-14, 24], [-18, 22], [54, 70]),
      makeBlob(palette.colors[1], "b", [34, 68], [-12, 28], [48, 66]),
      makeBlob(palette.colors[2], "c", [10, 52], [32, 68], [50, 68]),
    ],
  };
}

/**
 * Resolve a clean browser-openable URL for a configured domain or port listener.
 */
export function resolveDomainExternalUrl(domain: ConfiguredDomain): string {
  const ports = domain.listen
    .map((entry) => entry.match(/:(\d{1,5})$/)?.[1] ?? null)
    .filter((p): p is string => Boolean(p));

  const rawHost =
    domain.hosts.length > 0 && !domain.hosts[0].startsWith(":")
      ? domain.hosts[0].replace(/^\*\./, "")
      : null;

  if (rawHost) {
    const prefersHttp =
      ports.length > 0 && !ports.includes("443") && ports.includes("80");
    const nonStandardPort = ports.find((p) => p !== "80" && p !== "443");
    if (nonStandardPort) {
      const protocol = nonStandardPort === "8443" ? "https" : "http";
      return `${protocol}://${rawHost}:${nonStandardPort}/`;
    }
    const protocol = prefersHttp ? "http" : "https";
    return `${protocol}://${rawHost}/`;
  }

  const labelPort = domain.label.match(/^:(\d{1,5})$/)?.[1] ?? null;
  const port = labelPort || ports[0] || "80";
  const protocol = port === "443" ? "https" : "http";
  const defaultPort = protocol === "https" ? "443" : "80";
  const portSuffix = port === defaultPort ? "" : `:${port}`;
  return `${protocol}://localhost${portSuffix}/`;
}
