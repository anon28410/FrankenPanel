import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { getCaddyAdminUrl, getCaddyfilePath, getSitesDir } from "./env";

export type ActiveRoute = {
  id: string;
  serverName: string;
  listen: string[];
  hosts: string[];
  paths: string[];
  handlerTypes: string[];
  target: string | null;
};

export type ConfiguredDomain = {
  id: string;
  label: string;
  hosts: string[];
  listen: string[];
  serverNames: string[];
  handlerTypes: string[];
  target: string | null;
  rootPath: string | null;
  siteFolder: string | null;
  upstreams: string[];
  routeCount: number;
};

export type CaddyStatusResult = {
  online: boolean;
  adminUrl: string;
  routes: ActiveRoute[];
  domains: ConfiguredDomain[];
  error?: string;
};

export type CaddyfileReadResult = {
  content: string;
  path: string;
  exists: boolean;
  error?: string;
};

export type CaddyfileReloadResult =
  | { ok: true; reloadedAt: string }
  | { ok: false; status: number; error: string };

type RawRecord = Record<string, unknown>;

function isRecord(value: unknown): value is RawRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.length > 0);
}

type CollectedHandlerInfo = {
  handlerTypes: string[];
  targets: string[];
};

function collectHandlerInfo(handlers: unknown, acc: CollectedHandlerInfo): void {
  if (!Array.isArray(handlers)) return;

  for (const rawHandler of handlers) {
    if (!isRecord(rawHandler)) continue;
    const handlerName = typeof rawHandler.handler === "string" ? rawHandler.handler : null;
    if (handlerName && !acc.handlerTypes.includes(handlerName)) {
      acc.handlerTypes.push(handlerName);
    }

    if (handlerName === "reverse_proxy" && Array.isArray(rawHandler.upstreams)) {
      const dials = rawHandler.upstreams
        .filter(isRecord)
        .map((upstream) => upstream.dial)
        .filter((dial): dial is string => typeof dial === "string" && dial.length > 0);
      if (dials.length > 0) {
        acc.targets.push(`upstream ${dials.join(", ")}`);
      }
    }

    if (handlerName === "vars" && typeof rawHandler.root === "string" && rawHandler.root.length > 0) {
      acc.targets.push(`root ${rawHandler.root}`);
    }

    if (
      (handlerName === "file_server" || handlerName === "php_server" || handlerName === "php") &&
      typeof rawHandler.root === "string" &&
      rawHandler.root.length > 0
    ) {
      acc.targets.push(`root ${rawHandler.root}`);
    }

    if (Array.isArray(rawHandler.routes)) {
      for (const subroute of rawHandler.routes) {
        if (isRecord(subroute)) {
          collectHandlerInfo(subroute.handle, acc);
        }
      }
    }
  }
}

/**
 * Parse active HTTP routes and servers from Caddy's /config/ JSON payload.
 */
export function parseCaddyRoutes(config: unknown): ActiveRoute[] {
  if (!isRecord(config)) return [];
  const apps = isRecord(config.apps) ? config.apps : null;
  const http = apps && isRecord(apps.http) ? apps.http : null;
  const servers = http && isRecord(http.servers) ? http.servers : null;
  if (!servers) return [];

  const parsed: ActiveRoute[] = [];

  for (const [serverName, rawServer] of Object.entries(servers)) {
    if (!isRecord(rawServer)) continue;
    const listen = asStringArray(rawServer.listen);
    const routes = Array.isArray(rawServer.routes) ? rawServer.routes : [];

    if (routes.length === 0) {
      parsed.push({
        id: `${serverName}:0`,
        serverName,
        listen,
        hosts: [],
        paths: [],
        handlerTypes: [],
        target: null,
      });
      continue;
    }

    routes.forEach((rawRoute, index) => {
      if (!isRecord(rawRoute)) return;
      const hosts: string[] = [];
      const paths: string[] = [];

      if (Array.isArray(rawRoute.match)) {
        for (const matcher of rawRoute.match) {
          if (!isRecord(matcher)) continue;
          for (const host of asStringArray(matcher.host)) {
            if (!hosts.includes(host)) hosts.push(host);
          }
          for (const p of asStringArray(matcher.path)) {
            if (!paths.includes(p)) paths.push(p);
          }
        }
      }

      const info: CollectedHandlerInfo = { handlerTypes: [], targets: [] };
      collectHandlerInfo(rawRoute.handle, info);

      const uniqueTargets = Array.from(new Set(info.targets));
      parsed.push({
        id: `${serverName}:${index}`,
        serverName,
        listen,
        hosts,
        paths,
        handlerTypes: info.handlerTypes.filter((h) => h !== "subroute"),
        target: uniqueTargets.length > 0 ? uniqueTargets.join(" · ") : null,
      });
    });
  }

  return parsed;
}

