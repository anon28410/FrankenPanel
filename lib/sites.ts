import fs from "node:fs/promises";
import path from "node:path";
import { getSitesDir } from "./env";

export type SiteInfo = {
  name: string;
  fileCount: number;
  totalSize: number;
  lastModified: string;
};

const SITE_NAME_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Validate and sanitize a site directory name.
 * Accepts only alphanumeric characters, hyphens, and underscores (1..64 chars).
 */
export function sanitizeSiteName(raw: string): string | null {
  const trimmed = raw.trim();
  if (!SITE_NAME_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed;
}

/**
 * Validate a relative file path inside a site directory.
 * Rejects empty strings, null bytes, leading slashes, Windows drive letters,
 * and "." or ".." path traversal segments.
 */
export function validateRelativePath(raw: string): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.includes("\0")) {
    return null;
  }

  const normalizedSlashes = raw.replaceAll("\\", "/");
  if (normalizedSlashes.startsWith("/") || /^[a-zA-Z]:/.test(normalizedSlashes)) {
    return null;
  }

  const trimmedPrefix = normalizedSlashes.startsWith("./")
    ? normalizedSlashes.slice(2)
    : normalizedSlashes;

  if (trimmedPrefix.length === 0 || trimmedPrefix.endsWith("/")) {
    return null;
  }

  const segments = trimmedPrefix.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") {
      return null;
    }
  }

  return segments.join("/");
}

/**
 * Resolve a safe destination path inside SITES_DIR/<siteName>.
 * Throws if either siteName or relativePath fails validation or escapes SITES_DIR.
 */
export function resolveSafeSitePath(
  rawSiteName: string,
  rawRelativePath?: string,
  baseDirOverride?: string
): { siteName: string; siteRoot: string; destPath: string } {
  const siteName = sanitizeSiteName(rawSiteName);
  if (!siteName) {
    throw new Error("Invalid siteName: use 1-64 characters from [a-zA-Z0-9_-].");
  }

  const baseDir = path.resolve(
    /*turbopackIgnore: true*/ baseDirOverride || getSitesDir()
  );
  const siteRoot = path.resolve(baseDir, siteName);

  if (!siteRoot.startsWith(baseDir + path.sep)) {
    throw new Error("Resolved site root escapes SITES_DIR.");
  }

  if (rawRelativePath === undefined) {
    return { siteName, siteRoot, destPath: siteRoot };
  }

  const safeRelative = validateRelativePath(rawRelativePath);
  if (!safeRelative) {
    throw new Error("Invalid relativePath: path traversal or disallowed characters detected.");
  }

  const destPath = path.resolve(siteRoot, safeRelative);
  if (!destPath.startsWith(siteRoot + path.sep)) {
    throw new Error("Resolved destination escapes the target site directory.");
  }

  return { siteName, siteRoot, destPath };
}

export async function walkSiteStats(
  dirPath: string,
  fallbackMtimeMs: number
): Promise<{ fileCount: number; totalSize: number; latestMtimeMs: number }> {
  let fileCount = 0;
  let totalSize = 0;
  let latestMtimeMs = fallbackMtimeMs;

  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      continue;
    }
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      const dirStat = await fs.lstat(fullPath).catch(() => null);
      if (dirStat && dirStat.mtimeMs > latestMtimeMs) {
        latestMtimeMs = dirStat.mtimeMs;
      }
      const nested = await walkSiteStats(fullPath, latestMtimeMs);
      fileCount += nested.fileCount;
      totalSize += nested.totalSize;
      if (nested.latestMtimeMs > latestMtimeMs) {
        latestMtimeMs = nested.latestMtimeMs;
      }
    } else if (entry.isFile()) {
      const fileStat = await fs.lstat(fullPath).catch(() => null);
      if (fileStat) {
        fileCount += 1;
        totalSize += fileStat.size;
        if (fileStat.mtimeMs > latestMtimeMs) {
          latestMtimeMs = fileStat.mtimeMs;
        }
      }
    }
  }

  return { fileCount, totalSize, latestMtimeMs };
}

/**
 * List all site directories in SITES_DIR with file count, total size, and last modified timestamp.
 */
export async function listSites(): Promise<SiteInfo[]> {
  const sitesDir = getSitesDir();
  let entries;
  try {
    entries = await fs.readdir(sitesDir, { withFileTypes: true });
  } catch (err) {
    const nodeErr = err as NodeJS.ErrnoException;
    if (nodeErr.code === "ENOENT") {
      return [];
    }
    throw err;
  }

  const sites: SiteInfo[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) {
      continue;
    }
    const sitePath = path.join(sitesDir, entry.name);
    const dirStat = await fs.lstat(sitePath).catch(() => null);
    if (!dirStat || dirStat.isSymbolicLink()) {
      continue;
    }

    const stats = await walkSiteStats(sitePath, dirStat.mtimeMs);
    sites.push({
      name: entry.name,
      fileCount: stats.fileCount,
      totalSize: stats.totalSize,
      lastModified: new Date(stats.latestMtimeMs).toISOString(),
    });
  }

  sites.sort((a, b) => a.name.localeCompare(b.name));
  return sites;
}

/**
 * Delete a site directory inside SITES_DIR after strict path and symlink checks.
 */
export async function deleteSite(name: string, baseDirOverride?: string): Promise<void> {
  const { siteRoot } = resolveSafeSitePath(name, undefined, baseDirOverride);
  const stat = await fs.lstat(siteRoot);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error("Target site is not a regular directory.");
  }
  await fs.rm(siteRoot, { recursive: true, force: false });
}

/**
 * Move a completed file from /tmp/tus-uploads into SITES_DIR,
 * falling back to copy + unlink when moving across filesystem mount boundaries (EXDEV).
 */
export async function moveFileCrossDevice(src: string, dest: string): Promise<void> {
  try {
    await fs.rename(src, dest);
  } catch (err) {
    const nodeErr = err as NodeJS.ErrnoException;
    if (nodeErr.code !== "EXDEV") {
      throw err;
    }
    await fs.copyFile(src, dest);
    await fs.unlink(src);
  }
}
