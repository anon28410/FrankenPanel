import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import * as tar from "tar";
import * as yauzl from "yauzl";
import { encodeDomainId, getCaddyStatus, readCaddyfile } from "./caddy";
import { parseCaddyfileBlocks } from "./caddyfile-blocks";
import { getSitesDir, hasExplicitSitesDir } from "./env";
import {
  moveFileCrossDevice,
  validateRelativePath,
  walkSiteStats,
} from "./sites";

export type ManagedSiteRoot = {
  id: string;
  name: string;
  rootPath: string;
  source: "caddyfile" | "sites-dir";
  domainId: string | null;
  domainLabel: string | null;
  exists: boolean;
  fileCount: number;
  totalSize: number;
  lastModified: string | null;
};

export type FileEntry = {
  name: string;
  path: string;
  kind: "directory" | "file";
  size: number;
  lastModified: string;
  isArchive: boolean;
};

const BLOCKED_SYSTEM_ROOTS = new Set([
  "/",
  "/etc",
  "/proc",
  "/sys",
  "/dev",
  "/bin",
  "/sbin",
  "/usr",
  "/lib",
  "/lib64",
  "/boot",
  "/root",
  "/run",
  "/var/run",
]);

const MAX_ARCHIVE_ENTRIES = 5000;
const MAX_ARCHIVE_UNCOMPRESSED_BYTES = 512 * 1024 * 1024;
const MAX_DIRECTORY_WALK_DEPTH = 4;
const MAX_DIRECTORY_LIST_COUNT = 200;

export function isArchiveFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.endsWith(".zip") ||
    lower.endsWith(".tar") ||
    lower.endsWith(".tar.gz") ||
    lower.endsWith(".tgz")
  );
}

/**
 * Strip surrounding single/double/backtick quotes and unescape \" if present.
 */
function unquoteToken(token: string): string {
  if (
    (token.startsWith('"') && token.endsWith('"')) ||
    (token.startsWith("'") && token.endsWith("'")) ||
    (token.startsWith("`") && token.endsWith("`"))
  ) {
    const inner = token.slice(1, -1);
    return token.startsWith('"') ? inner.replaceAll('\\"', '"') : inner;
  }
  return token;
}

/**
 * Tokenize a single non-empty Caddyfile line into directive arguments, ignoring trailing comments.
 */
