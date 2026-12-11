"use client";

import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import * as tus from "tus-js-client";
import { EditorialNav } from "@/components/editorial-nav";
import { FileManager } from "@/components/file-manager";
import type { ConfiguredDomain } from "@/lib/caddy";
import { TOKEN_CLASS_MAP, tokenizeCaddyfile } from "@/lib/caddyfile-highlight";
import {
  extractFilesFromDataTransfer,
  extractFilesFromFileList,
  type ExtractedUploadFile,
} from "@/lib/drop-traversal";
import type { ManagedSiteRoot } from "@/lib/file-manager";
import { formatUtcDateTime, formatUtcTime } from "@/lib/format";
import type { SnapshotMeta } from "@/lib/snapshots";

type UploadRow = {
  id: string;
  relativePath: string;
  size: number;
  bytesUploaded: number;
  status: "queued" | "uploading" | "completed" | "error";
  error?: string;
};

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function DomainDetail({
  domain,
  initialSnapshot,
  initialBlock,
  caddyfilePath,
  initialRoot,
}: {
  domain: ConfiguredDomain;
  initialSnapshot: SnapshotMeta | null;
  initialBlock: string | null;
  caddyfilePath: string;
  initialRoot: ManagedSiteRoot | null;
}) {
  const [snapshot, setSnapshot] = useState<SnapshotMeta | null>(initialSnapshot);
  const [capturingSnapshot, setCapturingSnapshot] = useState(false);
  const [loadedVersion, setLoadedVersion] = useState<string | null>(null);

  const [blockText, setBlockText] = useState(initialBlock ?? "");
  const [savedBlockText, setSavedBlockText] = useState(initialBlock ?? "");
  const [savingBlock, setSavingBlock] = useState(false);
  const [blockError, setBlockError] = useState<string | null>(null);
  const [reloadedAt, setReloadedAt] = useState<string | null>(null);

  const [siteRoot, setSiteRoot] = useState<ManagedSiteRoot | null>(initialRoot);
  const [fmPath, setFmPath] = useState("");
  const [fmRefreshToken, setFmRefreshToken] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [toastText, setToastText] = useState<string | null>(null);

  const toastId = useId();
  const toastRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const highlightRef = useRef<HTMLPreElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (typeof HTMLElement !== "undefined" && !Object.hasOwn(HTMLElement.prototype, "popover")) {
      void import("@oddbird/popover-polyfill");
    }
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Poll while initial snapshot is pending/capturing
  useEffect(() => {
    if (snapshot && snapshot.status !== "pending" && snapshot.status !== "capturing") {
      return;
    }
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/snapshots", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { snapshots: SnapshotMeta[] };
        const matched = data.snapshots.find((s) => s.id === domain.id);
        if (matched) setSnapshot(matched);
      } catch {
        // Ignore transient poll errors
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [snapshot, domain.id]);

  const highlightedLines = useMemo(() => tokenizeCaddyfile(blockText), [blockText]);
  const lineCount = Math.max(blockText.split("\n").length, 1);
  const isDirty = blockText !== savedBlockText;

  function showToast(message: string) {
    setToastText(message);
    const el = toastRef.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (el && typeof el.showPopover === "function") {
      try {
        if (!el.matches(":popover-open")) el.showPopover();
      } catch {
        // Ignore
      }
    }
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      if (el && el.matches(":popover-open") && typeof el.hidePopover === "function") {
        if (!el.contains(document.activeElement)) el.hidePopover();
      }
    }, 4500);
  }

  function hideToast() {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    const el = toastRef.current as (HTMLDivElement & { hidePopover?: () => void }) | null;
    if (el && typeof el.hidePopover === "function") {
      try {
        el.hidePopover();
      } catch {
        // Ignore
      }
    }
    setToastText(null);
  }

  const handleRefreshSnapshot = useCallback(async () => {
    setCapturingSnapshot(true);
    try {
      const res = await fetch(`/api/snapshots/${encodeURIComponent(domain.id)}`, {
        method: "POST",
      });
      if (res.ok) {
        const data = (await res.json()) as { snapshot: SnapshotMeta };
        setSnapshot(data.snapshot);
      }
    } finally {
      setCapturingSnapshot(false);
    }
  }, [domain.id]);

  function handleSyncScroll() {
    const ta = textareaRef.current;
    if (!ta) return;
    if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
    if (highlightRef.current) {
      highlightRef.current.scrollTop = ta.scrollTop;
      highlightRef.current.scrollLeft = ta.scrollLeft;
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Tab") {
      event.preventDefault();
      const target = event.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const nextValue = `${blockText.slice(0, start)}  ${blockText.slice(end)}`;
      setBlockText(nextValue);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = start + 2;
          textareaRef.current.selectionEnd = start + 2;
        }
      });
    }
  }

  async function handleSaveBlock() {
    setSavingBlock(true);
    setBlockError(null);

    try {
      const res = await fetch(`/api/domains/${encodeURIComponent(domain.id)}/caddyfile`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blockText }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        reloadedAt?: string;
      } | null;

      if (!res.ok || !data?.ok) {
        setBlockError(data?.error || `Caddy rejected update (HTTP ${res.status}).`);
        setSavingBlock(false);
        return;
      }

      setSavedBlockText(blockText);
      setReloadedAt(data.reloadedAt ?? new Date().toISOString());
      setSavingBlock(false);
      showToast("Domain configuration validated, reloaded, and saved.");
      void handleRefreshSnapshot();
    } catch {
      setBlockError("Network error while reloading domain configuration.");
      setSavingBlock(false);
    }
  }

  const refreshSiteRoot = useCallback(async () => {
    if (!siteRoot) return;
    const res = await fetch("/api/sites", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { roots?: ManagedSiteRoot[] };
      const match =
        data.roots?.find((r) => r.id === siteRoot.id || r.rootPath === siteRoot.rootPath) ??
        null;
      if (match) setSiteRoot(match);
    }
  }, [siteRoot]);

  function startDomainUploads(extracted: ExtractedUploadFile[]) {
    if (!siteRoot || extracted.length === 0) return;

    for (const { file, relativePath } of extracted) {
      const rowId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const displayRel = fmPath ? `${fmPath}/${relativePath}` : relativePath;
      setUploads((prev) => [
        ...prev,
        {
          id: rowId,
          relativePath: displayRel,
          size: file.size,
          bytesUploaded: 0,
          status: "uploading",
        },
      ]);

      const metadata: Record<string, string> = {
        rootId: siteRoot.id,
        relativePath,
        filename: file.name,
        filetype: file.type || "application/octet-stream",
      };
      if (fmPath) {
        metadata.subPath = fmPath;
      }

      const upload = new tus.Upload(file, {
        endpoint: "/api/sites/upload",
        chunkSize: 5 * 1024 * 1024,
        retryDelays: [0, 1000, 3000],
        removeFingerprintOnSuccess: true,
        metadata,
        onProgress(bytesUploaded) {
          setUploads((prev) =>
            prev.map((u) => (u.id === rowId ? { ...u, bytesUploaded } : u))
          );
        },
        onSuccess() {
          setUploads((prev) =>
            prev.map((u) =>
              u.id === rowId
                ? { ...u, status: "completed", bytesUploaded: u.size }
                : u
            )
          );
          setFmRefreshToken((n) => n + 1);
          void refreshSiteRoot();
        },
        onError(err) {
          setUploads((prev) =>
            prev.map((u) =>
              u.id === rowId
                ? {
                    ...u,
                    status: "error",
                    error: err instanceof Error ? err.message : "Upload failed",
                  }
                : u
            )
          );
        },
      });
      upload.start();
    }
  }

  const version = snapshot?.capturedAt ?? "init";
  const isReady = snapshot?.status === "ready";
  const isError = snapshot?.status === "error";
  const isLoaded = loadedVersion === version;
  const snapshotUrl = `/api/snapshots/${encodeURIComponent(domain.id)}?v=${encodeURIComponent(version)}`;

  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-8 py-8 space-y-10">
      <EditorialNav variant="inline" />

      {/* Editorial Header */}
      <header className="flex flex-wrap items-end justify-between gap-6 border-b border-zinc-200/80 pb-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2.5 text-xs text-zinc-500">
            <span
              className={`h-2 w-2 rounded-full ${
                isError ? "bg-rose-500" : "bg-emerald-500"
              }`}
            />
            <span>Domain Configuration</span>
            {domain.listen.length > 0 ? (
              <span className="font-mono text-zinc-400">
                · {domain.listen.join(", ")}
              </span>
            ) : null}
          </div>
          <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-zinc-900">
            {domain.label}
          </h1>
          {domain.target ? (
            <p className="font-mono text-xs text-zinc-500">{domain.target}</p>
          ) : null}
        </div>

        <button
          type="button"
          onClick={handleRefreshSnapshot}
          disabled={capturingSnapshot}
          className="rounded-full border border-zinc-200 bg-white hover:border-zinc-300 px-4 py-2 text-xs font-medium text-zinc-800 disabled:opacity-50 transition cursor-pointer"
        >
          {capturingSnapshot ? "Capturing snapshot..." : "Refresh snapshot"}
        </button>
      </header>

      {/* Live Preview Stage */}
      <section className="grid grid-cols-1 lg:grid-cols-[1.35fr_1fr] gap-8 items-start">
        <div className="relative aspect-[16/10] w-full rounded-2xl border border-zinc-200 bg-white overflow-hidden shadow-[0_24px_50px_-30px_rgba(20,20,22,0.22)]">
          {!isReady || !isLoaded || capturingSnapshot ? (
            <div className="absolute inset-0 skeleton-shimmer" />
          ) : null}

          {isReady ? (
            <img
              ref={(img) => {
                if (
                  img &&
                  img.complete &&
                  img.naturalWidth > 0 &&
                  loadedVersion !== version
                ) {
                  setLoadedVersion(version);
                }
              }}
              src={snapshotUrl}
              alt={`Live preview of ${domain.label}`}
              onLoad={() => setLoadedVersion(version)}
              className={`relative z-10 h-full w-full object-cover object-top transition-opacity duration-500 ${
                isLoaded && !capturingSnapshot ? "opacity-100" : "opacity-0"
              }`}
            />
          ) : isError ? (
            <div className="relative z-10 h-full w-full flex flex-col justify-between p-6 bg-zinc-50">
              <span className="font-mono text-xs text-zinc-400">Preview unavailable</span>
              <div>
                <p className="font-serif text-xl text-zinc-900">{domain.label}</p>
                <p className="text-xs text-zinc-500 mt-1">
                  {snapshot?.error || "Could not connect to endpoint"}
                </p>
              </div>
            </div>
          ) : null}
        </div>

        <dl className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-4 text-xs">
          <div>
            <dt className="text-zinc-400 uppercase tracking-wider text-[10px]">
              Snapshot Target
            </dt>
            <dd className="mt-1 font-mono text-zinc-800 break-all">
              {snapshot?.targetUrl || "Pending"}
            </dd>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <dt className="text-zinc-400 uppercase tracking-wider text-[10px]">
                HTTP Status
              </dt>
              <dd className="mt-1 font-mono text-zinc-800">
                {snapshot?.httpStatus ?? "—"}
              </dd>
            </div>
            <div>
              <dt className="text-zinc-400 uppercase tracking-wider text-[10px]">
                Last Captured
              </dt>
              <dd className="mt-1 text-zinc-800">
                {snapshot?.capturedAt ? (
                  <time dateTime={snapshot.capturedAt}>
                    {formatUtcTime(snapshot.capturedAt)}
                  </time>
                ) : (
                  "Pending"
                )}
              </dd>
            </div>
          </div>
          <div>
            <dt className="text-zinc-400 uppercase tracking-wider text-[10px]">
              Page Title
            </dt>
            <dd className="mt-1 text-zinc-700 truncate">
              {snapshot?.title || "—"}
            </dd>
          </div>
          <div>
            <dt className="text-zinc-400 uppercase tracking-wider text-[10px]">
              Handlers
            </dt>
            <dd className="mt-1 font-mono text-zinc-700">
              {domain.handlerTypes.length > 0 ? domain.handlerTypes.join(", ") : "—"}
            </dd>
          </div>
        </dl>
      </section>

      {/* Domain Caddyfile Block Editor */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-serif text-2xl tracking-tight text-zinc-900">
              Caddyfile Block
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Spliced cleanly into{" "}
              <code className="font-mono text-zinc-700">{caddyfilePath}</code> and
              validated atomically before saving.
            </p>
          </div>

          {initialBlock !== null ? (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setBlockText(savedBlockText);
                  setBlockError(null);
                }}
                disabled={!isDirty || savingBlock}
                className="rounded-full border border-zinc-200 bg-white hover:border-zinc-300 disabled:opacity-40 px-4 py-1.5 text-xs font-medium text-zinc-700 transition cursor-pointer"
              >
                Revert
              </button>
              <button
                type="button"
                onClick={handleSaveBlock}
                disabled={savingBlock}
                className="rounded-full bg-[#18181B] hover:bg-zinc-800 disabled:opacity-50 px-4 py-1.5 text-xs font-medium text-white transition cursor-pointer"
              >
                {savingBlock ? "Reloading..." : "Validate & Reload"}
              </button>
            </div>
          ) : null}
        </div>

        {blockError ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-800 space-y-1.5"
          >
            <p className="text-xs font-medium">
              Caddy validation failed — disk Caddyfile was not modified
            </p>
            <pre className="text-xs font-mono whitespace-pre-wrap break-words text-rose-700">
              {blockError}
            </pre>
          </div>
        ) : null}

        {initialBlock === null ? (
          <div className="rounded-2xl border border-zinc-200 bg-white p-6 text-sm text-zinc-600 flex flex-wrap items-center justify-between gap-4">
            <p>
              This route is part of a shared or environment-templated block and cannot
              be isolated safely.
            </p>
            <Link
              href="/caddyfile"
              className="rounded-full bg-[#18181B] px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 transition"
            >
              Open full Caddyfile
            </Link>
          </div>
        ) : (
          <div className="rounded-2xl border border-zinc-200 bg-white overflow-hidden">
            <div className="px-4 py-2.5 bg-[#FAFAFC] border-b border-zinc-200 flex items-center justify-between text-xs text-zinc-500">
              <span className="font-mono">{domain.label}</span>
              <div className="flex items-center gap-3">
                {reloadedAt ? (
                  <span className="text-emerald-700">
                    Reloaded <time dateTime={reloadedAt}>{formatUtcTime(reloadedAt)}</time>
                  </span>
                ) : null}
                <span>{lineCount} lines</span>
              </div>
            </div>

            <div className="relative flex h-[300px] bg-white">
              <div
                ref={gutterRef}
                aria-hidden="true"
                className="w-12 shrink-0 overflow-hidden select-none border-r border-zinc-200 bg-[#FAFAFC] py-4 pr-3 text-right font-mono text-xs leading-6 text-zinc-400"
              >
                {Array.from({ length: lineCount }, (_, idx) => (
                  <div key={idx}>{idx + 1}</div>
                ))}
              </div>

              <div className="relative flex-1 overflow-hidden bg-white">
                <pre
                  ref={highlightRef}
                  aria-hidden="true"
                  style={{ tabSize: 4 }}
                  className="pointer-events-none select-none absolute inset-0 m-0 overflow-hidden whitespace-pre p-4 font-mono text-xs leading-6"
                >
                  {highlightedLines.map((tokens, lineIdx) => (
                    <Fragment key={lineIdx}>
                      {tokens.map((token, tokenIdx) => (
                        <span key={tokenIdx} className={TOKEN_CLASS_MAP[token.type]}>
                          {token.value}
                        </span>
                      ))}
                      {lineIdx < highlightedLines.length - 1 || blockText.endsWith("\n")
                        ? "\n"
                        : null}
                    </Fragment>
                  ))}
                </pre>

                <textarea
                  ref={textareaRef}
                  aria-label={`Caddyfile block for ${domain.label}`}
                  value={blockText}
                  onChange={(e) => setBlockText(e.target.value)}
                  onScroll={handleSyncScroll}
                  onKeyDown={handleKeyDown}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoComplete="off"
                  autoCorrect="off"
                  wrap="off"
                  style={{ tabSize: 4 }}
                  className="relative z-10 h-full w-full resize-none border-0 bg-transparent p-4 font-mono text-xs leading-6 text-transparent caret-zinc-900 selection:bg-violet-200/60 focus:outline-none overflow-auto whitespace-pre"
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Associated Site Root & File Manager */}
      {siteRoot ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-serif text-2xl tracking-tight text-zinc-900">
                Site Files
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Root mapped to{" "}
                <code className="font-mono text-zinc-700">{siteRoot.rootPath}</code>
                {siteRoot.exists
                  ? ` · ${siteRoot.fileCount} files · ${formatBytes(siteRoot.totalSize)}`
                  : " · missing on disk"}
                {siteRoot.lastModified ? (
                  <>
                    {" · "}
                    <time dateTime={siteRoot.lastModified}>
                      {formatUtcDateTime(siteRoot.lastModified)}
                    </time>
                  </>
                ) : null}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  startDomainUploads(extractFilesFromFileList(e.target.files));
                  e.target.value = "";
                }}
              />
              <input
                ref={folderInputRef}
                type="file"
                multiple
                webkitdirectory=""
                className="hidden"
                onChange={(e) => {
                  startDomainUploads(extractFilesFromFileList(e.target.files));
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="fm-touch-target rounded-full border border-zinc-200 bg-white hover:border-zinc-300 px-3.5 py-1.5 text-xs font-medium text-zinc-700 transition cursor-pointer"
              >
                Select files
              </button>
              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                className="fm-touch-target rounded-full bg-[#18181B] hover:bg-zinc-800 px-3.5 py-1.5 text-xs font-medium text-white transition cursor-pointer"
              >
                Select folder
              </button>
              <Link
                href="/sites"
                className="text-xs text-zinc-500 hover:text-zinc-900 px-2 py-1.5 transition"
              >
                All sites &rarr;
              </Link>
            </div>
          </div>

          <div
            onDragEnter={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDragActive(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (!dragActive) setDragActive(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (e.currentTarget.contains(e.relatedTarget as Node)) return;
              setDragActive(false);
            }}
            onDrop={async (e) => {
              e.preventDefault();
              e.stopPropagation();
              setDragActive(false);
              const extracted = await extractFilesFromDataTransfer(e.dataTransfer);
              startDomainUploads(extracted);
            }}
            className={`rounded-2xl border border-dashed px-6 py-8 text-center transition ${
              dragActive
                ? "border-violet-400 bg-violet-50/70"
                : "border-zinc-300 bg-white/70 hover:border-zinc-400"
            }`}
          >
            <p className="text-sm text-zinc-800">
              Drop files or folders here to upload into{" "}
              <code className="font-mono text-xs">
                {siteRoot.rootPath}
                {fmPath ? `/${fmPath}` : ""}/
              </code>
            </p>
          </div>

          {uploads.length > 0 ? (
            <div className="rounded-2xl border border-zinc-200 bg-white divide-y divide-zinc-200">
              {uploads.map((u) => {
                const pct =
                  u.size > 0
                    ? Math.round((u.bytesUploaded / u.size) * 100)
                    : u.status === "completed"
                      ? 100
                      : 0;
                return (
                  <div
                    key={u.id}
                    className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs"
                  >
                    <span className="font-mono text-zinc-800 truncate">
                      {u.relativePath}
                    </span>
                    <span className="text-zinc-500 shrink-0">
                      {u.status === "completed"
                        ? "Uploaded"
                        : u.status === "error"
                          ? u.error || "Failed"
                          : `${pct}%`}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : null}

          <FileManager
            root={siteRoot}
            currentPath={fmPath}
            onPathChange={setFmPath}
            refreshToken={fmRefreshToken}
            onMutated={() => void refreshSiteRoot()}
          />
        </section>
      ) : null}

      <div role="region" aria-label="Notifications">
        <div
          id={toastId}
          ref={toastRef}
          popover="manual"
          className="fixed bottom-5 right-5 top-auto left-auto m-0 max-w-sm rounded-xl border border-zinc-200 bg-[#18181B] px-4 py-3 text-xs text-white shadow-lg"
        >
          <div className="flex items-center justify-between gap-4">
            <span>{toastText || "Configuration saved."}</span>
            <button
              type="button"
              onClick={hideToast}
              className="text-zinc-400 hover:text-white cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
