import { useMemo } from "react";
import { useTranslation } from "react-i18next";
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
import { SaoPlusCrossIcon, SaoTrashSlashIcon } from "../icons/SaoIcons";
import { playSaoClick } from "../sound";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHoloPanel,
  SaoInput,
  SaoSectionTitle,
  SaoSelect,
} from "./SaoPrimitives";

export interface SaoAiTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
}

interface SaoAiConfigPanelProps {
  settings: AiSettings;
  dynSettings: DynamicQuizSettings;
  dirty: boolean;
  newProfileName: string;
  profileNotice: string | null;
  testingText: boolean;
  textResult: SaoAiTestResult | null;
  testingVision: boolean;
  visionResult: SaoAiTestResult | null;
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

export function SaoAiConfigPanel({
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
}: SaoAiConfigPanelProps) {
  const { i18n } = useTranslation();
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

  return (
    <div className="space-y-5">
      {/* 0. Active Pipeline Routing Matrix */}
      <SaoHoloPanel accent="gold" className="space-y-4 p-5">
        <SaoSectionTitle
          title={isEn ? "Active AI Task Routing" : "当前 AI 功能场景路由总览"}
          subtitle={
            isEn
              ? "Live telemetry of which model handles each cognitive pipeline"
              : "一眼看清 3 个核心场景分别绑定的模型与就绪状态"
          }
          right={
            dirty && (
              <SaoActionBtn size="sm" variant="gold" onClick={onSaveSettings}>
                {isEn ? "Unsaved · Save Now" : "有未保存更改 · 立即保存"}
              </SaoActionBtn>
            )
          }
        />

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {[
            {
              title: isEn ? "Slide Audit & Card Gen" : "课件盘点与双轨制卡",
              ready: routeSummary.textReady,
              label: routeSummary.textLabel,
              sub: routeSummary.textSub,
            },
            {
              title: isEn ? "Formulas & Vision Scan" : "公式/图表/扫描识别",
              ready: routeSummary.visionReady,
              label: routeSummary.visionLabel,
              sub: routeSummary.visionSub,
            },
            {
              title: isEn ? "Dynamic Real-Time Quiz" : "动态实时变式出题",
              ready: routeSummary.dynamicReady,
              label: routeSummary.dynamicLabel,
              sub: routeSummary.dynamicSub,
            },
          ].map((slot) => (
            <div
              key={slot.title}
              className="sao-glass-tile p-3.5"
              style={{
                borderColor: slot.ready ? "rgba(52, 211, 153, 0.36)" : "var(--sao-border-strong)",
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold" style={{ color: "var(--sao-text)" }}>
                  {slot.title}
                </span>
                <SaoBadge tone={slot.ready ? "green" : "cyan"}>
                  {slot.ready ? (isEn ? "Ready" : "已就绪") : isEn ? "Setup" : "待配置"}
                </SaoBadge>
              </div>
              <div className="mt-2 truncate font-mono text-[11px]" style={{ color: "var(--sao-cyan)" }}>
                {slot.label}
              </div>
              <div className="mt-0.5 text-[11px]" style={{ color: "var(--sao-text-muted)" }}>
                {slot.sub}
              </div>
            </div>
          ))}
        </div>
      </SaoHoloPanel>

      {/* Step 1: Visual Provider Preset Cards */}
      <SaoHoloPanel className="space-y-4 p-5">
        <SaoSectionTitle
          title={isEn ? "Step 1 · Select Provider Preset or Mode" : "第 1 步 · 选择接入方式与厂商预设"}
          subtitle={
            isEn
              ? "Click a holographic preset card to auto-fill endpoints & models"
              : "点击卡片自动填入接口地址与推荐模型；手动桥接无需填写 API Key"
          }
        />

        <div className="space-y-3">
          {(
            [
              {
                label: isEn ? "Global Mainstream Providers" : "国际主流厂商",
                items: AI_PROVIDER_PRESETS.filter((p) => p.category === "global"),
              },
              {
                label: isEn ? "China Mainstream Providers" : "国内主流厂商",
                items: AI_PROVIDER_PRESETS.filter((p) => p.category === "china"),
              },
              {
                label: isEn ? "Local / Zero-Key / Custom" : "本地免费 / 零 Key / 自定义",
                items: AI_PROVIDER_PRESETS.filter(
                  (p) => p.category !== "global" && p.category !== "china",
                ),
              },
            ] as const
          ).map((group) => (
            <div key={group.label} className="space-y-2">
              <div className="text-[11px] font-medium" style={{ color: "var(--sao-text-sub)" }}>
                {group.label}
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {group.items.map((preset) => {
                  const selected = activePresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        playSaoClick();
                        onApplyPreset(preset);
                      }}
                      className="sao-glass-tile p-3.5 text-left"
                      style={{
                        borderColor: selected ? "var(--sao-cyan)" : "var(--sao-border)",
                        boxShadow: selected ? "var(--sao-glow-cyan)" : undefined,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold" style={{ color: "var(--sao-text)" }}>
                          {isEn ? preset.nameEn : preset.nameZh}
                        </span>
                        <SaoBadge tone={selected ? "cyan" : "muted"}>
                          {isEn ? preset.badgeEn : preset.badgeZh}
                        </SaoBadge>
                      </div>
                      <p className="mt-1.5 text-[11px] leading-relaxed" style={{ color: "var(--sao-text-sub)" }}>
                        {isEn ? preset.descEn : preset.descZh}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </SaoHoloPanel>

      {/* Step 2: Credentials & Model Config */}
      <SaoHoloPanel className="space-y-4 p-5">
        <SaoSectionTitle
          title={
            manualMode
              ? isEn
                ? "Step 2 · Manual Bridge Protocol (Zero API Key)"
                : "第 2 步 · 手动桥接工作流（无需填写 API Key）"
              : isEn
                ? "Step 2 · Credentials & Link Diagnostics"
                : "第 2 步 · 填写凭证并测试连通性"
          }
          subtitle={isEn ? activePreset.keyHintEn : activePreset.keyHintZh}
          right={
            <SaoActionBtn size="sm" variant="primary" onClick={onSaveSettings}>
              {isEn ? "Save & Activate" : "保存并启用配置"}
            </SaoActionBtn>
          }
        />

        {manualMode ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              {
                n: "01",
                t: isEn ? "Launch Audit / Gen" : "触发盘点或制卡",
                d: isEn ? "PlayScholar opens the prompt bridge dialog." : "在核对表点击盘点/审计/制卡自动弹出提示词窗。",
              },
              {
                n: "02",
                t: isEn ? "Paste to External AI" : "粘贴给任意 AI",
                d: isEn ? "Send to ChatGPT, Claude, Antigravity, or DeepSeek Web." : "复制给 ChatGPT / Claude / Antigravity / DeepSeek。",
              },
              {
                n: "03",
                t: isEn ? "Import JSON Result" : "贴回 JSON 入库",
                d: isEn ? "Paste JSON response back for instant FSRS import." : "将返回 JSON 贴回即可零成本入库。",
              },
            ].map((s) => (
              <div
                key={s.n}
                className="border p-3"
                style={{ borderColor: "var(--sao-border-strong)", backgroundColor: "var(--sao-panel-elevated)" }}
              >
                <div className="font-mono text-[10px] font-bold" style={{ color: "var(--sao-gold-bright)" }}>
                  PHASE {s.n}
                </div>
                <div className="mt-1 text-xs font-bold" style={{ color: "var(--sao-text)" }}>
                  {s.t}
                </div>
                <p className="mt-1 text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                  {s.d}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {/* Text Model Panel */}
            <div
              className="space-y-3 border p-4"
              style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold" style={{ color: "var(--sao-text)" }}>
                    {isEn ? "Primary Text Model" : "主文本模型（盘点 / 制卡 / 审计）"}
                  </div>
                </div>
                <SaoActionBtn size="sm" disabled={testingText} onClick={onTestText}>
                  {testingText ? (isEn ? "Pinging..." : "测试中...") : isEn ? "Ping Link" : "测试连通"}
                </SaoActionBtn>
              </div>

              <div className="space-y-2.5 text-xs">
                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span style={{ color: "var(--sao-text-sub)" }}>API Key</span>
                    {localMode ? (
                      <SaoBadge tone="green">{isEn ? "LOCAL FREE" : "本地无需填"}</SaoBadge>
                    ) : !settings.textApiKey.trim() ? (
                      <SaoBadge tone="gold">{isEn ? "REQUIRED" : "必填"}</SaoBadge>
                    ) : (
                      <SaoBadge tone="green">{isEn ? "SET" : "已填写"}</SaoBadge>
                    )}
                  </div>
                  <SaoInput
                    type="password"
                    value={settings.textApiKey}
                    onChange={(e) => onChangeSettings({ ...settings, textApiKey: e.target.value })}
                    placeholder={localMode ? "ollama (optional)" : "sk-..."}
                    className="w-full font-mono"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                    Base URL (OpenAI Compatible)
                  </label>
                  <SaoInput
                    value={settings.textBaseUrl}
                    onChange={(e) => onChangeSettings({ ...settings, textBaseUrl: e.target.value })}
                    className="w-full font-mono"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      Model ID
                    </label>
                    <SaoInput
                      value={settings.textModel}
                      onChange={(e) => onChangeSettings({ ...settings, textModel: e.target.value })}
                      className="w-full font-mono"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      {isEn ? "Reasoning" : "推理强度"}
                    </label>
                    <SaoSelect
                      value={settings.textReasoningEffort || "default"}
                      onChange={(e) =>
                        onChangeSettings({
                          ...settings,
                          textReasoningEffort: e.target.value as ReasoningEffort,
                        })
                      }
                      className="w-full"
                    >
                      <option value="default">{isEn ? "Default" : "默认"}</option>
                      <option value="none">{isEn ? "None" : "关闭思考"}</option>
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </SaoSelect>
                  </div>
                </div>
              </div>

              {textResult && (
                <div
                  className="border px-2.5 py-1.5 font-mono text-[11px]"
                  style={{
                    borderColor: textResult.ok ? "var(--sao-green)" : "var(--sao-red)",
                    backgroundColor: textResult.ok ? "var(--sao-green-soft)" : "var(--sao-red-soft)",
                    color: textResult.ok ? "var(--sao-green)" : "var(--sao-red)",
                  }}
                >
                  {textResult.ok ? `LINK OK · ${textResult.latencyMs}ms` : textResult.message}
                </div>
              )}
            </div>

            {/* Vision Model Panel */}
            <div
              className="space-y-3 border p-4"
              style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold" style={{ color: "var(--sao-text)" }}>
                  {isEn ? "Vision Model (Formulas / Scans)" : "视觉模型（公式 / 图表 / 扫描页）"}
                </div>
                <SaoActionBtn size="sm" disabled={testingVision} onClick={onTestVision}>
                  {testingVision ? (isEn ? "Pinging..." : "测试中...") : isEn ? "Ping Link" : "测试连通"}
                </SaoActionBtn>
              </div>

              <label
                className="flex cursor-pointer items-center gap-2.5 border px-3 py-2 text-xs"
                style={{
                  borderColor: settings.visionSameAsText ? "var(--sao-cyan)" : "var(--sao-border)",
                  backgroundColor: settings.visionSameAsText ? "var(--sao-cyan-soft)" : "transparent",
                }}
              >
                <input
                  type="checkbox"
                  checked={settings.visionSameAsText}
                  onChange={(e) => onChangeSettings({ ...settings, visionSameAsText: e.target.checked })}
                />
                <span style={{ color: "var(--sao-text)" }}>
                  {isEn ? "Reuse Primary Text Model (Multimodal)" : "直接复用左侧主文本模型（多模态一键合一）"}
                </span>
              </label>

              {!settings.visionSameAsText && (
                <div className="space-y-2.5 text-xs">
                  <div>
                    <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      Vision API Key
                    </label>
                    <SaoInput
                      type="password"
                      value={settings.visionApiKey}
                      onChange={(e) => onChangeSettings({ ...settings, visionApiKey: e.target.value })}
                      placeholder="sk-..."
                      className="w-full font-mono"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      Vision Base URL
                    </label>
                    <SaoInput
                      value={settings.visionBaseUrl}
                      onChange={(e) => onChangeSettings({ ...settings, visionBaseUrl: e.target.value })}
                      className="w-full font-mono"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      Vision Model ID
                    </label>
                    <SaoInput
                      value={settings.visionModel}
                      onChange={(e) => onChangeSettings({ ...settings, visionModel: e.target.value })}
                      className="w-full font-mono"
                    />
                  </div>
                </div>
              )}

              {visionResult && (
                <div
                  className="border px-2.5 py-1.5 font-mono text-[11px]"
                  style={{
                    borderColor: visionResult.ok ? "var(--sao-green)" : "var(--sao-red)",
                    backgroundColor: visionResult.ok ? "var(--sao-green-soft)" : "var(--sao-red-soft)",
                    color: visionResult.ok ? "var(--sao-green)" : "var(--sao-red)",
                  }}
                >
                  {visionResult.ok ? `LINK OK · ${visionResult.latencyMs}ms` : visionResult.message}
                </div>
              )}
            </div>
          </div>
        )}
      </SaoHoloPanel>

      {/* Step 3: Saved Profiles Deck */}
      <SaoHoloPanel className="space-y-4 p-5">
        <SaoSectionTitle
          title={isEn ? "Step 3 · Saved Model Profiles Deck" : "第 3 步 · 我的模型方案库"}
          subtitle={
            isEn
              ? "Switch profiles instantly or bind them to Dynamic Real-Time Quiz"
              : "保存多套常用配置，支持一键切换并供「动态实时出题」单独指定"
          }
          right={profileNotice && <SaoBadge tone="green">{profileNotice}</SaoBadge>}
        />

        {(settings.savedProfiles?.length ?? 0) > 0 && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {settings.savedProfiles.map((prof) => {
              const active = settings.activeProfileId === prof.id;
              return (
                <div
                  key={prof.id}
                  className="flex items-center justify-between gap-2 border px-3 py-2.5"
                  style={{
                    borderColor: active ? "var(--sao-gold-bright)" : "var(--sao-border)",
                    backgroundColor: active ? "var(--sao-gold-soft)" : "var(--sao-panel-elevated)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      playSaoClick();
                      onSelectSavedProfile(prof);
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-bold" style={{ color: "var(--sao-text)" }}>
                        {prof.name}
                      </span>
                      {active && <SaoBadge tone="gold">ACTIVE</SaoBadge>}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[10px]" style={{ color: "var(--sao-text-sub)" }}>
                      {prof.textModel || "—"}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteSavedProfile(prof.id)}
                    className="p-1 opacity-70 transition hover:opacity-100"
                    style={{ color: "var(--sao-red)" }}
                    aria-label="Delete profile"
                  >
                    <SaoTrashSlashIcon className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <SaoInput
            value={newProfileName}
            onChange={(e) => onChangeNewProfileName(e.target.value)}
            placeholder={isEn ? "Profile name (e.g. Gemini Flash / DeepSeek)" : "输入新方案名称（如：Gemini 刷题 / DeepSeek）"}
            className="min-w-[220px] flex-1"
          />
          <SaoActionBtn size="sm" variant="primary" onClick={onSaveAsNewProfile}>
            <SaoPlusCrossIcon className="h-3.5 w-3.5" />
            <span>{isEn ? "Save as Profile" : "另存为新方案"}</span>
          </SaoActionBtn>
        </div>
      </SaoHoloPanel>
    </div>
  );
}
