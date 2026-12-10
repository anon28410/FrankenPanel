"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as tus from "tus-js-client";
import { EditorialNav } from "@/components/editorial-nav";
import {
  extractFilesFromDataTransfer,
  extractFilesFromFileList,
  type ExtractedUploadFile,
} from "@/lib/drop-traversal";
import { formatUtcDateTime } from "@/lib/format";
import type { SiteInfo } from "@/lib/sites";

type QueueStatus = "queued" | "uploading" | "completed" | "error" | "canceled";

type QueueItem = {
  id: string;
  file: File;
  siteName: string;
  relativePath: string;
  size: number;
  bytesUploaded: number;
  status: QueueStatus;
  error?: string;
};

const MAX_CONCURRENT_UPLOADS = 3;
const TUS_CHUNK_SIZE = 5 * 1024 * 1024;

function sanitizeClientSiteName(raw: string): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function SitesManager({
  initialSites,
  sitesDir,
}: {
  initialSites: SiteInfo[];
  sitesDir: string;
}) {
  const [sites, setSites] = useState<SiteInfo[]>(initialSites);
  const [siteInput, setSiteInput] = useState("my-site");
  const [dragActive, setDragActive] = useState(false);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [siteError, setSiteError] = useState<string | null>(null);
  const [siteToDelete, setSiteToDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const deleteDialogRef = useRef<HTMLDialogElement | null>(null);
  const activeUploadsRef = useRef<Map<string, tus.Upload>>(new Map());
  const queueRef = useRef<QueueItem[]>([]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  const sanitizedSite = useMemo(() => sanitizeClientSiteName(siteInput), [siteInput]);

  const refreshSites = useCallback(async () => {
    const response = await fetch("/api/sites", { cache: "no-store" });
    if (response.ok) {
      const data = (await response.json()) as { sites: SiteInfo[] };
      setSites(data.sites);
    }
  }, []);

  const startTusItem = useCallback(
    (item: QueueItem) => {
      setQueue((prev) =>
        prev.map((q) =>
          q.id === item.id ? { ...q, status: "uploading", error: undefined } : q
        )
      );

      const upload = new tus.Upload(item.file, {
        endpoint: "/api/sites/upload",
        chunkSize: TUS_CHUNK_SIZE,
        retryDelays: [0, 1000, 3000, 5000],
        removeFingerprintOnSuccess: true,
        metadata: {
          siteName: item.siteName,
          relativePath: item.relativePath,
          filename: item.file.name,
          filetype: item.file.type || "application/octet-stream",
        },
        onProgress(bytesUploaded) {
          setQueue((prev) =>
            prev.map((q) => (q.id === item.id ? { ...q, bytesUploaded } : q))
          );
        },
        onSuccess() {
          activeUploadsRef.current.delete(item.id);
          setQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? { ...q, status: "completed", bytesUploaded: q.size, error: undefined }
                : q
            )
          );
          void refreshSites();
        },
        onError(err) {
          activeUploadsRef.current.delete(item.id);
          const message = err instanceof Error ? err.message : "Upload failed";
          setQueue((prev) =>
            prev.map((q) =>
              q.id === item.id ? { ...q, status: "error", error: message } : q
            )
          );
        },
      });

      activeUploadsRef.current.set(item.id, upload);
      upload.start();
    },
    [refreshSites]
  );

  useEffect(() => {
    const activeCount = queue.filter((item) => item.status === "uploading").length;
    if (activeCount >= MAX_CONCURRENT_UPLOADS) return;

    const availableSlots = MAX_CONCURRENT_UPLOADS - activeCount;
    const nextItems = queue
      .filter((item) => item.status === "queued" && !activeUploadsRef.current.has(item.id))
      .slice(0, availableSlots);

    for (const nextItem of nextItems) {
      startTusItem(nextItem);
    }
  }, [queue, startTusItem]);

  useEffect(() => {
    const activeMap = activeUploadsRef.current;
    return () => {
      for (const upload of activeMap.values()) {
        void upload.abort();
      }
      activeMap.clear();
    };
  }, []);

  const enqueueFiles = useCallback(
    (extracted: ExtractedUploadFile[]) => {
      setSiteError(null);
      if (!sanitizedSite) {
        setSiteError(
          "Enter a valid target site name using letters, numbers, hyphens, or underscores."
        );
        return;
      }
      if (extracted.length === 0) {
        setSiteError("No files were detected in that selection.");
        return;
      }

      const newItems: QueueItem[] = extracted.map(({ file, relativePath }) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        file,
        siteName: sanitizedSite,
        relativePath,
        size: file.size,
        bytesUploaded: 0,
        status: "queued",
      }));

      setQueue((prev) => [...prev, ...newItems]);
    },
    [sanitizedSite]
  );

  async function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);

    try {
      const files = await extractFilesFromDataTransfer(event.dataTransfer);
      enqueueFiles(files);
    } catch (err) {
      setSiteError(
        err instanceof Error ? err.message : "Failed to read dropped files or folders."
      );
    }
  }

  function handleRetry(id: string) {
    setQueue((prev) =>
      prev.map((q) =>
        q.id === id
          ? { ...q, status: "queued", bytesUploaded: 0, error: undefined }
          : q
      )
    );
  }

  function handleCancel(id: string) {
    const active = activeUploadsRef.current.get(id);
    if (active) {
      void active.abort();
      activeUploadsRef.current.delete(id);
    }
    setQueue((prev) =>
      prev.map((q) => (q.id === id ? { ...q, status: "canceled" } : q))
    );
  }

  function handleCancelAll() {
    for (const [id, upload] of activeUploadsRef.current.entries()) {
      void upload.abort();
      activeUploadsRef.current.delete(id);
    }
    setQueue((prev) =>
      prev.map((q) =>
        q.status === "queued" || q.status === "uploading"
          ? { ...q, status: "canceled" }
          : q
      )
    );
  }

  function handleClearFinished() {
    setQueue((prev) =>
      prev.filter((q) => q.status === "queued" || q.status === "uploading")
    );
  }

  function openDeleteModal(name: string) {
    setSiteToDelete(name);
    setDeleteError(null);
    const dialog = deleteDialogRef.current;
    if (dialog && !dialog.open) {
      dialog.returnValue = "";
      dialog.showModal();
    }
  }

  function closeDeleteModal() {
    const dialog = deleteDialogRef.current;
    if (dialog?.open) {
      dialog.close("cancel");
    }
  }

  async function confirmDeleteSite() {
    if (!siteToDelete) return;
    setDeleting(true);
    setDeleteError(null);

    try {
      const response = await fetch(`/api/sites/${encodeURIComponent(siteToDelete)}`, {
        method: "DELETE",
      });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;

      if (!response.ok) {
        setDeleteError(data?.error || "Failed to delete site.");
        setDeleting(false);
        return;
      }

      setSites((prev) => prev.filter((site) => site.name !== siteToDelete));
      setDeleting(false);
      deleteDialogRef.current?.close("delete");
      setSiteToDelete(null);
    } catch {
      setDeleteError("Network error while deleting site.");
      setDeleting(false);
    }
  }

  const stats = useMemo(() => {
    let totalBytes = 0;
    let uploadedBytes = 0;
    let active = 0;
    let completed = 0;
    let failed = 0;

    for (const item of queue) {
      if (item.status === "canceled") continue;
      totalBytes += item.size;
      uploadedBytes += item.status === "completed" ? item.size : item.bytesUploaded;
      if (item.status === "uploading" || item.status === "queued") active += 1;
      if (item.status === "completed") completed += 1;
      if (item.status === "error") failed += 1;
    }

    const percent =
      totalBytes > 0
        ? Math.min(100, Math.round((uploadedBytes / totalBytes) * 100))
        : completed > 0 && active === 0
          ? 100
          : 0;

    return { totalBytes, uploadedBytes, active, completed, failed, percent };
  }, [queue]);

  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-8 py-8 space-y-10">
      <EditorialNav variant="inline" />

      <header className="border-b border-zinc-200/80 pb-6">
        <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-zinc-900">
          Site Directories
        </h1>
        <p className="text-sm text-zinc-500 mt-1.5">
          Stream files and nested folders directly into{" "}
          <code className="font-mono text-xs text-zinc-700">{sitesDir}</code>.
        </p>
      </header>

      <section className="bg-white border border-zinc-200 rounded-2xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex-1 max-w-sm">
            <label
              htmlFor="site-name"
              className="block text-xs font-medium text-zinc-700 mb-1.5"
            >
              Target Site Folder
            </label>
            <input
              id="site-name"
              type="text"
              value={siteInput}
              onChange={(e) => setSiteInput(e.target.value)}
              placeholder="my-site"
              className="w-full rounded-xl border border-zinc-200 bg-[#FAFAFC] px-3.5 py-2 text-sm font-mono text-zinc-900 placeholder:text-zinc-400 focus:bg-white focus:outline-none focus:border-violet-400 focus:ring-3 focus:ring-violet-100 transition"
            />
            <p className="mt-1.5 text-xs text-zinc-500">
              {sanitizedSite ? (
                <span className="font-mono text-zinc-700">
                  {sitesDir}/{sanitizedSite}/
                </span>
              ) : (
                <span className="text-rose-600">
                  Enter 1–64 alphanumeric, hyphen, or underscore characters
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                enqueueFiles(extractFilesFromFileList(e.target.files));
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
                enqueueFiles(extractFilesFromFileList(e.target.files));
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="rounded-full border border-zinc-200 bg-white hover:border-zinc-300 px-4 py-2 text-xs font-medium text-zinc-700 transition cursor-pointer"
            >
              Select Files
            </button>
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="rounded-full bg-[#18181B] hover:bg-zinc-800 px-4 py-2 text-xs font-medium text-white transition cursor-pointer"
            >
              Select Folder
            </button>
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
          onDrop={handleDrop}
          className={`rounded-2xl border border-dashed px-6 py-11 text-center transition ${
            dragActive
              ? "border-violet-400 bg-violet-50/70"
              : "border-zinc-300 bg-[#FAFAFC] hover:border-zinc-400"
          }`}
        >
          <p className="text-sm font-medium text-zinc-900">
            Drop loose files and nested folders here simultaneously
          </p>
          <p className="text-xs text-zinc-500 mt-1">
            Directory hierarchies are preserved recursively via resumable 5 MB tus chunks.
          </p>
        </div>

        {siteError ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
          >
            {siteError}
          </div>
        ) : null}

        {queue.length > 0 ? (
          <div className="border border-zinc-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 bg-[#FAFAFC] border-b border-zinc-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-medium text-zinc-900">
                    Queue · {stats.percent}%
                  </span>
                  <span className="text-zinc-500">
                    {stats.active} active · {stats.completed} completed
                    {stats.failed > 0 ? ` · ${stats.failed} failed` : ""}
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  {stats.active > 0 ? (
                    <button
                      type="button"
                      onClick={handleCancelAll}
                      className="text-xs text-zinc-600 hover:text-zinc-900 cursor-pointer"
                    >
                      Cancel All
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={handleClearFinished}
                    className="text-xs text-zinc-600 hover:text-zinc-900 cursor-pointer"
                  >
                    Clear Finished
                  </button>
                </div>
              </div>

              <div className="h-1 w-full rounded-full bg-zinc-200 overflow-hidden">
                <div
                  className="h-full bg-violet-500 transition-all duration-200"
                  style={{ width: `${stats.percent}%` }}
                />
              </div>
            </div>

            <div className="max-h-72 overflow-y-auto divide-y divide-zinc-200">
              {queue.map((item) => {
                const itemPercent =
                  item.size > 0
                    ? Math.min(100, Math.round((item.bytesUploaded / item.size) * 100))
                    : item.status === "completed"
                      ? 100
                      : 0;

                return (
                  <div
                    key={item.id}
                    className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-zinc-800 truncate">
                          {item.siteName}/{item.relativePath}
                        </span>
                        <span className="text-zinc-500 shrink-0">
                          {formatBytes(item.size)}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1 rounded-full bg-zinc-100 overflow-hidden">
                          <div
                            className={`h-full transition-all duration-150 ${
                              item.status === "error"
                                ? "bg-rose-400"
                                : item.status === "completed"
                                  ? "bg-emerald-500"
                                  : item.status === "canceled"
                                    ? "bg-zinc-300"
                                    : "bg-violet-500"
                            }`}
                            style={{ width: `${itemPercent}%` }}
                          />
                        </div>
                        <span className="w-16 text-right text-[11px] text-zinc-500">
                          {item.status === "completed"
                            ? "Done"
                            : item.status === "error"
                              ? "Failed"
                              : item.status === "canceled"
                                ? "Canceled"
                                : `${itemPercent}%`}
                        </span>
                      </div>

                      {item.error ? (
                        <p className="text-[11px] text-rose-600 truncate">{item.error}</p>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2 shrink-0 text-[11px]">
                      {(item.status === "error" || item.status === "canceled") ? (
                        <button
                          type="button"
                          onClick={() => handleRetry(item.id)}
                          className="text-zinc-600 hover:text-zinc-900 cursor-pointer"
                        >
                          Retry
                        </button>
                      ) : null}
                      {(item.status === "queued" || item.status === "uploading") ? (
                        <button
                          type="button"
                          onClick={() => handleCancel(item.id)}
                          className="text-zinc-500 hover:text-zinc-900 cursor-pointer"
                        >
                          Cancel
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>

      <section className="bg-white border border-zinc-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-200 flex items-center justify-between">
          <h2 className="font-serif text-lg text-zinc-900">
            Folders ({sites.length})
          </h2>
        </div>

        {sites.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-zinc-500">
            No site directories found in <code className="font-mono text-xs">{sitesDir}</code>.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#FAFAFC] border-b border-zinc-200 text-xs font-medium text-zinc-500">
                <tr>
                  <th className="px-5 py-3">Folder</th>
                  <th className="px-5 py-3">Files</th>
                  <th className="px-5 py-3">Size</th>
                  <th className="px-5 py-3">Last Modified</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200">
                {sites.map((site) => (
                  <tr key={site.name} className="hover:bg-zinc-50/70 transition">
                    <td className="px-5 py-3.5 font-mono text-xs font-medium text-zinc-900">
                      {site.name}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-zinc-600">
                      {site.fileCount.toLocaleString("en-US")}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-zinc-600">
                      {formatBytes(site.totalSize)}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-zinc-500">
                      <time dateTime={site.lastModified}>
                        {formatUtcDateTime(site.lastModified)}
                      </time>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-3 text-xs">
                        <button
                          type="button"
                          onClick={() => setSiteInput(site.name)}
                          className="text-zinc-600 hover:text-zinc-900 transition cursor-pointer"
                        >
                          Target
                        </button>
                        <button
                          type="button"
                          onClick={() => openDeleteModal(site.name)}
                          className="text-rose-600 hover:text-rose-700 transition cursor-pointer"
                          aria-label={`Delete site ${site.name}`}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <dialog
        ref={deleteDialogRef}
        aria-labelledby="delete-site-title"
        onClose={() => {
          const dialog = deleteDialogRef.current;
          if (dialog) dialog.returnValue = "";
          setDeleting(false);
        }}
        className="m-auto w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 text-zinc-900 shadow-sm"
      >
        <h1 id="delete-site-title" className="font-serif text-xl text-zinc-900">
          Delete site directory?
        </h1>
        <p className="mt-2 text-sm text-zinc-600">
          This permanently deletes{" "}
          <code className="font-mono text-xs bg-zinc-100 border border-zinc-200 rounded px-1.5 py-0.5 text-zinc-900">
            {siteToDelete}
          </code>{" "}
          and all nested files inside it from disk.
        </p>

        {deleteError ? (
          <div
            role="alert"
            className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
          >
            {deleteError}
          </div>
        ) : null}

        <div className="mt-6 flex items-center justify-end gap-2.5">
          <button
            type="button"
            autoFocus
            onClick={closeDeleteModal}
            disabled={deleting}
            className="rounded-full border border-zinc-200 bg-white hover:border-zinc-300 px-4 py-2 text-xs font-medium text-zinc-700 transition cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={confirmDeleteSite}
            disabled={deleting}
            className="rounded-full bg-rose-600 hover:bg-rose-700 disabled:opacity-60 px-4 py-2 text-xs font-medium text-white transition cursor-pointer"
          >
            {deleting ? "Deleting..." : "Delete Site"}
          </button>
        </div>
      </dialog>
    </div>
  );
}
