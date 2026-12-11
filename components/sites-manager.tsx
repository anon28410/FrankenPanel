"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as tus from "tus-js-client";
import { EditorialNav } from "@/components/editorial-nav";
import { FileManager } from "@/components/file-manager";
import {
  extractFilesFromDataTransfer,
  extractFilesFromFileList,
  type ExtractedUploadFile,
} from "@/lib/drop-traversal";
import type { ManagedSiteRoot } from "@/lib/file-manager";
import { formatUtcDateTime } from "@/lib/format";

type QueueStatus = "queued" | "uploading" | "completed" | "error" | "canceled";

type QueueItem = {
  id: string;
  file: File;
  rootId: string | null;
  subPath: string;
  siteName: string;
  displayTarget: string;
  relativePath: string;
  size: number;
  bytesUploaded: number;
  status: QueueStatus;
  error?: string;
};

const MAX_CONCURRENT_UPLOADS = 3;
const TUS_CHUNK_SIZE = 5 * 1024 * 1024;
const NEW_FOLDER_OPTION = "__new__";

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
  initialRoots,
  sitesDir,
}: {
  initialRoots: ManagedSiteRoot[];
  sitesDir: string;
}) {
  const [roots, setRoots] = useState<ManagedSiteRoot[]>(initialRoots);
  const [inferredDir, setInferredDir] = useState<string>(sitesDir);
  const [selectedRootId, setSelectedRootId] = useState<string>(() =>
    initialRoots[0]?.id ?? NEW_FOLDER_OPTION
  );
  const [newFolderInput, setNewFolderInput] = useState("my-site");
  const [fmPath, setFmPath] = useState("");
  const [fmRefreshToken, setFmRefreshToken] = useState(0);

  const [dragActive, setDragActive] = useState(false);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [siteError, setSiteError] = useState<string | null>(null);
  const [rootToDelete, setRootToDelete] = useState<ManagedSiteRoot | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const deleteDialogRef = useRef<HTMLDialogElement | null>(null);
  const activeUploadsRef = useRef<Map<string, tus.Upload>>(new Map());
  const fileManagerAnchorRef = useRef<HTMLDivElement | null>(null);

  const sanitizedNewFolder = useMemo(
    () => sanitizeClientSiteName(newFolderInput),
    [newFolderInput]
  );

  const activeRoot = useMemo(
    () => roots.find((r) => r.id === selectedRootId) ?? null,
    [roots, selectedRootId]
  );

  const refreshRoots = useCallback(async (selectFolderName?: string) => {
    const response = await fetch("/api/sites", { cache: "no-store" });
    if (response.ok) {
      const data = (await response.json()) as {
        roots?: ManagedSiteRoot[];
        sitesDir?: string;
      };
      const nextRoots = data.roots ?? [];
      setRoots(nextRoots);
      if (data.sitesDir) {
        setInferredDir(data.sitesDir);
      }
      if (selectFolderName) {
        const created = nextRoots.find(
          (r) => r.name === selectFolderName || r.rootPath.endsWith(`/${selectFolderName}`)
        );
        if (created) {
          setSelectedRootId(created.id);
          setFmPath("");
        }
      }
    }
  }, []);

  const startTusItem = useCallback(
    (item: QueueItem) => {
      setQueue((prev) =>
        prev.map((q) =>
          q.id === item.id ? { ...q, status: "uploading", error: undefined } : q
        )
      );

      const metadata: Record<string, string> = {
        relativePath: item.relativePath,
        filename: item.file.name,
        filetype: item.file.type || "application/octet-stream",
      };
      if (item.rootId) {
        metadata.rootId = item.rootId;
        if (item.subPath) {
          metadata.subPath = item.subPath;
        }
      } else {
        metadata.siteName = item.siteName;
        if (item.subPath) {
          metadata.subPath = item.subPath;
        }
      }

      const upload = new tus.Upload(item.file, {
        endpoint: "/api/sites/upload",
        chunkSize: TUS_CHUNK_SIZE,
        retryDelays: [0, 1000, 3000, 5000],
        removeFingerprintOnSuccess: true,
        metadata,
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
          setFmRefreshToken((n) => n + 1);
          void refreshRoots(item.rootId ? undefined : item.siteName);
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
    [refreshRoots]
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
      if (extracted.length === 0) {
        setSiteError("No files were detected in that selection.");
        return;
      }

      if (activeRoot) {
        const subPrefix = fmPath ? `${fmPath}/` : "";
        const newItems: QueueItem[] = extracted.map(({ file, relativePath }) => ({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          file,
          rootId: activeRoot.id,
          subPath: fmPath,
          siteName: "",
          displayTarget: `${activeRoot.name}/${subPrefix}${relativePath}`,
          relativePath,
          size: file.size,
          bytesUploaded: 0,
          status: "queued",
        }));
        setQueue((prev) => [...prev, ...newItems]);
        return;
      }

      if (!sanitizedNewFolder) {
        setSiteError(
          "Select an existing site root or enter a valid new folder name using letters, numbers, hyphens, or underscores."
        );
        return;
      }

      const newItems: QueueItem[] = extracted.map(({ file, relativePath }) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        file,
        rootId: null,
        subPath: "",
        siteName: sanitizedNewFolder,
        displayTarget: `${sanitizedNewFolder}/${relativePath}`,
        relativePath,
        size: file.size,
        bytesUploaded: 0,
        status: "queued",
      }));

      setQueue((prev) => [...prev, ...newItems]);
    },
    [activeRoot, fmPath, sanitizedNewFolder]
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

  function openDeleteModal(root: ManagedSiteRoot) {
    setRootToDelete(root);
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
    if (!rootToDelete) return;
    setDeleting(true);
    setDeleteError(null);

    try {
      const params = new URLSearchParams({ rootId: rootToDelete.id });
      const response = await fetch(
        `/api/sites/${encodeURIComponent(rootToDelete.name)}?${params.toString()}`,
        { method: "DELETE" }
      );
      const data = (await response.json().catch(() => null)) as { error?: string } | null;

      if (!response.ok) {
        setDeleteError(data?.error || "Failed to delete site.");
        setDeleting(false);
        return;
      }

      const deletedId = rootToDelete.id;
      setRoots((prev) => prev.filter((r) => r.id !== deletedId));
      if (selectedRootId === deletedId) {
        const remaining = roots.filter((r) => r.id !== deletedId);
        setSelectedRootId(remaining[0]?.id ?? NEW_FOLDER_OPTION);
        setFmPath("");
      }
      setDeleting(false);
      deleteDialogRef.current?.close("delete");
      setRootToDelete(null);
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
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-8 py-8 space-y-8">
      <EditorialNav variant="inline" />

      <header className="border-b border-zinc-200/80 pb-6">
        <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-zinc-900">
          Site Files &amp; Directories
        </h1>
        <p className="text-sm text-zinc-500 mt-1.5">
          Site roots are inferred from your Caddyfile (base{" "}
          <code className="font-mono text-xs text-zinc-700">{inferredDir}</code>). Upload or
          manage files directly on disk.
        </p>
      </header>

      {/* Drag & Drop Upload Section */}
      <section className="bg-white border border-zinc-200 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex-1 max-w-md space-y-3">
            <div>
              <label
                htmlFor="target-site-root"
                className="block text-xs font-medium text-zinc-700 mb-1.5"
              >
                Site Root
              </label>
              <select
                id="target-site-root"
                value={selectedRootId}
                onChange={(e) => {
                  setSelectedRootId(e.target.value);
                  setFmPath("");
                }}
                className="fm-touch-target w-full rounded-xl border border-zinc-200 bg-[#FAFAFC] px-3 py-2 text-sm font-mono text-zinc-900 focus:bg-white focus:outline-none focus:border-violet-400 focus:ring-3 focus:ring-violet-100 transition"
              >
                {roots.map((root) => (
                  <option key={root.id} value={root.id}>
                    {root.name} ({root.rootPath})
                  </option>
                ))}
                <option value={NEW_FOLDER_OPTION}>
                  + New folder inside {inferredDir}
                </option>
              </select>
            </div>

            {selectedRootId === NEW_FOLDER_OPTION ? (
              <div>
                <label
                  htmlFor="site-name"
                  className="block text-xs font-medium text-zinc-700 mb-1.5"
                >
                  New Folder Name
                </label>
                <input
                  id="site-name"
                  type="text"
                  value={newFolderInput}
                  onChange={(e) => setNewFolderInput(e.target.value)}
                  placeholder="my-site"
                  className="fm-touch-target w-full rounded-xl border border-zinc-200 bg-[#FAFAFC] px-3.5 py-2 text-sm font-mono text-zinc-900 placeholder:text-zinc-400 focus:bg-white focus:outline-none focus:border-violet-400 focus:ring-3 focus:ring-violet-100 transition"
                />
                <p className="mt-1.5 text-xs text-zinc-500">
                  {sanitizedNewFolder ? (
                    <span className="font-mono text-zinc-700">
                      {inferredDir}/{sanitizedNewFolder}/
                    </span>
                  ) : (
                    <span className="text-rose-600">
                      Enter 1–64 alphanumeric, hyphen, or underscore characters
                    </span>
                  )}
                </p>
              </div>
            ) : activeRoot ? (
              <p className="text-xs text-zinc-500 font-mono break-all">
                Uploading to {activeRoot.rootPath}
                {fmPath ? `/${fmPath}` : ""}/
              </p>
            ) : null}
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
              className="fm-touch-target rounded-full border border-zinc-200 bg-white hover:border-zinc-300 px-4 py-2 text-xs font-medium text-zinc-700 transition cursor-pointer"
            >
              Select Files
            </button>
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="fm-touch-target rounded-full bg-[#18181B] hover:bg-zinc-800 px-4 py-2 text-xs font-medium text-white transition cursor-pointer"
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
          className={`rounded-2xl border border-dashed px-6 py-10 text-center transition ${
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
                          {item.displayTarget}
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
                      {item.status === "error" || item.status === "canceled" ? (
                        <button
                          type="button"
                          onClick={() => handleRetry(item.id)}
                          className="text-zinc-600 hover:text-zinc-900 cursor-pointer"
                        >
                          Retry
                        </button>
                      ) : null}
                      {item.status === "queued" || item.status === "uploading" ? (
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

      {/* File Manager directly beneath drag & drop */}
      <div ref={fileManagerAnchorRef}>
        <FileManager
          root={activeRoot}
          currentPath={fmPath}
          onPathChange={setFmPath}
          refreshToken={fmRefreshToken}
          onMutated={() => void refreshRoots()}
        />
      </div>

      {/* Site Roots Directory Overview */}
      <section className="fm-container bg-white border border-zinc-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-200 flex items-center justify-between">
          <h2 className="font-serif text-lg text-zinc-900">
            Inferred Site Roots ({roots.length})
          </h2>
        </div>

        {roots.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-zinc-500">
            No site roots found in Caddyfile or{" "}
            <code className="font-mono text-xs">{inferredDir}</code>.
          </div>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-label="Configured and inferred site roots"
            className="overflow-x-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            <table className="fm-table w-full text-left text-sm">
              <thead className="bg-[#FAFAFC] border-b border-zinc-200 text-xs font-medium text-zinc-500">
                <tr>
                  <th className="px-5 py-3">Site</th>
                  <th className="px-5 py-3">Path</th>
                  <th className="px-5 py-3">Files</th>
                  <th className="px-5 py-3">Modified</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200">
                {roots.map((root) => {
                  const isSelected = selectedRootId === root.id;
                  return (
                    <tr
                      key={root.id}
                      className={`hover:bg-zinc-50/70 transition ${
                        isSelected ? "bg-violet-50/40" : ""
                      }`}
                    >
                      <td className="px-5 py-3.5 font-mono text-xs font-medium text-zinc-900">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRootId(root.id);
                            setFmPath("");
                            fileManagerAnchorRef.current?.scrollIntoView({
                              behavior: "smooth",
                              block: "start",
                            });
                          }}
                          className="text-left hover:text-violet-700 transition cursor-pointer"
                        >
                          {root.name}
                        </button>
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs text-zinc-500 fm-filename">
                        {root.rootPath}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-zinc-600 whitespace-nowrap">
                        {root.exists
                          ? `${root.fileCount.toLocaleString("en-US")} · ${formatBytes(root.totalSize)}`
                          : "Missing"}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-zinc-500 whitespace-nowrap">
                        {root.lastModified ? (
                          <time dateTime={root.lastModified}>
                            {formatUtcDateTime(root.lastModified)}
                          </time>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-3 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedRootId(root.id);
                              setFmPath("");
                              fileManagerAnchorRef.current?.scrollIntoView({
                                behavior: "smooth",
                                block: "start",
                              });
                            }}
                            className="fm-touch-target text-zinc-700 hover:text-zinc-900 font-medium transition cursor-pointer"
                          >
                            {isSelected ? "Active" : "Manage"}
                          </button>
                          {root.source === "sites-dir" ? (
                            <button
                              type="button"
                              onClick={() => openDeleteModal(root)}
                              className="fm-touch-target text-rose-600 hover:text-rose-700 transition cursor-pointer"
                              aria-label={`Delete site ${root.name}`}
                            >
                              Delete
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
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
            {rootToDelete?.rootPath}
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