function tokenizeDirectiveLine(line: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  const len = line.length;

  while (i < len) {
    while (i < len && (line[i] === " " || line[i] === "\t" || line[i] === "\r")) {
      i += 1;
    }
    if (i >= len || line[i] === "#") break;

    const ch = line[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      const start = i;
      i += 1;
      while (i < len) {
        if (quote === '"' && line[i] === "\\") {
          i += 2;
          continue;
        }
        if (line[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      tokens.push(unquoteToken(line.slice(start, i)));
    } else {
      const start = i;
      while (i < len && line[i] !== " " && line[i] !== "\t" && line[i] !== "\r") {
        i += 1;
      }
      tokens.push(line.slice(start, i));
    }
  }

  return tokens;
}

export type ParsedCaddyfileRoot = {
  blockLabel: string;
  rootPath: string;
};

/**
 * Extract `root` directives from Caddyfile site blocks.
 */
export function parseCaddyfileRoots(content: string): ParsedCaddyfileRoot[] {
  const results: ParsedCaddyfileRoot[] = [];
  const blocks = parseCaddyfileBlocks(content);

  for (const block of blocks) {
    if (block.isGlobalOptions) continue;
    const blockLabel = block.header.trim();
    if (!blockLabel || blockLabel.startsWith("(") || blockLabel.startsWith("import ")) {
      continue;
    }

    const openIdx = block.text.indexOf("{");
    const closeIdx = block.text.lastIndexOf("}");
    if (openIdx === -1 || closeIdx <= openIdx) continue;
    const body = block.text.slice(openIdx + 1, closeIdx);

    for (const rawLine of body.split(/\r?\n/)) {
      const tokens = tokenizeDirectiveLine(rawLine);
      if (tokens.length < 2 || tokens[0] !== "root") continue;

      let candidatePath: string | null = null;
      if (tokens.length === 2) {
        candidatePath = tokens[1];
      } else if (tokens.length >= 3) {
        candidatePath = tokens[tokens.length - 1];
      }

      if (
        !candidatePath ||
        candidatePath.includes("{") ||
        candidatePath.includes("}") ||
        !path.posix.isAbsolute(candidatePath)
      ) {
        continue;
      }

      results.push({
        blockLabel,
        rootPath: path.resolve(/*turbopackIgnore: true*/ candidatePath),
      });
    }
  }

  return results;
}

/**
 * Verify that an inferred or configured root path is safe to manage (no OS/system directories).
 */
export function isAllowedRootPath(resolvedPath: string): boolean {
  const normalized = path.resolve(/*turbopackIgnore: true*/ resolvedPath);
  if (!path.isAbsolute(normalized) || normalized === "/") {
    return false;
  }
  for (const blocked of BLOCKED_SYSTEM_ROOTS) {
    if (
      blocked !== "/" &&
      (normalized === blocked || normalized.startsWith(blocked + path.sep))
    ) {
      return false;
    }
  }
  const parts = normalized.split(path.sep).filter(Boolean);
  return parts.length >= 2;
}

async function inspectRootDirectory(
  rootPath: string
): Promise<{
  exists: boolean;
  fileCount: number;
  totalSize: number;
  lastModified: string | null;
}> {
  try {
    const stat = await fs.lstat(/*turbopackIgnore: true*/ rootPath);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      return { exists: false, fileCount: 0, totalSize: 0, lastModified: null };
    }
    const stats = await walkSiteStats(rootPath, stat.mtimeMs);
    return {
      exists: true,
      fileCount: stats.fileCount,
      totalSize: stats.totalSize,
      lastModified: new Date(stats.latestMtimeMs).toISOString(),
    };
  } catch {
    return { exists: false, fileCount: 0, totalSize: 0, lastModified: null };
  }
}

function inferCommonParentDir(rootPaths: string[]): string | null {
  const counts = new Map<string, number>();
  for (const r of rootPaths) {
    const parent = path.dirname(/*turbopackIgnore: true*/ r);
    if (!isAllowedRootPath(parent)) continue;
    counts.set(parent, (counts.get(parent) ?? 0) + 1);
  }
  let bestParent: string | null = null;
  let bestCount = 0;
  for (const [parent, count] of counts.entries()) {
    if (count > bestCount) {
      bestCount = count;
      bestParent = parent;
    }
  }
  return bestParent;
}

/**
 * Discover all manageable site roots directly from Caddy live config and Caddyfile,
 * inferring the shared sites directory automatically while still scanning SITES_DIR when configured.
 */
export async function resolveManagedRoots(): Promise<{
  roots: ManagedSiteRoot[];
  inferredSitesDir: string;
}> {
  const [caddy, caddyfile] = await Promise.all([getCaddyStatus(), readCaddyfile()]);
  const parsedRoots = caddyfile.exists ? parseCaddyfileRoots(caddyfile.content) : [];

  type Candidate = {
    rootPath: string;
    domainId: string | null;
    domainLabel: string | null;
    preferredName: string;
  };

  const candidatesByPath = new Map<string, Candidate>();

  for (const domain of caddy.domains) {
    if (!domain.rootPath) continue;
    const resolved = path.resolve(/*turbopackIgnore: true*/ domain.rootPath);
    if (!isAllowedRootPath(resolved)) continue;
    candidatesByPath.set(resolved, {
      rootPath: resolved,
      domainId: domain.id,
      domainLabel: domain.label,
      preferredName: path.basename(resolved) || domain.label,
    });
  }

  for (const parsed of parsedRoots) {
    if (!isAllowedRootPath(parsed.rootPath)) continue;
    const existing = candidatesByPath.get(parsed.rootPath);
    if (!existing) {
      const domainMatch = caddy.domains.find(
        (d) =>
          d.label === parsed.blockLabel ||
          d.hosts.some((h) => parsed.blockLabel.includes(h))
      );
      candidatesByPath.set(parsed.rootPath, {
        rootPath: parsed.rootPath,
        domainId: domainMatch?.id ?? null,
        domainLabel: domainMatch?.label ?? parsed.blockLabel,
        preferredName: path.basename(parsed.rootPath) || parsed.blockLabel,
      });
    }
  }

  const configuredSitesDir = getSitesDir();
  const explicitSitesDir = hasExplicitSitesDir();
  const inferredParent = inferCommonParentDir(Array.from(candidatesByPath.keys()));
  const inferredSitesDir =
    inferredParent && (!explicitSitesDir || !fsSync.existsSync(/*turbopackIgnore: true*/ configuredSitesDir))
      ? inferredParent
      : explicitSitesDir
        ? configuredSitesDir
        : inferredParent || configuredSitesDir;

  const roots: ManagedSiteRoot[] = [];
  const usedIds = new Map<string, number>();

  const allocateId = (baseLabel: string): string => {
    const baseId = encodeDomainId(baseLabel);
    const count = usedIds.get(baseId) ?? 0;
    usedIds.set(baseId, count + 1);
    return count === 0 ? baseId : `${baseId}-${count + 1}`;
  };

  const caddyCandidates = Array.from(candidatesByPath.values());
  const caddyStats = await Promise.all(
    caddyCandidates.map((c) => inspectRootDirectory(c.rootPath))
  );

  caddyCandidates.forEach((candidate, idx) => {
    const stat = caddyStats[idx];
    const idSeed = candidate.domainId || candidate.domainLabel || candidate.preferredName;
    roots.push({
      id: allocateId(idSeed),
      name: candidate.domainLabel || candidate.preferredName,
      rootPath: candidate.rootPath,
      source: "caddyfile",
      domainId: candidate.domainId,
      domainLabel: candidate.domainLabel,
      exists: stat.exists,
      fileCount: stat.fileCount,
      totalSize: stat.totalSize,
      lastModified: stat.lastModified,
    });
  });

  // Scan extra folders in inferredSitesDir and explicit SITES_DIR if distinct
  const scanDirs = Array.from(
    new Set(
      [inferredSitesDir, configuredSitesDir].filter((dir) => isAllowedRootPath(dir))
    )
  );

  const caddyRootPaths = new Set(caddyCandidates.map((c) => c.rootPath));

  for (const scanDir of scanDirs) {
    let entries;
    try {
      entries = await fs.readdir(/*turbopackIgnore: true*/ scanDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const folderPath = path.resolve(/*turbopackIgnore: true*/ scanDir, entry.name);
      if (!isAllowedRootPath(folderPath)) continue;

      const isAlreadyCovered = Array.from(caddyRootPaths).some(
        (cr) => cr === folderPath || cr.startsWith(folderPath + path.sep)
      );
      if (isAlreadyCovered || caddyRootPaths.has(folderPath)) continue;

      const dirStat = await fs.lstat(/*turbopackIgnore: true*/ folderPath).catch(() => null);
      if (!dirStat || dirStat.isSymbolicLink() || !dirStat.isDirectory()) continue;

      caddyRootPaths.add(folderPath);
      const stats = await walkSiteStats(folderPath, dirStat.mtimeMs);
      roots.push({
        id: allocateId(entry.name),
        name: entry.name,
        rootPath: folderPath,
        source: "sites-dir",
        domainId: null,
        domainLabel: null,
        exists: true,
        fileCount: stats.fileCount,
        totalSize: stats.totalSize,
        lastModified: new Date(stats.latestMtimeMs).toISOString(),
      });
    }
  }

  return { roots, inferredSitesDir };
}

export async function getManagedRootById(rootId: string): Promise<ManagedSiteRoot | null> {
  const cleanId = rootId.trim();
  if (!cleanId) return null;
  const { roots } = await resolveManagedRoots();
  return roots.find((r) => r.id === cleanId) ?? null;
}

/**
 * Validate a single file/folder name (must not contain path separators or traversal segments).
 */
export function validateSingleSegmentName(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 255 ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0")
  ) {
    return null;
  }
  return trimmed;
}

async function resolveRealpathOrAncestor(targetPath: string): Promise<string> {
  try {
    return await fs.realpath(/*turbopackIgnore: true*/ targetPath);
  } catch (err) {
    const nodeErr = err as NodeJS.ErrnoException;
    if (nodeErr.code !== "ENOENT") {
      throw err;
    }
    const parent = path.dirname(targetPath);
    if (parent === targetPath) {
      throw err;
    }
    const realParent = await resolveRealpathOrAncestor(parent);
    return path.join(/*turbopackIgnore: true*/ realParent, path.basename(targetPath));
  }
}

/**
 * Safely resolve a relative path within a managed root directory, rejecting traversal and escaping symlinks.
 */
export async function resolveSafeEntryPath(
  rootPath: string,
  relativePath: string,
  options?: { allowRoot?: boolean }
): Promise<{
  rootRealPath: string;
  targetPath: string;
  relativePath: string;
}> {
  if (!isAllowedRootPath(rootPath)) {
    throw new Error("Disallowed root path.");
  }

  const rootStat = await fs.lstat(/*turbopackIgnore: true*/ rootPath).catch(() => null);
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error("Root directory does not exist on disk.");
  }

  const rootRealPath = await fs.realpath(/*turbopackIgnore: true*/ rootPath);
  const trimmed = typeof relativePath === "string" ? relativePath.trim() : "";

  if (trimmed === "") {
    if (!options?.allowRoot) {
      throw new Error("Relative path cannot be empty.");
    }
    return {
      rootRealPath,
      targetPath: rootRealPath,
      relativePath: "",
    };
  }

  const normalizedRel = validateRelativePath(trimmed);
  if (!normalizedRel) {
    throw new Error("Invalid relative path.");
  }

  const candidate = path.resolve(rootRealPath, normalizedRel);
  if (candidate !== rootRealPath && !candidate.startsWith(rootRealPath + path.sep)) {
    throw new Error("Resolved path escapes site root.");
  }

  // Reject direct symlinks at the target itself
  const targetLstat = await fs.lstat(/*turbopackIgnore: true*/ candidate).catch(() => null);
  if (targetLstat?.isSymbolicLink()) {
    throw new Error("Symbolic links cannot be accessed through the file manager.");
  }

  const realTarget = await resolveRealpathOrAncestor(candidate);
  if (realTarget !== rootRealPath && !realTarget.startsWith(rootRealPath + path.sep)) {
    throw new Error("Resolved target escapes site root via symlink.");
  }

  return {
    rootRealPath,
    targetPath: realTarget,
    relativePath: normalizedRel,
  };
}

async function listAllSubdirectories(
  rootRealPath: string,
  dirPath: string,
  relPrefix: string,
  depth: number,
  out: string[]
): Promise<void> {
  if (depth > MAX_DIRECTORY_WALK_DEPTH || out.length >= MAX_DIRECTORY_LIST_COUNT) {
    return;
  }

  const items = await fs
    .readdir(/*turbopackIgnore: true*/ dirPath, { withFileTypes: true })
    .catch(() => []);
  items.sort((a, b) => a.name.localeCompare(b.name));

  for (const item of items) {
    if (out.length >= MAX_DIRECTORY_LIST_COUNT) break;
    if (item.isSymbolicLink() || !item.isDirectory()) continue;
    const rel = relPrefix ? `${relPrefix}/${item.name}` : item.name;
    out.push(rel);
    await listAllSubdirectories(
      rootRealPath,
      path.join(/*turbopackIgnore: true*/ dirPath, item.name),
      rel,
      depth + 1,
      out
    );
  }
}

export async function listDirectory(
  rootPath: string,
  relativePath = "",
  includeDirs = false
): Promise<{
  entries: FileEntry[];
  directories?: string[];
}> {
  const { rootRealPath, targetPath, relativePath: safeRel } =
    await resolveSafeEntryPath(rootPath, relativePath, { allowRoot: true });

  const stat = await fs.lstat(/*turbopackIgnore: true*/ targetPath);
  if (!stat.isDirectory()) {
    throw new Error("Target path is not a directory.");
  }

  const dirItems = await fs.readdir(/*turbopackIgnore: true*/ targetPath, {
    withFileTypes: true,
  });

  const entries: FileEntry[] = [];
  for (const item of dirItems) {
    if (item.isSymbolicLink()) continue;
    if (!item.isDirectory() && !item.isFile()) continue;
    const fullPath = path.join(/*turbopackIgnore: true*/ targetPath, item.name);
    const itemStat = await fs.lstat(/*turbopackIgnore: true*/ fullPath).catch(() => null);
    if (!itemStat || itemStat.isSymbolicLink()) continue;

    const kind = item.isDirectory() ? "directory" : "file";
    const relPath = safeRel ? `${safeRel}/${item.name}` : item.name;
    entries.push({
      name: item.name,
      path: relPath,
      kind,
      size: kind === "file" ? itemStat.size : 0,
      lastModified: itemStat.mtime.toISOString(),
      isArchive: kind === "file" && isArchiveFileName(item.name),
    });
  }

  entries.sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === "directory" ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });

  if (!includeDirs) {
    return { entries };
  }

  const directories = [""];
  await listAllSubdirectories(rootRealPath, rootRealPath, "", 0, directories);
  return { entries, directories };
}

