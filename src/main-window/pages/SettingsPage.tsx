import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  Gauge,
  Headphones,
  Link2,
  Palette,
  PlugZap,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Type,
  Upload,
  Volume2,
  XCircle,
} from "lucide-react";
import { HelpTip } from "../../shared/components/HelpTip";
import {
  CUSTOM_TTS_PRESETS,
  EDGE_VOICE_OPTIONS,
  getLastTtsError,
  hydrateVoiceSettingsFromDb,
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
  type VoiceStudyStyle,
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
  DEFAULT_AUDIO_DUCKING_CONFIG,
  getAudioDuckingConfig,
  saveAudioDuckingConfig,
  type AudioDuckingConfig,
} from "../../shared/ipc/audioDucking";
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
  exportFullBackupBase64,
  importFullBackupBase64,
  listDecks,
  listReviewLogsForOptimizer,
  resetStudyProgress,
} from "../../shared/ipc/db";
import {
  DEFAULT_SYNC_SETTINGS,
  ankiConnectPing,
  ankiConnectPullDeck,
  ankiConnectPushDeck,
  getSyncSettings,
  saveSyncSettings,
  testWebDavConnection,
  webDavPullBackup,
  webDavPushBackup,
  type SyncSettings,
} from "../../shared/ipc/sync";
import type { DeckRecord } from "../../shared/types";
import { triggerBase64Download } from "../../shared/exporters/deckExporter";
import { loadFsrsPrefs, saveFsrsPrefs, type FsrsUserPreferences } from "../../shared/fsrs/scheduler";
import { optimizeFsrsWeights, type FsrsOptimizationResult } from "../../shared/fsrs/optimizer";
import {
  STUDY_LANG_OPTIONS,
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
import {
  PALETTE_ACCENTS,
  PALETTE_BASES,
  loadThemeSettings,
  resolveEffectiveTheme,
  saveThemeSettings,
  subscribeThemeChanged,
  type PaletteAccent,
  type PaletteBase,
  type ThemeMode,
  type ThemeSettings,
} from "../../shared/preferences/theme";
import {
  DEFAULT_FONT_SETTINGS,
  SYSTEM_MONO_FONT_PRESETS,
  SYSTEM_UI_FONT_PRESETS,
  deleteCustomFont,
  deleteFontPack,
  downloadFontPack,
  importFontBytes,
  listFontPacks,
  loadFontSettings,
  saveFontSettings,
  subscribeFontDownloadProgress,
  subscribeFontSettingsChanged,
  type CustomFontFile,
  type FontChoice,
  type FontDownloadProgress,
  type FontPackCatalog,
  type FontPackInfo,
  type FontSettings,
} from "../../shared/preferences/fonts";

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function encodeFontChoiceValue(choice: FontChoice): string {
  if (choice.kind === "pack" && choice.packId) {
    return `pack:${choice.packId}`;
  }
  if (choice.kind === "custom" && choice.file) {
    return `custom:${choice.file}`;
  }
  if (choice.kind === "system" && choice.family.trim()) {
    return `sys:${choice.family.trim()}`;
  }
  return "";
}

interface ProviderPreset {
  id: string;
  textBaseUrl: string;
  textModel: string;
  visionSameAsText: boolean;
  visionBaseUrl: string;
  visionModel: string;
}

const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "deepseek",
    textBaseUrl: "https://api.deepseek.com/v1",
    textModel: "deepseek-chat",
    visionSameAsText: false,
    visionBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    visionModel: "qwen-vl-plus",
  },
  {
    id: "qwen",
    textBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    textModel: "qwen-plus",
    visionSameAsText: false,
    visionBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    visionModel: "qwen-vl-plus",
  },
  {
    id: "gemini",
    textBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    textModel: "gemini-2.5-flash",
    visionSameAsText: true,
    visionBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    visionModel: "gemini-2.5-flash",
  },
  {
    id: "siliconflow",
    textBaseUrl: "https://api.siliconflow.cn/v1",
    textModel: "deepseek-ai/DeepSeek-V3",
    visionSameAsText: false,
    visionBaseUrl: "https://api.siliconflow.cn/v1",
    visionModel: "Qwen/Qwen2.5-VL-72B-Instruct",
  },
  {
    id: "openrouter",
    textBaseUrl: "https://openrouter.ai/api/v1",
    textModel: "google/gemini-2.5-flash",
    visionSameAsText: true,
    visionBaseUrl: "https://openrouter.ai/api/v1",
    visionModel: "google/gemini-2.5-flash",
  },
  {
    id: "ollama",
    textBaseUrl: "http://127.0.0.1:11434/v1",
    textModel: "qwen2.5:7b",
    visionSameAsText: false,
    visionBaseUrl: "http://127.0.0.1:11434/v1",
    visionModel: "qwen2.5vl:7b",
  },
  {
    id: "manual_bridge",
    textBaseUrl: "manual://bridge",
    textModel: "manual-bridge",
    visionSameAsText: true,
    visionBaseUrl: "manual://bridge",
    visionModel: "manual-bridge",
  },
];

const PALETTE_SWATCH_COLORS: Record<
  "light" | "dark",
  {
    bases: Record<PaletteBase, { page: string; card: string }>;
    accents: Record<PaletteAccent, string>;
  }
> = {
  light: {
    bases: {
      warm: { page: "#faf7f2", card: "#efeae0" },
      slate: { page: "#f7f8fa", card: "#e8ecf2" },
      moss: { page: "#f5f6f3", card: "#e4ebe6" },
    },
    accents: {
      ochre: "#b4690e",
      cobalt: "#2563eb",
      moss: "#1f7a53",
    },
  },
  dark: {
    bases: {
      warm: { page: "#15130f", card: "#25211c" },
      slate: { page: "#0f131a", card: "#1e2532" },
      moss: { page: "#0f1412", card: "#1e2723" },
    },
    accents: {
      ochre: "#e0a243",
      cobalt: "#5b9cf6",
      moss: "#4dc28d",
    },
  },
};

function getDiagonalTagKey(base: PaletteBase, accent: PaletteAccent): string | null {
  if (base === "warm" && accent === "ochre") return "settingsPage.themeMatrix.diagonals.a";
  if (base === "slate" && accent === "cobalt") return "settingsPage.themeMatrix.diagonals.b";
  if (base === "moss" && accent === "moss") return "settingsPage.themeMatrix.diagonals.c";
  return null;
}

type SettingsTabId = "appearance" | "ai" | "voice" | "fsrs" | "sync";

const SETTINGS_TABS: ReadonlyArray<{ id: SettingsTabId; icon: typeof Palette }> = [
  { id: "appearance", icon: Palette },
  { id: "ai", icon: Cpu },
  { id: "voice", icon: Headphones },
  { id: "fsrs", icon: Gauge },
  { id: "sync", icon: Cloud },
];

function resolveTabForSection(sectionId: string): SettingsTabId | null {
  switch (sectionId) {
    case "appearance-fonts-settings":
    case "study-language-settings":
      return "appearance";
    case "ai-profiles-settings":
    case "ai-models-settings":
    case "dynamic-quiz-settings":
    case "parser-mcp-settings":
      return "ai";
    case "voice-settings":
    case "audio-ducking-settings":
      return "voice";
    case "fsrs-settings":
    case "fsrs-optimizer-settings":
      return "fsrs";
    case "cloud-sync-settings":
    case "backup-reset-settings":
    case "session-report-settings":
    case "autostart-settings":
      return "sync";
    default:
      return null;
  }
}

interface SettingsPageProps {
  scrollToSection?: string | null;
  onScrolledToSection?: () => void;
}