/**
 * Derive a deterministic URL-safe domain identifier from a domain or listen label.
 */
export function encodeDomainId(label: string): string {
  const trimmed = label.trim();
  const portOnly = trimmed.match(/^:(\d{1,5})$/);
  if (portOnly) {
    return `port-${portOnly[1]}`;
  }
  const slug = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "default";
}

function deriveSiteFolder(rootPath: string | null): string | null {
  if (!rootPath) return null;
  const sitesDir = path.resolve(/*turbopackIgnore: true*/ getSitesDir());
  const resolvedRoot = path.resolve(/*turbopackIgnore: true*/ rootPath);
  if (!resolvedRoot.startsWith(sitesDir + path.sep)) {
    return null;
  }
  const relative = resolvedRoot.slice(sitesDir.length + 1);
  const firstSegment = relative.split(path.sep)[0]?.trim();
  return firstSegment || null;
}

/**
 * Group Caddy HTTP routes into logical configured sites/domains (e.g. `:80`, `:8081`, `example.com`).
 */
export function parseCaddyDomains(config: unknown): ConfiguredDomain[] {
  const routes = parseCaddyRoutes(config);
  const groups = new Map<
    string,
    {
      label: string;
      hosts: Set<string>;
      listen: Set<string>;
      serverNames: Set<string>;
      handlerTypes: Set<string>;
      targets: Set<string>;
      upstreams: Set<string>;
      rootPath: string | null;
      routeCount: number;
    }
  >();

  for (const route of routes) {
    const label =
      route.hosts.length > 0
        ? route.hosts.join(", ")
        : route.listen.length > 0
          ? route.listen[0]
          : route.serverName;

    let group = groups.get(label);
    if (!group) {
      group = {
        label,
        hosts: new Set(),
        listen: new Set(),
        serverNames: new Set(),
        handlerTypes: new Set(),
        targets: new Set(),
        upstreams: new Set(),
        rootPath: null,
        routeCount: 0,
      };
      groups.set(label, group);
    }

    group.routeCount += 1;
    group.serverNames.add(route.serverName);
    for (const h of route.hosts) group.hosts.add(h);
    for (const l of route.listen) group.listen.add(l);
    for (const ht of route.handlerTypes) {
      if (ht !== "vars" && ht !== "rewrite") {
        group.handlerTypes.add(ht);
      }
    }

    if (route.target) {
      for (const part of route.target.split(" · ")) {
        const trimmedPart = part.trim();
        if (!trimmedPart) continue;
        group.targets.add(trimmedPart);
        if (trimmedPart.startsWith("root ") && !group.rootPath) {
          group.rootPath = trimmedPart.slice(5).trim();
        }
        if (trimmedPart.startsWith("upstream ")) {
          for (const u of trimmedPart.slice(9).split(",")) {
            const clean = u.trim();
            if (clean) group.upstreams.add(clean);
          }
        }
      }
    }
  }

  const usedIds = new Map<string, number>();
  const result: ConfiguredDomain[] = [];

  for (const group of groups.values()) {
    const baseId = encodeDomainId(group.label);
    const count = usedIds.get(baseId) ?? 0;
    usedIds.set(baseId, count + 1);
    const id = count === 0 ? baseId : `${baseId}-${count + 1}`;

    const targets = Array.from(group.targets);
    result.push({
      id,
      label: group.label,
      hosts: Array.from(group.hosts),
      listen: Array.from(group.listen),
      serverNames: Array.from(group.serverNames),
      handlerTypes: Array.from(group.handlerTypes),
      target: targets.length > 0 ? targets.join(" · ") : null,
      rootPath: group.rootPath,
      siteFolder: deriveSiteFolder(group.rootPath),
      upstreams: Array.from(group.upstreams),
      routeCount: group.routeCount,
    });
  }

  return result;
}

type CaddyAdminResponse = {
  status: number;
  ok: boolean;
  text: string;
};

/**
 * Send a server-to-server HTTP(S) request to Caddy's Admin API using node:http/https
 * (avoiding undici fetch's automatic `Sec-Fetch-Mode: cors` header that triggers
 * Caddy's Admin API CSRF origin rejection).
 */
