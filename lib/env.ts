import fsSync from "node:fs";
import path from "node:path";

/**
 * Return configured admin credentials from environment variables,
 * or null if either ADMIN_USERNAME or ADMIN_PASSWORD is unset.
 */
export function getAdminCredentials(): { username: string; password: string } | null {
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  if (!username || !password) {
    return null;
  }
  return { username, password };
}

/**
 * Return the HS256 signing secret encoded as bytes.
 * Requires at least 32 characters in SESSION_SECRET.
 */
export function getSessionSecret(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET must be set and at least 32 characters long.");
  }
  return new TextEncoder().encode(secret);
}

/**
 * Return the internal Caddy Admin API base URL without a trailing slash.
 */
export function getCaddyAdminUrl(): string {
  const raw = process.env.CADDY_ADMIN_URL?.trim() || "http://frankenphp:2019";
  return raw.replace(/\/+$/, "");
}

/**
 * Return the resolved path to the shared sites directory.
 */
export function getSitesDir(): string {
  return path.resolve(/*turbopackIgnore: true*/ process.env.SITES_DIR?.trim() || "/app/sites");
}

/**
 * Return the resolved path to the mounted Caddyfile.
 */
export function getCaddyfilePath(): string {
  return path.resolve(
    /*turbopackIgnore: true*/ process.env.CADDYFILE_PATH?.trim() || "/etc/caddy/Caddyfile"
  );
}

/**
 * Return whether an explicit SITES_DIR env var was provided.
 */
export function hasExplicitSitesDir(): boolean {
  return Boolean(process.env.SITES_DIR?.trim());
}

/**
 * Return whether the Caddyfile self-lockout guard warning is enabled (true by default).
 */
export function isLockoutGuardEnabled(): boolean {
  const raw = process.env.ENABLE_LOCKOUT_GUARD?.trim().toLowerCase();
  if (!raw) return true;
  return !["false", "0", "no", "off"].includes(raw);
}

/**
 * Return the configured panel domain used for self-lockout warnings.
 */
export function getPanelDomain(): string {
  return process.env.PANEL_DOMAIN?.trim() || "";
}

/**
 * Return the periodic site snapshot interval in milliseconds (default 5 minutes, min 30 seconds).
 */
export function getSnapshotIntervalMs(): number {
  const raw = process.env.SNAPSHOT_INTERVAL_MS?.trim();
  if (!raw) return 300_000;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 30_000) {
    return 300_000;
  }
  return parsed;
}

/**
 * Resolve an installed Chromium/Chrome executable path, or null if none is present.
 */
export function getChromiumPath(): string | null {
  const configured = process.env.CHROMIUM_PATH?.trim();
  const candidates = [
    configured,
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    try {
      if (fsSync.existsSync(/*turbopackIgnore: true*/ candidate)) {
        return candidate;
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}
