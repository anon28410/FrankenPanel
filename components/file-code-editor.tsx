"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Eye, EyeOff, RefreshCw, X } from "lucide-react";
import {
  detectCodeLanguage,
  ensureLanguageLoaded,
  getLanguageLabel,
  highlightCodeSync,
  isHtmlFileName,
  isPreviewableAssetFileName,
} from "@/lib/code-highlight";
import type { FileEntry, ManagedSiteRoot } from "@/lib/file-manager";
import { formatUtcTime } from "@/lib/format";

type PreviewTarget =
  | { mode: "html"; htmlPath: string }
  | { mode: "asset"; htmlPath: string; baseHtml: string };

const DESKTOP_MEDIA_QUERY = "(min-width: 1024px)";
const MAX_INLINE_IMAGE_BYTES = 256 * 1024;

function subscribeDesktopMedia(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const mql = window.matchMedia(DESKTOP_MEDIA_QUERY);
  mql.addEventListener("change", callback);
  return () => mql.removeEventListener("change", callback);
}

function getDesktopSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

function getDesktopServerSnapshot(): boolean {
  return false;
}

function normalizePosixPath(baseDir: string, refPath: string): string | null {
  const cleaned = refPath.split("#")[0]?.split("?")[0]?.trim() || "";
  if (!cleaned) return null;
  if (
    cleaned.startsWith("http://") ||
    cleaned.startsWith("https://") ||
    cleaned.startsWith("//") ||
    cleaned.startsWith("data:") ||
    cleaned.startsWith("blob:") ||
    cleaned.startsWith("mailto:") ||
    cleaned.startsWith("tel:") ||
    cleaned.startsWith("#")
  ) {
    return null;
  }

  const stack: string[] = cleaned.startsWith("/")
    ? []
    : baseDir.split("/").filter(Boolean);

  for (const part of cleaned.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length === 0) return null;
      stack.pop();
      continue;
    }
    if (part.includes("\0")) return null;
    stack.push(part);
  }

  return stack.join("/");
}

function guessMimeType(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".ico")) return "image/x-icon";
  if (lower.endsWith(".avif")) return "image/avif";
  return "application/octet-stream";
}

function escapeInlineScript(script: string): string {
  return script.replace(/<\/(script)/gi, "<\\/$1");
}

function escapeInlineStyle(css: string): string {
  return css.replace(/<\/(style)/gi, "<\\/$1");
}