export async function createFolder(
  rootPath: string,
  parentRelativePath: string,
  folderName: string
): Promise<{ path: string }> {
  const cleanName = validateSingleSegmentName(folderName);
  if (!cleanName) {
    throw new Error("Invalid folder name.");
  }

  const { targetPath: parentDir, relativePath: safeParent } =
    await resolveSafeEntryPath(rootPath, parentRelativePath, { allowRoot: true });

  const parentStat = await fs.lstat(/*turbopackIgnore: true*/ parentDir);
  if (!parentStat.isDirectory()) {
    throw new Error("Parent path is not a directory.");
  }

  const nextRelative = safeParent ? `${safeParent}/${cleanName}` : cleanName;
  const { targetPath: newDirPath } = await resolveSafeEntryPath(rootPath, nextRelative);

  await fs.mkdir(/*turbopackIgnore: true*/ newDirPath, { recursive: false });
  return { path: nextRelative };
}

export async function renameEntry(
  rootPath: string,
  entryRelativePath: string,
  newName: string
): Promise<{ path: string }> {
  const cleanName = validateSingleSegmentName(newName);
  if (!cleanName) {
    throw new Error("Invalid new name.");
  }

  const { targetPath: sourcePath, relativePath: safeSource } =
    await resolveSafeEntryPath(rootPath, entryRelativePath, { allowRoot: false });

  await fs.lstat(/*turbopackIgnore: true*/ sourcePath);

  const parentRel = path.posix.dirname(safeSource);
  const nextRelative = parentRel === "." ? cleanName : `${parentRel}/${cleanName}`;
  if (nextRelative === safeSource) {
    return { path: safeSource };
  }

  const { targetPath: destPath } = await resolveSafeEntryPath(rootPath, nextRelative);
  const existingDest = await fs.lstat(/*turbopackIgnore: true*/ destPath).catch(() => null);
  if (existingDest) {
    throw new Error(`"${cleanName}" already exists in this folder.`);
  }

  await fs.rename(/*turbopackIgnore: true*/ sourcePath, /*turbopackIgnore: true*/ destPath);
  return { path: nextRelative };
}

