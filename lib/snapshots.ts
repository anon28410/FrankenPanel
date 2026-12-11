import fsSync from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { getCaddyStatus, type ConfiguredDomain } from "./caddy";
import { getCaddyAdminUrl, getChromiumPath, getSnapshotIntervalMs } from "./env";

const SNAPSHOT_DIR = "/tmp/frankenpanel-snapshots";
const ERROR_COOLDOWN_MS = 60_000;

export type SnapshotMeta = {
  id: string;
  label: string;
  status: "pending" | "capturing" | "ready" | "error";
  capturedAt: string | null;
  httpStatus: number | null;
  title: string | null;
  contentType: "image/png" | "image/svg+xml" | null;
  targetUrl: string;
  error?: string;
};

type SnapshotStore = {
  metaById: Map<string, SnapshotMeta>;
  inFlightById: Map<string, Promise<SnapshotMeta>>;
  folderDebounceTimers: Map<string, ReturnType<typeof setTimeout>>;
  schedulerTimer: ReturnType<typeof setInterval> | null;
  initialKickoffDone: boolean;
  diskHydrated: boolean;
};

const globalStore = globalThis as typeof globalThis & {
  __frankenpanelSnapshots?: SnapshotStore;
};

function getStore(): SnapshotStore {
  if (!globalStore.__frankenpanelSnapshots) {
    globalStore.__frankenpanelSnapshots = {
      metaById: new Map(),
      inFlightById: new Map(),
      folderDebounceTimers: new Map(),
      schedulerTimer: null,
      initialKickoffDone: false,
      diskHydrated: false,
    };
  }
  return globalStore.__frankenpanelSnapshots;
}

function ensureSnapshotDir(): void {
  fsSync.mkdirSync(SNAPSHOT_DIR, { recursive: true });
}

function isSafeSnapshotId(id: string): boolean {
  return /^[a-zA-Z0-9._-]{1,128}$/.test(id);
}

function getImagePath(id: string, contentType: "image/png" | "image/svg+xml" | null): string {
  return path.join(SNAPSHOT_DIR, `${id}${contentType === "image/svg+xml" ? ".svg" : ".png"}`);
}

function getMetaPath(id: string): string {
  return path.join(SNAPSHOT_DIR, `${id}.meta.json`);
}

/**
 * Hydrate cached snapshot metadata from /tmp/frankenpanel-snapshots once per process
 * so page reloads, Next.js HMR, or server restarts reuse existing snapshots.
 */
function hydrateCacheFromDisk(): void {
  const store = getStore();
  if (store.diskHydrated) return;
  store.diskHydrated = true;

  ensureSnapshotDir();
  let entries: string[];
  try {
    entries = fsSync.readdirSync(SNAPSHOT_DIR);
  } catch {
    return;
  }

  for (const file of entries) {
    if (!file.endsWith(".meta.json")) continue;
    const id = file.slice(0, -".meta.json".length);
    if (!isSafeSnapshotId(id)) continue;

    try {
      const raw = fsSync.readFileSync(path.join(SNAPSHOT_DIR, file), "utf8");
      const meta = JSON.parse(raw) as SnapshotMeta;
      if (!meta || meta.id !== id) continue;

      if (meta.status === "ready") {
        const imgPath = getImagePath(id, meta.contentType);
        if (!fsSync.existsSync(imgPath)) continue;
      }

      if (!store.metaById.has(id)) {
        store.metaById.set(id, meta);
      }
    } catch {
      // Ignore corrupt cache metadata
    }
  }
}

