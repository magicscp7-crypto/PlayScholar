import {ReadingOption} from "../../shared/study/Stats";
import {ParserPresets} from "../../main-window/components/ParserPresets";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { loadAiStreamEnabled, saveAiStreamEnabled } from "../../shared/ai/llmClient";
import {
  DEFAULT_AI_SETTINGS,
  getAiSettings,
  saveAiSettings,
  type AiSettings,
  type SavedAiProfile,
} from "../../shared/ipc/documents";
import {
  ALL_PROBE_ANGLES,
  loadDynamicQuizSettings,
  saveDynamicQuizSettings,
  type DynamicModelSource,
  type DynamicQuizSettings,
  type DynamicReasoningEffort,
  type ProbeAngle,
} from "../../shared/ipc/dynamic";
import {
  CUSTOM_TTS_PRESETS,
  EDGE_VOICE_OPTIONS,
  hydrateVoiceSettingsFromDb,
  loadVoiceSettings,
  saveVoiceSettings,
  speakText,
  stopAllSpeech,
  type CustomTtsProtocol,
  type VoiceSettings,
} from "../../shared/audio/ttsEngine";
import {
  DEFAULT_AUDIO_DUCKING_CONFIG,
  getAudioDuckingConfig,
  saveAudioDuckingConfig,
  type AudioDuckingConfig,
} from "../../shared/ipc/audioDucking";
import { loadFsrsPrefs, saveFsrsPrefs, type FsrsUserPreferences } from "../../shared/fsrs/scheduler";
import { optimizeFsrsWeights, type FsrsOptimizationResult } from "../../shared/fsrs/optimizer";
import {
  exportFullBackupBase64,
  importFullBackupBase64,
  listDecks,
  listReviewLogsForOptimizer,
  resetStudyProgress,
} from "../../shared/ipc/db";
import {
  DEFAULT_FEEDBACK_SETTINGS,
  getFeedbackSettings,
  saveFeedbackSettings,
  type FeedbackSettings,
} from "../../shared/ipc/feedback";
import {
  getAutostartEnabled,
  getMcpBinaryPath,
  setAutostartEnabled,
} from "../../shared/ipc/overlay";
import {
  ankiConnectPing,
  ankiConnectPullDeck,
  ankiConnectPushDeck,
  DEFAULT_SYNC_SETTINGS,
  getSyncSettings,
  saveSyncSettings,
  testWebDavConnection,
  webDavPullBackup,
  webDavPushBackup,
  type SyncSettings,
} from "../../shared/ipc/sync";
import {
  STUDY_LANG_OPTIONS,
  loadStudyLanguagePrefs,
  saveStudyLanguagePrefs,
  type DualRevealOrder,
  type ReviewLanguageMode,
  type StudyLangCode,
  type StudyLanguagePrefs,
  type SupportVisibility,
} from "../../shared/preferences/studyLanguage";
import {
  SYSTEM_MONO_FONT_PRESETS,
  SYSTEM_UI_FONT_PRESETS,
  deleteFontPack,
  downloadFontPack,
  listFontPacks,
  loadFontSettings,
  saveFontSettings,
  type FontPackCatalog,
  type FontSettings,
} from "../../shared/preferences/fonts";
import type { DeckRecord } from "../../shared/types";
import { triggerBase64Download } from "../../shared/exporters/deckExporter";
import { testAiConnection } from "../../main-window/pipeline/aiPipeline";
import type { ProviderPresetMeta } from "../../shared/ai/aiConfigPresets";
import {
  loadThemeSettings,
  saveThemeSettings,
  subscribeThemeChanged,
  type OverlayStyleMode,
  type SaoVariant,
  type ThemeSettings,
} from "../../shared/preferences/theme";
import { getFallbackAppVersion, type AppRuntimeInfo } from "../../shared/updater/appUpdater";
import { SaoAiConfigPanel, type SaoAiTestResult } from "../components/SaoAiConfigPanel";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHoloPanel,
  SaoInput,
  SaoSectionTitle,
  SaoSelect,
  SaoTabs,
} from "../components/SaoPrimitives";
import { playSaoConfirm } from "../sound";

type SaoSettingsTab = "appearance" | "ai" | "voice" | "fsrs" | "system";

interface SaoSettingsPageProps {
  runtimeInfo?: AppRuntimeInfo;
  checkingUpdate?: boolean;
  hasAvailableUpdate?: boolean;
  availableVersion?: string | null;
  onCheckUpdates?: () => void;
}

