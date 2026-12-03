import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CheckCircle2,
  Cpu,
  Headphones,
  PlugZap,
  Plus,
  Save,
  Trash2,
  Upload,
  Volume2,
  XCircle,
} from "lucide-react";
import {
  CUSTOM_TTS_PRESETS,
  EDGE_VOICE_OPTIONS,
  getLastTtsError,
  importVoiceReferenceFile,
  listSystemVoices,
  loadVoiceSettings,
  removeVoiceReferenceFile,
  saveVoiceSettings,
  speakText,
  stopAllSpeech,
  type CustomTtsProtocol,
  type CustomVoiceProfile,
  type SpeechLangMode,
  type TtsEngineKind,
  type VoiceSettings,
} from "../../shared/audio/ttsEngine";
import {
  DEFAULT_AI_SETTINGS,
  getAiSettings,
  saveAiSettings,
  type AiSettings,
  type ReasoningEffort,
  type SavedAiProfile,
} from "../../shared/ipc/documents";
import {
  getAutostartEnabled,
  getMcpBinaryPath,
  setAutostartEnabled,
} from "../../shared/ipc/overlay";
import { exportFullBackupBase64, importFullBackupBase64 } from "../../shared/ipc/db";
import { triggerBase64Download } from "../../shared/exporters/deckExporter";
import { loadFsrsPrefs, saveFsrsPrefs, type FsrsUserPreferences } from "../../shared/fsrs/scheduler";
import {
  STUDY_LANG_OPTIONS,
  getStudyLangMeta,
  loadStudyLanguagePrefs,
  saveStudyLanguagePrefs,
  subscribeStudyLanguagePrefsChanged,
  type DualRevealOrder,
  type ReviewLanguageMode,
  type StudyLangCode,
  type StudyLanguagePrefs,
  type SupportVisibility,
} from "../../shared/ipc/overlay";
import { testAiConnection } from "../pipeline/aiPipeline";
import {
  ALL_PROBE_ANGLES,
  loadDynamicQuizSettings,
  saveDynamicQuizSettings,
  type DynamicModelSource,
  type DynamicQuizSettings,
  type DynamicReasoningEffort,
  type ProbeAngle,
} from "../../shared/ipc/dynamic";
import { getProbeAngleLabel } from "../../shared/dynamic/masteryEngine";

interface ProviderPreset {
  id: string;
  label: string;
  textBaseUrl: string;
  textModel: string;
  visionSameAsText: boolean;
  visionBaseUrl: string;
  visionModel: string;
}

const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "deepseek",
    label: "DeepSeek + 通义视觉",
    textBaseUrl: "https://api.deepseek.com/v1",
    textModel: "deepseek-chat",
    visionSameAsText: false,
    visionBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    visionModel: "qwen-vl-plus",
  },
  {
    id: "qwen",
    label: "通义千问 DashScope",
    textBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    textModel: "qwen-plus",
    visionSameAsText: false,
    visionBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    visionModel: "qwen-vl-plus",
  },
  {
    id: "gemini",
    label: "Google Gemini (OpenAI 兼容)",
    textBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    textModel: "gemini-2.5-flash",
    visionSameAsText: true,
    visionBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    visionModel: "gemini-2.5-flash",
  },
  {
    id: "siliconflow",
    label: "硅基流动 SiliconFlow",
    textBaseUrl: "https://api.siliconflow.cn/v1",
    textModel: "deepseek-ai/DeepSeek-V3",
    visionSameAsText: false,
    visionBaseUrl: "https://api.siliconflow.cn/v1",
    visionModel: "Qwen/Qwen2.5-VL-72B-Instruct",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    textBaseUrl: "https://openrouter.ai/api/v1",
    textModel: "google/gemini-2.5-flash",
    visionSameAsText: true,
    visionBaseUrl: "https://openrouter.ai/api/v1",
    visionModel: "google/gemini-2.5-flash",
  },
  {
    id: "ollama",
    label: "本地 Ollama",
    textBaseUrl: "http://127.0.0.1:11434/v1",
    textModel: "qwen2.5:7b",
    visionSameAsText: false,
    visionBaseUrl: "http://127.0.0.1:11434/v1",
    visionModel: "qwen2.5vl:7b",
  },
  {
    id: "manual_bridge",
    label: "手动桥接（桌面端 / 网页端 AI）",
    textBaseUrl: "manual://bridge",
    textModel: "manual-bridge",
    visionSameAsText: true,
    visionBaseUrl: "manual://bridge",
    visionModel: "manual-bridge",
  },
];

interface SettingsPageProps {
  scrollToSection?: string | null;
  onScrolledToSection?: () => void;
}