async function persistSnapshotMeta(meta: SnapshotMeta): Promise<void> {
  if (!isSafeSnapshotId(meta.id)) return;
  ensureSnapshotDir();
  const metaPath = getMetaPath(meta.id);
  const tempPath = `${metaPath}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(meta), "utf8");
  await fs.rename(tempPath, metaPath);
}

function isSnapshotFresh(meta: SnapshotMeta | undefined): boolean {
  if (!meta || !meta.capturedAt) return false;
  const capturedMs = Date.parse(meta.capturedAt);
  if (!Number.isFinite(capturedMs)) return false;
  const ageMs = Date.now() - capturedMs;

  if (meta.status === "ready") {
    const imgPath = getImagePath(meta.id, meta.contentType);
    if (!fsSync.existsSync(imgPath)) return false;
    return ageMs < getSnapshotIntervalMs();
  }

  if (meta.status === "error") {
    return ageMs < ERROR_COOLDOWN_MS;
  }

  return false;
}

/**
 * Determine the target URL to snapshot a configured domain.
 * Real domains call out directly to the configured public domain URL;
 * port-only blocks (e.g. `:80`, `:8081`) target the Caddy container on that port.
 */
export function resolveSnapshotTarget(domain: ConfiguredDomain): {
  url: string;
} {
  let port = "80";
  let protocol: "http" | "https" = "http";

  const listenCandidate = domain.listen[0] || "";
  const listenMatch = listenCandidate.match(/:(\d{1,5})$/);
  if (listenMatch) {
    port = listenMatch[1];
    if (port === "443") {
      protocol = "https";
    }
  } else {
    const labelPortMatch = domain.label.match(/^:(\d{1,5})$/);
    if (labelPortMatch) {
      port = labelPortMatch[1];
      if (port === "443") {
        protocol = "https";
      }
    }
  }

  const defaultPort = protocol === "https" ? "443" : "80";
  const portSuffix = port === defaultPort ? "" : `:${port}`;

  const rawHost =
    domain.hosts.length > 0 && !domain.hosts[0].startsWith(":")
      ? domain.hosts[0].replace(/^\*\./, "")
      : null;

  if (rawHost) {
    return {
      url: `${protocol}://${rawHost}${portSuffix}/`,
    };
  }

  let caddyHost = "frankenphp";
  try {
    const adminUrl = new URL(getCaddyAdminUrl());
    if (adminUrl.hostname) {
      caddyHost = adminUrl.hostname;
    }
  } catch {
    // Fallback to frankenphp
  }

  return {
    url: `${protocol}://${caddyHost}${portSuffix}/`,
  };
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function buildFallbackSvg(params: {
  label: string;
  title: string | null;
  httpStatus: number | null;
  targetUrl: string;
  subtitle?: string;
}): string {
  const safeLabel = escapeXml(params.label);
  const safeTitle = escapeXml(params.title || "Configured Endpoint");
  const safeStatus = params.httpStatus ? `HTTP ${params.httpStatus}` : "Reachable";
  const safeUrl = escapeXml(params.targetUrl);
  const safeSubtitle = params.subtitle ? escapeXml(params.subtitle) : null;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800" viewBox="0 0 1280 800">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#faf9ff"/>
      <stop offset="100%" stop-color="#f2effc"/>
    </linearGradient>
  </defs>
  <rect width="1280" height="800" fill="url(#bg)"/>
  <rect x="64" y="64" width="1152" height="672" rx="24" fill="#ffffff" stroke="#e4e4e7" stroke-width="2"/>
  <circle cx="112" cy="112" r="7" fill="#e4e4e7"/>
  <circle cx="138" cy="112" r="7" fill="#e4e4e7"/>
  <circle cx="164" cy="112" r="7" fill="#e4e4e7"/>
  <line x1="64" y1="152" x2="1216" y2="152" stroke="#f4f4f5" stroke-width="2"/>
  <text x="112" y="290" fill="#71717a" font-family="ui-monospace, Menlo, monospace" font-size="22">${safeLabel} · ${safeStatus}</text>
  <text x="112" y="365" fill="#18181b" font-family="Georgia, serif" font-size="52">${safeTitle}</text>
  <text x="112" y="425" fill="#71717a" font-family="ui-monospace, Menlo, monospace" font-size="20">${safeUrl}</text>
  ${safeSubtitle ? `<text x="112" y="472" fill="#a1a1aa" font-family="ui-sans-serif, system-ui, sans-serif" font-size="20">${safeSubtitle}</text>` : ""}
  <rect x="112" y="520" width="220" height="10" rx="5" fill="#ddd6fe"/>
  <rect x="112" y="548" width="420" height="10" rx="5" fill="#f4f4f5"/>
  <rect x="112" y="576" width="320" height="10" rx="5" fill="#f4f4f5"/>
</svg>`;
}

function fetchHtmlMetadata(
  targetUrl: string
): Promise<{ status: number; title: string | null }> {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(targetUrl);
    const transport = parsedUrl.protocol === "https:" ? https : http;
    const req = transport.request(
      parsedUrl,
      {
        method: "GET",
        rejectUnauthorized: false,
      },
      (res) => {
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          const redirected = new URL(res.headers.location, parsedUrl).toString();
          res.resume();
          fetchHtmlMetadata(redirected).then(resolve, reject);
          return;
        }

        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer | string) => {
          if (total < 65536) {
            const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
            chunks.push(buf);
            total += buf.length;
          }
        });
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8");
          const titleMatch = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
          const title = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim() : null;
          resolve({
            status: res.statusCode ?? 200,
            title: title || null,
          });
        });
      }
    );

    req.setTimeout(8000, () => {
      req.destroy(new Error("Snapshot metadata request timed out"));
    });
    req.on("error", reject);
    req.end();
  });
}

type ChromiumCaptureOutcome =
  | { kind: "png"; httpStatus: number | null; title: string | null }
  | { kind: "empty-http-error"; httpStatus: number; title: string | null };

async function captureWithChromium(params: {
  chromiumPath: string;
  targetUrl: string;
  outputPngPath: string;
}): Promise<ChromiumCaptureOutcome> {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({
    executablePath: params.chromiumPath,
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
    ],
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      ignoreHTTPSErrors: true,
    });
    const page = await context.newPage();

    let responseStatus: number | null = null;
    try {
      const response = await page.goto(params.targetUrl, {
        waitUntil: "domcontentloaded",
        timeout: 12000,
      });
      responseStatus = response ? response.status() : null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("ERR_HTTP_RESPONSE_CODE_FAILURE")) {
        return {
          kind: "empty-http-error",
          httpStatus: 404,
          title: null,
        };
      }
      throw err;
    }

    await page.waitForTimeout(500);
    const title = (await page.title().catch(() => ""))?.trim() || null;
    const tempPath = `${params.outputPngPath}.tmp`;
    await page.screenshot({ path: tempPath, type: "png" });
    await fs.rename(tempPath, params.outputPngPath);
    return {
      kind: "png",
      httpStatus: responseStatus,
      title,
    };
  } finally {
    await browser.close().catch(() => {});
  }
}

/**
 * Capture a fresh snapshot for a single configured domain and cache it in /tmp/frankenpanel-snapshots.
 */
export async function captureDomainSnapshot(domain: ConfiguredDomain): Promise<SnapshotMeta> {
  if (!isSafeSnapshotId(domain.id)) {
    throw new Error("Invalid domain ID for snapshot capture.");
  }

  hydrateCacheFromDisk();
  const store = getStore();
  const existingInFlight = store.inFlightById.get(domain.id);
  if (existingInFlight) {
    return existingInFlight;
  }

  const target = resolveSnapshotTarget(domain);
  const prev = store.metaById.get(domain.id);
  store.metaById.set(domain.id, {
    id: domain.id,
    label: domain.label,
    status: "capturing",
    capturedAt: prev?.capturedAt ?? null,
    httpStatus: prev?.httpStatus ?? null,
    title: prev?.title ?? null,
    contentType: prev?.contentType ?? null,
    targetUrl: target.url,
  });

  const promise = (async (): Promise<SnapshotMeta> => {
    ensureSnapshotDir();
    const chromiumPath = getChromiumPath();
    const pngPath = path.join(SNAPSHOT_DIR, `${domain.id}.png`);
    const svgPath = path.join(SNAPSHOT_DIR, `${domain.id}.svg`);

    try {
      if (chromiumPath) {
        const result = await captureWithChromium({
          chromiumPath,
          targetUrl: target.url,
          outputPngPath: pngPath,
        });

        if (result.kind === "empty-http-error") {
          const svg = buildFallbackSvg({
            label: domain.label,
            title: `HTTP ${result.httpStatus}`,
            httpStatus: result.httpStatus,
            targetUrl: target.url,
            subtitle: `Endpoint returned HTTP ${result.httpStatus} with an empty body`,
          });
          await fs.writeFile(svgPath, svg, "utf8");
          await fs.rm(pngPath, { force: true }).catch(() => {});

          const readyMeta: SnapshotMeta = {
            id: domain.id,
            label: domain.label,
            status: "ready",
            capturedAt: new Date().toISOString(),
            httpStatus: result.httpStatus,
            title: `HTTP ${result.httpStatus}`,
            contentType: "image/svg+xml",
            targetUrl: target.url,
          };
          store.metaById.set(domain.id, readyMeta);
          await persistSnapshotMeta(readyMeta);
          return readyMeta;
        }

        await fs.rm(svgPath, { force: true }).catch(() => {});

        const readyMeta: SnapshotMeta = {
          id: domain.id,
          label: domain.label,
          status: "ready",
          capturedAt: new Date().toISOString(),
          httpStatus: result.httpStatus,
          title: result.title,
          contentType: "image/png",
          targetUrl: target.url,
        };
        store.metaById.set(domain.id, readyMeta);
        await persistSnapshotMeta(readyMeta);
        return readyMeta;
      }

      // Fallback when Chromium is not installed (e.g. local host without Docker)
      const meta = await fetchHtmlMetadata(target.url);
      const svg = buildFallbackSvg({
        label: domain.label,
        title: meta.title,
        httpStatus: meta.status,
        targetUrl: target.url,
      });
      await fs.writeFile(svgPath, svg, "utf8");
      await fs.rm(pngPath, { force: true }).catch(() => {});

      const readyMeta: SnapshotMeta = {
        id: domain.id,
        label: domain.label,
        status: "ready",
        capturedAt: new Date().toISOString(),
        httpStatus: meta.status,
        title: meta.title,
        contentType: "image/svg+xml",
        targetUrl: target.url,
      };
      store.metaById.set(domain.id, readyMeta);
      await persistSnapshotMeta(readyMeta);
      return readyMeta;
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : "Snapshot capture failed";
      const message = rawMessage.split("\nCall log:")[0].trim();
      const errMeta: SnapshotMeta = {
        id: domain.id,
        label: domain.label,
        status: "error",
        capturedAt: new Date().toISOString(),
        httpStatus: null,
        title: null,
        contentType: prev?.contentType ?? null,
        targetUrl: target.url,
        error: message,
      };
      store.metaById.set(domain.id, errMeta);
      await persistSnapshotMeta(errMeta).catch(() => {});
      return errMeta;
    } finally {
      store.inFlightById.delete(domain.id);
    }
  })();

  store.inFlightById.set(domain.id, promise);
  return promise;
}

/**
 * Capture snapshots for configured domains.
 * Unless `force` is true, fresh cached snapshots on disk are reused.
 */
export async function captureAllSnapshots(force = false): Promise<SnapshotMeta[]> {
  hydrateCacheFromDisk();
  const status = await getCaddyStatus();
  if (!status.online) {
    return getSnapshotMetadataList();
  }

  const store = getStore();
  const activeIds = new Set(status.domains.map((d) => d.id));

  for (const existingId of store.metaById.keys()) {
    if (!activeIds.has(existingId)) {
      store.metaById.delete(existingId);
      await removeSnapshotCacheFiles(existingId);
    }
  }

  const targets = status.domains.filter((domain) => {
    if (force) return true;
    const current = store.metaById.get(domain.id);
    return !isSnapshotFresh(current);
  });

  for (const domain of targets) {
    await captureDomainSnapshot(domain);
  }

  return status.domains.map(
    (domain) =>
      store.metaById.get(domain.id) ?? {
        id: domain.id,
        label: domain.label,
        status: "pending",
        capturedAt: null,
        httpStatus: null,
        title: null,
        contentType: null,
        targetUrl: resolveSnapshotTarget(domain).url,
      }
  );
}

async function removeSnapshotCacheFiles(id: string): Promise<void> {
  if (!isSafeSnapshotId(id)) return;
  await Promise.all([
    fs.rm(path.join(SNAPSHOT_DIR, `${id}.png`), { force: true }).catch(() => {}),
    fs.rm(path.join(SNAPSHOT_DIR, `${id}.svg`), { force: true }).catch(() => {}),
    fs.rm(getMetaPath(id), { force: true }).catch(() => {}),
  ]);
}

function domainSignature(domain: ConfiguredDomain): string {
  return JSON.stringify({
    label: domain.label,
    hosts: domain.hosts,
    listen: domain.listen,
    handlerTypes: domain.handlerTypes,
    target: domain.target,
    rootPath: domain.rootPath,
    upstreams: domain.upstreams,
  });
}

/**
 * Re-snapshot only domains that were added or whose Caddy configuration materially changed.
 */
export async function resnapshotChangedDomains(
  previousDomains: ConfiguredDomain[],
  nextDomains: ConfiguredDomain[]
): Promise<void> {
  hydrateCacheFromDisk();
  const store = getStore();
  const prevById = new Map(previousDomains.map((d) => [d.id, domainSignature(d)]));
  const nextIds = new Set(nextDomains.map((d) => d.id));

  for (const prev of previousDomains) {
    if (!nextIds.has(prev.id)) {
      store.metaById.delete(prev.id);
      await removeSnapshotCacheFiles(prev.id);
    }
  }

  const changed = nextDomains.filter((domain) => {
    const prevSig = prevById.get(domain.id);
    return !prevSig || prevSig !== domainSignature(domain);
  });

  for (const domain of changed) {
    await captureDomainSnapshot(domain).catch(() => {});
  }
}

/**
 * Debounced re-snapshot for any domains whose root maps into `siteFolder`,
 * so multi-file uploads trigger a single capture after files finish landing.
 */
export function scheduleDomainResnapshotBySiteFolder(siteFolder: string): void {
  const store = getStore();
  const existing = store.folderDebounceTimers.get(siteFolder);
  if (existing) {
    clearTimeout(existing);
  }

  const timer = setTimeout(() => {
    store.folderDebounceTimers.delete(siteFolder);
    void (async () => {
      const status = await getCaddyStatus();
      if (!status.online) return;
      const matching = status.domains.filter((d) => d.siteFolder === siteFolder);
      for (const domain of matching) {
        await captureDomainSnapshot(domain).catch(() => {});
      }
    })().catch(() => {});
  }, 3000);
  timer.unref();
  store.folderDebounceTimers.set(siteFolder, timer);
}

/**
 * Debounced re-snapshot for any domains whose root path overlaps with `rootPath`.
 */
export function scheduleDomainResnapshotByRootPath(rootPath: string): void {
  const normalizedTarget = path.resolve(/*turbopackIgnore: true*/ rootPath);
  const key = `root:${normalizedTarget}`;
  const store = getStore();
  const existing = store.folderDebounceTimers.get(key);
  if (existing) {
    clearTimeout(existing);
  }

  const timer = setTimeout(() => {
    store.folderDebounceTimers.delete(key);
    void (async () => {
      const status = await getCaddyStatus();
      if (!status.online) return;
      const matching = status.domains.filter((d) => {
        if (!d.rootPath) return false;
        const resolved = path.resolve(/*turbopackIgnore: true*/ d.rootPath);
        return (
          resolved === normalizedTarget ||
          resolved.startsWith(normalizedTarget + path.sep) ||
          normalizedTarget.startsWith(resolved + path.sep)
        );
      });
      for (const domain of matching) {
        await captureDomainSnapshot(domain).catch(() => {});
      }
    })().catch(() => {});
  }, 3000);
  timer.unref();
  store.folderDebounceTimers.set(key, timer);
}

/**
 * Ensure the periodic background snapshot scheduler is running once per Node server process.
 */
export function startSnapshotScheduler(): void {
  hydrateCacheFromDisk();
  const store = getStore();
  ensureSnapshotDir();

  if (!store.schedulerTimer) {
    const intervalMs = getSnapshotIntervalMs();
    store.schedulerTimer = setInterval(() => {
      void captureAllSnapshots(true).catch(() => {});
    }, intervalMs);
    store.schedulerTimer.unref();
  }

  if (!store.initialKickoffDone) {
    store.initialKickoffDone = true;
    const kickoff = setTimeout(() => {
      void captureAllSnapshots(false).catch(() => {});
    }, 1500);
    kickoff.unref();
  }
}

export function getSnapshotMetadataList(): SnapshotMeta[] {
  hydrateCacheFromDisk();
  return Array.from(getStore().metaById.values());
}

export function getSnapshotMetadata(id: string): SnapshotMeta | null {
  if (!isSafeSnapshotId(id)) return null;
  hydrateCacheFromDisk();
  return getStore().metaById.get(id) ?? null;
}

/**
 * Return cached snapshots and queue non-blocking captures ONLY for domains
 * without a fresh cached snapshot on disk.
 */
export function ensureSnapshotsQueued(domains: ConfiguredDomain[]): SnapshotMeta[] {
  startSnapshotScheduler();
  const store = getStore();
  const missingOrExpired: ConfiguredDomain[] = [];

  for (const domain of domains) {
    const existing = store.metaById.get(domain.id);
    if (isSnapshotFresh(existing)) {
      continue;
    }

    if (!existing) {
      store.metaById.set(domain.id, {
        id: domain.id,
        label: domain.label,
        status: "pending",
        capturedAt: null,
        httpStatus: null,
        title: null,
        contentType: null,
        targetUrl: resolveSnapshotTarget(domain).url,
      });
    }
    missingOrExpired.push(domain);
  }

  if (missingOrExpired.length > 0) {
    void (async () => {
      for (const domain of missingOrExpired) {
        await captureDomainSnapshot(domain).catch(() => {});
      }
    })();
  }

  return domains.map((domain) => store.metaById.get(domain.id)!);
}

export async function readSnapshotFile(
  id: string
): Promise<{ data: Buffer; contentType: "image/png" | "image/svg+xml" } | null> {
  if (!isSafeSnapshotId(id)) {
    return null;
  }

  const pngPath = path.join(SNAPSHOT_DIR, `${id}.png`);
  try {
    const data = await fs.readFile(pngPath);
    return { data, contentType: "image/png" };
  } catch {
    // Try SVG fallback
  }

  const svgPath = path.join(SNAPSHOT_DIR, `${id}.svg`);
  try {
    const data = await fs.readFile(svgPath);
    return { data, contentType: "image/svg+xml" };
  } catch {
    return null;
  }
}
