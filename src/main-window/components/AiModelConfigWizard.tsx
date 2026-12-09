import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Cpu,
  Eye,
  KeyRound,
  Layers,
  PlugZap,
  Plus,
  Save,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  AI_PROVIDER_PRESETS,
  computePipelineRouteSummary,
  detectPresetId,
  isLocalEndpoint,
  isManualBridgeSettings,
  type ProviderPresetMeta,
} from "../../shared/ai/aiConfigPresets";
import type { AiSettings, ReasoningEffort, SavedAiProfile } from "../../shared/ipc/documents";
import type { DynamicQuizSettings } from "../../shared/ipc/dynamic";

export interface AiTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
}

interface AiModelConfigWizardProps {
  settings: AiSettings;
  dynSettings: DynamicQuizSettings;
  dirty: boolean;
  newProfileName: string;
  profileNotice: string | null;
  testingText: boolean;
  textResult: AiTestResult | null;
  testingVision: boolean;
  visionResult: AiTestResult | null;
  onChangeSettings: (next: AiSettings) => void;
  onApplyPreset: (preset: ProviderPresetMeta) => void;
  onSaveSettings: () => void;
  onSelectSavedProfile: (profile: SavedAiProfile) => void;
  onSaveAsNewProfile: () => void;
  onDeleteSavedProfile: (profileId: string) => void;
  onChangeNewProfileName: (name: string) => void;
  onTestText: () => void;
  onTestVision: () => void;
}

