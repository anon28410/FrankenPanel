import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { jwtVerify, SignJWT } from "jose";
import { getAdminCredentials, getPanelDomain, getSessionSecret } from "./env";

export const SESSION_COOKIE_NAME = "frankenpanel_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24;

const JWT_ISSUER = "frankenpanel";
const JWT_AUDIENCE = "frankenpanel-admin";
const MAX_REVOKED_TOKENS = 1000;
const VALID_HOST_HEADER_RE = /^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])(?::\d{1,5})?$/i;

export type SessionPayload = {
  username: string;
};

type GlobalRevocationStore = typeof globalThis & {
  __frankenpanelRevokedTokens?: Map<string, number>;
};

function getRevokedTokensMap(): Map<string, number> {
  const store = globalThis as GlobalRevocationStore;
  if (!store.__frankenpanelRevokedTokens) {
    store.__frankenpanelRevokedTokens = new Map();
  }
  return store.__frankenpanelRevokedTokens;
}

function pruneRevokedTokens(map: Map<string, number>, now = Date.now()): void {
  for (const [jti, expMs] of map.entries()) {
    if (expMs <= now) {
      map.delete(jti);
    }
  }
  while (map.size > MAX_REVOKED_TOKENS) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

/**
 * Derive an HMAC signing key bound to SESSION_SECRET and current admin credentials
 * so rotating credentials or secret invalidates all previously issued JWTs.
 */
function getEffectiveSigningKey(): Uint8Array {
  const secret = getSessionSecret();
  const creds = getAdminCredentials();
  if (!creds) {
    throw new Error("Admin credentials are not configured.");
  }
  const digest = crypto
    .createHmac("sha256", secret)
    .update(`${creds.username}\0${creds.password}`, "utf8")
    .digest();
  return new Uint8Array(digest);
}

function extractHostname(hostHeader: string): string {
  const trimmed = hostHeader.trim();
  if (trimmed.startsWith("[")) {
    const endBracket = trimmed.indexOf("]");
    if (endBracket !== -1) {
      return trimmed.slice(0, endBracket + 1);
    }
  }
  const colonIdx = trimmed.indexOf(":");
  return colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx);
}

function isLocalhostHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized === "[::1]"
  );
}

function getValidatedHostHeader(request: NextRequest): string | null {
  const raw = request.headers.get("host")?.trim();
  if (!raw || !VALID_HOST_HEADER_RE.test(raw)) {
    return null;
  }
  return raw;
}

export function parseConfiguredPanelOrigin(): {
  origin: string;
  host: string;
  hostname: string;
  protocol: "http" | "https";
} | null {
  const raw = getPanelDomain().trim();
  if (!raw || raw.startsWith(":") || raw.includes("*")) {
    return null;
  }

  const withScheme =
    raw.startsWith("http://") || raw.startsWith("https://") ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname || (url.protocol !== "http:" && url.protocol !== "https:")) {
      return null;
    }
    return {
      origin: url.origin,
      host: url.host.toLowerCase(),
      hostname: url.hostname.toLowerCase(),
      protocol: url.protocol === "http:" ? "http" : "https",
    };
  } catch {
    return null;
  }
}

/**
 * Constant-time string comparison using SHA-256 digests so lengths never leak.
 */
export function timingSafeStringEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash("sha256").update(a, "utf8").digest();
  const digestB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/**
 * Verify username and password against ADMIN_USERNAME and ADMIN_PASSWORD
 * using constant-time comparison without short-circuiting.
 */
export function verifyCredentials(username: string, password: string): boolean {
  const creds = getAdminCredentials();
  if (!creds) {
    return false;
  }
  const userMatches = timingSafeStringEqual(username, creds.username);
  const passMatches = timingSafeStringEqual(password, creds.password);
  return userMatches && passMatches;
}

/**
 * Sign a stateless JWT session token bound to the current admin credentials.
 */
export async function signSessionToken(username: string): Promise<string> {
  const key = getEffectiveSigningKey();
  return new SignJWT({ sub: username })
    .setProtectedHeader({ alg: "HS256" })
    .setJti(crypto.randomUUID())
    .setIssuedAt()
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setExpirationTime(`${SESSION_MAX_AGE_SECONDS}s`)
    .sign(key);
}

/**
 * Verify a stateless JWT session token, pin HS256, check credential binding,
 * and reject revoked token JTIs.
 */
export async function verifySessionToken(
  token: string | undefined | null
): Promise<SessionPayload | null> {
  if (!token) {
    return null;
  }
  try {
    const creds = getAdminCredentials();
    if (!creds) {
      return null;
    }
    const key = getEffectiveSigningKey();
    const { payload } = await jwtVerify(token, key, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithms: ["HS256"],
    });
    if (
      typeof payload.sub !== "string" ||
      payload.sub.length === 0 ||
      !timingSafeStringEqual(payload.sub, creds.username)
    ) {
      return null;
    }

    if (typeof payload.jti === "string" && payload.jti.length > 0) {
      const revoked = getRevokedTokensMap();
      pruneRevokedTokens(revoked);
      if (revoked.has(payload.jti)) {
        return null;
      }
    }

    return { username: creds.username };
  } catch {
    return null;
  }
}

