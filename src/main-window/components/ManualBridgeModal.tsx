import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Image as ImageIcon,
  Send,
  X,
} from "lucide-react";
import {
  registerManualBridgeHandler,
  type ManualBridgeRequest,
} from "../pipeline/manualBridge";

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
  const [queue, setQueue] = useState<PendingBridgeRequest[]>([]);
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [responseText, setResponseText] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const queueRef = useRef<PendingBridgeRequest[]>([]);
  queueRef.current = queue;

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
  }, [active]);

  const handleCopyPrompt = useCallback(async () => {
    if (!active) return;
    try {
      await navigator.clipboard?.writeText(active.req.promptText);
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
      setValidationError("粘贴内容必须包含完整的 JSON 对象（需同时包含 { 和 }）。");
      return;
    }
    if (active.req.validate) {
      try {
        active.req.validate(trimmed);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setValidationError(`JSON 格式或字段校验失败：${msg}`);
        return;
      }
    }
    setQueue((prev) => prev.slice(1));
    active.resolve(trimmed);
  }, [active, responseText]);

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
                className="rounded-md border px-2 py-0.5 text-xs"
                style={{
                  backgroundColor: "var(--ps-raised)",
                  borderColor: "var(--ps-hairline-strong)",
                  color: "var(--ps-text-secondary)",
                }}
              >
                {active.req.promptText.length} 字符
              </span>
              {copied && (
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-300">
                  <Check className="h-3 w-3" />
                  已复制提示词
                </span>
              )}
              {queue.length > 1 && (
                <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-xs text-amber-300">
                  队列剩余 {queue.length} 项
                </span>
              )}
            </div>
            <p className="mt-1 text-xs" style={{ color: "var(--ps-text-secondary)" }}>
              请将提示词粘贴至 ChatGPT / Claude / Gemini / DeepSeek 网页端或桌面端，然后将返回的 JSON 粘贴到下方。
            </p>
            {/第\s*\d+\/\d+\s*批/.test(active.req.title) && (
              <p className="mt-1 text-[11px] font-medium" style={{ color: "var(--ps-accent)" }}>
                📌 当前为分批任务：提交本批 JSON 后，会自动弹出下一批提示词。
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleCancel}
            className="ps-btn-secondary rounded-lg p-1.5"
            aria-label="关闭弹窗"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {active.req.hasImages && (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              <ImageIcon className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              <span>
                本批提示词包含原页截图信息。若目标 AI 网页端/桌面端支持上传图片，建议同步附上对应课件页截图以提升识别准确度。
              </span>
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
                <span>{showPreview ? "收起提示词预览" : "展开提示词预览"}</span>
              </button>
              <button
                type="button"
                onClick={handleCopyPrompt}
                className="ps-btn-secondary inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium"
              >
                <ClipboardCopy className="h-3.5 w-3.5" />
                复制提示词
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
              粘贴 AI 返回的 JSON 结果
            </label>
            <textarea
              id="manual-bridge-response"
              value={responseText}
              onChange={(e) => {
                setResponseText(e.target.value);
                if (validationError) setValidationError(null);
              }}
              placeholder="在此粘贴 ChatGPT / Claude / Gemini / DeepSeek 返回的 JSON 文本（包含 { ... }）..."
              rows={9}
              className="w-full rounded-lg border px-3.5 py-2.5 font-mono text-xs focus:outline-none"
              style={{
                backgroundColor: "var(--ps-page)",
                borderColor: "var(--ps-hairline-strong)",
                color: "var(--ps-text)",
              }}
            />
            {showInvalidHint && (
              <div className="mt-2 flex items-center gap-1.5 text-xs text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                <span>
                  {validationError ?? "内容尚未包含合法 JSON 边界（需包含 { 与 }）。"}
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
            取消任务
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!isResponseValid}
            className="ps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium disabled:opacity-45"
          >
            <Send className="h-3.5 w-3.5" />
            确认提交 JSON
          </button>
        </div>
      </div>
    </div>
  );
}
