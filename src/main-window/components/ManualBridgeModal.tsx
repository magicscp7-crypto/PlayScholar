import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Image as ImageIcon,
  Pin,
  Send,
  X,
} from "lucide-react";
import {
  isValidBridgeClipboardJson,
  registerManualBridgeHandler,
  type ManualBridgeRequest,
} from "../pipeline/manualBridge";
import {
  loadManualBridgePrefs,
  saveManualBridgePrefs,
  type ManualBridgePrefs,
} from "../../shared/preferences/manualBridgePrefs";

interface PendingBridgeRequest {
  req: ManualBridgeRequest;
  resolve: (val: string) => void;
  reject: (err: Error) => void;
}

function hasJsonBraces(text: string): boolean {
  const openIdx = text.indexOf("{");
  const closeIdx = text.lastIndexOf("}");
  return openIdx !== -1 && closeIdx > openIdx;
}

/**
 * Global modal that intercepts manual AI bridge requests, copies the prompt,
 * and lets the user paste back the JSON response from external AI clients.
 */
export function ManualBridgeModal() {
  const { t } = useTranslation();
  const [queue, setQueue] = useState<PendingBridgeRequest[]>([]);
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [responseText, setResponseText] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [autoStatus, setAutoStatus] = useState<string | null>(null);
  const [bridgePrefs, setBridgePrefs] = useState<ManualBridgePrefs>(() => loadManualBridgePrefs());
  const lastCopiedPromptRef = useRef<string>("");
  const queueRef = useRef<PendingBridgeRequest[]>([]);
  queueRef.current = queue;

  const updateBridgePrefs = (patch: Partial<ManualBridgePrefs>) => {
    const saved = saveManualBridgePrefs({ ...loadManualBridgePrefs(), ...patch });
    setBridgePrefs(saved);
  };

  useEffect(() => {
    registerManualBridgeHandler((req) => {
      return new Promise<string>((resolve, reject) => {
        setQueue((prev) => [...prev, { req, resolve, reject }]);
      });
    });

    return () => {
      registerManualBridgeHandler(null);
      for (const item of queueRef.current) {
        item.reject(new Error("手动桥接弹窗已卸载"));
      }
    };
  }, []);

  const active = queue[0] ?? null;

  useEffect(() => {
    if (!active) return;
    setCopied(false);
    setShowPreview(false);
    setResponseText("");
    setValidationError(null);
    setAutoStatus(null);
    const latest = loadManualBridgePrefs();
    setBridgePrefs(latest);
    if (latest.autoCopyPrompt) {
      void navigator.clipboard
        ?.writeText(active.req.promptText)
        .then(() => {
          lastCopiedPromptRef.current = active.req.promptText;
          setCopied(true);
          setAutoStatus("已自动复制本批提示词");
        })
        .catch(() => {});
    }
  }, [active]);

  useEffect(() => {
    if (!active || !bridgePrefs.autoReadClipboardJson) return;
    const onFocus = () => {
      if (responseText.trim().length > 0) return;
      void navigator.clipboard
        ?.readText()
        .then((clip) => {
          const trimmed = (clip ?? "").trim();
          if (
            isValidBridgeClipboardJson(
              trimmed,
              active.req.promptText,
              lastCopiedPromptRef.current,
              active.req.validate,
            )
          ) {
            setResponseText(trimmed);
            setValidationError(null);
            setAutoStatus("已自动填入剪贴板 JSON");
          }
        })
        .catch(() => {});
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [active, bridgePrefs.autoReadClipboardJson, responseText]);

  const handleCopyPrompt = useCallback(async () => {
    if (!active) return;
    try {
      await navigator.clipboard?.writeText(active.req.promptText);
      lastCopiedPromptRef.current = active.req.promptText;
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }, [active]);

  const handleCancel = useCallback(() => {
    if (!active) return;
    setQueue((prev) => prev.slice(1));
    active.reject(new Error("已取消手动桥接"));
  }, [active]);

  const handleSubmit = useCallback(() => {
    if (!active) return;
    const trimmed = responseText.trim();
    if (!hasJsonBraces(trimmed)) {
      setValidationError(t("manualBridge.invalidJson"));
      return;
    }
    if (active.req.validate) {
      try {
        active.req.validate(trimmed);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setValidationError(t("manualBridge.validationFailed", { error: msg }));
        return;
      }
    }
    setQueue((prev) => prev.slice(1));
    active.resolve(trimmed);
  }, [active, responseText, t]);

  if (!active) {
    return null;
  }

  const trimmedResponse = responseText.trim();
  const isResponseValid = hasJsonBraces(trimmedResponse);
  const showInvalidHint =
    validationError !== null || (trimmedResponse.length > 0 && !isResponseValid);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-bridge-title"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border shadow-2xl"
        style={{
          backgroundColor: "var(--ps-card)",
          borderColor: "var(--ps-hairline-strong)",
          color: "var(--ps-text)",
        }}
      >
        {/* Header */}
        <div
          className="flex items-start justify-between gap-3 border-b px-5 py-4"
          style={{ borderColor: "var(--ps-hairline)" }}
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="manual-bridge-title"
                className="truncate text-base font-semibold"
                style={{ color: "var(--ps-text)" }}
              >
                {active.req.title}
              </h2>
              <span
                className="rounded-md border px-2 py-0.5 text-xs tabular-nums"
                style={{
                  backgroundColor: "var(--ps-raised)",
                  borderColor: "var(--ps-hairline-strong)",
                  color: "var(--ps-text-secondary)",
                }}
              >
                {t("manualBridge.charCount", { count: active.req.promptText.length })}
              </span>
              {copied && (
                <span
                  className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium text-[var(--ps-positive)]"
                  style={{
                    borderColor: "color-mix(in srgb, var(--ps-positive) 40%, transparent)",
                    backgroundColor: "var(--ps-positive-soft)",
                  }}
                >
                  <Check className="h-3 w-3" />
                  {t("manualBridge.copied")}
                </span>
              )}
              {queue.length > 1 && (
                <span
                  className="rounded-md border px-2 py-0.5 text-xs text-[var(--ps-warning)]"
                  style={{
                    borderColor: "color-mix(in srgb, var(--ps-warning) 40%, transparent)",
                    backgroundColor: "var(--ps-warning-soft)",
                  }}
                >
                  {t("manualBridge.queueRemaining", { count: queue.length })}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs" style={{ color: "var(--ps-text-secondary)" }}>
              {t("manualBridge.instructions")}
            </p>
            {(active.req.sourceFile || active.req.pageRange) && (
              <div
                className="mt-2 flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs"
                style={{
                  borderColor: "var(--ps-hairline-strong)",
                  backgroundColor: "var(--ps-raised)",
                }}
              >
                {active.req.sourceFile && (
                  <span className="font-medium" style={{ color: "var(--ps-text)" }}>
                    请上传课件：<code className="font-mono">{active.req.sourceFile}</code>
                  </span>
                )}
                {active.req.pageRange && (
                  <span className="font-medium" style={{ color: "var(--ps-accent)" }}>
                    当前页码：{active.req.pageRange}
                  </span>
                )}
              </div>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px]" style={{ color: "var(--ps-text-secondary)" }}>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={bridgePrefs.autoCopyPrompt}
                  onChange={(e) => updateBridgePrefs({ autoCopyPrompt: e.target.checked })}
                />
                <span>进入下批自动复制提示词</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={bridgePrefs.autoReadClipboardJson}
                  onChange={(e) => updateBridgePrefs({ autoReadClipboardJson: e.target.checked })}
                />
                <span>切回自动填入剪贴板 JSON</span>
              </label>
              {autoStatus && (
                <span className="font-medium" style={{ color: "var(--ps-positive)" }}>
                  ✓ {autoStatus}
                </span>
              )}
            </div>
            {/第\s*\d+\/\d+\s*批/.test(active.req.title) && (
              <p
                className="mt-1 flex items-center gap-1 text-[11px] font-medium"
                style={{ color: "var(--ps-accent)" }}
              >
                <Pin size={14} strokeWidth={1.75} className="shrink-0" />
                <span>{t("manualBridge.batchNotice")}</span>
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleCancel}
            className="ps-btn-secondary rounded-lg p-1.5"
            aria-label={t("manualBridge.closeModal")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {active.req.hasImages && (
            <div
              className="flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs text-[var(--ps-warning)]"
              style={{
                borderColor: "color-mix(in srgb, var(--ps-warning) 40%, transparent)",
                backgroundColor: "var(--ps-warning-soft)",
              }}
            >
              <ImageIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-warning)]" />
              <span>{t("manualBridge.imagesWarning")}</span>
            </div>
          )}

          {/* Prompt Preview & Copy */}
          <div
            className="rounded-lg border"
            style={{
              backgroundColor: "var(--ps-raised)",
              borderColor: "var(--ps-hairline-strong)",
            }}
          >
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <button
                type="button"
                onClick={() => setShowPreview((v) => !v)}
                className="flex items-center gap-1.5 text-xs font-medium"
                style={{ color: "var(--ps-text)" }}
              >
                {showPreview ? (
                  <ChevronDown className="h-4 w-4" style={{ color: "var(--ps-text-secondary)" }} />
                ) : (
                  <ChevronRight className="h-4 w-4" style={{ color: "var(--ps-text-secondary)" }} />
                )}
                <span>
                  {showPreview
                    ? t("manualBridge.collapsePreview")
                    : t("manualBridge.expandPreview")}
                </span>
              </button>
              <button
                type="button"
                onClick={handleCopyPrompt}
                className="ps-btn-secondary inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium"
              >
                <ClipboardCopy className="h-3.5 w-3.5" />
                {t("manualBridge.copyPrompt")}
              </button>
            </div>
            {showPreview && (
              <pre
                className="max-h-56 overflow-auto whitespace-pre-wrap break-words border-t px-3.5 py-3 font-mono text-xs leading-relaxed"
                style={{
                  borderColor: "var(--ps-hairline)",
                  color: "var(--ps-text-secondary)",
                }}
              >
                {active.req.promptText}
              </pre>
            )}
          </div>

          {/* Response Input */}
          <div>
            <label
              htmlFor="manual-bridge-response"
              className="mb-1.5 block text-xs font-medium"
              style={{ color: "var(--ps-text)" }}
            >
              {t("manualBridge.responseLabel")}
            </label>
            <textarea
              id="manual-bridge-response"
              value={responseText}
              onChange={(e) => {
                setResponseText(e.target.value);
                if (validationError) setValidationError(null);
              }}
              placeholder={t("manualBridge.responsePlaceholder")}
              rows={9}
              className="w-full rounded-lg border px-3.5 py-2.5 font-mono text-xs focus-visible:outline-none"
              style={{
                backgroundColor: "var(--ps-page)",
                borderColor: "var(--ps-hairline-strong)",
                color: "var(--ps-text)",
              }}
            />
            {showInvalidHint && (
              <div className="mt-2 flex items-center gap-1.5 text-xs text-[var(--ps-warning)]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--ps-warning)]" />
                <span>
                  {validationError ?? t("manualBridge.invalidBoundaryHint")}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end gap-2.5 border-t px-5 py-3.5"
          style={{
            backgroundColor: "var(--ps-sidebar)",
            borderColor: "var(--ps-hairline)",
          }}
        >
          <button
            type="button"
            onClick={handleCancel}
            className="ps-btn-secondary rounded-lg px-4 py-2 text-xs font-medium"
          >
            {t("manualBridge.cancelTask")}
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!isResponseValid}
            className="ps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium disabled:opacity-45"
          >
            <Send className="h-3.5 w-3.5" />
            {t("manualBridge.submitJson")}
          </button>
        </div>
      </div>
    </div>
  );
}