export async function moveEntry(
  rootPath: string,
  sourceRelativePath: string,
  destDirRelativePath: string
): Promise<{ path: string }> {
  const { targetPath: sourcePath, relativePath: safeSource } =
    await resolveSafeEntryPath(rootPath, sourceRelativePath, { allowRoot: false });
  const { targetPath: destDirPath, relativePath: safeDestDir } =
    await resolveSafeEntryPath(rootPath, destDirRelativePath, { allowRoot: true });

  const sourceStat = await fs.lstat(/*turbopackIgnore: true*/ sourcePath);
  const destDirStat = await fs.lstat(/*turbopackIgnore: true*/ destDirPath);
  if (!destDirStat.isDirectory()) {
    throw new Error("Destination must be an existing directory.");
  }

  if (
    sourceStat.isDirectory() &&
    (safeDestDir === safeSource || safeDestDir.startsWith(`${safeSource}/`))
  ) {
    throw new Error("Cannot move a folder into itself or one of its subfolders.");
  }

  const baseName = path.posix.basename(safeSource);
  const nextRelative = safeDestDir ? `${safeDestDir}/${baseName}` : baseName;
  if (nextRelative === safeSource) {
    return { path: safeSource };
  }

  const { targetPath: destPath } = await resolveSafeEntryPath(rootPath, nextRelative);
  const existingDest = await fs.lstat(/*turbopackIgnore: true*/ destPath).catch(() => null);
  if (existingDest) {
    throw new Error(`"${baseName}" already exists in the destination folder.`);
  }

  if (sourceStat.isFile()) {
    await moveFileCrossDevice(sourcePath, destPath);
  } else {
    await fs.rename(/*turbopackIgnore: true*/ sourcePath, /*turbopackIgnore: true*/ destPath);
  }

  return { path: nextRelative };
}

