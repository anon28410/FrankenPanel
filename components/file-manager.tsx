"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArchiveRestore,
  ArrowUp,
  Code2,
  Download,
  File,
  FileArchive,
  FileCode2,
  Folder,
  FolderInput,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { FileCodeEditor } from "@/components/file-code-editor";
import { isEditableTextFileName } from "@/lib/code-highlight";
import type { FileEntry, ManagedSiteRoot } from "@/lib/file-manager";
import { formatUtcDateTime } from "@/lib/format";

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

function defaultExtractSubfolder(archiveName: string): string {
  const lower = archiveName.toLowerCase();
  if (lower.endsWith(".tar.gz")) return archiveName.slice(0, -7) || "extracted";
  if (lower.endsWith(".tgz")) return archiveName.slice(0, -4) || "extracted";
  if (lower.endsWith(".tar")) return archiveName.slice(0, -4) || "extracted";
  if (lower.endsWith(".zip")) return archiveName.slice(0, -4) || "extracted";
  return `${archiveName}-extracted`;
}

export function FileManager({
  root,
  currentPath,
  onPathChange,
  refreshToken = 0,
  onMutated,
}: {
  root: ManagedSiteRoot | null;
  currentPath: string;
  onPathChange: (nextPath: string) => void;
  refreshToken?: number;
  onMutated?: () => void;
}) {
  const headingId = useId();
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [directories, setDirectories] = useState<string[]>([""]);
  const [missingOnDisk, setMissingOnDisk] = useState(false);
  const [manualReload, setManualReload] = useState(0);
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Active modal states
  const [actionSheetEntry, setActionSheetEntry] = useState<FileEntry | null>(null);
  const [mkdirName, setMkdirName] = useState("");
  const [renameTarget, setRenameTarget] = useState<FileEntry | null>(null);
  const [renameInput, setRenameInput] = useState("");
  const [moveTarget, setMoveTarget] = useState<FileEntry | null>(null);
  const [moveDestDir, setMoveDestDir] = useState("");
  const [extractTarget, setExtractTarget] = useState<FileEntry | null>(null);
  const [extractMode, setExtractMode] = useState<"current" | "subfolder" | "custom">("current");
  const [extractCustomDest, setExtractCustomDest] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<FileEntry | null>(null);
  const [editorEntry, setEditorEntry] = useState<FileEntry | null>(null);

  const [busyAction, setBusyAction] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const actionSheetRef = useRef<HTMLDialogElement | null>(null);
  const mkdirDialogRef = useRef<HTMLDialogElement | null>(null);
  const renameDialogRef = useRef<HTMLDialogElement | null>(null);
  const moveDialogRef = useRef<HTMLDialogElement | null>(null);
  const extractDialogRef = useRef<HTMLDialogElement | null>(null);
  const deleteDialogRef = useRef<HTMLDialogElement | null>(null);

  const requestKey = root
    ? `${root.id}:${currentPath}:${refreshToken}:${manualReload}`
    : null;
  const loading = Boolean(requestKey && settledKey !== requestKey);

  const fetchListing = () => {
    setManualReload((n) => n + 1);
  };

  useEffect(() => {
    if (!root || !requestKey) return;
    let cancelled = false;
    const params = new URLSearchParams({
      rootId: root.id,
      path: currentPath,
      includeDirs: "1",
    });

    void fetch(`/api/files?${params.toString()}`, {
      cache: "no-store",
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => null)) as {
          entries?: FileEntry[];
          directories?: string[];
          missingOnDisk?: boolean;
          error?: string;
        } | null;
        if (cancelled) return;
        if (!res.ok) {
          setError(data?.error || `Failed to load files (HTTP ${res.status}).`);
        } else {
          setError(null);
          setEntries(data?.entries ?? []);
          setDirectories(data?.directories ?? [""]);
          setMissingOnDisk(Boolean(data?.missingOnDisk));
        }
        setSettledKey(requestKey);
      })
      .catch(() => {
        if (cancelled) return;
        setError("Network error while reading directory contents.");
        setSettledKey(requestKey);
      });

    return () => {
      cancelled = true;
    };
  }, [root, currentPath, requestKey]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((entry) => entry.name.toLowerCase().includes(q));
  }, [entries, searchQuery]);

  const breadcrumbs = useMemo(() => {
    if (!currentPath) return [];
    const parts = currentPath.split("/").filter(Boolean);
    return parts.map((segment, index) => ({
      label: segment,
      path: parts.slice(0, index + 1).join("/"),
    }));
  }, [currentPath]);

  const parentPath = useMemo(() => {
    if (!currentPath) return null;
    const parts = currentPath.split("/").filter(Boolean);
    parts.pop();
    return parts.join("/");
  }, [currentPath]);

  function openModal(dialog: HTMLDialogElement | null) {
    setModalError(null);
    if (dialog && !dialog.open) {
      dialog.returnValue = "";
      dialog.showModal();
    }
  }

  function closeModal(dialog: HTMLDialogElement | null) {
    if (dialog?.open) {
      dialog.close("cancel");
    }
  }

  async function runFileAction(
    payload: Record<string, unknown>,
    successMessage: string,
    dialogToClose?: HTMLDialogElement | null
  ) {
    if (!root) return;
    setBusyAction(true);
    setModalError(null);
    setStatusNotice(null);

    try {
      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rootId: root.id, ...payload }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        extractedCount?: number;
      } | null;

      if (!res.ok || !data?.ok) {
        const msg = data?.error || `Operation failed (HTTP ${res.status}).`;
        if (dialogToClose) {
          setModalError(msg);
        } else {
          setError(msg);
        }
        setBusyAction(false);
        return;
      }

      setBusyAction(false);
      if (dialogToClose) {
        closeModal(dialogToClose);
      }
      setStatusNotice(
        typeof data.extractedCount === "number"
          ? `${successMessage} (${data.extractedCount} items)`
          : successMessage
      );
      fetchListing();
      onMutated?.();
    } catch {
      const msg = "Network error while performing file operation.";
      if (dialogToClose) {
        setModalError(msg);
      } else {
        setError(msg);
      }
      setBusyAction(false);
    }
  }

  function triggerRename(entry: FileEntry) {
    setRenameTarget(entry);
    setRenameInput(entry.name);
    openModal(renameDialogRef.current);
  }

  function triggerMove(entry: FileEntry) {
    setMoveTarget(entry);
    setMoveDestDir("");
    openModal(moveDialogRef.current);
  }

  function triggerExtract(entry: FileEntry) {
    setExtractTarget(entry);
    setExtractMode("current");
    const sub = defaultExtractSubfolder(entry.name);
    setExtractCustomDest(currentPath ? `${currentPath}/${sub}` : sub);
    openModal(extractDialogRef.current);
  }

  function triggerDelete(entry: FileEntry) {
    setDeleteTarget(entry);
    openModal(deleteDialogRef.current);
  }

  function downloadUrlFor(entry: FileEntry): string {
    if (!root) return "#";
    const params = new URLSearchParams({
      rootId: root.id,
      path: entry.path,
    });
    return `/api/files/download?${params.toString()}`;
  }

  const moveCandidates = useMemo(() => {
    if (!moveTarget) return directories;
    return directories.filter((dir) => {
      if (moveTarget.kind === "directory") {
        if (dir === moveTarget.path || dir.startsWith(`${moveTarget.path}/`)) {
          return false;
        }
      }
      const currentParent = moveTarget.path.includes("/")
        ? moveTarget.path.slice(0, moveTarget.path.lastIndexOf("/"))
        : "";
      return dir !== currentParent;
    });
  }, [directories, moveTarget]);

  if (!root) {
    return (
      <section className="bg-white border border-zinc-200 rounded-2xl p-6 text-center text-sm text-zinc-500">
        Select a site root above or upload files to browse and manage its directory contents.
      </section>
    );
  }

  return (
    <section className="fm-container bg-white border border-zinc-200 rounded-2xl overflow-hidden">
      {/* Header & Controls */}
      <div className="px-4 sm:px-5 py-4 border-b border-zinc-200 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 id={headingId} className="font-serif text-lg text-zinc-900">
              File Manager · <span className="font-mono text-sm">{root.name}</span>
            </h2>
            <p className="font-mono text-[11px] text-zinc-500 break-all mt-0.5">
              {root.rootPath}
              {currentPath ? `/${currentPath}` : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setMkdirName("");
                openModal(mkdirDialogRef.current);
              }}
              disabled={missingOnDisk}
              className="fm-touch-target inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white hover:border-zinc-300 disabled:opacity-40 px-3.5 py-1.5 text-xs font-medium text-zinc-700 transition cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>New Folder</span>
            </button>
            <button
              type="button"
              onClick={() => void fetchListing()}
              disabled={loading}
              aria-label="Refresh directory listing"
              className="fm-touch-target inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white hover:border-zinc-300 disabled:opacity-40 px-3.5 py-1.5 text-xs font-medium text-zinc-700 transition cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Breadcrumbs & Search */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <nav
            aria-label="Folder breadcrumbs"
            className="flex flex-wrap items-center gap-1 text-xs min-w-0"
          >
            {parentPath !== null ? (
              <button
                type="button"
                onClick={() => onPathChange(parentPath)}
                aria-label="Go up one folder"
                className="fm-touch-target inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-[#FAFAFC] hover:bg-zinc-100 px-2.5 py-1 text-zinc-700 transition cursor-pointer mr-1"
              >
                <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Up</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => onPathChange("")}
              className={`rounded-md px-2 py-1 font-mono transition cursor-pointer ${
                currentPath === ""
                  ? "bg-violet-50 text-violet-900 font-medium"
                  : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100"
              }`}
            >
              /
            </button>

            {breadcrumbs.map((crumb, idx) => (
              <span key={crumb.path} className="inline-flex items-center gap-1">
                <span className="text-zinc-300" aria-hidden="true">
                  /
                </span>
                <button
                  type="button"
                  onClick={() => onPathChange(crumb.path)}
                  className={`rounded-md px-2 py-1 font-mono transition cursor-pointer ${
                    idx === breadcrumbs.length - 1
                      ? "bg-violet-50 text-violet-900 font-medium"
                      : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100"
                  }`}
                >
                  {crumb.label}
                </button>
              </span>
            ))}
          </nav>

          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter files..."
            aria-label="Filter files in current folder"
            className="fm-touch-target w-full sm:w-52 rounded-xl border border-zinc-200 bg-[#FAFAFC] px-3 py-1.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:bg-white focus:outline-none focus:border-violet-400 focus:ring-3 focus:ring-violet-100 transition"
          />
        </div>

        {statusNotice ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800 flex items-center justify-between gap-2">
            <span>{statusNotice}</span>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="text-emerald-700 hover:text-emerald-950 font-medium cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700"
          >
            {error}
          </div>
        ) : null}
      </div>

      {/* Directory Contents */}
      {missingOnDisk ? (
        <div className="px-5 py-10 text-center space-y-3">
          <p className="text-sm text-zinc-700">
            Directory <code className="font-mono text-xs">{root.rootPath}</code> does not exist
            on disk yet.
          </p>
          <p className="text-xs text-zinc-500">
            Upload files above or create the empty root folder now.
          </p>
          <button
            type="button"
            disabled={busyAction}
            onClick={() =>
              void runFileAction(
                { action: "ensure-root" },
                `Created directory ${root.rootPath}`
              )
            }
            className="fm-touch-target rounded-full bg-[#18181B] hover:bg-zinc-800 disabled:opacity-50 px-4 py-2 text-xs font-medium text-white transition cursor-pointer"
          >
            {busyAction ? "Creating..." : "Create Directory"}
          </button>
        </div>
      ) : loading && entries.length === 0 ? (
        <div className="p-5 space-y-2.5">
          <div className="h-9 rounded-xl skeleton-shimmer" />
          <div className="h-9 rounded-xl skeleton-shimmer" />
          <div className="h-9 rounded-xl skeleton-shimmer" />
        </div>
      ) : filteredEntries.length === 0 ? (
        <div className="px-5 py-10 text-center text-sm text-zinc-500">
          {entries.length === 0
            ? "This folder is empty. Drop files or folders above to upload here."
            : `No entries match "${searchQuery}".`}
        </div>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-labelledby={headingId}
          className="overflow-x-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          <table className="fm-table w-full text-left text-sm border-collapse">
            <thead className="bg-[#FAFAFC] border-b border-zinc-200 text-xs font-medium text-zinc-500">
              <tr>
                <th className="px-5 py-2.5">Name</th>
                <th className="px-4 py-2.5 w-24">Size</th>
                <th className="px-4 py-2.5 w-44">Modified</th>
                <th className="px-5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              {filteredEntries.map((entry) => (
                <tr key={entry.path} className="hover:bg-zinc-50/80 transition">
                  <td className="px-5 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {entry.kind === "directory" ? (
                          <Folder
                            className="w-4 h-4 shrink-0 text-violet-500"
                            aria-hidden="true"
                          />
                        ) : entry.isArchive ? (
                          <FileArchive
                            className="w-4 h-4 shrink-0 text-amber-600"
                            aria-hidden="true"
                          />
                        ) : isEditableTextFileName(entry.name) ? (
                          <FileCode2
                            className="w-4 h-4 shrink-0 text-violet-500/80"
                            aria-hidden="true"
                          />
                        ) : (
                          <File
                            className="w-4 h-4 shrink-0 text-zinc-400"
                            aria-hidden="true"
                          />
                        )}

                        {entry.kind === "directory" ? (
                          <button
                            type="button"
                            onClick={() => onPathChange(entry.path)}
                            className="fm-filename font-mono text-xs font-medium text-zinc-900 hover:text-violet-700 text-left transition cursor-pointer"
                          >
                            {entry.name}/
                          </button>
                        ) : isEditableTextFileName(entry.name) ? (
                          <button
                            type="button"
                            onClick={() => setEditorEntry(entry)}
                            className="fm-filename font-mono text-xs text-zinc-900 hover:text-violet-700 text-left transition cursor-pointer"
                          >
                            {entry.name}
                          </button>
                        ) : (
                          <span className="fm-filename font-mono text-xs text-zinc-800">
                            {entry.name}
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setActionSheetEntry(entry);
                          openModal(actionSheetRef.current);
                        }}
                        aria-label={`Actions for ${entry.name}`}
                        className="fm-mobile-only fm-touch-target shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 px-2.5 cursor-pointer"
                      >
                        <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </td>

                  <td className="px-4 py-3 text-xs text-zinc-500 whitespace-nowrap">
                    {entry.kind === "directory" ? "Folder" : formatBytes(entry.size)}
                  </td>

                  <td className="px-4 py-3 text-xs text-zinc-500 whitespace-nowrap">
                    <time dateTime={entry.lastModified}>
                      {formatUtcDateTime(entry.lastModified)}
                    </time>
                  </td>

                  <td className="px-5 py-3 text-right">
                    <div className="fm-desktop-only items-center justify-end gap-2.5 text-xs">
                      {entry.isArchive ? (
                        <button
                          type="button"
                          onClick={() => triggerExtract(entry)}
                          className="text-violet-700 hover:text-violet-900 font-medium transition cursor-pointer"
                        >
                          Extract
                        </button>
                      ) : null}
                      {entry.kind === "file" && isEditableTextFileName(entry.name) ? (
                        <button
                          type="button"
                          onClick={() => setEditorEntry(entry)}
                          className="text-violet-700 hover:text-violet-900 font-medium transition cursor-pointer"
                        >
                          Edit
                        </button>
                      ) : null}
                      {entry.kind === "file" ? (
                        <a
                          href={downloadUrlFor(entry)}
                          className="text-zinc-600 hover:text-zinc-900 transition"
                        >
                          Download
                        </a>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => triggerRename(entry)}
                        className="text-zinc-600 hover:text-zinc-900 transition cursor-pointer"
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerMove(entry)}
                        className="text-zinc-600 hover:text-zinc-900 transition cursor-pointer"
                      >
                        Move
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerDelete(entry)}
                        className="text-rose-600 hover:text-rose-700 transition cursor-pointer"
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

      {/* Mobile Action Sheet Modal */}
      <dialog
        ref={actionSheetRef}
        aria-labelledby="fm-actions-title"
        onClose={() => {
          if (actionSheetRef.current) actionSheetRef.current.returnValue = "";
        }}
        className="m-auto w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 text-zinc-900 shadow-lg"
      >
        <h1 id="fm-actions-title" className="font-serif text-lg text-zinc-900 fm-filename">
          {actionSheetEntry?.name}
        </h1>
        <p className="text-xs text-zinc-500 mt-0.5 font-mono fm-filename">
          {actionSheetEntry?.path}
        </p>

        <div className="mt-4 flex flex-col gap-2">
          {actionSheetEntry?.kind === "directory" ? (
            <button
              type="button"
              onClick={() => {
                const target = actionSheetEntry;
                closeModal(actionSheetRef.current);
                if (target) onPathChange(target.path);
              }}
              className="w-full min-h-[44px] flex items-center gap-3 rounded-xl border border-zinc-200 px-3.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50 cursor-pointer"
            >
              <Folder className="w-4 h-4 text-violet-500" aria-hidden="true" />
              <span>Open folder</span>
            </button>
          ) : actionSheetEntry ? (
            <>
              {isEditableTextFileName(actionSheetEntry.name) ? (
                <button
                  type="button"
                  onClick={() => {
                    const target = actionSheetEntry;
                    closeModal(actionSheetRef.current);
                    if (target) setEditorEntry(target);
                  }}
                  className="w-full min-h-[44px] flex items-center gap-3 rounded-xl border border-violet-200 bg-violet-50/60 px-3.5 text-sm font-medium text-violet-900 hover:bg-violet-50 cursor-pointer"
                >
                  <Code2 className="w-4 h-4 text-violet-600" aria-hidden="true" />
                  <span>Edit code</span>
                </button>
              ) : null}
              <a
                href={downloadUrlFor(actionSheetEntry)}
                onClick={() => closeModal(actionSheetRef.current)}
                className="w-full min-h-[44px] flex items-center gap-3 rounded-xl border border-zinc-200 px-3.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50"
              >
                <Download className="w-4 h-4 text-zinc-500" aria-hidden="true" />
                <span>Download</span>
              </a>
            </>
          ) : null}

          {actionSheetEntry?.isArchive ? (
            <button
              type="button"
              onClick={() => {
                const target = actionSheetEntry;
                closeModal(actionSheetRef.current);
                if (target) triggerExtract(target);
              }}
              className="w-full min-h-[44px] flex items-center gap-3 rounded-xl border border-violet-200 bg-violet-50/60 px-3.5 text-sm font-medium text-violet-900 hover:bg-violet-50 cursor-pointer"
            >
              <ArchiveRestore className="w-4 h-4 text-violet-600" aria-hidden="true" />
              <span>Extract archive</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => {
              const target = actionSheetEntry;
              closeModal(actionSheetRef.current);
              if (target) triggerRename(target);
            }}
            className="w-full min-h-[44px] flex items-center gap-3 rounded-xl border border-zinc-200 px-3.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50 cursor-pointer"
          >
            <Pencil className="w-4 h-4 text-zinc-500" aria-hidden="true" />
            <span>Rename</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const target = actionSheetEntry;
              closeModal(actionSheetRef.current);
              if (target) triggerMove(target);
            }}
            className="w-full min-h-[44px] flex items-center gap-3 rounded-xl border border-zinc-200 px-3.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50 cursor-pointer"
          >
            <FolderInput className="w-4 h-4 text-zinc-500" aria-hidden="true" />
            <span>Move</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const target = actionSheetEntry;
              closeModal(actionSheetRef.current);
              if (target) triggerDelete(target);
            }}
            className="w-full min-h-[44px] flex items-center gap-3 rounded-xl border border-rose-200 bg-rose-50/50 px-3.5 text-sm font-medium text-rose-700 hover:bg-rose-50 cursor-pointer"
          >
            <Trash2 className="w-4 h-4 text-rose-600" aria-hidden="true" />
            <span>Delete</span>
          </button>

          <button
            type="button"
            autoFocus
            onClick={() => closeModal(actionSheetRef.current)}
            className="mt-1 w-full min-h-[44px] rounded-full border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </dialog>

      {/* New Folder Dialog */}
      <dialog
        ref={mkdirDialogRef}
        aria-labelledby="fm-mkdir-title"
        onClose={() => {
          if (mkdirDialogRef.current) mkdirDialogRef.current.returnValue = "";
          setBusyAction(false);
        }}
        className="m-auto w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 text-zinc-900 shadow-sm"
      >
        <h1 id="fm-mkdir-title" className="font-serif text-xl text-zinc-900">
          New Folder
        </h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runFileAction(
              { action: "mkdir", path: currentPath, name: mkdirName },
              `Created folder "${mkdirName.trim()}"`,
              mkdirDialogRef.current
            );
          }}
          className="mt-4 space-y-4"
        >
          <div>
            <label
              htmlFor="fm-mkdir-input"
              className="block text-xs font-medium text-zinc-700 mb-1.5"
            >
              Folder name
            </label>
            <input
              id="fm-mkdir-input"
              type="text"
              required
              autoFocus
              value={mkdirName}
              onChange={(e) => setMkdirName(e.target.value)}
              placeholder="assets"
              className="w-full min-h-[44px] rounded-xl border border-zinc-200 bg-[#FAFAFC] px-3.5 py-2 text-sm font-mono text-zinc-900 focus:bg-white focus:outline-none focus:border-violet-400 focus:ring-3 focus:ring-violet-100"
            />
          </div>

          {modalError ? (
            <p role="alert" className="text-xs text-rose-600">
              {modalError}
            </p>
          ) : null}

          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => closeModal(mkdirDialogRef.current)}
              disabled={busyAction}
              className="min-h-[40px] rounded-full border border-zinc-200 bg-white px-4 text-xs font-medium text-zinc-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyAction || !mkdirName.trim()}
              className="min-h-[40px] rounded-full bg-[#18181B] hover:bg-zinc-800 disabled:opacity-50 px-4 text-xs font-medium text-white cursor-pointer"
            >
              {busyAction ? "Creating..." : "Create"}
            </button>
          </div>
        </form>
      </dialog>

      {/* Rename Dialog */}
      <dialog
        ref={renameDialogRef}
        aria-labelledby="fm-rename-title"
        onClose={() => {
          if (renameDialogRef.current) renameDialogRef.current.returnValue = "";
          setBusyAction(false);
        }}
        className="m-auto w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 text-zinc-900 shadow-sm"
      >
        <h1 id="fm-rename-title" className="font-serif text-xl text-zinc-900">
          Rename {renameTarget?.kind === "directory" ? "Folder" : "File"}
        </h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!renameTarget) return;
            void runFileAction(
              { action: "rename", path: renameTarget.path, newName: renameInput },
              `Renamed to "${renameInput.trim()}"`,
              renameDialogRef.current
            );
          }}
          className="mt-4 space-y-4"
        >
          <div>
            <label
              htmlFor="fm-rename-input"
              className="block text-xs font-medium text-zinc-700 mb-1.5"
            >
              New name
            </label>
            <input
              id="fm-rename-input"
              type="text"
              required
              autoFocus
              value={renameInput}
              onChange={(e) => setRenameInput(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-zinc-200 bg-[#FAFAFC] px-3.5 py-2 text-sm font-mono text-zinc-900 focus:bg-white focus:outline-none focus:border-violet-400 focus:ring-3 focus:ring-violet-100"
            />
          </div>

          {modalError ? (
            <p role="alert" className="text-xs text-rose-600">
              {modalError}
            </p>
          ) : null}

          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => closeModal(renameDialogRef.current)}
              disabled={busyAction}
              className="min-h-[40px] rounded-full border border-zinc-200 bg-white px-4 text-xs font-medium text-zinc-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyAction || !renameInput.trim()}
              className="min-h-[40px] rounded-full bg-[#18181B] hover:bg-zinc-800 disabled:opacity-50 px-4 text-xs font-medium text-white cursor-pointer"
            >
              {busyAction ? "Saving..." : "Rename"}
            </button>
          </div>
        </form>
      </dialog>

      {/* Move Dialog */}
      <dialog
        ref={moveDialogRef}
        aria-labelledby="fm-move-title"
        onClose={() => {
          if (moveDialogRef.current) moveDialogRef.current.returnValue = "";
          setBusyAction(false);
        }}
        className="m-auto w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 text-zinc-900 shadow-sm"
      >
        <h1 id="fm-move-title" className="font-serif text-xl text-zinc-900">
          Move Item
        </h1>
        <p className="mt-1 text-xs text-zinc-500 font-mono fm-filename">
          {moveTarget?.path}
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!moveTarget) return;
            void runFileAction(
              { action: "move", path: moveTarget.path, destDir: moveDestDir },
              `Moved "${moveTarget.name}"`,
              moveDialogRef.current
            );
          }}
          className="mt-4 space-y-4"
        >
          <div>
            <label
              htmlFor="fm-move-select"
              className="block text-xs font-medium text-zinc-700 mb-1.5"
            >
              Destination folder
            </label>
            <select
              id="fm-move-select"
              autoFocus
              value={moveDestDir}
              onChange={(e) => setMoveDestDir(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-zinc-200 bg-[#FAFAFC] px-3 py-2 text-sm font-mono text-zinc-900 focus:bg-white focus:outline-none focus:border-violet-400 focus:ring-3 focus:ring-violet-100"
            >
              {moveCandidates.map((dir) => (
                <option key={dir || "__root"} value={dir}>
                  {dir ? `/${dir}` : "/ (site root)"}
                </option>
              ))}
            </select>
          </div>

          {modalError ? (
            <p role="alert" className="text-xs text-rose-600">
              {modalError}
            </p>
          ) : null}

          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => closeModal(moveDialogRef.current)}
              disabled={busyAction}
              className="min-h-[40px] rounded-full border border-zinc-200 bg-white px-4 text-xs font-medium text-zinc-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyAction || moveCandidates.length === 0}
              className="min-h-[40px] rounded-full bg-[#18181B] hover:bg-zinc-800 disabled:opacity-50 px-4 text-xs font-medium text-white cursor-pointer"
            >
              {busyAction ? "Moving..." : "Move Here"}
            </button>
          </div>
        </form>
      </dialog>

      {/* Extract Archive Dialog */}
      <dialog
        ref={extractDialogRef}
        aria-labelledby="fm-extract-title"
        onClose={() => {
          if (extractDialogRef.current) extractDialogRef.current.returnValue = "";
          setBusyAction(false);
        }}
        className="m-auto w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 text-zinc-900 shadow-sm"
      >
        <h1 id="fm-extract-title" className="font-serif text-xl text-zinc-900">
          Extract Archive
        </h1>
        <p className="mt-1 text-xs text-zinc-500 font-mono fm-filename">
          {extractTarget?.path}
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!extractTarget) return;
            const destDir =
              extractMode === "current"
                ? currentPath
                : extractMode === "subfolder"
                  ? (() => {
                      const sub = defaultExtractSubfolder(extractTarget.name);
                      return currentPath ? `${currentPath}/${sub}` : sub;
                    })()
                  : extractCustomDest;
            void runFileAction(
              { action: "extract", path: extractTarget.path, destDir },
              `Extracted "${extractTarget.name}"`,
              extractDialogRef.current
            );
          }}
          className="mt-4 space-y-3"
        >
          <div className="space-y-2 text-xs">
            <label className="flex items-center gap-2.5 min-h-[36px] cursor-pointer">
              <input
                type="radio"
                name="extract-mode"
                autoFocus
                checked={extractMode === "current"}
                onChange={() => setExtractMode("current")}
              />
              <span>
                Extract into current folder (
                <code className="font-mono">/{currentPath}</code>)
              </span>
            </label>

            <label className="flex items-center gap-2.5 min-h-[36px] cursor-pointer">
              <input
                type="radio"
                name="extract-mode"
                checked={extractMode === "subfolder"}
                onChange={() => setExtractMode("subfolder")}
              />
              <span>
                Extract into new subfolder{" "}
                <code className="font-mono">
                  {extractTarget ? defaultExtractSubfolder(extractTarget.name) : ""}/
                </code>
              </span>
            </label>

            <label className="flex items-center gap-2.5 min-h-[36px] cursor-pointer">
              <input
                type="radio"
                name="extract-mode"
                checked={extractMode === "custom"}
                onChange={() => setExtractMode("custom")}
              />
              <span>Custom relative destination</span>
            </label>

            {extractMode === "custom" ? (
              <input
                type="text"
                value={extractCustomDest}
                onChange={(e) => setExtractCustomDest(e.target.value)}
                placeholder="public/dist"
                className="w-full min-h-[44px] rounded-xl border border-zinc-200 bg-[#FAFAFC] px-3.5 py-2 text-xs font-mono text-zinc-900 focus:bg-white focus:outline-none focus:border-violet-400"
              />
            ) : null}
          </div>

          {modalError ? (
            <p role="alert" className="text-xs text-rose-600">
              {modalError}
            </p>
          ) : null}

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => closeModal(extractDialogRef.current)}
              disabled={busyAction}
              className="min-h-[40px] rounded-full border border-zinc-200 bg-white px-4 text-xs font-medium text-zinc-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyAction}
              className="min-h-[40px] rounded-full bg-[#18181B] hover:bg-zinc-800 disabled:opacity-50 px-4 text-xs font-medium text-white cursor-pointer"
            >
              {busyAction ? "Extracting..." : "Extract"}
            </button>
          </div>
        </form>
      </dialog>

      {/* Delete Entry Confirmation Dialog */}
      <dialog
        ref={deleteDialogRef}
        aria-labelledby="fm-delete-title"
        onClose={() => {
          if (deleteDialogRef.current) deleteDialogRef.current.returnValue = "";
          setBusyAction(false);
        }}
        className="m-auto w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 text-zinc-900 shadow-sm"
      >
        <h1 id="fm-delete-title" className="font-serif text-xl text-zinc-900">
          Delete {deleteTarget?.kind === "directory" ? "folder" : "file"}?
        </h1>
        <p className="mt-2 text-sm text-zinc-600">
          This permanently removes{" "}
          <code className="font-mono text-xs bg-zinc-100 border border-zinc-200 rounded px-1.5 py-0.5 text-zinc-900 fm-filename">
            {deleteTarget?.path}
          </code>
          {deleteTarget?.kind === "directory" ? " and all files inside it" : ""}.
        </p>

        {modalError ? (
          <p role="alert" className="mt-3 text-xs text-rose-600">
            {modalError}
          </p>
        ) : null}

        <div className="mt-6 flex items-center justify-end gap-2.5">
          <button
            type="button"
            autoFocus
            onClick={() => closeModal(deleteDialogRef.current)}
            disabled={busyAction}
            className="min-h-[40px] rounded-full border border-zinc-200 bg-white px-4 text-xs font-medium text-zinc-700 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busyAction}
            onClick={() => {
              if (!deleteTarget) return;
              void runFileAction(
                { action: "delete", path: deleteTarget.path },
                `Deleted "${deleteTarget.name}"`,
                deleteDialogRef.current
              );
            }}
            className="min-h-[40px] rounded-full bg-rose-600 hover:bg-rose-700 disabled:opacity-50 px-4 text-xs font-medium text-white cursor-pointer"
          >
            {busyAction ? "Deleting..." : "Delete"}
          </button>
        </div>
      </dialog>

      <FileCodeEditor
        root={root}
        entry={editorEntry}
        currentPath={currentPath}
        currentEntries={entries}
        onClose={() => setEditorEntry(null)}
        onSaved={() => {
          setStatusNotice(`Saved "${editorEntry?.name ?? "file"}"`);
          fetchListing();
          onMutated?.();
        }}
      />
    </section>
  );
}