/**
 * Ephemerally revoke a session token's JTI in memory until its expiration.
 */
export async function revokeSessionToken(token: string | undefined | null): Promise<void> {
  if (!token) return;
  try {
    const key = getEffectiveSigningKey();
    const { payload } = await jwtVerify(token, key, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithms: ["HS256"],
    });
    if (typeof payload.jti === "string" && payload.jti.length > 0) {
      const revoked = getRevokedTokensMap();
      const expMs =
        typeof payload.exp === "number"
          ? payload.exp * 1000
          : Date.now() + SESSION_MAX_AGE_SECONDS * 1000;
      revoked.set(payload.jti, expMs);
      pruneRevokedTokens(revoked);
    }
  } catch {
    // Ignore invalid/expired tokens during logout
  }
}

/**
 * Determine whether the session cookie should include the Secure attribute.
 * Never allows spoofed forwarded headers to downgrade Secure cookies in production.
 */
export function shouldUseSecureCookie(request: NextRequest): boolean {
  if (
    process.env.NODE_ENV !== "production" ||
    process.env.ALLOW_INSECURE_COOKIES === "true"
  ) {
    return false;
  }

  const configured = parseConfiguredPanelOrigin();
  if (configured && !isLocalhostHostname(configured.hostname)) {
    return true;
  }

  const validatedHost = getValidatedHostHeader(request);
  const requestHost = validatedHost ? extractHostname(validatedHost) : "";
  const urlHost = request.nextUrl.hostname;
  const bothLocalhost =
    isLocalhostHostname(urlHost) &&
    (!requestHost || isLocalhostHostname(requestHost));

  const rawProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  const proto =
    rawProto === "http" || rawProto === "https"
      ? rawProto
      : request.nextUrl.protocol.replace(":", "").toLowerCase();

  if (proto === "http" && bothLocalhost) {
    return false;
  }

  return true;
}

/**
 * Construct a safe redirect URL grounded in PANEL_DOMAIN or validated Host header.
 */
export function buildSafePublicUrl(request: NextRequest, pathname: string): URL {
  const configured = parseConfiguredPanelOrigin();
  const validatedHost = getValidatedHostHeader(request);
  const validatedHostname = validatedHost ? extractHostname(validatedHost) : "";

  if (
    configured &&
    (process.env.NODE_ENV === "production" || !isLocalhostHostname(validatedHostname))
  ) {
    return new URL(pathname, configured.origin);
  }

  if (validatedHost) {
    const rawProto = request.headers
      .get("x-forwarded-proto")
      ?.split(",")[0]
      ?.trim()
      .toLowerCase();
    const proto =
      rawProto === "http" || rawProto === "https"
        ? rawProto
        : request.nextUrl.protocol === "https:"
          ? "https"
          : "http";
    return new URL(pathname, `${proto}://${validatedHost}`);
  }

  return new URL(pathname, request.url);
}

/**
 * Enforce strict same-origin checks to defeat same-site subdomain and cross-origin CSRF.
 */
export function verifySameOriginRequest(
  request: NextRequest,
  options?: { requireOriginHeader?: boolean }
): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin") {
    return false;
  }

  const configured = parseConfiguredPanelOrigin();
  const validatedHost = getValidatedHostHeader(request);
  const validatedHostname = validatedHost ? extractHostname(validatedHost) : "";

  const allowedHosts = new Set<string>();
  if (configured) {
    allowedHosts.add(configured.host);
  }
  if (
    validatedHost &&
    (!configured ||
      (process.env.NODE_ENV !== "production" && isLocalhostHostname(validatedHostname)))
  ) {
    allowedHosts.add(validatedHost.toLowerCase());
  }

  const rawOrigin = request.headers.get("origin")?.trim();
  let hasVerifiedOrigin = false;

  if (rawOrigin !== undefined) {
    if (!rawOrigin || rawOrigin === "null") {
      return false;
    }
    let originUrl: URL;
    try {
      originUrl = new URL(rawOrigin);
    } catch {
      return false;
    }
    if (originUrl.protocol !== "http:" && originUrl.protocol !== "https:") {
      return false;
    }
    if (!allowedHosts.has(originUrl.host.toLowerCase())) {
      return false;
    }
    if (
      process.env.NODE_ENV === "production" &&
      process.env.ALLOW_INSECURE_COOKIES !== "true" &&
      configured &&
      !isLocalhostHostname(configured.hostname) &&
      originUrl.protocol !== "https:"
    ) {
      return false;
    }
    hasVerifiedOrigin = true;
  }

  if (options?.requireOriginHeader && !hasVerifiedOrigin && secFetchSite !== "same-origin") {
    return false;
  }

  return true;
}

/**
 * Verify that the request declares Content-Type: application/json.
 */
export function isJsonContentType(request: NextRequest): boolean {
  const mediaType = request.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  return mediaType === "application/json";
}

/**
 * Read and verify the current session from an incoming NextRequest.
 */
export async function getRequestSession(request: NextRequest): Promise<SessionPayload | null> {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(token);
}

/**
 * Read and verify the current session from Next.js Server Component cookies().
 */
export async function getServerSession(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(token);
}
