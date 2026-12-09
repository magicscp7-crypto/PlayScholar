import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUpCircle, Download, ExternalLink, Loader2, RefreshCw, X } from "lucide-react";
import {
  installAppUpdate,
  setSkippedUpdateVersion,
  type AvailableUpdateInfo,
  type UpdateDownloadProgress,
} from "../../shared/updater/appUpdater";

const GITHUB_RELEASES_URL =
  "https://github.com/magicscp7-crypto/PlayScholar/releases/latest";

interface UpdateModalProps {
  info: AvailableUpdateInfo;
  canAutoUpdate?: boolean;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function UpdateModal({ info, canAutoUpdate = true, onClose }: UpdateModalProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateDownloadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleInstall = async () => {
    setInstalling(true);
    setError(null);
    try {
      await installAppUpdate(info.update, (p) => setProgress(p));
    } catch (err) {
      setInstalling(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSkip = () => {
    setSkippedUpdateVersion(info.version);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
      <div
        className="w-full max-w-lg rounded-2xl border p-6 shadow-2xl"
        style={{
          backgroundColor: "var(--ps-card)",
          borderColor: "var(--ps-hairline-strong)",
          color: "var(--ps-text)",
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              style={{
                backgroundColor: "var(--ps-accent-soft)",
                color: "var(--ps-accent)",
              }}
            >
              <ArrowUpCircle className="h-5 w-5" />
            </div>
            <div>
              <div
                className="text-[11px] font-medium uppercase tracking-wider"
                style={{ color: "var(--ps-accent)" }}
              >
                {isEn ? "New Version Available" : "发现新版本"}
              </div>
              <h2 className="text-base font-semibold" style={{ color: "var(--ps-text)" }}>
                PlayScholar v{info.version}
              </h2>
              <p className="mt-0.5 font-mono text-[11px] tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
                v{info.currentVersion} → v{info.version}
              </p>
            </div>
          </div>

          {!installing && (
            <button
              type="button"
              onClick={onClose}
              aria-label={isEn ? "Close" : "关闭"}
              className="rounded-lg p-1 text-[var(--ps-text-muted)] transition hover:bg-[var(--ps-raised)] hover:text-[var(--ps-text)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div
          className="mt-4 max-h-52 overflow-y-auto rounded-xl border p-3.5 text-xs leading-relaxed whitespace-pre-wrap"
          style={{
            backgroundColor: "var(--ps-raised)",
            borderColor: "var(--ps-hairline)",
            color: "var(--ps-text-secondary)",
          }}
        >
          {info.body?.trim()
            ? info.body.trim()
            : isEn
              ? "Includes new improvements, bug fixes, and stability enhancements."
              : "包含最新功能优化、问题修复与稳定性提升。"}
        </div>

        {installing && (
          <div className="mt-4 space-y-2">
            <div className="flex items-center justify-between text-xs tabular-nums">
              <span className="flex items-center gap-1.5" style={{ color: "var(--ps-text)" }}>
                <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: "var(--ps-accent)" }} />
                {progress?.stage === "installing"
                  ? isEn
                    ? "Verifying signature & installing update..."
                    : "正在校验签名并安装更新，即将自动重启..."
                  : isEn
                    ? "Downloading signed update package..."
                    : "正在下载签名安装包..."}
              </span>
              <span className="font-mono" style={{ color: "var(--ps-text-muted)" }}>
                {progress?.percent != null
                  ? `${progress.percent}%`
                  : progress
                    ? formatBytes(progress.downloadedBytes)
                    : "..."}
              </span>
            </div>
            <div
              className="h-1.5 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: "var(--ps-raised)" }}
            >
              <div
                className="h-full rounded-full transition-all duration-200"
                style={{
                  width: `${progress?.percent ?? 18}%`,
                  backgroundColor: "var(--ps-accent)",
                }}
              />
            </div>
          </div>
        )}

        {error && (
          <div
            className="mt-3 rounded-xl border px-3 py-2 text-xs leading-relaxed"
            style={{
              backgroundColor: "color-mix(in srgb, var(--ps-negative) 12%, transparent)",
              borderColor: "color-mix(in srgb, var(--ps-negative) 35%, transparent)",
              color: "var(--ps-negative)",
            }}
          >
            <div>
              {isEn ? "Auto-update failed: " : "自动更新失败："}
              {error}
            </div>
            <a
              href={GITHUB_RELEASES_URL}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-flex items-center gap-1 font-medium underline"
            >
              <span>{isEn ? "Download manually from GitHub Releases" : "前往 GitHub Releases 手动下载"}</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        )}

        {!canAutoUpdate && (
          <div
            className="mt-3 rounded-xl border px-3 py-2 text-xs leading-relaxed"
            style={{
              backgroundColor: "var(--ps-warning-soft)",
              borderColor: "color-mix(in srgb, var(--ps-warning) 40%, transparent)",
              color: "var(--ps-warning)",
            }}
          >
            <div>
              {isEn
                ? "You are running from a development or workspace directory. Automatic installation will not overwrite this local executable."
                : "当前运行于开发/工程目录，一键安装会将新版写入系统安装目录而不会覆盖当前目录的 exe，请重新构建或手动下载安装包。"}
            </div>
            <a
              href={GITHUB_RELEASES_URL}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-flex items-center gap-1 font-medium underline"
            >
              <span>{isEn ? "Open GitHub Releases" : "前往 GitHub Releases 查看"}</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={installing}
            onClick={handleSkip}
            className="rounded-lg px-2 py-1 text-xs transition hover:underline disabled:opacity-40"
            style={{ color: "var(--ps-text-muted)" }}
          >
            {isEn ? "Skip this version" : "忽略此版本"}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={installing}
              onClick={onClose}
              className="ps-btn-secondary rounded-lg px-3 py-1.5 text-xs disabled:opacity-40"
            >
              {isEn ? "Later" : "稍后提醒"}
            </button>
            {canAutoUpdate ? (
              <button
                type="button"
                disabled={installing}
                onClick={() => void handleInstall()}
                className="ps-btn-primary flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-medium disabled:opacity-60"
              >
                {installing ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>
                  {installing
                    ? isEn
                      ? "Updating..."
                      : "更新中..."
                    : isEn
                      ? "Update & Restart"
                      : "一键更新并重启"}
                </span>
              </button>
            ) : (
              <a
                href={GITHUB_RELEASES_URL}
                target="_blank"
                rel="noreferrer"
                className="ps-btn-primary flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-medium"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>{isEn ? "GitHub Releases" : "前往 Releases"}</span>
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
