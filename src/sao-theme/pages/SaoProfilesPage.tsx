import { profileLabel } from "../../shared/profileDisplay";
import { ProfileLayoutField } from "../../shared/components/ProfileLayoutField";
import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useTranslation } from "react-i18next";
import {
  DEFAULT_GAMEPAD_BINDINGS,
  getForegroundExe,
  listRunningWindowProcesses,
  setAutoSwitchEnabled,
  setGamepadBindings,
  setGamepadEnabled,
  setMouseSideMode,
  setOverlayProfile,
  setWheelModeEnabled,
  type RunningWindowProcess,
} from "../../shared/ipc/overlay";
import {
  deleteGameProfile,
  keyboardEventToShortcut,
  resetBuiltinProfile,
  saveOverlayGeometry,
  upsertGameProfile,
} from "../../shared/ipc/profiles";
import {
  captureVisualFingerprint,
  createDefaultSmartTriggerProfileConfig,
  getSmartTriggerSettings,
  saveSmartTriggerSettings,
  subscribeSmartTriggerStatus,
  testSmartTriggerOcr,
  type SmartTriggerProfileConfig,
  type SmartTriggerSettings,
  type SmartTriggerStatus,
} from "../../shared/ipc/smartTrigger";
import {
  DEFAULT_FEEDBACK_SETTINGS,
  getFeedbackSettings,
  saveFeedbackSettings,
  triggerGamepadRumble,
  type FeedbackSettings,
} from "../../shared/ipc/feedback";
import {
  formatGamepadToken,
  GAMEPAD_BINDING_TEMPLATES,
  GAMEPAD_TYPE_PRESETS,
  getGamepadTypePreset,
  loadGamepadTypeId,
  saveGamepadTypeId,
  type GamepadTypeId,
} from "../../shared/gamepad/presets";
import type {
  CardFilter,
  GameProfileRecord,
  GamepadBindings,
  MouseSideMode,
  OverlayRuntimeState,
  ProfileHotkeys,
  SafetyTier,
} from "../../shared/types";
import { SaoPlusCrossIcon, SaoTrashSlashIcon } from "../icons/SaoIcons";
import { playSaoClick, playSaoConfirm } from "../sound";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHoloPanel,
  SaoInput,
  SaoSectionTitle,
  SaoSelect,
  SaoTabs,
} from "../components/SaoPrimitives";
import { SaoSystemAlert } from "../components/SaoSystemAlert";

type ProfileEditorTab = "basic" | "controls" | "smart";
type ControlSubTab = "kbm" | "gamepad";
type GamepadSlot =
  | "choice0"
  | "choice1"
  | "choice2"
  | "choice3"
  | "prevOption"
  | "nextOption"
  | "flip"
  | "replayVoice"
  | "peekSource"
  | "flagReview"
  | "toggleStudy"
  | "panic";

function assignGamepadSlotUnique(
  current: GamepadBindings,
  slot: GamepadSlot,
  value: string,
): GamepadBindings {
  const next: GamepadBindings = {
    ...current,
    choices: [...current.choices] as [string, string, string, string],
  };
  const trimmed = value.trim();
  if (trimmed) {
    for (let i = 0; i < 4; i++) {
      if (next.choices[i] === trimmed) next.choices[i] = "";
    }
    const scalarSlots: (keyof Omit<GamepadBindings, "choices" | "stickNavEnabled">)[] = [
      "prevOption",
      "nextOption",
      "flip",
      "replayVoice",
      "peekSource",
      "flagReview",
      "toggleStudy",
      "panic",
    ];
    for (const s of scalarSlots) {
      if (next[s] === trimmed) next[s] = "";
    }
  }
  if (slot === "choice0") next.choices[0] = trimmed;
  else if (slot === "choice1") next.choices[1] = trimmed;
  else if (slot === "choice2") next.choices[2] = trimmed;
  else if (slot === "choice3") next.choices[3] = trimmed;
  else next[slot] = trimmed;
  return next;
}

interface SaoProfilesPageProps {
  globalLayout: import("../../shared/ipc/overlay").OverlayThemeId;
  profiles: GameProfileRecord[];
  overlay: OverlayRuntimeState;
  onOverlayChanged: (next: OverlayRuntimeState) => void;
  onProfilesChanged: () => void;
}

const DEFAULT_HOTKEYS: ProfileHotkeys = {
  panic: "F9",
  toggleLock: "Ctrl+Shift+L",
  flip: "Space",
  peekSource: "F8",
  flagReview: "F7",
  replayVoice: "F6",
  prevOption: "Left",
  nextOption: "Right",
  undo: "Ctrl+Z",
  choices: ["1", "2", "3", "4"],
};

const SAO_KEYMAP_TEMPLATES: Array<{
  id: string;
  zh: string;
  en: string;
  usesWheel: boolean;
  hotkeys: ProfileHotkeys;
}> = [
  {
    id: "wheel_x2",
    zh: "滚轮切项 + 侧键确认",
    en: "Wheel + MouseX2",
    usesWheel: true,
    hotkeys: {
      choices: ["", "", "", ""],
      prevOption: "MouseWheelUp",
      nextOption: "MouseWheelDown",
      flip: "MouseX2",
      replayVoice: "MouseX1",
      peekSource: "Alt+P",
      flagReview: "Alt+F",
      undo: "Ctrl+Alt+Z",
      toggleLock: "Ctrl+Shift+L",
      panic: "Alt+Backquote",
    },
  },
  {
    id: "side_only",
    zh: "纯鼠标侧键流",
    en: "Side Buttons Only",
    usesWheel: false,
    hotkeys: {
      choices: ["", "", "", ""],
      prevOption: "",
      nextOption: "MouseX2",
      flip: "MouseX1",
      replayVoice: "MouseMiddle",
      peekSource: "Alt+P",
      flagReview: "Alt+F",
      undo: "Ctrl+Alt+Z",
      toggleLock: "Ctrl+Shift+L",
      panic: "Alt+Backquote",
    },
  },
  {
    id: "wheel_mid",
    zh: "滚轮切项 + 中键确认",
    en: "Wheel + Middle Click",
    usesWheel: true,
    hotkeys: {
      choices: ["", "", "", ""],
      prevOption: "MouseWheelUp",
      nextOption: "MouseWheelDown",
      flip: "MouseMiddle",
      replayVoice: "MouseX1",
      peekSource: "Alt+P",
      flagReview: "MouseX2",
      undo: "Ctrl+Alt+Z",
      toggleLock: "Ctrl+Shift+L",
      panic: "Alt+Backquote",
    },
  },
  {
    id: "alt_num",
    zh: "Alt + 1/2/3/4 键盘流",
    en: "Alt + 1/2/3/4",
    usesWheel: false,
    hotkeys: {
      choices: ["Alt+1", "Alt+2", "Alt+3", "Alt+4"],
      prevOption: "Alt+Q",
      nextOption: "Alt+E",
      flip: "Alt+Space",
      replayVoice: "Alt+R",
      peekSource: "Alt+P",
      flagReview: "Alt+F",
      undo: "Ctrl+Alt+Z",
      toggleLock: "Ctrl+Shift+L",
      panic: "Alt+Backquote",
    },
  },
  {
    id: "alt_qwer",
    zh: "Alt + Q/W/E/R 左手流",
    en: "Alt + Q/W/E/R",
    usesWheel: false,
    hotkeys: {
      choices: ["Alt+Q", "Alt+W", "Alt+E", "Alt+R"],
      prevOption: "Alt+A",
      nextOption: "Alt+D",
      flip: "Alt+Space",
      replayVoice: "Alt+V",
      peekSource: "Alt+G",
      flagReview: "Alt+F",
      undo: "Ctrl+Alt+Z",
      toggleLock: "Ctrl+Shift+L",
      panic: "Alt+Backquote",
    },
  },
];