export async function deleteEntry(
  rootPath: string,
  entryRelativePath: string
): Promise<void> {
  const { targetPath } = await resolveSafeEntryPath(rootPath, entryRelativePath, {
    allowRoot: false,
  });

  const stat = await fs.lstat(/*turbopackIgnore: true*/ targetPath);
  if (stat.isSymbolicLink()) {
    throw new Error("Symbolic links cannot be deleted.");
  }

  await fs.rm(/*turbopackIgnore: true*/ targetPath, { recursive: true, force: false });
}

function validateArchiveMemberPath(rawEntryPath: string): {
  relativePath: string;
  isDir: boolean;
} {
  const isDir = rawEntryPath.endsWith("/") || rawEntryPath.endsWith("\\");
  const stripped = rawEntryPath.replace(/[\\/]+$/, "");
  if (!stripped || stripped === ".") {
    return { relativePath: "", isDir: true };
  }
  const safe = validateRelativePath(stripped);
  if (!safe) {
    throw new Error(`Unsafe archive entry path rejected: "${rawEntryPath}".`);
  }
  return { relativePath: safe, isDir };
}

async function extractZipSafely(
  archivePath: string,
  destDirRealPath: string
): Promise<{ extractedCount: number }> {
  return new Promise((resolve, reject) => {
    yauzl.open(archivePath, { lazyEntries: true }, (openErr, zipfile) => {
      if (openErr || !zipfile) {
        reject(openErr || new Error("Unable to open zip archive."));
        return;
      }

      let entryCount = 0;
      let totalUncompressed = 0;
      let actualTotalWritten = 0;
      let settled = false;

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        try {
          zipfile.close();
        } catch {
          // Ignore close errors
        }
        reject(err);
      };

      zipfile.on("error", (err) => fail(err));
      zipfile.on("end", () => {
        if (!settled) {
          settled = true;
          resolve({ extractedCount: entryCount });
        }
      });

      zipfile.on("entry", (entry: yauzl.Entry) => {
        void (async () => {
          entryCount += 1;
          if (entryCount > MAX_ARCHIVE_ENTRIES) {
            throw new Error(`Archive exceeds maximum entry limit (${MAX_ARCHIVE_ENTRIES}).`);
          }

          // Reject Unix symlinks stored inside zip externalFileAttributes (S_IFLNK = 0o120000)
          const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
          if (unixMode === 0o120000) {
            throw new Error(`Symbolic link entry rejected: "${entry.fileName}".`);
          }

          const { relativePath, isDir } = validateArchiveMemberPath(entry.fileName);
          if (!relativePath) {
            zipfile.readEntry();
            return;
          }

          const targetPath = path.resolve(destDirRealPath, relativePath);
          if (targetPath !== destDirRealPath && !targetPath.startsWith(destDirRealPath + path.sep)) {
            throw new Error(`Archive entry escapes destination: "${entry.fileName}".`);
          }

          if (isDir) {
            await fs.mkdir(/*turbopackIgnore: true*/ targetPath, { recursive: true });
            zipfile.readEntry();
            return;
          }

          totalUncompressed += entry.uncompressedSize;
          if (totalUncompressed > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
            throw new Error("Archive exceeds maximum uncompressed size limit (512 MB).");
          }

          await fs.mkdir(path.dirname(targetPath), { recursive: true });
          const targetStat = await fs.lstat(/*turbopackIgnore: true*/ targetPath).catch(() => null);
          if (targetStat?.isSymbolicLink()) {
            throw new Error(`Destination collides with symbolic link: "${relativePath}".`);
          }

          await new Promise<void>((resEntry, rejEntry) => {
            zipfile.openReadStream(entry, (streamErr, readStream) => {
              if (streamErr || !readStream) {
                rejEntry(streamErr || new Error("Unable to read archive entry stream."));
                return;
              }

              const limiter = new Transform({
                transform(chunk: Buffer, _enc, cb) {
                  actualTotalWritten += chunk.length;
                  if (actualTotalWritten > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
                    cb(new Error("Archive stream exceeded 512 MB limit."));
                    return;
                  }
                  cb(null, chunk);
                },
              });

              const writeStream = fsSync.createWriteStream(/*turbopackIgnore: true*/ targetPath, {
                flags: "w",
              });

              void pipeline(readStream, limiter, writeStream).then(
                () => resEntry(),
                (pipeErr) => rejEntry(pipeErr instanceof Error ? pipeErr : new Error("Extraction write failed."))
              );
            });
          });

          zipfile.readEntry();
        })().catch((err) => fail(err instanceof Error ? err : new Error("Zip extraction failed.")));
      });

      zipfile.readEntry();
    });
  });
}