export function SettingsPage({
  scrollToSection,
  onScrolledToSection,
}: SettingsPageProps = {}) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<SettingsTabId>("appearance");

  useEffect(() => {
    if (!scrollToSection) return;
    const targetTab = resolveTabForSection(scrollToSection);
    if (targetTab && targetTab !== activeTab) {
      setActiveTab(targetTab);
      return;
    }
    const timer = window.setTimeout(() => {
      const el = document.getElementById(scrollToSection);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      onScrolledToSection?.();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [scrollToSection, onScrolledToSection, activeTab]);

  const [settings, setSettings] = useState<AiSettings>(DEFAULT_AI_SETTINGS);
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(() => loadVoiceSettings());

  useEffect(() => {
    void hydrateVoiceSettingsFromDb().then((hydrated) => {
      setVoiceSettings(hydrated);
    });
  }, []);
  const [audioDucking, setAudioDucking] = useState<AudioDuckingConfig>(
    DEFAULT_AUDIO_DUCKING_CONFIG,
  );
  const [feedbackSettings, setFeedbackSettings] = useState<FeedbackSettings>(
    DEFAULT_FEEDBACK_SETTINGS,
  );
  const [langPrefs, setLangPrefs] = useState<StudyLanguagePrefs>(() => loadStudyLanguagePrefs());
  const [testingVoice, setTestingVoice] = useState(false);
  const [lastVoiceEngine, setLastVoiceEngine] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [autostartEnabled, setAutostartEnabledState] = useState(false);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const [mcpBinaryPath, setMcpBinaryPath] = useState("playscholar-mcp.exe");

  useEffect(() => {
    void getAutostartEnabled().then(setAutostartEnabledState).catch(() => {});
    void getAudioDuckingConfig().then(setAudioDucking).catch(() => {});
    void getFeedbackSettings().then(setFeedbackSettings).catch(() => {});
    void getSyncSettings().then(setSyncSettings).catch(() => {});
    void listDecks()
      .then((decks) => {
        setLocalDecks(decks);
        if (decks.length > 0) {
          setAnkiPushSourceDeckId((prev) => prev || decks[0].id);
        }
      })
      .catch(() => {});
  }, []);
  const [mcpCopied, setMcpCopied] = useState(false);
  const [fsrsPrefs, setFsrsPrefs] = useState<FsrsUserPreferences>(() => loadFsrsPrefs());
  const [fsrsOptBusy, setFsrsOptBusy] = useState(false);
  const [fsrsOptResult, setFsrsOptResult] = useState<FsrsOptimizationResult | null>(null);
  const [fsrsOptNotice, setFsrsOptNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [dynSettings, setDynSettings] = useState<DynamicQuizSettings>(() =>
    loadDynamicQuizSettings(),
  );
  const [dynSavedNotice, setDynSavedNotice] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [confirmResetDb, setConfirmResetDb] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [syncSettings, setSyncSettings] = useState<SyncSettings>(DEFAULT_SYNC_SETTINGS);
  const [syncSavedNotice, setSyncSavedNotice] = useState(false);
  const [webdavBusy, setWebdavBusy] = useState<"test" | "push" | "pull" | null>(null);
  const [webdavStatus, setWebdavStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [ankiBusy, setAnkiBusy] = useState<"ping" | "pull" | "push" | null>(null);
  const [ankiStatus, setAnkiStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [ankiDecks, setAnkiDecks] = useState<string[]>([]);
  const [ankiTargetDeckName, setAnkiTargetDeckName] = useState("");
  const [localDecks, setLocalDecks] = useState<DeckRecord[]>([]);
  const [ankiPushSourceDeckId, setAnkiPushSourceDeckId] = useState("");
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
  const [fontSettings, setFontSettings] = useState<FontSettings>(() => loadFontSettings());
  const [fontCatalog, setFontCatalog] = useState<FontPackCatalog>({ packs: [], customFiles: [] });
  const [downloadingPackId, setDownloadingPackId] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<Record<string, FontDownloadProgress>>({});
  const [importingFont, setImportingFont] = useState(false);
  const [fontNotice, setFontNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [themeSettings, setThemeSettings] = useState<ThemeSettings>(() => loadThemeSettings());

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
    let unlistenFontPrefs: (() => void) | undefined;
    void subscribeFontSettingsChanged((val) => {
      if (!cancelled) setFontSettings(val);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenFontPrefs = fn;
    });
    let unlistenFontProgress: (() => void) | undefined;
    void subscribeFontDownloadProgress((prog) => {
      if (!cancelled) {
        setDownloadProgress((prev) => ({ ...prev, [prog.id]: prog }));
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenFontProgress = fn;
    });
    let unlistenTheme: (() => void) | undefined;
    void subscribeThemeChanged((val) => {
      if (!cancelled) setThemeSettings(val);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenTheme = fn;
    });
    void listFontPacks()
      .then((cat) => {
        if (!cancelled) setFontCatalog(cat);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      synth?.removeEventListener?.("voiceschanged", loadVoices);
      unlistenLangPrefs?.();
      unlistenFontPrefs?.();
      unlistenFontProgress?.();
      unlistenTheme?.();
    };
  }, []);

  const updateVoiceSettings = (next: VoiceSettings) => {
    setVoiceSettings(next);
    saveVoiceSettings(next);
  };

  const updateAudioDucking = (next: AudioDuckingConfig) => {
    setAudioDucking(next);
    void saveAudioDuckingConfig(next)
      .then(setAudioDucking)
      .catch(() => {});
  };

  const updateFeedbackSettings = (next: FeedbackSettings) => {
    setFeedbackSettings(next);
    void saveFeedbackSettings(next)
      .then(setFeedbackSettings)
      .catch(() => {});
  };

  const refreshFontCatalog = async () => {
    const cat = await listFontPacks();
    setFontCatalog(cat);
  };

  const updateFontSettings = async (next: FontSettings, statusText?: string) => {
    const saved = await saveFontSettings(next);
    setFontSettings(saved);
    if (statusText) {
      setFontNotice({ ok: true, text: statusText });
    }
  };

  const updateThemeSettings = async (next: ThemeSettings) => {
    const saved = await saveThemeSettings(next);
    setThemeSettings(saved);
  };

  const renderPaletteMatrix = ({
    selectedBase,
    selectedAccent,
    previewMode,
    onSelect,
    title,
  }: {
    selectedBase: PaletteBase;
    selectedAccent: PaletteAccent;
    previewMode: "light" | "dark";
    onSelect: (base: PaletteBase, accent: PaletteAccent) => void;
    title?: string;
  }) => {
    const swatches = PALETTE_SWATCH_COLORS[previewMode];
    return (
      <div className="space-y-2">
        {title && (
          <div className="text-[11px] font-medium text-[var(--ps-text-secondary)]">{title}</div>
        )}
        <div className="grid grid-cols-[minmax(108px,1.2fr)_repeat(3,minmax(0,1fr))] items-center gap-1.5 text-[11px]">
          <div className="px-1 text-[10px] font-medium text-[var(--ps-text-muted)]">
            {t("settingsPage.themeMatrix.matrixCorner")}
          </div>
          {PALETTE_ACCENTS.map((accent) => (
            <div
              key={accent}
              className="flex items-center justify-center gap-1.5 px-1 text-center font-medium text-[var(--ps-text-secondary)]"
            >
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/15"
                style={{ backgroundColor: swatches.accents[accent] }}
              />
              <span className="truncate">{t(`settingsPage.themeMatrix.accents.${accent}`)}</span>
            </div>
          ))}

          {PALETTE_BASES.map((base) => (
            <div key={base} className="contents">
              <div className="pr-1 text-[11px] font-medium text-[var(--ps-text-secondary)]">
                {t(`settingsPage.themeMatrix.bases.${base}`)}
              </div>
              {PALETTE_ACCENTS.map((accent) => {
                const active = selectedBase === base && selectedAccent === accent;
                const diagKey = getDiagonalTagKey(base, accent);
                const canvasColor = swatches.bases[base].page;
                const cardColor = swatches.bases[base].card;
                const accentColor = swatches.accents[accent];
                return (
                  <button
                    key={`${base}-${accent}`}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelect(base, accent)}
                    className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition focus-visible:outline-none"
                    style={{
                      borderColor: active ? "var(--ps-accent)" : "var(--ps-hairline)",
                      backgroundColor: active ? "var(--ps-accent-soft)" : "var(--ps-raised)",
                      boxShadow: active ? "0 0 0 1px var(--ps-accent)" : undefined,
                    }}
                  >
                    <span className="flex items-center gap-1">
                      <span
                        className="inline-flex h-5 w-7 items-center justify-center rounded border p-0.5"
                        style={{
                          backgroundColor: canvasColor,
                          borderColor: "var(--ps-hairline-strong)",
                        }}
                      >
                        <span
                          className="h-full w-1/2 rounded-l-[2px]"
                          style={{ backgroundColor: cardColor }}
                        />
                        <span
                          className="h-full w-1/2 rounded-r-[2px]"
                          style={{ backgroundColor: accentColor }}
                        />
                      </span>
                    </span>
                    <span className="flex min-w-0 items-center gap-1">
                      {diagKey && (
                        <span
                          className="truncate text-[10px] font-medium"
                          style={{
                            color: active ? "var(--ps-accent)" : "var(--ps-text-muted)",
                          }}
                        >
                          {t(diagKey)}
                        </span>
                      )}
                      {active && (
                        <Check
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: "var(--ps-accent)" }}
                        />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    );
  };

  const decodeFontChoiceValue = (val: string): FontChoice => {
    if (!val) return { kind: "system", family: "" };
    if (val.startsWith("pack:")) {
      const id = val.slice("pack:".length);
      const pack = fontCatalog.packs.find((p) => p.id === id);
      if (pack) return { kind: "pack", family: pack.family, packId: pack.id };
    }
    if (val.startsWith("custom:")) {
      const file = val.slice("custom:".length);
      const custom = fontCatalog.customFiles.find((c) => c.file === file);
      if (custom) return { kind: "custom", family: custom.family, file: custom.file };
    }
    if (val.startsWith("sys:")) {
      return { kind: "system", family: val.slice("sys:".length) };
    }
    return { kind: "system", family: "" };
  };

  const handleDownloadPack = async (pack: FontPackInfo) => {
    setDownloadingPackId(pack.id);
    setFontNotice(null);
    setDownloadProgress((prev) => ({
      ...prev,
      [pack.id]: { id: pack.id, received: 0, total: pack.sizeBytes },
    }));
    try {
      await downloadFontPack(pack.id);
      await refreshFontCatalog();
      setFontNotice({
        ok: true,
        text: t("fonts.statusDownloaded", { name: pack.name }),
      });
    } catch (err) {
      setFontNotice({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDownloadingPackId(null);
    }
  };

  const handleApplyPack = async (pack: FontPackInfo) => {
    if (pack.role === "mono") {
      await updateFontSettings(
        {
          ...fontSettings,
          monoFont: { kind: "pack", family: pack.family, packId: pack.id },
        },
        t("fonts.statusApplied", { name: pack.name }),
      );
      return;
    }
    if (pack.role === "cjk") {
      const nextUi =
        fontSettings.uiFont.kind === "system"
          ? { kind: "system" as const, family: "" }
          : fontSettings.uiFont;
      await updateFontSettings(
        {
          ...fontSettings,
          uiFont: nextUi,
          cjkFallback: pack.family,
        },
        t("fonts.statusApplied", { name: pack.name }),
      );
      return;
    }
    await updateFontSettings(
      {
        ...fontSettings,
        uiFont: { kind: "pack", family: pack.family, packId: pack.id },
      },
      t("fonts.statusApplied", { name: pack.name }),
    );
  };

  const handleDeletePack = async (pack: FontPackInfo) => {
    try {
      await deleteFontPack(pack.id);
      await refreshFontCatalog();
      let next = { ...fontSettings };
      let changed = false;
      if (next.uiFont.kind === "pack" && next.uiFont.packId === pack.id) {
        next.uiFont = { kind: "system", family: "" };
        changed = true;
      }
      if (next.monoFont.kind === "pack" && next.monoFont.packId === pack.id) {
        next.monoFont = { kind: "system", family: "" };
        changed = true;
      }
      if (next.cjkFallback === pack.family) {
        next.cjkFallback = "";
        changed = true;
      }
      if (changed) {
        await updateFontSettings(next, t("fonts.statusDeleted"));
      } else {
        setFontNotice({ ok: true, text: t("fonts.statusDeleted") });
      }
    } catch (err) {
      setFontNotice({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleImportCustomFont = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImportingFont(true);
    setFontNotice(null);
    try {
      const buf = await file.arrayBuffer();
      const b64 = arrayBufferToBase64(buf);
      const res = await importFontBytes(file.name, b64);
      await refreshFontCatalog();
      setFontNotice({
        ok: true,
        text: t("fonts.statusImported", { name: res.family }),
      });
    } catch (err) {
      setFontNotice({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setImportingFont(false);
    }
  };

  const handleDeleteCustomFont = async (custom: CustomFontFile) => {
    try {
      await deleteCustomFont(custom.file);
      await refreshFontCatalog();
      let next = { ...fontSettings };
      let changed = false;
      if (next.uiFont.kind === "custom" && next.uiFont.file === custom.file) {
        next.uiFont = { kind: "system", family: "" };
        changed = true;
      }
      if (next.monoFont.kind === "custom" && next.monoFont.file === custom.file) {
        next.monoFont = { kind: "system", family: "" };
        changed = true;
      }
      if (next.cjkFallback === custom.family) {
        next.cjkFallback = "";
        changed = true;
      }
      if (changed) {
        await updateFontSettings(next, t("fonts.statusDeleted"));
      } else {
        setFontNotice({ ok: true, text: t("fonts.statusDeleted") });
      }
    } catch (err) {
      setFontNotice({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    }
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
    setProfileNotice(t("settingsPage.profiles.switchedNotice", { name: profile.name }));
    window.setTimeout(() => setProfileNotice(null), 2200);
  };

  const handleSaveAsNewProfile = async () => {
    const name =
      newProfileName.trim() ||
      settings.textModel.trim() ||
      t("settingsPage.profiles.defaultProfileName", {
        count: (settings.savedProfiles?.length ?? 0) + 1,
      });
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
    setProfileNotice(t("settingsPage.profiles.savedProfileNotice", { name }));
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
    <div className="mx-auto max-w-[1040px] space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight text-[var(--ps-text)]">
            {t("settingsPage.title")}
          </h1>
          <p className="mt-0.5 text-xs text-[var(--ps-text-secondary)]">
            {t("settingsPage.subtitle")}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleSave()}
          className="ps-btn-primary flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium"
        >
          <Save className="h-3.5 w-3.5" />
          <span>{t("settingsPage.saveSettings")}</span>
        </button>
      </header>

      {savedNotice && (
        <div
          className="rounded-lg border px-3 py-2 text-xs"
          style={{
            borderColor: "var(--ps-positive)",
            backgroundColor: "var(--ps-positive-soft)",
            color: "var(--ps-positive)",
          }}
        >
          {t("settingsPage.savedNotice")}
        </div>
      )}

      {/* Horizontal Segmented Tab Bar */}
      <div className="border-b border-[var(--ps-hairline)]">
        <nav
          role="tablist"
          aria-label={t("settingsPage.tabs.navAriaLabel")}
          className="-mb-px flex items-center gap-6 overflow-x-auto"
        >
          {SETTINGS_TABS.map((tab) => {
            const active = activeTab === tab.id;
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`settings-tab-${tab.id}`}
                aria-selected={active}
                aria-controls={`settings-tabpanel-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className="relative inline-flex shrink-0 items-center gap-2 bg-transparent pb-3 pt-1 text-[13px] transition-colors focus-visible:outline-none"
                style={{
                  color: active ? "var(--ps-text)" : "var(--ps-text-secondary)",
                  fontWeight: active ? 600 : 500,
                }}
              >
                <Icon
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: active ? "var(--ps-accent)" : "var(--ps-text-muted)" }}
                />
                <span>{t(`settingsPage.tabs.${tab.id}`)}</span>
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] rounded-full"
                    style={{ backgroundColor: "var(--ps-accent)" }}
                  />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {activeTab === "appearance" && (
        <div
          role="tabpanel"
          id="settings-tabpanel-appearance"
          aria-labelledby="settings-tab-appearance"
          className="space-y-6"
        >
          {/* Appearance: 3x3 Theme & Palette Matrix + Fonts */}
          <section
            id="appearance-fonts-settings"
            className="ps-surface-card space-y-5 p-5"
            style={
              scrollToSection === "appearance-fonts-settings"
                ? { borderColor: "var(--ps-accent)" }
                : undefined
            }
          >
            {/* 3x3 Theme & Palette Matrix */}
            <div
              className="space-y-3 pb-5"
              style={{ borderBottom: "1px solid var(--ps-hairline)" }}
            >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-sm font-semibold" style={{ color: "var(--ps-text)" }}>
                {t("settingsPage.themeMatrix.title")}
              </div>
              <p className="text-xs" style={{ color: "var(--ps-text-secondary)" }}>
                {t("settingsPage.themeMatrix.desc")}
              </p>
            </div>

            {/* 3-Way Appearance Mode Selector */}
            <div
              className="inline-flex rounded-lg border p-0.5 text-xs"
              role="group"
              aria-label={t("settingsPage.themeMatrix.modeLabel")}
              style={{
                borderColor: "var(--ps-hairline)",
                backgroundColor: "var(--ps-raised)",
              }}
            >
              {(
                [
                  ["light", t("settingsPage.themeMatrix.modeLight")],
                  ["dark", t("settingsPage.themeMatrix.modeDark")],
                  ["system", t("settingsPage.themeMatrix.modeSystem")],
                ] as [ThemeMode, string][]
              ).map(([modeVal, label]) => {
                const active = themeSettings.mode === modeVal;
                return (
                  <button
                    key={modeVal}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      void updateThemeSettings({
                        ...themeSettings,
                        mode: modeVal,
                      })
                    }
                    className="rounded-md px-3 py-1 font-medium transition focus-visible:outline-none"
                    style={
                      active
                        ? {
                            backgroundColor: "var(--ps-card)",
                            color: "var(--ps-accent)",
                            boxShadow: "0 1px 2px rgba(0, 0, 0, 0.14)",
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

          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ps-text-secondary)]">
            <input
              type="checkbox"
              checked={themeSettings.splitLightDark}
              onChange={(e) =>
                void updateThemeSettings({
                  ...themeSettings,
                  splitLightDark: e.target.checked,
                })
              }
            />
            <span>{t("settingsPage.themeMatrix.splitToggle")}</span>
          </label>

          {themeSettings.splitLightDark ? (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              {renderPaletteMatrix({
                title: t("settingsPage.themeMatrix.lightPaletteTitle"),
                selectedBase: themeSettings.base,
                selectedAccent: themeSettings.accent,
                previewMode: "light",
                onSelect: (base, accent) =>
                  void updateThemeSettings({
                    ...themeSettings,
                    base,
                    accent,
                  }),
              })}
              {renderPaletteMatrix({
                title: t("settingsPage.themeMatrix.darkPaletteTitle"),
                selectedBase: themeSettings.darkBase,
                selectedAccent: themeSettings.darkAccent,
                previewMode: "dark",
                onSelect: (darkBase, darkAccent) =>
                  void updateThemeSettings({
                    ...themeSettings,
                    darkBase,
                    darkAccent,
                  }),
              })}
            </div>
          ) : (
            renderPaletteMatrix({
              selectedBase: themeSettings.base,
              selectedAccent: themeSettings.accent,
              previewMode: resolveEffectiveTheme(themeSettings).resolvedMode,
              onSelect: (base, accent) =>
                void updateThemeSettings({
                  ...themeSettings,
                  base,
                  accent,
                }),
            })
          )}
        </div>

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: "var(--ps-text)" }}>
              <Type className="h-4 w-4" style={{ color: "var(--ps-accent)" }} />
              <span>{t("fonts.sectionTitle")}</span>
            </div>
            <p className="text-xs" style={{ color: "var(--ps-text-secondary)" }}>
              {t("fonts.sectionDesc")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void updateFontSettings(DEFAULT_FONT_SETTINGS, t("fonts.statusReset"))}
            className="ps-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t("fonts.resetDefaults")}</span>
          </button>
        </div>

        {fontNotice && (
          <div
            className="rounded-lg border px-3 py-2 text-xs"
            style={{
              borderColor: fontNotice.ok ? "var(--ps-positive)" : "var(--ps-negative)",
              backgroundColor: "var(--ps-raised)",
              color: fontNotice.ok ? "var(--ps-positive)" : "var(--ps-negative)",
            }}
          >
            {fontNotice.text}
          </div>
        )}

        {/* Font Selectors */}
        <div className="grid grid-cols-1 gap-4 text-xs md:grid-cols-3">
          {/* UI Font */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium" style={{ color: "var(--ps-text-secondary)" }}>
              {t("fonts.uiFontLabel")}
            </label>
            <select
              value={(() => {
                const encoded = encodeFontChoiceValue(fontSettings.uiFont);
                const knownSystem = SYSTEM_UI_FONT_PRESETS.some(
                  (f) => f === fontSettings.uiFont.family,
                );
                if (
                  fontSettings.uiFont.kind === "system" &&
                  fontSettings.uiFont.family &&
                  !knownSystem
                ) {
                  return "__custom_text__";
                }
                return encoded;
              })()}
              onChange={(e) => {
                if (e.target.value === "__custom_text__") return;
                void updateFontSettings({
                  ...fontSettings,
                  uiFont: decodeFontChoiceValue(e.target.value),
                });
              }}
              className="h-8 w-full rounded-lg border px-2.5 text-xs focus-visible:outline-none"
              style={{
                borderColor: "var(--ps-hairline-strong)",
                backgroundColor: "var(--ps-raised)",
                color: "var(--ps-text)",
              }}
            >
              <option value="">{t("fonts.systemDefault")}</option>
              <optgroup label={t("fonts.groupSystem")}>
                {SYSTEM_UI_FONT_PRESETS.map((fam) => (
                  <option key={fam} value={`sys:${fam}`}>
                    {fam}
                  </option>
                ))}
                {fontSettings.uiFont.kind === "system" &&
                  fontSettings.uiFont.family &&
                  !SYSTEM_UI_FONT_PRESETS.some((f) => f === fontSettings.uiFont.family) && (
                    <option value="__custom_text__">{fontSettings.uiFont.family}</option>
                  )}
              </optgroup>
              {fontCatalog.packs.some((p) => p.installed && p.role !== "mono") && (
                <optgroup label={t("fonts.groupPacks")}>
                  {fontCatalog.packs
                    .filter((p) => p.installed && p.role !== "mono")
                    .map((p) => (
                      <option key={p.id} value={`pack:${p.id}`}>
                        {p.name}
                      </option>
                    ))}
                </optgroup>
              )}
              {fontCatalog.customFiles.length > 0 && (
                <optgroup label={t("fonts.groupCustom")}>
                  {fontCatalog.customFiles.map((c) => (
                    <option key={c.file} value={`custom:${c.file}`}>
                      {c.family}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <input
              type="text"
              value={fontSettings.uiFont.kind === "system" ? fontSettings.uiFont.family : ""}
              onChange={(e) => {
                void updateFontSettings({
                  ...fontSettings,
                  uiFont: { kind: "system", family: e.target.value },
                });
              }}
              placeholder={t("fonts.customSystemPlaceholder")}
              className="h-8 w-full rounded-lg border px-2.5 text-xs focus-visible:outline-none"
              style={{
                borderColor: "var(--ps-hairline-strong)",
                backgroundColor: "var(--ps-raised)",
                color: "var(--ps-text)",
              }}
            />
          </div>

          {/* Monospace Font */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium" style={{ color: "var(--ps-text-secondary)" }}>
              {t("fonts.monoFontLabel")}
            </label>
            <select
              value={(() => {
                const encoded = encodeFontChoiceValue(fontSettings.monoFont);
                const knownSystem = SYSTEM_MONO_FONT_PRESETS.some(
                  (f) => f === fontSettings.monoFont.family,
                );
                if (
                  fontSettings.monoFont.kind === "system" &&
                  fontSettings.monoFont.family &&
                  !knownSystem
                ) {
                  return "__custom_text__";
                }
                return encoded;
              })()}
              onChange={(e) => {
                if (e.target.value === "__custom_text__") return;
                void updateFontSettings({
                  ...fontSettings,
                  monoFont: decodeFontChoiceValue(e.target.value),
                });
              }}
              className="h-8 w-full rounded-lg border px-2.5 text-xs focus-visible:outline-none"
              style={{
                borderColor: "var(--ps-hairline-strong)",
                backgroundColor: "var(--ps-raised)",
                color: "var(--ps-text)",
              }}
            >
              <option value="">{t("fonts.systemDefault")}</option>
              <optgroup label={t("fonts.groupSystem")}>
                {SYSTEM_MONO_FONT_PRESETS.map((fam) => (
                  <option key={fam} value={`sys:${fam}`}>
                    {fam}
                  </option>
                ))}
                {fontSettings.monoFont.kind === "system" &&
                  fontSettings.monoFont.family &&
                  !SYSTEM_MONO_FONT_PRESETS.some((f) => f === fontSettings.monoFont.family) && (
                    <option value="__custom_text__">{fontSettings.monoFont.family}</option>
                  )}
              </optgroup>
              {fontCatalog.packs.some((p) => p.installed && p.role === "mono") && (
                <optgroup label={t("fonts.groupPacks")}>
                  {fontCatalog.packs
                    .filter((p) => p.installed && p.role === "mono")
                    .map((p) => (
                      <option key={p.id} value={`pack:${p.id}`}>
                        {p.name}
                      </option>
                    ))}
                </optgroup>
              )}
              {fontCatalog.customFiles.length > 0 && (
                <optgroup label={t("fonts.groupCustom")}>
                  {fontCatalog.customFiles.map((c) => (
                    <option key={c.file} value={`custom:${c.file}`}>
                      {c.family}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <input
              type="text"
              value={fontSettings.monoFont.kind === "system" ? fontSettings.monoFont.family : ""}
              onChange={(e) => {
                void updateFontSettings({
                  ...fontSettings,
                  monoFont: { kind: "system", family: e.target.value },
                });
              }}
              placeholder={t("fonts.customMonoPlaceholder")}
              className="h-8 w-full rounded-lg border px-2.5 font-mono text-xs focus-visible:outline-none"
              style={{
                borderColor: "var(--ps-hairline-strong)",
                backgroundColor: "var(--ps-raised)",
                color: "var(--ps-text)",
              }}
            />
          </div>

          {/* CJK Fallback */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium" style={{ color: "var(--ps-text-secondary)" }}>
              {t("fonts.cjkFallbackLabel")}
            </label>
            <select
              value={fontSettings.cjkFallback ?? ""}
              onChange={(e) => {
                void updateFontSettings({
                  ...fontSettings,
                  cjkFallback: e.target.value,
                });
              }}
              className="h-8 w-full rounded-lg border px-2.5 text-xs focus-visible:outline-none"
              style={{
                borderColor: "var(--ps-hairline-strong)",
                backgroundColor: "var(--ps-raised)",
                color: "var(--ps-text)",
              }}
            >
              <option value="">{t("fonts.noneOption")}</option>
              <optgroup label={t("fonts.groupSystem")}>
                <option value="Microsoft YaHei UI">Microsoft YaHei UI</option>
                <option value="PingFang SC">PingFang SC</option>
                <option value="DengXian">DengXian</option>
                <option value="SimSun">SimSun</option>
              </optgroup>
              {fontCatalog.packs.some((p) => p.installed && p.role === "cjk") && (
                <optgroup label={t("fonts.groupPacks")}>
                  {fontCatalog.packs
                    .filter((p) => p.installed && p.role === "cjk")
                    .map((p) => (
                      <option key={p.id} value={p.family}>
                        {p.name}
                      </option>
                    ))}
                </optgroup>
              )}
              {fontCatalog.customFiles.length > 0 && (
                <optgroup label={t("fonts.groupCustom")}>
                  {fontCatalog.customFiles.map((c) => (
                    <option key={c.file} value={c.family}>
                      {c.family}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
        </div>

        {/* Live Typography Preview */}
        <div
          className="space-y-2 rounded-lg border p-3"
          style={{
            borderColor: "var(--ps-hairline)",
            backgroundColor: "var(--ps-raised)",
          }}
        >
          <div className="text-[11px] font-medium" style={{ color: "var(--ps-text-muted)" }}>
            {t("fonts.previewTitle")}
          </div>
          <p className="font-sans text-sm leading-relaxed" style={{ color: "var(--ps-text)" }}>
            {t("fonts.previewSampleText")}
          </p>
          <div className="flex flex-wrap items-center gap-4 text-xs" style={{ color: "var(--ps-text-secondary)" }}>
            <span>
              {t("fonts.previewDigitsLabel")}{" "}
              <strong className="tnum font-semibold" style={{ color: "var(--ps-text)" }}>
                0123456789
              </strong>
            </span>
            <span>
              {t("fonts.previewCodeLabel")}{" "}
              <code
                className="rounded border px-1.5 py-0.5 text-[11px]"
                style={{
                  borderColor: "var(--ps-hairline-strong)",
                  backgroundColor: "var(--ps-card)",
                  color: "var(--ps-accent)",
                }}
              >
                const due = 42;
              </code>
            </span>
          </div>
        </div>

        {/* Official Font Packs Catalog */}
        <div className="space-y-2 pt-1">
          <div>
            <div className="text-xs font-semibold" style={{ color: "var(--ps-text)" }}>
              {t("fonts.packsTitle")}
            </div>
            <p className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
              {t("fonts.packsSubtitle")}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {fontCatalog.packs.map((pack) => {
              const isDownloading = downloadingPackId === pack.id;
              const prog = downloadProgress[pack.id];
              const pct =
                prog && prog.total > 0
                  ? Math.min(100, Math.round((prog.received / prog.total) * 100))
                  : 0;
              const isActive =
                (fontSettings.uiFont.kind === "pack" && fontSettings.uiFont.packId === pack.id) ||
                (fontSettings.monoFont.kind === "pack" && fontSettings.monoFont.packId === pack.id) ||
                fontSettings.cjkFallback === pack.family;
              const roleLabel =
                pack.role === "mono"
                  ? t("fonts.roleMono")
                  : pack.role === "cjk"
                    ? t("fonts.roleCjk")
                    : t("fonts.roleSans");
              const sizeMb = (pack.sizeBytes / (1024 * 1024)).toFixed(1);

              return (
                <div
                  key={pack.id}
                  className="flex flex-col justify-between gap-2 rounded-lg border p-3"
                  style={{
                    borderColor: isActive ? "var(--ps-accent)" : "var(--ps-hairline)",
                    backgroundColor: isActive ? "var(--ps-accent-soft)" : "var(--ps-raised)",
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-medium" style={{ color: "var(--ps-text)" }}>
                          {pack.name}
                        </span>
                        <span
                          className="rounded border px-1.5 py-0.5 text-[10px]"
                          style={{
                            borderColor: "var(--ps-hairline-strong)",
                            color: "var(--ps-text-secondary)",
                          }}
                        >
                          {roleLabel}
                        </span>
                        <span
                          className="rounded border px-1.5 py-0.5 font-mono text-[10px]"
                          style={{
                            borderColor: "var(--ps-hairline-strong)",
                            color: "var(--ps-text-muted)",
                          }}
                        >
                          {pack.license}
                        </span>
                      </div>
                      <div className="tnum text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
                        {t("fonts.sizeMb", { mb: sizeMb })}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {pack.installed ? (
                        <>
                          <span
                            className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium"
                            style={{
                              borderColor: "var(--ps-positive)",
                              color: "var(--ps-positive)",
                            }}
                          >
                            <Check className="h-3 w-3" />
                            <span>{isActive ? t("fonts.activeBadge") : t("fonts.installedBadge")}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleApplyPack(pack)}
                            className="ps-btn-primary rounded-md px-2.5 py-1 text-[11px] font-medium"
                          >
                            {t("fonts.apply")}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeletePack(pack)}
                            aria-label={t("fonts.delete")}
                            title={t("fonts.delete")}
                            className="ps-btn-secondary rounded-md p-1"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={downloadingPackId !== null}
                          onClick={() => void handleDownloadPack(pack)}
                          className="ps-btn-secondary inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                        >
                          <Download className="h-3 w-3" />
                          <span className="tnum">
                            {isDownloading
                              ? t("fonts.downloading", { pct })
                              : t("fonts.download")}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  {isDownloading && (
                    <div
                      className="h-1.5 w-full overflow-hidden rounded-full"
                      style={{ backgroundColor: "var(--ps-card)" }}
                    >
                      <div
                        className="h-full transition-all duration-150"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: "var(--ps-accent)",
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Custom Local Font Import */}
        <div
          className="space-y-2.5 pt-3"
          style={{ borderTop: "1px solid var(--ps-hairline)" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold" style={{ color: "var(--ps-text)" }}>
                {t("fonts.customFontsTitle")}
              </div>
              <p className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
                {t("fonts.customFontsHint")}
              </p>
            </div>

            <label className="ps-btn-secondary inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium">
              <Upload className="h-3.5 w-3.5" />
              <span>{importingFont ? t("fonts.importing") : t("fonts.importButton")}</span>
              <input
                type="file"
                accept=".ttf,.otf,.woff2"
                disabled={importingFont}
                className="hidden"
                onChange={(e) => void handleImportCustomFont(e)}
              />
            </label>
          </div>

          {fontCatalog.customFiles.length === 0 ? (
            <div className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
              {t("fonts.noCustomFonts")}
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {fontCatalog.customFiles.map((custom) => {
                const sizeMb = (custom.sizeBytes / (1024 * 1024)).toFixed(2);
                return (
                  <div
                    key={custom.file}
                    className="flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs"
                    style={{
                      borderColor: "var(--ps-hairline-strong)",
                      backgroundColor: "var(--ps-raised)",
                    }}
                  >
                    <span className="font-medium" style={{ color: "var(--ps-text)" }}>
                      {custom.family}
                    </span>
                    <span className="tnum font-mono text-[10px]" style={{ color: "var(--ps-text-muted)" }}>
                      {custom.file} · {t("fonts.sizeMb", { mb: sizeMb })}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void updateFontSettings(
                          {
                            ...fontSettings,
                            uiFont: { kind: "custom", family: custom.family, file: custom.file },
                          },
                          t("fonts.statusApplied", { name: custom.family }),
                        )
                      }
                      className="ps-btn-secondary rounded px-2 py-0.5 text-[10px]"
                    >
                      {t("fonts.applyAsUi")}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void updateFontSettings(
                          {
                            ...fontSettings,
                            monoFont: { kind: "custom", family: custom.family, file: custom.file },
                          },
                          t("fonts.statusApplied", { name: custom.family }),
                        )
                      }
                      className="ps-btn-secondary rounded px-2 py-0.5 text-[10px]"
                    >
                      {t("fonts.applyAsMono")}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void updateFontSettings(
                          {
                            ...fontSettings,
                            cjkFallback: custom.family,
                          },
                          t("fonts.statusApplied", { name: custom.family }),
                        )
                      }
                      className="ps-btn-secondary rounded px-2 py-0.5 text-[10px]"
                    >
                      {t("fonts.applyAsCjk")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteCustomFont(custom)}
                      aria-label={t("fonts.delete")}
                      title={t("fonts.delete")}
                      className="rounded p-1 hover:opacity-80"
                      style={{ color: "var(--ps-text-muted)" }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
          </section>

          {/* Study Language Mode: Monolingual vs Bilingual Preferences */}
          <section
            id="study-language-settings"
            data-tour="settings-study-language"
            className="ps-surface-card space-y-4 p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--ps-text)]">
                  <span>{t("settingsPage.studyLang.title")}</span>
                  <span
                    className="rounded border px-1.5 py-0.5 text-[10px] font-medium"
                    style={
                      langPrefs.mode === "bilingual"
                        ? {
                            borderColor: "var(--ps-accent)",
                            backgroundColor: "var(--ps-accent-soft)",
                            color: "var(--ps-accent)",
                          }
                        : {
                            borderColor: "var(--ps-hairline-strong)",
                            backgroundColor: "var(--ps-raised)",
                            color: "var(--ps-text-secondary)",
                          }
                    }
                  >
                    {langPrefs.mode === "bilingual"
                      ? t("settingsPage.studyLang.bilingualBadge", {
                          target: t(`settingsPage.langShort.${langPrefs.targetLang}`),
                          support: t(`settingsPage.langShort.${langPrefs.supportLang}`),
                        })
                      : t("settingsPage.studyLang.monolingualBadge")}
                  </span>
                </div>
                <p className="text-xs text-[var(--ps-text-secondary)]">
                  {t("settingsPage.studyLang.desc")}
                </p>
              </div>

              <div className="flex rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] p-0.5 text-xs">
                {(
                  [
                    ["monolingual", t("settingsPage.studyLang.modeMonolingual")],
                    ["bilingual", t("settingsPage.studyLang.modeBilingual")],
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
                    className="rounded-md px-3 py-1.5 font-medium transition"
                    style={
                      langPrefs.mode === m
                        ? {
                            backgroundColor: "var(--ps-card)",
                            color: "var(--ps-accent)",
                            boxShadow: "0 1px 2px rgba(0, 0, 0, 0.14)",
                          }
                        : {
                            color: "var(--ps-text-secondary)",
                          }
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {langPrefs.mode === "bilingual" && (
              <div className="grid grid-cols-1 gap-3 border-t border-[var(--ps-hairline)] pt-4 text-xs md:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                    {t("settingsPage.studyLang.targetLabel")}
                  </label>
                  <select
                    value={langPrefs.targetLang}
                    onChange={(e) => {
                      const next = { ...langPrefs, targetLang: e.target.value as StudyLangCode };
                      setLangPrefs(next);
                      void saveStudyLanguagePrefs(next).then(setLangPrefs);
                    }}
                    className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                  >
                    {STUDY_LANG_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {t(`settingsPage.langNames.${opt.code}`)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                    {t("settingsPage.studyLang.supportLabel")}
                  </label>
                  <select
                    value={langPrefs.supportLang}
                    onChange={(e) => {
                      const next = { ...langPrefs, supportLang: e.target.value as StudyLangCode };
                      setLangPrefs(next);
                      void saveStudyLanguagePrefs(next).then(setLangPrefs);
                    }}
                    className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                  >
                    {STUDY_LANG_OPTIONS.filter(
                      (opt) => opt.code === "other" || opt.code !== langPrefs.targetLang,
                    ).map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {t(`settingsPage.langNames.${opt.code}`)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                    {t("settingsPage.studyLang.visibilityLabel")}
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
                    className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                  >
                    <option value="hide_first">
                      {t("settingsPage.studyLang.visHideFirst", {
                        lang: t(`settingsPage.langShort.${langPrefs.supportLang}`),
                      })}
                    </option>
                    <option value="always_show">
                      {t("settingsPage.studyLang.visAlwaysShow")}
                    </option>
                    <option value="force_hide">
                      {t("settingsPage.studyLang.visForceHide", {
                        lang: t(`settingsPage.langShort.${langPrefs.supportLang}`),
                      })}
                    </option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                    {t("settingsPage.studyLang.orderLabel")}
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
                    className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                  >
                    <option value="support_then_options">
                      {t("settingsPage.studyLang.orderSupportThenOptions")}
                    </option>
                    <option value="options_then_support">
                      {t("settingsPage.studyLang.orderOptionsThenSupport")}
                    </option>
                    <option value="answer_then_support">
                      {t("settingsPage.studyLang.orderAnswerThenSupport")}
                    </option>
                  </select>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === "ai" && (
        <div
          role="tabpanel"
          id="settings-tabpanel-ai"
          aria-labelledby="settings-tab-ai"
          className="space-y-6"
        >
          <div data-tour="settings-ai-provider" className="space-y-6">
          {/* Saved Custom AI Profiles + Non-Destructive Template Fill */}
          <section
            id="ai-profiles-settings"
            className="ps-surface-card space-y-4 p-5"
          >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold" style={{ color: "var(--ps-text)" }}>
              {t("settingsPage.profiles.title")}
            </div>
            <p className="mt-0.5 text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
              {t("settingsPage.profiles.desc")}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              data-tour="settings-manual-bridge"
              value=""
              onChange={(e) => {
                const preset = PROVIDER_PRESETS.find((p) => p.id === e.target.value);
                if (preset) applyPreset(preset);
              }}
              className="h-7 rounded-md border px-2 text-[11px] focus-visible:outline-none"
              style={{
                borderColor: "var(--ps-hairline-strong)",
                backgroundColor: "var(--ps-raised)",
                color: "var(--ps-text-secondary)",
              }}
            >
              <option value="">
                {t("settingsPage.profiles.templatePlaceholder")}
              </option>
              {PROVIDER_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {t(`settingsPage.providerPresets.${preset.id}`)}
                </option>
              ))}
            </select>

            <HelpTip title={t("helpTip.manualBridgeTitle")} placement="bottom">
              {t("helpTip.manualBridgeBody")}
            </HelpTip>

            <button
              type="button"
              onClick={handleNewBlankCustom}
              className="ps-btn-secondary h-7 rounded-md px-2.5 text-[11px]"
            >
              {t("settingsPage.profiles.newCustom")}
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
                    aria-label={t("settingsPage.profiles.deleteProfile")}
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
            placeholder={t("settingsPage.profiles.newNamePlaceholder")}
            className="h-7 min-w-[220px] flex-1 rounded-md border px-2.5 text-xs focus-visible:outline-none"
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
            <span>{t("settingsPage.profiles.saveAsNew")}</span>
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
        <div
          className="rounded-xl border px-4 py-3 text-xs"
          style={{
            borderColor: "var(--ps-accent)",
            backgroundColor: "var(--ps-accent-soft)",
            color: "var(--ps-text)",
          }}
        >
          <div className="font-medium" style={{ color: "var(--ps-accent)" }}>
            {t("settingsPage.manualBridge.title")}
          </div>
          <p className="mt-1 text-[11px]" style={{ color: "var(--ps-text-secondary)" }}>
            {t("settingsPage.manualBridge.desc")}
          </p>
        </div>
      )}

          {/* Text & Vision Model Cards */}
          <div id="ai-models-settings" className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {/* Text Model Card */}
            <section className="ps-surface-card space-y-3.5 p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[var(--ps-text)]">
                  {t("settingsPage.models.textTitle")}
                </h2>
                <button
                  type="button"
                  disabled={testingText}
                  onClick={() => void handleTestText()}
                  className="ps-btn-secondary flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] disabled:opacity-50"
                >
                  <PlugZap className="h-3 w-3 text-[var(--ps-accent)]" />
                  <span>{testingText ? t("settingsPage.models.testing") : t("settingsPage.models.test")}</span>
                </button>
              </div>

              <div className="space-y-2.5">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                    {t("settingsPage.models.baseUrlLabel")}
                  </label>
                  <input
                    value={settings.textBaseUrl}
                    onChange={(e) => setSettings({ ...settings, textBaseUrl: e.target.value })}
                    className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                    {t("settingsPage.models.apiKeyLabel")}
                  </label>
                  <input
                    type="password"
                    value={settings.textApiKey}
                    onChange={(e) => setSettings({ ...settings, textApiKey: e.target.value })}
                    placeholder="sk-..."
                    className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                    {t("settingsPage.models.modelIdLabel")}
                  </label>
                  <input
                    value={settings.textModel}
                    onChange={(e) => setSettings({ ...settings, textModel: e.target.value })}
                    className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                    {t("settingsPage.models.reasoningLabel")}
                  </label>
                  <select
                    value={settings.textReasoningEffort || "default"}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        textReasoningEffort: e.target.value as ReasoningEffort,
                      })
                    }
                    className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                  >
                    <option value="default">{t("settingsPage.models.reasoningDefault")}</option>
                    <option value="none">{t("settingsPage.models.reasoningNone")}</option>
                    <option value="low">{t("settingsPage.models.reasoningLow")}</option>
                    <option value="medium">{t("settingsPage.models.reasoningMedium")}</option>
                    <option value="high">{t("settingsPage.models.reasoningHigh")}</option>
                  </select>
                </div>
              </div>

              {textResult && (
                <div
                  className="flex items-center gap-2 rounded-lg p-2 text-[11px]"
                  style={{
                    backgroundColor: textResult.ok
                      ? "var(--ps-positive-soft)"
                      : "var(--ps-negative-soft)",
                    color: textResult.ok ? "var(--ps-positive)" : "var(--ps-negative)",
                  }}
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
            </section>

            {/* Vision Model Card */}
            <section className="ps-surface-card space-y-3.5 p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[var(--ps-text)]">
                  {t("settingsPage.models.visionTitle")}
                </h2>
                <button
                  type="button"
                  disabled={testingVision}
                  onClick={() => void handleTestVision()}
                  className="ps-btn-secondary flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] disabled:opacity-50"
                >
                  <PlugZap className="h-3 w-3 text-[var(--ps-accent)]" />
                  <span>{testingVision ? t("settingsPage.models.testing") : t("settingsPage.models.test")}</span>
                </button>
              </div>

              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-3 py-2 text-xs text-[var(--ps-text-secondary)]">
                <input
                  type="checkbox"
                  checked={settings.visionSameAsText}
                  onChange={(e) => setSettings({ ...settings, visionSameAsText: e.target.checked })}
                />
                <span>{t("settingsPage.models.reuseText")}</span>
              </label>

              {!settings.visionSameAsText && (
                <div className="space-y-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {t("settingsPage.models.visionBaseUrlLabel")}
                    </label>
                    <input
                      value={settings.visionBaseUrl}
                      onChange={(e) => setSettings({ ...settings, visionBaseUrl: e.target.value })}
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {t("settingsPage.models.visionApiKeyLabel")}
                    </label>
                    <input
                      type="password"
                      value={settings.visionApiKey}
                      onChange={(e) => setSettings({ ...settings, visionApiKey: e.target.value })}
                      placeholder="sk-..."
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {t("settingsPage.models.visionModelIdLabel")}
                    </label>
                    <input
                      value={settings.visionModel}
                      onChange={(e) => setSettings({ ...settings, visionModel: e.target.value })}
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>
                </div>
              )}

              {visionResult && (
                <div
                  className="flex items-center gap-2 rounded-lg p-2 text-[11px]"
                  style={{
                    backgroundColor: visionResult.ok
                      ? "var(--ps-positive-soft)"
                      : "var(--ps-negative-soft)",
                    color: visionResult.ok ? "var(--ps-positive)" : "var(--ps-negative)",
                  }}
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
            </section>
          </div>
          </div>

          {/* Dynamic Real-Time AI Quiz Settings */}
          <section
            id="dynamic-quiz-settings"
            className="ps-surface-card space-y-4 p-5"
            style={
              scrollToSection === "dynamic-quiz-settings"
                ? { borderColor: "var(--ps-accent)" }
                : undefined
            }
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[var(--ps-text)]">
                  {t("settingsPage.dynamicQuiz.title")}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
                  {t("settingsPage.dynamicQuiz.desc")}
                </p>
              </div>
              {dynSavedNotice && (
                <span className="text-xs font-medium text-[var(--ps-positive)]">
                  {t("settingsPage.dynamicQuiz.saved")}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-3">
              <div>
                <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                  <span>{t("settingsPage.dynamicQuiz.targetBuffer")}</span>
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
                />
              </div>

              <div>
                <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                  <span>{t("settingsPage.dynamicQuiz.batchSize")}</span>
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
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[var(--ps-text-secondary)]">
                  {t("settingsPage.dynamicQuiz.dailyLimit")}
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
                  className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[11px] text-[var(--ps-text-secondary)]">
                {t("settingsPage.dynamicQuiz.enabledAngles")}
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
                    {t(`settingsPage.probeAngles.${angle}`)}
                  </button>
                );
              })}
            </div>

            <div className="space-y-3 border-t border-[var(--ps-hairline)] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--ps-text)]">
                  {t("settingsPage.dynamicQuiz.modelSourceLabel")}
                </span>
                <div className="inline-flex rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] p-0.5 text-[11px]">
                  {(
                    [
                      ["main", t("settingsPage.dynamicQuiz.sourceMain")],
                      ["profile", t("settingsPage.dynamicQuiz.sourceProfile")],
                      ["custom", t("settingsPage.dynamicQuiz.sourceCustom")],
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

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <label className="text-[var(--ps-text-secondary)]">
                  {t("settingsPage.dynamicQuiz.reasoningLabel")}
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
                  className="h-8 min-w-[240px] rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                >
                  <option value="inherit">{t("settingsPage.dynamicQuiz.reasoningInherit")}</option>
                  <option value="default">{t("settingsPage.dynamicQuiz.reasoningDefault")}</option>
                  <option value="none">{t("settingsPage.models.reasoningNone")}</option>
                  <option value="low">{t("settingsPage.models.reasoningLow")}</option>
                  <option value="medium">{t("settingsPage.models.reasoningMedium")}</option>
                  <option value="high">{t("settingsPage.models.reasoningHigh")}</option>
                </select>
              </div>

              {dynSettings.modelSource === "profile" && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {(settings.savedProfiles?.length ?? 0) === 0 ? (
                    <span className="text-[11px] text-[var(--ps-text-muted)]">
                      {t("settingsPage.dynamicQuiz.noSavedProfiles")}
                    </span>
                  ) : (
                    <select
                      value={dynSettings.selectedProfileId}
                      onChange={(e) => {
                        const next = { ...dynSettings, selectedProfileId: e.target.value };
                        setDynSettings(next);
                        void saveDynamicQuizSettings(next);
                      }}
                      className="h-8 min-w-[260px] rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    >
                      <option value="">{t("settingsPage.dynamicQuiz.selectProfilePlaceholder")}</option>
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
                    placeholder={t("settingsPage.models.baseUrlLabel")}
                    value={dynSettings.customBaseUrl}
                    onChange={(e) =>
                      setDynSettings((p) => ({ ...p, customBaseUrl: e.target.value }))
                    }
                    className="h-8 rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                  />
                  <input
                    type="password"
                    placeholder={t("settingsPage.models.apiKeyLabel")}
                    value={dynSettings.customApiKey}
                    onChange={(e) =>
                      setDynSettings((p) => ({ ...p, customApiKey: e.target.value }))
                    }
                    className="h-8 rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder={t("settingsPage.models.modelIdLabel")}
                      value={dynSettings.customModel}
                      onChange={(e) =>
                        setDynSettings((p) => ({ ...p, customModel: e.target.value }))
                      }
                      className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        void saveDynamicQuizSettings(dynSettings);
                        setDynSavedNotice(true);
                        window.setTimeout(() => setDynSavedNotice(false), 2000);
                      }}
                      className="ps-btn-primary rounded-lg px-3 text-xs font-medium"
                    >
                      {t("settingsPage.dynamicQuiz.saveCustomBtn")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Courseware Parser, Chunking & Local MCP Server */}
          <section
            id="parser-mcp-settings"
            className="ps-surface-card space-y-5 p-5"
          >
            {/* Optional External High-Precision Parser (Docling / MinerU) */}
            <div className="space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-[var(--ps-text)]">
                  {t("settingsPage.externalParser.title")}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
                  {t("settingsPage.externalParser.desc")}
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                    {t("settingsPage.externalParser.urlLabel")}
                  </label>
                  <input
                    value={settings.externalParserUrl}
                    onChange={(e) => setSettings({ ...settings, externalParserUrl: e.target.value })}
                    placeholder="http://127.0.0.1:5001/v1/convert/file"
                    className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                    {t("settingsPage.externalParser.tokenLabel")}
                  </label>
                  <input
                    type="password"
                    value={settings.externalParserApiKey}
                    onChange={(e) => setSettings({ ...settings, externalParserApiKey: e.target.value })}
                    placeholder={t("settingsPage.externalParser.tokenPlaceholder")}
                    className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Chunking Strategy */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--ps-hairline)] pt-4 text-xs">
              <div>
                <div className="font-medium text-[var(--ps-text)]">
                  {t("settingsPage.chunking.title")}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                  {t("settingsPage.chunking.desc")}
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
                  className="w-36"
                />
                <span className="w-14 text-right font-mono text-sm text-[var(--ps-accent)]">
                  {settings.chunkSize} p
                </span>
              </div>
            </div>

            {/* Local MCP Server Integration */}
            <div className="space-y-2.5 border-t border-[var(--ps-hairline)] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[var(--ps-text)]">
                    {t("settingsPage.mcp.title")}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                    {t("settingsPage.mcp.desc")}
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
                  className="ps-btn-secondary rounded-md px-2.5 py-1 text-[11px]"
                >
                  {mcpCopied ? t("settingsPage.mcp.copied") : t("settingsPage.mcp.copy")}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] p-3 font-mono text-[11px] text-[var(--ps-text-secondary)]">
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
          </section>
        </div>
      )}

      {activeTab === "voice" && (
        <div
          role="tabpanel"
          id="settings-tabpanel-voice"
          aria-labelledby="settings-tab-voice"
          className="space-y-6"
        >
          {/* Voice "磨耳朵" TTS & Custom Voice Cloning Library */}
          <section id="voice-settings" className="ps-surface-card space-y-5 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Headphones className="h-4 w-4 text-[var(--ps-positive)]" />
                <div>
                  <h2 className="text-sm font-semibold text-[var(--ps-text)]">
                    {t("settingsPage.voice.title")}
                  </h2>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    {t("settingsPage.voice.desc")}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {lastVoiceEngine && (
                  <span className="rounded bg-[var(--ps-raised)] px-2 py-0.5 font-mono text-[10px] text-[var(--ps-text-secondary)]">
                    {t("settingsPage.voice.effectivePrefix", {
                      engine:
                        lastVoiceEngine === "custom"
                          ? t("settingsPage.voice.engineCustom")
                          : lastVoiceEngine === "edge"
                            ? t("settingsPage.voice.engineEdge")
                            : t("settingsPage.voice.engineSystem"),
                    })}
                  </span>
                )}
                <button
                  type="button"
                  disabled={testingVoice}
                  onClick={() => void handleTestVoice()}
                  className="ps-btn-secondary flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs disabled:opacity-50"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>{testingVoice ? t("settingsPage.voice.speaking") : t("settingsPage.voice.testVoice")}</span>
                </button>
              </div>
            </div>

            {lastVoiceError && (
              <div
                className="rounded-lg border px-3 py-2 text-xs"
                style={{
                  borderColor: "var(--ps-warning)",
                  backgroundColor: "var(--ps-warning-soft)",
                  color: "var(--ps-warning)",
                }}
              >
                {t("settingsPage.voice.fallbackError", { error: lastVoiceError })}
              </div>
            )}

            {/* 2-Way Voice Study Style Switcher: Quiz Voice vs Listening & Shadowing */}
            <div className="space-y-2">
              <div className="text-[11px] font-medium text-[var(--ps-text-secondary)]">
                {t("settingsPage.shadowing.modeSwitcherLabel")}
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {(
                  [
                    {
                      style: "quiz" as VoiceStudyStyle,
                      title: t("settingsPage.shadowing.modeQuizTitle"),
                      desc: t("settingsPage.shadowing.modeQuizDesc"),
                    },
                    {
                      style: "shadowing" as VoiceStudyStyle,
                      title: t("settingsPage.shadowing.modeShadowingTitle"),
                      desc: t("settingsPage.shadowing.modeShadowingDesc"),
                    },
                  ] as const
                ).map((item) => {
                  const active = voiceSettings.voiceStyle === item.style;
                  return (
                    <button
                      key={item.style}
                      type="button"
                      onClick={() =>
                        updateVoiceSettings({
                          ...voiceSettings,
                          voiceStyle: item.style,
                        })
                      }
                      className="rounded-lg border p-3 text-left transition focus-visible:outline-none"
                      style={{
                        borderColor: active ? "var(--ps-accent)" : "var(--ps-hairline)",
                        backgroundColor: active ? "var(--ps-accent-soft)" : "var(--ps-raised)",
                      }}
                    >
                      <div
                        className="text-xs font-semibold"
                        style={{ color: active ? "var(--ps-accent)" : "var(--ps-text)" }}
                      >
                        {item.title}
                      </div>
                      <div className="mt-1 text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
                        {item.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 text-xs md:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                  {t("settingsPage.voice.engineLabel")}
                </label>
                <select
                  value={voiceSettings.engine}
                  onChange={(e) =>
                    updateVoiceSettings({ ...voiceSettings, engine: e.target.value as TtsEngineKind })
                  }
                  className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                >
                  <option value="edge">{t("settingsPage.voice.optionEdge")}</option>
                  <option value="custom">{t("settingsPage.voice.optionCustom")}</option>
                  <option value="system">{t("settingsPage.voice.optionSystem")}</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                  {t("settingsPage.voice.readoutLabel")}
                </label>
                <select
                  value={voiceSettings.speechLangMode}
                  onChange={(e) =>
                    updateVoiceSettings({
                      ...voiceSettings,
                      speechLangMode: e.target.value as SpeechLangMode,
                    })
                  }
                  className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                >
                  <option value="both">{t("settingsPage.voice.readoutBoth")}</option>
                  <option value="en">{t("settingsPage.voice.readoutEn")}</option>
                  <option value="zh">{t("settingsPage.voice.readoutZh")}</option>
                </select>
              </div>

              {voiceSettings.engine === "edge" && (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                    {t("settingsPage.voice.edgeVoiceLabel")}
                  </label>
                  <select
                    value={voiceSettings.edgeVoice}
                    onChange={(e) =>
                      updateVoiceSettings({ ...voiceSettings, edgeVoice: e.target.value })
                    }
                    className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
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
                  <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                    {t("settingsPage.voice.systemVoiceLabel")}
                  </label>
                  <select
                    value={voiceSettings.systemVoiceName}
                    onChange={(e) =>
                      updateVoiceSettings({ ...voiceSettings, systemVoiceName: e.target.value })
                    }
                    className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                  >
                    <option value="">{t("settingsPage.voice.systemVoiceAuto")}</option>
                    {systemVoices.map((v) => (
                      <option key={v.name} value={v.name}>
                        {v.name} ({v.lang})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                  <span>{t("settingsPage.voice.rateLabel")}</span>
                  <span className="font-mono tabular-nums">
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
                  className="w-full focus-visible:outline-none"
                />
              </div>
            </div>

            {voiceSettings.voiceStyle === "quiz" && (
              <div className="grid grid-cols-1 gap-3 border-t border-[var(--ps-hairline)] pt-4 text-xs sm:grid-cols-2">
                <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-3 py-2 text-[11px] text-[var(--ps-text-secondary)]">
                  <div>
                    <div className="font-medium text-[var(--ps-text)]">
                      {t("settingsPage.voice.autoAdvanceTitle")}
                    </div>
                    <div className="text-[10.5px] text-[var(--ps-text-muted)]">
                      {t("settingsPage.voice.autoAdvanceDesc")}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(voiceSettings.autoAdvance)}
                    onChange={(e) =>
                      updateVoiceSettings({ ...voiceSettings, autoAdvance: e.target.checked })
                    }
                    className="h-4 w-4 shrink-0 focus-visible:outline-none"
                  />
                </label>

                {voiceSettings.autoAdvance && (
                  <>
                    <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-3 py-2 text-[11px] text-[var(--ps-text-secondary)]">
                      <div>
                        <div className="font-medium text-[var(--ps-text)]">
                          {t("settingsPage.voice.autoGradeTitle")}
                        </div>
                        <div className="text-[10.5px] text-[var(--ps-text-muted)]">
                          {t("settingsPage.voice.autoGradeDesc")}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={voiceSettings.autoGradeGood}
                        onChange={(e) =>
                          updateVoiceSettings({ ...voiceSettings, autoGradeGood: e.target.checked })
                        }
                        className="h-4 w-4 shrink-0 focus-visible:outline-none"
                      />
                    </label>

                    <div className="sm:col-span-2 max-w-xs">
                      <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                        <span>{t("settingsPage.voice.thinkPauseLabel")}</span>
                        <span className="font-mono tabular-nums">
                          {voiceSettings.thinkPauseSec}s
                        </span>
                      </div>
                      <input
                        type="range"
                        min={2}
                        max={10}
                        step={1}
                        value={Math.max(2, voiceSettings.thinkPauseSec)}
                        onChange={(e) =>
                          updateVoiceSettings({
                            ...voiceSettings,
                            thinkPauseSec: Number(e.target.value),
                          })
                        }
                        className="w-full focus-visible:outline-none"
                      />
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Listening, Fluency & Shadowing Subsection */}
            {voiceSettings.voiceStyle === "shadowing" && (
              <div className="space-y-4 border-t border-[var(--ps-hairline)] pt-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-[var(--ps-text)]">
                    {t("settingsPage.shadowing.sectionTitle")}
                  </div>
                  <span
                    className="rounded-full border px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      borderColor: "var(--ps-accent)",
                      backgroundColor: "var(--ps-accent-soft)",
                      color: "var(--ps-accent)",
                    }}
                  >
                    {t("settingsPage.shadowing.sectionBadge")}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                      <span>{t("settingsPage.shadowing.normalRepeatsLabel")}</span>
                      <span className="font-mono tabular-nums">
                        {t("settingsPage.shadowing.repeatUnit", {
                          count: voiceSettings.shadowingNormalRepeats,
                        })}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={3}
                      step={1}
                      value={voiceSettings.shadowingNormalRepeats}
                      onChange={(e) =>
                        updateVoiceSettings({
                          ...voiceSettings,
                          shadowingNormalRepeats: Number(e.target.value),
                        })
                      }
                      className="w-full focus-visible:outline-none"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                      <span>{t("settingsPage.shadowing.slowRepeatsLabel")}</span>
                      <span className="font-mono tabular-nums">
                        {t("settingsPage.shadowing.repeatUnit", {
                          count: voiceSettings.shadowingSlowRepeats,
                        })}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={3}
                      step={1}
                      value={voiceSettings.shadowingSlowRepeats}
                      onChange={(e) =>
                        updateVoiceSettings({
                          ...voiceSettings,
                          shadowingSlowRepeats: Number(e.target.value),
                        })
                      }
                      className="w-full focus-visible:outline-none"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                      <span>{t("settingsPage.shadowing.slowRateLabel")}</span>
                      <span className="font-mono tabular-nums">
                        {voiceSettings.shadowingSlowRatePercent}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-35}
                      max={-5}
                      step={5}
                      value={voiceSettings.shadowingSlowRatePercent}
                      onChange={(e) =>
                        updateVoiceSettings({
                          ...voiceSettings,
                          shadowingSlowRatePercent: Number(e.target.value),
                        })
                      }
                      className="w-full focus-visible:outline-none"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                      <span>{t("settingsPage.shadowing.pauseSecLabel")}</span>
                      <span className="font-mono tabular-nums">
                        {voiceSettings.shadowingPauseSec}s
                      </span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={10}
                      step={1}
                      value={voiceSettings.shadowingPauseSec}
                      onChange={(e) =>
                        updateVoiceSettings({
                          ...voiceSettings,
                          shadowingPauseSec: Number(e.target.value),
                        })
                      }
                      className="w-full focus-visible:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-3 py-2 text-[11px] text-[var(--ps-text-secondary)]">
                    <div>
                      <div className="font-medium text-[var(--ps-text)]">
                        {t("settingsPage.shadowing.speakTranslationTitle")}
                      </div>
                      <div className="text-[10.5px] text-[var(--ps-text-muted)]">
                        {t("settingsPage.shadowing.speakTranslationDesc")}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={voiceSettings.shadowingSpeakTranslation}
                      onChange={(e) =>
                        updateVoiceSettings({
                          ...voiceSettings,
                          shadowingSpeakTranslation: e.target.checked,
                        })
                      }
                      className="h-4 w-4 shrink-0 focus-visible:outline-none"
                    />
                  </label>

                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-3 py-2 text-[11px] text-[var(--ps-text-secondary)]">
                    <div>
                      <div className="font-medium text-[var(--ps-text)]">
                        {t("settingsPage.shadowing.loopSingleCardTitle")}
                      </div>
                      <div className="text-[10.5px] text-[var(--ps-text-muted)]">
                        {t("settingsPage.shadowing.loopSingleCardDesc")}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={voiceSettings.shadowingLoopSingleCard}
                      onChange={(e) =>
                        updateVoiceSettings({
                          ...voiceSettings,
                          shadowingLoopSingleCard: e.target.checked,
                        })
                      }
                      className="h-4 w-4 shrink-0 focus-visible:outline-none"
                    />
                  </label>
                </div>

                <div
                  className="rounded-lg border px-3 py-2 text-[11px]"
                  style={{
                    borderColor: "var(--ps-accent)",
                    backgroundColor: "var(--ps-accent-soft)",
                    color: "var(--ps-text-secondary)",
                  }}
                >
                  {t("settingsPage.shadowing.neverAutoAdvanceNote")}
                </div>
              </div>
            )}

            {/* Custom Voice Cloning & Seiyuu Library Panel */}
            {voiceSettings.engine === "custom" && (
              <div className="space-y-4 border-t border-[var(--ps-hairline)] pt-4 text-xs">
                {/* One-Click Cloning Backend Presets */}
                <div className="space-y-2">
                  <div className="text-[11px] font-medium text-[var(--ps-text-secondary)]">
                    {t("settingsPage.voice.presetsLabel")}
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
                            backgroundColor: active ? "var(--ps-accent-soft)" : "var(--ps-raised)",
                            color: active ? "var(--ps-accent)" : "var(--ps-text-secondary)",
                          }}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    {CUSTOM_TTS_PRESETS.find((p) => p.protocol === voiceSettings.customProtocol)?.hint}
                  </p>
                </div>

                {/* Connection Parameters */}
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-4">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {t("settingsPage.voice.protocolLabel")}
                    </label>
                    <select
                      value={voiceSettings.customProtocol}
                      onChange={(e) =>
                        updateVoiceSettings({
                          ...voiceSettings,
                          customProtocol: e.target.value as CustomTtsProtocol,
                        })
                      }
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    >
                      <option value="gpt_sovits">{t("settingsPage.voice.protocolGptSovits")}</option>
                      <option value="fish_audio">{t("settingsPage.voice.protocolFishAudio")}</option>
                      <option value="openai">{t("settingsPage.voice.protocolOpenai")}</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {t("settingsPage.voice.baseUrlLabel")}
                    </label>
                    <input
                      value={voiceSettings.customBaseUrl}
                      onChange={(e) =>
                        updateVoiceSettings({ ...voiceSettings, customBaseUrl: e.target.value })
                      }
                      placeholder="http://127.0.0.1:9880"
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {voiceSettings.customProtocol === "gpt_sovits"
                        ? t("settingsPage.voice.apiKeyLocalOptional")
                        : t("settingsPage.models.apiKeyLabel")}
                    </label>
                    <input
                      type="password"
                      value={voiceSettings.customApiKey}
                      onChange={(e) =>
                        updateVoiceSettings({ ...voiceSettings, customApiKey: e.target.value })
                      }
                      placeholder={
                        voiceSettings.customProtocol === "gpt_sovits"
                          ? t("settingsPage.voice.apiKeyLocalPlaceholder")
                          : "sk-..."
                      }
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {voiceSettings.customProtocol === "fish_audio"
                        ? t("settingsPage.voice.modelFishLabel")
                        : t("settingsPage.voice.modelLabel")}
                    </label>
                    <input
                      value={voiceSettings.customModel}
                      onChange={(e) =>
                        updateVoiceSettings({ ...voiceSettings, customModel: e.target.value })
                      }
                      placeholder="s1 / tts-1"
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>
                </div>

                {/* Imported Custom Voice Library */}
                <div className="space-y-3 border-t border-[var(--ps-hairline)] pt-3">
                  <div>
                    <div className="text-xs font-semibold text-[var(--ps-text)]">
                      {t("settingsPage.voice.libraryTitle")}
                    </div>
                    <div className="text-[11px] text-[var(--ps-text-muted)]">
                      {t("settingsPage.voice.libraryDesc")}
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
                              backgroundColor: active ? "var(--ps-accent-soft)" : "var(--ps-raised)",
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
                              className="text-[var(--ps-text-muted)] hover:text-[var(--ps-negative)]"
                              title={t("settingsPage.voice.deleteVoiceTitle")}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Add / Import New Voice Form */}
                  <div className="grid grid-cols-1 gap-2 rounded-lg border border-dashed border-[var(--ps-hairline-strong)] p-3 md:grid-cols-12">
                    <input
                      value={newVoiceName}
                      onChange={(e) => setNewVoiceName(e.target.value)}
                      placeholder={t("settingsPage.voice.voiceNamePlaceholder")}
                      className="h-8 rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none md:col-span-3"
                    />
                    {voiceSettings.customProtocol === "gpt_sovits" ? (
                      <>
                        <input
                          value={newVoiceRefText}
                          onChange={(e) => setNewVoiceRefText(e.target.value)}
                          placeholder={t("settingsPage.voice.refTextPlaceholder")}
                          className="h-8 rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none md:col-span-4"
                        />
                        <select
                          value={newVoiceRefLang}
                          onChange={(e) => setNewVoiceRefLang(e.target.value as "ja" | "zh" | "en")}
                          className="h-8 rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2 text-xs text-[var(--ps-text)] focus-visible:outline-none md:col-span-2"
                        >
                          <option value="ja">{t("settingsPage.voice.refLangJa")}</option>
                          <option value="zh">{t("settingsPage.voice.refLangZh")}</option>
                          <option value="en">{t("settingsPage.voice.refLangEn")}</option>
                        </select>
                        <label className="ps-btn-primary flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium md:col-span-3">
                          <Upload className="h-3.5 w-3.5" />
                          <span>
                            {importingVoice
                              ? t("settingsPage.voice.importingAudio")
                              : t("settingsPage.voice.importAudio")}
                          </span>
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
                              ? t("settingsPage.voice.fishPlaceholder")
                              : t("settingsPage.voice.openaiVoicePlaceholder")
                          }
                          className="h-8 rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none md:col-span-6"
                        />
                        <button
                          type="button"
                          disabled={!newVoiceName.trim() || !newVoiceRemoteId.trim()}
                          onClick={handleAddCloudVoiceProfile}
                          className="ps-btn-primary flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium disabled:opacity-40 md:col-span-3"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>{t("settingsPage.voice.addToLibrary")}</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* WASAPI Game Audio Auto-Ducking */}
          <section id="audio-ducking-settings" className="ps-surface-card space-y-4 p-5 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-[var(--ps-text)]">
                    {t("settingsPage.audioDucking.title")}
                  </h2>
                  <span
                    className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                    style={{
                      backgroundColor: audioDucking.enabled
                        ? "var(--ps-accent-soft)"
                        : "var(--ps-raised)",
                      color: audioDucking.enabled
                        ? "var(--ps-accent)"
                        : "var(--ps-text-muted)",
                    }}
                  >
                    {audioDucking.enabled
                      ? t("settingsPage.audioDucking.badgeOn")
                      : t("settingsPage.audioDucking.badgeOff")}
                  </span>
                </div>
                <p className="text-xs text-[var(--ps-text-secondary)]">
                  {t("settingsPage.audioDucking.desc")}
                </p>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ps-text)]">
                <span>{t("settingsPage.audioDucking.enableLabel")}</span>
                <input
                  type="checkbox"
                  checked={audioDucking.enabled}
                  onChange={(e) =>
                    updateAudioDucking({ ...audioDucking, enabled: e.target.checked })
                  }
                  className="h-4 w-4"
                />
              </label>
            </div>

            {audioDucking.enabled && (
              <div className="grid grid-cols-1 gap-4 border-t border-[var(--ps-hairline)] pt-4 md:grid-cols-3">
                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                    <span>{t("settingsPage.audioDucking.thresholdLabel")}</span>
                    <span className="font-mono text-[var(--ps-accent)]">
                      {Math.round(audioDucking.threshold * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={80}
                    step={1}
                    value={Math.round(audioDucking.threshold * 100)}
                    onChange={(e) =>
                      updateAudioDucking({
                        ...audioDucking,
                        threshold: Number(e.target.value) / 100,
                      })
                    }
                    className="w-full"
                  />
                </div>

                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                    <span>{t("settingsPage.audioDucking.duckedVolumeLabel")}</span>
                    <span className="font-mono text-[var(--ps-accent)]">
                      {Math.round(audioDucking.duckedVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={80}
                    step={5}
                    value={Math.round(audioDucking.duckedVolume * 100)}
                    onChange={(e) =>
                      updateAudioDucking({
                        ...audioDucking,
                        duckedVolume: Number(e.target.value) / 100,
                      })
                    }
                    className="w-full"
                  />
                </div>

                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                    <span>{t("settingsPage.audioDucking.restoreDelayLabel")}</span>
                    <span className="font-mono text-[var(--ps-accent)]">
                      {(audioDucking.restoreDelayMs / 1000).toFixed(1)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={500}
                    max={5000}
                    step={100}
                    value={audioDucking.restoreDelayMs}
                    onChange={(e) =>
                      updateAudioDucking({
                        ...audioDucking,
                        restoreDelayMs: Number(e.target.value),
                      })
                    }
                    className="w-full"
                  />
                </div>
              </div>
            )}

            <p className="text-[11px] text-[var(--ps-text-muted)]">
              {t("settingsPage.audioDucking.zeroInjectionNote")}
            </p>
          </section>
        </div>
      )}

      {activeTab === "fsrs" && (
        <div
          role="tabpanel"
          id="settings-tabpanel-fsrs"
          aria-labelledby="settings-tab-fsrs"
          className="space-y-6"
        >
          {/* FSRS Scheduling Parameters */}
          <section id="fsrs-settings" className="ps-surface-card space-y-4 p-5">
            <div>
              <h2 className="text-sm font-semibold text-[var(--ps-text)]">
                {t("settingsPage.fsrsBackup.fsrsCardTitle")}
              </h2>
              <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
                {t("settingsPage.fsrsBackup.fsrsCardDesc")}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-5 text-xs sm:grid-cols-3">
              <div>
                <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                  <span>{t("settingsPage.fsrsBackup.standardRetention")}</span>
                  <span className="tnum font-mono text-[var(--ps-accent)]">
                    {Math.round(fsrsPrefs.targetRetention * 100)}%
                  </span>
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
                  className="w-full"
                />
              </div>

              <div>
                <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                  <span>{t("settingsPage.fsrsBackup.crunchRetention")}</span>
                  <span className="tnum font-mono text-[var(--ps-accent)]">
                    {Math.round(fsrsPrefs.crunchRetention * 100)}%
                  </span>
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
                  className="w-full"
                />
              </div>

              <div>
                <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                  <span>{t("settingsPage.fsrsBackup.maxIntervalLabel")}</span>
                  <span className="tnum font-mono text-[var(--ps-accent)]">
                    {t("settingsPage.fsrsBackup.maxIntervalDays", {
                      days: fsrsPrefs.maxIntervalDays,
                    })}
                  </span>
                </div>
                <input
                  type="number"
                  min={7}
                  max={36500}
                  step={1}
                  value={fsrsPrefs.maxIntervalDays}
                  onChange={(e) => {
                    const raw = Number(e.target.value);
                    const clamped = Number.isFinite(raw)
                      ? Math.min(36500, Math.max(7, Math.round(raw)))
                      : 36500;
                    const next = { ...fsrsPrefs, maxIntervalDays: clamped };
                    setFsrsPrefs(next);
                    saveFsrsPrefs(next);
                  }}
                  className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                />
              </div>
            </div>
          </section>

          {/* Offline FSRS Personalized Weight Optimizer */}
          <section id="fsrs-optimizer-settings" className="ps-surface-card space-y-4 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-[var(--ps-text)]">
                    {t("settingsPage.fsrsOptimizer.title")}
                  </h2>
                  <span
                    className="rounded-full border px-2 py-0.5 text-[10px] font-medium tabular-nums"
                    style={{
                      borderColor: fsrsPrefs.customWeights
                        ? "var(--ps-accent)"
                        : "var(--ps-hairline-strong)",
                      backgroundColor: fsrsPrefs.customWeights
                        ? "var(--ps-accent-soft)"
                        : "var(--ps-raised)",
                      color: fsrsPrefs.customWeights
                        ? "var(--ps-accent)"
                        : "var(--ps-text-secondary)",
                    }}
                  >
                    {fsrsPrefs.customWeights && fsrsPrefs.weightsMeta
                      ? t("settingsPage.fsrsOptimizer.statusCustom", {
                          count: fsrsPrefs.weightsMeta.sampleCount,
                          before: fsrsPrefs.weightsMeta.baselineLogLoss.toFixed(4),
                          after: fsrsPrefs.weightsMeta.optimizedLogLoss.toFixed(4),
                        })
                      : t("settingsPage.fsrsOptimizer.statusDefault")}
                  </span>
                </div>
                <p className="text-xs text-[var(--ps-text-muted)]">
                  {t("settingsPage.fsrsOptimizer.desc")}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={fsrsOptBusy}
                  onClick={async () => {
                    setFsrsOptBusy(true);
                    setFsrsOptNotice(null);
                    try {
                      const logs = await listReviewLogsForOptimizer();
                      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
                      const res = optimizeFsrsWeights(logs);
                      setFsrsOptResult(res);
                    } catch (err) {
                      setFsrsOptResult(null);
                      setFsrsOptNotice({
                        ok: false,
                        text: t("settingsPage.fsrsOptimizer.errorPrefix", {
                          error: err instanceof Error ? err.message : String(err),
                        }),
                      });
                    } finally {
                      setFsrsOptBusy(false);
                    }
                  }}
                  className="ps-btn-primary rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                >
                  {fsrsOptBusy
                    ? t("settingsPage.fsrsOptimizer.runningBtn")
                    : t("settingsPage.fsrsOptimizer.runBtn")}
                </button>
                {fsrsPrefs.customWeights && (
                  <button
                    type="button"
                    disabled={fsrsOptBusy}
                    onClick={() => {
                      const next: FsrsUserPreferences = {
                        ...fsrsPrefs,
                        customWeights: null,
                        weightsMeta: null,
                      };
                      setFsrsPrefs(next);
                      saveFsrsPrefs(next);
                      setFsrsOptResult(null);
                      setFsrsOptNotice({
                        ok: true,
                        text: t("settingsPage.fsrsOptimizer.resetNotice"),
                      });
                    }}
                    className="ps-btn-secondary inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {t("settingsPage.fsrsOptimizer.resetBtn")}
                  </button>
                )}
              </div>
            </div>

            {fsrsOptNotice && (
              <div
                className="rounded-lg border px-3 py-2 text-xs"
                style={{
                  borderColor: fsrsOptNotice.ok ? "var(--ps-accent)" : "var(--ps-hairline-strong)",
                  backgroundColor: fsrsOptNotice.ok ? "var(--ps-accent-soft)" : "var(--ps-raised)",
                  color: fsrsOptNotice.ok ? "var(--ps-accent)" : "var(--ps-text-secondary)",
                }}
              >
                {fsrsOptNotice.text}
              </div>
            )}

            {fsrsOptResult && fsrsOptResult.insufficientData && (
              <div className="rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-3 py-2 text-xs tabular-nums text-[var(--ps-text-secondary)]">
                {t("settingsPage.fsrsOptimizer.insufficientData", {
                  count: fsrsOptResult.sampleCount,
                  min: fsrsOptResult.minRequiredSamples,
                })}
              </div>
            )}

            {fsrsOptResult && !fsrsOptResult.insufficientData && !fsrsOptResult.improved && (
              <div className="rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-3 py-2 text-xs tabular-nums text-[var(--ps-text-secondary)]">
                {t("settingsPage.fsrsOptimizer.alreadyOptimal", {
                  count: fsrsOptResult.sampleCount,
                  loss: fsrsOptResult.baselineLogLoss.toFixed(4),
                })}
              </div>
            )}

            {fsrsOptResult && !fsrsOptResult.insufficientData && fsrsOptResult.improved && (
              <div
                className="space-y-3 rounded-lg border p-3.5"
                style={{
                  borderColor: "var(--ps-accent)",
                  backgroundColor: "var(--ps-raised)",
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium tabular-nums text-[var(--ps-text)]">
                    {t("settingsPage.fsrsOptimizer.previewTitle", {
                      count: fsrsOptResult.sampleCount,
                      ms: fsrsOptResult.elapsedMs,
                    })}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const next: FsrsUserPreferences = {
                        ...fsrsPrefs,
                        customWeights: fsrsOptResult.weights,
                        weightsMeta: {
                          sampleCount: fsrsOptResult.sampleCount,
                          baselineLogLoss: fsrsOptResult.baselineLogLoss,
                          optimizedLogLoss: fsrsOptResult.optimizedLogLoss,
                          optimizedAt: new Date().toISOString(),
                        },
                      };
                      setFsrsPrefs(next);
                      saveFsrsPrefs(next);
                      setFsrsOptResult(null);
                      setFsrsOptNotice({
                        ok: true,
                        text: t("settingsPage.fsrsOptimizer.appliedNotice"),
                      });
                    }}
                    className="ps-btn-primary inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {t("settingsPage.fsrsOptimizer.applyBtn")}
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="rounded-md border border-[var(--ps-hairline)] bg-[var(--ps-card)] px-3 py-2">
                    <div className="text-[10.5px] text-[var(--ps-text-muted)]">
                      {t("settingsPage.fsrsOptimizer.logLossLabel")}
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-[var(--ps-text)]">
                      {fsrsOptResult.baselineLogLoss.toFixed(4)} →{" "}
                      <span style={{ color: "var(--ps-accent)" }}>
                        {fsrsOptResult.optimizedLogLoss.toFixed(4)}
                      </span>
                    </div>
                  </div>
                  <div className="rounded-md border border-[var(--ps-hairline)] bg-[var(--ps-card)] px-3 py-2">
                    <div className="text-[10.5px] text-[var(--ps-text-muted)]">
                      {t("settingsPage.fsrsOptimizer.rmseLabel")}
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-[var(--ps-text)]">
                      {fsrsOptResult.baselineRmse.toFixed(4)} →{" "}
                      <span style={{ color: "var(--ps-accent)" }}>
                        {fsrsOptResult.optimizedRmse.toFixed(4)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === "sync" && (
        <div
          role="tabpanel"
          id="settings-tabpanel-sync"
          aria-labelledby="settings-tab-sync"
          className="space-y-6"
        >

          {/* Cloud Sync & Ecosystem Bridge (WebDAV / AnkiConnect) */}
          <section
            id="cloud-sync-settings"
            className="ps-surface-card space-y-5 p-5"
            style={
              scrollToSection === "cloud-sync-settings"
                ? { borderColor: "var(--ps-accent)" }
                : undefined
            }
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--ps-text)]">
                  <Cloud className="h-4 w-4 text-[var(--ps-accent)]" />
                  <span>{t("settingsPage.sync.title")}</span>
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
                  {t("settingsPage.sync.desc")}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {syncSavedNotice && (
                  <span className="text-xs font-medium text-[var(--ps-positive)]">
                    {t("settingsPage.sync.savedNotice")}
                  </span>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    const saved = await saveSyncSettings(syncSettings);
                    setSyncSettings(saved);
                    setSyncSavedNotice(true);
                    window.setTimeout(() => setSyncSavedNotice(false), 2200);
                  }}
                  className="ps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium focus-visible:outline-none"
                >
                  <Save className="h-3.5 w-3.5" />
                  {t("settingsPage.sync.saveBtn")}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 border-t border-[var(--ps-hairline)] pt-4 lg:grid-cols-2">
              {/* WebDAV Cloud Sync */}
              <div className="space-y-3 lg:border-r lg:border-[var(--ps-hairline)] lg:pr-6">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[var(--ps-text)]">
                      {t("settingsPage.sync.webdavTitle")}
                    </span>
                    <span
                      className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                      style={
                        syncSettings.webdav.enabled
                          ? {
                              backgroundColor: "var(--ps-accent-soft)",
                              color: "var(--ps-accent)",
                            }
                          : {
                              backgroundColor: "var(--ps-raised)",
                              color: "var(--ps-text-muted)",
                            }
                      }
                    >
                      {syncSettings.webdav.enabled
                        ? t("settingsPage.sync.webdavBadgeOn")
                        : t("settingsPage.sync.webdavBadgeOff")}
                    </span>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--ps-text-secondary)]">
                    <input
                      type="checkbox"
                      checked={syncSettings.webdav.enabled}
                      onChange={(e) =>
                        setSyncSettings((prev) => ({
                          ...prev,
                          webdav: { ...prev.webdav, enabled: e.target.checked },
                        }))
                      }
                    />
                    {t("settingsPage.sync.webdavEnableLabel")}
                  </label>
                </div>

                <div className="space-y-2.5 text-xs">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {t("settingsPage.sync.webdavEndpointLabel")}
                    </label>
                    <input
                      type="text"
                      value={syncSettings.webdav.endpointUrl}
                      placeholder={t("settingsPage.sync.webdavEndpointPlaceholder")}
                      onChange={(e) =>
                        setSyncSettings((prev) => ({
                          ...prev,
                          webdav: { ...prev.webdav, endpointUrl: e.target.value },
                        }))
                      }
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                        {t("settingsPage.sync.webdavUsernameLabel")}
                      </label>
                      <input
                        type="text"
                        value={syncSettings.webdav.username}
                        onChange={(e) =>
                          setSyncSettings((prev) => ({
                            ...prev,
                            webdav: { ...prev.webdav, username: e.target.value },
                          }))
                        }
                        className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                        {t("settingsPage.sync.webdavPasswordLabel")}
                      </label>
                      <input
                        type="password"
                        value={syncSettings.webdav.password}
                        onChange={(e) =>
                          setSyncSettings((prev) => ({
                            ...prev,
                            webdav: { ...prev.webdav, password: e.target.value },
                          }))
                        }
                        className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {t("settingsPage.sync.webdavFilenameLabel")}
                    </label>
                    <input
                      type="text"
                      value={syncSettings.webdav.remoteFilename}
                      onChange={(e) =>
                        setSyncSettings((prev) => ({
                          ...prev,
                          webdav: { ...prev.webdav, remoteFilename: e.target.value },
                        }))
                      }
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px] text-[var(--ps-text-secondary)]">
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={syncSettings.webdav.autoPullOnStart}
                        onChange={(e) =>
                          setSyncSettings((prev) => ({
                            ...prev,
                            webdav: { ...prev.webdav, autoPullOnStart: e.target.checked },
                          }))
                        }
                      />
                      {t("settingsPage.sync.webdavAutoPullLabel")}
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={syncSettings.webdav.autoPushOnExit}
                        onChange={(e) =>
                          setSyncSettings((prev) => ({
                            ...prev,
                            webdav: { ...prev.webdav, autoPushOnExit: e.target.checked },
                          }))
                        }
                      />
                      {t("settingsPage.sync.webdavAutoPushLabel")}
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={webdavBusy !== null}
                    onClick={async () => {
                      setWebdavBusy("test");
                      setWebdavStatus(null);
                      try {
                        const res = await testWebDavConnection(syncSettings.webdav);
                        setWebdavStatus({ ok: res.ok, text: res.message });
                      } catch (err) {
                        setWebdavStatus({ ok: false, text: String(err) });
                      } finally {
                        setWebdavBusy(null);
                      }
                    }}
                    className="ps-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium focus-visible:outline-none disabled:opacity-50"
                  >
                    <PlugZap className="h-3.5 w-3.5" />
                    {webdavBusy === "test"
                      ? t("settingsPage.sync.webdavTestingBtn")
                      : t("settingsPage.sync.webdavTestBtn")}
                  </button>
                  <button
                    type="button"
                    disabled={webdavBusy !== null}
                    onClick={async () => {
                      setWebdavBusy("push");
                      setWebdavStatus(null);
                      try {
                        await saveSyncSettings(syncSettings);
                        const res = await webDavPushBackup(syncSettings.webdav);
                        setSyncSettings((prev) => ({
                          ...prev,
                          webdav: { ...prev.webdav, lastSyncedAt: res.syncedAt },
                        }));
                        setWebdavStatus({
                          ok: true,
                          text: t("settingsPage.sync.webdavPushSuccess", {
                            kb: Math.max(1, Math.round(res.bytesUploaded / 1024)),
                            time: new Date(res.syncedAt).toLocaleTimeString(),
                          }),
                        });
                      } catch (err) {
                        setWebdavStatus({ ok: false, text: String(err) });
                      } finally {
                        setWebdavBusy(null);
                      }
                    }}
                    className="ps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium focus-visible:outline-none disabled:opacity-50"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {webdavBusy === "push"
                      ? t("settingsPage.sync.webdavPushingBtn")
                      : t("settingsPage.sync.webdavPushBtn")}
                  </button>
                  <button
                    type="button"
                    disabled={webdavBusy !== null}
                    onClick={async () => {
                      setWebdavBusy("pull");
                      setWebdavStatus(null);
                      try {
                        await saveSyncSettings(syncSettings);
                        const res = await webDavPullBackup(syncSettings.webdav);
                        setSyncSettings((prev) => ({
                          ...prev,
                          webdav: { ...prev.webdav, lastSyncedAt: res.syncedAt },
                        }));
                        setWebdavStatus({
                          ok: true,
                          text: t("settingsPage.sync.webdavPullSuccess", {
                            kb: Math.max(1, Math.round(res.bytesDownloaded / 1024)),
                          }),
                        });
                      } catch (err) {
                        setWebdavStatus({ ok: false, text: String(err) });
                      } finally {
                        setWebdavBusy(null);
                      }
                    }}
                    className="ps-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium focus-visible:outline-none disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {webdavBusy === "pull"
                      ? t("settingsPage.sync.webdavPullingBtn")
                      : t("settingsPage.sync.webdavPullBtn")}
                  </button>
                </div>

                {syncSettings.webdav.lastSyncedAt && (
                  <div className="text-[11px] tabular-nums text-[var(--ps-text-muted)]">
                    {t("settingsPage.sync.webdavLastSynced", {
                      time: new Date(syncSettings.webdav.lastSyncedAt).toLocaleString(),
                    })}
                  </div>
                )}

                {webdavStatus && (
                  <div
                    className="rounded-lg border px-2.5 py-1.5 text-[11px] tabular-nums"
                    style={{
                      borderColor: webdavStatus.ok ? "var(--ps-positive)" : "var(--ps-negative)",
                      color: webdavStatus.ok ? "var(--ps-positive)" : "var(--ps-negative)",
                      backgroundColor: webdavStatus.ok
                        ? "var(--ps-positive-soft)"
                        : "var(--ps-negative-soft)",
                    }}
                  >
                    {webdavStatus.text}
                  </div>
                )}

                <p className="text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
                  {t("settingsPage.sync.webdavScrubNote")}
                </p>
              </div>

              {/* AnkiConnect Local Bridge */}
              <div className="space-y-3 border-t border-[var(--ps-hairline)] pt-4 lg:border-t-0 lg:pt-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ps-text)]">
                    <Link2 className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    {t("settingsPage.sync.ankiTitle")}
                  </span>
                  <button
                    type="button"
                    disabled={ankiBusy !== null}
                    onClick={async () => {
                      setAnkiBusy("ping");
                      setAnkiStatus(null);
                      try {
                        const res = await ankiConnectPing(
                          syncSettings.ankiConnect.url,
                          syncSettings.ankiConnect.apiKey,
                        );
                        if (res.ok) {
                          setAnkiDecks(res.decks);
                          if (res.decks.length > 0 && !syncSettings.ankiConnect.lastAnkiDeck) {
                            setSyncSettings((prev) => ({
                              ...prev,
                              ankiConnect: { ...prev.ankiConnect, lastAnkiDeck: res.decks[0] },
                            }));
                          }
                          setAnkiStatus({
                            ok: true,
                            text: t("settingsPage.sync.ankiConnected", {
                              version: res.version ?? 6,
                              count: res.decks.length,
                            }),
                          });
                        } else {
                          setAnkiStatus({ ok: false, text: res.error ?? "Connection failed" });
                        }
                      } catch (err) {
                        setAnkiStatus({ ok: false, text: String(err) });
                      } finally {
                        setAnkiBusy(null);
                      }
                    }}
                    className="ps-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium focus-visible:outline-none disabled:opacity-50"
                  >
                    <PlugZap className="h-3 w-3" />
                    {ankiBusy === "ping"
                      ? t("settingsPage.sync.ankiPingingBtn")
                      : t("settingsPage.sync.ankiPingBtn")}
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {t("settingsPage.sync.ankiUrlLabel")}
                    </label>
                    <input
                      type="text"
                      value={syncSettings.ankiConnect.url}
                      onChange={(e) =>
                        setSyncSettings((prev) => ({
                          ...prev,
                          ankiConnect: { ...prev.ankiConnect, url: e.target.value },
                        }))
                      }
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {t("settingsPage.sync.ankiKeyLabel")}
                    </label>
                    <input
                      type="password"
                      value={syncSettings.ankiConnect.apiKey}
                      onChange={(e) =>
                        setSyncSettings((prev) => ({
                          ...prev,
                          ankiConnect: { ...prev.ankiConnect, apiKey: e.target.value },
                        }))
                      }
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>
                </div>

                {/* Pull from Anki */}
                <div className="space-y-2.5 border-t border-[var(--ps-hairline)] pt-3 text-xs">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                        {t("settingsPage.sync.ankiDeckLabel")}
                      </label>
                      <input
                        type="text"
                        list="anki-connect-deck-options"
                        value={syncSettings.ankiConnect.lastAnkiDeck}
                        placeholder={t("settingsPage.sync.ankiDeckPlaceholder")}
                        onChange={(e) =>
                          setSyncSettings((prev) => ({
                            ...prev,
                            ankiConnect: { ...prev.ankiConnect, lastAnkiDeck: e.target.value },
                          }))
                        }
                        className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                      />
                      <datalist id="anki-connect-deck-options">
                        {ankiDecks.map((d) => (
                          <option key={d} value={d} />
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                        {t("settingsPage.sync.ankiTargetDeckLabel")}
                      </label>
                      <input
                        type="text"
                        value={ankiTargetDeckName}
                        placeholder={t("settingsPage.sync.ankiTargetDeckPlaceholder")}
                        onChange={(e) => setAnkiTargetDeckName(e.target.value)}
                        className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={ankiBusy !== null || !syncSettings.ankiConnect.lastAnkiDeck.trim()}
                    onClick={async () => {
                      setAnkiBusy("pull");
                      setAnkiStatus(null);
                      try {
                        const res = await ankiConnectPullDeck({
                          url: syncSettings.ankiConnect.url,
                          apiKey: syncSettings.ankiConnect.apiKey,
                          ankiDeckName: syncSettings.ankiConnect.lastAnkiDeck.trim(),
                          targetDeckName:
                            ankiTargetDeckName.trim() || syncSettings.ankiConnect.lastAnkiDeck.trim(),
                        });
                        setAnkiStatus({
                          ok: true,
                          text: t("settingsPage.sync.ankiPullSuccess", {
                            imported: res.imported,
                            updated: res.updated,
                            skipped: res.skipped,
                          }),
                        });
                        void listDecks().then(setLocalDecks).catch(() => {});
                      } catch (err) {
                        setAnkiStatus({ ok: false, text: String(err) });
                      } finally {
                        setAnkiBusy(null);
                      }
                    }}
                    className="ps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium focus-visible:outline-none disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {ankiBusy === "pull"
                      ? t("settingsPage.sync.ankiPullingBtn")
                      : t("settingsPage.sync.ankiPullBtn")}
                  </button>
                </div>

                {/* Push PlayScholar deck to Anki */}
                <div className="flex flex-wrap items-end gap-2 border-t border-[var(--ps-hairline)] pt-3 text-xs">
                  <div className="min-w-0 flex-1">
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {t("settingsPage.sync.ankiSourceDeckLabel")}
                    </label>
                    <select
                      value={ankiPushSourceDeckId}
                      onChange={(e) => setAnkiPushSourceDeckId(e.target.value)}
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    >
                      <option value="">{t("settingsPage.sync.ankiSourceDeckPlaceholder")}</option>
                      {localDecks.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.cardCount})
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    disabled={ankiBusy !== null || !ankiPushSourceDeckId}
                    onClick={async () => {
                      const selected = localDecks.find((d) => d.id === ankiPushSourceDeckId);
                      if (!selected) return;
                      setAnkiBusy("push");
                      setAnkiStatus(null);
                      try {
                        const targetAnki =
                          syncSettings.ankiConnect.lastAnkiDeck.trim() || selected.name;
                        const res = await ankiConnectPushDeck({
                          url: syncSettings.ankiConnect.url,
                          apiKey: syncSettings.ankiConnect.apiKey,
                          deckId: selected.id,
                          ankiDeckName: targetAnki,
                        });
                        setAnkiStatus({
                          ok: true,
                          text: t("settingsPage.sync.ankiPushSuccess", {
                            added: res.added,
                            skipped: res.skipped,
                            failed: res.failed,
                          }),
                        });
                      } catch (err) {
                        setAnkiStatus({ ok: false, text: String(err) });
                      } finally {
                        setAnkiBusy(null);
                      }
                    }}
                    className="ps-btn-secondary inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium focus-visible:outline-none disabled:opacity-50"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {ankiBusy === "push"
                      ? t("settingsPage.sync.ankiPushingBtn")
                      : t("settingsPage.sync.ankiPushBtn")}
                  </button>
                </div>

                {ankiStatus && (
                  <div
                    className="rounded-lg border px-2.5 py-1.5 text-[11px] tabular-nums"
                    style={{
                      borderColor: ankiStatus.ok ? "var(--ps-positive)" : "var(--ps-negative)",
                      color: ankiStatus.ok ? "var(--ps-positive)" : "var(--ps-negative)",
                      backgroundColor: ankiStatus.ok
                        ? "var(--ps-positive-soft)"
                        : "var(--ps-negative-soft)",
                    }}
                  >
                    {ankiStatus.text}
                  </div>
                )}

                <p className="text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
                  {t("settingsPage.sync.ankiLoopbackNote")}
                </p>
              </div>
            </div>
          </section>

          {/* Full Database Backup, Restore & Reset */}
          <section id="backup-reset-settings" className="ps-surface-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[var(--ps-text)]">
                  {t("settingsPage.fsrsBackup.backupCardTitle")}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
                  {t("settingsPage.fsrsBackup.backupCardDesc")}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={backupBusy || resetBusy}
                  onClick={async () => {
                    setBackupBusy(true);
                    setBackupNotice(null);
                    try {
                      const b64 = await exportFullBackupBase64();
                      const stamp = new Date().toISOString().slice(0, 10);
                      triggerBase64Download(`PlayScholar_Backup_${stamp}.playscholar.zip`, b64);
                      setBackupNotice(t("settingsPage.fsrsBackup.exportSuccess"));
                    } catch (err) {
                      setBackupNotice(String(err));
                    } finally {
                      setBackupBusy(false);
                    }
                  }}
                  className="ps-btn-primary rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                >
                  {t("settingsPage.fsrsBackup.exportBtn")}
                </button>
                <label className="ps-btn-secondary cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium">
                  {t("settingsPage.fsrsBackup.restoreBtn")}
                  <input
                    type="file"
                    accept=".zip"
                    disabled={backupBusy || resetBusy}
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
                        setBackupNotice(t("settingsPage.fsrsBackup.restoreSuccess", { count }));
                        void listDecks().then(setLocalDecks).catch(() => {});
                      } catch (err) {
                        setBackupNotice(String(err));
                      } finally {
                        setBackupBusy(false);
                      }
                    }}
                  />
                </label>

                {!confirmResetDb ? (
                  <button
                    type="button"
                    disabled={backupBusy || resetBusy}
                    onClick={() => setConfirmResetDb(true)}
                    className="rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-3 py-1.5 text-xs font-medium text-[var(--ps-negative)] transition hover:border-[var(--ps-negative)] disabled:opacity-50"
                  >
                    {t("settingsPage.fsrsBackup.resetBtn")}
                  </button>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={resetBusy}
                      onClick={async () => {
                        setResetBusy(true);
                        setBackupNotice(null);
                        try {
                          const affected = await resetStudyProgress();
                          setConfirmResetDb(false);
                          setBackupNotice(
                            t("settingsPage.fsrsBackup.resetSuccess", { count: affected }),
                          );
                          void listDecks().then(setLocalDecks).catch(() => {});
                        } catch (err) {
                          setBackupNotice(String(err));
                        } finally {
                          setResetBusy(false);
                        }
                      }}
                      className="rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                      style={{
                        borderColor: "var(--ps-negative)",
                        backgroundColor: "var(--ps-negative-soft)",
                        color: "var(--ps-negative)",
                      }}
                    >
                      {t("settingsPage.fsrsBackup.resetConfirmBtn")}
                    </button>
                    <button
                      type="button"
                      disabled={resetBusy}
                      onClick={() => setConfirmResetDb(false)}
                      className="ps-btn-secondary rounded-lg px-2.5 py-1.5 text-xs font-medium"
                    >
                      {t("settingsPage.fsrsBackup.resetCancelBtn")}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {backupNotice && (
              <div
                className="rounded-lg border px-3 py-2 text-xs"
                style={{
                  borderColor: "var(--ps-positive)",
                  backgroundColor: "var(--ps-positive-soft)",
                  color: "var(--ps-positive)",
                }}
              >
                {backupNotice}
              </div>
            )}
          </section>

          {/* Opt-In Game-Exit Study Session Report */}
          <section id="session-report-settings" className="ps-surface-card space-y-4 p-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-[var(--ps-text)]">
                    {t("settingsPage.sessionReport.title")}
                  </h2>
                  <span
                    className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                    style={{
                      backgroundColor: feedbackSettings.sessionReportEnabled
                        ? "var(--ps-accent-soft)"
                        : "var(--ps-raised)",
                      color: feedbackSettings.sessionReportEnabled
                        ? "var(--ps-accent)"
                        : "var(--ps-text-muted)",
                    }}
                  >
                    {feedbackSettings.sessionReportEnabled
                      ? t("settingsPage.sessionReport.badgeOn")
                      : t("settingsPage.sessionReport.badgeOff")}
                  </span>
                </div>
                <p className="text-xs text-[var(--ps-text-secondary)]">
                  {t("settingsPage.sessionReport.desc")}
                </p>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ps-text)]">
                <span>{t("settingsPage.sessionReport.enableLabel")}</span>
                <input
                  type="checkbox"
                  checked={feedbackSettings.sessionReportEnabled}
                  onChange={(e) =>
                    updateFeedbackSettings({
                      ...feedbackSettings,
                      sessionReportEnabled: e.target.checked,
                    })
                  }
                  className="h-4 w-4"
                />
              </label>
            </div>

            {feedbackSettings.sessionReportEnabled && (
              <div className="max-w-xs border-t border-[var(--ps-hairline)] pt-4">
                <div className="mb-1 flex justify-between text-[11px] text-[var(--ps-text-secondary)]">
                  <span>{t("settingsPage.sessionReport.minCardsLabel")}</span>
                  <span className="font-mono tabular-nums text-[var(--ps-accent)]">
                    {t("settingsPage.sessionReport.minCardsUnit", {
                      count: Math.min(20, Math.max(1, feedbackSettings.minCardsForReport)),
                    })}
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={20}
                  step={1}
                  value={Math.min(20, Math.max(1, feedbackSettings.minCardsForReport))}
                  onChange={(e) =>
                    updateFeedbackSettings({
                      ...feedbackSettings,
                      minCardsForReport: Number(e.target.value),
                    })
                  }
                  className="w-full"
                />
              </div>
            )}

            <p className="text-[11px] text-[var(--ps-text-muted)]">
              {t("settingsPage.sessionReport.readOnlyNote")}
            </p>
          </section>

          {/* Windows Autostart & Tray Startup */}
          <section id="autostart-settings" className="ps-surface-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--ps-text)]">
                  <span>{t("settingsPage.autostart.title")}</span>
                  <span
                    className="rounded border px-1.5 py-0.5 text-[10px] font-medium"
                    style={
                      autostartEnabled
                        ? {
                            borderColor: "var(--ps-positive)",
                            backgroundColor: "var(--ps-positive-soft)",
                            color: "var(--ps-positive)",
                          }
                        : {
                            borderColor: "var(--ps-hairline-strong)",
                            backgroundColor: "var(--ps-raised)",
                            color: "var(--ps-text-muted)",
                          }
                    }
                  >
                    {autostartEnabled ? t("settingsPage.autostart.on") : t("settingsPage.autostart.off")}
                  </span>
                </div>
                <p className="text-xs text-[var(--ps-text-secondary)]">
                  {t("settingsPage.autostart.desc")}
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
                className="rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:opacity-50"
                style={
                  autostartEnabled
                    ? {
                        borderColor: "var(--ps-positive)",
                        backgroundColor: "var(--ps-positive-soft)",
                        color: "var(--ps-positive)",
                      }
                    : {
                        borderColor: "var(--ps-hairline-strong)",
                        backgroundColor: "var(--ps-raised)",
                        color: "var(--ps-text)",
                      }
                }
              >
                {autostartEnabled
                  ? t("settingsPage.autostart.disable")
                  : t("settingsPage.autostart.enable")}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
