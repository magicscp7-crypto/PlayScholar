import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  setAutoSwitchEnabled,
  setGamepadEnabled,
  setOverlayProfile,
} from "../../shared/ipc/overlay";
import { resetBuiltinProfile, upsertGameProfile } from "../../shared/ipc/profiles";
import type { GameProfileRecord, OverlayRuntimeState } from "../../shared/types";
import { playSaoConfirm } from "../sound";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHoloPanel,
  SaoInput,
  SaoSectionTitle,
} from "../components/SaoPrimitives";

interface SaoProfilesPageProps {
  profiles: GameProfileRecord[];
  overlay: OverlayRuntimeState;
  onOverlayChanged: (next: OverlayRuntimeState) => void;
  onProfilesChanged: () => void;
}

export function SaoProfilesPage({
  profiles,
  overlay,
  onOverlayChanged,
  onProfilesChanged,
}: SaoProfilesPageProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");

  const [editingId, setEditingId] = useState<string>(overlay.activeProfileId || profiles[0]?.id || "");
  const [notice, setNotice] = useState<string | null>(null);

  const selected = profiles.find((p) => p.id === editingId) ?? profiles[0] ?? null;
  const [draftProcessText, setDraftProcessText] = useState<string>(
    () => selected?.processNames.join(", ") ?? "",
  );
  const [draftOpacity, setDraftOpacity] = useState<number>(() => selected?.opacity ?? 0.86);

  const selectProfileToEdit = (p: GameProfileRecord) => {
    setEditingId(p.id);
    setDraftProcessText(p.processNames.join(", "));
    setDraftOpacity(p.opacity);
  };

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2400);
  };

  return (
    <div className="sao-animate-enter mx-auto max-w-[1160px] space-y-5">
      <SaoHoloPanel accent="gold" className="space-y-4 p-5">
        <SaoSectionTitle
          title={isEn ? "NerveGear Game Profiles & Link Telemetry" : "游戏联动配置与外设神经链接"}
          subtitle={isEn ? "Switch active game archetypes, auto-detection, gamepad link, and HUD opacity" : "管理各游戏场景预设、前台进程自动切换、手柄联动与悬浮窗透明度"}
          right={notice && <SaoBadge tone="green">{notice}</SaoBadge>}
        />

        <div className="flex flex-wrap items-center gap-2.5">
          <SaoActionBtn
            size="sm"
            variant={overlay.autoSwitchEnabled ? "primary" : "default"}
            onClick={async () => {
              const next = await setAutoSwitchEnabled(!overlay.autoSwitchEnabled);
              onOverlayChanged(next);
            }}
          >
            {overlay.autoSwitchEnabled
              ? isEn
                ? "Auto-Switch: ON"
                : "进程自动切换：已开启"
              : isEn
                ? "Auto-Switch: OFF"
                : "进程自动切换：已关闭"}
          </SaoActionBtn>

          <SaoActionBtn
            size="sm"
            variant={overlay.gamepadEnabled ? "primary" : "default"}
            onClick={async () => {
              const next = await setGamepadEnabled(!overlay.gamepadEnabled);
              onOverlayChanged(next);
            }}
          >
            {overlay.gamepadEnabled
              ? isEn
                ? "Gamepad Link: ON"
                : "手柄联动：已开启"
              : isEn
                ? "Gamepad Link: OFF"
                : "手柄联动：已关闭"}
          </SaoActionBtn>

          {overlay.lastDetectedExe && (
            <SaoBadge tone="cyan">FG: {overlay.lastDetectedExe}</SaoBadge>
          )}
        </div>
      </SaoHoloPanel>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Profile Roster */}
        <SaoHoloPanel className="space-y-2.5 p-4 lg:col-span-5">
          <div className="font-mono text-[10px] font-bold tracking-wider" style={{ color: "var(--sao-cyan)" }}>
            {isEn ? "GAME ARCHETYPES" : "游戏预设列表"}
          </div>
          {profiles.map((p) => {
            const isActive = overlay.activeProfileId === p.id;
            const isSelected = selected?.id === p.id;
            return (
              <div
                key={p.id}
                className="flex items-center justify-between gap-2 border p-3"
                style={{
                  borderColor: isSelected ? "var(--sao-gold-bright)" : "var(--sao-border)",
                  backgroundColor: isSelected ? "var(--sao-gold-soft)" : "var(--sao-panel-elevated)",
                }}
              >
                <button
                  type="button"
                  onClick={() => selectProfileToEdit(p)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-bold">{p.name}</span>
                    {isActive && <SaoBadge tone="green">ACTIVE</SaoBadge>}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px]" style={{ color: "var(--sao-text-sub)" }}>
                    {p.archetype} · {Math.round(p.opacity * 100)}%
                  </div>
                </button>
                <SaoActionBtn
                  size="sm"
                  variant={isActive ? "gold" : "primary"}
                  onClick={async () => {
                    const next = await setOverlayProfile(p.id, p.opacity);
                    onOverlayChanged(next);
                    playSaoConfirm();
                    flash(isEn ? `Activated "${p.name}"` : `已激活预设「${p.name}」`);
                  }}
                >
                  {isActive ? (isEn ? "Active" : "使用中") : isEn ? "Activate" : "启用"}
                </SaoActionBtn>
              </div>
            );
          })}
        </SaoHoloPanel>

        {/* Selected Profile Inspector */}
        {selected && (
          <SaoHoloPanel className="space-y-4 p-5 lg:col-span-7">
            <SaoSectionTitle
              title={selected.name}
              subtitle={`${selected.archetype} · ${selected.safetyTier}`}
              right={
                selected.isBuiltin && (
                  <SaoActionBtn
                    size="sm"
                    onClick={async () => {
                      await resetBuiltinProfile(selected.id);
                      onProfilesChanged();
                      flash(isEn ? "Reset to defaults." : "已恢复内置默认值。");
                    }}
                  >
                    {isEn ? "Reset Default" : "恢复默认"}
                  </SaoActionBtn>
                )
              }
            />

            <div className="space-y-3 text-xs">
              <div>
                <div className="mb-1 flex justify-between" style={{ color: "var(--sao-text-sub)" }}>
                  <span>{isEn ? "HUD Opacity" : "悬浮窗透明度"}</span>
                  <span className="font-mono">{Math.round(draftOpacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.3}
                  max={1}
                  step={0.02}
                  value={draftOpacity}
                  onChange={(e) => setDraftOpacity(Number(e.target.value))}
                  className="w-full"
                />
              </div>

              <div>
                <label className="mb-1 block" style={{ color: "var(--sao-text-sub)" }}>
                  {isEn ? "Linked Game Processes (comma separated .exe)" : "绑定游戏进程名（逗号分隔 .exe）"}
                </label>
                <SaoInput
                  value={draftProcessText}
                  onChange={(e) => setDraftProcessText(e.target.value)}
                  placeholder="eldenring.exe, genshinimpact.exe"
                  className="w-full font-mono"
                />
              </div>

              <div className="flex justify-end pt-2">
                <SaoActionBtn
                  variant="gold"
                  onClick={async () => {
                    const names = draftProcessText
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean);
                    await upsertGameProfile({
                      ...selected,
                      opacity: draftOpacity,
                      processNames: names,
                    });
                    onProfilesChanged();
                    playSaoConfirm();
                    flash(isEn ? "Profile saved." : "游戏预设已保存。");
                  }}
                >
                  {isEn ? "Save Profile" : "保存预设配置"}
                </SaoActionBtn>
              </div>
            </div>
          </SaoHoloPanel>
        )}
      </div>
    </div>
  );
}
