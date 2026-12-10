import type { NextRequest } from "next/server";

const WINDOW_MS = 5 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 8;
const MAX_TRACKED_IPS = 2000;

type AttemptEntry = {
  count: number;
  resetAt: number;
};

type GlobalRateLimitStore = typeof globalThis & {
  __frankenpanelLoginAttempts?: Map<string, AttemptEntry>;
};

function getAttemptsMap(): Map<string, AttemptEntry> {
  const store = globalThis as GlobalRateLimitStore;
  if (!store.__frankenpanelLoginAttempts) {
    store.__frankenpanelLoginAttempts = new Map();
  }
  return store.__frankenpanelLoginAttempts;
}

function pruneExpired(map: Map<string, AttemptEntry>, now: number): void {
  for (const [key, entry] of map.entries()) {
    if (entry.resetAt <= now) {
      map.delete(key);
    }
  }
  while (map.size > MAX_TRACKED_IPS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/**
 * Extract the client IP using the rightmost X-Forwarded-For entry
 * appended by the trusted reverse proxy, falling back to X-Real-IP.
 */
export function getClientIp(request: NextRequest): string {
  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      return parts[parts.length - 1];
    }
  }

  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) {
    return realIp;
  }

  return "unknown";
}

export function checkLoginRateLimit(ip: string): {
  allowed: boolean;
  retryAfterSeconds: number;
} {
  const now = Date.now();
  const map = getAttemptsMap();
  pruneExpired(map, now);

  const entry = map.get(ip);
  if (!entry || entry.resetAt <= now) {
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (entry.count >= MAX_FAILED_ATTEMPTS) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

export function recordFailedLogin(ip: string): void {
  const now = Date.now();
  const map = getAttemptsMap();
  pruneExpired(map, now);

  const existing = map.get(ip);
  if (!existing || existing.resetAt <= now) {
    map.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return;
  }

  existing.count += 1;
}

export function clearFailedLogins(ip: string): void {
  getAttemptsMap().delete(ip);
}