function pickHtmlCandidate(entries: FileEntry[]): FileEntry | null {
  const files = entries.filter((item) => item.kind === "file" && isHtmlFileName(item.name));
  if (files.length === 0) return null;
  const indexHtml = files.find((f) => f.name.toLowerCase() === "index.html");
  if (indexHtml) return indexHtml;
  const indexHtm = files.find((f) => f.name.toLowerCase() === "index.htm");
  return indexHtm ?? files[0];
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function FileCodeEditor({
  root,
  entry,
  currentPath,
  currentEntries,
  onClose,
  onSaved,
}: {
  root: ManagedSiteRoot;
  entry: FileEntry | null;
  currentPath: string;
  currentEntries: FileEntry[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const titleId = useId();
  const unsavedMsgId = useId();
  const isDesktop = useSyncExternalStore(
    subscribeDesktopMedia,
    getDesktopSnapshot,
    getDesktopServerSnapshot
  );

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const highlightRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const discardBtnRef = useRef<HTMLButtonElement | null>(null);
  const assetCacheRef = useRef<Map<string, string>>(new Map());
  const currentEntriesRef = useRef<FileEntry[]>(currentEntries);
  const currentPathRef = useRef<string>(currentPath);

  useEffect(() => {
    currentEntriesRef.current = currentEntries;
    currentPathRef.current = currentPath;
  }, [currentEntries, currentPath]);

  const [reloadTick, setReloadTick] = useState(0);
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [loadedLangKey, setLoadedLangKey] = useState<string | null>(null);

  // Desktop preview states
  const [showPreview, setShowPreview] = useState(true);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);
  const [previewSrcDoc, setPreviewSrcDoc] = useState("");
  const [previewRefreshTick, setPreviewRefreshTick] = useState(0);
  const [previewKey, setPreviewKey] = useState(0);

  const requestKey = entry ? `${root.id}:${entry.path}:${reloadTick}` : null;
  const loading = Boolean(requestKey && settledKey !== requestKey);
  const isDirty = Boolean(entry && !loading && !loadError && content !== savedContent);

  const language = useMemo(
    () => (entry ? detectCodeLanguage(entry.name) : "plain"),
    [entry]
  );
  const languageLabel = getLanguageLabel(language);
  const lineCount = useMemo(() => Math.max(content.split("\n").length, 1), [content]);

  useEffect(() => {
    if (!entry) return;
    let cancelled = false;
    void ensureLanguageLoaded(language)
      .then(() => {
        if (!cancelled) {
          setLoadedLangKey(language);
        }
      })
      .catch(() => {
        // Fallback to monochrome plain lines if grammar load fails
      });
    return () => {
      cancelled = true;
    };
  }, [entry, language]);

  const grammarLoaded = loadedLangKey === language || language === "caddyfile" || language === "plain";
  const highlightedLines = useMemo(
    () => highlightCodeSync(content, language, grammarLoaded),
    [content, language, grammarLoaded]
  );

  // Open / close native <dialog> declaratively as `entry` changes
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (entry && !dialog.open) {
      dialog.returnValue = "";
      dialog.showModal();
    } else if (!entry && dialog.open) {
      dialog.close("cancel");
    }
  }, [entry]);

  // Clear asset cache whenever switching site root
  useEffect(() => {
    assetCacheRef.current.clear();
  }, [root.id]);

  // Load file text content when an entry is opened
  useEffect(() => {
    if (!entry || !requestKey) return;
    let cancelled = false;
    const params = new URLSearchParams({
      rootId: root.id,
      path: entry.path,
    });

    void fetch(`/api/files/content?${params.toString()}`, {
      cache: "no-store",
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          content?: string;
          error?: string;
        } | null;
        if (cancelled) return;

        if (!res.ok || !data?.ok || typeof data.content !== "string") {
          setLoadError(data?.error || `Failed to open file (HTTP ${res.status}).`);
          setContent("");
          setSavedContent("");
        } else {
          setLoadError(null);
          setSaveError(null);
          setConfirmDiscard(false);
          setSavedAt(null);
          setContent(data.content);
          setSavedContent(data.content);
        }
        setSettledKey(requestKey);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError("Network error while loading file.");
        setSettledKey(requestKey);
      });

    return () => {
      cancelled = true;
    };
  }, [root.id, entry, requestKey]);

  // Resolve desktop-only HTML preview target when editing HTML or HTML-site CSS/JS
  useEffect(() => {
    if (!entry || !isDesktop) {
      return;
    }

    if (isHtmlFileName(entry.name)) {
      const id = requestAnimationFrame(() => {
        setPreviewTarget({ mode: "html", htmlPath: entry.path });
      });
      return () => cancelAnimationFrame(id);
    }

    if (!isPreviewableAssetFileName(entry.name)) {
      const id = requestAnimationFrame(() => {
        setPreviewTarget(null);
      });
      return () => cancelAnimationFrame(id);
    }

    let cancelled = false;

    async function discoverHtmlSiteEntry() {
      let htmlCandidate = pickHtmlCandidate(currentEntriesRef.current);

      if (!htmlCandidate) {
        const pathsToCheck = currentPathRef.current ? ["", "public"] : ["public"];
        for (const folderPath of pathsToCheck) {
          const listParams = new URLSearchParams({
            rootId: root.id,
            path: folderPath,
          });
          const res = await fetch(`/api/files?${listParams.toString()}`, {
            cache: "no-store",
          }).catch(() => null);
          if (!res?.ok) continue;
          const payload = (await res.json().catch(() => null)) as {
            entries?: FileEntry[];
          } | null;
          htmlCandidate = pickHtmlCandidate(payload?.entries ?? []);
          if (htmlCandidate) break;
        }
      }

      if (!htmlCandidate || cancelled) {
        if (!cancelled) setPreviewTarget(null);
        return;
      }

      const contentParams = new URLSearchParams({
        rootId: root.id,
        path: htmlCandidate.path,
      });
      const contentRes = await fetch(`/api/files/content?${contentParams.toString()}`, {
        cache: "no-store",
      }).catch(() => null);

      if (!contentRes?.ok || cancelled) {
        if (!cancelled) setPreviewTarget(null);
        return;
      }

      const htmlData = (await contentRes.json().catch(() => null)) as {
        ok?: boolean;
        content?: string;
      } | null;

      if (!htmlData?.ok || typeof htmlData.content !== "string" || cancelled) {
        if (!cancelled) setPreviewTarget(null);
        return;
      }

      setPreviewTarget({
        mode: "asset",
        htmlPath: htmlCandidate.path,
        baseHtml: htmlData.content,
      });
    }

    void discoverHtmlSiteEntry();

    return () => {
      cancelled = true;
    };
  }, [entry, isDesktop, root.id, previewRefreshTick]);

  // Fetch and cache sibling local assets referenced by the previewed HTML document
  const fetchAssetText = useCallback(
    async (assetRelPath: string): Promise<string | null> => {
      const cacheKey = `text:${assetRelPath}`;
      const cached = assetCacheRef.current.get(cacheKey);
      if (cached !== undefined) return cached;

      const params = new URLSearchParams({ rootId: root.id, path: assetRelPath });
      const res = await fetch(`/api/files/download?${params.toString()}`, {
        cache: "no-store",
      }).catch(() => null);
      if (!res?.ok) return null;

      const text = await res.text();
      if (text.length > 512 * 1024) return null;
      assetCacheRef.current.set(cacheKey, text);
      return text;
    },
    [root.id]
  );

  const fetchAssetDataUri = useCallback(
    async (assetRelPath: string): Promise<string | null> => {
      const cacheKey = `data:${assetRelPath}`;
      const cached = assetCacheRef.current.get(cacheKey);
      if (cached !== undefined) return cached;

      const params = new URLSearchParams({ rootId: root.id, path: assetRelPath });
      const res = await fetch(`/api/files/download?${params.toString()}`, {
        cache: "no-store",
      }).catch(() => null);
      if (!res?.ok) return null;

      const buf = await res.arrayBuffer();
      if (buf.byteLength > MAX_INLINE_IMAGE_BYTES) return null;

      const mime = guessMimeType(assetRelPath);
      const dataUri = `data:${mime};base64,${bytesToBase64(new Uint8Array(buf))}`;
      assetCacheRef.current.set(cacheKey, dataUri);
      return dataUri;
    },
    [root.id]
  );

  // Build sandboxed srcDoc HTML preview with 150ms debounce (desktop only)
  useEffect(() => {
    if (!entry || !isDesktop || !showPreview || !previewTarget || loading || loadError) {
      return;
    }

    let cancelled = false;
    const activeEntry = entry;
    const activeTarget = previewTarget;

    const timer = setTimeout(() => {
      void (async () => {
        const rawHtml =
          activeTarget.mode === "html" ? content : activeTarget.baseHtml;
        const htmlDir = activeTarget.htmlPath.includes("/")
          ? activeTarget.htmlPath.slice(0, activeTarget.htmlPath.lastIndexOf("/"))
          : "";

        const parser = new DOMParser();
        const doc = parser.parseFromString(rawHtml, "text/html");

        let matchedLiveAsset = false;
        const editedExt = activeEntry.name.toLowerCase();
        const isEditingCss = editedExt.endsWith(".css");
        const isEditingJs = editedExt.endsWith(".js") || editedExt.endsWith(".mjs");

        // Resolve <link rel="stylesheet" href="...">
        const linkNodes = Array.from(doc.querySelectorAll("link[href]"));
        for (const linkEl of linkNodes) {
          const rel = (linkEl.getAttribute("rel") || "").toLowerCase();
          if (!rel.split(/\s+/).includes("stylesheet")) continue;
          const href = linkEl.getAttribute("href") || "";
          const resolved = normalizePosixPath(htmlDir, href);
          if (!resolved) continue;

          let cssText: string | null = null;
          if (activeTarget.mode === "asset" && isEditingCss && resolved === activeEntry.path) {
            cssText = content;
            matchedLiveAsset = true;
          } else {
            cssText = await fetchAssetText(resolved);
          }

          if (cssText !== null) {
            const styleEl = doc.createElement("style");
            styleEl.textContent = escapeInlineStyle(cssText);
            linkEl.replaceWith(styleEl);
          }
        }

        // Resolve <script src="...">
        const scriptNodes = Array.from(doc.querySelectorAll("script[src]"));
        for (const scriptEl of scriptNodes) {
          const src = scriptEl.getAttribute("src") || "";
          const resolved = normalizePosixPath(htmlDir, src);
          if (!resolved) continue;

          let jsText: string | null = null;
          if (activeTarget.mode === "asset" && isEditingJs && resolved === activeEntry.path) {
            jsText = content;
            matchedLiveAsset = true;
          } else {
            jsText = await fetchAssetText(resolved);
          }

          if (jsText !== null) {
            const inlineScript = doc.createElement("script");
            const typeAttr = scriptEl.getAttribute("type");
            if (typeAttr) inlineScript.setAttribute("type", typeAttr);
            inlineScript.textContent = escapeInlineScript(jsText);
            scriptEl.replaceWith(inlineScript);
          }
        }

        // Resolve <img src="..."> for local images <= 256 KB
        const imgNodes = Array.from(doc.querySelectorAll("img[src]"));
        for (const imgEl of imgNodes) {
          const src = imgEl.getAttribute("src") || "";
          const resolved = normalizePosixPath(htmlDir, src);
          if (!resolved) continue;
          const dataUri = await fetchAssetDataUri(resolved);
          if (dataUri) {
            imgEl.setAttribute("src", dataUri);
          }
        }

        // If editing a CSS/JS file inside an HTML site that isn't explicitly linked,
        // inject it cleanly so live edits still preview.
        if (activeTarget.mode === "asset" && !matchedLiveAsset) {
          if (isEditingCss && doc.head) {
            const styleEl = doc.createElement("style");
            styleEl.setAttribute("data-frankenpanel-live", activeEntry.path);
            styleEl.textContent = escapeInlineStyle(content);
            doc.head.appendChild(styleEl);
          } else if (isEditingJs && doc.body) {
            const scriptEl = doc.createElement("script");
            scriptEl.setAttribute("data-frankenpanel-live", activeEntry.path);
            scriptEl.textContent = escapeInlineScript(content);
            doc.body.appendChild(scriptEl);
          }
        }

        if (!cancelled) {
          const serialized = `<!doctype html>\n${doc.documentElement.outerHTML}`;
          setPreviewSrcDoc(serialized);
        }
      })();
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    entry,
    isDesktop,
    showPreview,
    previewTarget,
    content,
    loading,
    loadError,
    fetchAssetText,
    fetchAssetDataUri,
    previewRefreshTick,
  ]);

  function handleSyncScroll() {
    const textarea = textareaRef.current;
    if (!textarea) return;
    if (highlightRef.current) {
      highlightRef.current.scrollTop = textarea.scrollTop;
      highlightRef.current.scrollLeft = textarea.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = textarea.scrollTop;
    }
  }

  const handleSave = useCallback(async () => {
    if (!entry || saving || loading || loadError) return;
    setSaving(true);
    setSaveError(null);

    try {
      const res = await fetch("/api/files/content", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rootId: root.id,
          path: entry.path,
          content,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        lastModified?: string;
      } | null;

      if (!res.ok || !data?.ok) {
        setSaveError(data?.error || `Failed to save file (HTTP ${res.status}).`);
        setSaving(false);
        return;
      }

      setSavedContent(content);
      setConfirmDiscard(false);
      setSavedAt(data.lastModified ?? new Date().toISOString());
      setSaving(false);
      assetCacheRef.current.delete(`text:${entry.path}`);
      assetCacheRef.current.delete(`data:${entry.path}`);
      onSaved();
    } catch {
      setSaveError("Network error while saving file.");
      setSaving(false);
    }
  }, [entry, saving, loading, loadError, root.id, content, onSaved]);

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (isDirty) {
        void handleSave();
      }
      return;
    }

    if (event.key === "Tab") {
      event.preventDefault();
      const el = event.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const scrollTop = el.scrollTop;
      const nextValue = `${content.slice(0, start)}  ${content.slice(end)}`;
      setContent(nextValue);

      requestAnimationFrame(() => {
        if (!textareaRef.current) return;
        textareaRef.current.selectionStart = start + 2;
        textareaRef.current.selectionEnd = start + 2;
        textareaRef.current.scrollTop = scrollTop;
      });
    }
  }

  function requestCloseModal() {
    if (isDirty) {
      setConfirmDiscard(true);
      requestAnimationFrame(() => {
        discardBtnRef.current?.focus();
      });
      return;
    }
    dialogRef.current?.close("close");
  }

  function handleCancel(event: React.SyntheticEvent<HTMLDialogElement>) {
    if (isDirty) {
      event.preventDefault();
      setConfirmDiscard(true);
      requestAnimationFrame(() => {
        discardBtnRef.current?.focus();
      });
    }
  }

  function handleDialogClose() {
    if (dialogRef.current) {
      dialogRef.current.returnValue = "";
    }
    setConfirmDiscard(false);
    setSaveError(null);
    onClose();
  }

  const previewAvailable = Boolean(isDesktop && previewTarget && !loading && !loadError);
  const splitPreview = Boolean(previewAvailable && showPreview);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={handleCancel}
      onClose={handleDialogClose}
      {...({ closedby: isDirty ? "none" : "closerequest" } as Record<string, string>)}
      className={`fm-editor-dialog m-auto w-[min(96vw,1360px)] h-[min(90vh,860px)] max-w-none max-h-none rounded-2xl border border-zinc-200 bg-white text-zinc-900 shadow-2xl overflow-hidden ${
        splitPreview ? "" : "lg:w-[min(94vw,980px)]"
      }`}
    >
      {/* Top Editor Toolbar */}
      <header className="shrink-0 border-b border-zinc-200 bg-[#FAFAFC] px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-violet-800 shrink-0">
            {languageLabel}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1
                id={titleId}
                className="font-mono text-sm font-medium text-zinc-900 truncate"
              >
                {entry?.name ?? ""}
              </h1>
              {isDirty ? (
                <span
                  className="inline-block h-2 w-2 rounded-full bg-violet-500 shrink-0"
                  title="Unsaved changes"
                />
              ) : null}
            </div>
            <p className="font-mono text-[11px] text-zinc-500 truncate">
              {root.rootPath}
              {entry ? `/${entry.path}` : ""}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {previewTarget ? (
            <button
              type="button"
              onClick={() => setShowPreview((v) => !v)}
              className="hidden lg:inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white hover:border-zinc-300 px-3.5 py-1.5 text-xs font-medium text-zinc-700 transition cursor-pointer"
            >
              {showPreview ? (
                <>
                  <EyeOff className="w-3.5 h-3.5 text-zinc-500" aria-hidden="true" />
                  <span>Hide Preview</span>
                </>
              ) : (
                <>
                  <Eye className="w-3.5 h-3.5 text-violet-600" aria-hidden="true" />
                  <span>Show Preview</span>
                </>
              )}
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => {
              setContent(savedContent);
              setSaveError(null);
              setConfirmDiscard(false);
            }}
            disabled={!isDirty || saving}
            className="rounded-full border border-zinc-200 bg-white hover:border-zinc-300 disabled:opacity-40 px-3.5 py-1.5 text-xs font-medium text-zinc-700 transition cursor-pointer"
          >
            Revert
          </button>

          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={!isDirty || saving || loading || Boolean(loadError)}
            className="rounded-full bg-[#18181B] hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed px-4 py-1.5 text-xs font-medium text-white transition cursor-pointer"
          >
            {saving ? "Saving..." : "Save"}
          </button>

          <button
            type="button"
            onClick={requestCloseModal}
            aria-label="Close code editor"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 transition cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Reserved Non-Shifting Sub-Bar (status or unsaved-changes guard) */}
      <div className="shrink-0 border-b border-zinc-200 bg-white px-4 sm:px-5 h-10 flex items-center justify-between gap-3 text-xs">
        <div
          className={`flex items-center gap-3 min-w-0 ${
            confirmDiscard ? "visible" : "invisible pointer-events-none"
          }`}
          aria-hidden={!confirmDiscard}
        >
          <span id={unsavedMsgId} className="text-amber-800 font-medium truncate">
            You have unsaved changes. Discard them and close?
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              ref={discardBtnRef}
              type="button"
              aria-describedby={unsavedMsgId}
              tabIndex={confirmDiscard ? 0 : -1}
              onClick={() => {
                setConfirmDiscard(false);
                dialogRef.current?.close("discard");
              }}
              className="rounded-full bg-rose-600 hover:bg-rose-700 px-3 py-1 text-[11px] font-medium text-white cursor-pointer"
            >
              Discard
            </button>
            <button
              type="button"
              tabIndex={confirmDiscard ? 0 : -1}
              onClick={() => {
                setConfirmDiscard(false);
                textareaRef.current?.focus();
              }}
              className="rounded-full border border-zinc-200 bg-white hover:bg-zinc-50 px-3 py-1 text-[11px] font-medium text-zinc-700 cursor-pointer"
            >
              Keep editing
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0 text-[11px] text-zinc-500 ml-auto">
          {saveError ? (
            <span role="alert" className="text-rose-600 font-medium">
              {saveError}
            </span>
          ) : savedAt && !isDirty ? (
            <span className="text-emerald-700 font-medium">
              Saved <time dateTime={savedAt}>{formatUtcTime(savedAt)}</time>
            </span>
          ) : null}
          <span className="font-mono">{lineCount} lines</span>
        </div>
      </div>

      {/* Main Workspace: Highlighted Code Editor + Desktop-Only Live Preview */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Code Editor Column */}
        <div
          className={`min-w-0 flex flex-col bg-white ${
            splitPreview ? "w-full lg:w-1/2" : "w-full"
          }`}
        >
          {loading ? (
            <div className="p-6 space-y-3 flex-1">
              <div className="h-5 w-2/3 rounded skeleton-shimmer" />
              <div className="h-5 w-1/2 rounded skeleton-shimmer" />
              <div className="h-5 w-5/6 rounded skeleton-shimmer" />
              <div className="h-5 w-3/4 rounded skeleton-shimmer" />
              <div className="h-5 w-1/3 rounded skeleton-shimmer" />
            </div>
          ) : loadError ? (
            <div className="p-8 text-center space-y-3 m-auto max-w-md">
              <p className="font-serif text-lg text-zinc-900">Unable to open file</p>
              <p role="alert" className="text-xs text-rose-600">
                {loadError}
              </p>
              <button
                type="button"
                onClick={() => setReloadTick((t) => t + 1)}
                className="rounded-full border border-zinc-200 bg-white hover:border-zinc-300 px-4 py-1.5 text-xs font-medium text-zinc-700 cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : (
            <div className="relative flex flex-1 min-h-0 bg-white">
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
                  style={{ tabSize: 2 }}
                  className="pointer-events-none select-none absolute inset-0 m-0 overflow-hidden whitespace-pre p-4 font-mono text-xs leading-6"
                >
                  {highlightedLines.map((tokens, lineIdx) => (
                    <Fragment key={lineIdx}>
                      {tokens.map((token, tokenIdx) => (
                        <span
                          key={tokenIdx}
                          style={{
                            color: token.color,
                            fontStyle: token.italic ? "italic" : undefined,
                          }}
                        >
                          {token.content}
                        </span>
                      ))}
                      {lineIdx < highlightedLines.length - 1
                        ? "\n"
                        : content.endsWith("\n")
                          ? " "
                          : null}
                    </Fragment>
                  ))}
                </pre>

                <textarea
                  ref={textareaRef}
                  autoFocus
                  aria-label={`Code editor for ${entry?.name ?? "file"}`}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  onScroll={handleSyncScroll}
                  onKeyDown={handleKeyDown}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoComplete="off"
                  autoCorrect="off"
                  wrap="off"
                  style={{ tabSize: 2 }}
                  className="relative z-10 h-full w-full resize-none border-0 bg-transparent p-4 font-mono text-xs leading-6 text-transparent caret-zinc-900 selection:bg-violet-200/60 focus:outline-none overflow-auto whitespace-pre"
                />
              </div>
            </div>
          )}
        </div>

        {/* Live Preview Column — strictly hidden & unmounted below lg (1024px) */}
        {splitPreview && previewTarget ? (
          <aside
            aria-label="Live HTML preview"
            className="hidden lg:flex lg:w-1/2 flex-col border-l border-zinc-200 bg-[#FAFAFC] min-w-0"
          >
            <div className="shrink-0 bg-[#FAFAFC] border-b border-zinc-200 px-4 py-2 flex items-center justify-between gap-2 text-xs text-zinc-500">
              <span className="font-mono text-[11px] truncate">
                Live Preview · {previewTarget.htmlPath}
              </span>
              <button
                type="button"
                onClick={() => {
                  assetCacheRef.current.clear();
                  setPreviewRefreshTick((t) => t + 1);
                  setPreviewKey((k) => k + 1);
                }}
                aria-label="Reload preview"
                title="Reload preview assets"
                className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white hover:border-zinc-300 px-2.5 py-1 text-[11px] font-medium text-zinc-600 hover:text-zinc-900 transition cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                <span>Reload</span>
              </button>
            </div>

            <div className="flex-1 min-h-0 bg-white">
              <iframe
                key={previewKey}
                title={`Live preview of ${previewTarget.htmlPath}`}
                sandbox="allow-scripts allow-forms"
                referrerPolicy="no-referrer"
                srcDoc={previewSrcDoc}
                className="h-full w-full border-0 bg-white"
              />
            </div>
          </aside>
        ) : null}
      </div>
    </dialog>
  );
}