export function AiModelConfigWizard({
  settings,
  dynSettings,
  dirty,
  newProfileName,
  profileNotice,
  testingText,
  textResult,
  testingVision,
  visionResult,
  onChangeSettings,
  onApplyPreset,
  onSaveSettings,
  onSelectSavedProfile,
  onSaveAsNewProfile,
  onDeleteSavedProfile,
  onChangeNewProfileName,
  onTestText,
  onTestVision,
}: AiModelConfigWizardProps) {
  const { t, i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");

  const activePresetId = useMemo(() => detectPresetId(settings), [settings]);
  const activePreset = useMemo(
    () => AI_PROVIDER_PRESETS.find((p) => p.id === activePresetId) ?? AI_PROVIDER_PRESETS[AI_PROVIDER_PRESETS.length - 1],
    [activePresetId],
  );
  const manualMode = isManualBridgeSettings(settings);
  const localMode = isLocalEndpoint(settings.textBaseUrl);
  const routeSummary = useMemo(
    () => computePipelineRouteSummary(settings, dynSettings, isEn),
    [settings, dynSettings, isEn],
  );

  const globalPresets = AI_PROVIDER_PRESETS.filter((p) => p.category === "global");
  const chinaPresets = AI_PROVIDER_PRESETS.filter((p) => p.category === "china");
  const otherPresets = AI_PROVIDER_PRESETS.filter(
    (p) => p.category !== "global" && p.category !== "china",
  );

  const activeProfile = (settings.savedProfiles ?? []).find((p) => p.id === settings.activeProfileId) ?? null;

  return (
    <div data-tour="settings-ai-provider" className="space-y-5">
      {/* 0. Active Pipeline Routing Overview */}
      <section className="ps-surface-card space-y-3.5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--ps-text)]">
              <Layers className="h-4 w-4 text-[var(--ps-accent)]" />
              <span>{isEn ? "Active AI Pipeline Routing" : "当前 AI 功能场景路由总览"}</span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--ps-text-muted)]">
              {isEn
                ? "See at a glance which model powers each study feature."
                : "一眼看清 3 个核心学习场景当前分别使用哪个模型，以及是否已就绪。"}
            </p>
          </div>
          {dirty && (
            <button
              type="button"
              onClick={onSaveSettings}
              className="ps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{isEn ? "Save Changes" : "有未保存更改 · 立即保存"}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {[
            {
              icon: Cpu,
              title: isEn ? "1. Audit & Card Gen" : "① 课件盘点与双轨制卡",
              ready: routeSummary.textReady,
              label: routeSummary.textLabel,
              sub: routeSummary.textSub,
            },
            {
              icon: Eye,
              title: isEn ? "2. Formulas & Scans" : "② 公式/图表/扫描页识别",
              ready: routeSummary.visionReady,
              label: routeSummary.visionLabel,
              sub: routeSummary.visionSub,
            },
            {
              icon: Sparkles,
              title: isEn ? "3. Dynamic Quiz" : "③ 动态实时变式出题",
              ready: routeSummary.dynamicReady,
              label: routeSummary.dynamicLabel,
              sub: routeSummary.dynamicSub,
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-xl border p-3"
                style={{
                  borderColor: item.ready
                    ? "color-mix(in srgb, var(--ps-positive) 35%, var(--ps-hairline))"
                    : "color-mix(in srgb, var(--ps-warning) 40%, var(--ps-hairline))",
                  backgroundColor: "var(--ps-raised)",
                }}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--ps-text-secondary)]">
                  <span className="flex items-center gap-1.5">
                    <Icon className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>{item.title}</span>
                  </span>
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: item.ready ? "var(--ps-positive-soft)" : "var(--ps-warning-soft)",
                      color: item.ready ? "var(--ps-positive)" : "var(--ps-warning)",
                    }}
                  >
                    {item.ready ? (isEn ? "Ready" : "已就绪") : isEn ? "Needs Setup" : "待配置"}
                  </span>
                </div>
                <div className="mt-2 truncate font-mono text-xs font-semibold text-[var(--ps-text)]">
                  {item.label}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">{item.sub}</div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Step 1: Choose Provider / Access Mode */}
      <section id="ai-profiles-settings" className="ps-surface-card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ps-text)]">
              <span
                className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold"
                style={{ backgroundColor: "var(--ps-accent)", color: "var(--ps-accent-ink)" }}
              >
                1
              </span>
              <span>{isEn ? "Step 1 · Choose Provider Preset or Mode" : "第 1 步 · 选择接入方式与厂商预设"}</span>
            </div>
            <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
              {isEn
                ? "Pick a preset to auto-fill endpoints and default models — you only need to paste your API Key in Step 2."
                : "点击下方卡片自动填好接口地址和默认模型；云端厂商只需在第 2 步填入 API Key 即可使用。"}
            </p>
          </div>
          {activeProfile && (
            <span
              className="rounded-md border px-2 py-0.5 text-[11px]"
              style={{
                borderColor: "var(--ps-accent)",
                backgroundColor: "var(--ps-accent-soft)",
                color: "var(--ps-accent)",
              }}
            >
              {isEn ? `Editing profile: ${activeProfile.name}` : `当前编辑方案：${activeProfile.name}`}
            </span>
          )}
        </div>

        <div className="space-y-3">
          <div className="text-[11px] font-medium text-[var(--ps-text-secondary)]">
            {isEn ? "Global Mainstream Providers" : "国际主流厂商（OpenAI / Claude / Gemini / Grok 等）"}
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {globalPresets.map((preset) => {
              const selected = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onApplyPreset(preset)}
                  className="flex flex-col items-start rounded-xl border p-3 text-left transition"
                  style={{
                    borderColor: selected ? "var(--ps-accent)" : "var(--ps-hairline)",
                    backgroundColor: selected ? "var(--ps-accent-soft)" : "var(--ps-raised)",
                    boxShadow: selected ? "0 0 0 1px var(--ps-accent)" : undefined,
                  }}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--ps-text)]">
                      {isEn ? preset.nameEn : preset.nameZh}
                    </span>
                    <span
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium"
                      style={{
                        backgroundColor: selected ? "var(--ps-accent)" : "var(--ps-card)",
                        color: selected ? "var(--ps-accent-ink)" : "var(--ps-text-secondary)",
                      }}
                    >
                      {selected && <Check className="h-2.5 w-2.5" />}
                      {isEn ? preset.badgeEn : preset.badgeZh}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ps-text-secondary)]">
                    {isEn ? preset.descEn : preset.descZh}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="pt-1 text-[11px] font-medium text-[var(--ps-text-secondary)]">
            {isEn ? "China Mainstream Providers" : "国内主流厂商（DeepSeek / 通义 / 智谱 / Kimi / 豆包等）"}
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {chinaPresets.map((preset) => {
              const selected = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onApplyPreset(preset)}
                  className="flex flex-col items-start rounded-xl border p-3 text-left transition"
                  style={{
                    borderColor: selected ? "var(--ps-accent)" : "var(--ps-hairline)",
                    backgroundColor: selected ? "var(--ps-accent-soft)" : "var(--ps-raised)",
                    boxShadow: selected ? "0 0 0 1px var(--ps-accent)" : undefined,
                  }}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--ps-text)]">
                      {isEn ? preset.nameEn : preset.nameZh}
                    </span>
                    <span
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium"
                      style={{
                        backgroundColor: selected ? "var(--ps-accent)" : "var(--ps-card)",
                        color: selected ? "var(--ps-accent-ink)" : "var(--ps-text-secondary)",
                      }}
                    >
                      {selected && <Check className="h-2.5 w-2.5" />}
                      {isEn ? preset.badgeEn : preset.badgeZh}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ps-text-secondary)]">
                    {isEn ? preset.descEn : preset.descZh}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="pt-1 text-[11px] font-medium text-[var(--ps-text-secondary)]">
            {isEn ? "Local / Zero-Key / Custom" : "本地免费 / 零 API Key / 自定义接口"}
          </div>
          <div data-tour="settings-manual-bridge" className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {otherPresets.map((preset) => {
              const selected = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onApplyPreset(preset)}
                  className="flex flex-col items-start rounded-xl border p-3 text-left transition"
                  style={{
                    borderColor: selected ? "var(--ps-accent)" : "var(--ps-hairline)",
                    backgroundColor: selected ? "var(--ps-accent-soft)" : "var(--ps-raised)",
                    boxShadow: selected ? "0 0 0 1px var(--ps-accent)" : undefined,
                  }}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--ps-text)]">
                      {isEn ? preset.nameEn : preset.nameZh}
                    </span>
                    <span
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium"
                      style={{
                        backgroundColor: selected ? "var(--ps-accent)" : "var(--ps-card)",
                        color: selected ? "var(--ps-accent-ink)" : "var(--ps-text-secondary)",
                      }}
                    >
                      {selected && <Check className="h-2.5 w-2.5" />}
                      {isEn ? preset.badgeEn : preset.badgeZh}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ps-text-secondary)]">
                    {isEn ? preset.descEn : preset.descZh}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Step 2: Credentials & Model Parameters (Smartly hides irrelevant forms for Manual Bridge) */}
      <section id="ai-models-settings" className="ps-surface-card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ps-text)]">
              <span
                className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold"
                style={{ backgroundColor: "var(--ps-accent)", color: "var(--ps-accent-ink)" }}
              >
                2
              </span>
              <span>
                {manualMode
                  ? isEn
                    ? "Step 2 · Manual Bridge Workflow (No API Key Required)"
                    : "第 2 步 · 手动桥接说明（无需填写接口与 API Key）"
                  : isEn
                    ? "Step 2 · Fill Credentials & Test Connection"
                    : "第 2 步 · 填写凭证并测试连通性"}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
              {isEn ? activePreset.keyHintEn : activePreset.keyHintZh}
            </p>
          </div>
          <button
            type="button"
            onClick={onSaveSettings}
            className="ps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{isEn ? "Save & Activate" : "保存并启用当前配置"}</span>
          </button>
        </div>

        {manualMode ? (
          <div
            className="space-y-3 rounded-xl border p-4"
            style={{
              borderColor: "color-mix(in srgb, var(--ps-accent) 45%, transparent)",
              backgroundColor: "var(--ps-accent-soft)",
            }}
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ps-accent)]">
              <ClipboardCopy className="h-4 w-4" />
              <span>{t("settingsPage.manualBridge.title")}</span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-3">
              {[
                {
                  step: "01",
                  title: isEn ? "Trigger Audit / Card Gen" : "触发盘点或制卡",
                  desc: isEn
                    ? "Click Inventory / Audit / Card Gen in the Audit page."
                    : "在核对表点击盘点、反向审计或制卡，系统自动弹出桥接弹窗。",
                },
                {
                  step: "02",
                  title: isEn ? "Paste to Any AI" : "复制提示词给任意 AI",
                  desc: isEn
                    ? "Paste into ChatGPT, Claude, Antigravity, or DeepSeek Web."
                    : "一键复制提示词并粘贴到 ChatGPT / Claude / Antigravity / DeepSeek。",
                },
                {
                  step: "03",
                  title: isEn ? "Paste JSON Back" : "贴回 JSON 自动入库",
                  desc: isEn
                    ? "Paste the JSON response back to import directly into FSRS."
                    : "把 AI 返回的 JSON 贴回弹窗，即可零 API 费用自动生成卡片。",
                },
              ].map((s) => (
                <div
                  key={s.step}
                  className="rounded-lg border p-3"
                  style={{ borderColor: "var(--ps-hairline)", backgroundColor: "var(--ps-card)" }}
                >
                  <div className="font-mono text-[10px] font-bold text-[var(--ps-accent)]">STEP {s.step}</div>
                  <div className="mt-1 font-semibold text-[var(--ps-text)]">{s.title}</div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--ps-text-secondary)]">{s.desc}</p>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {/* Text Model Card */}
            <div
              className="space-y-3 rounded-xl border p-4"
              style={{ borderColor: "var(--ps-hairline)", backgroundColor: "var(--ps-raised)" }}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[var(--ps-text)]">
                    {t("settingsPage.models.textTitle")}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {(isEn ? ["Inventory", "Card Gen", "Audit"] : ["逐页盘点", "双轨制卡", "反向审计"]).map((tag) => (
                      <span
                        key={tag}
                        className="rounded px-1.5 py-0.5 text-[10px]"
                        style={{ backgroundColor: "var(--ps-card)", color: "var(--ps-text-muted)" }}
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={testingText}
                  onClick={onTestText}
                  className="ps-btn-secondary flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 text-[11px] disabled:opacity-50"
                >
                  <PlugZap className="h-3 w-3 text-[var(--ps-accent)]" />
                  <span>{testingText ? t("settingsPage.models.testing") : t("settingsPage.models.test")}</span>
                </button>
              </div>

              <div className="space-y-2.5">
                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <label className="flex items-center gap-1 font-medium text-[var(--ps-text-secondary)]">
                      <KeyRound className="h-3 w-3 text-[var(--ps-accent)]" />
                      <span>{t("settingsPage.models.apiKeyLabel")}</span>
                    </label>
                    {localMode ? (
                      <span className="text-[10px] text-[var(--ps-positive)]">
                        {isEn ? "Optional (Local)" : "本地无需填写"}
                      </span>
                    ) : !settings.textApiKey.trim() ? (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[var(--ps-warning)]">
                        <AlertCircle className="h-3 w-3" />
                        {isEn ? "Required" : "必填"}
                      </span>
                    ) : (
                      <span className="text-[10px] text-[var(--ps-positive)]">
                        {isEn ? "Filled" : "已填写"}
                      </span>
                    )}
                  </div>
                  <input
                    type="password"
                    value={settings.textApiKey}
                    onChange={(e) => onChangeSettings({ ...settings, textApiKey: e.target.value })}
                    placeholder={localMode ? "ollama (可留空)" : "sk-..."}
                    className="h-8 w-full rounded-lg border px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    style={{
                      borderColor:
                        !localMode && !settings.textApiKey.trim()
                          ? "var(--ps-warning)"
                          : "var(--ps-hairline-strong)",
                      backgroundColor: "var(--ps-card)",
                    }}
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <label className="font-medium text-[var(--ps-text-secondary)]">
                      {t("settingsPage.models.baseUrlLabel")}
                    </label>
                    {activePreset.category !== "custom" && (
                      <span className="text-[10px] text-[var(--ps-text-muted)]">
                        {isEn ? "Auto-filled by preset" : "已由预设自动填充"}
                      </span>
                    )}
                  </div>
                  <input
                    value={settings.textBaseUrl}
                    onChange={(e) => onChangeSettings({ ...settings, textBaseUrl: e.target.value })}
                    placeholder="https://api.example.com/v1"
                    className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-card)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {t("settingsPage.models.modelIdLabel")}
                    </label>
                    <input
                      value={settings.textModel}
                      onChange={(e) => onChangeSettings({ ...settings, textModel: e.target.value })}
                      placeholder="deepseek-chat"
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-card)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {t("settingsPage.models.reasoningLabel")}
                    </label>
                    <select
                      value={settings.textReasoningEffort || "default"}
                      onChange={(e) =>
                        onChangeSettings({
                          ...settings,
                          textReasoningEffort: e.target.value as ReasoningEffort,
                        })
                      }
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-card)] px-2 text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    >
                      <option value="default">{t("settingsPage.models.reasoningDefault")}</option>
                      <option value="none">{t("settingsPage.models.reasoningNone")}</option>
                      <option value="low">{t("settingsPage.models.reasoningLow")}</option>
                      <option value="medium">{t("settingsPage.models.reasoningMedium")}</option>
                      <option value="high">{t("settingsPage.models.reasoningHigh")}</option>
                    </select>
                  </div>
                </div>
              </div>

              {textResult && (
                <div
                  className="flex items-center gap-2 rounded-lg p-2 text-[11px]"
                  style={{
                    backgroundColor: textResult.ok ? "var(--ps-positive-soft)" : "var(--ps-negative-soft)",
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
            </div>

            {/* Vision Model Card */}
            <div
              className="space-y-3 rounded-xl border p-4"
              style={{ borderColor: "var(--ps-hairline)", backgroundColor: "var(--ps-raised)" }}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[var(--ps-text)]">
                    {t("settingsPage.models.visionTitle")}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {(isEn ? ["Formulas", "Charts", "Scanned PDF"] : ["公式识别", "图表解析", "扫描页重扫"]).map((tag) => (
                      <span
                        key={tag}
                        className="rounded px-1.5 py-0.5 text-[10px]"
                        style={{ backgroundColor: "var(--ps-card)", color: "var(--ps-text-muted)" }}
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={testingVision}
                  onClick={onTestVision}
                  className="ps-btn-secondary flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 text-[11px] disabled:opacity-50"
                >
                  <PlugZap className="h-3 w-3 text-[var(--ps-accent)]" />
                  <span>{testingVision ? t("settingsPage.models.testing") : t("settingsPage.models.test")}</span>
                </button>
              </div>

              <label
                className="flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs"
                style={{
                  borderColor: settings.visionSameAsText ? "var(--ps-accent)" : "var(--ps-hairline)",
                  backgroundColor: settings.visionSameAsText ? "var(--ps-accent-soft)" : "var(--ps-card)",
                }}
              >
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={settings.visionSameAsText}
                  onChange={(e) => onChangeSettings({ ...settings, visionSameAsText: e.target.checked })}
                />
                <div>
                  <div className="font-medium text-[var(--ps-text)]">
                    {isEn ? "Reuse Text Model (Recommended for Multimodal)" : "直接复用左侧文本模型（多模态一键合一）"}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--ps-text-secondary)]">
                    {isEn
                      ? "Enable this if your text model already supports images (e.g. Gemini, GPT-4o, Claude)."
                      : "如果左侧模型本身支持看图（如 Gemini / GPT-4o / Claude），勾选后无需重复填写。"}
                  </div>
                </div>
              </label>

              {!settings.visionSameAsText && (
                <div className="space-y-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {t("settingsPage.models.visionApiKeyLabel")}
                    </label>
                    <input
                      type="password"
                      value={settings.visionApiKey}
                      onChange={(e) => onChangeSettings({ ...settings, visionApiKey: e.target.value })}
                      placeholder="sk-..."
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-card)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {t("settingsPage.models.visionBaseUrlLabel")}
                    </label>
                    <input
                      value={settings.visionBaseUrl}
                      onChange={(e) => onChangeSettings({ ...settings, visionBaseUrl: e.target.value })}
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-card)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--ps-text-secondary)]">
                      {t("settingsPage.models.visionModelIdLabel")}
                    </label>
                    <input
                      value={settings.visionModel}
                      onChange={(e) => onChangeSettings({ ...settings, visionModel: e.target.value })}
                      className="h-8 w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-card)] px-2.5 font-mono text-xs text-[var(--ps-text)] focus-visible:outline-none"
                    />
                  </div>
                </div>
              )}

              {visionResult && (
                <div
                  className="flex items-center gap-2 rounded-lg p-2 text-[11px]"
                  style={{
                    backgroundColor: visionResult.ok ? "var(--ps-positive-soft)" : "var(--ps-negative-soft)",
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
            </div>
          </div>
        )}
      </section>

      {/* Step 3: Saved Profiles Library */}
      <section className="ps-surface-card space-y-3.5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ps-text)]">
              <span
                className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold"
                style={{ backgroundColor: "var(--ps-raised)", color: "var(--ps-text)" }}
              >
                3
              </span>
              <span>{isEn ? "Step 3 · Saved Model Profiles (Optional)" : "第 3 步 · 我的模型方案库（可选，多套配置一键切换）"}</span>
            </div>
            <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
              {isEn
                ? "Save the current settings above as a reusable named profile — you can also bind any saved profile to Dynamic Quiz below."
                : "把上方填好的参数存为命名方案，支持一键切换不互相覆盖，也可供下方「动态实时出题」单独指定使用。"}
            </p>
          </div>
          {profileNotice && (
            <span className="text-xs font-medium text-[var(--ps-positive)]">{profileNotice}</span>
          )}
        </div>

        {(settings.savedProfiles?.length ?? 0) > 0 ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {settings.savedProfiles.map((prof) => {
              const active = settings.activeProfileId === prof.id;
              const hasKey = Boolean(prof.textApiKey.trim()) || isLocalEndpoint(prof.textBaseUrl) || prof.textBaseUrl.startsWith("manual://");
              return (
                <div
                  key={prof.id}
                  className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition"
                  style={{
                    borderColor: active ? "var(--ps-accent)" : "var(--ps-hairline)",
                    backgroundColor: active ? "var(--ps-accent-soft)" : "var(--ps-raised)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectSavedProfile(prof)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: hasKey ? "var(--ps-positive)" : "var(--ps-warning)" }}
                      />
                      <span className="truncate text-xs font-semibold text-[var(--ps-text)]">
                        {prof.name}
                      </span>
                      {active && (
                        <span
                          className="shrink-0 rounded px-1 py-0.2 text-[9px] font-semibold"
                          style={{ backgroundColor: "var(--ps-accent)", color: "var(--ps-accent-ink)" }}
                        >
                          {isEn ? "Active" : "当前"}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 truncate font-mono text-[10px] text-[var(--ps-text-muted)]">
                      {prof.textModel || "—"}
                      {!prof.visionSameAsText && prof.visionModel ? ` + ${prof.visionModel}` : ""}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteSavedProfile(prof.id)}
                    aria-label={t("settingsPage.profiles.deleteProfile")}
                    className="rounded-md p-1.5 text-[var(--ps-text-muted)] transition hover:bg-[var(--ps-card)] hover:text-[var(--ps-negative)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-[var(--ps-hairline-strong)] px-3.5 py-2.5 text-[11px] text-[var(--ps-text-muted)]">
            {isEn
              ? "No saved profiles yet. Configure Step 1 & Step 2 above, then name and save it below."
              : "暂无已保存方案。在上方配置完成后，可在下方起个名字存为常用方案。"}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <input
            type="text"
            value={newProfileName}
            onChange={(e) => onChangeNewProfileName(e.target.value)}
            placeholder={t("settingsPage.profiles.newNamePlaceholder")}
            className="h-8 min-w-[220px] flex-1 rounded-lg border px-3 text-xs focus-visible:outline-none"
            style={{
              borderColor: "var(--ps-hairline-strong)",
              backgroundColor: "var(--ps-raised)",
              color: "var(--ps-text)",
            }}
          />
          <button
            type="button"
            onClick={onSaveAsNewProfile}
            className="ps-btn-secondary inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t("settingsPage.profiles.saveAsNew")}</span>
          </button>
        </div>
      </section>
    </div>
  );
}