async function extractTarSafely(
  archivePath: string,
  destDirRealPath: string
): Promise<{ extractedCount: number }> {
  let entryCount = 0;
  let totalUncompressed = 0;

  await tar.list({
    file: archivePath,
    strict: true,
    maxDecompressionRatio: 1000,
    onEntry(entry) {
      entryCount += 1;
      if (entryCount > MAX_ARCHIVE_ENTRIES) {
        throw new Error(`Archive exceeds maximum entry limit (${MAX_ARCHIVE_ENTRIES}).`);
      }

      if (entry.type !== "File" && entry.type !== "Directory") {
        throw new Error(`Unsupported tar entry type "${entry.type}" for "${entry.path}".`);
      }

      const { relativePath } = validateArchiveMemberPath(entry.path);
      if (relativePath) {
        const candidate = path.resolve(destDirRealPath, relativePath);
        if (candidate !== destDirRealPath && !candidate.startsWith(destDirRealPath + path.sep)) {
          throw new Error(`Archive entry escapes destination: "${entry.path}".`);
        }
      }

      if (entry.type === "File") {
        totalUncompressed += entry.size ?? 0;
        if (totalUncompressed > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
          throw new Error("Archive exceeds maximum uncompressed size limit (512 MB).");
        }
      }
    },
  });

  await tar.extract({
    file: archivePath,
    cwd: destDirRealPath,
    strict: true,
    preservePaths: false,
    maxDecompressionRatio: 1000,
    filter(entryPath, entry) {
      if ("type" in entry && entry.type !== "File" && entry.type !== "Directory") {
        return false;
      }
      try {
        const { relativePath } = validateArchiveMemberPath(entryPath);
        if (!relativePath) return true;
        const candidate = path.resolve(destDirRealPath, relativePath);
        return (
          candidate === destDirRealPath ||
          candidate.startsWith(destDirRealPath + path.sep)
        );
      } catch {
        return false;
      }
    },
  });

  return { extractedCount: entryCount };
}

