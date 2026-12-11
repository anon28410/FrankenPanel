"use client";

import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import { EditorialNav } from "@/components/editorial-nav";
import { TOKEN_CLASS_MAP, tokenizeCaddyfile } from "@/lib/caddyfile-highlight";
import { formatUtcTime } from "@/lib/format";

type LockoutWarning = {
  missingAdmin: boolean;
  missingPanelDomain: boolean;
};

function inspectLockoutRisk(content: string, panelDomain: string): LockoutWarning {
  const activeLines = content
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, "").trim())
    .filter((line) => line.length > 0);

  const strippedText = activeLines.join("\n");
  const hasAdmin = /(?:^|\s)admin(?:\s|$)/m.test(strippedText);

  let hasPanelDomain = true;
  const trimmedDomain = panelDomain.trim();
  if (trimmedDomain.length > 0) {
    hasPanelDomain =
      strippedText.includes(trimmedDomain) || strippedText.includes("{$PANEL_DOMAIN");
  }

  return {
    missingAdmin: !hasAdmin,
    missingPanelDomain: !hasPanelDomain,
  };
}

export function CaddyfileEditor({
  initialContent,
  filePath,
  initialExists,
  initialError,
  panelDomain,
  lockoutGuardEnabled = true,
}: {
  initialContent: string;
  filePath: string;
  initialExists: boolean;
  initialError?: string;
  panelDomain: string;
  lockoutGuardEnabled?: boolean;
}) {
  const [content, setContent] = useState(initialContent);
  const [savedContent, setSavedContent] = useState(initialContent);
  const [confirmLockout, setConfirmLockout] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(initialError ?? null);
  const [reloadedAt, setReloadedAt] = useState<string | null>(null);
  const [toastText, setToastText] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

  const toastId = useId();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const highlightRef = useRef<HTMLPreElement | null>(null);
  const toastRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (typeof HTMLElement !== "undefined" && !Object.hasOwn(HTMLElement.prototype, "popover")) {
      void import("@oddbird/popover-polyfill");
    }
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const lineCount = useMemo(() => {
    const count = content.split("\n").length;
    return Math.max(count, 1);
  }, [content]);

  const highlightedLines = useMemo(() => tokenizeCaddyfile(content), [content]);

  const lockout = useMemo(
    () => inspectLockoutRisk(content, panelDomain),
    [content, panelDomain]
  );
  const hasLockoutRisk =
    lockoutGuardEnabled && (lockout.missingAdmin || lockout.missingPanelDomain);
  const isDirty = content !== savedContent;

  function handleContentChange(nextContent: string) {
    setContent(nextContent);
    if (!lockoutGuardEnabled) {
      return;
    }
    const nextLockout = inspectLockoutRisk(nextContent, panelDomain);
    if (!nextLockout.missingAdmin && !nextLockout.missingPanelDomain && confirmLockout) {
      setConfirmLockout(false);
    }
  }

  function showSuccessToast(message: string) {
    setToastText(message);

    const docWithNotify = document as Document & {
      ariaNotify?: (msg: string) => void;
    };
    if (typeof docWithNotify.ariaNotify === "function") {
      docWithNotify.ariaNotify(message);
    } else {
      setLiveAnnouncement("");
      requestAnimationFrame(() => setLiveAnnouncement(message));
    }

    const el = toastRef.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (el && typeof el.showPopover === "function") {
      try {
        if (!el.matches(":popover-open")) {
          el.showPopover();
        }
      } catch {
        // Ignore if polyfill is still initializing
      }
    }

    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      if (el && el.matches(":popover-open") && typeof el.hidePopover === "function") {
        if (el.contains(document.activeElement)) {
          return;
        }
        el.hidePopover();
      }
    }, 5000);
  }

  function hideSuccessToast() {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    const el = toastRef.current as (HTMLDivElement & { hidePopover?: () => void }) | null;
    if (el && typeof el.hidePopover === "function") {
      try {
        el.hidePopover();
      } catch {
        // Already closed
      }
    }
    setToastText(null);
  }

  function handleSyncScroll() {
    const textarea = textareaRef.current;
    if (!textarea) return;
    if (gutterRef.current) {
      gutterRef.current.scrollTop = textarea.scrollTop;
    }
    if (highlightRef.current) {
      highlightRef.current.scrollTop = textarea.scrollTop;
      highlightRef.current.scrollLeft = textarea.scrollLeft;
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Tab") {
      event.preventDefault();
      const target = event.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const nextValue = `${content.slice(0, start)}  ${content.slice(end)}`;
      handleContentChange(nextValue);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = start + 2;
          textareaRef.current.selectionEnd = start + 2;
        }
      });
    }
  }

  async function handleValidateAndReload() {
    if (hasLockoutRisk && !confirmLockout) {
      return;
    }

    setSubmitting(true);
    setErrorBanner(null);

    try {
      const response = await fetch("/api/caddyfile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        reloadedAt?: string;
      } | null;

      if (!response.ok || !data?.ok) {
        setErrorBanner(
          data?.error || `Caddy rejected the configuration (HTTP ${response.status}).`
        );
        setSubmitting(false);
        return;
      }

      setSavedContent(content);
      setConfirmLockout(false);
      setReloadedAt(data.reloadedAt ?? new Date().toISOString());
      setSubmitting(false);
      showSuccessToast("Caddyfile validated, reloaded, and saved to disk.");
    } catch {
      setErrorBanner("Network error while sending Caddyfile to FrankenPanel API.");
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-8 py-8 space-y-8">
      <EditorialNav variant="inline" />

      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-zinc-200/80 pb-6">
        <div>
          <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-zinc-900">
            Caddyfile
          </h1>
          <p className="text-sm text-zinc-500 mt-1.5">
            Editing{" "}
            <code className="font-mono text-xs text-zinc-700">{filePath}</code>
            {!initialExists ? " (new file)" : ""}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setContent(savedContent);
              setErrorBanner(null);
              setConfirmLockout(false);
            }}
            disabled={!isDirty || submitting}
            className="rounded-full border border-zinc-200 bg-white hover:border-zinc-300 disabled:opacity-40 px-4 py-2 text-xs font-medium text-zinc-700 transition cursor-pointer"
          >
            Revert
          </button>

          <button
            type="button"
            onClick={handleValidateAndReload}
            disabled={submitting || (hasLockoutRisk && !confirmLockout)}
            className="rounded-full bg-[#18181B] hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed px-5 py-2 text-xs font-medium text-white transition cursor-pointer"
          >
            {submitting ? "Validating & Reloading..." : "Validate & Reload"}
          </button>
        </div>
      </header>

      {hasLockoutRisk ? (
        <div
          role="alert"
          className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 space-y-2.5"
        >
          <div className="space-y-1">
            <p className="font-medium text-xs uppercase tracking-wide text-amber-800">
              Self-Lockout Guard Warning
            </p>
            <ul className="list-disc list-inside text-xs text-amber-800 space-y-0.5">
              {lockout.missingAdmin ? (
                <li>
                  No active <code className="font-mono">admin</code> directive detected.
                  Disabling Caddy&apos;s Admin API will disconnect FrankenPanel from Caddy.
                </li>
              ) : null}
              {lockout.missingPanelDomain ? (
                <li>
                  Configured <code className="font-mono">PANEL_DOMAIN</code> (
                  <code className="font-mono">{panelDomain}</code>) was not found. Removing
                  this site block may make FrankenPanel unreachable.
                </li>
              ) : null}
            </ul>
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-amber-900 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmLockout}
              onChange={(e) => setConfirmLockout(e.target.checked)}
              className="rounded border-amber-300 text-violet-600 focus:ring-violet-400"
            />
            <span>I understand the lockout risk and want to proceed with reload</span>
          </label>
        </div>
      ) : null}

      {errorBanner ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-800 space-y-1.5"
        >
          <p className="text-xs font-semibold">
            Caddy validation failed — disk Caddyfile was NOT modified
          </p>
          <pre className="text-xs font-mono whitespace-pre-wrap break-words text-rose-700 bg-white/70 border border-rose-200 rounded-xl p-3">
            {errorBanner}
          </pre>
        </div>
      ) : null}

      <section className="bg-white border border-zinc-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-2.5 bg-[#FAFAFC] border-b border-zinc-200 flex items-center justify-between text-xs text-zinc-500">
          <span className="font-medium text-zinc-700">
            Caddyfile Configuration{isDirty ? " · modified" : ""}
          </span>
          <div className="flex items-center gap-3">
            {reloadedAt ? (
              <span className="text-emerald-700 font-medium">
                Reloaded <time dateTime={reloadedAt}>{formatUtcTime(reloadedAt)}</time>
              </span>
            ) : null}
            <span>{lineCount} lines</span>
          </div>
        </div>

        <div className="relative flex h-[540px] bg-white">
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
                  {lineIdx < highlightedLines.length - 1 || content.endsWith("\n")
                    ? "\n"
                    : null}
                </Fragment>
              ))}
            </pre>

            <textarea
              ref={textareaRef}
              aria-label="Caddyfile source editor"
              value={content}
              onChange={(e) => handleContentChange(e.target.value)}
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
      </section>

      <div role="region" aria-label="Notifications">
        <p className="sr-only-live">Screen reader announcements</p>
        <div aria-live="polite" className="sr-only-live">
          {liveAnnouncement}
        </div>

        <div
          id={toastId}
          ref={toastRef}
          popover="manual"
          className="fixed bottom-5 right-5 top-auto left-auto m-0 max-w-sm rounded-xl border border-zinc-200 bg-[#18181B] px-4 py-3 text-xs text-white shadow-lg"
        >
          <div className="flex items-center justify-between gap-4">
            <span>{toastText || "Caddyfile validated, reloaded, and saved."}</span>
            <button
              type="button"
              onClick={hideSuccessToast}
              aria-label="Close notification"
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