export function SettingsPage({
  scrollToSection,
  onScrolledToSection,
}: SettingsPageProps = {}) {
  const { i18n } = useTranslation();
  const isZh = i18n.language === "zh-CN";

  useEffect(() => {
    if (!scrollToSection) return;
    const timer = window.setTimeout(() => {
      const el = document.getElementById(scrollToSection);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      onScrolledToSection?.();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [scrollToSection, onScrolledToSection]);

  const [settings, setSettings] = useState<AiSettings>(DEFAULT_AI_SETTINGS);
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(() => loadVoiceSettings());
  const [langPrefs, setLangPrefs] = useState<StudyLanguagePrefs>(() => loadStudyLanguagePrefs());
  const [testingVoice, setTestingVoice] = useState(false);
  const [lastVoiceEngine, setLastVoiceEngine] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [autostartEnabled, setAutostartEnabledState] = useState(false);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const [mcpBinaryPath, setMcpBinaryPath] = useState("playscholar-mcp.exe");

  useEffect(() => {
    void getAutostartEnabled().then(setAutostartEnabledState).catch(() => {});
  }, []);
  const [mcpCopied, setMcpCopied] = useState(false);
  const [fsrsPrefs, setFsrsPrefs] = useState<FsrsUserPreferences>(() => loadFsrsPrefs());
  const [dynSettings, setDynSettings] = useState<DynamicQuizSettings>(() =>
    loadDynamicQuizSettings(),
  );
  const [dynSavedNotice, setDynSavedNotice] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [testingText, setTestingText] = useState(false);
  const [textResult, setTextResult] = useState<{ ok: boolean; latencyMs: number; message: string } | null>(null);
  const [testingVision, setTestingVision] = useState(false);
  const [visionResult, setVisionResult] = useState<{ ok: boolean; latencyMs: number; message: string } | null>(null);
  const [lastVoiceError, setLastVoiceError] = useState<string | null>(null);
  const [systemVoices, setSystemVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [newVoiceName, setNewVoiceName] = useState("");
  const [newVoiceRefText, setNewVoiceRefText] = useState("");
  const [newVoiceRefLang, setNewVoiceRefLang] = useState<"ja" | "zh" | "en">("ja");
  const [newVoiceRemoteId, setNewVoiceRemoteId] = useState("");
  const [importingVoice, setImportingVoice] = useState(false);

  useEffect(() => {
    void getAiSettings().then(setSettings);
    void getMcpBinaryPath().then(setMcpBinaryPath);
    const loadVoices = () => setSystemVoices(listSystemVoices());
    loadVoices();
    const synth = typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null;
    if (synth) {
      synth.addEventListener?.("voiceschanged", loadVoices);
    }
    let cancelled = false;
    let unlistenLangPrefs: (() => void) | undefined;
    void subscribeStudyLanguagePrefsChanged((val) => {
      if (!cancelled) setLangPrefs(val);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenLangPrefs = fn;
    });
    return () => {
      cancelled = true;
      synth?.removeEventListener?.("voiceschanged", loadVoices);
      unlistenLangPrefs?.();
    };
  }, []);

  const updateVoiceSettings = (next: VoiceSettings) => {
    setVoiceSettings(next);
    saveVoiceSettings(next);
  };

  const handleImportVoiceAudio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportingVoice(true);
    try {
      const id = `voice_${Date.now()}`;
      const savedPath = await importVoiceReferenceFile(file, id);
      const displayName =
        newVoiceName.trim() || file.name.replace(/\.(wav|mp3|flac|ogg|m4a)$/i, "");
      const profile: CustomVoiceProfile = {
        id,
        name: displayName,
        protocol: voiceSettings.customProtocol,
        refAudioPath: savedPath,
        refAudioName: file.name,
        refText: newVoiceRefText.trim(),
        refLang: newVoiceRefLang,
        remoteVoiceId: newVoiceRemoteId.trim() || undefined,
      };
      const next: VoiceSettings = {
        ...voiceSettings,
        engine: "custom",
        voiceProfiles: [...voiceSettings.voiceProfiles, profile],
        activeVoiceProfileId: profile.id,
      };
      updateVoiceSettings(next);
      setNewVoiceName("");
      setNewVoiceRefText("");
      setNewVoiceRemoteId("");
    } catch (err) {
      setLastVoiceError(err instanceof Error ? err.message : String(err));
    } finally {
      setImportingVoice(false);
      e.target.value = "";
    }
  };

  const handleAddCloudVoiceProfile = () => {
    const name = newVoiceName.trim();
    const remoteId = newVoiceRemoteId.trim();
    if (!name || !remoteId) return;
    const profile: CustomVoiceProfile = {
      id: `voice_${Date.now()}`,
      name,
      protocol: voiceSettings.customProtocol,
      remoteVoiceId: remoteId,
      refLang: newVoiceRefLang,
    };
    const next: VoiceSettings = {
      ...voiceSettings,
      engine: "custom",
      voiceProfiles: [...voiceSettings.voiceProfiles, profile],
      activeVoiceProfileId: profile.id,
    };
    updateVoiceSettings(next);
    setNewVoiceName("");
    setNewVoiceRemoteId("");
  };

  const handleDeleteVoiceProfile = async (profile: CustomVoiceProfile) => {
    await removeVoiceReferenceFile(profile.refAudioPath);
    const remaining = voiceSettings.voiceProfiles.filter((p) => p.id !== profile.id);
    updateVoiceSettings({
      ...voiceSettings,
      voiceProfiles: remaining,
      activeVoiceProfileId:
        voiceSettings.activeVoiceProfileId === profile.id
          ? (remaining[0]?.id ?? "")
          : voiceSettings.activeVoiceProfileId,
    });
  };

  const applyPreset = (preset: ProviderPreset) => {
    setSettings((prev) => ({
      ...prev,
      providerPreset: preset.id,
      activeProfileId: "",
      textBaseUrl: preset.textBaseUrl,
      textModel: preset.textModel,
      visionSameAsText: preset.visionSameAsText,
      visionBaseUrl: preset.visionBaseUrl,
      visionModel: preset.visionModel,
    }));
  };

  const handleSelectSavedProfile = async (profile: SavedAiProfile) => {
    const next: AiSettings = {
      ...settings,
      providerPreset: "custom",
      activeProfileId: profile.id,
      textBaseUrl: profile.textBaseUrl,
      textApiKey: profile.textApiKey,
      textModel: profile.textModel,
      textReasoningEffort: profile.textReasoningEffort || "default",
      visionSameAsText: profile.visionSameAsText,
      visionBaseUrl: profile.visionBaseUrl,
      visionApiKey: profile.visionApiKey,
      visionModel: profile.visionModel,
    };
    const saved = await saveAiSettings(next);
    setSettings(saved);
    setProfileNotice(isZh ? `已切换至方案「${profile.name}」` : `Switched to "${profile.name}"`);
    window.setTimeout(() => setProfileNotice(null), 2200);
  };

  const handleSaveAsNewProfile = async () => {
    const name =
      newProfileName.trim() ||
      settings.textModel.trim() ||
      (isZh ? `自定义方案 ${(settings.savedProfiles?.length ?? 0) + 1}` : `Profile ${(settings.savedProfiles?.length ?? 0) + 1}`);
    const newProfile: SavedAiProfile = {
      id: `aiprof_${Date.now().toString(36)}`,
      name,
      textBaseUrl: settings.textBaseUrl.trim(),
      textApiKey: settings.textApiKey,
      textModel: settings.textModel.trim(),
      textReasoningEffort: settings.textReasoningEffort || "default",
      visionSameAsText: settings.visionSameAsText,
      visionBaseUrl: settings.visionBaseUrl.trim(),
      visionApiKey: settings.visionApiKey,
      visionModel: settings.visionModel.trim(),
    };
    const next: AiSettings = {
      ...settings,
      providerPreset: "custom",
      activeProfileId: newProfile.id,
      savedProfiles: [...(settings.savedProfiles ?? []), newProfile],
    };
    const saved = await saveAiSettings(next);
    setSettings(saved);
    setNewProfileName("");
    setProfileNotice(isZh ? `已保存新方案「${name}」` : `Saved profile "${name}"`);
    window.setTimeout(() => setProfileNotice(null), 2400);
  };

  const handleDeleteSavedProfile = async (profileId: string) => {
    const remaining = (settings.savedProfiles ?? []).filter((p) => p.id !== profileId);
    const next: AiSettings = {
      ...settings,
      activeProfileId: settings.activeProfileId === profileId ? "" : settings.activeProfileId,
      savedProfiles: remaining,
    };
    const saved = await saveAiSettings(next);
    setSettings(saved);
  };

  const handleNewBlankCustom = () => {
    setSettings((prev) => ({
      ...prev,
      providerPreset: "custom",
      activeProfileId: "",
      textBaseUrl: "",
      textApiKey: "",
      textModel: "",
      textReasoningEffort: "default",
    }));
  };

  const handleSave = async () => {
    let nextSettings = { ...settings };
    // If an existing saved profile is active, keep it in sync when saving
    if (nextSettings.activeProfileId) {
      nextSettings = {
        ...nextSettings,
        savedProfiles: (nextSettings.savedProfiles ?? []).map((p) =>
          p.id === nextSettings.activeProfileId
            ? {
                ...p,
                textBaseUrl: nextSettings.textBaseUrl.trim(),
                textApiKey: nextSettings.textApiKey,
                textModel: nextSettings.textModel.trim(),
                textReasoningEffort: nextSettings.textReasoningEffort || "default",
                visionSameAsText: nextSettings.visionSameAsText,
                visionBaseUrl: nextSettings.visionBaseUrl.trim(),
                visionApiKey: nextSettings.visionApiKey,
                visionModel: nextSettings.visionModel.trim(),
              }
            : p,
        ),
      };
    }
    const saved = await saveAiSettings(nextSettings);
    setSettings(saved);
    saveVoiceSettings(voiceSettings);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2200);
  };

  const handleTestVoice = async () => {
    setTestingVoice(true);
    setLastVoiceError(null);
    saveVoiceSettings(voiceSettings);
    stopAllSpeech();
    const used = await speakText(
      "A **Distributed System** is a collection of independent computers that appears to the user as a single coherent system.\n中文：分布式系统是指在用户看来表现为单一连贯系统的独立计算机集合。",
      voiceSettings,
    );
    setLastVoiceEngine(used);
    setLastVoiceError(getLastTtsError());
    setTestingVoice(false);
  };

  const handleTestText = async () => {
    setTestingText(true);
    setTextResult(null);
    const res = await testAiConnection(
      settings.textBaseUrl,
      settings.textApiKey,
      settings.textModel,
      settings.textReasoningEffort,
    );
    setTextResult(res);
    setTestingText(false);
  };

  const handleTestVision = async () => {
    setTestingVision(true);
    setVisionResult(null);
    const base = settings.visionSameAsText ? settings.textBaseUrl : settings.visionBaseUrl;
    const key = settings.visionSameAsText ? settings.textApiKey : settings.visionApiKey;
    const model = settings.visionSameAsText ? settings.textModel : settings.visionModel;
    const res = await testAiConnection(base, key, model);
    setVisionResult(res);
    setTestingVision(false);
  };

  return (
    <div className="space-y-6">
      <header className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Cpu className="h-5 w-5 text-indigo-400" />
            <h1 className="text-xl font-semibold text-white">
              {isZh ? "BYOK AI 模型与解析配置中心" : "BYOK AI Provider & Pipeline Settings"}
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-zinc-400">
            {isZh
              ? "纯本地存储 API Key，支持普通文字页走低成本文本模型、公式/扫描页自动走多模态视觉模型。"
              : "API keys are stored locally in SQLite. Plain text slides route to the text model; formula/scanned slides route to the vision model."}
          </p>
        </div>
        <button
          onClick={() => void handleSave()}
          className="flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-400"
        >
          <Save className="h-3.5 w-3.5" />
          <span>{isZh ? "保存配置" : "Save Settings"}</span>
        </button>
      </header>

      {savedNotice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
          {isZh ? "AI 模型配置已保存到本地数据库！" : "AI settings saved locally!"}
        </div>
      )}

      {/* Windows Autostart & Tray Startup */}
      <section className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-sm font-medium text-zinc-100">
              <span>{isZh ? "开机自启动（静默驻留系统托盘）" : "Launch at Windows Startup"}</span>
              <span
                className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                  autostartEnabled
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                    : "border-zinc-700 bg-zinc-800/80 text-zinc-400"
                }`}
              >
                {autostartEnabled ? (isZh ? "已开启" : "ON") : isZh ? "未开启" : "OFF"}
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              {isZh
                ? "开机自动启动当前 PlayScholar.exe 并隐藏主窗口到右下角系统托盘，玩游戏时自动检测进程并唤醒悬浮窗。"
                : "Starts PlayScholar automatically on login, minimized to the system tray."}
            </p>
          </div>
          <button
            type="button"
            disabled={autostartBusy}
            onClick={async () => {
              setAutostartBusy(true);
              try {
                const next = await setAutostartEnabled(!autostartEnabled);
                setAutostartEnabledState(next);
              } finally {
                setAutostartBusy(false);
              }
            }}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              autostartEnabled
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                : "border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-indigo-500/60 hover:text-white"
            }`}
          >
            {autostartEnabled
              ? isZh
                ? "关闭开机自启"
                : "Disable Autostart"
              : isZh
                ? "开启开机自启"
                : "Enable Autostart"}
          </button>
        </div>
      </section>

      {/* Study Language Mode: Monolingual vs Bilingual Preferences */}
      <section className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-medium text-zinc-100">
              <span>{isZh ? "学习语言模式（单语 / 双语偏好）" : "Study Language Mode (Mono / Bilingual)"}</span>
              <span
                className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                  langPrefs.mode === "bilingual"
                    ? "border-indigo-400/40 bg-indigo-500/15 text-indigo-200"
                    : "border-zinc-700 bg-zinc-800/80 text-zinc-300"
                }`}
              >
                {langPrefs.mode === "bilingual"
                  ? isZh
                    ? `双语 · ${getStudyLangMeta(langPrefs.targetLang).shortZh}/${getStudyLangMeta(langPrefs.supportLang).shortZh}`
                    : `Bilingual · ${getStudyLangMeta(langPrefs.targetLang).shortEn}/${getStudyLangMeta(langPrefs.supportLang).shortEn}`
                  : isZh
                    ? "单语模式"
                    : "Monolingual"}
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              {isZh
                ? "单语复习时悬浮窗自动隐藏译文开关，保持界面精简；双语学习（支持英/日/韩/德/法/西/中任意组合）时可配置「先隐译文」、考场沉浸隐藏及与「先隐选项」同开时的展开顺序，并同步生效于 AI 制卡。"
                : "Monolingual mode hides the translation toggle for a cleaner HUD. Bilingual mode supports any target/support language pair with hide-first reveal, exam immersion, dual-toggle ordering, and AI card-gen alignment."}
            </p>
          </div>

          <div className="flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-xs">
            {(
              [
                ["monolingual", isZh ? "单语复习" : "Monolingual"],
                ["bilingual", isZh ? "双语学习" : "Bilingual"],
              ] as [ReviewLanguageMode, string][]
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  const next = { ...langPrefs, mode: m };
                  setLangPrefs(next);
                  void saveStudyLanguagePrefs(next).then(setLangPrefs);
                }}
                className={`rounded-md px-3 py-1.5 font-medium transition ${
                  langPrefs.mode === m
                    ? "bg-indigo-500/25 text-indigo-100 ring-1 ring-indigo-400/40"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {langPrefs.mode === "bilingual" && (
          <div className="grid grid-cols-1 gap-3 border-t border-zinc-800/80 pt-3 text-xs md:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                {isZh ? "目标语（题目/考场主语言）" : "Target / Exam Language"}
              </label>
              <select
                value={langPrefs.targetLang}
                onChange={(e) => {
                  const next = { ...langPrefs, targetLang: e.target.value as StudyLangCode };
                  setLangPrefs(next);
                  void saveStudyLanguagePrefs(next).then(setLangPrefs);
                }}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-zinc-100"
              >
                {STUDY_LANG_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {isZh ? opt.nameZh : opt.nameEn}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                {isZh ? "母语 / 辅助译文语言" : "Support / Translation Language"}
              </label>
              <select
                value={langPrefs.supportLang}
                onChange={(e) => {
                  const next = { ...langPrefs, supportLang: e.target.value as StudyLangCode };
                  setLangPrefs(next);
                  void saveStudyLanguagePrefs(next).then(setLangPrefs);
                }}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-zinc-100"
              >
                {STUDY_LANG_OPTIONS.filter(
                  (opt) => opt.code === "other" || opt.code !== langPrefs.targetLang,
                ).map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {isZh ? opt.nameZh : opt.nameEn}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                {isZh ? "辅助译文显示策略" : "Support Translation Visibility"}
              </label>
              <select
                value={langPrefs.supportVisibility}
                onChange={(e) => {
                  const next = {
                    ...langPrefs,
                    supportVisibility: e.target.value as SupportVisibility,
                  };
                  setLangPrefs(next);
                  void saveStudyLanguagePrefs(next).then(setLangPrefs);
                }}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-zinc-100"
              >
                <option value="hide_first">
                  {isZh
                    ? `先隐${getStudyLangMeta(langPrefs.supportLang).shortZh}（点击/确认后再显）`
                    : `Hide ${getStudyLangMeta(langPrefs.supportLang).shortEn} First`}
                </option>
                <option value="always_show">
                  {isZh ? "始终显示双语（悬浮窗可随时切先隐）" : "Always Show Both"}
                </option>
                <option value="force_hide">
                  {isZh
                    ? `考场沉浸（全程隐藏${getStudyLangMeta(langPrefs.supportLang).shortZh}含解析）`
                    : `Immersion (Force Hide ${getStudyLangMeta(langPrefs.supportLang).shortEn})`}
                </option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                {isZh ? "与「先隐选项」同开时的展开顺序" : "Order with Hide Options"}
              </label>
              <select
                value={langPrefs.dualRevealOrder}
                onChange={(e) => {
                  const next = {
                    ...langPrefs,
                    dualRevealOrder: e.target.value as DualRevealOrder,
                  };
                  setLangPrefs(next);
                  void saveStudyLanguagePrefs(next).then(setLangPrefs);
                }}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-zinc-100"
              >
                <option value="support_then_options">
                  {isZh ? "先显译文 → 再显选项（保住主动回忆）" : "Translation → Options"}
                </option>
                <option value="options_then_support">
                  {isZh ? "先显目标语选项 → 再显译文（沉浸优先）" : "Target Options → Translation"}
                </option>
              </select>
            </div>
          </div>
        )}
      </section>

      {/* Saved Custom AI Profiles + Non-Destructive Template Fill */}
      <section
        className="space-y-3 rounded-xl border p-4"
        style={{
          borderColor: "var(--ps-hairline)",
          backgroundColor: "var(--ps-card)",
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold" style={{ color: "var(--ps-text)" }}>
              {isZh ? "我的模型配置方案" : "Saved AI Profiles"}
            </div>
            <p className="mt-0.5 text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
              {isZh
                ? "可自由保存多套自定义接口、Key、模型与推理强度；点击切换不会互相覆盖。"
                : "Save multiple custom endpoints, keys, models, and reasoning effort levels without overwriting each other."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value=""
              onChange={(e) => {
                const preset = PROVIDER_PRESETS.find((p) => p.id === e.target.value);
                if (preset) applyPreset(preset);
              }}
              className="h-7 rounded-md border px-2 text-[11px] focus:outline-none"
              style={{
                borderColor: "var(--ps-hairline-strong)",
                backgroundColor: "var(--ps-raised)",
                color: "var(--ps-text-secondary)",
              }}
            >
              <option value="">
                {isZh ? "从厂商模板填入 URL/模型…" : "Fill URL/model from template…"}
              </option>
              {PROVIDER_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleNewBlankCustom}
              className="ps-btn-secondary h-7 rounded-md px-2.5 text-[11px]"
            >
              {isZh ? "新建空白自定义" : "New custom"}
            </button>
          </div>
        </div>

        {/* Saved Profiles List */}
        {(settings.savedProfiles?.length ?? 0) > 0 && (
          <div className="flex flex-wrap gap-2">
            {settings.savedProfiles.map((prof) => {
              const active = settings.activeProfileId === prof.id;
              return (
                <div
                  key={prof.id}
                  className="inline-flex items-center overflow-hidden rounded-md border text-xs transition"
                  style={{
                    borderColor: active ? "var(--ps-accent)" : "var(--ps-hairline-strong)",
                    backgroundColor: active ? "var(--ps-accent-soft)" : "var(--ps-raised)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => void handleSelectSavedProfile(prof)}
                    className="flex items-center gap-1.5 px-2.5 py-1 text-left"
                    style={{
                      color: "var(--ps-text)",
                      fontWeight: active ? 600 : 400,
                    }}
                  >
                    <span>{prof.name}</span>
                    <span
                      className="font-mono text-[10px]"
                      style={{ color: "var(--ps-text-muted)" }}
                    >
                      {prof.textModel}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteSavedProfile(prof.id)}
                    aria-label={isZh ? "删除方案" : "Delete profile"}
                    className="px-1.5 py-1 hover:opacity-80"
                    style={{ color: "var(--ps-text-muted)" }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Save current editor as a new named profile */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <input
            type="text"
            value={newProfileName}
            onChange={(e) => setNewProfileName(e.target.value)}
            placeholder={
              isZh
                ? "输入新方案名称（如：Gemini 刷题 / DeepSeek 深度思考）"
                : "New profile name (e.g. Gemini Flash / DeepSeek)"
            }
            className="h-7 min-w-[220px] flex-1 rounded-md border px-2.5 text-xs focus:outline-none"
            style={{
              borderColor: "var(--ps-hairline-strong)",
              backgroundColor: "var(--ps-raised)",
              color: "var(--ps-text)",
            }}
          />
          <button
            type="button"
            onClick={() => void handleSaveAsNewProfile()}
            className="ps-btn-secondary flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium"
          >
            <Plus className="h-3 w-3" />
            <span>{isZh ? "另存为新方案" : "Save as new profile"}</span>
          </button>
          {profileNotice && (
            <span className="text-[11px]" style={{ color: "var(--ps-positive)" }}>
              {profileNotice}
            </span>
          )}
        </div>
      </section>

      {(settings.providerPreset === "manual_bridge" ||
        settings.textBaseUrl.startsWith("manual://")) && (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-3 text-xs text-zinc-200">
          <div className="font-medium text-indigo-300">
            {isZh ? "已启用「手动桥接模式」（零 API Key · 兼容桌面端与网页端 AI）" : "Manual Bridge Mode Active"}
          </div>
          <p className="mt-1 text-[11px] text-zinc-300">
            {isZh
              ? "点击核对表的「① 全量逐页盘点」「② 反向审计」「③ S-D 分级」「④ 深度制卡」时，PlayScholar 会弹出提示词窗口，点击「复制提示词」即可粘贴到 Claude Desktop / Codex / Antigravity / ChatGPT / DeepSeek 网页端，再把返回的 JSON 贴回弹窗即可。"
              : "Running Audit / Card Gen will copy the prompt to your clipboard so you can paste into any Desktop or Web AI and paste the JSON response back."}
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-5">
        {/* Text Model Card */}
        <div className="space-y-3 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-white">
              {isZh ? "文本模型（普通页盘点 + 双轨制卡）" : "Text Model (Inventory & Card Gen)"}
            </h2>
            <button
              disabled={testingText}
              onClick={() => void handleTestText()}
              className="flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-200 hover:border-indigo-500 disabled:opacity-50"
            >
              <PlugZap className="h-3 w-3 text-indigo-400" />
              <span>{testingText ? "Testing..." : isZh ? "测试连通性" : "Test"}</span>
            </button>
          </div>

          <div className="space-y-2.5">
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">Base URL (OpenAI 兼容)</label>
              <input
                value={settings.textBaseUrl}
                onChange={(e) => setSettings({ ...settings, textBaseUrl: e.target.value })}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">API Key</label>
              <input
                type="password"
                value={settings.textApiKey}
                onChange={(e) => setSettings({ ...settings, textApiKey: e.target.value })}
                placeholder="sk-..."
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">Model ID</label>
              <input
                value={settings.textModel}
                onChange={(e) => setSettings({ ...settings, textModel: e.target.value })}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                {isZh ? "推理强度 (Reasoning Effort)" : "Reasoning Effort"}
              </label>
              <select
                value={settings.textReasoningEffort || "default"}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    textReasoningEffort: e.target.value as ReasoningEffort,
                  })
                }
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
              >
                <option value="default">
                  {isZh ? "默认（不传参，使用模型原生默认）" : "Default (omit parameter)"}
                </option>
                <option value="none">{isZh ? "关闭思考 (none)" : "None (disable thinking)"}</option>
                <option value="low">{isZh ? "低 (low)" : "Low"}</option>
                <option value="medium">{isZh ? "中 (medium)" : "Medium"}</option>
                <option value="high">{isZh ? "高 (high)" : "High"}</option>
              </select>
            </div>
          </div>

          {textResult && (
            <div
              className={`flex items-center gap-2 rounded-lg p-2 text-[11px] ${
                textResult.ok
                  ? "bg-emerald-500/10 text-emerald-300"
                  : "bg-rose-500/10 text-rose-300"
              }`}
            >
              {textResult.ok ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <XCircle className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="truncate">
                {textResult.ok ? `OK (${textResult.latencyMs}ms)` : textResult.message}
              </span>
            </div>
          )}
        </div>

        {/* Vision Model Card */}
        <div className="space-y-3 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-white">
              {isZh ? "视觉模型（公式/图表/扫描页重扫）" : "Vision Model (Formulas / Scans)"}
            </h2>
            <button
              disabled={testingVision}
              onClick={() => void handleTestVision()}
              className="flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-200 hover:border-indigo-500 disabled:opacity-50"
            >
              <PlugZap className="h-3 w-3 text-indigo-400" />
              <span>{testingVision ? "Testing..." : isZh ? "测试连通性" : "Test"}</span>
            </button>
          </div>

          <label className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={settings.visionSameAsText}
              onChange={(e) => setSettings({ ...settings, visionSameAsText: e.target.checked })}
              className="accent-indigo-500"
            />
            <span>
              {isZh
                ? "视觉模型直接复用左侧多模态模型（如 Gemini / GPT-4o）"
                : "Reuse Text Model endpoint & key (for multimodal models like Gemini)"}
            </span>
          </label>

          {!settings.visionSameAsText && (
            <div className="space-y-2.5">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Vision Base URL</label>
                <input
                  value={settings.visionBaseUrl}
                  onChange={(e) => setSettings({ ...settings, visionBaseUrl: e.target.value })}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Vision API Key</label>
                <input
                  type="password"
                  value={settings.visionApiKey}
                  onChange={(e) => setSettings({ ...settings, visionApiKey: e.target.value })}
                  placeholder="sk-..."
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Vision Model ID</label>
                <input
                  value={settings.visionModel}
                  onChange={(e) => setSettings({ ...settings, visionModel: e.target.value })}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
                />
              </div>
            </div>
          )}

          {visionResult && (
            <div
              className={`flex items-center gap-2 rounded-lg p-2 text-[11px] ${
                visionResult.ok
                  ? "bg-emerald-500/10 text-emerald-300"
                  : "bg-rose-500/10 text-rose-300"
              }`}
            >
              {visionResult.ok ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <XCircle className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="truncate">
                {visionResult.ok ? `OK (${visionResult.latencyMs}ms)` : visionResult.message}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Local MCP Server Integration */}
      <div className="space-y-2.5 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-medium text-zinc-200">
              {isZh
                ? "本地 MCP Server（让 Claude Desktop / Antigravity / Cursor 直接读写题库）"
                : "Local MCP Server (Connect Claude Desktop / Antigravity / Cursor)"}
            </div>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              {isZh
                ? "编译后运行 playscholar-mcp.exe（位于 src-tauri/target/release/ 或 debug/），支持 list_decks、list_documents、get_document_pages、save_page_audit、import_cards 等 7 个工具，直接读写本地 playscholar.db。"
                : "Run playscholar-mcp.exe over stdio to let MCP-compatible Desktop AI tools read slides and write audited KPs & cards directly into playscholar.db."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const snippet = JSON.stringify(
                {
                  mcpServers: {
                    playscholar: {
                      command: mcpBinaryPath,
                      args: [],
                    },
                  },
                },
                null,
                2,
              );
              void navigator.clipboard?.writeText(snippet);
              setMcpCopied(true);
              window.setTimeout(() => setMcpCopied(false), 2200);
            }}
            className="rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-200 hover:border-indigo-500"
          >
            {mcpCopied
              ? isZh
                ? "已复制 MCP JSON"
                : "Copied MCP JSON"
              : isZh
                ? "复制 MCP 配置 JSON"
                : "Copy MCP Config JSON"}
          </button>
        </div>
        <pre className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 font-mono text-[10.5px] text-zinc-300">
{JSON.stringify(
  {
    mcpServers: {
      playscholar: {
        command: mcpBinaryPath,
        args: [],
      },
    },
  },
  null,
  2,
)}
        </pre>
      </div>

      {/* Optional External High-Precision Parser (Docling / MinerU) */}
      <div className="space-y-3 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
        <div>
          <div className="text-xs font-medium text-zinc-200">
            {isZh
              ? "可选外部高精度解析服务（Docling / MinerU / 自定义 HTTP）"
              : "Optional External High-Precision Parser (Docling / MinerU)"}
          </div>
          <p className="mt-0.5 text-[11px] text-zinc-400">
            {isZh
              ? "留空即使用内置零 Python 引擎（pdf.js + 本机 Office/LibreOffice 转 PDF + 多模态视觉重扫）。遇到重度中文公式/扫描教材时，可填写本地或云端 Docling/MinerU 接口 URL。"
              : "Leave blank to use the built-in zero-Python parser. Set a local Docling/MinerU HTTP endpoint for heavy formula/scanned textbooks."}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">
              {isZh ? "解析服务 URL（留空禁用）" : "Parser Endpoint URL (Optional)"}
            </label>
            <input
              value={settings.externalParserUrl}
              onChange={(e) => setSettings({ ...settings, externalParserUrl: e.target.value })}
              placeholder="http://127.0.0.1:5001/v1/convert/file"
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">
              {isZh ? "认证 Token（可选）" : "Bearer Token (Optional)"}
            </label>
            <input
              type="password"
              value={settings.externalParserApiKey}
              onChange={(e) => setSettings({ ...settings, externalParserApiKey: e.target.value })}
              placeholder="Optional"
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
            />
          </div>
        </div>
      </div>

      {/* Chunking Strategy */}
      <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
        <div className="flex items-center justify-between text-xs">
          <div>
            <div className="font-medium text-zinc-200">
              {isZh ? "强制防遗漏分片大小（页/批）" : "Zero-Omission Chunk Size (pages/batch)"}
            </div>
            <div className="text-zinc-500">
              {isZh
                ? "单次发送给 AI 的最大页数（推荐 10–20 页），防止长课件触发 AI 偷懒略读。"
                : "Max pages sent per AI request (10–20 recommended) to prevent silent skipping."}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={5}
              max={25}
              step={1}
              value={settings.chunkSize}
              onChange={(e) => setSettings({ ...settings, chunkSize: Number(e.target.value) })}
              className="w-36 accent-indigo-500"
            />
            <span className="w-14 text-right font-mono text-sm text-indigo-300">
              {settings.chunkSize} p
            </span>
          </div>
        </div>
      </div>

      {/* Voice "磨耳朵" TTS & Custom Voice Cloning Library */}
      <section className="space-y-4 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Headphones className="h-4 w-4 text-emerald-400" />
            <div>
              <h2 className="text-sm font-medium text-white">
                {isZh ? "语音磨耳朵与自定义音色库" : "Voice Readout & Custom Voice Cloning"}
              </h2>
              <p className="text-[11px] text-zinc-400">
                {isZh
                  ? "已自动过滤星号/反引号/Markdown 符号；支持神经人声及导入自定义参考音频进行跨语种克隆朗读。"
                  : "Strips Markdown symbols automatically; supports neural voices and custom seiyuu reference audio cloning."}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {lastVoiceEngine && (
              <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-[10px] text-zinc-300">
                实际生效: {lastVoiceEngine === "custom" ? "自定义克隆音色" : lastVoiceEngine === "edge" ? "Edge 神经人声" : "系统语音"}
              </span>
            )}
            <button
              disabled={testingVoice}
              onClick={() => void handleTestVoice()}
              className="ps-btn-secondary flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs disabled:opacity-50"
            >
              <Volume2 className="h-3.5 w-3.5" />
              <span>{testingVoice ? (isZh ? "播报中..." : "Speaking...") : isZh ? "试听当前音色" : "Test Voice"}</span>
            </button>
          </div>
        </div>

        {lastVoiceError && (
          <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            主引擎调用失败，已临时回退到系统语音：{lastVoiceError}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 text-xs md:grid-cols-4">
          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">
              {isZh ? "语音引擎" : "TTS Engine"}
            </label>
            <select
              value={voiceSettings.engine}
              onChange={(e) =>
                updateVoiceSettings({ ...voiceSettings, engine: e.target.value as TtsEngineKind })
              }
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-zinc-100"
            >
              <option value="edge">
                {isZh ? "Edge 神经人声（免 Key · 中英/日配）" : "Edge Neural TTS (Free)"}
              </option>
              <option value="custom">
                {isZh ? "自定义声优克隆 / 高拟真 TTS（GPT-SoVITS / Fish Audio）" : "Custom Voice Cloning / Neural API"}
              </option>
              <option value="system">
                {isZh ? "系统 / Edge 内置人声 (WebView2 Natural)" : "System / WebView2 Voices"}
              </option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">
              {isZh ? "朗读内容" : "Readout Language"}
            </label>
            <select
              value={voiceSettings.speechLangMode}
              onChange={(e) =>
                updateVoiceSettings({
                  ...voiceSettings,
                  speechLangMode: e.target.value as SpeechLangMode,
                })
              }
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-zinc-100"
            >
              <option value="both">{isZh ? "中英全读" : "Bilingual (EN + ZH)"}</option>
              <option value="en">{isZh ? "仅读英文" : "English Only"}</option>
              <option value="zh">{isZh ? "仅读中文" : "Chinese Only"}</option>
            </select>
          </div>

          {voiceSettings.engine === "edge" && (
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                {isZh ? "Edge 神经音色" : "Edge Neural Voice"}
              </label>
              <select
                value={voiceSettings.edgeVoice}
                onChange={(e) =>
                  updateVoiceSettings({ ...voiceSettings, edgeVoice: e.target.value })
                }
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-zinc-100"
              >
                {EDGE_VOICE_OPTIONS.map((v) => (
                  <option key={v.value} value={v.value}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {voiceSettings.engine === "system" && (
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                {isZh ? "本机可用人声（推荐带 Natural / Online 字样）" : "System Voice"}
              </label>
              <select
                value={voiceSettings.systemVoiceName}
                onChange={(e) =>
                  updateVoiceSettings({ ...voiceSettings, systemVoiceName: e.target.value })
                }
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-zinc-100"
              >
                <option value="">{isZh ? "自动优选最自然人声" : "Auto-pick best natural voice"}</option>
                {systemVoices.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
              <span>{isZh ? "语速调节" : "Speech Rate"}</span>
              <span className="font-mono">
                {voiceSettings.ratePercent >= 0 ? "+" : ""}
                {voiceSettings.ratePercent}%
              </span>
            </div>
            <input
              type="range"
              min={-30}
              max={60}
              step={5}
              value={voiceSettings.ratePercent}
              onChange={(e) =>
                updateVoiceSettings({ ...voiceSettings, ratePercent: Number(e.target.value) })
              }
              className="w-full accent-emerald-500"
            />
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-[11px] text-zinc-300 sm:col-span-2">
            <div>
              <div className="font-medium text-zinc-200">
                {isZh ? "开启「纯听自动轮播」（解放双手磨耳朵）" : "Enable Hands-Free Auto-Advance"}
              </div>
              <div className="text-[10.5px] text-zinc-500">
                {isZh
                  ? "默认关闭（读完题安静等待你手动翻面/切题）。开启后将自动执行：读题 → 默答倒计时 → 播报解析 → 自动切下一题。"
                  : "Off by default (waits for manual flip/next). When enabled: reads question → think pause → reads answer → auto-advances."}
              </div>
            </div>
            <input
              type="checkbox"
              checked={Boolean(voiceSettings.autoAdvance)}
              onChange={(e) =>
                updateVoiceSettings({ ...voiceSettings, autoAdvance: e.target.checked })
              }
              className="h-4 w-4 accent-emerald-500"
            />
          </label>

          {voiceSettings.autoAdvance && (
            <>
              <div>
                <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
                  <span>{isZh ? "磨耳朵默答停顿秒数" : "Think Pause Duration"}</span>
                  <span className="font-mono">{voiceSettings.thinkPauseSec}s</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={10}
                  step={1}
                  value={Math.max(2, voiceSettings.thinkPauseSec)}
                  onChange={(e) =>
                    updateVoiceSettings({ ...voiceSettings, thinkPauseSec: Number(e.target.value) })
                  }
                  className="w-full accent-emerald-500"
                />
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-[11px] text-zinc-300 sm:col-span-2">
                <div>
                  <div className="font-medium text-zinc-200">
                    {isZh ? "播完解析后自动记 Good 并推进 FSRS" : "Auto-grade Good after voice answer"}
                  </div>
                  <div className="text-[10.5px] text-zinc-500">
                    {isZh
                      ? "建议保持关闭（纯听模式仅轮播下一题、绝不标记已掌握）；勾选后才会自动按 Good 推进复习间隔。"
                      : "Keep off for passive listening without altering FSRS; enable to auto-commit Good."}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={voiceSettings.autoGradeGood}
                  onChange={(e) =>
                    updateVoiceSettings({ ...voiceSettings, autoGradeGood: e.target.checked })
                  }
                  className="h-4 w-4 accent-emerald-500"
                />
              </label>
            </>
          )}
        </div>

        {/* Custom Voice Cloning & Seiyuu Library Panel */}
        {voiceSettings.engine === "custom" && (
          <div className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-950/50 p-4 text-xs">
            {/* One-Click Cloning Backend Presets */}
            <div className="space-y-2">
              <div className="text-[11px] font-medium text-zinc-300">
                {isZh ? "一键选择克隆/高拟真后端：" : "Voice Backend Presets:"}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CUSTOM_TTS_PRESETS.map((preset) => {
                  const active =
                    voiceSettings.customProtocol === preset.protocol &&
                    voiceSettings.customBaseUrl.startsWith(preset.baseUrl.slice(0, 18));
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        updateVoiceSettings({
                          ...voiceSettings,
                          customProtocol: preset.protocol,
                          customBaseUrl: preset.baseUrl,
                          customModel: preset.model,
                          customVoice: preset.voice || voiceSettings.customVoice,
                        })
                      }
                      className="rounded-md border px-2.5 py-1 text-[11px] transition"
                      style={{
                        borderColor: active ? "var(--ps-accent)" : "var(--ps-hairline-strong)",
                        backgroundColor: active ? "var(--ps-accent-soft)" : "var(--ps-card)",
                        color: active ? "var(--ps-accent)" : "var(--ps-text-secondary)",
                      }}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-zinc-400">
                {CUSTOM_TTS_PRESETS.find((p) => p.protocol === voiceSettings.customProtocol)?.hint}
              </p>
            </div>

            {/* Connection Parameters */}
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">协议类型</label>
                <select
                  value={voiceSettings.customProtocol}
                  onChange={(e) =>
                    updateVoiceSettings({
                      ...voiceSettings,
                      customProtocol: e.target.value as CustomTtsProtocol,
                    })
                  }
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-zinc-100"
                >
                  <option value="gpt_sovits">GPT-SoVITS 本地克隆 (/tts)</option>
                  <option value="fish_audio">Fish Audio 声优克隆 (/v1/tts)</option>
                  <option value="openai">OpenAI / 硅基流动 (/audio/speech)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">服务地址 (Base URL)</label>
                <input
                  value={voiceSettings.customBaseUrl}
                  onChange={(e) =>
                    updateVoiceSettings({ ...voiceSettings, customBaseUrl: e.target.value })
                  }
                  placeholder="http://127.0.0.1:9880"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">
                  {voiceSettings.customProtocol === "gpt_sovits"
                    ? "API Key（本地留空）"
                    : "API Key"}
                </label>
                <input
                  type="password"
                  value={voiceSettings.customApiKey}
                  onChange={(e) =>
                    updateVoiceSettings({ ...voiceSettings, customApiKey: e.target.value })
                  }
                  placeholder={voiceSettings.customProtocol === "gpt_sovits" ? "本地无需填写" : "sk-..."}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">
                  {voiceSettings.customProtocol === "fish_audio"
                    ? "模型（默认 s1）"
                    : "模型名 / Model"}
                </label>
                <input
                  value={voiceSettings.customModel}
                  onChange={(e) =>
                    updateVoiceSettings({ ...voiceSettings, customModel: e.target.value })
                  }
                  placeholder="s1 / tts-1"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </div>
            </div>

            {/* Imported Custom Voice Library */}
            <div className="space-y-3 border-t border-zinc-800 pt-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-medium text-zinc-200">
                    {isZh ? "我的自定义音色库（点击切换声优）" : "My Custom Voice Library"}
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    {isZh
                      ? "导入一段 5~10 秒干净参考音频（.wav/.mp3）与对应原台词，或添加云端音色 ID。"
                      : "Import a 5–10s clean reference clip (.wav/.mp3) with transcript, or add a cloud Reference ID."}
                  </div>
                </div>
              </div>

              {voiceSettings.voiceProfiles.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {voiceSettings.voiceProfiles.map((vp) => {
                    const active = voiceSettings.activeVoiceProfileId === vp.id;
                    return (
                      <div
                        key={vp.id}
                        className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs"
                        style={{
                          borderColor: active ? "var(--ps-accent)" : "var(--ps-hairline-strong)",
                          backgroundColor: active ? "var(--ps-accent-soft)" : "var(--ps-card)",
                        }}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            updateVoiceSettings({
                              ...voiceSettings,
                              activeVoiceProfileId: vp.id,
                              customProtocol: vp.protocol,
                            })
                          }
                          className="flex items-center gap-1.5 text-left"
                          style={{ color: active ? "var(--ps-accent)" : "var(--ps-text)" }}
                        >
                          <span className="font-medium">{vp.name}</span>
                          <span className="font-mono text-[10px] opacity-70">
                            {vp.refAudioName
                              ? `${vp.refAudioName} (${vp.refLang ?? "ja"})`
                              : vp.remoteVoiceId}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteVoiceProfile(vp)}
                          className="text-zinc-500 hover:text-rose-400"
                          title="删除音色"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Add / Import New Voice Form */}
              <div className="grid grid-cols-1 gap-2 rounded-lg border border-dashed border-zinc-800 p-3 md:grid-cols-12">
                <input
                  value={newVoiceName}
                  onChange={(e) => setNewVoiceName(e.target.value)}
                  placeholder="音色名称（如：自定义角色音色）"
                  className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 md:col-span-3"
                />
                {voiceSettings.customProtocol === "gpt_sovits" ? (
                  <>
                    <input
                      value={newVoiceRefText}
                      onChange={(e) => setNewVoiceRefText(e.target.value)}
                      placeholder="参考音频里的原台词（如日语原句，提高还原度）"
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 md:col-span-4"
                    />
                    <select
                      value={newVoiceRefLang}
                      onChange={(e) => setNewVoiceRefLang(e.target.value as "ja" | "zh" | "en")}
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100 md:col-span-2"
                    >
                      <option value="ja">参考语种: 日语 (ja)</option>
                      <option value="zh">参考语种: 中文 (zh)</option>
                      <option value="en">参考语种: 英文 (en)</option>
                    </select>
                    <label className="ps-btn-primary flex cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium md:col-span-3">
                      <Upload className="h-3.5 w-3.5" />
                      <span>{importingVoice ? "导入中..." : "导入声优音频 (.wav/.mp3)"}</span>
                      <input
                        type="file"
                        accept=".wav,.mp3,.flac,.ogg,.m4a"
                        disabled={importingVoice}
                        onChange={(e) => void handleImportVoiceAudio(e)}
                        className="hidden"
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <input
                      value={newVoiceRemoteId}
                      onChange={(e) => setNewVoiceRemoteId(e.target.value)}
                      placeholder={
                        voiceSettings.customProtocol === "fish_audio"
                          ? "Fish Audio Reference ID（如 7f92f8afb8ec43bf...）"
                          : "音色 ID / URI（如 FunAudioLLM/CosyVoice2-0.5B:alex）"
                      }
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100 md:col-span-6"
                    />
                    <button
                      type="button"
                      disabled={!newVoiceName.trim() || !newVoiceRemoteId.trim()}
                      onClick={handleAddCloudVoiceProfile}
                      className="ps-btn-primary flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-40 md:col-span-3"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>添加到音色库</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* FSRS Parameters & Full Offline Backup / Restore */}
      <section className="space-y-4 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              {isZh ? "FSRS 记忆调度参数 & 整库离线备份恢复" : "FSRS Parameters & Full Offline Backup"}
            </h2>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              {isZh
                ? "自定义目标记忆留存率，并支持将 playscholar.db 与全部缓存课件页图打包为 .playscholar.zip 离线备份。"
                : "Customize target retention and export/restore a complete .playscholar.zip snapshot (SQLite + cached slide images)."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={backupBusy}
              onClick={async () => {
                setBackupBusy(true);
                setBackupNotice(null);
                try {
                  const b64 = await exportFullBackupBase64();
                  const stamp = new Date().toISOString().slice(0, 10);
                  triggerBase64Download(`PlayScholar_Backup_${stamp}.playscholar.zip`, b64);
                  setBackupNotice(
                    isZh ? "已导出完整离线备份包（含数据库与原页截图）！" : "Full offline backup exported!",
                  );
                } catch (err) {
                  setBackupNotice(String(err));
                } finally {
                  setBackupBusy(false);
                }
              }}
              className="ps-btn-primary rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-50"
            >
              {isZh ? "导出整库备份 (.zip)" : "Export Backup (.zip)"}
            </button>
            <label className="ps-btn-secondary cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium">
              {isZh ? "恢复离线备份" : "Restore Backup"}
              <input
                type="file"
                accept=".zip"
                disabled={backupBusy}
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  setBackupBusy(true);
                  setBackupNotice(null);
                  try {
                    const reader = new FileReader();
                    const b64 = await new Promise<string>((resolve, reject) => {
                      reader.onload = () => resolve(String(reader.result ?? ""));
                      reader.onerror = () => reject(new Error("Read failed"));
                      reader.readAsDataURL(file);
                    });
                    const count = await importFullBackupBase64(b64);
                    setBackupNotice(
                      isZh
                        ? `备份恢复成功（已还原 ${count} 个文件，题库与进度已实时刷新）！`
                        : `Backup restored (${count} files restored)!`,
                    );
                  } catch (err) {
                    setBackupNotice(String(err));
                  } finally {
                    setBackupBusy(false);
                  }
                }}
              />
            </label>
          </div>
        </div>

        {backupNotice && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            {backupNotice}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
          <div>
            <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
              <span>{isZh ? "常规目标留存率（推荐 90%）" : "Standard Target Retention"}</span>
              <span className="font-mono">{Math.round(fsrsPrefs.targetRetention * 100)}%</span>
            </div>
            <input
              type="range"
              min={80}
              max={97}
              step={1}
              value={Math.round(fsrsPrefs.targetRetention * 100)}
              onChange={(e) => {
                const next = { ...fsrsPrefs, targetRetention: Number(e.target.value) / 100 };
                setFsrsPrefs(next);
                saveFsrsPrefs(next);
              }}
              className="w-full accent-indigo-500"
            />
          </div>
          <div>
            <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
              <span>{isZh ? "考前冲刺留存率（推荐 94%）" : "Crunch Mode Retention"}</span>
              <span className="font-mono">{Math.round(fsrsPrefs.crunchRetention * 100)}%</span>
            </div>
            <input
              type="range"
              min={85}
              max={98}
              step={1}
              value={Math.round(fsrsPrefs.crunchRetention * 100)}
              onChange={(e) => {
                const next = { ...fsrsPrefs, crunchRetention: Number(e.target.value) / 100 };
                setFsrsPrefs(next);
                saveFsrsPrefs(next);
              }}
              className="w-full accent-amber-500"
            />
          </div>
        </div>
      </section>

      {/* Dynamic Real-Time AI Quiz Settings */}
      <section
        id="dynamic-quiz-settings"
        className="space-y-4 rounded-xl border p-5"
        style={{
          borderColor:
            scrollToSection === "dynamic-quiz-settings"
              ? "var(--ps-accent)"
              : "var(--ps-hairline)",
          backgroundColor: "var(--ps-card)",
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: "var(--ps-text)" }}>
              {isZh ? "AI 实时动态出题设置" : "Live AI Dynamic Quiz Settings"}
            </h3>
            <p className="mt-0.5 text-xs" style={{ color: "var(--ps-text-muted)" }}>
              {isZh
                ? "控制悬浮窗与主窗口「动态考官」的预生成缓冲池水位、考察维度、每日限额与可选专用快速模型。"
                : "Configure prefetch buffer size, probe angles, daily cap, and optional dedicated fast model."}
            </p>
          </div>
          {dynSavedNotice && (
            <span className="text-xs font-medium" style={{ color: "var(--ps-positive)" }}>
              {isZh ? "已保存" : "Saved"}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-3">
          <div>
            <div className="mb-1 flex justify-between text-[11px]" style={{ color: "var(--ps-text-secondary)" }}>
              <span>{isZh ? "缓冲池目标题数" : "Target Buffer Size"}</span>
              <span className="font-mono tabular-nums">{dynSettings.targetBufferSize}</span>
            </div>
            <input
              type="range"
              min={2}
              max={10}
              step={1}
              value={dynSettings.targetBufferSize}
              onChange={(e) => {
                const next = { ...dynSettings, targetBufferSize: Number(e.target.value) };
                setDynSettings(next);
                void saveDynamicQuizSettings(next);
              }}
              className="w-full"
              style={{ accentColor: "var(--ps-accent)" }}
            />
          </div>

          <div>
            <div className="mb-1 flex justify-between text-[11px]" style={{ color: "var(--ps-text-secondary)" }}>
              <span>{isZh ? "单次批量生成题数" : "Batch Size per Call"}</span>
              <span className="font-mono tabular-nums">{dynSettings.batchSize}</span>
            </div>
            <input
              type="range"
              min={1}
              max={5}
              step={1}
              value={dynSettings.batchSize}
              onChange={(e) => {
                const next = { ...dynSettings, batchSize: Number(e.target.value) };
                setDynSettings(next);
                void saveDynamicQuizSettings(next);
              }}
              className="w-full"
              style={{ accentColor: "var(--ps-accent)" }}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px]" style={{ color: "var(--ps-text-secondary)" }}>
              {isZh ? "每日出题上限（0=不限）" : "Daily Limit (0=Unlimited)"}
            </label>
            <input
              type="number"
              min={0}
              max={1000}
              value={dynSettings.dailyGenerationLimit}
              onChange={(e) => {
                const next = {
                  ...dynSettings,
                  dailyGenerationLimit: Math.max(0, Number(e.target.value) || 0),
                };
                setDynSettings(next);
                void saveDynamicQuizSettings(next);
              }}
              className="h-8 w-full rounded-md border px-2.5 text-xs focus:outline-none"
              style={{
                borderColor: "var(--ps-hairline-strong)",
                backgroundColor: "var(--ps-raised)",
                color: "var(--ps-text)",
              }}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[11px]" style={{ color: "var(--ps-text-secondary)" }}>
            {isZh ? "默认启用的考察维度：" : "Enabled Probe Angles:"}
          </span>
          {ALL_PROBE_ANGLES.map((angle: ProbeAngle) => {
            const active = dynSettings.enabledAngles.includes(angle);
            return (
              <button
                key={angle}
                type="button"
                onClick={() => {
                  if (active && dynSettings.enabledAngles.length <= 1) return;
                  const nextAngles = active
                    ? dynSettings.enabledAngles.filter((a) => a !== angle)
                    : [...dynSettings.enabledAngles, angle];
                  const next = { ...dynSettings, enabledAngles: nextAngles };
                  setDynSettings(next);
                  void saveDynamicQuizSettings(next);
                }}
                className="rounded-md border px-2.5 py-1 text-[11px] font-medium transition"
                style={
                  active
                    ? {
                        borderColor: "var(--ps-accent)",
                        backgroundColor: "var(--ps-accent-soft)",
                        color: "var(--ps-text)",
                      }
                    : {
                        borderColor: "var(--ps-hairline)",
                        backgroundColor: "transparent",
                        color: "var(--ps-text-muted)",
                      }
                }
              >
                {getProbeAngleLabel(angle, isZh)}
              </button>
            );
          })}
        </div>

        <div
          className="space-y-3 pt-3"
          style={{ borderTop: "1px solid var(--ps-hairline)" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium" style={{ color: "var(--ps-text)" }}>
              {isZh ? "实时出题模型来源" : "Model source for live quiz"}
            </span>
            <div
              className="inline-flex rounded-lg border p-0.5 text-[11px]"
              style={{
                borderColor: "var(--ps-hairline)",
                backgroundColor: "var(--ps-raised)",
              }}
            >
              {(
                [
                  ["main", isZh ? "复用主文本模型" : "Main text model"],
                  ["profile", isZh ? "选用已保存方案" : "Saved profile"],
                  ["custom", isZh ? "独立自定义接口" : "Custom endpoint"],
                ] as [DynamicModelSource, string][]
              ).map(([src, label]) => {
                const active = dynSettings.modelSource === src;
                return (
                  <button
                    key={src}
                    type="button"
                    onClick={() => {
                      const next: DynamicQuizSettings = {
                        ...dynSettings,
                        modelSource: src,
                        useCustomModel: src === "custom",
                      };
                      setDynSettings(next);
                      void saveDynamicQuizSettings(next);
                    }}
                    className="rounded-md px-2.5 py-1 transition"
                    style={
                      active
                        ? {
                            backgroundColor: "var(--ps-card)",
                            color: "var(--ps-text)",
                            fontWeight: 500,
                            boxShadow: "0 1px 2px rgba(0, 0, 0, 0.12)",
                          }
                        : {
                            backgroundColor: "transparent",
                            color: "var(--ps-text-secondary)",
                          }
                    }
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Reasoning Effort selector — always available regardless of model source */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <label style={{ color: "var(--ps-text-secondary)" }}>
              {isZh ? "实时出题推理强度 (Reasoning Effort)" : "Live quiz reasoning effort"}
            </label>
            <select
              value={dynSettings.reasoningEffort || "inherit"}
              onChange={(e) => {
                const next: DynamicQuizSettings = {
                  ...dynSettings,
                  reasoningEffort: e.target.value as DynamicReasoningEffort,
                };
                setDynSettings(next);
                void saveDynamicQuizSettings(next);
              }}
              className="h-8 min-w-[240px] rounded-md border px-2.5 text-xs focus:outline-none"
              style={{
                borderColor: "var(--ps-hairline-strong)",
                backgroundColor: "var(--ps-raised)",
                color: "var(--ps-text)",
              }}
            >
              <option value="inherit">
                {isZh ? "跟随所选模型配置" : "Follow selected model"}
              </option>
              <option value="default">
                {isZh ? "默认（不传参）" : "Default (omit parameter)"}
              </option>
              <option value="none">{isZh ? "关闭思考 (none)" : "None (disable thinking)"}</option>
              <option value="low">{isZh ? "低 (low)" : "Low"}</option>
              <option value="medium">{isZh ? "中 (medium)" : "Medium"}</option>
              <option value="high">{isZh ? "高 (high)" : "High"}</option>
            </select>
          </div>

          {dynSettings.modelSource === "profile" && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {(settings.savedProfiles?.length ?? 0) === 0 ? (
                <span className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
                  {isZh
                    ? "你还没有保存自定义方案，请先在上方「我的模型配置方案」中另存一个方案。"
                    : "No saved profiles yet. Save one in 'Saved AI Profiles' above first."}
                </span>
              ) : (
                <select
                  value={dynSettings.selectedProfileId}
                  onChange={(e) => {
                    const next = { ...dynSettings, selectedProfileId: e.target.value };
                    setDynSettings(next);
                    void saveDynamicQuizSettings(next);
                  }}
                  className="h-8 min-w-[260px] rounded-md border px-2.5 text-xs focus:outline-none"
                  style={{
                    borderColor: "var(--ps-hairline-strong)",
                    backgroundColor: "var(--ps-raised)",
                    color: "var(--ps-text)",
                  }}
                >
                  <option value="">{isZh ? "请选择一个已保存方案…" : "Select a saved profile…"}</option>
                  {settings.savedProfiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.textModel}
                      {p.textReasoningEffort && p.textReasoningEffort !== "default"
                        ? ` · ${p.textReasoningEffort}`
                        : ""}
                      )
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {dynSettings.modelSource === "custom" && (
            <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
              <input
                type="text"
                placeholder="Base URL (OpenAI 兼容)"
                value={dynSettings.customBaseUrl}
                onChange={(e) =>
                  setDynSettings((p) => ({ ...p, customBaseUrl: e.target.value }))
                }
                className="h-8 rounded-md border px-2.5 font-mono text-xs focus:outline-none"
                style={{
                  borderColor: "var(--ps-hairline-strong)",
                  backgroundColor: "var(--ps-raised)",
                  color: "var(--ps-text)",
                }}
              />
              <input
                type="password"
                placeholder="API Key"
                value={dynSettings.customApiKey}
                onChange={(e) =>
                  setDynSettings((p) => ({ ...p, customApiKey: e.target.value }))
                }
                className="h-8 rounded-md border px-2.5 font-mono text-xs focus:outline-none"
                style={{
                  borderColor: "var(--ps-hairline-strong)",
                  backgroundColor: "var(--ps-raised)",
                  color: "var(--ps-text)",
                }}
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Model ID"
                  value={dynSettings.customModel}
                  onChange={(e) =>
                    setDynSettings((p) => ({ ...p, customModel: e.target.value }))
                  }
                  className="h-8 min-w-0 flex-1 rounded-md border px-2.5 font-mono text-xs focus:outline-none"
                  style={{
                    borderColor: "var(--ps-hairline-strong)",
                    backgroundColor: "var(--ps-raised)",
                    color: "var(--ps-text)",
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    void saveDynamicQuizSettings(dynSettings);
                    setDynSavedNotice(true);
                    window.setTimeout(() => setDynSavedNotice(false), 2000);
                  }}
                  className="ps-btn-primary rounded-md px-3 text-xs font-medium"
                >
                  {isZh ? "保存" : "Save"}
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