export async function extractArchive(
  rootPath: string,
  archiveRelativePath: string,
  destDirRelativePath: string
): Promise<{ extractedCount: number; destPath: string }> {
  const { targetPath: archivePath, relativePath: safeArchive } =
    await resolveSafeEntryPath(rootPath, archiveRelativePath, { allowRoot: false });

  const archiveStat = await fs.lstat(/*turbopackIgnore: true*/ archivePath);
  if (!archiveStat.isFile()) {
    throw new Error("Archive path is not a regular file.");
  }

  let safeDestRel = "";
  let destDirRealPath: string;
  const trimmedDest = destDirRelativePath.trim();

  if (trimmedDest === "") {
    const resolved = await resolveSafeEntryPath(rootPath, "", { allowRoot: true });
    destDirRealPath = resolved.targetPath;
    safeDestRel = "";
  } else {
    const normalizedDest = validateRelativePath(trimmedDest);
    if (!normalizedDest) {
      throw new Error("Invalid extraction destination path.");
    }
    const { rootRealPath } = await resolveSafeEntryPath(rootPath, "", { allowRoot: true });
    const candidateDest = path.resolve(rootRealPath, normalizedDest);
    if (
      candidateDest !== rootRealPath &&
      !candidateDest.startsWith(rootRealPath + path.sep)
    ) {
      throw new Error("Extraction destination escapes site root.");
    }
    await fs.mkdir(/*turbopackIgnore: true*/ candidateDest, { recursive: true });
    const resolvedDest = await resolveSafeEntryPath(rootPath, normalizedDest, {
      allowRoot: true,
    });
    destDirRealPath = resolvedDest.targetPath;
    safeDestRel = resolvedDest.relativePath;
  }

  const lower = safeArchive.toLowerCase();
  if (lower.endsWith(".zip")) {
    const res = await extractZipSafely(archivePath, destDirRealPath);
    return { extractedCount: res.extractedCount, destPath: safeDestRel };
  }

  if (lower.endsWith(".tar") || lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) {
    const res = await extractTarSafely(archivePath, destDirRealPath);
    return { extractedCount: res.extractedCount, destPath: safeDestRel };
  }

  throw new Error("Unsupported archive format. Supported formats: .zip, .tar, .tar.gz, .tgz.");
}