function caddyAdminRequest(
  urlString: string,
  options: {
    method: "GET" | "POST";
    headers?: Record<string, string>;
    body?: string;
    timeoutMs: number;
  }
): Promise<CaddyAdminResponse> {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(urlString);
    const transport = parsedUrl.protocol === "https:" ? https : http;
    const bodyBuffer = options.body !== undefined ? Buffer.from(options.body, "utf8") : null;

    const headers: Record<string, string | number> = {
      ...(options.headers ?? {}),
    };
    if (bodyBuffer) {
      headers["Content-Length"] = bodyBuffer.byteLength;
    }

    const req = transport.request(
      parsedUrl,
      {
        method: options.method,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer | string) => {
          chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
        });
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          resolve({
            status,
            ok: status >= 200 && status < 300,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );

    req.setTimeout(options.timeoutMs, () => {
      req.destroy(new Error(`Request timed out after ${options.timeoutMs}ms`));
    });

    req.on("error", (err) => {
      reject(err);
    });

    if (bodyBuffer) {
      req.write(bodyBuffer);
    }
    req.end();
  });
}

/**
 * Fetch live configuration from Caddy's Admin API (GET /config/).
 */
export async function getCaddyStatus(): Promise<CaddyStatusResult> {
  const adminUrl = getCaddyAdminUrl();
  try {
    const response = await caddyAdminRequest(`${adminUrl}/config/`, {
      method: "GET",
      timeoutMs: 4000,
    });

    if (!response.ok) {
      const bodyText = response.text.trim();
      return {
        online: false,
        adminUrl,
        routes: [],
        domains: [],
        error: `Caddy Admin API returned HTTP ${response.status}${bodyText ? `: ${bodyText}` : ""}`,
      };
    }

    let config: unknown = null;
    try {
      config = JSON.parse(response.text);
    } catch {
      config = null;
    }

    return {
      online: true,
      adminUrl,
      routes: parseCaddyRoutes(config),
      domains: parseCaddyDomains(config),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to reach Caddy Admin API";
    return {
      online: false,
      adminUrl,
      routes: [],
      domains: [],
      error: message,
    };
  }
}

/**
 * Read the current Caddyfile from CADDYFILE_PATH.
 */
export async function readCaddyfile(): Promise<CaddyfileReadResult> {
  const filePath = getCaddyfilePath();
  try {
    const content = await fs.readFile(filePath, "utf8");
    return { content, path: filePath, exists: true };
  } catch (err) {
    const nodeErr = err as NodeJS.ErrnoException;
    if (nodeErr.code === "ENOENT") {
      return {
        content: "",
        path: filePath,
        exists: false,
        error: `Caddyfile not found at ${filePath}`,
      };
    }
    return {
      content: "",
      path: filePath,
      exists: false,
      error: nodeErr.message || "Unable to read Caddyfile",
    };
  }
}

/**
 * Validate and reload a Caddyfile via Caddy's Admin API (/load),
 * writing to CADDYFILE_PATH only if Caddy accepts the configuration.
 */
export async function reloadAndSaveCaddyfile(content: string): Promise<CaddyfileReloadResult> {
  const adminUrl = getCaddyAdminUrl();
  const filePath = getCaddyfilePath();

  let response: CaddyAdminResponse;
  try {
    response = await caddyAdminRequest(`${adminUrl}/load`, {
      method: "POST",
      headers: {
        "Content-Type": "text/caddyfile",
        "Cache-Control": "must-revalidate",
      },
      body: content,
      timeoutMs: 10000,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unable to reach Caddy Admin API.";
    return {
      ok: false,
      status: 502,
      error: `Failed to reach Caddy Admin API (${adminUrl}): ${message}`,
    };
  }

  if (!response.ok) {
    let errorMessage = response.text.trim();
    if (errorMessage) {
      try {
        const parsed = JSON.parse(errorMessage) as { error?: unknown };
        if (typeof parsed.error === "string" && parsed.error.trim().length > 0) {
          errorMessage = parsed.error.trim();
        }
      } catch {
        // Keep plain-text error response from Caddy
      }
    }
    return {
      ok: false,
      status: 422,
      error: errorMessage || `Caddy rejected configuration with HTTP ${response.status}.`,
    };
  }

  try {
    // Write in-place so single-file Docker bind mounts (./caddy/Caddyfile:/etc/caddy/Caddyfile) succeed
    await fs.writeFile(filePath, content, "utf8");
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to persist Caddyfile to disk.";
    return {
      ok: false,
      status: 500,
      error: `Caddy reloaded in memory, but writing ${filePath} failed: ${message}`,
    };
  }

  return {
    ok: true,
    reloadedAt: new Date().toISOString(),
  };
}