const SAO_IGNORED_FG_EXES = new Set([
  "playscholar.exe",
  "explorer.exe",
  "searchhost.exe",
  "shellexperiencehost.exe",
  "startmenuexperiencehost.exe",
  "applicationframehost.exe",
  "textinputhost.exe",
  "lockapp.exe",
  "taskmgr.exe",
]);

async function waitForExternalGameWindow(
  onTick: (remainSec: number) => void,
): Promise<string | null> {
  const timeoutMs = 20_000;
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    onTick(Math.ceil((timeoutMs - (Date.now() - start)) / 1000));
    try {
      const exe = (await getForegroundExe())?.trim() ?? "";
      const lower = exe.toLowerCase();
      if (exe && !lower.startsWith("playscholar") && !SAO_IGNORED_FG_EXES.has(lower)) {
        await new Promise((r) => window.setTimeout(r, 1200));
        return exe;
      }
    } catch {
      // ignore transient foreground query errors
    }
    await new Promise((r) => window.setTimeout(r, 250));
  }
  return null;
}

export function SaoProfilesPage({
  globalLayout,
  profiles,
  overlay,
  onOverlayChanged,
  onProfilesChanged,
}: SaoProfilesPageProps) {
  const { t, i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");

  const [editorTab, setEditorTab] = useState<ProfileEditorTab>("basic");
  const [controlTab, setControlTab] = useState<ControlSubTab>("kbm");
  const [selectedId, setSelectedId] = useState<string>(overlay.activeProfileId || profiles[0]?.id || "");
  const [draft, setDraft] = useState<GameProfileRecord | null>(
    () => profiles.find((p) => p.id === (overlay.activeProfileId || profiles[0]?.id)) ?? profiles[0] ?? null,
  );
  const [newExeInput, setNewExeInput] = useState("");
  const [windowPickerOpen, setWindowPickerOpen] = useState(false);
  const [runningWindows, setRunningWindows] = useState<RunningWindowProcess[]>([]);
  const [recordingKeySlot, setRecordingKeySlot] = useState<string | null>(null);
  const [recordingGamepadSlot, setRecordingGamepadSlot] = useState<GamepadSlot | null>(null);
  const [lastGamepad, setLastGamepad] = useState<string | null>(null);
  const [feedbackSettings, setFeedbackSettings] = useState<FeedbackSettings>(DEFAULT_FEEDBACK_SETTINGS);
  const [gamepadType, setGamepadType] = useState<GamepadTypeId>(loadGamepadTypeId);
  const [gamepadBindings, setGamepadBindingsState] = useState<GamepadBindings>(
    () => overlay.gamepadBindings ?? DEFAULT_GAMEPAD_BINDINGS,
  );
  const [smartSettings, setSmartSettings] = useState<SmartTriggerSettings>({ profiles: {} });
  const [smartStatus, setSmartStatus] = useState<SmartTriggerStatus | null>(null);
  const [ocrResult, setOcrResult] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const matched = profiles.find((p) => p.id === selectedId) ?? profiles[0] ?? null;
    if (matched) {
      setSelectedId(matched.id);
      setDraft({ ...matched, processNames: [...matched.processNames], hotkeys: { ...matched.hotkeys, choices: [...matched.hotkeys.choices] as [string, string, string, string] } });
    }
  }, [selectedId, profiles]);

  useEffect(() => {
    if (overlay.gamepadBindings) {
      setGamepadBindingsState(overlay.gamepadBindings);
    }
  }, [overlay.gamepadBindings]);

  useEffect(() => {
    void getSmartTriggerSettings().then(setSmartSettings).catch(() => {});
    void getFeedbackSettings().then(setFeedbackSettings).catch(() => {});
    let unsubSmart: (() => void) | undefined;
    let unsubPadDbg: (() => void) | undefined;
    let cancelled = false;
    void subscribeSmartTriggerStatus((s) => {
      if (!cancelled) setSmartStatus(s);
    }).then((fn) => {
      if (cancelled) fn();
      else unsubSmart = fn;
    });
    void listen<string>("playscholar://gamepad-debug", (ev) => {
      if (!cancelled) setLastGamepad(ev.payload);
    }).then((fn) => {
      if (cancelled) fn();
      else unsubPadDbg = fn;
    });
    return () => {
      cancelled = true;
      unsubSmart?.();
      unsubPadDbg?.();
    };
  }, []);

  const commitGamepadBindings = async (next: GamepadBindings, toast?: string) => {
    setGamepadBindingsState(next);
    const updated = await setGamepadBindings(next);
    onOverlayChanged(updated);
    if (toast) flash(toast);
  };

  // Global listener while recording any gamepad slot
  useEffect(() => {
    if (!recordingGamepadSlot) return;
    let cancelled = false;
    let unsub: (() => void) | undefined;
    let chordTimer: number | null = null;
    const isChordSlot =
      recordingGamepadSlot === "toggleStudy" || recordingGamepadSlot === "panic";

    const commitTok = (tok: string) => {
      if (chordTimer !== null) {
        window.clearTimeout(chordTimer);
        chordTimer = null;
      }
      const next = assignGamepadSlotUnique(gamepadBindings, recordingGamepadSlot, tok);
      setRecordingGamepadSlot(null);
      void commitGamepadBindings(next);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") {
        e.preventDefault();
        setRecordingGamepadSlot(null);
      } else if (e.code === "Backspace" || e.code === "Delete") {
        e.preventDefault();
        commitTok("");
      }
    };

    void listen<string>("playscholar://gamepad-raw-token", (ev) => {
      if (cancelled || !ev.payload) return;
      const tok = ev.payload.trim();
      if (!tok) return;
      if (isChordSlot && !tok.includes("+")) {
        if (chordTimer !== null) window.clearTimeout(chordTimer);
        chordTimer = window.setTimeout(() => {
          if (!cancelled) commitTok(tok);
        }, 260);
      } else {
        commitTok(tok);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unsub = fn;
    });

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      cancelled = true;
      if (chordTimer !== null) window.clearTimeout(chordTimer);
      unsub?.();
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [recordingGamepadSlot, gamepadBindings]);

  // Keyboard hotkey recorder
  useEffect(() => {
    if (!recordingKeySlot || !draft) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecordingKeySlot(null);
        return;
      }
      const token = keyboardEventToShortcut(e);
      if (!token) return;
      if (recordingKeySlot === "emulatorPauseKey") {
        setDraft((prev) => (prev ? { ...prev, emulatorPauseKey: token } : prev));
      } else if (recordingKeySlot.startsWith("choice:")) {
        const idx = Number(recordingKeySlot.split(":")[1]);
        setDraft((prev) => {
          if (!prev) return prev;
          const choices = [...prev.hotkeys.choices] as [string, string, string, string];
          choices[idx] = token;
          return { ...prev, hotkeys: { ...prev.hotkeys, choices } };
        });
      } else {
        setDraft((prev) =>
          prev
            ? { ...prev, hotkeys: { ...prev.hotkeys, [recordingKeySlot]: token } }
            : prev,
        );
      }
      setRecordingKeySlot(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recordingKeySlot, draft]);

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2600);
  };

  const handleSave = async (activate = false) => {
    if (!draft) return;
    const saved = await upsertGameProfile(draft);
    onProfilesChanged();
    if (activate) {
      const nextOv = await setOverlayProfile(saved.id, saved.opacity);
      onOverlayChanged(nextOv);
    }
    playSaoConfirm();
    flash(
      activate
        ? isEn
          ? `Saved & activated "${saved.name}"`
          : `已保存并立即启用「${saved.name}」`
        : isEn
          ? "Profile saved."
          : "预设修改已保存。",
    );
  };

  const handleCreateCustomProfile = async () => {
    const id = `custom_${Date.now().toString(36)}`;
    const newProfile: GameProfileRecord = {
      id,
      name: isEn ? `Custom Profile ${profiles.length + 1}` : `自定义预设 ${profiles.length + 1}`,
      archetype: "desktop_card",
      isBuiltin: false,
      processNames: [],
      x: 40,
      y: 40,
      width: 420,
      height: 460,
      opacity: 0.72,
      clickThroughDefault: true,
      hoverWakeupMs: null,
      cardFilter: "all",
      hotkeys: { ...DEFAULT_HOTKEYS, choices: [...DEFAULT_HOTKEYS.choices] },
      safetyTier: "online_strict",
      emulatorPauseKey: "F5",
      autoPauseOnStudy: false,
      dpadRealtimeEnabled: false,
      autoPauseIntervalSec: 0,
      autoPauseCardQuota: 1,
    };
    const saved = await upsertGameProfile(newProfile);
    onProfilesChanged();
    setSelectedId(saved.id);
    flash(isEn ? "Created custom profile." : "已新建自定义预设。");
  };

  const activeSmartCfg: SmartTriggerProfileConfig =
    (draft && smartSettings.profiles[draft.id]) || createDefaultSmartTriggerProfileConfig();

  const updateSmartCfg = async (patch: Partial<SmartTriggerProfileConfig>) => {
    if (!draft) return;
    const nextCfg: SmartTriggerProfileConfig = { ...activeSmartCfg, ...patch };
    const nextAll: SmartTriggerSettings = {
      profiles: { ...smartSettings.profiles, [draft.id]: nextCfg },
    };
    setSmartSettings(nextAll);
    await saveSmartTriggerSettings(nextAll);
  };

  return (
    <div className="sao-animate-enter mx-auto max-w-[1200px] space-y-5">
      {/* Top Global Status & Quick Toggles */}
      <SaoHoloPanel accent="gold" className="space-y-4 p-5">
        <SaoSectionTitle
          title={isEn ? "Game Profiles & Input Mapping" : "游戏配置与键鼠手柄映射"}
          subtitle={
            isEn
              ? "Configure per-game overlay form factor, safety tier, hotkeys, gamepad, and smart scene trigger"
              : "独立配置每款游戏的悬浮形态、安全隔离等级、进程自动切换、键鼠手柄热键与智能场景感知"
          }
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
                : "进程自动切换：开启"
              : isEn
                ? "Auto-Switch: OFF"
                : "进程自动切换：关闭"}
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
                ? "Gamepad: ON"
                : "手柄支持：开启"
              : isEn
                ? "Gamepad: OFF"
                : "手柄支持：关闭"}
          </SaoActionBtn>

          <SaoActionBtn
            size="sm"
            variant={overlay.wheelModeEnabled ? "primary" : "default"}
            onClick={async () => {
              const next = await setWheelModeEnabled(!overlay.wheelModeEnabled);
              onOverlayChanged(next);
            }}
          >
            {overlay.wheelModeEnabled
              ? isEn
                ? "Wheel Mode: ON"
                : "滚轮模式：开启"
              : isEn
                ? "Wheel Mode: OFF"
                : "滚轮模式：关闭"}
          </SaoActionBtn>

          {overlay.lastDetectedExe && (
            <SaoBadge tone="cyan">
              {isEn ? `Foreground: ${overlay.lastDetectedExe}` : `当前前台：${overlay.lastDetectedExe}`}
            </SaoBadge>
          )}
        </div>
      </SaoHoloPanel>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Profile List */}
        <SaoHoloPanel className="space-y-3 p-4 lg:col-span-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold" style={{ color: "var(--sao-text)" }}>
              {isEn ? "Game Profiles" : "游戏预设列表"}
            </span>
            <SaoActionBtn size="sm" variant="primary" onClick={() => void handleCreateCustomProfile()}>
              <SaoPlusCrossIcon className="h-3 w-3" />
              <span>{isEn ? "New" : "新建"}</span>
            </SaoActionBtn>
          </div>

          <div className="space-y-2">
            {profiles.map((p) => {
              const isActive = overlay.activeProfileId === p.id;
              const isSelected = draft?.id === p.id;
              return (
                <div
                  key={p.id}
                  className="sao-glass-tile flex items-center justify-between gap-2 p-3"
                  style={{
                    borderColor: isSelected ? "var(--sao-cyan)" : "var(--sao-border)",
                    boxShadow: isSelected ? "var(--sao-glow-cyan)" : undefined,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      playSaoClick();
                      setSelectedId(p.id);
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold">{profileLabel(p.id, p, i18n.language)}</span>
                      {isActive && <SaoBadge tone="green">{isEn ? "Active" : "当前激活"}</SaoBadge>}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px]" style={{ color: "var(--sao-text-sub)" }}>
                      {p.safetyTier === "offline_emulator"
                        ? isEn
                          ? "Offline / Emulator"
                          : "单机/模拟器"
                        : isEn
                          ? "Online Strict"
                          : "网游安全隔离"}{" "}
                      · {Math.round(p.opacity * 100)}%
                    </div>
                  </button>

                  {!p.isBuiltin && (
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteGameProfile(p.id);
                        onProfilesChanged();
                      }}
                      className="p-1"
                      style={{ color: "var(--sao-red)" }}
                      aria-label="Delete profile"
                    >
                      <SaoTrashSlashIcon className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </SaoHoloPanel>

        {/* Right Full 3-Tab Profile Inspector */}
        {draft && (
          <SaoHoloPanel className="space-y-5 p-5 lg:col-span-8">
            {/* Header + Action Buttons */}
            <div className="space-y-3 border-b pb-4" style={{ borderColor: "var(--sao-border)" }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold">{profileLabel(draft.id, draft, i18n.language)}</h2>
                    {overlay.activeProfileId === draft.id && (
                      <SaoBadge tone="green">{isEn ? "Active" : "当前激活"}</SaoBadge>
                    )}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                    X {draft.x} · Y {draft.y} · W {draft.width} × H {draft.height}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {draft.isBuiltin && (
                    <SaoActionBtn
                      size="sm"
                      onClick={async () => {
                        const restored = await resetBuiltinProfile(draft.id);
                        setDraft(restored);
                        onProfilesChanged();
                        flash(isEn ? "Restored defaults." : "已恢复默认预设。");
                      }}
                    >
                      {isEn ? "Reset Default" : "恢复默认"}
                    </SaoActionBtn>
                  )}
                  <SaoActionBtn size="sm" variant="gold" onClick={() => void handleSave(true)}>
                    {isEn ? "Save & Activate" : "保存并立即启用此预设"}
                  </SaoActionBtn>
                  <SaoActionBtn size="sm" variant="primary" onClick={() => void handleSave(false)}>
                    {isEn ? "Save Changes" : "保存修改"}
                  </SaoActionBtn>
                </div>
              </div>

              <SaoTabs
                activeId={editorTab}
                onSelect={setEditorTab}
                items={[
                  { id: "basic", label: isEn ? "Overlay & Processes" : "基础悬浮与进程" },
                  { id: "controls", label: isEn ? "Keys, Mouse & Gamepad" : "键鼠与手柄映射" },
                  { id: "smart", label: isEn ? "Smart Scene Trigger" : "智能场景感知" },
                ]}
              />
            </div>

            {/* TAB 1: Basic Overlay, Processes & Emulator Controls */}
            {editorTab === "basic" && (
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      {isEn ? "Profile Name" : "预设名称"}
                    </label>
                    <SaoInput
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      className="w-full"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      {isEn ? "Safety Tier (Anti-Cheat Isolation)" : "安全策略分级（网游与模拟器彻底隔离）"}
                    </label>
                    <SaoSelect
                      value={draft.safetyTier}
                      onChange={(e) => setDraft({ ...draft, safetyTier: e.target.value as SafetyTier })}
                      className="w-full"
                    >
                      <option value="online_strict">
                        {isEn ? "Online Strict (Anti-Cheat Safe)" : "网游严格隔离 (online_strict)"}
                      </option>
                      <option value="offline_emulator">
                        {isEn ? "Offline / Emulator Mode" : "单机 / 模拟器模式 (offline_emulator)"}
                      </option>
                    </SaoSelect>
                  </div>

                  <ProfileLayoutField sao profile={draft} globalLayout={globalLayout} onChange={setDraft} />

                  <div>
                    <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      {isEn ? "Default Card Filter" : "默认题型筛选"}
                    </label>
                    <SaoSelect
                      value={draft.cardFilter}
                      onChange={(e) => setDraft({ ...draft, cardFilter: e.target.value as CardFilter })}
                      className="w-full"
                    >
                      <option value="all">{isEn ? "All Types (Mixed)" : "双轨混合"}</option>
                      <option value="mcq">{isEn ? "MCQ Only" : "仅选择题"}</option>
                      <option value="cloze">{isEn ? "Cloze / Flashcard Only" : "仅填空/闪卡"}</option>
                    </SaoSelect>
                  </div>
                </div>

                {/* Opacity & Hover Wakeup Sliders */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <div className="mb-1 flex justify-between text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      <span>{isEn ? "Default Opacity" : "默认透明度"}</span>
                      <span className="font-mono">{Math.round(draft.opacity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={1}
                      step={0.02}
                      value={draft.opacity}
                      onChange={(e) => setDraft({ ...draft, opacity: Number(e.target.value) })}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      <span>{isEn ? "Hover Wakeup Delay (0 = OFF)" : "悬停唤醒延迟（0 表示关闭）"}</span>
                      <span className="font-mono">
                        {draft.hoverWakeupMs && draft.hoverWakeupMs > 0 ? `${draft.hoverWakeupMs}ms` : "OFF"}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1500}
                      step={50}
                      value={draft.hoverWakeupMs ?? 0}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setDraft({ ...draft, hoverWakeupMs: v > 0 ? v : null });
                      }}
                      className="w-full"
                    />
                  </div>
                </div>

                {/* Click-through + Save Current Overlay Geometry */}
                <div className="sao-glass-tile flex flex-wrap items-center justify-between gap-3 p-3">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={draft.clickThroughDefault}
                      onChange={(e) => setDraft({ ...draft, clickThroughDefault: e.target.checked })}
                    />
                    <span>{isEn ? "Lock click-through on switch (prevent misclicks)" : "切入时默认锁定穿透（防误触）"}</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px]" style={{ color: "var(--sao-text-sub)" }}>
                      ({draft.x}, {draft.y}) · {draft.width}×{draft.height}
                    </span>
                    <SaoActionBtn
                      size="sm"
                      onClick={async () => {
                        const updated = await saveOverlayGeometry(draft.id);
                        setDraft(updated);
                        onProfilesChanged();
                        flash(isEn ? "Saved current overlay geometry." : "已记录当前悬浮窗位置与尺寸。");
                      }}
                    >
                      {isEn ? "Capture Overlay Position" : "记录当前悬浮窗位置"}
                    </SaoActionBtn>
                  </div>
                </div>

                {/* Bound Game Processes */}
                <div className="space-y-2 border-t pt-3" style={{ borderColor: "var(--sao-border)" }}>
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium" style={{ color: "var(--sao-text-sub)" }}>
                      {isEn ? "Bound Game Processes (.exe)" : "绑定游戏进程名 (.exe)"}
                    </span>
                    {overlay.lastDetectedExe && !draft.processNames.includes(overlay.lastDetectedExe) && (
                      <button
                        type="button"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            processNames: [...draft.processNames, overlay.lastDetectedExe!],
                          })
                        }
                        className="font-mono text-[11px] underline"
                        style={{ color: "var(--sao-cyan)" }}
                      >
                        + {overlay.lastDetectedExe}
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {draft.processNames.map((exe) => (
                      <span
                        key={exe}
                        className="inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-[11px]"
                        style={{ borderColor: "var(--sao-border-strong)", backgroundColor: "var(--sao-glass-elevated)" }}
                      >
                        <span>{exe}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              processNames: draft.processNames.filter((x) => x !== exe),
                            })
                          }
                          style={{ color: "var(--sao-red)" }}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <SaoInput
                      value={newExeInput}
                      onChange={(e) => setNewExeInput(e.target.value)}
                      placeholder="e.g. dwrg.exe / Ryujinx.exe"
                      className="min-w-[180px] flex-1 font-mono"
                    />
                    <SaoActionBtn
                      size="sm"
                      onClick={() => {
                        const v = newExeInput.trim();
                        if (!v || draft.processNames.includes(v)) return;
                        setDraft({ ...draft, processNames: [...draft.processNames, v] });
                        setNewExeInput("");
                      }}
                    >
                      {isEn ? "Add" : "添加"}
                    </SaoActionBtn>
                    <SaoActionBtn
                      size="sm"
                      variant="primary"
                      onClick={async () => {
                        const list = await listRunningWindowProcesses().catch(() => []);
                        setRunningWindows(list);
                        setWindowPickerOpen(true);
                      }}
                    >
                      {isEn ? "Pick Running Window..." : "选择运行中的窗口..."}
                    </SaoActionBtn>
                  </div>
                </div>

                {/* Offline / Emulator Gamepad & Auto-Pause Controls */}
                <div className="space-y-3 border-t pt-3" style={{ borderColor: "var(--sao-border)" }}>
                  <label className="sao-glass-tile flex cursor-pointer items-center justify-between gap-3 p-3">
                    <div>
                      <div className="font-medium">{isEn ? "Realtime D-Pad Answering (No Pause)" : "实时十字键 (D-Pad) 边玩边答（不暂停）"}</div>
                      <div className="mt-0.5 text-[10px]" style={{ color: "var(--sao-text-sub)" }}>
                        {isEn ? "Up/Down cycle · Right flip/confirm · Left replay voice" : "↑↓ 切项 · → 翻面/确认/下一题 · ← 重播语音"}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={draft.dpadRealtimeEnabled}
                      onChange={(e) => setDraft({ ...draft, dpadRealtimeEnabled: e.target.checked })}
                    />
                  </label>

                  <label className="sao-glass-tile flex cursor-pointer items-center justify-between gap-3 p-3">
                    <div>
                      <div className="font-medium">
                        {isEn ? "Auto-pause / resume emulator on study chord" : "手柄组合键进入/退出学习模式时暂停/恢复模拟器"}
                      </div>
                      <div className="mt-0.5 text-[10px]" style={{ color: "var(--sao-text-sub)" }}>
                        {isEn ? "Only active in offline_emulator safety tier" : "仅在单机/模拟器模式生效"}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={draft.autoPauseOnStudy}
                      onChange={(e) => setDraft({ ...draft, autoPauseOnStudy: e.target.checked })}
                    />
                  </label>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                        {isEn ? "Game / Emulator Pause Key" : "游戏 / 模拟器暂停热键"}
                      </label>
                      <div className="flex gap-1.5">
                        <SaoInput
                          value={draft.emulatorPauseKey}
                          onChange={(e) => setDraft({ ...draft, emulatorPauseKey: e.target.value })}
                          placeholder="F5 / Esc / P"
                          className="min-w-0 flex-1 font-mono"
                        />
                        <SaoActionBtn
                          size="sm"
                          variant={recordingKeySlot === "emulatorPauseKey" ? "gold" : "default"}
                          onClick={() =>
                            setRecordingKeySlot(recordingKeySlot === "emulatorPauseKey" ? null : "emulatorPauseKey")
                          }
                        >
                          {recordingKeySlot === "emulatorPauseKey" ? (isEn ? "Press..." : "请按键") : isEn ? "Rec" : "录制"}
                        </SaoActionBtn>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {["Esc", "F5", "P", "Space", "Tab"].map((k) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => setDraft({ ...draft, emulatorPauseKey: k })}
                            className="border px-1.5 py-0.5 font-mono text-[10px] transition"
                            style={{
                              borderColor:
                                draft.emulatorPauseKey.toLowerCase() === k.toLowerCase()
                                  ? "var(--sao-cyan)"
                                  : "var(--sao-border)",
                              backgroundColor:
                                draft.emulatorPauseKey.toLowerCase() === k.toLowerCase()
                                  ? "var(--sao-cyan-soft)"
                                  : "transparent",
                              color: "var(--sao-text-sub)",
                            }}
                          >
                            {k}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                        {isEn ? "Auto-Pause Interval (sec, 0=OFF)" : "定时自动暂停间隔（秒，0=关闭）"}
                      </label>
                      <SaoInput
                        type="number"
                        min={0}
                        max={3600}
                        value={draft.autoPauseIntervalSec}
                        onChange={(e) =>
                          setDraft({ ...draft, autoPauseIntervalSec: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="w-full font-mono"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                        {isEn ? "Cards per Pause" : "每次暂停刷题配额"}
                      </label>
                      <SaoInput
                        type="number"
                        min={1}
                        max={20}
                        value={draft.autoPauseCardQuota}
                        onChange={(e) =>
                          setDraft({ ...draft, autoPauseCardQuota: Math.max(1, Number(e.target.value) || 1) })
                        }
                        className="w-full font-mono"
                      />
                    </div>
                  </div>

                  {/* Live Auto-Pause Diagnostics Strip */}
                  {draft.safetyTier === "offline_emulator" && (
                    <div className="sao-glass-tile flex flex-wrap items-center justify-between gap-2 p-2.5 text-[11px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span style={{ color: "var(--sao-text-sub)" }}>
                          {isEn ? "Auto-Pause Status:" : "定时暂停状态:"}
                        </span>
                        {overlay.activeProfileId !== draft.id ? (
                          <SaoBadge tone="muted">{isEn ? "Profile not active" : "当前预设未激活"}</SaoBadge>
                        ) : overlay.autoPauseIntervalSec <= 0 ? (
                          <SaoBadge tone="muted">{isEn ? "Interval = 0 (OFF)" : "间隔为 0（未开启）"}</SaoBadge>
                        ) : overlay.autoPauseCountdownSec !== null ? (
                          <SaoBadge tone="cyan">
                            ⏱ {Math.floor(overlay.autoPauseCountdownSec / 60)}:
                            {String(overlay.autoPauseCountdownSec % 60).padStart(2, "0")}
                          </SaoBadge>
                        ) : overlay.gamepadStudyMode ? (
                          <SaoBadge tone="gold">
                            {isEn
                              ? `Paused · ${overlay.autoPauseRemainingCards} cards left`
                              : `已暂停游戏 · 剩 ${overlay.autoPauseRemainingCards} 题`}
                          </SaoBadge>
                        ) : (
                          <SaoBadge tone="green">
                            {isEn ? "Armed · Waiting for game focus" : "已就绪 · 切入游戏后自动开始倒计时"}
                          </SaoBadge>
                        )}
                      </div>
                      {overlay.lastDetectedExe && (
                        <span className="font-mono text-[10px]" style={{ color: "var(--sao-text-muted)" }}>
                          {isEn ? `Last window: ${overlay.lastDetectedExe}` : `最近前台: ${overlay.lastDetectedExe}`}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 2: Keyboard, Mouse & Gamepad Mapping (Separated Sub-Tabs) */}
            {editorTab === "controls" && (
              <div className="space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: "var(--sao-border)" }}>
                  <div className="flex items-center gap-2">
                    <SaoActionBtn
                      size="sm"
                      variant={controlTab === "kbm" ? "primary" : "default"}
                      onClick={() => setControlTab("kbm")}
                    >
                      {isEn ? "Keyboard & Mouse" : "键鼠热键"}
                    </SaoActionBtn>
                    <SaoActionBtn
                      size="sm"
                      variant={controlTab === "gamepad" ? "primary" : "default"}
                      onClick={() => setControlTab("gamepad")}
                    >
                      {isEn ? "Gamepad Presets & Mapping" : "手柄预设与映射"}
                    </SaoActionBtn>
                  </div>
                  {controlTab === "gamepad" && lastGamepad && (
                    <SaoBadge tone="green">
                      {isEn ? "Signal: " : "实时按键: "}
                      {formatGamepadToken(gamepadType, lastGamepad)}
                    </SaoBadge>
                  )}
                </div>

                {controlTab === "kbm" ? (
                  <div className="space-y-4">
                    {/* 1-Click Keyboard & Mouse Keymap Presets */}
                    <div className="sao-glass-tile space-y-2 p-3">
                      <div className="text-[11px] font-semibold" style={{ color: "var(--sao-cyan)" }}>
                        {isEn ? "1-Click Keybind Presets" : "键鼠键位一键预设方案"}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {SAO_KEYMAP_TEMPLATES.map((tpl) => {
                          const label = t(`profilesPage.keymapTemplates.${tpl.id}`, {
                            defaultValue: isEn ? tpl.en : tpl.zh,
                          });
                          return (
                            <SaoActionBtn
                              key={tpl.id}
                              size="sm"
                              onClick={async () => {
                                setDraft((d) =>
                                  d
                                    ? {
                                        ...d,
                                        hotkeys: structuredClone(tpl.hotkeys),
                                      }
                                    : d,
                                );
                                if (tpl.usesWheel && !overlay.wheelModeEnabled) {
                                  const nextOv = await setWheelModeEnabled(true).catch(() => null);
                                  if (nextOv) onOverlayChanged(nextOv);
                                }
                                setNotice(
                                  isEn
                                    ? `Applied preset "${label}" (remember to Save)`
                                    : `已套用键位预设「${label}」（请点击右上角保存修改）`,
                                );
                                window.setTimeout(() => setNotice(null), 3200);
                              }}
                            >
                              {label}
                            </SaoActionBtn>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {(
                        [
                          ["panic", isEn ? "Boss Key / Panic Hide" : "一键隐藏（老板键）"],
                          ["toggleLock", isEn ? "Toggle Lock / Click-Through" : "锁定/解锁穿透"],
                          ["flip", isEn ? "Flip / Confirm / Next" : "翻面 / 确认 / 下一题"],
                          ["peekSource", isEn ? "Peek Source Slide" : "偷看原课件页"],
                          ["flagReview", isEn ? "Flag for Post-Match" : "标红战后复盘"],
                          ["replayVoice", isEn ? "Replay TTS Voice" : "重播语音"],
                          ["prevOption", isEn ? "Prev Option" : "上一选项"],
                          ["nextOption", isEn ? "Next Option" : "下一选项"],
                          ["undo", isEn ? "Undo Last Grade (5s)" : "撤销上次评级（5秒内）"],
                        ] as const
                      ).map(([slot, label]) => (
                        <div key={slot} className="sao-glass-tile flex items-center justify-between gap-2 p-2.5">
                          <span>{label}</span>
                          <div className="flex items-center gap-1">
                            <SaoActionBtn
                              size="sm"
                              variant={recordingKeySlot === slot ? "gold" : "default"}
                              onClick={() => setRecordingKeySlot(recordingKeySlot === slot ? null : slot)}
                              className="min-w-[96px] font-mono"
                            >
                              {recordingKeySlot === slot
                                ? isEn
                                  ? "Press..."
                                  : "按键..."
                                : draft.hotkeys[slot] || "—"}
                            </SaoActionBtn>
                            {draft.hotkeys[slot] && (
                              <button
                                type="button"
                                onClick={() =>
                                  setDraft({
                                    ...draft,
                                    hotkeys: { ...draft.hotkeys, [slot]: "" },
                                  })
                                }
                                className="px-1.5 py-1 text-xs hover:text-[var(--sao-red)]"
                                style={{ color: "var(--sao-text-muted)" }}
                                title={isEn ? "Unbind" : "清空"}
                              >
                                ×
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Choices 1-4 */}
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      {[0, 1, 2, 3].map((idx) => {
                        const key = `choice:${idx}`;
                        return (
                          <div key={key} className="sao-glass-tile flex items-center justify-between gap-2 p-2.5">
                            <span className="font-mono">
                              {isEn ? `Choice ${idx + 1}` : `选项/评级 ${idx + 1}`}
                            </span>
                            <SaoActionBtn
                              size="sm"
                              variant={recordingKeySlot === key ? "gold" : "default"}
                              onClick={() => setRecordingKeySlot(recordingKeySlot === key ? null : key)}
                              className="font-mono"
                            >
                              {recordingKeySlot === key ? "..." : draft.hotkeys.choices[idx] || "—"}
                            </SaoActionBtn>
                          </div>
                        );
                      })}
                    </div>

                    {/* Mouse Side Mode */}
                    <div className="grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-2" style={{ borderColor: "var(--sao-border)" }}>
                      <div>
                        <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                          {isEn ? "Mouse Side Buttons" : "鼠标侧键模式"}
                        </label>
                        <SaoSelect
                          value={overlay.mouseSideMode}
                          onChange={async (e) => {
                            const next = await setMouseSideMode(e.target.value as MouseSideMode);
                            onOverlayChanged(next);
                          }}
                          className="w-full"
                        >
                          <option value="cycle_confirm_swapped">{isEn ? "Swapped Cycle + Confirm" : "前后侧键切项/确认（默认）"}</option>
                          <option value="cycle_confirm">{isEn ? "Standard Cycle + Confirm" : "标准切项/确认"}</option>
                          <option value="panic_flag">{isEn ? "Panic + Flag" : "隐藏 + 标红"}</option>
                          <option value="off">{isEn ? "Disabled" : "关闭"}</option>
                        </SaoSelect>
                      </div>
                    </div>
                  </div>
                ) : (() => {
                  const activePad = getGamepadTypePreset(gamepadType);
                  const padLabels = activePad.labels;
                  const gamepadRows: { slot: GamepadSlot; label: string; value: string; hint?: string; accent?: boolean }[] = [
                    { slot: "choice0", label: isEn ? "Option / Grade 1 (Again)" : "选项 / 评级 1（重来）", value: gamepadBindings.choices[0] },
                    { slot: "choice1", label: isEn ? "Option / Grade 2 (Hard)" : "选项 / 评级 2（困难）", value: gamepadBindings.choices[1] },
                    { slot: "choice2", label: isEn ? "Option / Grade 3 (Good)" : "选项 / 评级 3（良好）", value: gamepadBindings.choices[2] },
                    { slot: "choice3", label: isEn ? "Option / Grade 4 (Easy)" : "选项 / 评级 4（简单）", value: gamepadBindings.choices[3] },
                    {
                      slot: "prevOption",
                      label: isEn ? "Previous Option" : "上一选项",
                      value: gamepadBindings.prevOption,
                      hint: gamepadBindings.stickNavEnabled ? (isEn ? "+ Left Stick Up" : "+ 左摇杆上") : undefined,
                    },
                    {
                      slot: "nextOption",
                      label: isEn ? "Next Option" : "下一选项",
                      value: gamepadBindings.nextOption,
                      hint: gamepadBindings.stickNavEnabled ? (isEn ? "+ Left Stick Down" : "+ 左摇杆下") : undefined,
                    },
                    { slot: "flip", label: isEn ? "Flip / Confirm / Next" : "翻面 / 确认 / 下一题", value: gamepadBindings.flip },
                    { slot: "replayVoice", label: isEn ? "Replay Voice" : "重播语音", value: gamepadBindings.replayVoice },
                    { slot: "peekSource", label: isEn ? "Peek Source Slide" : "偷看原课件页", value: gamepadBindings.peekSource },
                    { slot: "flagReview", label: isEn ? "Flag for Review" : "标红战后复盘", value: gamepadBindings.flagReview },
                    { slot: "toggleStudy", label: isEn ? "Toggle Study Mode (Chord)" : "进入/退出学习模式（组合键）", value: gamepadBindings.toggleStudy, accent: true },
                    { slot: "panic", label: isEn ? "Boss Key / Panic Hide" : "一键秒隐（老板键）", value: gamepadBindings.panic },
                  ];

                  return (
                    <div className="space-y-4">
                      {/* Hardware Layout Picker (Xbox / Switch / PlayStation) */}
                      <div className="space-y-2">
                        <div className="text-[11px] font-semibold" style={{ color: "var(--sao-cyan)" }}>
                          {isEn ? "Controller Hardware Layout" : "手柄硬件按键布局"}
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          {GAMEPAD_TYPE_PRESETS.map((preset) => {
                            const active = gamepadType === preset.id;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() => {
                                  playSaoClick();
                                  setGamepadType(preset.id);
                                  void saveGamepadTypeId(preset.id);
                                  flash(isEn ? `Switched layout to ${preset.nameEn}` : `已切换手柄图标为 ${preset.nameZh}`);
                                }}
                                className="sao-glass-tile flex flex-col items-start p-3 text-left transition"
                                style={{
                                  borderColor: active ? "var(--sao-cyan)" : "var(--sao-border)",
                                  backgroundColor: active ? "var(--sao-cyan-soft)" : undefined,
                                }}
                              >
                                <span className="text-xs font-semibold" style={{ color: "var(--sao-text)" }}>
                                  {isEn ? preset.nameEn : preset.nameZh}
                                </span>
                                <span className="mt-0.5 font-mono text-[10px]" style={{ color: "var(--sao-text-muted)" }}>
                                  {preset.badge}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        <div className="text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                          {isEn ? activePad.hintEn : activePad.hintZh}
                        </div>
                      </div>

                      {/* One-Click Gamepad Binding Templates */}
                      <div className="space-y-2 border-t pt-3" style={{ borderColor: "var(--sao-border)" }}>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                            {isEn ? "One-Click Presets:" : "一键套用手柄方案:"}
                          </span>
                          {GAMEPAD_BINDING_TEMPLATES.map((tpl) => {
                            const tplLabel = t(`profilesPage.gamepadTemplates.${tpl.id}`, {
                              defaultValue: tpl.id,
                            });
                            return (
                              <SaoActionBtn
                                key={tpl.id}
                                size="sm"
                                onClick={() => {
                                  void commitGamepadBindings(
                                    structuredClone(tpl.bindings),
                                    isEn ? `Applied preset "${tplLabel}"` : `已套用手柄方案「${tplLabel}」`,
                                  );
                                }}
                              >
                                {tplLabel}
                              </SaoActionBtn>
                            );
                          })}
                          <SaoActionBtn
                            size="sm"
                            onClick={() => {
                              void commitGamepadBindings(
                                { ...gamepadBindings, choices: ["", "", "", ""] },
                                isEn ? "Cleared direct choice buttons." : "已清空 A/B/X/Y 直选映射。",
                              );
                            }}
                          >
                            {isEn ? "Clear 1-4 Direct" : "清空 1-4 直选"}
                          </SaoActionBtn>
                          <SaoActionBtn
                            size="sm"
                            onClick={() => {
                              void commitGamepadBindings(
                                DEFAULT_GAMEPAD_BINDINGS,
                                isEn ? "Gamepad bindings reset." : "手柄映射已恢复默认。",
                              );
                            }}
                          >
                            {isEn ? "Reset Default" : "恢复默认"}
                          </SaoActionBtn>
                        </div>
                      </div>

                      {/* Stick Navigation & Haptic Rumble */}
                      <div className="grid grid-cols-1 gap-2.5 border-t pt-3 sm:grid-cols-2" style={{ borderColor: "var(--sao-border)" }}>
                        <label className="sao-glass-tile flex cursor-pointer items-center justify-between gap-2 p-2.5">
                          <span>{isEn ? "Left Analog Stick navigates options" : "左摇杆上下切换选项"}</span>
                          <input
                            type="checkbox"
                            checked={gamepadBindings.stickNavEnabled}
                            onChange={(e) => {
                              void commitGamepadBindings({
                                ...gamepadBindings,
                                stickNavEnabled: e.target.checked,
                              });
                            }}
                          />
                        </label>
                        <div className="sao-glass-tile flex items-center justify-between gap-2 p-2.5">
                          <label className="flex cursor-pointer items-center gap-2">
                            <input
                              type="checkbox"
                              checked={feedbackSettings.gamepadRumbleEnabled}
                              onChange={async (e) => {
                                const next = await saveFeedbackSettings({
                                  ...feedbackSettings,
                                  gamepadRumbleEnabled: e.target.checked,
                                });
                                setFeedbackSettings(next);
                              }}
                            />
                            <span>{isEn ? "Gamepad Haptic Rumble" : "手柄答题微震动反馈"}</span>
                          </label>
                          <SaoActionBtn size="sm" onClick={() => void triggerGamepadRumble("combo", true)}>
                            {isEn ? "Test" : "测试震动"}
                          </SaoActionBtn>
                        </div>
                      </div>

                      {/* Editable Pause / Study Mode Bindings (12 slots) */}
                      <div className="space-y-2 border-t pt-3" style={{ borderColor: "var(--sao-border)" }}>
                        <div className="text-[11px] font-semibold" style={{ color: "var(--sao-cyan)" }}>
                          {isEn
                            ? `Pause / Study Mode Bindings (${activePad.nameEn}) — click slot & press gamepad button`
                            : `暂停 / 学习模式按键映射（${activePad.nameZh}）— 点击按钮后按下手柄键即可录制`}
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {gamepadRows.map((row) => {
                            const isRec = recordingGamepadSlot === row.slot;
                            const disp = formatGamepadToken(gamepadType, row.value);
                            return (
                              <div key={row.slot} className="sao-glass-tile flex items-center justify-between gap-2 p-2.5">
                                <div className="min-w-0">
                                  <div className="truncate">{row.label}</div>
                                  {row.hint && (
                                    <div className="text-[10px]" style={{ color: "var(--sao-text-muted)" }}>
                                      {row.hint}
                                    </div>
                                  )}
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  <SaoActionBtn
                                    size="sm"
                                    variant={isRec ? "gold" : row.accent && row.value ? "primary" : "default"}
                                    onClick={() => setRecordingGamepadSlot(isRec ? null : row.slot)}
                                    className="min-w-[84px] font-mono"
                                  >
                                    {isRec ? (isEn ? "Press pad..." : "请按手柄...") : disp || "—"}
                                  </SaoActionBtn>
                                  {row.value && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const next = assignGamepadSlotUnique(gamepadBindings, row.slot, "");
                                        void commitGamepadBindings(next);
                                      }}
                                      className="px-1.5 py-1 text-xs hover:text-[var(--sao-red)]"
                                      style={{ color: "var(--sao-text-muted)" }}
                                      title={isEn ? "Unbind" : "清空"}
                                    >
                                      ×
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Real-Time D-Pad Bindings Reference */}
                      <div className="space-y-2 border-t pt-3" style={{ borderColor: "var(--sao-border)" }}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold" style={{ color: "var(--sao-green)" }}>
                            {isEn ? "Real-Time D-Pad Controls (No Pause)" : "实时十字键边玩边答（不暂停游戏）"}
                          </span>
                          {draft.safetyTier === "offline_emulator" ? (
                            <SaoActionBtn
                              size="sm"
                              variant={draft.dpadRealtimeEnabled ? "primary" : "default"}
                              onClick={() => setDraft({ ...draft, dpadRealtimeEnabled: !draft.dpadRealtimeEnabled })}
                            >
                              {draft.dpadRealtimeEnabled ? (isEn ? "Enabled" : "已开启") : isEn ? "Off (Click to Enable)" : "已关闭（点击开启）"}
                            </SaoActionBtn>
                          ) : (
                            <SaoBadge tone="muted">{isEn ? "Requires Offline/Emulator Tier" : "需切换单机/模拟器模式"}</SaoBadge>
                          )}
                        </div>
                        <div
                          className={`grid grid-cols-2 gap-2 ${
                            draft.safetyTier === "offline_emulator" && draft.dpadRealtimeEnabled ? "" : "opacity-55"
                          }`}
                        >
                          {[
                            { label: isEn ? "Prev Option" : "上一选项", key: padLabels.dpadUp },
                            { label: isEn ? "Next Option" : "下一选项", key: padLabels.dpadDown },
                            { label: isEn ? "Flip / Confirm / Next" : "翻面 / 确认 / 下一题", key: padLabels.dpadRight },
                            { label: isEn ? "Replay Voice" : "重播语音", key: padLabels.dpadLeft },
                          ].map((item) => (
                            <div key={item.label} className="sao-glass-tile flex items-center justify-between px-3 py-1.5">
                              <span style={{ color: "var(--sao-text-sub)" }}>{item.label}</span>
                              <SaoBadge tone="cyan">{item.key}</SaoBadge>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* TAB 3: Smart Scene Trigger */}
            {editorTab === "smart" && (
              <div className="space-y-4 text-xs">
                <label className="sao-glass-tile flex cursor-pointer items-center justify-between gap-3 p-3">
                  <div>
                    <div className="font-semibold">{isEn ? "Enable Smart Scene Trigger" : "启用智能场景感知（仅自动弹出/隐藏悬浮窗）"}</div>
                    <div className="mt-0.5 text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      {isEn ? "Detects loading screens, lobby keywords, or high-APM combat automatically." : "自动识别加载画面、结算关键词、高操作 APM 静默避让与挂机空闲。"}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={activeSmartCfg.enabled}
                    onChange={(e) => void updateSmartCfg({ enabled: e.target.checked })}
                  />
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="sao-glass-tile flex cursor-pointer items-center justify-between p-3">
                    <span>{isEn ? "Windows OCR Keyword Trigger" : "OCR 画面关键词触发"}</span>
                    <input
                      type="checkbox"
                      checked={activeSmartCfg.ocrEnabled}
                      onChange={(e) => void updateSmartCfg({ ocrEnabled: e.target.checked })}
                    />
                  </label>
                  <label className="sao-glass-tile flex cursor-pointer items-center justify-between p-3">
                    <span>{isEn ? "High-APM Combat Hush" : "高 APM 团战自动静默"}</span>
                    <input
                      type="checkbox"
                      checked={activeSmartCfg.apmGuardEnabled}
                      onChange={(e) => void updateSmartCfg({ apmGuardEnabled: e.target.checked })}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      {isEn ? "OCR Trigger Keywords (comma separated)" : "OCR 触发关键词（逗号分隔，如 匹配中, 结算, Loading）"}
                    </label>
                    <SaoInput
                      value={activeSmartCfg.ocrKeywords.join(", ")}
                      onChange={(e) =>
                        void updateSmartCfg({
                          ocrKeywords: e.target.value
                            .split(/[,，]/)
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      className="w-full"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      {isEn ? "OCR Exclude Keywords (comma separated)" : "OCR 排除关键词（命中时不触发）"}
                    </label>
                    <SaoInput
                      value={activeSmartCfg.ocrExcludeKeywords.join(", ")}
                      onChange={(e) =>
                        void updateSmartCfg({
                          ocrExcludeKeywords: e.target.value
                            .split(/[,，]/)
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      className="w-full"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      {isEn ? "APM Hush Threshold" : "高 APM 静默阈值"}
                    </label>
                    <SaoInput
                      type="number"
                      min={20}
                      max={600}
                      value={activeSmartCfg.apmThreshold}
                      onChange={(e) =>
                        void updateSmartCfg({ apmThreshold: Math.max(20, Number(e.target.value) || 80) })
                      }
                      className="w-full font-mono"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      {isEn ? "APM Cooldown (sec)" : "静默冷却恢复（秒）"}
                    </label>
                    <SaoInput
                      type="number"
                      min={1}
                      max={60}
                      value={activeSmartCfg.apmCooldownSec}
                      onChange={(e) =>
                        void updateSmartCfg({ apmCooldownSec: Math.max(1, Number(e.target.value) || 5) })
                      }
                      className="w-full font-mono"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      {isEn ? "OCR Scan Interval (ms)" : "OCR 扫描间隔（毫秒）"}
                    </label>
                    <SaoInput
                      type="number"
                      min={500}
                      max={10000}
                      step={250}
                      value={activeSmartCfg.ocrIntervalMs}
                      onChange={(e) =>
                        void updateSmartCfg({ ocrIntervalMs: Math.max(500, Number(e.target.value) || 1500) })
                      }
                      className="w-full font-mono"
                    />
                  </div>
                </div>

                {activeSmartCfg.visualSamples.length > 0 && (
                  <div className="space-y-1.5 border-t pt-3" style={{ borderColor: "var(--sao-border)" }}>
                    <div className="text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      {isEn ? `Visual Fingerprints (${activeSmartCfg.visualSamples.length})` : `已采集视觉指纹（${activeSmartCfg.visualSamples.length} 个）`}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeSmartCfg.visualSamples.map((fp) => (
                        <span
                          key={fp.id}
                          className="inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-[11px]"
                          style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}
                        >
                          <span>{fp.name}</span>
                          <button
                            type="button"
                            onClick={() =>
                              void updateSmartCfg({
                                visualSamples: activeSmartCfg.visualSamples.filter((s) => s.id !== fp.id),
                              })
                            }
                            className="hover:text-[var(--sao-red)]"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <SaoActionBtn
                    size="sm"
                    variant="primary"
                    onClick={async () => {
                      const switched = await waitForExternalGameWindow((sec) => {
                        setOcrResult(
                          isEn
                            ? `Switch to your game window within ${sec}s to test OCR...`
                            : `请在 ${sec} 秒内切回目标游戏窗口，切窗后自动测试 OCR...`,
                        );
                      });
                      if (!switched) {
                        setOcrResult(
                          isEn
                            ? "Timed out waiting for game window."
                            : "等待切回游戏窗口超时，已取消测试。",
                        );
                        return;
                      }
                      try {
                        const res = await testSmartTriggerOcr({
                          profileId: draft?.id,
                          config: activeSmartCfg,
                        });
                        setOcrResult(
                          `[${res.foregroundExe || switched}] ${res.latencyMs}ms · ${res.matchedKeyword ? `Matched: ${res.matchedKeyword}` : res.fullText.slice(0, 120) || "No text"}`,
                        );
                      } catch (err) {
                        setOcrResult(err instanceof Error ? err.message : String(err));
                      }
                    }}
                  >
                    {isEn ? "Test OCR Now" : "切窗测试 OCR"}
                  </SaoActionBtn>
                  <SaoActionBtn
                    size="sm"
                    onClick={async () => {
                      const switched = await waitForExternalGameWindow((sec) => {
                        setOcrResult(
                          isEn
                            ? `Switch to your game window within ${sec}s to capture visual sample...`
                            : `请在 ${sec} 秒内切回目标游戏窗口，切窗后自动采集画面指纹...`,
                        );
                      });
                      if (!switched) {
                        flash(
                          isEn
                            ? "Timed out waiting for game window."
                            : "等待切回游戏窗口超时，已取消采集。",
                        );
                        return;
                      }
                      try {
                        const fp = await captureVisualFingerprint(
                          `Sample ${activeSmartCfg.visualSamples.length + 1}`,
                          activeSmartCfg.ocrRoi,
                        );
                        await updateSmartCfg({
                          visualEnabled: true,
                          visualSamples: [...activeSmartCfg.visualSamples, fp],
                        });
                        setOcrResult(
                          isEn
                            ? `Captured visual sample from ${switched}.`
                            : `已从 ${switched} 采集当前画面视觉指纹。`,
                        );
                        flash(isEn ? "Captured visual fingerprint." : "已采集当前画面视觉指纹。");
                      } catch (err) {
                        setOcrResult(err instanceof Error ? err.message : String(err));
                      }
                    }}
                  >
                    {isEn ? "Capture Visual Fingerprint" : "切窗采集画面指纹"}
                  </SaoActionBtn>
                  {smartStatus && (
                    <SaoBadge tone="cyan">
                      APM {smartStatus.apm} · {smartStatus.hushedByApm ? "HUSHED" : "READY"}
                    </SaoBadge>
                  )}
                </div>

                {ocrResult && (
                  <div className="sao-glass-tile p-2.5 font-mono text-[11px]" style={{ color: "var(--sao-cyan)" }}>
                    {ocrResult}
                  </div>
                )}
              </div>
            )}
          </SaoHoloPanel>
        )}
      </div>

      {/* Running Windows Picker Modal */}
      {windowPickerOpen && (
        <SaoSystemAlert
          title={isEn ? "Select Running Window Process" : "选择运行中的窗口进程"}
          subtitle={isEn ? "Click a window to bind its .exe to this profile" : "点击下方任意窗口将其 .exe 进程绑定到当前预设"}
          hideConfirm
          cancelLabel={isEn ? "Close" : "关闭"}
          onCancel={() => setWindowPickerOpen(false)}
        >
          <div className="max-h-72 space-y-1.5 overflow-y-auto">
            {runningWindows.length === 0 ? (
              <div className="py-6 text-center">{isEn ? "No visible windows found." : "未检测到可见窗口进程。"}</div>
            ) : (
              runningWindows.map((win) => (
                <button
                  key={`${win.exeName}-${win.windowTitle}`}
                  type="button"
                  onClick={() => {
                    if (draft && !draft.processNames.includes(win.exeName)) {
                      setDraft({ ...draft, processNames: [...draft.processNames, win.exeName] });
                    }
                    setWindowPickerOpen(false);
                  }}
                  className="sao-glass-tile flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
                >
                  <span className="truncate text-xs font-medium" style={{ color: "var(--sao-text)" }}>
                    {win.windowTitle || win.exeName}
                  </span>
                  <SaoBadge tone="cyan">{win.exeName}</SaoBadge>
                </button>
              ))
            )}
          </div>
        </SaoSystemAlert>
      )}
    </div>
  );
}