export const MAX_EDITABLE_FILE_BYTES = 2 * 1024 * 1024;

export async function readTextFile(
  rootPath: string,
  entryRelativePath: string
): Promise<{
  content: string;
  size: number;
  lastModified: string;
  path: string;
  name: string;
}> {
  const { targetPath, relativePath: safeRel } = await resolveSafeEntryPath(
    rootPath,
    entryRelativePath,
    { allowRoot: false }
  );

  const stat = await fs.lstat(/*turbopackIgnore: true*/ targetPath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error("Requested path is not a regular file.");
  }

  if (stat.size > MAX_EDITABLE_FILE_BYTES) {
    throw new Error("File exceeds the 2 MB editor limit.");
  }

  const buf = await fs.readFile(/*turbopackIgnore: true*/ targetPath);
  const sampleLen = Math.min(buf.length, 8192);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0x00) {
      throw new Error("Binary files cannot be opened in the code editor.");
    }
  }

  return {
    content: buf.toString("utf8"),
    size: stat.size,
    lastModified: stat.mtime.toISOString(),
    path: safeRel,
    name: path.posix.basename(safeRel),
  };
}

export async function writeTextFile(
  rootPath: string,
  entryRelativePath: string,
  content: string
): Promise<{
  size: number;
  lastModified: string;
  path: string;
}> {
  if (Buffer.byteLength(content, "utf8") > MAX_EDITABLE_FILE_BYTES) {
    throw new Error("File content exceeds the 2 MB editor limit.");
  }

  const { targetPath, relativePath: safeRel } = await resolveSafeEntryPath(
    rootPath,
    entryRelativePath,
    { allowRoot: false }
  );

  const existingStat = await fs.lstat(/*turbopackIgnore: true*/ targetPath).catch(() => null);
  if (existingStat) {
    if (existingStat.isSymbolicLink() || !existingStat.isFile()) {
      throw new Error("Target path is not a regular file.");
    }
  } else {
    const parentDir = path.dirname(targetPath);
    const parentStat = await fs.lstat(/*turbopackIgnore: true*/ parentDir);
    if (!parentStat.isDirectory()) {
      throw new Error("Parent directory does not exist.");
    }
  }

  const tempPath = `${targetPath}.tmp-${crypto.randomUUID()}`;
  try {
    await fs.writeFile(/*turbopackIgnore: true*/ tempPath, content, "utf8");
    await fs.rename(/*turbopackIgnore: true*/ tempPath, /*turbopackIgnore: true*/ targetPath);
  } catch (err) {
    await fs.rm(/*turbopackIgnore: true*/ tempPath, { force: true }).catch(() => {});
    throw err;
  }

  const finalStat = await fs.lstat(/*turbopackIgnore: true*/ targetPath);
  return {
    size: finalStat.size,
    lastModified: finalStat.mtime.toISOString(),
    path: safeRel,
  };
}