export function SaoSettingsPage({
  runtimeInfo,
  checkingUpdate = false,
  hasAvailableUpdate = false,
  availableVersion = null,
  onCheckUpdates,
}: SaoSettingsPageProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");

  const [activeTab, setActiveTab] = useState<SaoSettingsTab>("ai");
  const [theme, setTheme] = useState<ThemeSettings>(() => loadThemeSettings());
  const [ai, setAi] = useState<AiSettings>(DEFAULT_AI_SETTINGS);
  const [streamEnabled, setStreamEnabled] = useState<boolean>(() => loadAiStreamEnabled());
  const [savedAiSnapshot, setSavedAiSnapshot] = useState("");
  const [dyn, setDyn] = useState<DynamicQuizSettings>(() => loadDynamicQuizSettings());
  const [voice, setVoice] = useState<VoiceSettings>(() => loadVoiceSettings());
  const [ducking, setDucking] = useState<AudioDuckingConfig>(DEFAULT_AUDIO_DUCKING_CONFIG);
  const [fsrs, setFsrs] = useState<FsrsUserPreferences>(() => loadFsrsPrefs());
  const [optResult, setOptResult] = useState<FsrsOptimizationResult | null>(null);
  const [optimizingFsrs, setOptimizingFsrs] = useState(false);
  const [sync, setSync] = useState<SyncSettings>(DEFAULT_SYNC_SETTINGS);
  const [feedback, setFeedback] = useState<FeedbackSettings>(DEFAULT_FEEDBACK_SETTINGS);
  const [studyLang, setStudyLang] = useState<StudyLanguagePrefs>(() => loadStudyLanguagePrefs());
  const [fonts, setFonts] = useState<FontSettings>(() => loadFontSettings());
  const [fontCatalog, setFontCatalog] = useState<FontPackCatalog>({ packs: [], customFiles: [] });
  const [downloadingFontId, setDownloadingFontId] = useState<string | null>(null);
  const [localDecks, setLocalDecks] = useState<DeckRecord[]>([]);
  const [ankiDecks, setAnkiDecks] = useState<string[]>([]);
  const [ankiSelectedDeck, setAnkiSelectedDeck] = useState("");
  const [ankiPushDeckId, setAnkiPushDeckId] = useState("");
  const [autostart, setAutostart] = useState(false);
  const [mcpPath, setMcpPath] = useState("playscholar-mcp.exe");
  const [newProfileName, setNewProfileName] = useState("");
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [testingText, setTestingText] = useState(false);
  const [textResult, setTextResult] = useState<SaoAiTestResult | null>(null);
  const [testingVision, setTestingVision] = useState(false);
  const [visionResult, setVisionResult] = useState<SaoAiTestResult | null>(null);
  const [testingVoice, setTestingVoice] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    void getAiSettings().then((loaded) => {
      setAi(loaded);
      setSavedAiSnapshot(JSON.stringify(loaded));
    });
    void hydrateVoiceSettingsFromDb().then(setVoice);
    void getAudioDuckingConfig().then(setDucking).catch(() => {});
    void getSyncSettings().then(setSync).catch(() => {});
    void getFeedbackSettings().then(setFeedback).catch(() => {});
    void listFontPacks().then(setFontCatalog).catch(() => {});
    void listDecks().then((d) => {
      setLocalDecks(d);
      if (d[0]) setAnkiPushDeckId(d[0].id);
    }).catch(() => {});
    void getAutostartEnabled().then(setAutostart).catch(() => {});
    void getMcpBinaryPath().then(setMcpPath).catch(() => {});
    let unsub: (() => void) | undefined;
    void subscribeThemeChanged(setTheme).then((fn) => {
      unsub = fn;
    });
    return () => unsub?.();
  }, []);

  const flashNotice = (msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => setStatusNotice(null), 2600);
  };

  const updateTheme = async (next: ThemeSettings) => {
    const saved = await saveThemeSettings(next);
    setTheme(saved);
  };

  const handleSaveAi = async () => {
    let next = { ...ai };
    if (next.activeProfileId) {
      next = {
        ...next,
        savedProfiles: (next.savedProfiles ?? []).map((p) =>
          p.id === next.activeProfileId
            ? {
                ...p,
                textBaseUrl: next.textBaseUrl.trim(),
                textApiKey: next.textApiKey,
                textModel: next.textModel.trim(),
                textReasoningEffort: next.textReasoningEffort || "default",
                visionSameAsText: next.visionSameAsText,
                visionBaseUrl: next.visionBaseUrl.trim(),
                visionApiKey: next.visionApiKey,
                visionModel: next.visionModel.trim(),
              }
            : p,
        ),
      };
    }
    const saved = await saveAiSettings(next);
    setAi(saved);
    setSavedAiSnapshot(JSON.stringify(saved));
    playSaoConfirm();
    flashNotice(isEn ? "AI configuration saved & activated." : "AI 模型配置已保存并生效。");
  };

  const handleApplyPreset = (preset: ProviderPresetMeta) => {
    setAi((prev) => ({
      ...prev,
      providerPreset: preset.id,
      activeProfileId: "",
      textBaseUrl: preset.id === "custom" ? prev.textBaseUrl : preset.textBaseUrl,
      textModel: preset.id === "custom" ? prev.textModel : preset.textModel,
      visionSameAsText: preset.visionSameAsText,
      visionBaseUrl: preset.id === "custom" ? prev.visionBaseUrl : preset.visionBaseUrl,
      visionModel: preset.id === "custom" ? prev.visionModel : preset.visionModel,
    }));
  };

  const handleSelectProfile = async (prof: SavedAiProfile) => {
    const next: AiSettings = {
      ...ai,
      providerPreset: "custom",
      activeProfileId: prof.id,
      textBaseUrl: prof.textBaseUrl,
      textApiKey: prof.textApiKey,
      textModel: prof.textModel,
      textReasoningEffort: prof.textReasoningEffort || "default",
      visionSameAsText: prof.visionSameAsText,
      visionBaseUrl: prof.visionBaseUrl,
      visionApiKey: prof.visionApiKey,
      visionModel: prof.visionModel,
    };
    const saved = await saveAiSettings(next);
    setAi(saved);
    setSavedAiSnapshot(JSON.stringify(saved));
    setProfileNotice(isEn ? `Switched to ${prof.name}` : `已切换至「${prof.name}」`);
    window.setTimeout(() => setProfileNotice(null), 2200);
  };

  const handleSaveAsNewProfile = async () => {
    const name = newProfileName.trim() || ai.textModel.trim() || `Profile ${(ai.savedProfiles?.length ?? 0) + 1}`;
    const newProf: SavedAiProfile = {
      id: `aiprof_${Date.now().toString(36)}`,
      name,
      textBaseUrl: ai.textBaseUrl.trim(),
      textApiKey: ai.textApiKey,
      textModel: ai.textModel.trim(),
      textReasoningEffort: ai.textReasoningEffort || "default",
      visionSameAsText: ai.visionSameAsText,
      visionBaseUrl: ai.visionBaseUrl.trim(),
      visionApiKey: ai.visionApiKey,
      visionModel: ai.visionModel.trim(),
    };
    const saved = await saveAiSettings({
      ...ai,
      providerPreset: "custom",
      activeProfileId: newProf.id,
      savedProfiles: [...(ai.savedProfiles ?? []), newProf],
    });
    setAi(saved);
    setSavedAiSnapshot(JSON.stringify(saved));
    setNewProfileName("");
    setProfileNotice(isEn ? `Saved "${name}"` : `已保存方案「${name}」`);
    window.setTimeout(() => setProfileNotice(null), 2400);
  };

  const handleDeleteProfile = async (id: string) => {
    const saved = await saveAiSettings({
      ...ai,
      activeProfileId: ai.activeProfileId === id ? "" : ai.activeProfileId,
      savedProfiles: (ai.savedProfiles ?? []).filter((p) => p.id !== id),
    });
    setAi(saved);
    setSavedAiSnapshot(JSON.stringify(saved));
  };

  const handleTestText = async () => {
    setTestingText(true);
    setTextResult(null);
    const res = await testAiConnection(ai.textBaseUrl, ai.textApiKey, ai.textModel, ai.textReasoningEffort);
    setTextResult(res);
    setTestingText(false);
  };

  const handleTestVision = async () => {
    setTestingVision(true);
    setVisionResult(null);
    const res = await testAiConnection(
      ai.visionSameAsText ? ai.textBaseUrl : ai.visionBaseUrl,
      ai.visionSameAsText ? ai.textApiKey : ai.visionApiKey,
      ai.visionSameAsText ? ai.textModel : ai.visionModel,
    );
    setVisionResult(res);
    setTestingVision(false);
  };

  const handleExportBackup = async () => {
    const b64 = await exportFullBackupBase64();
    const dateStr = new Date().toISOString().slice(0, 10);
    triggerBase64Download(b64, `playscholar-backup-${dateStr}.db`, "application/octet-stream");
    flashNotice(isEn ? "Database backup exported." : "全量数据库备份已导出。");
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    await importFullBackupBase64(btoa(bin));
    flashNotice(isEn ? "Backup restored. Reloading data..." : "备份已恢复，数据已刷新。");
  };

  return (
    <div className="sao-animate-enter mx-auto max-w-[1120px] space-y-5">
      <ReadingOption />
      <SaoHoloPanel className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-semibold" style={{ color: "var(--sao-text)" }}>
              {isEn ? "Models & Settings" : "系统核心与 AI 模型配置"}
            </h1>
          </div>
          {statusNotice && <SaoBadge tone="green">{statusNotice}</SaoBadge>}
        </div>

        <SaoTabs
          activeId={activeTab}
          onSelect={setActiveTab}
          items={[
            { id: "ai", label: isEn ? "AI Presets & Routing" : "AI 模型预设与路由" },
            { id: "appearance", label: isEn ? "Appearance & Theme" : "外观与主题" },
            { id: "voice", label: isEn ? "Voice & Audio" : "语音播报与音量压低" },
            { id: "fsrs", label: isEn ? "FSRS Engine" : "FSRS 记忆引擎" },
            { id: "system", label: isEn ? "Updates & Backup" : "版本更新与备份同步" },
          ]}
        />
      </SaoHoloPanel>

      {/* TAB 1: AI Presets & Routing */}
      {activeTab === "ai" && (
        <div className="space-y-5">
          <SaoAiConfigPanel
            settings={ai}
            dynSettings={dyn}
            dirty={savedAiSnapshot !== "" && JSON.stringify(ai) !== savedAiSnapshot}
            newProfileName={newProfileName}
            profileNotice={profileNotice}
            testingText={testingText}
            textResult={textResult}
            testingVision={testingVision}
            visionResult={visionResult}
            onChangeSettings={setAi}
            onApplyPreset={handleApplyPreset}
            onSaveSettings={() => void handleSaveAi()}
            onSelectSavedProfile={(p) => void handleSelectProfile(p)}
            onSaveAsNewProfile={() => void handleSaveAsNewProfile()}
            onDeleteSavedProfile={(id) => void handleDeleteProfile(id)}
            onChangeNewProfileName={setNewProfileName}
            onTestText={() => void handleTestText()}
            onTestVision={() => void handleTestVision()}
          />

          {/* Dynamic Real-Time Quiz Routing */}
          <SaoHoloPanel className="space-y-4 p-5">
            <SaoSectionTitle
              title={isEn ? "Dynamic Real-Time Quiz Routing & Buffer" : "动态实时变式出题路由与缓存"}
              subtitle={isEn ? "Configure which model generates live variant questions" : "指定动态变式题使用的模型来源与预生成缓存量"}
            />

            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ["main", isEn ? "Follow Main Text Model" : "跟随主文本模型"],
                  ["profile", isEn ? "Bind Saved Profile" : "指定已保存方案"],
                  ["custom", isEn ? "Custom Endpoint" : "独立自定义接口"],
                ] as [DynamicModelSource, string][]
              ).map(([src, lbl]) => (
                <SaoActionBtn
                  key={src}
                  size="sm"
                  variant={dyn.modelSource === src ? "gold" : "default"}
                  onClick={() => {
                    const next = { ...dyn, modelSource: src, useCustomModel: src === "custom" };
                    setDyn(next);
                    void saveDynamicQuizSettings(next);
                  }}
                >
                  {lbl}
                </SaoActionBtn>
              ))}
            </div>

            {dyn.modelSource === "profile" && (
              <SaoSelect
                value={dyn.selectedProfileId}
                onChange={(e) => {
                  const next = { ...dyn, selectedProfileId: e.target.value };
                  setDyn(next);
                  void saveDynamicQuizSettings(next);
                }}
                className="w-full max-w-md"
              >
                <option value="">{isEn ? "Select a saved profile..." : "选择一个已保存方案..."}</option>
                {(ai.savedProfiles ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.textModel})
                  </option>
                ))}
              </SaoSelect>
            )}

            {dyn.modelSource === "custom" && (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <SaoInput
                  value={dyn.customBaseUrl}
                  onChange={(e) => setDyn({ ...dyn, customBaseUrl: e.target.value })}
                  placeholder="Base URL"
                />
                <SaoInput
                  type="password"
                  value={dyn.customApiKey}
                  onChange={(e) => setDyn({ ...dyn, customApiKey: e.target.value })}
                  placeholder="API Key"
                />
                <div className="flex gap-2">
                  <SaoInput
                    value={dyn.customModel}
                    onChange={(e) => setDyn({ ...dyn, customModel: e.target.value })}
                    placeholder="Model ID"
                    className="flex-1"
                  />
                  <SaoActionBtn
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      void saveDynamicQuizSettings(dyn);
                      flashNotice(isEn ? "Dynamic quiz model saved." : "动态出题模型已保存。");
                    }}
                  >
                    {isEn ? "Save" : "保存"}
                  </SaoActionBtn>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-3">
              <div>
                <div className="mb-1 flex justify-between" style={{ color: "var(--sao-text-sub)" }}>
                  <span>{isEn ? "Target Buffer" : "目标预生成缓存"}</span>
                  <span className="font-mono">{dyn.targetBufferSize}</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={10}
                  value={dyn.targetBufferSize}
                  onChange={(e) => {
                    const next = { ...dyn, targetBufferSize: Number(e.target.value) };
                    setDyn(next);
                    void saveDynamicQuizSettings(next);
                  }}
                  className="w-full"
                />
              </div>

              <div>
                <div className="mb-1 flex justify-between" style={{ color: "var(--sao-text-sub)" }}>
                  <span>{isEn ? "Daily Limit" : "每日生成上限"}</span>
                  <span className="font-mono">{dyn.dailyGenerationLimit}</span>
                </div>
                <SaoInput
                  type="number"
                  min={0}
                  max={1000}
                  value={dyn.dailyGenerationLimit}
                  onChange={(e) => {
                    const next = { ...dyn, dailyGenerationLimit: Math.max(0, Number(e.target.value) || 0) };
                    setDyn(next);
                    void saveDynamicQuizSettings(next);
                  }}
                  className="w-full"
                />
              </div>

              <div>
                <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                  {isEn ? "Reasoning Effort" : "推理强度覆盖"}
                </label>
                <SaoSelect
                  value={dyn.reasoningEffort || "inherit"}
                  onChange={(e) => {
                    const next = { ...dyn, reasoningEffort: e.target.value as DynamicReasoningEffort };
                    setDyn(next);
                    void saveDynamicQuizSettings(next);
                  }}
                  className="w-full"
                >
                  <option value="inherit">{isEn ? "Inherit" : "继承主配置"}</option>
                  <option value="none">None</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </SaoSelect>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {ALL_PROBE_ANGLES.map((angle: ProbeAngle) => {
                const on = dyn.enabledAngles.includes(angle);
                return (
                  <SaoActionBtn
                    key={angle}
                    size="sm"
                    variant={on ? "primary" : "default"}
                    onClick={() => {
                      if (on && dyn.enabledAngles.length <= 1) return;
                      const nextAngles = on
                        ? dyn.enabledAngles.filter((a) => a !== angle)
                        : [...dyn.enabledAngles, angle];
                      const next = { ...dyn, enabledAngles: nextAngles };
                      setDyn(next);
                      void saveDynamicQuizSettings(next);
                    }}
                  >
                    {angle}
                  </SaoActionBtn>
                );
              })}
            </div>
          </SaoHoloPanel>

          {/* External Document Parser & Chunking */}
          <SaoHoloPanel className="space-y-3 p-5">
            <SaoSectionTitle
              title={isEn ? "External Document Parser & Chunking" : "外部文档解析器与切片步长"}
              subtitle={
                isEn
                  ? "Optional MinerU / Docling / OCR endpoint for scanned PDFs, and pages per audit batch"
                  : "可选接入 MinerU / Docling 等高精度 PDF 解析服务，以及每次 AI 盘点的分页切片大小"
              }
            />
            <ParserPresets value={ai} change={setAi}/>
            <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
              <div>
                <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                  {isEn ? "External Parser URL" : "外部解析接口 URL"}
                </label>
                <SaoInput
                  value={ai.externalParserUrl}
                  onChange={(e) => setAi({ ...ai, externalParserUrl: e.target.value })}
                  placeholder="https://mineru.net/api/..."
                  className="w-full"
                />
              </div>
              <div>
                <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                  {isEn ? "Parser API Key" : "解析服务 API Key"}
                </label>
                <SaoInput
                  type="password"
                  value={ai.externalParserApiKey}
                  onChange={(e) => setAi({ ...ai, externalParserApiKey: e.target.value })}
                  placeholder="Optional"
                  className="w-full"
                />
              </div>
              <div>
                <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                  {isEn ? "Pages per Chunk (4–20)" : "每批切片页数 (4–20)"}
                </label>
                <div className="flex gap-2">
                  <SaoInput
                    type="number"
                    min={4}
                    max={20}
                    value={ai.chunkSize}
                    onChange={(e) =>
                      setAi({ ...ai, chunkSize: Math.max(4, Math.min(20, Number(e.target.value) || 8)) })
                    }
                    className="flex-1 font-mono"
                  />
                  <SaoActionBtn size="sm" variant="primary" onClick={() => void handleSaveAi()}>
                    {isEn ? "Save" : "保存"}
                  </SaoActionBtn>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-xs" style={{ borderColor: "var(--sao-border)" }}>
              <div className="space-y-0.5">
                <div className="font-semibold" style={{ color: "var(--sao-text)" }}>
                  {isEn ? "SSE Streaming Output (Recommended)" : "启用流式输出（SSE，默认开启）"}
                </div>
                <div className="text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                  {isEn
                    ? "Prevents gateway timeouts on long batch/reasoning outputs and displays live character progress. Automatically falls back to non-streaming if unsupported."
                    : "兼容所有 OpenAI / Claude 接口，显著降低长输出/批量微课网关超时风险并实时显示已接收字数；若服务端不支持流式则自动无感回退非流式。"}
                </div>
              </div>
              <SaoActionBtn
                size="sm"
                variant={streamEnabled ? "primary" : "default"}
                onClick={() => {
                  const next = saveAiStreamEnabled(!streamEnabled);
                  setStreamEnabled(next);
                  setStatusNotice(
                    next
                      ? isEn
                        ? "Streaming output enabled."
                        : "已开启流式输出（SSE）。"
                      : isEn
                        ? "Streaming output disabled."
                        : "已关闭流式输出，改为一次性返回。",
                  );
                }}
              >
                {streamEnabled ? (isEn ? "Enabled" : "已开启") : isEn ? "Disabled" : "已关闭"}
              </SaoActionBtn>
            </div>
          </SaoHoloPanel>

          {/* Local MCP Binary Path */}
          <SaoHoloPanel className="space-y-2 p-5">
            <SaoSectionTitle
              title={isEn ? "Local MCP Server Binary" : "本地 MCP 服务路径"}
              subtitle={isEn ? "Connect Claude Desktop / Cursor / Antigravity directly to PlayScholar SQLite" : "供外部 AI 客户端直连本地牌组数据库"}
            />
            <div className="flex items-center gap-2">
              <SaoInput readOnly value={mcpPath} className="flex-1 font-mono" />
              <SaoActionBtn
                size="sm"
                onClick={() => {
                  void navigator.clipboard.writeText(mcpPath);
                  flashNotice(isEn ? "MCP path copied." : "MCP 路径已复制。");
                }}
              >
                {isEn ? "Copy" : "复制"}
              </SaoActionBtn>
            </div>
          </SaoHoloPanel>
        </div>
      )}

      {/* TAB 2: Appearance & Theme */}
      {activeTab === "appearance" && (
        <div className="space-y-5">
        <SaoHoloPanel className="space-y-5 p-5">
          <SaoSectionTitle
            title={isEn ? "Interface Theme" : "界面风格与外观"}
            subtitle={isEn ? "Switch freely between Sci-Fi Holographic and Classic Editorial" : "随时在「科幻全息」与「经典书房」界面之间切换"}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => void updateTheme({ ...theme, uiStyle: "sao" })}
              className="sao-glass-tile p-4 text-left"
              style={{
                borderColor: theme.uiStyle === "sao" ? "var(--sao-cyan)" : "var(--sao-border)",
              }}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold" style={{ color: "var(--sao-text)" }}>
                  {isEn ? "Sci-Fi Holographic" : "科幻全息"}
                </span>
                {theme.uiStyle === "sao" && <SaoBadge tone="cyan">{isEn ? "Active" : "当前启用"}</SaoBadge>}
              </div>
              <p className="mt-1 text-xs" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "Floating 3D spatial optical glass panels, perspective depth stage, and holographic overlay." : "立体 3D 悬浮光学玻璃面板、透视景深舞台与同步全息悬浮窗。"}
              </p>
            </button>

            <button
              type="button"
              onClick={() => void updateTheme({ ...theme, uiStyle: "classic" })}
              className="sao-glass-tile p-4 text-left"
              style={{
                borderColor: theme.uiStyle === "classic" ? "var(--sao-cyan)" : "var(--sao-border)",
              }}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold" style={{ color: "var(--sao-text)" }}>
                  {isEn ? "Classic Editorial" : "经典书房"}
                </span>
                {theme.uiStyle === "classic" && <SaoBadge tone="cyan">{isEn ? "Active" : "当前启用"}</SaoBadge>}
              </div>
              <p className="mt-1 text-xs" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "Return to the warm minimalist study layout with 3×3 palette matrix." : "切回沉静温暖的书房双栏布局与 3×3 配色矩阵。"}
              </p>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 border-t pt-4 md:grid-cols-3" style={{ borderColor: "var(--sao-border)" }}>
            <div className="space-y-2">
              <div className="text-xs font-medium" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "Color Mode" : "深浅模式"}
              </div>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["ordinal", isEn ? "Dark" : "深色"],
                    ["aincrad", isEn ? "Light" : "浅色"],
                  ] as [SaoVariant, string][]
                ).map(([v, lbl]) => (
                  <SaoActionBtn
                    key={v}
                    size="sm"
                    variant={theme.saoVariant === v ? "primary" : "default"}
                    onClick={() => void updateTheme({ ...theme, saoVariant: v })}
                  >
                    {lbl}
                  </SaoActionBtn>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "UI Sound Effects" : "界面交互音效"}
              </div>
              <SaoActionBtn
                size="sm"
                variant={theme.saoSoundEnabled ? "primary" : "default"}
                onClick={() => void updateTheme({ ...theme, saoSoundEnabled: !theme.saoSoundEnabled })}
              >
                {theme.saoSoundEnabled ? (isEn ? "Enabled" : "已开启") : isEn ? "Muted" : "已静音"}
              </SaoActionBtn>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "Overlay Appearance" : "悬浮窗风格"}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ["follow", isEn ? "Follow" : "跟随主界面"],
                    ["sao", isEn ? "Holographic" : "科幻全息"],
                    ["classic", isEn ? "Classic" : "经典"],
                  ] as [OverlayStyleMode, string][]
                ).map(([m, lbl]) => (
                  <SaoActionBtn
                    key={m}
                    size="sm"
                    variant={theme.overlayStyleMode === m ? "primary" : "default"}
                    onClick={() => void updateTheme({ ...theme, overlayStyleMode: m })}
                  >
                    {lbl}
                  </SaoActionBtn>
                ))}
              </div>
            </div>
          </div>
        </SaoHoloPanel>

        {/* Study Language & Bilingual Reveal */}
        <SaoHoloPanel className="space-y-4 p-5">
          <SaoSectionTitle
            title={isEn ? "Study Language & Bilingual Display" : "学习语种与双语显示顺序"}
            subtitle={
              isEn
                ? "Configure target language, support translation visibility, and overlay reveal order"
                : "配置全英文/外语课件的沉浸模式、中文辅助译文默认隐藏及悬浮窗展开顺序"
            }
          />
          <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "Review Mode" : "刷题语言模式"}
              </label>
              <SaoSelect
                value={studyLang.mode}
                onChange={(e) => {
                  const next = { ...studyLang, mode: e.target.value as ReviewLanguageMode };
                  setStudyLang(next);
                  void saveStudyLanguagePrefs(next);
                }}
                className="w-full"
              >
                <option value="monolingual">{isEn ? "Monolingual" : "单语模式"}</option>
                <option value="bilingual">{isEn ? "Bilingual (Target + Support)" : "双语对照（外语+译文）"}</option>
              </SaoSelect>
            </div>
            <div>
              <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "Target Language" : "目标考试语言"}
              </label>
              <SaoSelect
                value={studyLang.targetLang}
                onChange={(e) => {
                  const next = { ...studyLang, targetLang: e.target.value as StudyLangCode };
                  setStudyLang(next);
                  void saveStudyLanguagePrefs(next);
                }}
                className="w-full"
              >
                {STUDY_LANG_OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>{isEn ? o.nameEn : o.nameZh}</option>
                ))}
              </SaoSelect>
            </div>
            <div>
              <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "Support Translation" : "辅助译文显示"}
              </label>
              <SaoSelect
                value={studyLang.supportVisibility}
                onChange={(e) => {
                  const next = { ...studyLang, supportVisibility: e.target.value as SupportVisibility };
                  setStudyLang(next);
                  void saveStudyLanguagePrefs(next);
                }}
                className="w-full"
              >
                <option value="always_show">{isEn ? "Always Show" : "始终显示译文"}</option>
                <option value="hide_first">{isEn ? "Hide First (Click/Key to Reveal)" : "默认隐藏（按键展开）"}</option>
                <option value="force_hide">{isEn ? "Force Hide (Immersion)" : "纯外语沉浸（强制隐藏）"}</option>
              </SaoSelect>
            </div>
            <div>
              <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "Dual Reveal Order" : "双语展开顺序"}
              </label>
              <SaoSelect
                value={studyLang.dualRevealOrder}
                onChange={(e) => {
                  const next = { ...studyLang, dualRevealOrder: e.target.value as DualRevealOrder };
                  setStudyLang(next);
                  void saveStudyLanguagePrefs(next);
                }}
                className="w-full"
              >
                <option value="support_then_options">{isEn ? "Support -> Options" : "先译文 -> 再选项"}</option>
                <option value="options_then_support">{isEn ? "Options -> Support" : "先选项 -> 再译文"}</option>
                <option value="answer_then_support">{isEn ? "Answer -> Support" : "翻面后才显译文"}</option>
              </SaoSelect>
            </div>
          </div>
        </SaoHoloPanel>

        {/* Font Settings & Downloadable Font Packs */}
        <SaoHoloPanel className="space-y-4 p-5">
          <SaoSectionTitle
            title={isEn ? "Typography & Font Packs" : "字体设置与开源字体包"}
            subtitle={
              isEn
                ? "Customize UI & monospace fonts or download bundled crisp font packs"
                : "自定义正文字体与等宽代码/公式字体，或一键下载内置高清字体包"
            }
          />
          <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
            <div>
              <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "UI Font Family" : "界面正文字体"}
              </label>
              <SaoSelect
                value={fonts.uiFont.family}
                onChange={(e) => {
                  const fam = e.target.value;
                  const next: FontSettings = { ...fonts, uiFont: { kind: "system", family: fam } };
                  setFonts(next);
                  void saveFontSettings(next);
                }}
                className="w-full"
              >
                <option value="">{isEn ? "System Default" : "系统默认"}</option>
                {SYSTEM_UI_FONT_PRESETS.map((f) => (
                  <option key={f} value={f}>{f}</option>
                ))}
              </SaoSelect>
            </div>
            <div>
              <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "Monospace Font" : "等宽数字/代码字体"}
              </label>
              <SaoSelect
                value={fonts.monoFont.family}
                onChange={(e) => {
                  const fam = e.target.value;
                  const next: FontSettings = { ...fonts, monoFont: { kind: "system", family: fam } };
                  setFonts(next);
                  void saveFontSettings(next);
                }}
                className="w-full"
              >
                <option value="">{isEn ? "System Default" : "系统默认"}</option>
                {SYSTEM_MONO_FONT_PRESETS.map((f) => (
                  <option key={f} value={f}>{f}</option>
                ))}
              </SaoSelect>
            </div>
          </div>

          {fontCatalog.packs.length > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {fontCatalog.packs.map((pack) => (
                <div
                  key={pack.id}
                  className="flex items-center justify-between gap-2 border p-2.5 text-xs"
                  style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold" style={{ color: "var(--sao-text)" }}>{pack.name}</div>
                    <div className="text-[10px]" style={{ color: "var(--sao-text-muted)" }}>
                      {pack.role.toUpperCase()} · {(pack.sizeBytes / 1024 / 1024).toFixed(1)} MB
                    </div>
                  </div>
                  {pack.installed ? (
                    <div className="flex gap-1.5">
                      <SaoActionBtn
                        size="sm"
                        variant="primary"
                        onClick={() => {
                          const choice = { kind: "pack" as const, family: pack.family, packId: pack.id };
                          const next: FontSettings =
                            pack.role === "mono"
                              ? { ...fonts, monoFont: choice }
                              : { ...fonts, uiFont: choice };
                          setFonts(next);
                          void saveFontSettings(next);
                          flashNotice(isEn ? `Applied ${pack.name}` : `已应用字体「${pack.name}」`);
                        }}
                      >
                        {isEn ? "Apply" : "应用"}
                      </SaoActionBtn>
                      <SaoActionBtn
                        size="sm"
                        variant="danger"
                        onClick={async () => {
                          await deleteFontPack(pack.id);
                          setFontCatalog(await listFontPacks());
                        }}
                      >
                        {isEn ? "Remove" : "卸载"}
                      </SaoActionBtn>
                    </div>
                  ) : (
                    <SaoActionBtn
                      size="sm"
                      disabled={downloadingFontId === pack.id}
                      onClick={async () => {
                        setDownloadingFontId(pack.id);
                        try {
                          await downloadFontPack(pack.id);
                          setFontCatalog(await listFontPacks());
                          flashNotice(isEn ? `Downloaded ${pack.name}` : `字体包「${pack.name}」下载完成`);
                        } finally {
                          setDownloadingFontId(null);
                        }
                      }}
                    >
                      {downloadingFontId === pack.id ? (isEn ? "Downloading..." : "下载中...") : isEn ? "Download" : "下载"}
                    </SaoActionBtn>
                  )}
                </div>
              ))}
            </div>
          )}
        </SaoHoloPanel>
        </div>
      )}

      {/* TAB 3: Voice & Audio Ducking */}
      {activeTab === "voice" && (
        <SaoHoloPanel className="space-y-4 p-5">
          <SaoSectionTitle
            title={isEn ? "Voice Synthesis & Game Audio Ducking" : "语音播报与游戏音量自动压低"}
            right={
              <SaoActionBtn
                size="sm"
                variant="primary"
                disabled={testingVoice}
                onClick={async () => {
                  setTestingVoice(true);
                  saveVoiceSettings(voice);
                  stopAllSpeech();
                  await speakText("Link Start. PlayScholar neural study engine online.", voice);
                  setTestingVoice(false);
                }}
              >
                {testingVoice ? (isEn ? "Speaking..." : "播报中...") : isEn ? "Test Voice" : "试听语音"}
              </SaoActionBtn>
            }
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
            <div>
              <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "TTS Engine" : "语音引擎"}
              </label>
              <SaoSelect
                value={voice.engine}
                onChange={(e) => {
                  const next = { ...voice, engine: e.target.value as VoiceSettings["engine"] };
                  setVoice(next);
                  saveVoiceSettings(next);
                }}
                className="w-full"
              >
                <option value="edge">Edge-TTS Neural</option>
                <option value="system">System WebSpeech</option>
                <option value="custom">Custom TTS API</option>
              </SaoSelect>
            </div>
            <div>
              <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "Edge Voice" : "默认播报声线"}
              </label>
              <SaoSelect
                value={voice.edgeVoice}
                onChange={(e) => {
                  const next = { ...voice, edgeVoice: e.target.value };
                  setVoice(next);
                  saveVoiceSettings(next);
                }}
                className="w-full"
              >
                {EDGE_VOICE_OPTIONS.map((v) => (
                  <option key={v.value} value={v.value}>
                    {v.label}
                  </option>
                ))}
              </SaoSelect>
            </div>
            <div>
              <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? `Speech Rate (${voice.ratePercent >= 0 ? "+" : ""}${voice.ratePercent}%)` : `语速 (${voice.ratePercent >= 0 ? "+" : ""}${voice.ratePercent}%)`}
              </label>
              <input
                type="range"
                min={-30}
                max={60}
                step={5}
                value={voice.ratePercent}
                onChange={(e) => {
                  const next = { ...voice, ratePercent: Number(e.target.value) };
                  setVoice(next);
                  saveVoiceSettings(next);
                }}
                className="w-full"
              />
            </div>
          </div>

          {voice.engine === "custom" && (
            <div className="space-y-3 border-t pt-3 text-xs" style={{ borderColor: "var(--sao-border)" }}>
              <div className="flex flex-wrap gap-1.5">
                {CUSTOM_TTS_PRESETS.map((p) => (
                  <SaoActionBtn
                    key={p.id}
                    size="sm"
                    variant={voice.customProtocol === p.protocol && voice.customBaseUrl === p.baseUrl ? "primary" : "default"}
                    onClick={() => {
                      const next: VoiceSettings = {
                        ...voice,
                        customProtocol: p.protocol,
                        customBaseUrl: p.baseUrl,
                        customModel: p.model,
                        customVoice: p.voice,
                      };
                      setVoice(next);
                      saveVoiceSettings(next);
                    }}
                  >
                    {p.id}
                  </SaoActionBtn>
                ))}
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <SaoSelect
                  value={voice.customProtocol}
                  onChange={(e) => {
                    const next = { ...voice, customProtocol: e.target.value as CustomTtsProtocol };
                    setVoice(next);
                    saveVoiceSettings(next);
                  }}
                >
                  <option value="gpt_sovits">GPT-SoVITS</option>
                  <option value="fish_audio">Fish Audio</option>
                  <option value="openai">OpenAI /audio/speech</option>
                </SaoSelect>
                <SaoInput
                  value={voice.customBaseUrl}
                  onChange={(e) => {
                    const next = { ...voice, customBaseUrl: e.target.value };
                    setVoice(next);
                    saveVoiceSettings(next);
                  }}
                  placeholder="TTS Base URL"
                />
                <SaoInput
                  type="password"
                  value={voice.customApiKey}
                  onChange={(e) => {
                    const next = { ...voice, customApiKey: e.target.value };
                    setVoice(next);
                    saveVoiceSettings(next);
                  }}
                  placeholder="TTS API Key"
                />
                <SaoInput
                  value={voice.customVoice}
                  onChange={(e) => {
                    const next = { ...voice, customVoice: e.target.value };
                    setVoice(next);
                    saveVoiceSettings(next);
                  }}
                  placeholder="Voice / Reference ID"
                />
              </div>
            </div>
          )}

          {/* Voice Study Style, Auto-Advance & Shadowing */}
          <div className="space-y-3 border-t pt-3 text-xs" style={{ borderColor: "var(--sao-border)" }}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                  {isEn ? "Voice Study Mode" : "语音学习风格"}
                </label>
                <div className="flex gap-2">
                  <SaoActionBtn
                    size="sm"
                    variant={voice.voiceStyle === "quiz" ? "primary" : "default"}
                    onClick={() => {
                      const next: VoiceSettings = { ...voice, voiceStyle: "quiz" };
                      setVoice(next);
                      saveVoiceSettings(next);
                    }}
                  >
                    {isEn ? "Quiz Q&A" : "测验问答播报"}
                  </SaoActionBtn>
                  <SaoActionBtn
                    size="sm"
                    variant={voice.voiceStyle === "shadowing" ? "primary" : "default"}
                    onClick={() => {
                      const next: VoiceSettings = { ...voice, voiceStyle: "shadowing" };
                      setVoice(next);
                      saveVoiceSettings(next);
                    }}
                  >
                    {isEn ? "Shadowing Loop" : "影子跟读模式"}
                  </SaoActionBtn>
                </div>
              </div>

              <div>
                <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                  {isEn ? "Speech Language Filter" : "朗读语种筛选"}
                </label>
                <SaoSelect
                  value={voice.speechLangMode}
                  onChange={(e) => {
                    const next: VoiceSettings = {
                      ...voice,
                      speechLangMode: e.target.value as VoiceSettings["speechLangMode"],
                    };
                    setVoice(next);
                    saveVoiceSettings(next);
                  }}
                  className="w-full"
                >
                  <option value="both">{isEn ? "Bilingual (Auto)" : "中英混读（默认）"}</option>
                  <option value="en">{isEn ? "English Only" : "仅朗读英文"}</option>
                  <option value="zh">{isEn ? "Chinese Only" : "仅朗读中文"}</option>
                </SaoSelect>
              </div>
            </div>

            {voice.voiceStyle === "quiz" ? (
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={voice.autoAdvance}
                    onChange={(e) => {
                      const next = { ...voice, autoAdvance: e.target.checked };
                      setVoice(next);
                      saveVoiceSettings(next);
                    }}
                  />
                  <span>{isEn ? "Hands-free auto-advance after think pause" : "免手操作：思考倒计时后自动切下一题"}</span>
                </label>
                {voice.autoAdvance && (
                  <>
                    <label className="flex items-center gap-1.5">
                      <span style={{ color: "var(--sao-text-sub)" }}>{isEn ? "Pause (sec):" : "思考间隔(秒):"}</span>
                      <SaoInput
                        type="number"
                        min={2}
                        max={10}
                        value={voice.thinkPauseSec}
                        onChange={(e) => {
                          const next = { ...voice, thinkPauseSec: Math.max(2, Math.min(10, Number(e.target.value) || 4)) };
                          setVoice(next);
                          saveVoiceSettings(next);
                        }}
                        className="w-16 font-mono"
                      />
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={voice.autoGradeGood}
                        onChange={(e) => {
                          const next = { ...voice, autoGradeGood: e.target.checked };
                          setVoice(next);
                          saveVoiceSettings(next);
                        }}
                      />
                      <span>{isEn ? "Auto-grade Good" : "自动标为良好"}</span>
                    </label>
                  </>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                    {isEn ? "Normal Repeats" : "常速朗读次数"}
                  </label>
                  <SaoInput
                    type="number"
                    min={1}
                    max={3}
                    value={voice.shadowingNormalRepeats}
                    onChange={(e) => {
                      const next = { ...voice, shadowingNormalRepeats: Math.max(1, Math.min(3, Number(e.target.value) || 1)) };
                      setVoice(next);
                      saveVoiceSettings(next);
                    }}
                    className="w-full font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                    {isEn ? "Slow Repeats" : "慢速跟读次数"}
                  </label>
                  <SaoInput
                    type="number"
                    min={0}
                    max={3}
                    value={voice.shadowingSlowRepeats}
                    onChange={(e) => {
                      const next = { ...voice, shadowingSlowRepeats: Math.max(0, Math.min(3, Number(e.target.value) || 0)) };
                      setVoice(next);
                      saveVoiceSettings(next);
                    }}
                    className="w-full font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                    {isEn ? "Follow Pause (sec)" : "跟读停顿(秒)"}
                  </label>
                  <SaoInput
                    type="number"
                    min={2}
                    max={10}
                    value={voice.shadowingPauseSec}
                    onChange={(e) => {
                      const next = { ...voice, shadowingPauseSec: Math.max(2, Math.min(10, Number(e.target.value) || 3)) };
                      setVoice(next);
                      saveVoiceSettings(next);
                    }}
                    className="w-full font-mono"
                  />
                </div>
                <div className="flex flex-col justify-center gap-1.5">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={voice.shadowingSpeakTranslation}
                      onChange={(e) => {
                        const next = { ...voice, shadowingSpeakTranslation: e.target.checked };
                        setVoice(next);
                        saveVoiceSettings(next);
                      }}
                    />
                    <span>{isEn ? "Speak translation" : "播报中文释义"}</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={voice.shadowingLoopSingleCard}
                      onChange={(e) => {
                        const next = { ...voice, shadowingLoopSingleCard: e.target.checked };
                        setVoice(next);
                        saveVoiceSettings(next);
                      }}
                    />
                    <span>{isEn ? "Single-card loop" : "单卡循环跟读"}</span>
                  </label>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4 border-t pt-3 text-xs" style={{ borderColor: "var(--sao-border)" }}>
            <label className="flex cursor-pointer items-center gap-2" style={{ color: "var(--sao-text)" }}>
              <input
                type="checkbox"
                checked={ducking.enabled}
                onChange={(e) => {
                  const next = { ...ducking, enabled: e.target.checked };
                  setDucking(next);
                  void saveAudioDuckingConfig(next);
                }}
              />
              <span>{isEn ? "Auto-duck game volume while TTS speaks" : "语音播报时自动压低游戏音量"}</span>
            </label>
            {ducking.enabled && (
              <div className="flex items-center gap-2">
                <span style={{ color: "var(--sao-text-sub)" }}>
                  {isEn ? `Duck to ${Math.round(ducking.duckedVolume * 100)}%` : `压低至 ${Math.round(ducking.duckedVolume * 100)}%`}
                </span>
                <input
                  type="range"
                  min={0.05}
                  max={0.8}
                  step={0.05}
                  value={ducking.duckedVolume}
                  onChange={(e) => {
                    const next = { ...ducking, duckedVolume: Number(e.target.value) };
                    setDucking(next);
                    void saveAudioDuckingConfig(next);
                  }}
                  className="w-28"
                />
              </div>
            )}
          </div>
        </SaoHoloPanel>
      )}

      {/* TAB 4: FSRS */}
      {activeTab === "fsrs" && (
        <SaoHoloPanel className="space-y-4 p-5">
          <SaoSectionTitle
            title={isEn ? "FSRS-5 Memory Scheduler Parameters" : "FSRS-5 间隔重复引擎参数"}
            subtitle={isEn ? "Tune target retention, crunch retention, max interval, and personalized weights" : "调整目标记忆保留率、考前冲刺保留率、最大间隔天数与个性化权重优化"}
          />
          <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-3">
            <div>
              <div className="mb-1 flex justify-between" style={{ color: "var(--sao-text-sub)" }}>
                <span>{isEn ? "Target Retention" : "常规目标保留率"}</span>
                <span className="font-mono">{Math.round(fsrs.targetRetention * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.75}
                max={0.97}
                step={0.01}
                value={fsrs.targetRetention}
                onChange={(e) => {
                  const next = { ...fsrs, targetRetention: Number(e.target.value) };
                  setFsrs(next);
                  saveFsrsPrefs(next);
                }}
                className="w-full"
              />
            </div>
            <div>
              <div className="mb-1 flex justify-between" style={{ color: "var(--sao-text-sub)" }}>
                <span>{isEn ? "Crunch Retention" : "考前冲刺保留率"}</span>
                <span className="font-mono">{Math.round(fsrs.crunchRetention * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.85}
                max={0.99}
                step={0.01}
                value={fsrs.crunchRetention}
                onChange={(e) => {
                  const next = { ...fsrs, crunchRetention: Number(e.target.value) };
                  setFsrs(next);
                  saveFsrsPrefs(next);
                }}
                className="w-full"
              />
            </div>
            <div>
              <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "Maximum Interval (Days)" : "最大复习间隔（天）"}
              </label>
              <SaoInput
                type="number"
                min={30}
                max={36500}
                value={fsrs.maxIntervalDays}
                onChange={(e) => {
                  const next = { ...fsrs, maxIntervalDays: Math.max(30, Number(e.target.value) || 365) };
                  setFsrs(next);
                  saveFsrsPrefs(next);
                }}
                className="w-full font-mono"
              />
            </div>
          </div>

          {/* Personalized FSRS Weight Optimizer */}
          <div className="space-y-2 border-t pt-4 text-xs" style={{ borderColor: "var(--sao-border)" }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold" style={{ color: "var(--sao-text)" }}>
                  {isEn ? "Personalized FSRS Weight Optimizer" : "FSRS 个性化记忆权重优化器"}
                </div>
                <div className="text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                  {isEn
                    ? "Fit FSRS-5 parameters locally from your historical review logs."
                    : "根据你的本地复习日志离线拟合专属 FSRS-5 遗忘曲线权重。"}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <SaoActionBtn
                  size="sm"
                  variant="primary"
                  disabled={optimizingFsrs}
                  onClick={async () => {
                    setOptimizingFsrs(true);
                    try {
                      const logs = await listReviewLogsForOptimizer();
                      const res = optimizeFsrsWeights(logs);
                      setOptResult(res);
                      if (res.improved && !res.insufficientData) {
                        const next = { ...fsrs, customWeights: res.weights };
                        setFsrs(next);
                        saveFsrsPrefs(next);
                        flashNotice(isEn ? "Optimized FSRS weights applied!" : "已拟合应用个性化 FSRS 权重！");
                      }
                    } finally {
                      setOptimizingFsrs(false);
                    }
                  }}
                >
                  {optimizingFsrs ? (isEn ? "Optimizing..." : "拟合计算中...") : isEn ? "Optimize Weights" : "一键拟合优化"}
                </SaoActionBtn>
                {fsrs.customWeights && (
                  <SaoActionBtn
                    size="sm"
                    onClick={() => {
                      const next = { ...fsrs, customWeights: null };
                      setFsrs(next);
                      saveFsrsPrefs(next);
                      setOptResult(null);
                      flashNotice(isEn ? "Reset to default FSRS weights." : "已恢复默认 FSRS 权重。");
                    }}
                  >
                    {isEn ? "Reset Weights" : "恢复默认权重"}
                  </SaoActionBtn>
                )}
              </div>
            </div>
            {optResult && (
              <div className="border p-2.5 font-mono text-[11px]" style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}>
                {optResult.insufficientData
                  ? isEn
                    ? `Insufficient review logs (${optResult.sampleCount} / ${optResult.minRequiredSamples} required).`
                    : `有效复习样本不足（当前 ${optResult.sampleCount} / 需至少 ${optResult.minRequiredSamples} 条）。`
                  : isEn
                    ? `Samples: ${optResult.sampleCount} · LogLoss: ${optResult.baselineLogLoss.toFixed(4)} → ${optResult.optimizedLogLoss.toFixed(4)} (${optResult.elapsedMs}ms)`
                    : `样本数: ${optResult.sampleCount} · LogLoss: ${optResult.baselineLogLoss.toFixed(4)} → ${optResult.optimizedLogLoss.toFixed(4)} (${optResult.elapsedMs}ms)`}
              </div>
            )}
          </div>
        </SaoHoloPanel>
      )}

      {/* TAB 5: Version, Updates, Sync & Backup */}
      {activeTab === "system" && (
        <div className="space-y-5">
          <SaoHoloPanel accent="gold" className="space-y-3 p-5">
            <SaoSectionTitle
              title={`PlayScholar v${runtimeInfo?.version ?? getFallbackAppVersion()}`}
              subtitle={
                runtimeInfo && !runtimeInfo.canAutoUpdate
                  ? isEn
                    ? "Running in Dev / Workspace directory — startup auto-update prompts are suppressed."
                    : "当前运行于开发/工程目录，已自动屏蔽启动弹窗更新，仍可手动查询最新版本。"
                  : isEn
                    ? "Installed release build — signed automatic updates enabled."
                    : "正式安装版本，支持自动签名更新。"
              }
              right={
                <div className="flex items-center gap-2">
                  <SaoBadge tone={runtimeInfo?.canAutoUpdate ? "green" : "gold"}>
                    {runtimeInfo?.isDev
                      ? "DEV BUILD"
                      : runtimeInfo?.isWorkspaceOrPortable
                        ? "WORKSPACE / LOCAL"
                        : "RELEASE"}
                  </SaoBadge>
                  {onCheckUpdates && (
                    <SaoActionBtn size="sm" variant="gold" disabled={checkingUpdate} onClick={onCheckUpdates}>
                      {checkingUpdate
                        ? isEn
                          ? "Checking..."
                          : "检查中..."
                        : hasAvailableUpdate && availableVersion
                          ? isEn
                            ? `Update v${availableVersion}`
                            : `更新至 v${availableVersion}`
                          : isEn
                            ? "Check for Updates"
                            : "检查版本更新"}
                    </SaoActionBtn>
                  )}
                </div>
              }
            />
          </SaoHoloPanel>

          <SaoHoloPanel className="space-y-4 p-5">
            <SaoSectionTitle
              title={isEn ? "WebDAV Cloud Sync & Local Backup" : "WebDAV 云同步与本地数据库备份"}
            />
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <SaoInput
                value={sync.webdav.endpointUrl}
                onChange={(e) =>
                  setSync({ ...sync, webdav: { ...sync.webdav, endpointUrl: e.target.value } })
                }
                placeholder="WebDAV URL"
              />
              <SaoInput
                value={sync.webdav.username}
                onChange={(e) =>
                  setSync({ ...sync, webdav: { ...sync.webdav, username: e.target.value } })
                }
                placeholder={isEn ? "Username" : "用户名"}
              />
              <SaoInput
                type="password"
                value={sync.webdav.password}
                onChange={(e) =>
                  setSync({ ...sync, webdav: { ...sync.webdav, password: e.target.value } })
                }
                placeholder={isEn ? "App Password" : "应用密码"}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <SaoActionBtn
                size="sm"
                variant="primary"
                onClick={async () => {
                  await saveSyncSettings(sync);
                  const res = await testWebDavConnection(sync.webdav);
                  flashNotice(res.message || (res.ok ? (isEn ? "WebDAV connected." : "WebDAV 连通成功。") : "WebDAV error"));
                }}
              >
                {isEn ? "Save & Test WebDAV" : "保存并测试 WebDAV"}
              </SaoActionBtn>
              <SaoActionBtn
                size="sm"
                onClick={async () => {
                  await webDavPushBackup(sync.webdav);
                  flashNotice(isEn ? "Uploaded to WebDAV." : "已上传备份至 WebDAV。");
                }}
              >
                {isEn ? "Push Cloud" : "上传云端"}
              </SaoActionBtn>
              <SaoActionBtn
                size="sm"
                onClick={async () => {
                  await webDavPullBackup(sync.webdav);
                  flashNotice(isEn ? "Pulled from WebDAV." : "已从云端拉取恢复。");
                }}
              >
                {isEn ? "Pull Cloud" : "拉取恢复"}
              </SaoActionBtn>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t pt-4" style={{ borderColor: "var(--sao-border)" }}>
              <SaoActionBtn size="sm" variant="primary" onClick={() => void handleExportBackup()}>
                {isEn ? "Export .db Backup" : "导出全量备份 (.db)"}
              </SaoActionBtn>
              <label className="sao-action-btn h-7 cursor-pointer px-2.5 text-[11px]">
                <span>{isEn ? "Import .db Backup" : "导入恢复备份"}</span>
                <input type="file" accept=".db,.sqlite" className="hidden" onChange={(e) => void handleImportBackup(e)} />
              </label>
              <SaoActionBtn
                size="sm"
                onClick={async () => {
                  const next = await setAutostartEnabled(!autostart);
                  setAutostart(next);
                }}
              >
                {autostart ? (isEn ? "Autostart: ON" : "开机自启：已开启") : isEn ? "Autostart: OFF" : "开机自启：已关闭"}
              </SaoActionBtn>
              {!confirmReset ? (
                <SaoActionBtn size="sm" variant="danger" onClick={() => setConfirmReset(true)}>
                  {isEn ? "Reset Study Progress" : "重置学习进度"}
                </SaoActionBtn>
              ) : (
                <SaoActionBtn
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    await resetStudyProgress();
                    setConfirmReset(false);
                    flashNotice(isEn ? "Study progress reset." : "学习进度已重置。");
                  }}
                >
                  {isEn ? "Confirm Reset!" : "确认重置！"}
                </SaoActionBtn>
              )}
            </div>
          </SaoHoloPanel>

          {/* AnkiConnect Sync */}
          <SaoHoloPanel className="space-y-3 p-5">
            <SaoSectionTitle
              title={isEn ? "AnkiConnect Two-Way Sync" : "AnkiConnect 本地双向同步"}
              subtitle={isEn ? "Pull or push decks directly with a running Anki desktop instance" : "与本地运行中的 Anki（需安装 AnkiConnect 插件 2055492159）互通牌组"}
            />
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <SaoInput
                value={sync.ankiConnect.url}
                onChange={(e) =>
                  setSync({ ...sync, ankiConnect: { ...sync.ankiConnect, url: e.target.value } })
                }
                placeholder="http://127.0.0.1:8765"
              />
              <SaoInput
                type="password"
                value={sync.ankiConnect.apiKey}
                onChange={(e) =>
                  setSync({ ...sync, ankiConnect: { ...sync.ankiConnect, apiKey: e.target.value } })
                }
                placeholder={isEn ? "API Key (optional)" : "API Key（默认留空）"}
              />
              <SaoActionBtn
                size="sm"
                variant="primary"
                onClick={async () => {
                  await saveSyncSettings(sync);
                  const res = await ankiConnectPing(sync.ankiConnect.url, sync.ankiConnect.apiKey);
                  if (res.ok) {
                    setAnkiDecks(res.decks);
                    if (res.decks[0] && !ankiSelectedDeck) setAnkiSelectedDeck(res.decks[0]);
                    flashNotice(isEn ? `AnkiConnect v${res.version} (${res.decks.length} decks)` : `已连接 AnkiConnect v${res.version}（${res.decks.length} 个牌组）`);
                  } else {
                    flashNotice(res.error || "AnkiConnect ping failed");
                  }
                }}
              >
                {isEn ? "Connect & List Decks" : "连接并读取 Anki 牌组"}
              </SaoActionBtn>
            </div>

            {ankiDecks.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-t pt-3 text-xs" style={{ borderColor: "var(--sao-border)" }}>
                <SaoSelect value={ankiSelectedDeck} onChange={(e) => setAnkiSelectedDeck(e.target.value)} className="min-w-[180px]">
                  {ankiDecks.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </SaoSelect>
                <SaoActionBtn
                  size="sm"
                  onClick={async () => {
                    if (!ankiSelectedDeck) return;
                    const res = await ankiConnectPullDeck({
                      url: sync.ankiConnect.url,
                      apiKey: sync.ankiConnect.apiKey,
                      ankiDeckName: ankiSelectedDeck,
                      targetDeckName: ankiSelectedDeck,
                    });
                    flashNotice(isEn ? `Pulled ${res.imported} cards from Anki.` : `已从 Anki 拉取 ${res.imported} 张卡片。`);
                  }}
                >
                  {isEn ? "Pull into PlayScholar" : "拉取到 PlayScholar"}
                </SaoActionBtn>
                <SaoSelect value={ankiPushDeckId} onChange={(e) => setAnkiPushDeckId(e.target.value)} className="min-w-[180px]">
                  {localDecks.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </SaoSelect>
                <SaoActionBtn
                  size="sm"
                  onClick={async () => {
                    if (!ankiPushDeckId || !ankiSelectedDeck) return;
                    const res = await ankiConnectPushDeck({
                      url: sync.ankiConnect.url,
                      apiKey: sync.ankiConnect.apiKey,
                      deckId: ankiPushDeckId,
                      ankiDeckName: ankiSelectedDeck,
                    });
                    flashNotice(isEn ? `Pushed ${res.added} cards to Anki.` : `已推送 ${res.added} 张卡片到 Anki。`);
                  }}
                >
                  {isEn ? "Push to Anki" : "推送到 Anki"}
                </SaoActionBtn>
              </div>
            )}
          </SaoHoloPanel>

          {/* Post-Match Session Report & Feedback */}
          <SaoHoloPanel className="space-y-3 p-5">
            <SaoSectionTitle
              title={isEn ? "Post-Match Session Report & Feedback" : "游戏结束后战报与震动反馈"}
              subtitle={isEn ? "Show a study summary popup after exiting a bound game" : "退出绑定游戏后自动弹出本局刷题战报总结"}
            />
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={feedback.sessionReportEnabled}
                  onChange={(e) => {
                    const next = { ...feedback, sessionReportEnabled: e.target.checked };
                    setFeedback(next);
                    void saveFeedbackSettings(next);
                  }}
                />
                <span>{isEn ? "Enable post-match summary popup" : "开启退出游戏后的战报总结弹窗"}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={feedback.gamepadRumbleEnabled}
                  onChange={(e) => {
                    const next = { ...feedback, gamepadRumbleEnabled: e.target.checked };
                    setFeedback(next);
                    void saveFeedbackSettings(next);
                  }}
                />
                <span>{isEn ? "Enable gamepad haptic rumble" : "开启手柄答题震动反馈"}</span>
              </label>
              <label className="flex items-center gap-2">
                <span style={{ color: "var(--sao-text-sub)" }}>{isEn ? "Min cards for report:" : "触发战报最少题数:"}</span>
                <SaoInput
                  type="number"
                  min={1}
                  max={50}
                  value={feedback.minCardsForReport}
                  onChange={(e) => {
                    const next = { ...feedback, minCardsForReport: Math.max(1, Number(e.target.value) || 3) };
                    setFeedback(next);
                    void saveFeedbackSettings(next);
                  }}
                  className="w-20 font-mono"
                />
              </label>
            </div>
          </SaoHoloPanel>
        </div>
      )}
    </div>
  );
}
