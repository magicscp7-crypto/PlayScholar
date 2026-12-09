import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  installAppUpdate,
  setSkippedUpdateVersion,
  type AvailableUpdateInfo,
  type UpdateDownloadProgress,
} from "../../shared/updater/appUpdater";
import { playSaoAlert } from "../sound";
import { SaoHealthBar } from "./SaoPrimitives";
import { SaoSystemAlert } from "./SaoSystemAlert";

const GITHUB_RELEASES_URL =
  "https://github.com/magicscp7-crypto/PlayScholar/releases/latest";

interface SaoUpdateModalProps {
  info: AvailableUpdateInfo;
  canAutoUpdate: boolean;
  onClose: () => void;
}

export function SaoUpdateModal({ info, canAutoUpdate, onClose }: SaoUpdateModalProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateDownloadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    playSaoAlert();
  }, []);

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

  return (
    <SaoSystemAlert
      title={`PlayScholar v${info.version}`}
      subtitle={`v${info.currentVersion} → v${info.version}`}
      confirmLabel={
        installing
          ? isEn
            ? "Syncing..."
            : "同步更新中..."
          : isEn
            ? "Update & Relaunch"
            : "更新并重启"
      }
      cancelLabel={isEn ? "Close" : "稍后"}
      confirmDisabled={installing}
      hideConfirm={!canAutoUpdate}
      onConfirm={() => void handleInstall()}
      onCancel={() => {
        if (!installing) onClose();
      }}
      extraFooter={
        <button
          type="button"
          disabled={installing}
          onClick={() => {
            setSkippedUpdateVersion(info.version);
            onClose();
          }}
          className="underline opacity-80 transition hover:opacity-100 disabled:opacity-40"
        >
          {isEn ? "Skip this build" : "忽略此版本"}
        </button>
      }
    >
      <div
        className="max-h-48 overflow-y-auto border p-3 whitespace-pre-wrap"
        style={{
          borderColor: "var(--sao-border)",
          backgroundColor: "var(--sao-panel-elevated)",
          color: "var(--sao-text)",
        }}
      >
        {info.body?.trim()
          ? info.body.trim()
          : isEn
            ? "Includes system optimizations, bug fixes, and stability improvements."
            : "包含系统优化、问题修复与稳定性升级。"}
      </div>

      {!canAutoUpdate && (
        <div
          className="mt-3 border px-3 py-2.5 text-[11px]"
          style={{
            borderColor: "var(--sao-gold)",
            backgroundColor: "var(--sao-gold-soft)",
            color: "var(--sao-gold-bright)",
          }}
        >
          <div>
            {isEn
              ? "Development / Workspace directory detected. One-click installer will not overwrite this local executable."
              : "检测到当前运行于开发/工程目录，自动安装不会覆盖当前目录的 exe，请重新构建或手动下载安装包。"}
          </div>
          <a
            href={GITHUB_RELEASES_URL}
            target="_blank"
            rel="noreferrer"
            className="mt-1 inline-block font-semibold underline"
          >
            {isEn ? "Open GitHub Releases" : "前往 GitHub Releases 下载"}
          </a>
        </div>
      )}

      {installing && (
        <div className="mt-4 space-y-2">
          <div className="flex items-center justify-between font-mono text-[11px]">
            <span style={{ color: "var(--sao-cyan)" }}>
              {progress?.stage === "installing"
                ? isEn
                  ? "Verifying signature & installing..."
                  : "正在校验签名并部署更新..."
                : isEn
                  ? "Downloading signed update..."
                  : "正在下载签名更新包..."}
            </span>
            <span style={{ color: "var(--sao-gold-bright)" }}>
              {progress?.percent != null ? `${progress.percent}%` : "..."}
            </span>
          </div>
          <SaoHealthBar percent={progress?.percent ?? 22} tone="cyan" />
        </div>
      )}

      {error && (
        <div
          className="mt-3 border px-3 py-2 text-[11px]"
          style={{
            borderColor: "var(--sao-red)",
            backgroundColor: "var(--sao-red-soft)",
            color: "var(--sao-red)",
          }}
        >
          {error}
        </div>
      )}
    </SaoSystemAlert>
  );
}
